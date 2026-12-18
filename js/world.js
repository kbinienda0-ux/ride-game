// Świat: renderer, niebo, oświetlenie, mapa Coastal City Riviera i jej materiały.
import * as THREE from 'three';
import {Sky} from 'three/addons/objects/Sky.js';
import {batchScenery} from '../batch.mjs';

export const SUN_DIR = new THREE.Vector3(0.62, 0.5, 0.6).normalize(); // ciepłe popołudniowe słońce
export const shared = {time: {value: 0}};

export function createRenderer(canvas, lowEnd) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'}); // MSAA zawsze – bez schodków
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

export function createSky(renderer, scene) {
  const sky = new Sky();
  sky.scale.setScalar(9000);
  const u = sky.material.uniforms;
  u.turbidity.value = 2.6;
  u.rayleigh.value = 1.35;
  u.mieCoefficient.value = 0.003;
  u.mieDirectionalG.value = 0.84;
  u.sunPosition.value.copy(SUN_DIR).multiplyScalar(1000);
  sky.frustumCulled = false;
  scene.add(sky);
  // Mapa otoczenia z nieba: odbicia na lakierze, szybach i wodzie
  const envScene = new THREE.Scene();
  const sky2 = new Sky();
  sky2.material.uniforms = THREE.UniformsUtils.clone(u);
  sky2.scale.setScalar(50);
  envScene.add(sky2);
  // ciepła „ziemia” w dolnej półkuli, żeby odbicia nie były czarne
  const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 32), new THREE.MeshBasicMaterial({color: 0x5a6650, side: THREE.DoubleSide}));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -3;
  envScene.add(ground);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(envScene, 0.02, 0.1, 200).texture;
  pmrem.dispose();
  scene.environment = env;
  scene.environmentIntensity = 0.6;
  scene.fog = new THREE.FogExp2(new THREE.Color(0xb7cbd8), 0.00036);
  return {sky, env};
}

export function createLights(scene, lowEnd) {
  const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8a7a5a, 0.32);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffeccc, 3.9);
  sun.castShadow = true;
  const size = 2048;
  sun.shadow.mapSize.set(size, size);
  const ext = 38; // mniejszy obszar = ostrzejsze cienie przy aucie
  Object.assign(sun.shadow.camera, {left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 400});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 2;
  sun.shadow.bias = -0.0002;
  scene.add(sun, sun.target);
  // Lokalne światła tunelu – oświetlają też karoserię (stale w scenie, intensywność 0 poza tunelem)
  const tunnelLights = [];
  for (let i = 0; i < 3; i++) {
    const l = new THREE.PointLight(0xdff0ff, 0, 16, 1.6);
    scene.add(l);
    tunnelLights.push(l);
  }
  const tmp = new THREE.Vector3();
  return {
    hemi, sun, tunnelLights,
    setShadowSize(n) { // obniżanie jakości cieni zamiast rozdzielczości obrazu
      if (sun.shadow.mapSize.x === n) return;
      sun.shadow.mapSize.set(n, n);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    },
    follow(focus) {
      // cienie tylko blisko gracza; przyciąganie do siatki texeli zmniejsza migotanie
      tmp.copy(focus);
      const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), SUN_DIR.clone().negate(), new THREE.Vector3(0, 1, 0));
      const inv = m.clone().invert();
      const texel = ext * 2 / sun.shadow.mapSize.x;
      tmp.applyMatrix4(inv);
      tmp.x = Math.round(tmp.x / texel) * texel;
      tmp.y = Math.round(tmp.y / texel) * texel;
      tmp.applyMatrix4(m);
      sun.target.position.copy(tmp);
      sun.position.copy(tmp).addScaledVector(SUN_DIR, 180);
      sun.target.updateMatrixWorld();
    }
  };
}

// --- shader helpers ---------------------------------------------------------
const NOISE = /* glsl */`
float rgHash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float rgNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(rgHash(i),rgHash(i+vec2(1,0)),f.x),mix(rgHash(i+vec2(0,1)),rgHash(i+vec2(1,1)),f.x),f.y);}
`;

