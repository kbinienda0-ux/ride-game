// RIDE GAME – Coastal City Riviera
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {makeTrack} from '../track.mjs';
import {createRenderer, createSky, createLights, prepareMap, createGarageScene, makeContactShadow, shared} from './world.js';
import {preparePlayerCar, makeRival, animateWheels, setBrakeLights, setPaint, applyVariant, setOpenTarget, updateOpenings, closeAll, PAINTS, CARS} from './car.js';
import {CarPhysics, SPEC} from './physics.js';
import {buildProfile, Rival} from './ai.js';
import {GameAudio} from './audio.js';
import {SkidMarks, Particles} from './fx.js';
import {Input} from './input.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
const DT = 1 / 120, LAPS = 3;
const fmt = t => {
  if (!isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60), s = t - m * 60;
  return String(m).padStart(2, '0') + ':' + s.toFixed(2).padStart(5, '0');
};
const lowEnd = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;

// ---------- renderer i sceny
const canvas = $('view');
const renderer = createRenderer(canvas, lowEnd);
// ostrość: nigdy poniżej 1 piksela ekranu na piksel CSS; na ekranach o dużej gęstości do 2x
const dpr = devicePixelRatio || 1;
const maxRatio = Math.min(dpr, 2);
const minRatio = Math.min(dpr, 1);
let pixelRatio = Math.min(maxRatio, lowEnd ? 1.75 : 2);
renderer.setPixelRatio(pixelRatio);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 7000);
const gCamera = new THREE.PerspectiveCamera(45, 1, 0.03, 200);
let sky, lights, garage;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = gCamera.aspect = w / h;
  camera.updateProjectionMatrix(); gCamera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const audio = new GameAudio();
const input = new Input();
const store = {
  key: 'ridegame.riviera.v1',
  load() { try { return JSON.parse(localStorage.getItem(this.key)) || {}; } catch { return {}; } },
  save(d) { try { localStorage.setItem(this.key, JSON.stringify(d)); } catch {} }
};
let records = store.load();
records.paint ??= 0;
records.car ??= 0;
const variant = () => CARS[records.car] || CARS[0];

// ---------- stan gry
const G = {
  state: 'loading', mode: 'race', camMode: 0,
  data: null, track: null, player: null, phys: null, rivals: [], profile: null,
  race: null, tunnelS: [0, 0], gateS: [], acc: 0, info: null
};
window.RIDE = G; // interfejs testowy (używany przez tests/)

// ---------- ładowanie zasobów z postępem, błędami i ponawianiem
const loader = new GLTFLoader();
const progress = {track: 0, car: 0, map: 0};
const assets = {};
function setLoad(text) {
  const p = progress.track * 0.04 + progress.car * 0.32 + progress.map * 0.64;
  $('loadBar').style.width = (p * 100).toFixed(1) + '%';
  if (text) $('loadText').textContent = text;
}
function loadGLB(url, key) {
  return new Promise((res, rej) => loader.load(url, g => { progress[key] = 1; setLoad(); res(g); },
    e => { if (e.total) { progress[key] = e.loaded / e.total; setLoad(); } },
    err => rej(new Error('Nie udało się wczytać ' + url + ' (' + (err?.message || err) + ')'))));
}
async function loadAll() {
  $('loadError').classList.add('hidden');
  try {
    if (location.protocol === 'file:') throw new Error('Gra wymaga lokalnego serwera HTTP (przeglądarka blokuje wczytywanie plików z file://). Uruchom start-windows.bat lub start-macos.command – patrz INSTRUKCJA.txt.');
    if (!assets.data) {
      setLoad('Wczytywanie danych toru…');
      const r = await fetch('assets/track.json');
      if (!r.ok) throw new Error('assets/track.json: HTTP ' + r.status);
      assets.data = await r.json();
      progress.track = 1;
    }
    setLoad('Wczytywanie modeli 3D (Astra Sport R, Coastal City Riviera)…');
    const [car, map] = await Promise.all([
      assets.car || loadGLB('assets/Astra_SportR.glb', 'car').then(g => assets.car = g),
      assets.map || loadGLB('assets/Coastal.glb', 'map').then(g => assets.map = g)
    ]);
    setLoad('Przygotowanie świata…');
    await new Promise(r => setTimeout(r, 30));
    build(assets.data, car, map);
    $('loading').classList.remove('show');
    showMenu();
  } catch (e) {
    console.warn(e);
    $('loadErrorText').textContent = e.message || String(e);
    $('loadError').classList.remove('hidden');
    $('loadText').textContent = 'Błąd ładowania';
  }
}
$('btnRetry').onclick = loadAll;

// ---------- budowa świata
function build(data, carGltf, mapGltf) {
  G.data = data;
  const track = G.track = makeTrack(data);
  G.tunnelS = [data.points[data.tunnel[0]].s, data.points[data.tunnel[1]].s];
  G.bridgesS = data.bridges.map(([a, b]) => [data.points[a].s, data.points[b].s]);
  G.gateS = data.checkpoints.map(c => c.s);
  G.gateNames = data.checkpoints.map(c => c.name);
  ({sky} = createSky(renderer, scene));
  lights = createLights(scene, lowEnd);
  G.info = prepareMap(mapGltf, renderer);
  scene.add(mapGltf.scene); // pozycja zerowa
  G.map = mapGltf.scene;
  // auto gracza
  const player = G.player = preparePlayerCar(carGltf);
  applyVariant(player, variant(), records.paint);
  player.group.add(makeContactShadow(player.size.z + 0.3, player.size.x + 0.25));
  scene.add(player.group);
  const hw = player.size.x / 2, hl = player.size.z / 2;
  G.dims = {hw, hl, barrier: data.barrierOffset - 0.08};
  G.phys = new CarPhysics(track, G.dims.barrier, hw, hl, variant().spec);
  // rywale (wspólna geometria)
  G.profile = buildProfile(data, track);
  const defs = [
    {name: 'L. Moretti', color: 0xb01818, car: CARS[1], opts: {mu: 1.22, vtop: 61, acc: 6.4, brake: 8.5, line: 2.8, seed: 3}},
    {name: 'J. Vane', color: 0xe0e0dc, car: CARS[3], opts: {mu: 1.30, vtop: 63, acc: 6.8, brake: 9.0, line: 3.2, seed: 7}},
    {name: 'K. Nowak', color: 0xd8a010, car: CARS[2], opts: {mu: 1.38, vtop: 65, acc: 7.1, brake: 9.6, line: 3.6, seed: 11}}
  ];
  G.rivals = defs.map(d => {
    const ai = new Rival(d.name, G.profile, track, d.opts);
    const car = makeRival(player, d.color, d.name, d.car);
    car.group.add(makeContactShadow(player.size.z + 0.3, player.size.x + 0.25));
    scene.add(car.group);
    ai.car = car; ai.color = d.color; ai.carName = d.car.name;
    return ai;
  });
  garage = createGarageScene(renderer, RoomEnvironment);
  // efekty jazdy
  G.fx = {
    skid: new SkidMarks(scene),
    smoke: new Particles(scene, {max: lowEnd ? 140 : 260, soft: true, drag: 1.3, grow: 2.6}),
    sparks: new Particles(scene, {max: 160, soft: false, additive: true, gravity: 9.8, drag: 0.5, grow: -0.6}),
    flame: new Particles(scene, {max: 90, soft: true, additive: true, drag: 4, grow: -0.5})
  };
  {
    const ex = ['SM_Part_Exhaust_L', 'SM_Part_Exhaust_R'].map(n => player.model.getObjectByName(n)).filter(Boolean);
    player.exhaust = ex.map(o => { const b = new THREE.Box3().setFromObject(o); return new THREE.Vector3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.min.z); });
  }
  // duch najlepszego okrążenia (jazda na czas): półprzezroczysty klon ze wspólną geometrią
  {
    const gm = player.model.clone(true);
    const mat = new THREE.MeshStandardMaterial({color: 0x7fe3ff, emissive: 0x0d3a4a, transparent: true, opacity: 0.32, depthWrite: false, roughness: 0.4});
    gm.traverse(o => { if (/^(SO_Interior|SO_Engine|SM_EngineBay|SM_Card_Door_)/.test(o.name)) o.visible = false; if (o.isMesh) { o.material = mat; o.castShadow = o.receiveShadow = false; } });
    G.ghost = {group: new THREE.Group(), data: null};
    G.ghost.group.rotation.order = 'YXZ';
    G.ghost.group.add(gm); G.ghost.group.visible = false;
    scene.add(G.ghost.group);
  }
  G.carStats = CARS.map(c => computeSpecs(c.spec));
  showCarInfo();
  // minimapa
  buildMinimap(data);
  // kamera startowa
  G.phys.reset(-4, 0);
  syncPlayer(0);
  snapCamera();
  renderer.compile(scene, camera);
}

