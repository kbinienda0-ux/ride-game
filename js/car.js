// Astra Sport R: przygotowanie modelu, koła, animacje garażowe, klony rywali.
import * as THREE from 'three';

export const TIRE_R = 0.335;
// Wersje auta zbudowane z części modelu Astra Sport R (pakiety aero, felgi, zaciski) + własne strojenie fizyki
const AERO = ['SM_Part_Spoiler_GT', 'SM_Part_Splitter', 'SM_Part_Diffuser', 'SM_Part_Skirt_L', 'SM_Part_Skirt_R'];
export const CARS = [
  {id: 'sportr', name: 'Astra Sport R', tag: 'Zbalansowana', desc: 'Pełny pakiet torowy: skrzydło GT, splitter, dyfuzor i progi.',
    paint: null, rim: null, caliper: null, hide: [], spec: {}},
  {id: 'street', name: 'Astra GT Street', tag: 'Szybka na prostych', desc: 'Bez pakietu aero: mniejszy opór i masa, ale słabszy docisk w zakrętach.',
    paint: 0xb9bec4, rim: 0x1a1a1c, caliper: 0xd4a010, hide: AERO, spec: {mass: 1285, cdA: 0.58, downforce: 0.35, mu: 1.27, power: 0.97}},
  {id: 'drift', name: 'Astra Drift Spec', tag: 'Poślizgi', desc: 'Więcej mocy, luźniejszy tył i mocniejszy ręczny. Bez splittera.',
    paint: 0xd9480f, rim: 0xf2f2f2, caliper: 0x1e88e5, hide: ['SM_Part_Splitter', 'SM_Part_Skirt_L', 'SM_Part_Skirt_R'], spec: {power: 1.14, rearGrip: 0.9, handMin: 0.4, mu: 1.28}},
  {id: 'attack', name: 'Astra Time Attack', tag: 'Przyczepność', desc: 'Największy docisk i przyczepność, kosztem prędkości maksymalnej.',
    paint: 0x15171a, rim: 0xc9a227, caliper: 0xe53935, hide: [], spec: {mass: 1300, downforce: 1.85, cdA: 0.86, mu: 1.37, power: 1.04}}
];
export const PAINTS = [
  {name: 'Fabryczny lakier wersji', color: null},
  {name: 'Rosso Corsa', color: 0x9b0b0b},
  {name: 'Biel perłowa', color: 0xd8d8d2},
  {name: 'Grafit', color: 0x1b1d20},
  {name: 'Żółty Solare', color: 0xd99a06},
  {name: 'Zieleń Riviera', color: 0x0c4a33},
  {name: 'Pomarańcz', color: 0xc2410c}
];
const FPS = 24;
const GROUPS = {
  doors: n => /^Hinge_Door_/.test(n),
  hood: n => /^Hinge_Hood$|^SM_Strut_Hood_/.test(n),
  hatch: n => /^Hinge_Hatch$|^SM_Strut_Hatch_/.test(n)
};
const OPEN_FRAME_DEFAULT = {doors: 54, hood: 93, hatch: 140};

function findNodes(root) {
  const get = n => root.getObjectByName(n);
  return {
    steer: [get('SO_Steer_FL'), get('SO_Steer_FR')],
    spin: ['FL', 'FR', 'RL', 'RR'].map(k => get('SO_Spin_' + k)),
    interior: get('SO_Interior'),
    engine: get('SO_Engine')
  };
}

function wrapCar(model, name) {
  const group = new THREE.Group();          // grupa sterująca: pozycja/yaw/pitch
  group.name = name;
  group.rotation.order = 'YXZ';
  const body = new THREE.Group();           // wizualny przechył nadwozia
  body.rotation.order = 'YXZ';
  body.add(model);
  group.add(body);
  return {group, body, model, nodes: findNodes(model), spinAngle: 0, steerAngle: 0};
}

