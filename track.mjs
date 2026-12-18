// Coordinates match Three.js GLTFLoader directly. s is measured along the track in metres.
export function makeTrack(data) {
  const {points, length} = data;
  if (!Array.isArray(points) || points.length < 3 || !(length > 0) || points[0].s !== 0 ||
      !points.every((p,i) => p.s < length && (!i || p.s > points[i-1].s) &&
        p.position.length === 3 && p.position.every(Number.isFinite))) throw Error('Invalid track');
  const wrap = s => ((s % length) + length) % length;
  const delta = (a,b) => wrap(b-a+length/2)-length/2;
  const segments = points.map(({s,position:[x,y,z]},i)=>{
    const next = points[(i+1)%points.length];
    const [X,Y,Z]=next.position, dx=X-x,dy=Y-y,dz=Z-z;
    const squared=dx*dx+dz*dz;
    if(squared<1e-10) throw Error('Degenerate segment');
    return {s,x,y,z,dx,dy,dz,squared,ds:(next.s || length)-s};
  });
  function sample(s, lateral=0) {
    if(!Number.isFinite(s) || !Number.isFinite(lateral)) throw Error('Invalid distance');
    s=wrap(s);
    let lo=0,hi=points.length;
    while(lo+1<hi){
      const mid=(lo+hi)>>1;
      if(points[mid].s<=s) lo=mid;
      else hi=mid;
    }
    const p=segments[lo], t=(s-p.s)/p.ds;
    const a=points[lo].tangent,b=points[(lo+1)%points.length].tangent;
    const [u,v,w]=a.map((x,i)=>x+t*(b[i]-x));
    const yaw=Math.atan2(u,w),pitch=-Math.atan2(v,Math.hypot(u,w));
    // Positive lateral points to the driver's left.
    return {s,index:lo,yaw,pitch,x:p.x+t*p.dx+Math.cos(yaw)*lateral,
            y:p.y+t*p.dy,z:p.z+t*p.dz-Math.sin(yaw)*lateral};
  }
  function nearest(x,z) {
    if(!Number.isFinite(x)||!Number.isFinite(z)) throw Error('Invalid coordinates');
    let best=Infinity,at=0;
    for(const p of segments){
      const a=x-p.x,b=z-p.z;
      const t=Math.min(1,Math.max(0,(a*p.dx+b*p.dz)/p.squared));
      const d=(a-p.dx*t)**2+(b-p.dz*t)**2;
      if(d<best){best=d;at=p.s+t*p.ds}
    }
    const c=sample(at);
    const lateral=(x-c.x)*Math.cos(c.yaw)-(z-c.z)*Math.sin(c.yaw);
    return {...c,lateral,distance:Math.sqrt(best)};
  }
  return {length,wrap,delta,sample,nearest,checkpoints:data.checkpoints};
}