// ---------- parametry auta mierzone symulacją na płaskiej prostej (bez zmyślonych liczb)
function computeSpecs(spec = {}) {
  const flat = {
    wrap: s => s, delta: (a, b) => b - a,
    sample: (s, lat = 0) => ({s, x: lat, y: 0, z: s, yaw: 0, pitch: 0, index: 0}),
    nearest: (x, z) => ({s: z, x: 0, y: 0, z, yaw: 0, pitch: 0, index: 0, lateral: x, distance: Math.abs(x)})
  };
  const p = new CarPhysics(flat, 100, 0.9, 2.2, spec);
  p.reset(0, 0);
  let t = 0, t100 = NaN, vmax = 0;
  for (; t < 90; t += DT) {
    p.step(DT, {throttle: 1, brake: 0, steer: 0, handbrake: false});
    if (isNaN(t100) && p.vf >= 100 / 3.6) t100 = t;
    vmax = Math.max(vmax, p.vf);
  }
  let pk = 0;
  for (let r = 1000; r <= SPEC.redline; r += 50) {
    const tq = [[800, 190], [1500, 260], [2500, 340], [3500, 385], [4500, 400], [5500, 395], [6500, 365], [7200, 320]];
    let T = 0; for (let i = 1; i < tq.length; i++) if (r <= tq[i][0]) { T = tq[i - 1][1] + (tq[i][1] - tq[i - 1][1]) * (r - tq[i - 1][0]) / (tq[i][0] - tq[i - 1][0]); break; }
    pk = Math.max(pk, T * p.S.power * r / 9549);
  }
  return {t100, vmax, power: pk, S: p.S};
}
function showCarInfo() {
  const v = variant(), st = G.carStats[records.car], S = st.S;
  $('carName').textContent = v.name.toUpperCase();
  $('carTag').textContent = v.tag;
  $('carDesc').textContent = v.desc;
  const all = G.carStats;
  const grip = x => x.S.mu * (1 + x.S.downforce * 0.12);
  const drift = x => 1 / (x.S.rearGrip * x.S.handMin);
  const rel = (f, x, inv) => { const vals = all.map(f), lo = Math.min(...vals) * 0.8, hi = Math.max(...vals); const r = (f(x) - lo) / (hi - lo); return inv ? 1.15 - r : r; };
  const bars = [['Prędkość maks.', rel(a => a.vmax, st)], ['Przyspieszenie', rel(a => -a.t100, st)], ['Przyczepność', rel(grip, st)], ['Poślizg', rel(drift, st)]];
  $('bars').innerHTML = bars.map(([n, r]) => `<div><span>${n}</span><i><b style="width:${(clamp(r, 0.08, 1) * 100).toFixed(0)}%"></b></i></div>`).join('');
  const pk = st.power, t100 = st.t100, vmax = st.vmax;
  const rows = [['Moc maks.', Math.round(pk * 1.36) + ' KM'], ['Masa', S.mass + ' kg'], ['0–100 km/h', t100.toFixed(1) + ' s'],
    ['V maks.', Math.round(vmax * 3.6) + ' km/h'], ['Skrzynia', 'autom. 6-bieg.'], ['Docisk', S.downforce > 1.5 ? 'wysoki' : S.downforce > 0.8 ? 'średni' : 'niski']];
  $('specs').innerHTML = rows.map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('');
}
function selectCar(d) {
  records.car = (records.car + d + CARS.length) % CARS.length;
  store.save(records);
  applyVariant(G.player, variant(), records.paint);
  showCarInfo(); buildSwatches();
}
$('carPrev').onclick = () => selectCar(-1);
$('carNext').onclick = () => selectCar(1);

// ---------- minimapa z prawdziwej osi toru
const mm = {cv: $('minimap'), base: null};
function buildMinimap(data) {
  const P = data.points;
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const p of P) { const [x, , z] = p.position; minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  const W = mm.cv.width, pad = 30, sc = (W - 2 * pad) / Math.max(maxx - minx, maxz - minz);
  const ox = pad + ((W - 2 * pad) - (maxx - minx) * sc) / 2, oz = pad + ((W - 2 * pad) - (maxz - minz) * sc) / 2;
  // widok z góry: +X w prawo, +Z w dół
  mm.map = (x, z) => [ox + (x - minx) * sc, oz + (z - minz) * sc];
  const c = document.createElement('canvas'); c.width = c.height = W;
  const g = c.getContext('2d');
  g.lineJoin = 'round';
  const path = () => { g.beginPath(); P.forEach((p, i) => { const [a, b] = mm.map(p.position[0], p.position[2]); i ? g.lineTo(a, b) : g.moveTo(a, b); }); g.closePath(); };
  path(); g.strokeStyle = 'rgba(53,208,240,.25)'; g.lineWidth = 16; g.stroke();
  path(); g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 10; g.stroke();
  path(); g.strokeStyle = '#e6f6fc'; g.lineWidth = 5.5; g.stroke();
  // tunel
  g.beginPath();
  for (let i = data.tunnel[0]; i <= data.tunnel[1]; i++) { const [a, b] = mm.map(P[i].position[0], P[i].position[2]); i === data.tunnel[0] ? g.moveTo(a, b) : g.lineTo(a, b); }
  g.strokeStyle = '#6b7f8c'; g.setLineDash([4, 3]); g.lineWidth = 5.5; g.stroke(); g.setLineDash([]);
  data.checkpoints.forEach((cp, i) => {
    const [a, b] = mm.map(cp.position[0], cp.position[2]);
    g.fillStyle = i ? '#ffb648' : '#fff'; g.beginPath(); g.arc(a, b, i ? 3.5 : 5, 0, 7); g.fill();
  });
  mm.base = c;
}
function drawMinimap() {
  const g = mm.cv.getContext('2d'), W = mm.cv.width;
  g.clearRect(0, 0, W, W);
  g.drawImage(mm.base, 0, 0);
  if (G.mode === 'race') for (const r of G.rivals) {
    const [a, b] = mm.map(r.x, r.z);
    g.fillStyle = '#' + r.color.toString(16).padStart(6, '0'); g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(a, b, 7, 0, 7); g.fill(); g.stroke();
  }
  const p = G.phys, [a, b] = mm.map(p.x, p.z);
  g.save(); g.translate(a, b); g.rotate(-p.yaw + Math.PI); // kierunek jazdy w układzie mapy
  g.fillStyle = '#35d0f0'; g.strokeStyle = '#002'; g.lineWidth = 1.5;
  g.shadowColor = '#35d0f0'; g.shadowBlur = 10;
  g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 9); g.lineTo(0, 4); g.lineTo(-9, 9); g.closePath(); g.fill(); g.stroke();
  g.shadowBlur = 0;
  g.restore();
}

