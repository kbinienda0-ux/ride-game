// Model jazdy: dwuśladowy „rowerowy” z nasyceniem opon, skrzynią automatyczną,
// ręcznym (utrata przyczepności tyłu i jej odzyskiwanie) oraz kontaktem z barierami.
const G = 9.81;
const TORQUE = [[800, 190], [1500, 260], [2500, 340], [3500, 385], [4500, 400], [5500, 395], [6500, 365], [7200, 320], [7600, 200]];
function torqueAt(rpm) {
  if (rpm <= TORQUE[0][0]) return TORQUE[0][1];
  for (let i = 1; i < TORQUE.length; i++) {
    const [r1, t1] = TORQUE[i], [r0, t0] = TORQUE[i - 1];
    if (rpm <= r1) return t0 + (t1 - t0) * (rpm - r0) / (r1 - r0);
  }
  return 0;
}
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

export const SPEC = {
  mass: 1340, wheelbase: 2.64, cgFront: 0.42, // udział masy na przedniej osi
  ratios: [3.36, 2.24, 1.68, 1.32, 1.08, 0.89], reverse: 3.2, final: 3.85, eff: 0.88,
  idle: 850, redline: 7200, limiter: 7400, tireR: 0.335,
  mu: 1.32, downforce: 1.05, cdA: 0.70, rolling: 13,
  brake: 12.5, // m/s^2 przy pełnym hamowaniu
  maxReverse: 8, power: 1, rearGrip: 1, handMin: 0.5
};

export class CarPhysics {
  constructor(track, barrier, halfWidth, halfLength, spec = {}) {
    this.S = {...SPEC, ...spec};
    this.track = track;
    this.barrier = barrier;
    this.hw = halfWidth; this.hl = halfLength;
    const s = this.S;
    this.a = s.wheelbase * (1 - s.cgFront); // środek masy -> oś przednia
    this.b = s.wheelbase * s.cgFront;       // środek masy -> oś tylna
    this.Iz = s.mass * 1.45;
    this.reset(-4, 0);
  }
  reset(sDist, lateral) {
    const p = this.track.sample(sDist, lateral);
    this.x = p.x; this.z = p.z; this.y = p.y;
    this.yaw = p.yaw; this.pitch = p.pitch; this.roadPitch = p.pitch;
    this.vx = 0; this.vz = 0; this.r = 0;
    this.steer = 0; this.gear = 1; this.rpm = this.S.idle; this.shift = 0;
    this.reverse = false; this.handGrip = 1;
    this.s = this.track.wrap(sDist); this.lateral = lateral; this.roadYaw = p.yaw;
    this.slip = 0; this.wheelspin = 0; this.impact = 0; this.contact = 0;
    this.accLong = 0; this.accLat = 0; this.vf = 0; this.vl = 0;
    this.throttleOut = 0; this.braking = false; this.shiftEvent = 0;
    this.nitro = 0.35; this.boost = false;
  }
  // Powrót na drogę w miejscu najbliższym autu (bez przesuwania postępu do przodu)
  resetToRoad() {
    const n = this.track.nearest(this.x, this.z);
    const lat = clamp(n.lateral, -3, 3);
    this.reset(n.s, lat);
  }
  get speed() { return Math.hypot(this.vx, this.vz); }