export function preparePlayerCar(gltf) {
  const model = gltf.scene; // skala 1, bez dodatkowego obrotu
  const mats = {};
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    mats[o.material.name] = o.material;
  });
  const glass = mats.AS2_Glass;
  if (glass) {
    glass.transparent = true;
    glass.depthWrite = false;
    glass.envMapIntensity = 1.4;
    glass.opacity = Math.max(glass.opacity, 0.3);
  }
  model.traverse(o => { if (o.isMesh && o.material === glass) o.castShadow = false; });
  if (mats.AS2_Blue) { mats.AS2_Blue.envMapIntensity = 1.25; mats.AS2_Blue.userData.base = mats.AS2_Blue.color.clone(); }
  if (mats.AS2_Tail) mats.AS2_Tail.userData.base = mats.AS2_Tail.emissiveIntensity;
  // osobne materiały felg i zacisków (kolory zależne od wersji auta)
  const rim = mats.AS2_Alloy.clone(), cal = mats.AS2_Red.clone();
  rim.userData.base = rim.color.clone(); cal.userData.base = cal.color.clone();
  model.traverse(o => {
    if (!o.isMesh) return;
    const n = o.name + ' ' + (o.parent ? o.parent.name : '');
    if (/SM_Car_Wheel_/.test(n) && o.material === mats.AS2_Alloy) o.material = rim;
    if (/SM_Part_Caliper_/.test(n) && o.material === mats.AS2_Red) o.material = cal;
  });
  mats.Rim = rim; mats.Caliper = cal;
  const car = wrapCar(model, 'PlayerCar');
  car.mats = mats;
  // wymiary do kolizji (bez lusterek)
  const box = new THREE.Box3();
  const bodyMesh = model.getObjectByName('SM_Car_Body');
  model.updateMatrixWorld(true);
  model.traverse(o => { if (o.isMesh && !/Mirror|Door/.test(o.name)) box.expandByObject(o); });
  car.size = box.getSize(new THREE.Vector3());
  car.box = box;
  const seat = model.getObjectByName('SM_Seat_L');
  const sp = seat ? seat.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0.4, 0.3, -0.2);
  car.head = new THREE.Vector3(sp.x, 1.13, sp.z + 0.02);
  car.bodyMesh = bodyMesh;
  setupAnimations(car, gltf.animations[0]);
  return car;
}

function setupAnimations(car, clip) {
  const mixer = new THREE.AnimationMixer(car.model);
  car.mixer = mixer;
  car.anim = {};
  if (!clip) return;
  const closedT = 1 / FPS;
  for (const [key, test] of Object.entries(GROUPS)) {
    const tracks = clip.tracks.filter(tr => test(tr.name.split('.')[0]));
    if (!tracks.length) continue;
    const sub = new THREE.AnimationClip(key, clip.duration, tracks);
    const action = mixer.clipAction(sub);
    action.play();
    action.paused = true;
    action.time = closedT;
    // wyznacz klatkę pełnego otwarcia z kanału zawiasu (największy kąt względem klatki 1)
    let openT = OPEN_FRAME_DEFAULT[key] / FPS;
    const hinge = tracks.find(tr => /^Hinge_/.test(tr.name) && tr.name.endsWith('.quaternion'));
    if (hinge) {
      const v = hinge.values, q0 = new THREE.Quaternion().fromArray(v, 0), q = new THREE.Quaternion();
      let best = 0;
      for (let i = 0; i < hinge.times.length; i++) {
        q.fromArray(v, i * 4);
        const ang = q0.angleTo(q);
        if (ang > best + 1e-4) { best = ang; openT = hinge.times[i]; }
        if (hinge.times[i] * FPS > OPEN_FRAME_DEFAULT[key] + 1) break; // bierz pierwsze maksimum
      }
    }
    car.anim[key] = {action, closedT, openT, p: 0, target: 0};
  }
  mixer.update(0);
}

export function setOpenTarget(car, key, open) { if (car.anim[key]) car.anim[key].target = open ? 1 : 0; }

export function updateOpenings(car, dt) {
  let any = false;
  for (const a of Object.values(car.anim)) {
    if (a.p === a.target) continue;
    const sp = 1.4;
    a.p = a.target > a.p ? Math.min(a.target, a.p + dt * sp) : Math.max(a.target, a.p - dt * sp);
    const e = a.p * a.p * (3 - 2 * a.p);
    a.action.time = a.closedT + (a.openT - a.closedT) * e;
    any = true;
  }
  if (any) car.mixer.update(0);
}