// ---------- ekrany
function showScreen(id) {
  for (const s of ['menu', 'garage', 'pause', 'results']) $(s).classList.toggle('show', s === id);
  const inRace = ['countdown', 'race', 'paused', 'finished'].includes(G.state);
  $('hud').classList.toggle('hidden', !inRace);
  $('touch').classList.toggle('hidden', !(inRace && G.state !== 'paused' && input.isTouch));
  document.body.classList.toggle('inrace', inRace);
}
// ---------- telefon: pełny ekran, orientacja pozioma
const portraitMQ = matchMedia('(orientation: portrait)');
function goFullscreen() {
  if (!input.isTouch) return;
  const el = document.documentElement, rq = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!rq || document.fullscreenElement || document.webkitFullscreenElement) return;
  try {
    const p = rq.call(el, {navigationUI: 'hide'});
    if (p && p.then) p.then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  } catch (e) { /* iPhone: brak Fullscreen API – zostaje „Dodaj do ekranu początkowego” */ }
}
$('btnPortraitOk').onclick = () => document.body.classList.add('portraitOk');
portraitMQ.addEventListener?.('change', () => {
  if (portraitMQ.matches && input.isTouch && !document.body.classList.contains('portraitOk') &&
      (G.state === 'race' || G.state === 'countdown')) pauseGame();
});
function recordsHTML() {
  const r = records;
  const row = (lab, k) => `${lab}: najlepsze okrążenie <b>${fmt(r[k + 'Lap'] ?? Infinity)}</b> · całość <b>${fmt(r[k + 'Total'] ?? Infinity)}</b>`;
  return row('Wyścig', 'race') + '<br>' + row('Jazda na czas', 'trial');
}
function showMenu() {
  G.state = 'menu';
  hideRivals(false);
  G.phys.reset(-4, 0); syncPlayer(0);
  $('records').innerHTML = recordsHTML();
  showScreen('menu');
}
document.querySelectorAll('#menu [data-mode]').forEach(b => b.onclick = () => { audio.unlock(); goFullscreen(); G.mode = b.dataset.mode; openGarage(); });

// ---------- garaż
const orbit = {theta: 0.7, phi: 1.2, dist: 7, target: new THREE.Vector3(0, 0.65, 0), view: 'body', idle: 0, min: 3.5, max: 11};
function openGarage() {
  G.state = 'garage';
  garage.carSlot.add(G.player.group);
  G.player.group.position.set(0, 0, 0);
  G.player.group.rotation.set(0, 0, 0);
  G.player.body.rotation.set(0, 0, 0);
  animateWheels(G.player, 0, 0, 0);
  setView('body');
  $('modeTag').textContent = G.mode === 'race' ? 'Tryb: Wyścig · 3 rywali · 3 okrążenia' : 'Tryb: Jazda na czas · 3 okrążenia';
  buildSwatches();
  showScreen('garage');
}
function leaveGarage() {
  closeAll(G.player); // drzwi i pokrywy zamknięte podczas jazdy
  document.querySelectorAll('#opens button').forEach(b => b.classList.remove('on'));
  scene.add(G.player.group);
}
function buildSwatches() {
  const box = $('swatches');
  box.innerHTML = '';
  PAINTS.forEach((p, i) => {
    const b = document.createElement('button');
    const hex = p.color ?? variant().paint; const col = hex == null ? '#0b3f8a' : '#' + hex.toString(16).padStart(6, '0');
    b.style.background = col; b.title = p.name;
    b.classList.toggle('on', i === records.paint);
    b.onclick = () => { records.paint = i; store.save(records); setPaint(G.player, i, variant()); buildSwatches(); };
    box.appendChild(b);
  });
  const n = document.createElement('div'); n.className = 'swName'; n.textContent = PAINTS[records.paint].name; box.appendChild(n);
}
function setView(v) {
  orbit.view = v;
  document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  const h = G.player.head;
  if (v === 'body') Object.assign(orbit, {theta: 0.75, phi: 1.22, dist: 7, min: 3.6, max: 11}), orbit.target.set(0, 0.65, 0);
  if (v === 'interior') Object.assign(orbit, {theta: Math.PI, phi: 1.62, dist: 0.05, min: 0.05, max: 0.05}), orbit.target.copy(h);
  if (v === 'engine') {
    Object.assign(orbit, {theta: 0.35, phi: 0.75, dist: 2.6, min: 1.6, max: 4}), orbit.target.set(0, 0.7, 1.35);
    toggleOpen('hood', true);
  }
}
function toggleOpen(key, force) {
  const b = document.querySelector(`#opens [data-open="${key}"]`);
  const on = force ?? !b.classList.contains('on');
  b.classList.toggle('on', on);
  setOpenTarget(G.player, key, on);
}
document.querySelectorAll('#views button').forEach(b => b.onclick = () => setView(b.dataset.view));
document.querySelectorAll('#opens button').forEach(b => b.onclick = () => toggleOpen(b.dataset.open));
$('btnGarageBack').onclick = () => { leaveGarage(); showMenu(); };
$('btnStart').onclick = () => { audio.unlock(); goFullscreen(); leaveGarage(); startRace(); };
// obrót/zoom myszą i dotykiem
{
  const pts = new Map(); let pinch = 0;
  canvas.addEventListener('pointerdown', e => { if (G.state !== 'garage') return; pts.set(e.pointerId, {x: e.clientX, y: e.clientY}); canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (G.state !== 'garage' || !pts.has(e.pointerId)) return;
    const p = pts.get(e.pointerId);
    if (pts.size === 1) {
      const s = orbit.view === 'interior' ? 0.004 : 0.007;
      orbit.theta -= (e.clientX - p.x) * s;
      orbit.phi = clamp(orbit.phi - (e.clientY - p.y) * s, orbit.view === 'interior' ? 1.0 : 0.35, orbit.view === 'interior' ? 2.1 : 1.52);
      orbit.idle = 0;
    }
    p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) orbit.dist = clamp(orbit.dist * pinch / d, orbit.min, orbit.max);
      pinch = d;
    }
  });
  const up = e => { pts.delete(e.pointerId); pinch = 0; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { if (G.state === 'garage') { e.preventDefault(); orbit.dist = clamp(orbit.dist * (1 + Math.sign(e.deltaY) * 0.1), orbit.min, orbit.max); } }, {passive: false});
}
function updateGarage(dt) {
  orbit.idle += dt;
  if (orbit.view === 'body' && orbit.idle > 4) orbit.theta += dt * 0.15;
  updateOpenings(G.player, dt);
  const {theta, phi, target} = orbit;
  const dist = orbit.dist * clamp(0.85 / gCamera.aspect, 1, 2); // pionowy ekran: odsuń kamerę, by auto się mieściło
  gCamera.position.set(target.x + dist * Math.sin(phi) * Math.sin(theta), target.y + dist * Math.cos(phi), target.z + dist * Math.sin(phi) * Math.cos(theta));
  gCamera.lookAt(target);
  if (orbit.view === 'interior') { // spojrzenie z fotela kierowcy
    gCamera.position.copy(target);
    gCamera.lookAt(target.x - Math.sin(phi) * Math.sin(theta), target.y - Math.cos(phi), target.z - Math.sin(phi) * Math.cos(theta));
  }
  gCamera.fov = orbit.view === 'interior' ? 70 : 45; gCamera.updateProjectionMatrix();
}

