window.AUTO = (mu=1.3, look=14) => {
  const R = window.RIDE, t = R.track;
  if (!window.__prof) { const r = R.rivals[0]; const save=r.mu; r.mu=mu; window.__prof = r.buildSpeeds(); r.mu=save; }
  return () => {
    const P = R.phys;
    const tgt = t.sample(P.s + look + P.speed*0.35, 0);
    const ang = Math.atan2(tgt.x - P.x, tgt.z - P.z);
    let d = Math.atan2(Math.sin(ang - P.yaw), Math.cos(ang - P.yaw));
    const steer = Math.max(-1, Math.min(1, d * 3.5));
    const prof = window.__prof, pts = R.data.points;
    let i = 0; while (i+1 < pts.length && pts[i+1].s <= P.s) i++;
    const vt = prof[(i+3)%pts.length];
    const v = P.vf;
    return {throttle: v < vt - 1 ? 1 : v < vt ? 0.4 : 0, brake: v > vt + 1.5 ? 1 : 0, steer, handbrake: false};
  };
};