function addWorldPos(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vRgWorld;')
    .replace('#include <project_vertex>', `#include <project_vertex>
  {
   vec4 rgw = vec4(transformed,1.0);
   #ifdef USE_INSTANCING
    rgw = instanceMatrix * rgw;
   #endif
   vRgWorld = (modelMatrix * rgw).xyz;
  }`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRgWorld;\n' + NOISE);
}

function waterMaterial(src) {
  const m = new THREE.MeshStandardMaterial({
    map: src.map, vertexColors: true, color: 0xffffff, roughness: 0.055, metalness: 0.0,
    side: THREE.FrontSide, envMapIntensity: 1.15
  });
  m.name = 'Mediterranean_Water';
  m.onBeforeCompile = shader => {
    shader.uniforms.uTime = shared.time;
    addWorldPos(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\n')
      .replace('#include <map_fragment>', `#include <map_fragment>
  diffuseColor.rgb *= 0.62;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
   vec2 p = vRgWorld.xz;
   float dist = length(vRgWorld - cameraPosition);
   float fade = 1.0 - smoothstep(60.0, 900.0, dist);
   float fine = 1.0 - smoothstep(20.0, 160.0, dist);
   vec2 g = vec2(0.0);
   // fale kierunkowe: (kierunek, amplituda*k, k, prędkość)
   #define W(dx,dy,ak,k,w,f) { vec2 d=normalize(vec2(dx,dy)); float ph=dot(d,p)*k+uTime*w; g += d*ak*cos(ph)*f; }
   W( 0.8, 0.6, 0.060, 0.22, 0.85, 1.0)
   W( 0.3, 1.0, 0.050, 0.37, 1.10, 1.0)
   W(-0.6, 0.8, 0.040, 0.61, 1.45, fade)
   W( 1.0,-0.2, 0.035, 1.05, 1.90, fade)
   W( 0.2, 0.9, 0.030, 1.90, 2.60, fine)
   W(-0.9,-0.3, 0.025, 3.10, 3.40, fine)
   float n = rgNoise(p*0.9 + uTime*0.25) - rgNoise(p*0.9 - uTime*0.21 + 17.0);
   g += vec2(n, -n) * 0.06 * fine;
   vec3 nw = normalize(vec3(-g.x, 1.0, -g.y));
   normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
  }`);
  };
  return m;
}

function asphaltMaterial(src, maxAniso) {
  const m = src;
  if (m.map) {
    m.map.anisotropy = maxAniso;
    const r = m.map.clone();
    r.colorSpace = THREE.NoColorSpace;
    r.anisotropy = maxAniso;
    r.needsUpdate = true;
    m.roughnessMap = r;
    m.bumpMap = r;
    m.bumpScale = 1.4;
  }
  m.roughness = 0.92;
  m.metalness = 0.0;
  m.envMapIntensity = 0.55;
  m.onBeforeCompile = shader => {
    addWorldPos(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
  float rgLum = dot(diffuseColor.rgb, vec3(0.299,0.587,0.114));
  float rgPaint = smoothstep(0.35, 0.6, rgLum);
  {
   vec2 wp = vRgWorld.xz;
   float big = rgNoise(wp*0.045)*0.6 + rgNoise(wp*0.17)*0.4;            // łaty, naprawy
   float grit = rgNoise(wp*7.3)*0.5 + rgNoise(wp*19.0)*0.5;              // kruszywo
   float tone = mix(0.86, 1.08, big) * mix(0.93, 1.05, grit);
   diffuseColor.rgb *= mix(tone, 1.0, rgPaint*0.7);
   diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(1.02,1.0,0.97), 0.5);
  }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  {
   float g2 = rgNoise(vRgWorld.xz*11.0);
   roughnessFactor = clamp(roughnessFactor * mix(0.86, 1.04, g2), 0.45, 1.0);
   roughnessFactor = mix(roughnessFactor, 0.58, rgPaint);  // farba jest gładsza
  }`);
  };
  m.customProgramCacheKey = () => 'rg-asphalt';
  m.needsUpdate = true;
  return m;
}

function windMaterial(src, amp, key) {
  const m = src.clone();
  m.name = src.name + '_' + key;
  m.onBeforeCompile = shader => {
    shader.uniforms.uTime = shared.time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  {
   #ifdef USE_INSTANCING
    vec3 ip = instanceMatrix[3].xyz;
   #else
    vec3 ip = modelMatrix[3].xyz;
   #endif
   float h = max(position.y, 0.0);
   float ph = ip.x*0.11 + ip.z*0.07;
   float gust = 0.65 + 0.35*sin(uTime*0.31 + ip.x*0.01);
   float sw = (sin(uTime*1.25 + ph) * 0.7 + sin(uTime*2.9 + ph*1.9) * 0.3) * gust;
   float k = ${amp.toFixed(5)} * h * h;
   transformed.x += sw * k;
   transformed.z += cos(uTime*1.07 + ph*1.3) * 0.5 * k * gust;
  }`);
  };
  m.customProgramCacheKey = () => 'rg-wind-' + key;
  return m;
}

const NO_CAST = /^(SM_Shore_Relief|SM_Water_Cove|SM_Sea_Horizon|SM_Distant_Headlands|SM_Surf|SM_Track_Road|SM_Track_Kerbs|SM_Track_Bed|SM_Parks|Terrain|Water)/;
const NO_RECEIVE = /^(SM_Sea_Horizon|SM_Distant_Headlands|SM_Water_Cove|Water)/;

// Przygotowuje załadowaną scenę mapy (pozycja zerowa, bez zmiany geometrii).
export function prepareMap(gltf, renderer) {
  const root = gltf.scene;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const mats = {};
  let vegMat = null, palmMat = null, flagMat = null;
  const info = {road: null, tunnelMeshes: [], checkpoints: []};
  root.traverse(o => {
    if (o.name.startsWith('CP_')) info.checkpoints.push(o);
    if (!o.isMesh) return;
    const mname = o.material.name;
    mats[mname] = o.material;
    if (o.name === 'SM_Track_Road') info.road = o;
    if (/^SM_Track_(Tunnel|Portal|Lighting)|^SM_Gallery/.test(o.name)) info.tunnelMeshes.push(o);
    o.castShadow = !NO_CAST.test(o.name);
    o.receiveShadow = !NO_RECEIVE.test(o.name);
  });
  // Woda zatoki i horyzont morza: animowane fale, odbicia nieba, odblaski słońca.
  let water = null;
  root.traverse(o => {
    if (!o.isMesh) return;
    if (/^(SM_Water_Cove|SM_Sea_Horizon)/.test(o.name)) {
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      water = water || waterMaterial(o.material);
      o.material = water;
    }
    if (/^SM_Shore_Relief/.test(o.name) && !o.geometry.attributes.normal) {
      // teren: gładkie normalne zamiast płaskiego cieniowania (geometria bez zmian)
      o.geometry.computeVertexNormals();
      o.material.flatShading = false;
      o.material.needsUpdate = true;
      if (o.material.map) o.material.map.anisotropy = maxAniso;
    }
  });
  // filtrowanie anizotropowe wszystkich tekstur mapy (ostre pod kątem, bez „mydła” i migotania)
  root.traverse(o => { if (o.isMesh && o.material.map) { o.material.map.anisotropy = maxAniso; o.material.map.needsUpdate = true; } });
  // Asfalt
  if (mats.Asphalt) asphaltMaterial(mats.Asphalt, maxAniso);
  // Światła tunelu świecą mocniej
  if (mats['Tunnel lights']) mats['Tunnel lights'].emissiveIntensity = 3.2;
  if (mats.Riviera) { mats.Riviera.roughness = 0.82; mats.Riviera.envMapIntensity = 0.7; }
  // Roślinność i flagi kołyszą się na wietrze (osobny klon materiału, wspólny dla grupy, więc batching działa)
  for (const o of [...root.children]) {
    if (!o.isMesh) continue;
    if (/^(Pine|Cypress)\d/.test(o.name)) o.material = vegMat ||= windMaterial(o.material, 0.0022, 'tree');
    else if (/^Palm\d/.test(o.name)) o.material = palmMat ||= windMaterial(o.material, 0.0035, 'palm');
    else if (/^Flag\d/.test(o.name)) o.material = flagMat ||= windMaterial(o.material, 0.02, 'flag');
  }
  root.updateMatrixWorld(true);
  const stats = batchScenery(THREE, root);
  root.updateMatrixWorld(true);
  info.batch = stats;
  return info;
}

// Garaż: osobna, studyjna scena.
export function createGarageScene(renderer, RoomEnvironment) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e161d);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environmentIntensity = 0.45;
  scene.fog = new THREE.Fog(0x0e161d, 12, 30);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardMaterial({color: 0x1a2229, roughness: 0.32, metalness: 0.2}));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(3.6, 64), new THREE.MeshStandardMaterial({color: 0x222c34, roughness: 0.25, metalness: 0.5}));
  disc.rotation.x = -Math.PI / 2; disc.position.y = 0.005; disc.receiveShadow = true;
  scene.add(disc);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(3.65, 0.03, 8, 96), new THREE.MeshBasicMaterial({color: 0x46d8ff}));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
  scene.add(ring);
  for (let i = 0; i < 5; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(6, 0.06, 0.18), new THREE.MeshBasicMaterial({color: 0xbfefff}));
    bar.position.set(0, 4.2, -6 + i * 3);
    scene.add(bar);
  }
  scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x20262c, 0.6));
  const key = new THREE.SpotLight(0xffffff, 55, 30, 0.7, 0.5, 1.5);
  key.position.set(3, 7, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0005;
  scene.add(key, key.target);
  const rim = new THREE.SpotLight(0x8fdcff, 30, 30, 0.8, 0.6, 1.5);
  rim.position.set(-4, 5, -5);
  scene.add(rim, rim.target);
  const carSlot = new THREE.Group();
  scene.add(carSlot);
  return {scene, carSlot, ring};
}

// Miękki cień kontaktowy pod autem (dociemnienie styku opon z asfaltem)
let blobTex = null;
export function makeContactShadow(length = 4.6, width = 2.1) {
  if (!blobTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 8, 64, 64, 64);
    grd.addColorStop(0, 'rgba(0,0,0,0.85)');
    grd.addColorStop(0.55, 'rgba(0,0,0,0.55)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    blobTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(width, length),
    new THREE.MeshBasicMaterial({map: blobTex, transparent: true, depthWrite: false, opacity: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2}));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.02;
  m.renderOrder = 1;
  return m;
}