// ---------- duch (zapis najlepszego okrążenia w jeździe na czas)
const GHOST_KEY = 'ridegame.riviera.ghost';
function loadGhost() { try { return JSON.parse(localStorage.getItem(GHOST_KEY)); } catch { return null; } }
function saveGhost(rec, lap) { try { localStorage.setItem(GHOST_KEY, JSON.stringify({lap, car: records.car, dt: 0.1, data: rec})); } catch {} }
function updateGhost() {
  const gh = G.ghost, R = G.race, me = R && R.me;
  const d = gh.data;
  if (!d || G.mode !== 'trial' || !me || !me.started || me.finished) { gh.group.visible = false; return; }
  const t = (R.clock - me.lapStart) / d.dt - 1, n = d.data.length / 5;
  if (t < 0 || t >= n - 1) { gh.group.visible = false; return; }
  const i = Math.floor(t), f = t - i, a = d.data, k = i * 5, l = k + 5;
  const lerp = (o) => a[k + o] + (a[l + o] - a[k + o]) * f;
  let dy = a[l + 3] - a[k + 3]; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  gh.group.position.set(lerp(0), lerp(1), lerp(2));
  gh.group.rotation.set(lerp(4), a[k + 3] + dy * f, 0, 'YXZ');
  gh.group.visible = true;
}

// ---------- wyścig
function hideRivals(hide) { G.rivals.forEach(r => r.car.group.visible = !hide); }
const GRID = [[-10.5, 2.6], [-17, -2.6], [-23.5, 2.6]];
function startRace() {
  G.phys = new CarPhysics(G.track, G.dims.barrier, G.dims.hw, G.dims.hl, variant().spec);
  const P = G.phys;
  P.reset(-4, 0); // 4 m przed linią, kierunek +Z
  input.reset();
  const racers = G.mode === 'race' ? G.rivals : [];
  hideRivals(G.mode !== 'race');
  G.rivals.forEach((r, i) => r.reset(GRID[i][0], GRID[i][1]));
  let seed = 12345;
  G.rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  G.race = {
    clock: 0, go: false, countdown: 3.0, beep: 4, racers,
    me: {dist: -4, started: false, startTime: 0, nextGate: 0, lap: 0, lapStart: 0, lapDist: 0, laps: [], gateTimes: [], finished: false, finishTime: 0, bestLap: Infinity},
    finishOrder: [], wrong: 0, endTimer: 0, resetCooldown: 0
  };
  G.playerAgent = {s: P.s, lat: 0, v: 0};
  G.state = 'countdown';
  for (const f of Object.values(G.fx)) f.clear();
  G.ghost.data = G.mode === 'trial' ? loadGhost() : null;
  G.ghost.group.visible = false;
  if (G.ghost.data) setTimeout(() => toast('Duch rekordu: ' + fmt(G.ghost.data.lap)), 3200);
  G.acc = 0;
  syncPlayer(0); snapCamera();
  $('countdown').classList.remove('hidden');
  $('hPosOf').textContent = '/' + (racers.length + 1);
  $('hBest').textContent = fmt(records[G.mode + 'Lap'] ?? Infinity);
  $('wrongWay').classList.add('hidden');
  $('hSplit').className = 'split';
  buildProgress();
  showScreen(null);
}

function crossedForward(prev, cur, gateS) {
  const t = G.track, ds = t.delta(prev, cur);
  if (!(ds > 0 && ds < 25)) return false;
  const dg = t.delta(prev, gateS);
  return dg > 0 && dg <= ds;
}

function updatePlayerProgress(prevS) {
  const R = G.race, me = R.me, P = G.phys, t = G.track;
  const ds = t.delta(prevS, P.s);
  if (Math.abs(ds) > 25) return; // skok (nie powinien wystąpić) – ignoruj
  me.dist += ds; me.lapDist += ds;
  if (me.finished) return;
  const g = me.nextGate;
  if (!crossedForward(prevS, P.s, G.gateS[g])) return;
  if (g === 0) {
    if (!me.started) { // pierwsze przekroczenie linii uruchamia pomiar
      me.started = true; me.startTime = R.clock; me.lapStart = R.clock; me.lap = 1; me.lapDist = 0; me.nextGate = 1; me.rec = []; me.recT = 0;
      toast('Start pomiaru!');
      return;
    }
    if (me.lapDist < t.length * 0.95) return; // zabezpieczenie przed skrótem
    const lapT = R.clock - me.lapStart;
    me.laps.push(lapT);
    const prevBest = records[G.mode + 'Lap'] ?? Infinity;
    me.bestLap = Math.min(me.bestLap, lapT);
    if (G.mode === 'trial' && lapT < (G.ghost.data ? G.ghost.data.lap : Infinity)) { saveGhost(me.rec, lapT); G.ghost.data = loadGhost(); }
    if (lapT < prevBest) { records[G.mode + 'Lap'] = lapT; records[G.mode + 'Splits'] = [0, ...me.gateTimes.slice(1, 4)]; store.save(records); $('hBest').textContent = fmt(lapT); }
    showSplit('Okr. ' + me.lap, lapT, prevBest);
    if (me.lap >= LAPS) { finishPlayer(); return; }
    toast(`Okrążenie ${me.lap}: ${fmt(lapT)}${lapT < prevBest ? ' · REKORD!' : ''}`);
    me.lap++; me.lapStart = R.clock; me.lapDist = 0; me.gateTimes = []; me.nextGate = 1; me.rec = []; me.recT = 0;
  } else {
    me.gateTimes[g] = R.clock - me.lapStart;
    const ref = records[G.mode + 'Splits'];
    showSplit('Sektor ' + g, me.gateTimes[g], ref ? ref[g] : undefined);
    me.nextGate = (g + 1) % 4;
  }
}

function finishPlayer() {
  const R = G.race, me = R.me;
  me.finished = true; me.finishTime = R.clock;
  R.finishOrder.push('player');
  const total = R.clock - me.startTime;
  me.total = total;
  me.newTotal = total < (records[G.mode + 'Total'] ?? Infinity);
  if (me.newTotal) { records[G.mode + 'Total'] = total; store.save(records); }
  G.state = 'finished';
  R.endTimer = 2.5;
  toast('META! ' + fmt(total));
}

function updateRivalProgress(r) {
  const R = G.race, L = G.track.length;
  if (!r.started && r.dist >= 0) { r.started = true; r.startTime = R.clock; r.lapStart = R.clock; r.lap = 1; }
  if (r.started && !r.finished && r.dist >= r.lap * L) {
    const lt = R.clock - r.lapStart; r.laps.push(lt); r.bestLap = Math.min(r.bestLap, lt);
    r.lapStart = R.clock;
    if (r.lap >= LAPS) { r.finished = true; r.finishTime = R.clock; R.finishOrder.push(r); }
    else r.lap++;
  }
}

// kolizje auto–auto (3 okręgi wzdłuż nadwozia)
const CIRC = [-1.45, 0, 1.45], CR = 0.95;
function collideCars() {
  const P = G.phys;
  for (const r of G.race.racers) {
    if (Math.abs(G.track.delta(P.s, r.s)) > 8) continue;
    let best = null;
    for (const a of CIRC) for (const b of CIRC) {
      const px = P.x + Math.sin(P.yaw) * a, pz = P.z + Math.cos(P.yaw) * a;
      const rx = r.x + Math.sin(r.yaw) * b, rz = r.z + Math.cos(r.yaw) * b;
      const dx = px - rx, dz = pz - rz, d = Math.hypot(dx, dz);
      if (d < 2 * CR && (!best || d < best.d)) best = {d, nx: dx / (d || 1), nz: dz / (d || 1)};
    }
    if (!best) continue;
    const pen = 2 * CR - best.d;
    P.x += best.nx * pen * 0.6; P.z += best.nz * pen * 0.6;
    const lx = Math.cos(r.roadYaw), lz = -Math.sin(r.roadYaw);
    r.lat -= (best.nx * lx + best.nz * lz) * pen * 0.4;
    const rvx = Math.sin(r.yaw) * r.v, rvz = Math.cos(r.yaw) * r.v;
    const vrel = (P.vx - rvx) * best.nx + (P.vz - rvz) * best.nz;
    if (vrel < 0) {
      P.vx -= best.nx * vrel * 0.7; P.vz -= best.nz * vrel * 0.7;
      const along = -vrel * 0.5 * (best.nx * Math.sin(r.yaw) + best.nz * Math.cos(r.yaw));
      r.v = Math.max(0, r.v - along);
      r.latV -= (best.nx * lx + best.nz * lz) * Math.min(2, -vrel * 0.3);
      if (-vrel > 1.5) audio.impact(-vrel * 1.5), G.shake = Math.min(1, -vrel * 0.08);
    }
  }
  // rywale między sobą: rozsunięcie boczne
  const rs = G.race.racers;
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
    const a = rs[i], b = rs[j], ds = G.track.delta(a.s, b.s);
    if (Math.abs(ds) < 4.6 && Math.abs(a.lat - b.lat) < 2.0) {
      const push = (2.0 - Math.abs(a.lat - b.lat)) * 0.5 * Math.sign(a.lat - b.lat || 1);
      a.lat += push; b.lat -= push;
      if (ds > 0) a.v = Math.min(a.v, b.v); else b.v = Math.min(b.v, a.v);
    }
  }
}

