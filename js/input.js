// Klawiatura + sterowanie dotykowe z obsługą wielu palców (Pointer Events).
export class Input {
  constructor() {
    this.keys = new Set();
    this.touch = {left: false, right: false, gas: false, brake: false, hand: false, nitro: false};
    this.handlers = {};
    this.steer = 0;
    addEventListener('keydown', e => {
      if (e.repeat) { if (this.isGameKey(e.code)) e.preventDefault(); return; }
      this.keys.add(e.code);
      if (this.isGameKey(e.code)) e.preventDefault();
      const map = {KeyC: 'cam', KeyR: 'reset', Escape: 'pause', KeyP: 'pause', KeyM: 'mute'};
      if (map[e.code]) this.emit(map[e.code]);
      this.emit('any');
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); for (const k in this.touch) this.touch[k] = false; });
    this.bindTouch();
  }
  isGameKey(c) { return /^(Arrow|Space|Shift)/.test(c); }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
  emit(ev) { (this.handlers[ev] || []).forEach(f => f()); }
  bindTouch() {
    const root = document.getElementById('touch');
    const active = new Map(); // pointerId -> przycisk
    const set = (btn, on) => {
      const k = btn.dataset.k;
      btn.classList.toggle('on', on);
      if (k in this.touch) this.touch[k] = on;
      else if (on) this.emit(k);
    };
    root.querySelectorAll('[data-k]').forEach(btn => {
      btn.addEventListener('pointerdown', e => {
        e.preventDefault();
        try { btn.setPointerCapture(e.pointerId); } catch {}
        active.set(e.pointerId, btn);
        set(btn, true);
        this.emit('any');
      });
      const up = e => {
        const b = active.get(e.pointerId);
        if (!b) return;
        active.delete(e.pointerId);
        if (![...active.values()].includes(b)) b.classList.remove('on'), (b.dataset.k in this.touch) && (this.touch[b.dataset.k] = false);
      };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
    });
    root.addEventListener('contextmenu', e => e.preventDefault());
    const enableTouch = () => document.body.classList.add('touch');
    if (matchMedia('(pointer: coarse)').matches) enableTouch();
    addEventListener('touchstart', enableTouch, {once: true, passive: true});
  }
  get isTouch() { return document.body.classList.contains('touch'); }
  // wartości ciągłe dla fizyki
  read(dt) {
    const k = this.keys, t = this.touch;
    const left = k.has('KeyA') || k.has('ArrowLeft') || t.left;
    const right = k.has('KeyD') || k.has('ArrowRight') || t.right;
    const target = (left ? 1 : 0) - (right ? 1 : 0);
    // klawiatura: płynne narastanie skrętu
    const rate = target === 0 ? 6 : (Math.sign(target) !== Math.sign(this.steer) ? 9 : 3.5);
    this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
    return {
      throttle: k.has('KeyW') || k.has('ArrowUp') || t.gas ? 1 : 0,
      brake: k.has('KeyS') || k.has('ArrowDown') || t.brake ? 1 : 0,
      steer: this.steer,
      handbrake: k.has('Space') || t.hand,
      nitro: k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyN') || t.nitro
    };
  }
  reset() { this.steer = 0; }
}
