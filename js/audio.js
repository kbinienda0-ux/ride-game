// Dźwięk syntetyczny (Web Audio): silnik zależny od obrotów, zmiany biegów, pisk opon, uderzenia.
export class GameAudio {
  constructor() { this.ctx = null; this.muted = localStorage.getItem('ridegame.mute') === '1'; this.ready = false; }
  // wywołać w obsłudze interakcji gracza (kliknięcie / klawisz / dotyk)
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(ctx.destination);
    // silnik: dwa oscylatory + filtr dolnoprzepustowy
    this.eng = ctx.createGain(); this.eng.gain.value = 0;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 2.5; this.lp.frequency.value = 800;
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator(); this.o2.type = 'square';
    this.o3 = ctx.createOscillator(); this.o3.type = 'sine';
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    const g3 = ctx.createGain(); g3.gain.value = 0.7;
    this.o1.connect(this.lp); this.o2.connect(g2).connect(this.lp); this.o3.connect(g3).connect(this.eng);
    this.lp.connect(this.eng); this.eng.connect(this.master);
    [this.o1, this.o2, this.o3].forEach(o => o.start());
    // szum (dolot / opony / wiatr)
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    const mkNoise = (type, f, q) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.value = f; flt.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(flt).connect(g).connect(this.master); src.start();
      return {g, flt};
    };
    this.squeal = mkNoise('bandpass', 1900, 9);
    this.wind = mkNoise('lowpass', 500, 0.7);
    this.intake = mkNoise('bandpass', 600, 1.5);
    this.whoosh = mkNoise('bandpass', 900, 0.8);
    this.ready = true;
  }
  setMuted(m) {
    this.muted = m;
    localStorage.setItem('ridegame.mute', m ? '1' : '0');
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }
  // stan: {rpm, throttle, speed, slip, active}
  update(st) {
    if (!this.ready) return;
    const t = this.ctx.currentTime, tc = 0.03;
    const f = st.rpm / 60 * 2; // 4 cylindry: 2 zapłony na obrót
    this.o1.frequency.setTargetAtTime(f, t, tc);
    this.o2.frequency.setTargetAtTime(f * 0.5, t, tc);
    this.o3.frequency.setTargetAtTime(f * 0.5, t, tc);
    this.lp.frequency.setTargetAtTime(350 + st.rpm * 0.32 * (0.45 + 0.55 * st.throttle), t, tc);
    const vol = st.active ? 0.16 + 0.16 * st.throttle + st.rpm / 7400 * 0.1 : 0;
    this.eng.gain.setTargetAtTime(vol, t, 0.05);
    this.intake.g.gain.setTargetAtTime(st.active ? st.throttle * 0.05 * st.rpm / 7000 : 0, t, 0.05);
    this.intake.flt.frequency.setTargetAtTime(400 + st.rpm * 0.25, t, 0.05);
    this.squeal.g.gain.setTargetAtTime(st.active ? Math.min(0.25, st.slip * 0.22) : 0, t, 0.04);
    this.squeal.flt.frequency.setTargetAtTime(1600 + Math.min(st.speed, 40) * 12, t, 0.1);
    this.whoosh.g.gain.setTargetAtTime(st.active && st.boost ? 0.16 : 0, t, 0.08);
    this.whoosh.flt.frequency.setTargetAtTime(700 + st.speed * 15, t, 0.1);
    this.wind.g.gain.setTargetAtTime(st.active ? Math.min(0.12, st.speed * st.speed * 0.00003) : 0, t, 0.2);
  }
  // zmiana biegu: krótki spadek głośności (odcięcie zapłonu)
  shift() {
    if (!this.ready) return;
    const t = this.ctx.currentTime, g = this.eng.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(g.value * 0.25, t + 0.05); g.linearRampToValueAtTime(g.value, t + 0.2);
  }
  impact(strength) {
    if (!this.ready || strength < 1) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const flt = ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = 300 + strength * 40;
    const g = ctx.createGain(); g.gain.setValueAtTime(Math.min(0.8, strength * 0.08), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(flt).connect(g).connect(this.master); src.start(t, Math.random()); src.stop(t + 0.4);
  }
  beep(high) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = high ? 1320 : 660; o.type = 'square';
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + (high ? 0.6 : 0.25));
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.7);
  }
  suspend(on) { if (this.ctx) on ? this.ctx.suspend() : this.ctx.resume(); }
}