G.override = null; // testy: wymuszone wejście
function simStep(dt) {
  const R = G.race, P = G.phys;
  if (G.state === 'countdown') {
    R.countdown -= dt;
    const n = Math.ceil(R.countdown);
    if (n !== R.beep && n >= 0) { R.beep = n; if (n > 0) audio.beep(false); showCount(n > 0 ? n : 'START'); }
    if (R.countdown <= 0) { G.state = 'race'; R.go = true; audio.beep(true); setTimeout(() => showCount(null), 700); }
    const inp = G.override || input.read(dt);
    P.rpm += ((SPEC.idle + inp.throttle * 5200) - P.rpm) * Math.min(1, dt * 6); // gaz na luzie
    P.throttleOut = inp.throttle;
    for (const r of R.racers) r.update(dt, [], G.data.barrierOffset, false, G.rng);
    return;
  }
  R.clock += dt;
  let inp;
  if (G.state === 'finished') {
    const rel = wrapA(P.yaw - P.roadYaw);
    inp = {throttle: P.vf < 8 ? 0.3 : 0, brake: P.vf > 14 ? 0.4 : 0, steer: clamp(-rel * 1.5 - P.lateral * 0.08, -1, 1), handbrake: false};
  } else inp = G.override || input.read(dt);
  const prevS = P.s;
  P.step(dt, inp);
  if (P.impact > 1.5) { audio.impact(P.impact); G.shake = Math.min(1, P.impact * 0.06); }
  if (P.shiftEvent) { audio.shift(); P.shiftEvent = 0; }
  updatePlayerProgress(prevS);
  { const me = R.me; // zapis trasy okrążenia dla ducha (10 Hz)
    if (me.started && !me.finished) { me.recT += dt; if (me.recT >= 0.1 - 1e-9) { me.recT -= 0.1; me.rec.push(+P.x.toFixed(2), +P.y.toFixed(3), +P.z.toFixed(2), +P.yaw.toFixed(4), +P.pitch.toFixed(4)); } } }
  const pa = G.playerAgent;
  pa.s = P.s; pa.lat = P.lateral; pa.v = P.vf; pa.speedNow = P.vf;
  const all = [...R.racers, pa];
  for (const r of R.racers) { r.update(dt, all, G.data.barrierOffset, true, G.rng); updateRivalProgress(r); }
  collideCars();
  // jazda pod prąd: auto skierowane przeciwnie do toru i jadące wstecz względem kierunku wyścigu
  const roadV = P.vx * Math.sin(P.roadYaw) + P.vz * Math.cos(P.roadYaw);
  const against = Math.abs(wrapA(P.yaw - P.roadYaw)) > 1.9 && roadV < -2;
  R.wrong = against ? R.wrong + dt : Math.max(0, R.wrong - dt * 2);
  R.wrongWay = R.wrong > 0.8;
  R.resetCooldown = Math.max(0, R.resetCooldown - dt);
  if (G.state === 'finished') {
    R.endTimer -= dt;
    if (R.endTimer <= 0) showResults();
  }
}

function showCount(v) {
  const el = $('countdown');
  if (v == null) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.textContent = v;
  el.classList.toggle('go', v === 'START');
}
let toastT = 0;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); toastT = 2.5; }

function doReset() {
  if (!['race', 'finished'].includes(G.state) || G.race.resetCooldown > 0) return;
  const P = G.phys, prevS = P.s;
  P.resetToRoad();
  G.race.me.dist += G.track.delta(prevS, P.s); // ta sama pozycja – bramki nie są zaliczane
  G.race.resetCooldown = 1;
  input.reset();
  syncPlayer(0); snapCamera();
}
input.on('reset', doReset);
input.on('cam', () => { if (['race', 'countdown', 'finished'].includes(G.state)) { G.camMode = (G.camMode + 1) % 3; snapCamera(); } });
input.on('pause', () => {
  if (G.state === 'race' || G.state === 'countdown') pauseGame();
  else if (G.state === 'paused') resumeGame();
});
input.on('mute', () => setMute(!audio.muted));
input.on('any', () => audio.unlock());
$('btnPauseTouch').onclick = () => pauseGame();

function pauseGame() {
  G.prevState = G.state; G.state = 'paused';
  audio.suspend(true);
  showScreen('pause');
}
function resumeGame() {
  G.state = G.prevState; G.acc = 0;
  audio.suspend(false);
  showScreen(null);
}
$('btnResume').onclick = resumeGame;
$('btnRestart').onclick = () => { audio.suspend(false); startRace(); };
$('btnQuit').onclick = () => { audio.suspend(false); showCount(null); showMenu(); };
function setMute(m) {
  audio.setMuted(m);
  $('btnSound').textContent = $('btnSoundMenu').textContent = 'Dźwięk: ' + (m ? 'wył.' : 'wł.');
}
$('btnSound').onclick = () => setMute(!audio.muted);
$('btnSoundMenu').onclick = () => { audio.unlock(); setMute(!audio.muted); };
setMute(audio.muted);
document.addEventListener('visibilitychange', () => { if (document.hidden && (G.state === 'race' || G.state === 'countdown')) pauseGame(); });

// ---------- wyniki
function standings() {
  const R = G.race, me = R.me, L = G.track.length;
  const list = [{name: 'TY', car: variant().name, me: true, dist: me.dist, finished: me.finished, finishTime: me.finishTime, startTime: me.startTime, bestLap: me.bestLap, v: G.phys.speed},
    ...R.racers.map(r => ({name: r.name, car: r.carName, dist: r.dist, finished: r.finished, finishTime: r.finishTime, startTime: r.startTime, bestLap: r.bestLap, v: r.v, ref: r}))];
  for (const e of list) {
    if (e.finished) { e.est = false; e.endClock = e.finishTime; }
    else { e.est = true; e.endClock = R.clock + Math.max(0, LAPS * L - e.dist) / Math.max(e.v, 25); }
  }
  return list;
}
function showResults() {
  G.state = 'results';
  const me = G.race.me;
  const list = standings().sort((a, b) => a.endClock - b.endClock);
  const pos = list.findIndex(e => e.me) + 1;
  $('resTitle').textContent = G.mode === 'race' ? `WYNIKI – ${pos}. MIEJSCE` : 'JAZDA NA CZAS – WYNIK';
  const win = list[0].endClock;
  $('resTable').innerHTML = '<tr><th>POZ</th><th>KIEROWCA</th><th>CZAS</th><th>STRATA</th><th>NAJL. OKR.</th></tr>' + list.map((e, i) =>
    `<tr class="${e.me ? 'me' : ''}"><td>${i + 1}</td><td>${e.name} <small style="color:#8fb0c0">${e.car}</small></td><td>${e.est ? '≈ ' : ''}${fmt(e.endClock - e.startTime)}</td><td>${i ? (e.est ? '≈ ' : '') + '+' + (e.endClock - win).toFixed(2) + ' s' : '—'}</td><td>${fmt(e.bestLap)}</td></tr>`).join('');
  $('resLaps').innerHTML = 'Twoje okrążenia: ' + me.laps.map((t, i) => `${i + 1}. <b>${fmt(t)}</b>`).join(' · ') +
    `<br>Rekord okrążenia (${G.mode === 'race' ? 'wyścig' : 'jazda na czas'}): <b>${fmt(records[G.mode + 'Lap'])}</b> · rekord całości: <b>${fmt(records[G.mode + 'Total'])}</b>${me.newTotal ? ' – NOWY REKORD!' : ''}` +
    '<br><small>Kolejność według przekroczenia mety. Czas liczony od pierwszego przejazdu przez linię startu.' + (list.some(e => e.est) ? ' ≈ – wynik szacowany dla kierowców, którzy jeszcze nie dojechali.' : '') + '</small>';
  showScreen('results');
}
$('btnAgain').onclick = () => startRace();
$('btnToGarage').onclick = () => openGarage();
$('btnToMenu').onclick = () => showMenu();