export function closeAll(car) {
  for (const a of Object.values(car.anim)) { a.p = a.target = 0; a.action.time = a.closedT; }
  car.mixer.update(0);
}

const setCol = (m, hex) => { if (!m) return; if (hex == null) m.color.copy(m.userData.base); else m.color.setHex(hex).convertSRGBToLinear(); };
export function setPaint(car, idx, variant = car.variant || CARS[0]) {
  const p = PAINTS[idx] || PAINTS[0];
  setCol(car.mats.AS2_Blue, p.color ?? variant.paint);
}
// zastosuj wersję: widoczność części aero, felgi, zaciski, lakier
export function applyVariant(car, variant, paintIdx = 0) {
  car.variant = variant;
  for (const n of AERO) { const o = car.model.getObjectByName(n); if (o) o.visible = !variant.hide.includes(n); }
  setCol(car.mats.Rim, variant.rim);
  setCol(car.mats.Caliper, variant.caliper);
  setPaint(car, paintIdx, variant);
}

// Rywale: klony ze współdzieloną geometrią, uproszczonym (ukrytym) wnętrzem i własnym lakierem.
export function makeRival(player, colorHex, name, variant) {
  const model = player.model.clone(true);
  const paint = player.mats.AS2_Blue.clone();
  paint.userData.base = player.mats.AS2_Blue.userData.base;
  const rim = player.mats.Rim.clone(), cal = player.mats.Caliper.clone();
  rim.userData.base = player.mats.Rim.userData.base; cal.userData.base = player.mats.Caliper.userData.base;
  const tail = player.mats.AS2_Tail ? player.mats.AS2_Tail.clone() : null;
  const glass = player.mats.AS2_Glass.clone();
  glass.color.setRGB(0.02, 0.03, 0.04);
  glass.opacity = 0.82; // przyciemnione szyby – wnętrze nie jest renderowane
  const hide = /^(SO_Interior|SO_Engine|SM_EngineBay|SM_Battery_Coolant|SM_Boot_Liner|SM_Card_Door_|SM_Strut_|SM_Chassis_Liners|SM_Harness)/;
  model.traverse(o => {
    if (hide.test(o.name)) o.visible = false;
    if (!o.isMesh) return;
    if (o.material === player.mats.AS2_Blue) o.material = paint;
    else if (o.material === player.mats.Rim) o.material = rim;
    else if (o.material === player.mats.Caliper) o.material = cal;
    else if (tail && o.material === player.mats.AS2_Tail) o.material = tail;
    else if (o.material === player.mats.AS2_Glass) o.material = glass;
    o.castShadow = o.material !== glass && !/Part_Caliper|Part_Disc|Hub/.test(o.name);
    o.receiveShadow = false;
  });
  const car = wrapCar(model, name);
  car.mats = {AS2_Tail: tail, AS2_Blue: paint, Rim: rim, Caliper: cal};
  if (tail) tail.userData.base = player.mats.AS2_Tail.userData.base;
  applyVariant(car, {...variant, paint: colorHex}, 0);
  return car;
}

// Koła: skręt wokół lokalnej Y (tylko przód), obrót wokół lokalnej X według prędkości.
export function animateWheels(car, speed, steer, dt) {
  car.spinAngle = (car.spinAngle + speed / TIRE_R * dt) % (Math.PI * 2);
  for (const s of car.nodes.spin) if (s) s.rotation.x = car.spinAngle;
  // lekka geometria Ackermanna: koło wewnętrzne skręca mocniej
  const [fl, fr] = car.nodes.steer;
  const k = 0.12;
  if (fl) fl.rotation.y = steer * (1 + (steer > 0 ? k : -k));
  if (fr) fr.rotation.y = steer * (1 + (steer > 0 ? -k : k));
}

export function setBrakeLights(car, on) {
  const m = car.mats.AS2_Tail;
  if (m) m.emissiveIntensity = (m.userData.base || 2) * (on ? 3.2 : 1);
}