  step(dt, inp) {
    const S = this.S, m = S.mass;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);  // przód
    const lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw); // lewo
    let vf = this.vx * fx + this.vz * fz;
    let vl = this.vx * lx + this.vz * lz;
    const speed = Math.hypot(vf, vl);

    // --- kierownica: płynnie, zakres maleje z prędkością
    const maxSteer = 0.58 / (1 + Math.abs(vf) / 11) + 0.035;
    const target = clamp(inp.steer, -1, 1) * maxSteer;
    const back = Math.abs(target) < Math.abs(this.steer) || Math.sign(target) !== Math.sign(this.steer);
    const rate = (back ? 3.2 : 1.9) * (1 + 0.6 * (1 - Math.min(1, Math.abs(vf) / 25)));
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
    const d = this.steer;

    // --- napęd / hamulec / wsteczny
    let throttle = clamp(inp.throttle, 0, 1), brake = clamp(inp.brake, 0, 1);
    if (this.reverse) {
      if (throttle > 0.05 && vf > -0.6) this.reverse = false;
    } else if (brake > 0.05 && vf < 0.6 && throttle < 0.05) this.reverse = true;
    let drive = 0, brakeF = 0;
    const wheelRev = Math.abs(vf) / (2 * Math.PI * S.tireR) * 60; // obr/min koła
    this.shift = Math.max(0, this.shift - dt);
    if (this.reverse) {
      this.gear = -1;
      const ratio = S.reverse * S.final;
      this.rpm = Math.max(S.idle + brake * 2500 * Math.max(0, 1 - Math.abs(vf) / 4), wheelRev * ratio);
      if (vf > 0.5) brakeF = S.brake * m * brake; // jeszcze toczy się do przodu
      else if (-vf < S.maxReverse) drive = -torqueAt(this.rpm) * S.power * ratio * S.eff / S.tireR * brake * 0.8;
      if (throttle > 0.05) brakeF = S.brake * m * throttle;
      this.throttleOut = brake;
    } else {
      if (this.gear < 1) this.gear = 1;
      let ratio = S.ratios[this.gear - 1] * S.final;
      let rpm = wheelRev * ratio;
      // automatyczna skrzynia
      if (this.shift <= 0) {
        if (rpm > 6950 && this.gear < 6 && throttle > 0.1) { this.gear++; this.shift = 0.2; this.shiftEvent = 1; }
        else if (this.gear > 1 && rpm < (throttle > 0.5 ? 3600 : 2300)) {
          const lower = wheelRev * S.ratios[this.gear - 2] * S.final;
          if (lower < 6500) { this.gear--; this.shift = 0.12; this.shiftEvent = -1; }
        }
        ratio = S.ratios[this.gear - 1] * S.final;
        rpm = wheelRev * ratio;
      }
      // sprzęgło: na niskich obrotach silnik wkręca się wyżej
      const clutch = Math.max(S.idle, S.idle + throttle * 3600 * Math.max(0, 1 - Math.abs(vf) / 7));
      rpm = Math.max(rpm, clutch);
      const target = Math.min(rpm, S.limiter);
      this.rpm += (target - this.rpm) * Math.min(1, dt * 18);
      const cut = this.shift > 0.06 || this.rpm >= S.limiter - 20 ? 0.15 : 1;
      if (vf > -0.5) drive = torqueAt(this.rpm) * S.power * ratio * S.eff / S.tireR * throttle * cut;
      else if (throttle > 0.05) brakeF = S.brake * m * throttle; // jedzie do tyłu, gaz = hamowanie
      if (brake > 0.05 && vf > 0.5) brakeF = S.brake * m * brake;
      this.throttleOut = throttle * cut;
    }
    this.braking = brakeF > 0 && Math.abs(vf) > 0.3;

    // --- obciążenie osi, docisk, ograniczenia przyczepności
    const down = S.downforce * speed * speed;
    const Fz = m * G + down;
    const Fzf = Fz * S.cgFront - this.accLong * m * 0.55 / S.wheelbase * 0.5;
    const Fzr = Fz - Fzf;
    const muF = S.mu, muR = S.mu * S.rearGrip;
    // ręczny: tył traci przyczepność; po puszczeniu stopniowo ją odzyskuje
    if (inp.handbrake) this.handGrip = Math.max(S.handMin, this.handGrip - dt * 3);
    else this.handGrip = Math.min(1, this.handGrip + dt * 1.25);
    const maxTraction = muF * Fz * 0.62;
    this.wheelspin = drive > maxTraction ? clamp((drive - maxTraction) / maxTraction, 0, 1) : 0;
    drive = clamp(drive, -maxTraction, maxTraction);
    // nitro: dodatkowa siła napędu; ładuje się w poślizgu (drift) i powoli samo
    this.boost = !!inp.nitro && this.nitro > 0 && throttle > 0.1 && !this.reverse && vf > 1;
    if (this.boost) { drive += m * 4.2; this.nitro = Math.max(0, this.nitro - dt * 0.3); }
    else this.nitro = Math.min(1, this.nitro + dt * (this.slip > 0.3 && speed > 8 ? 0.14 : 0.008));
    let Fx = drive;
    if (brakeF > 0) Fx -= Math.sign(vf || 1) * Math.min(brakeF, Math.abs(vf) / dt * m * 0.9);
    if (inp.handbrake && Math.abs(vf) > 0.3) Fx -= Math.sign(vf) * Math.min(m * 3.2, Math.abs(vf) / dt * m * 0.9);
    // opór powietrza, toczenia i grawitacja na wzniesieniu
    Fx -= S.cdA * vf * Math.abs(vf) + S.rolling * vf + Math.sign(vf) * Math.min(Math.abs(vf) * 400, 120);
    const roadRel = wrapA(this.yaw - this.roadYaw);
    Fx -= m * G * Math.sin(-this.pitchAlong(roadRel));

    // --- siły boczne (model rowerowy z nasyceniem)
    let Fyf = 0, Fyr = 0;
    const av = Math.max(Math.abs(vf), 0.5);
    const sgn = vf >= 0 ? 1 : -1;
    const af = Math.atan2(vl + this.a * this.r, av) - d * sgn;
    const ar = Math.atan2(vl - this.b * this.r, av);
    const capF = muF * Fzf, capR = muR * Fzr * this.handGrip;
    // tarcie złożone: siła wzdłużna zjada część przyczepności bocznej
    const longUse = Math.min(0.85, Math.abs(Fx) / (S.mu * Fz));
    const latF = capF * Math.sqrt(1 - longUse * longUse * 0.6);
    const latR = capR * Math.sqrt(1 - longUse * longUse * (inp.handbrake ? 0.9 : 0.5));
    const tire = (alpha, cap, B) => -cap * Math.sin(1.45 * Math.atan(B * alpha));
    Fyf = tire(af, latF, 9.5);
    Fyr = tire(ar, latR, 10.5);
    this.slip = Math.max(0, Math.abs(ar) - 0.09) * 3 + Math.max(0, Math.abs(af) - 0.12) * 1.5;
    if (Math.abs(vf) < 3) this.slip *= Math.abs(vf) / 3;

    const cosd = Math.cos(d), sind = Math.sin(d);
    const Flong = Fx - Fyf * sind;
    const Flat = Fyf * cosd + Fyr;
    let torque = this.a * Fyf * cosd - this.b * Fyr;
    // asystent stabilności (bez ręcznego): tłumi nadmierny obrót
    const assist = inp.handbrake ? 0.35 : 0.9 * (Math.abs(ar) > 0.12 ? 1.6 : 0.4) * (0.5 + 0.5 * this.handGrip);
    torque -= this.r * this.Iz * assist * Math.min(1, speed / 20);

    this.accLong = Flong / m; this.accLat = Flat / m;
    this.vx += (fx * Flong + lx * Flat) / m * dt;
    this.vz += (fz * Flong + lz * Flat) / m * dt;
    this.r += torque / this.Iz * dt;

    // niska prędkość: przejście w model kinematyczny (bez drgań)
    vf = this.vx * fx + this.vz * fz;
    vl = this.vx * lx + this.vz * lz;
    const k = clamp((Math.abs(vf) - 1) / 5, 0, 1);
    if (k < 1) {
      const rk = vf * Math.tan(d) / S.wheelbase;
      this.r = this.r * k + rk * (1 - k);
      vl *= 0.3 + 0.7 * k;
      if (Math.abs(vf) < 0.05 && throttle < 0.05 && !this.reverse) vf = 0;
      this.vx = fx * vf + lx * vl; this.vz = fz * vf + lz * vl;
    }
    this.yaw = wrapA(this.yaw + this.r * dt);
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.vf = vf; this.vl = vl;
    this.collideBarriers();
  }

  pitchAlong(rel) { return this.roadPitch * Math.cos(rel); }

  collideBarriers() {
    const n = this.track.nearest(this.x, this.z);
    this.s = n.s; this.roadYaw = n.yaw; this.roadPitch = n.pitch; this.y = n.y;
    const rel = wrapA(this.yaw - n.yaw);
    const ext = this.hw * Math.abs(Math.cos(rel)) + this.hl * Math.abs(Math.sin(rel));
    const limit = this.barrier - ext;
    let lat = n.lateral;
    this.impact = 0; this.contact = Math.max(0, this.contact - 0.05);
    const side = lat > limit ? 1 : lat < -limit ? -1 : 0;
    if (side) {
      const pen = Math.abs(lat) - limit;
      const lx = Math.cos(n.yaw), lz = -Math.sin(n.yaw);  // lewo drogi
      const tx = Math.sin(n.yaw), tz = Math.cos(n.yaw);   // wzdłuż drogi
      this.x -= lx * pen * side; this.z -= lz * pen * side;
      lat -= pen * side;
      const vn = (this.vx * lx + this.vz * lz) * side; // prędkość w stronę bariery
      if (vn > 0) {
        const vt = this.vx * tx + this.vz * tz;
        const bounce = 0.25;
        const friction = clamp(0.12 + vn * 0.035, 0, 0.6); // tarcie o barierę
        const vtNew = vt * (1 - friction);
        const vnNew = -vn * bounce;
        this.vx = tx * vtNew + lx * vnNew * side;
        this.vz = tz * vtNew + lz * vnNew * side;
        this.impact = vn;
        // nadwozie odbija w stronę jezdni
        this.r *= 0.5;
        this.yaw = wrapA(this.yaw - clamp(rel, -0.6, 0.6) * Math.min(1, vn * 0.05));
      } else {
        const vt = this.vx * tx + this.vz * tz;
        const vnn = this.vx * lx + this.vz * lz;
        const f = 1 - Math.min(0.02, Math.abs(vt) * 0.0006);
        this.vx = tx * vt * f + lx * vnn; this.vz = tz * vt * f + lz * vnn;
      }
      this.contact = 1;
    }
    this.lateral = lat;
    this.pitch = this.pitchAlong(wrapA(this.yaw - n.yaw));
  }
}