// ---------- synchronizacja modeli z symulacją
const tmpV = new THREE.Vector3();
function syncPlayer(dt) {
  const P = G.phys, car = G.player;
  car.group.position.set(P.x, P.y, P.z);
  car.group.rotation.set(P.pitch, P.yaw, 0, 'YXZ');
  // przechył nadwozia od przeciążeń (wizualny)
  const tr = clamp(-P.accLat * 0.0035, -0.035, 0.035), tp = clamp(P.accLong * 0.0028, -0.025, 0.025);
  car.body.rotation.z += (tr - car.body.rotation.z) * Math.min(1, dt * 6);
  car.body.rotation.x += (tp - car.body.rotation.x) * Math.min(1, dt * 6);
  animateWheels(car, P.vf, P.steer, dt);
  setBrakeLights(car, P.braking);
}
function syncRivals(dt) {
  for (const r of G.rivals) {
    const c = r.car;
    c.group.position.set(r.x, r.y, r.z);
    c.group.rotation.set(r.pitch, r.yaw, 0, 'YXZ');
    animateWheels(c, r.v, r.steer, dt);
    setBrakeLights(c, r.braking);
  }
}

// ---------- kamera
const cam = {pos: new THREE.Vector3(), look: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, 1)};
function inRange(s, [a, b], m = 0) { const t = G.track; return t.delta(a - m, s) >= 0 && t.delta(s, b + m) >= 0; }
function snapCamera() { cam.snap = true; }
function updateCamera(dt) {
  const P = G.phys, car = G.player;
  if (G.camOverride) { camera.position.fromArray(G.camOverride.p); camera.lookAt(...G.camOverride.l); return; }
  car.group.updateMatrixWorld();
  if (G.camMode === 2) { // kokpit
    camera.near = 0.05;
    camera.position.copy(car.head).applyMatrix4(car.body.matrixWorld);
    const q = new THREE.Quaternion().setFromRotationMatrix(car.body.matrixWorld);
    camera.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.06, Math.PI, 0)));
    camera.fov = 68; camera.updateProjectionMatrix();
    return;
  }
  camera.near = 0.1;
  const far = G.camMode === 1;
  const dist = far ? 8.6 : 6.0, h = far ? 3.0 : 2.05;
  // kierunek: przód auta, lekko w stronę wektora prędkości (poślizg)
  const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw);
  let dx = fx, dz = fz;
  if (P.vf > 4) { const sp = P.speed; dx = fx * 0.7 + P.vx / sp * 0.3; dz = fz * 0.7 + P.vz / sp * 0.3; }
  else if (P.vf < -2) { dx = fx; dz = fz; }
  const k = cam.snap ? 1 : 1 - Math.exp(-dt * 5.5);
  cam.fwd.x += (dx - cam.fwd.x) * k; cam.fwd.z += (dz - cam.fwd.z) * k;
  const fl = Math.hypot(cam.fwd.x, cam.fwd.z) || 1;
  const want = tmpV.set(P.x - cam.fwd.x / fl * dist, P.y + h, P.z - cam.fwd.z / fl * dist);
  const kp = cam.snap ? 1 : 1 - Math.exp(-dt * 9);
  cam.pos.lerp(want, kp);
  // zapobieganie przenikaniu przez ściany: kamera w obrębie barier, pod sufitem tunelu
  const n = G.track.nearest(cam.pos.x, cam.pos.z);
  const lim = G.data.barrierOffset - 0.45;
  if (Math.abs(n.lateral) > lim) {
    const over = n.lateral - Math.sign(n.lateral) * lim;
    cam.pos.x -= Math.cos(n.yaw) * over; cam.pos.z += Math.sin(n.yaw) * over;
  }
  const tunnel = inRange(n.s, G.tunnelS, 6);
  if (tunnel) cam.pos.y = Math.min(cam.pos.y, n.y + 3.6);
  cam.pos.y = Math.max(cam.pos.y, n.y + 0.9);
  const lookT = tmpV.set(P.x + fx * 2.5, P.y + 1.05, P.z + fz * 2.5);
  cam.look.lerp(lookT, cam.snap ? 1 : 1 - Math.exp(-dt * 14));
  camera.position.copy(cam.pos);
  if (G.shake > 0) { camera.position.x += (Math.random() - 0.5) * G.shake * 0.3; camera.position.y += (Math.random() - 0.5) * G.shake * 0.2; G.shake = Math.max(0, G.shake - dt * 3); }
  camera.lookAt(cam.look);
  G.boostFov = (G.boostFov || 0) + ((P.boost ? 9 : 0) - (G.boostFov || 0)) * Math.min(1, dt * 4);
  const fov = 60 + clamp(P.speed / 70, 0, 1) * 12 + G.boostFov;
  camera.fov += (fov - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix();
  cam.snap = false;
}

// ---------- oświetlenie lokalne: tunel
let tunnelMix = 0;
function updateLights(dt) {
  const P = G.phys;
  lights.follow(tmpV.set(P.x, P.y, P.z));
  const camN = G.track.nearest(camera.position.x, camera.position.z);
  const inT = inRange(camN.s, G.tunnelS, -3) && camera.position.y < camN.y + 6;
  tunnelMix += ((inT ? 1 : 0) - tunnelMix) * Math.min(1, dt * 3);
  lights.hemi.intensity = 0.32 - 0.22 * tunnelMix;
  scene.environmentIntensity = 0.6 - 0.42 * tunnelMix;
  // trzy lampy przemieszczające się z autem wzdłuż sufitu tunelu (rozstaw 12 m)
  const sp = 12, base = Math.floor(P.s / sp) * sp;
  lights.tunnelLights.forEach((l, i) => {
    const s = base + (i - 1) * sp + sp / 2;
    const on = inRange(s, G.tunnelS, -2);
    const p = G.track.sample(s, 0);
    l.position.set(p.x, p.y + 4.6, p.z);
    l.intensity = on ? 38 : 0;
  });
}

