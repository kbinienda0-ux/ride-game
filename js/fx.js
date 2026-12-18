// Efekty jazdy: ślady opon, dym spod kół, iskry przy barierach, płomień nitro.
import * as THREE from 'three';

// --- ślady opon: pierścieniowy bufor odcinków (jedna instancjonowana siatka)
export class SkidMarks {
  constructor(scene, max = 1600) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({color: 0x0a0a0a, transparent: true, opacity: 0.42, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3});
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.max = max; this.next = 0; this.last = [null, null];
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3();
    this.Z = new THREE.Vector3(0, 0, 1);
  }
  clear() { this.mesh.count = 0; this.next = 0; this.last = [null, null]; this.mesh.instanceMatrix.needsUpdate = true; }
  // wheel: 0/1, p: pozycja świata styku opony, on: czy zostawia ślad
  add(wheel, p, on, width = 0.24) {
    const prev = this.last[wheel];
    if (!on) { this.last[wheel] = null; return; }
    if (!prev) { this.last[wheel] = p.clone(); return; }
    const d = this.v.subVectors(p, prev), len = d.length();
    if (len < 0.35) return;
    if (len > 4) { this.last[wheel] = p.clone(); return; }
    this.q.setFromUnitVectors(this.Z, d.divideScalar(len));
    this.m.compose(this.s.addVectors(p, prev).multiplyScalar(0.5).setY((p.y + prev.y) / 2 + 0.025), this.q, new THREE.Vector3(width, 1, len + 0.04));
    this.mesh.setMatrixAt(this.next, this.m);
    this.next = (this.next + 1) % this.max;
    this.mesh.count = Math.min(this.max, this.mesh.count + 1);
    this.mesh.instanceMatrix.needsUpdate = true;
    prev.copy(p);
  }
}

// --- cząsteczki (dym, iskry, płomień): Points z własnym shaderem, rozmiar w metrach
function dotTexture(soft) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(soft ? 0.4 : 0.2, soft ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.8)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
export class Particles {
  constructor(scene, {max = 200, soft = true, additive = false, gravity = 0, drag = 1.5, grow = 1.8} = {}) {
    this.max = max; this.gravity = gravity; this.drag = drag; this.grow = grow;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3); this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.life = new Float32Array(max); this.age = new Float32Array(max); this.a0 = new Float32Array(max); this.s0 = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.uScale = {value: 600};
    const mat = new THREE.ShaderMaterial({
      uniforms: {map: {value: dotTexture(soft)}, uScale: this.uScale},
      vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 aColor; uniform float uScale;
        varying float vA; varying vec3 vC;
        void main(){ vA=aAlpha; vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0);
          gl_PointSize = aAlpha > 0.0 ? aSize * uScale / max(0.1, -mv.z) : 0.0; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform sampler2D map; varying float vA; varying vec3 vC;
        void main(){ vec4 t=texture2D(map, gl_PointCoord); float a=t.a*vA; if(a<0.01) discard; gl_FragColor=vec4(vC*t.rgb, a); }`,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; this.points.renderOrder = 2;
    scene.add(this.points);
    this.i = 0;
  }
  spawn(p, v, {size = 1, life = 1, alpha = 0.5, color = [1, 1, 1]} = {}) {
    const i = this.i; this.i = (i + 1) % this.max;
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3); this.col.set(color, i * 3);
    this.s0[i] = size; this.a0[i] = alpha; this.life[i] = life; this.age[i] = 0;
  }
  clear() { this.life.fill(0); this.alpha.fill(0); this.points.geometry.attributes.aAlpha.needsUpdate = true; }
  update(dt, camera, heightPx) {
    this.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const k = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) { this.life[i] = 0; this.alpha[i] = 0; continue; }
      const j = i * 3;
      this.vel[j] *= k; this.vel[j + 1] = this.vel[j + 1] * k - this.gravity * dt; this.vel[j + 2] *= k;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      this.size[i] = this.s0[i] * (1 + this.grow * t);
      this.alpha[i] = this.a0[i] * (t < 0.1 ? t / 0.1 : 1 - (t - 0.1) / 0.9);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.aSize.needsUpdate = a.aAlpha.needsUpdate = a.aColor.needsUpdate = true;
  }
}
