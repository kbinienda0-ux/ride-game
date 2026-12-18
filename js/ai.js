// Rywale: profil prędkości z krzywizny toru, hamowanie przed zakrętami,
// zmiany toru jazdy i proste omijanie innych aut.
const G = 9.81;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

export function buildProfile(data, track) {
  const P = data.points, N = P.length, L = data.length;
  const yaw = P.map(p => Math.atan2(p.tangent[0], p.tangent[2]));
  const curv = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = yaw[(i - 3 + N) % N], b = yaw[(i + 3) % N];
    const ds = track.delta(P[(i - 3 + N) % N].s, P[(i + 3) % N].s);
    curv[i] = Math.atan2(Math.sin(b - a), Math.cos(b - a)) / ds; // >0 = zakręt w lewo
  }
  const sm = new Float32Array(N);
  for (let i = 0; i < N; i++) { let t = 0; for (let k = -4; k <= 4; k++) t += curv[(i + k + N) % N]; sm[i] = t / 9; }
  return {N, L, s: P.map(p => p.s), curv: sm};
}

function idxAt(profile, s) {
  const {s: arr} = profile;
  let lo = 0, hi = arr.length;
  while (lo + 1 < hi) { const m = (lo + hi) >> 1; if (arr[m] <= s) lo = m; else hi = m; }
  return lo;
}

export class Rival {
  constructor(name, profile, track, opts) {
    Object.assign(this, {name, profile, track});
    this.mu = opts.mu; this.vtop = opts.vtop; this.acc = opts.acc; this.brakeDecel = opts.brake;
    this.lineAgg = opts.line; this.seed = opts.seed;
    this.vmax = this.buildSpeeds();
  }
  buildSpeeds() {
    const {N, curv, s, L} = this.profile;
    const v = new Float32Array(N);
    for (let i = 0; i < N; i++) v[i] = Math.min(this.vtop, Math.sqrt(this.mu * G / Math.max(Math.abs(curv[i]), 1e-4)));
    // przejście wstecz: dohamowanie przed zakrętem
    for (let pass = 0; pass < 2; pass++)
      for (let k = N - 1; k >= 0; k--) {
        const i = k, j = (k + 1) % N;
        const ds = (j ? s[j] : L) - s[i];
        v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * this.brakeDecel * ds));
      }
    return v;
  }
  reset(sDist, lateral) {
    this.dist = sDist;         // dystans skumulowany (od linii startu)
    this.s = this.track.wrap(sDist);
    this.lat = lateral; this.latV = 0;
    this.v = 0; this.offset = 0; this.offsetT = 0; this.wander = 0;
    this.finished = false; this.finishTime = 0; this.started = false; this.startTime = 0;
    this.lap = 0; this.bestLap = Infinity; this.lapStart = 0; this.laps = [];
    this.bump = 0; this.braking = false; this.steer = 0;
    this.place();
  }
  targetSpeed(s) {
    const {s: arr, N} = this.profile;
    const i = idxAt(this.profile, s), j = (i + 1) % N;
    const t = clamp((s - arr[i]) / ((j ? arr[j] : this.profile.L) - arr[i]), 0, 1);
    return this.vmax[i] + (this.vmax[j] - this.vmax[i]) * t;
  }
  update(dt, others, barrier, go, rng) {
    if (!go) { this.place(); return; }
    // tempo i hamowanie
    let vt = this.targetSpeed(this.s);
    let block = null, blockGap = 1e9;
    for (const o of others) {
      if (o === this) continue;
      const gap = this.track.delta(this.s, o.s);
      const look = 10 + Math.max(0, this.v - (o.speedNow ?? o.v)) * 1.6;
      if (gap > 0 && gap < look && Math.abs(o.lat - this.lat) < 2.5 && gap < blockGap) { block = o; blockGap = gap; }
    }
    // tor jazdy: wewnętrzna strona nadchodzącego zakrętu + własne odchylenie zmieniane co kilka sekund
    const i = idxAt(this.profile, this.track.wrap(this.s + 18));
    const c = this.profile.curv[i];
    let latT = clamp(c * 140, -1, 1) * this.lineAgg + this.offset;
    this.offsetT -= dt;
    if (this.offsetT <= 0) { this.offset = (rng() - 0.5) * 3.2; this.offsetT = 3 + rng() * 4; }
    if (block) {
      const left = block.lat + 2.9, right = block.lat - 2.9, lim = barrier - 1.3;
      const canL = left < lim, canR = right > -lim;
      if (canL || canR) {
        const pick = canL && canR ? (Math.abs(left - this.lat) < Math.abs(right - this.lat) ? left : right) : canL ? left : right;
        latT = pick;
      }
      const bv = block.speedNow ?? block.v;
      // za blisko i bez miejsca z boku: dopasuj prędkość (hamowanie zależne od odstępu)
      const need = 5 + Math.max(0, this.v - bv) * 0.9;
      if (blockGap < need && Math.abs(block.lat - this.lat) < 2.1) vt = Math.min(vt, Math.max(0, bv + (blockGap - 5.5) * 0.8));
    }
    latT = clamp(latT, -(barrier - 1.3), barrier - 1.3);
    // dynamika boczna ograniczona
    const latAcc = clamp((latT - this.lat) * 2.6 - this.latV * 2.2, -6, 6);
    this.latV = clamp(this.latV + latAcc * dt, -4, 4);
    this.lat = clamp(this.lat + this.latV * dt, -(barrier - 1.05), barrier - 1.05);
    // przyspieszenie / hamowanie
    this.braking = false;
    if (this.v < vt) this.v += Math.min(vt - this.v, this.acc * (1 - Math.pow(this.v / (this.vtop + 3), 2)) * dt);
    else { this.v -= Math.min(this.v - vt, this.brakeDecel * dt); this.braking = this.v - vt > 0.3; }
    if (this.bump > 0) { this.v *= 1 - this.bump * dt * 2; this.bump = Math.max(0, this.bump - dt * 2); }
    this.v = Math.max(0, this.v);
    this.dist += this.v * dt;
    this.s = this.track.wrap(this.dist);
    this.place();
  }
  place() {
    const p = this.track.sample(this.s, this.lat);
    this.x = p.x; this.y = p.y; this.z = p.z;
    this.yaw = p.yaw + Math.atan2(this.latV, Math.max(this.v, 2));
    this.pitch = p.pitch;
    this.roadYaw = p.yaw;
    // przybliżony kąt kierownicy do animacji kół
    const i = idxAt(this.profile, this.s);
    this.steer = clamp(this.profile.curv[i] * 2.64 + this.latV * 0.05, -0.5, 0.5);
    this.speedNow = this.v;
  }
}