// ---------- efekty: ślady, dym, iskry, płomień nitro
const fxV = new THREE.Vector3(), fxW = new THREE.Vector3(), REAR = [new THREE.Vector3(0.81, 0, -1.32), new THREE.Vector3(-0.81, 0, -1.32)];
function updateFx(dt) {
  const P = G.phys, car = G.player, F = G.fx, running = dt > 0 && G.state !== 'countdown';
  if (running) {
    car.group.updateMatrixWorld();
    const sp = P.speed;
    const slide = clamp(P.slip * 1.2 + P.wheelspin + (P.handGrip < 0.9 && sp > 4 ? 0.6 : 0), 0, 2);
    const marking = sp > 3 && slide > 0.45;
    REAR.forEach((w, i) => {
      fxW.copy(w).applyMatrix4(car.group.matrixWorld);
      F.skid.add(i, fxW, marking);
      if (slide > 0.4 && Math.random() < slide * dt * 40) {
        fxV.set((Math.random() - 0.5) * 1.5 + P.vx * 0.15, 0.6 + Math.random() * 0.6, (Math.random() - 0.5) * 1.5 + P.vz * 0.15);
        F.smoke.spawn(fxW.setY(fxW.y + 0.25), fxV, {size: 0.9 + Math.random() * 0.5, life: 1.4 + Math.random(), alpha: clamp(0.1 + slide * 0.1, 0, 0.3), color: [0.86, 0.86, 0.86]});
      }
    });
    if (P.contact && sp > 4) { // iskry przy barierze
      const side = Math.sign(P.lateral) || 1, lx = Math.cos(P.roadYaw), lz = -Math.sin(P.roadYaw);
      for (let k = 0; k < Math.min(6, sp / 4); k++) {
        const along = (Math.random() - 0.5) * 3.4;
        fxW.set(P.x + lx * side * G.dims.hw + Math.sin(P.yaw) * along, P.y + 0.35 + Math.random() * 0.3, P.z + lz * side * G.dims.hw + Math.cos(P.yaw) * along);
        fxV.set(-P.vx * 0.25 + (Math.random() - 0.5) * 4, 1.5 + Math.random() * 3, -P.vz * 0.25 + (Math.random() - 0.5) * 4);
        F.sparks.spawn(fxW, fxV, {size: 0.07 + Math.random() * 0.06, life: 0.3 + Math.random() * 0.35, alpha: 1, color: [1, 0.65 + Math.random() * 0.25, 0.25]});
      }
    }
    if (P.boost && car.exhaust) for (const e of car.exhaust) { // płomień nitro z wydechu
      fxW.copy(e).applyMatrix4(car.group.matrixWorld);
      const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw);
      for (let k = 0; k < 2; k++) {
        fxV.set(-fx * (5 + Math.random() * 3) + P.vx, (Math.random() - 0.3) * 0.6, -fz * (5 + Math.random() * 3) + P.vz);
        F.flame.spawn(fxW, fxV, {size: 0.28 + Math.random() * 0.12, life: 0.1 + Math.random() * 0.06, alpha: 0.9, color: k ? [0.35, 0.55, 1] : [1, 0.55, 0.2]});
      }
    }
  }
  const h = renderer.domElement.height;
  for (const f of [F.smoke, F.sparks, F.flame]) f.update(dt, camera, h);
}

// ---------- HUD
let hudT = 0, lastPos = 0;
function showSplit(label, t, ref) {
  const el = $('hSplit');
  if (ref == null || !isFinite(ref)) { el.className = 'split show neutral'; el.textContent = `${label}  ${fmt(t)}`; return; }
  const d = t - ref;
  el.className = 'split show ' + (d <= 0 ? 'good' : 'bad');
  el.textContent = `${label}  ${d <= 0 ? '−' : '+'}${Math.abs(d).toFixed(2)} s`;
}
const hex = c => '#' + c.toString(16).padStart(6, '0');
function buildProgress() {
  const box = $('hProg');
  box.innerHTML = '<div class="fill"></div>' + [1, 2].map(i => `<div class="lapMark" style="left:${(i / LAPS * 100).toFixed(2)}%"></div>`).join('') +
    G.race.racers.map((r, i) => `<div class="dot" data-i="${i}" style="background:${hex(r.color)}"></div>`).join('') + '<div class="dot me" style="background:#35d0f0"></div>';
}
function updateProgress() {
  const L = G.track.length * LAPS, box = $('hProg'), f = d => (clamp(d / L, 0, 1) * 100).toFixed(2) + '%';
  box.querySelector('.fill').style.width = f(G.race.me.dist);
  box.querySelector('.dot.me').style.left = f(G.race.me.dist);
  box.querySelectorAll('.dot[data-i]').forEach(el => { el.style.left = f(G.race.racers[+el.dataset.i].dist); });
}
// obrotomierz + prędkościomierz (canvas, rysowany w rozdzielczości ekranu)
const gauge = {cv: $('gauge')};
function drawGauge() {
  const cv = gauge.cv, g = cv.getContext('2d'), W = cv.width, c = W / 2, P = G.phys;
  const rpm = clamp(P.rpm, 0, 8000), A0 = Math.PI * 0.75, SW = Math.PI * 1.5, ang = v => A0 + SW * v / 8000;
  g.clearRect(0, 0, W, W);
  const bg = g.createRadialGradient(c, c, W * 0.1, c, c, W * 0.5);
  bg.addColorStop(0, 'rgba(14,32,46,.92)'); bg.addColorStop(1, 'rgba(4,10,16,.82)');
  g.fillStyle = bg; g.beginPath(); g.arc(c, c, W * 0.49, 0, 7); g.fill();
  g.lineWidth = W * 0.006; g.strokeStyle = 'rgba(90,210,250,.45)'; g.stroke();
  const R = W * 0.4;
  g.lineCap = 'butt';
  g.lineWidth = W * 0.045; g.strokeStyle = 'rgba(255,255,255,.08)';
  g.beginPath(); g.arc(c, c, R, A0, A0 + SW); g.stroke();
  g.strokeStyle = 'rgba(255,60,50,.45)'; g.beginPath(); g.arc(c, c, R, ang(6800), A0 + SW); g.stroke();
  const shift = rpm > 6700;
  const grd = g.createLinearGradient(0, W, W, 0);
  grd.addColorStop(0, '#1a8fb0'); grd.addColorStop(0.55, '#35d0f0'); grd.addColorStop(0.8, '#ffb648'); grd.addColorStop(1, '#ff4133');
  g.strokeStyle = shift && (performance.now() % 160 < 80) ? '#ff4133' : grd;
  g.shadowColor = shift ? '#ff4133' : '#35d0f0'; g.shadowBlur = W * 0.04;
  g.beginPath(); g.arc(c, c, R, A0, ang(rpm)); g.stroke();
  g.shadowBlur = 0;
  // podziałka
  g.fillStyle = '#cfe9f5'; g.font = `600 ${W * 0.055}px Segoe UI,Roboto,Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let k = 0; k <= 8; k++) {
    const a = ang(k * 1000), x = Math.cos(a), y = Math.sin(a);
    g.strokeStyle = k >= 7 ? '#ff6a5a' : 'rgba(255,255,255,.7)'; g.lineWidth = W * 0.008;
    g.beginPath(); g.moveTo(c + x * R * 0.83, c + y * R * 0.83); g.lineTo(c + x * R * 0.92, c + y * R * 0.92); g.stroke();
    g.fillStyle = k >= 7 ? '#ff6a5a' : '#cfe9f5';
    g.fillText(k, c + x * R * 0.7, c + y * R * 0.7);
  }
  // wskazówka
  const a = ang(rpm);
  g.strokeStyle = '#ff5a3c'; g.lineWidth = W * 0.012; g.lineCap = 'round';
  g.beginPath(); g.moveTo(c + Math.cos(a) * R * 0.25, c + Math.sin(a) * R * 0.25); g.lineTo(c + Math.cos(a) * R * 0.96, c + Math.sin(a) * R * 0.96); g.stroke();
  // bieg, prędkość
  const gear = P.gear < 0 ? 'R' : Math.abs(P.vf) < 0.3 && P.throttleOut < 0.05 ? 'N' : String(P.gear);
  g.fillStyle = shift ? '#ff6a5a' : '#35d0f0'; g.font = `800 ${W * 0.2}px Segoe UI,Roboto,Arial`;
  g.fillText(gear, c, c - W * 0.07);
  g.fillStyle = '#fff'; g.font = `800 ${W * 0.13}px Segoe UI,Roboto,Arial`;
  g.fillText(Math.round(Math.abs(P.vf) * 3.6), c, c + W * 0.12);
  g.fillStyle = '#8fb0c0'; g.font = `600 ${W * 0.045}px Segoe UI,Roboto,Arial`;
  g.fillText('km/h', c, c + W * 0.2);
  // nitro: łuk w dolnej przerwie obrotomierza
  const n0 = Math.PI * 0.69, n1 = Math.PI * 0.31, nv = clamp(P.nitro ?? 0, 0, 1);
  g.lineCap = 'round'; g.lineWidth = W * 0.03; g.strokeStyle = 'rgba(255,255,255,.1)';
  g.beginPath(); g.arc(c, c, R, n1, n0); g.stroke();
  if (nv > 0.01) {
    g.strokeStyle = P.boost ? '#9fd8ff' : '#2f7dff'; g.shadowColor = '#2f7dff'; g.shadowBlur = P.boost ? W * 0.05 : W * 0.02;
    g.beginPath(); g.arc(c, c, R, n0 - (n0 - n1) * nv, n0); g.stroke(); g.shadowBlur = 0;
  }
  g.fillStyle = nv >= 0.99 ? '#9fd8ff' : '#6f9bd8'; g.font = `800 ${W * 0.04}px Segoe UI,Roboto,Arial`;
  g.fillText('N₂O ' + Math.round(nv * 100) + '%', c, c + W * 0.45);
  // kontrolki: poślizg i hamulec ręczny / ABS
  const lamp = (txt, on, col, x) => { g.fillStyle = on ? col : 'rgba(255,255,255,.12)'; g.font = `800 ${W * 0.04}px Segoe UI,Roboto,Arial`; g.fillText(txt, x, c + W * 0.3); };
  lamp('POŚLIZG', P.slip > 0.35, '#ffb648', c - W * 0.14);
  lamp('HAMULEC', P.braking || P.handGrip < 0.99, '#ff5a4a', c + W * 0.14);
}
function updateHUD(dt) {
  drawMinimap();
  drawGauge();
  const P = G.phys, R = G.race, me = R.me;
  $('wrongWay').classList.toggle('hidden', !R.wrongWay);
  if (toastT > 0 && (toastT -= dt) <= 0) $('toast').classList.remove('show');
  if ((hudT -= dt) > 0) return;
  hudT = 0.1;
  const t = me.started ? (me.finished ? me.finishTime : R.clock) - me.startTime : 0;
  $('hTime').textContent = fmt(t);
  $('hLapTime').textContent = me.started && !me.finished ? fmt(R.clock - me.lapStart) : fmt(me.laps.at(-1) ?? 0);
  $('hLap').textContent = Math.max(1, Math.min(LAPS, me.lap));
  const list = standings().map(e => ({...e, key: e.finished ? 1e9 - e.finishTime : e.dist})).sort((a, b) => b.key - a.key);
  const pos = list.findIndex(e => e.me) + 1;
  if (pos !== lastPos) {
    $('hPos').textContent = pos;
    const box = $('hPos').parentElement; box.classList.remove('flash'); void box.offsetWidth; if (lastPos) box.classList.add('flash');
    lastPos = pos;
  }
  if (R.racers.length) updateProgress();
  const myDist = me.dist, sp = Math.max(G.phys.speed, 20);
  $('hDrivers').innerHTML = G.mode === 'race' ? list.map((e, i) => {
    const gap = (e.dist - myDist) / sp;
    const col = e.me ? '#35d0f0' : hex(e.ref.color);
    return `<div class="${e.me ? 'me' : ''}"><span class="n">${i + 1}</span><i style="background:${col}"></i><span>${e.me ? 'TY' : e.name}</span><span class="gap ${gap > 0 ? 'ahead' : ''}">${e.me ? '' : (gap > 0 ? '−' : '+') + Math.abs(gap).toFixed(1) + ' s'}</span></div>`;
  }).join('') : '';
}

// ---------- pętla
let last = performance.now(), fpsAcc = 0, fpsN = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000; last = now;
  dt = Math.min(dt, 0.1); // ograniczenie skoku czasu (np. po zmianie karty)
  shared.time.value += dt;
  adaptResolution(dt); // przed renderem: zmiana rozmiaru płótna czyści bufor
  const st = G.state;
  if (st === 'loading') return;
  if (st === 'garage') {
    updateGarage(dt);
    renderer.render(garage.scene, gCamera);
    return;
  }
  if (st === 'countdown' || st === 'race' || st === 'finished') {
    G.acc += dt;
    let n = 0;
    while (G.acc >= DT && n < 15) { simStep(DT); G.acc -= DT; n++; }
    if (n >= 15) G.acc = 0;
  }
  if (st === 'menu') { // ujęcie poglądowe w menu
    const tt = shared.time.value * 0.05;
    G.phys.reset(-4, 0); syncPlayer(0);
    G.rivals.forEach(r => { r.car.group.visible = false; });
    camera.position.set(Math.sin(tt) * 6.5, 1.5, -4 + Math.cos(tt) * 6.5);
    camera.lookAt(0, 0.7, -4);
    lights.follow(tmpV.set(0, 0, 0));
    renderer.render(scene, camera);
    return;
  }
  syncPlayer(dt);
  syncRivals(dt);
  if (G.race) updateGhost();
  if (st !== 'paused' && st !== 'results') updateCamera(dt);
  if (st !== 'paused') updateFx(st === 'results' ? 0 : dt);
  updateLights(dt);
  if (G.race) updateHUD(dt);
  const P = G.phys, running = st === 'race' || st === 'countdown' || st === 'finished';
  audio.update({boost: P.boost && running, rpm: P.rpm, throttle: P.throttleOut, speed: P.speed, slip: running ? clamp(P.slip + P.wheelspin * 0.8 + (P.contact && P.speed > 5 ? 0.4 : 0), 0, 1.5) : 0, active: running});
  renderer.render(scene, camera);
}
// dynamiczna rozdzielczość na słabszych urządzeniach
function adaptResolution(dt) {
  fpsAcc += dt; fpsN++;
  if (fpsAcc < 2) return;
  const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0;
  let r = pixelRatio;
  if (fps < 40) {
    if (r > minRatio) r = Math.max(minRatio, r - 0.25);
    else lights.setShadowSize(1024); // przy minimalnej rozdzielczości obniż tylko cienie
  } else if (fps > 57 && r < maxRatio) r = Math.min(maxRatio, r + 0.25);
  if (r !== pixelRatio) { pixelRatio = r; renderer.setPixelRatio(r); resize(); }
}

// testy automatyczne: krokowa symulacja bez renderowania
G.simulate = (sec, inputFn) => {
  const steps = Math.round(sec / DT);
  for (let i = 0; i < steps; i++) {
    G.override = inputFn ? inputFn(G) : G.override;
    if (!['countdown', 'race', 'finished'].includes(G.state)) break;
    simStep(DT);
  }
  G.override = null;
  syncPlayer(0); syncRivals(0);
};
G.startRace = m => { G.mode = m || 'race'; if (G.player.group.parent !== scene) leaveGarage(); startRace(); };
G.openGarage = openGarage; G.leaveGarage = leaveGarage; G.toggleOpen = toggleOpen; G.setView = setView; G.doReset = doReset;
G.teleport = (s, lat = 0) => { G.phys.reset(s, lat); syncPlayer(0); snapCamera(); };
G.showMenu = showMenu; G.updateFx = updateFx; G.syncRivals = syncRivals; G.audio = audio; G.input = input; G.syncPlayer = syncPlayer; G.camera = camera; G.renderer = renderer; G.scene = scene; G.inRange = inRange;

requestAnimationFrame(frame);
loadAll();
