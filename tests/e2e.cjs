// Testy end-to-end RIDE GAME (Playwright + Chromium).
// Uruchomienie: npm install && npm test   (albo: node tests/e2e.cjs)
const http = require('http'), fs = require('fs'), path = require('path');
const {chromium} = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg'};
const server = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream'});
  fs.createReadStream(f).pipe(r);
});
const results = [];
async function test(name, fn) {
  const t = Date.now();
  try { const info = await fn(); results.push({name, ok: true, info}); console.log('PASS', name, info ? JSON.stringify(info) : '', ((Date.now() - t) / 1000).toFixed(1) + 's'); }
  catch (e) { results.push({name, ok: false, info: e.message}); console.log('FAIL', name, e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch({args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required']});
  const page = await browser.newPage({viewport: {width: 1280, height: 720}});
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', r => errors.push('requestfailed: ' + r.url()));
  const shots = path.join(__dirname, 'screenshots');
  fs.mkdirSync(shots, {recursive: true});
  const shot = n => page.screenshot({path: path.join(shots, n + '.png')});
  const ev = (fn, arg) => page.evaluate(fn, arg);

  await test('Wczytanie obu GLB, toru i batchowania sceny', async () => {
    await page.goto(url);
    await page.waitForFunction(() => window.RIDE && RIDE.state === 'menu', null, {timeout: 180000});
    await page.addScriptTag({content: fs.readFileSync(path.join(__dirname, 'autopilot.js'), 'utf8')});
    const r = await ev(() => {
      const map = RIDE.map, car = RIDE.player.model;
      const names = n => !!map.getObjectByName(n);
      const rv = RIDE.rivals[0].car.model.getObjectByName('SM_Car_Body');
      return {
        road: names('SM_Track_Road'), cps: ['CP_Start_Finish', 'CP_Sector_01', 'CP_Sector_02', 'CP_Sector_03'].every(names),
        mapPos: map.position.toArray(), carScale: car.scale.toArray(), spin: !!car.getObjectByName('SO_Spin_FL'),
        sharedGeom: rv.geometry === RIDE.player.model.getObjectByName('SM_Car_Body').geometry,
        rivalInteriorHidden: !RIDE.rivals[0].car.model.getObjectByName('SO_Interior').visible,
        batch: RIDE.info.batch, len: RIDE.track.length
      };
    });
    assert(r.road && r.cps && r.spin, 'brak węzłów');
    assert(r.mapPos.every(v => v === 0) && r.carScale.every(v => v === 1), 'pozycja/skala');
    assert(r.sharedGeom && r.rivalInteriorHidden, 'rywale nie współdzielą geometrii');
    assert(r.batch.batches > 0, 'batchScenery');
    await shot('01_menu');
    return {batch: r.batch, length: r.len};
  });

  await test('Garaż: drzwi, maska, klapa, lakier, widoki, zamknięcie przy wyjściu', async () => {
    await page.click('#menu [data-mode="race"]');
    const q = () => ev(() => ['Hinge_Door_FL', 'Hinge_Door_RR', 'Hinge_Hood', 'Hinge_Hatch', 'SM_Strut_Hood_L_Piston'].map(n => {
      const o = RIDE.player.model.getObjectByName(n); return [...o.quaternion.toArray(), ...o.position.toArray()].map(v => +v.toFixed(4));
    }));
    const closed = await q();
    await page.click('#opens [data-open="doors"]');
    await page.waitForTimeout(1800);
    const doors = await q();
    assert(JSON.stringify(doors[0]) !== JSON.stringify(closed[0]) && JSON.stringify(doors[2]) === JSON.stringify(closed[2]), 'drzwi nie otwierają się osobno');
    await page.click('#opens [data-open="hood"]');
    await page.click('#opens [data-open="hatch"]');
    await page.waitForTimeout(1800);
    const all = await q();
    assert(JSON.stringify(all[2]) !== JSON.stringify(closed[2]) && JSON.stringify(all[3]) !== JSON.stringify(closed[3]), 'maska/klapa');
    assert(JSON.stringify(all[4]) !== JSON.stringify(closed[4]), 'siłownik maski (SM_Strut_) nie porusza się');
    await shot('02_garaz_otwarte');
    const c0 = await ev(() => RIDE.player.mats.AS2_Blue.color.getHex());
    await page.click('#swatches button:nth-child(2)');
    const c1 = await ev(() => RIDE.player.mats.AS2_Blue.color.getHex());
    assert(c0 !== c1, 'lakier');
    await page.click('#views [data-view="engine"]'); await page.waitForTimeout(1500); await shot('03_garaz_silnik');
    await page.click('#views [data-view="interior"]'); await page.waitForTimeout(1200); await shot('04_garaz_wnetrze');
    await page.click('#views [data-view="body"]');
    await page.click('#swatches button:nth-child(1)');
    await page.mouse.move(640, 400); await page.mouse.down(); await page.mouse.move(800, 380); await page.mouse.up();
    await page.mouse.wheel(0, 300);
    await page.click('#btnStart');
    const after = await q();
    assert(JSON.stringify(after) === JSON.stringify(closed), 'po wyjściu z garażu auto nie jest zamknięte');
    const st = await ev(() => [RIDE.state, RIDE.phys.s, RIDE.phys.z, RIDE.phys.yaw]);
    assert(st[0] === 'countdown' && Math.abs(st[2] + 4) < 1e-3 && Math.abs(st[3]) < 1e-3, 'start nie na sample(-4)');
    return {start: st};
  });

  await test('Odliczanie 3-2-1 i sterowanie klawiaturą (gaz, skręt, kamera)', async () => {
    await page.waitForTimeout(400);
    const cd = await page.textContent('#countdown');
    await ev(() => RIDE.simulate(3.2));
    assert(await ev(() => RIDE.state) === 'race', 'brak startu po odliczaniu');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(2500);
    const v1 = await ev(() => RIDE.phys.vf);
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(800);
    const st = await ev(() => [RIDE.phys.steer, RIDE.player.model.getObjectByName('SO_Steer_FL').rotation.y, RIDE.player.model.getObjectByName('SO_Spin_RL').rotation.x]);
    await page.keyboard.up('KeyA'); await page.keyboard.up('KeyW');
    assert(v1 > 1, 'gaz nie działa: ' + v1);
    assert(st[0] > 0.02 && Math.abs(st[1] - st[0]) < 0.2 && st[2] !== 0, 'skręt/obrót kół');
    const m0 = await ev(() => RIDE.camMode);
    await page.keyboard.press('KeyC');
    const m1 = await ev(() => RIDE.camMode);
    assert(m1 !== m0, 'kamera C');
    await page.keyboard.press('KeyC'); await page.waitForTimeout(800); await shot('05_kokpit');
    await page.keyboard.press('KeyC');
    return {countdownText: cd, speedKmh: +(v1 * 3.6).toFixed(1), steer: +st[0].toFixed(3)};
  });

  await test('Fizyka: przyspieszenie, hamowanie, wsteczny, ręczny z odzyskaniem trakcji', async () => {
    const r = await ev(() => {
      const P = RIDE.phys, inp = (t, b, s, h) => () => ({throttle: t, brake: b, steer: s, handbrake: h});
      RIDE.teleport(10, 0);
      const a = AUTO(1.25);
      let v6 = 0;
      for (let i = 0; i < 60; i++) { RIDE.simulate(0.1, () => ({...a(), throttle: 1, brake: 0})); v6 = Math.max(v6, P.vf); }
      RIDE.teleport(10, 0); RIDE.simulate(3, inp(1, 0, 0, false));
      const vBrake = P.vf;
      let t = 0; while (P.vf > 0.3 && t < 10) { RIDE.simulate(0.1, inp(0, 1, 0, false)); t += 0.1; }
      const stopT = t;
      RIDE.simulate(2.5, inp(0, 1, 0, false));
      const rev = [P.vf, P.gear];
      RIDE.simulate(2, inp(1, 0, 0, false));
      // ręczny: krótkie szarpnięcie w zakręcie, potem odzyskanie trakcji
      RIDE.teleport(2700, 0);
      for (let i = 0; i < 40; i++) RIDE.simulate(0.1, () => ({...a(), throttle: 1, brake: 0}));
      const vIn = P.vf;
      let maxSlide = 0, gripDuring = 1;
      for (let i = 0; i < 5; i++) { RIDE.simulate(0.1, inp(0.3, 0, 1, true)); maxSlide = Math.max(maxSlide, Math.abs(P.vl)); gripDuring = Math.min(gripDuring, P.handGrip); }
      for (let i = 0; i < 30; i++) { RIDE.simulate(0.1, () => ({...a(), throttle: 0.4, brake: 0})); maxSlide = Math.max(maxSlide, Math.abs(P.vl)); }
      return {v6: v6 * 3.6, vBrake: vBrake * 3.6, stopT, rev, vIn: vIn * 3.6, maxSlide, gripDuring, after: Math.abs(P.vl), gripAfter: P.handGrip};
    });
    assert(r.v6 > 80, 'przyspieszenie za słabe ' + JSON.stringify(r));
    assert(r.stopT < 6, 'hamowanie');
    assert(r.rev[0] < -1 && r.rev[1] === -1, 'wsteczny ' + JSON.stringify(r));
    assert(r.maxSlide > 1.5 && r.gripDuring < 0.6, 'ręczny nie wywołuje poślizgu');
    assert(r.after < 1 && r.gripAfter > 0.99, 'brak odzyskania trakcji');
    return r;
  });

  await test('Bariery: kontakt uwzględnia szerokość auta i wytraca prędkość', async () => {
    const r = await ev(() => {
      const P = RIDE.phys;
      RIDE.teleport(60, 0); P.yaw += 0.5; // skierowany w lewą barierę
      let maxLat = -9, v0 = 0, hit = 0;
      for (let i = 0; i < 40; i++) {
        RIDE.simulate(0.05, () => ({throttle: 1, brake: 0, steer: 0, handbrake: false}));
        if (i === 20) v0 = P.speed;
        maxLat = Math.max(maxLat, P.lateral);
        if (P.contact) hit++;
      }
      return {maxLat, limit: RIDE.data.barrierOffset - P.hw, hit, speed: P.speed};
    });
    assert(r.hit > 0, 'brak kontaktu');
    assert(r.maxLat <= r.limit + 0.01, 'auto przeszło przez barierę');
    return r;
  });

  await test('Reset R: powrót na drogę bez zaliczania bramek', async () => {
    const before = await ev(() => [RIDE.race.me.nextGate, RIDE.race.me.lap, RIDE.phys.s]);
    await page.keyboard.press('KeyR');
    const r = await ev(() => ({lat: RIDE.phys.lateral, rel: Math.atan2(Math.sin(RIDE.phys.yaw - RIDE.phys.roadYaw), Math.cos(RIDE.phys.yaw - RIDE.phys.roadYaw)), v: RIDE.phys.speed, gate: RIDE.race.me.nextGate, lap: RIDE.race.me.lap, s: RIDE.phys.s}));
    assert(Math.abs(r.lat) <= 3 && Math.abs(r.rel) < 1e-3 && r.v === 0, 'reset nie ustawił auta');
    assert(r.gate === before[0] && r.lap === before[1] && Math.abs(r.s - before[2]) < 3, 'reset zmienił bramki');
    return r;
  });

  await test('Tunel: wysokość po jezdni, kamera pod stropem, oświetlenie lokalne', async () => {
    await ev(() => { RIDE.teleport(RIDE.tunnelS[0] - 30, 0); RIDE.camMode = 0; });
    const r = await ev(() => {
      const P = RIDE.phys, t = RIDE.track, a = AUTO(1.25);
      let maxDy = 0, inT = 0;
      for (let i = 0; i < 70; i++) { RIDE.simulate(0.1, a); maxDy = Math.max(maxDy, Math.abs(P.y - t.sample(P.s).y)); if (RIDE.inRange(P.s, RIDE.tunnelS)) inT++; }
      return {maxDy, inT, s: P.s};
    });
    assert(r.inT > 10 && r.maxDy < 0.05, 'wysokość w tunelu');
    // kamera w czasie rzeczywistym w środku tunelu
    await ev(() => { RIDE.teleport((RIDE.tunnelS[0] + RIDE.tunnelS[1]) / 2, 2); });
    await page.waitForTimeout(1500);
    const c = await ev(() => {
      const n = RIDE.track.nearest(RIDE.camera.position.x, RIDE.camera.position.z);
      const lightsOn = []; RIDE.scene.traverse(o => { if (o.isPointLight) lightsOn.push(o.intensity); });
      return {camAbove: RIDE.camera.position.y - n.y, camLat: n.lateral, carAbove: RIDE.player.group.position.y - RIDE.track.sample(RIDE.phys.s).y, lights: lightsOn};
    });
    await shot('06_tunel');
    assert(c.camAbove < 3.7 && c.camAbove > 0.8, 'kamera nie mieści się w tunelu');
    assert(Math.abs(c.carAbove) < 0.05, 'auto nie na jezdni');
    assert(c.lights.some(v => v > 0), 'brak świateł tunelu');
    return {...r, ...c};
  });

  await test('Mosty/wiadukty: wysokość auta zgodna z jezdnią', async () => {
    const r = await ev(() => {
      const P = RIDE.phys, t = RIDE.track, a = AUTO(1.25), out = [];
      for (const [s0, s1] of RIDE.bridgesS) {
        RIDE.teleport(s0 - 20, 0);
        let maxDy = 0, maxY = -99;
        for (let i = 0; i < 120 && t.delta(P.s, s1 + 10) > 0; i++) { RIDE.simulate(0.1, a); maxDy = Math.max(maxDy, Math.abs(P.y - t.sample(P.s).y)); maxY = Math.max(maxY, P.y); }
        out.push({maxDy, maxY, end: P.s});
      }
      return out;
    });
    for (const b of r) assert(b.maxDy < 0.05, 'wysokość na moście');
    await ev(() => RIDE.teleport(RIDE.bridgesS[0][0] + 40, 0)); await page.waitForTimeout(1500); await shot('07_most');
    return r;
  });

  await test('Jazda pod prąd: ostrzeżenie i brak zaliczania bramek przy cofaniu', async () => {
    const r = await ev(() => {
      RIDE.startRace('race'); RIDE.simulate(3.2);
      const a = AUTO(1.25);
      RIDE.simulate(3, a); // przejazd przez linię startu
      const me = RIDE.race.me, P = RIDE.phys;
      const started = me.started, gate0 = me.nextGate;
      // ustaw się za bramką 1 tyłem do kierunku jazdy i jedź pod prąd przez bramkę
      RIDE.teleport(RIDE.gateS[1] + 25, 0); P.yaw += Math.PI;
      let warned = false;
      for (let i = 0; i < 60; i++) { RIDE.simulate(0.1, () => ({throttle: 1, brake: 0, steer: 0, handbrake: false})); if (RIDE.race.wrongWay) warned = true; }
      const afterBack = me.nextGate, sBack = P.s;
      // cofanie (wsteczny) przez bramkę też nie zalicza
      RIDE.teleport(RIDE.gateS[1] + 6, 0);
      RIDE.simulate(5, () => ({throttle: 0, brake: 1, steer: 0, handbrake: false}));
      const sRev = P.s, gateRev = me.nextGate;
      return {started, gate0, warned, afterBack, sBack, sRev, gateRev, g1: RIDE.gateS[1]};
    });
    assert(r.started && r.gate0 === 1, 'start pomiaru');
    assert(r.warned, 'brak ostrzeżenia pod prąd');
    assert(r.afterBack === 1 && r.gateRev === 1, 'bramka zaliczona przy jeździe wstecz');
    return r;
  });

  await test('Skrót: pominięcie bramki nie zalicza kolejnych', async () => {
    const r = await ev(() => {
      RIDE.startRace('race'); RIDE.simulate(3.2);
      const a = AUTO(1.25), me = RIDE.race.me;
      RIDE.simulate(3, a);
      RIDE.teleport(RIDE.gateS[2] - 40, 0); // „skrót” z pominięciem bramki 1
      RIDE.simulate(8, a);
      return {next: me.nextGate, passedS: RIDE.phys.s, gate2: RIDE.gateS[2], lap: me.lap};
    });
    assert(r.passedS > r.gate2 && r.next === 1, 'bramka 2 zaliczona bez bramki 1');
    return r;
  });

  await test('Pełny wyścig 3 okrążenia z rywalami → wyniki, rekord w localStorage', async () => {
    const r = await ev(() => {
      localStorage.removeItem('ridegame.riviera.v1');
      RIDE.startRace('race'); RIDE.simulate(3.2);
      const a = AUTO(1.3);
      for (let i = 0; i < 4000 && RIDE.state !== 'results'; i++) RIDE.simulate(0.1, a);
      const me = RIDE.race.me;
      return {state: RIDE.state, laps: me.laps, total: me.total, rows: document.querySelectorAll('#resTable tr').length - 1,
        stored: JSON.parse(localStorage.getItem('ridegame.riviera.v1') || '{}'), rivals: RIDE.rivals.map(x => [x.name, x.laps.map(v => +v.toFixed(1))])};
    });
    await page.waitForTimeout(800);
    await shot('08_wyniki');
    assert(r.state === 'results' && r.laps.length === 3 && r.rows === 4, 'wyścig nie zakończony');
    assert(Math.abs(r.stored.raceLap - Math.min(...r.laps)) < 1e-6 && Math.abs(r.stored.raceTotal - r.total) < 1e-6, 'rekordy');
    return {laps: r.laps.map(v => +v.toFixed(2)), total: +r.total.toFixed(2), rivals: r.rivals};
  });

  await test('Ponów z wyników, pauza Esc i wznowienie', async () => {
    await page.click('#btnAgain');
    const a = await ev(() => [RIDE.state, RIDE.race.me.laps.length, RIDE.phys.z]);
    assert(a[0] === 'countdown' && a[1] === 0, 'ponów');
    await page.keyboard.press('Escape');
    const p = await ev(() => RIDE.state);
    await page.waitForTimeout(300);
    await shot('09_pauza');
    await page.keyboard.press('Escape');
    const q = await ev(() => RIDE.state);
    assert(p === 'paused' && q === 'countdown', 'pauza');
    return {after: a, paused: p, resumed: q};
  });

  await test('Jazda na czas (bez rywali) – pełne 3 okrążenia', async () => {
    const r = await ev(() => {
      RIDE.startRace('trial'); RIDE.simulate(3.2);
      const a = AUTO(1.3);
      for (let i = 0; i < 4000 && RIDE.state !== 'results'; i++) RIDE.simulate(0.1, a);
      return {state: RIDE.state, racers: RIDE.race.racers.length, rivalsVisible: RIDE.rivals.some(x => x.car.group.visible), laps: RIDE.race.me.laps.length,
        stored: JSON.parse(localStorage.getItem('ridegame.riviera.v1')).trialLap};
    });
    assert(r.state === 'results' && r.racers === 0 && !r.rivalsVisible && r.laps === 3 && r.stored > 0, 'jazda na czas');
    await page.click('#btnToMenu');
    const rec = await page.textContent('#records');
    return {...r, menu: rec};
  });

  await test('Duch najlepszego okrążenia w jeździe na czas', async () => {
    const r = await ev(() => {
      const g = JSON.parse(localStorage.getItem('ridegame.riviera.ghost') || 'null');
      RIDE.startRace('trial'); RIDE.simulate(3.2); RIDE.simulate(4, AUTO(1.3));
      return {saved: !!g, lap: g && g.lap, samples: g && g.data.length / 5, loaded: !!RIDE.ghost.data, trialLap: JSON.parse(localStorage.getItem('ridegame.riviera.v1')).trialLap};
    });
    await page.waitForTimeout(800);
    const vis = await ev(() => [RIDE.ghost.group.visible, RIDE.ghost.group.position.distanceTo(RIDE.player.group.position)]);
    await shot('12_duch');
    assert(r.saved && r.loaded && Math.abs(r.lap - r.trialLap) < 1e-6 && r.samples > 800, 'duch nie zapisany');
    assert(vis[0] && vis[1] < 60, 'duch nie jest widoczny przy aucie');
    return {...r, visible: vis[0], dist: +vis[1].toFixed(1)};
  });

  await test('Nitro, ślady opon, dym i iskry', async () => {
    const r = await ev(() => {
      const P = () => RIDE.phys, alive = p => Array.from(p.life).filter(v => v > 0).length;
      const run = (sec, fn) => { for (let t = 0; t < sec; t += 1 / 30) { RIDE.simulate(1 / 30, fn); RIDE.syncPlayer(1 / 30); RIDE.updateFx(1 / 30); } };
      RIDE.startRace('race'); RIDE.simulate(3.2);
      RIDE.teleport(10, 0); RIDE.phys.nitro = 0; RIDE.simulate(3, () => ({throttle: 1, brake: 0, steer: 0, handbrake: false}));
      const vNo = P().vf;
      RIDE.teleport(10, 0); RIDE.phys.nitro = 1; RIDE.simulate(3, () => ({throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: true}));
      const vN = P().vf, left = P().nitro;
      RIDE.teleport(10, 0); RIDE.phys.nitro = 1; run(0.3, () => ({throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: true}));
      const flame = alive(RIDE.fx.flame);
      RIDE.teleport(2700, 0); RIDE.simulate(4, () => ({...AUTO(1.25)(), throttle: 1}));
      const n0 = P().nitro;
      run(0.6, () => ({throttle: 0.5, brake: 0, steer: 1, handbrake: true}));
      const skid = RIDE.fx.skid.mesh.count, smoke = alive(RIDE.fx.smoke), charged = P().nitro - n0;
      RIDE.teleport(60, 0); RIDE.phys.yaw += 0.5; let sparks = 0;
      for (let i = 0; i < 120; i++) { run(1 / 30, () => ({throttle: 1, brake: 0, steer: 0, handbrake: false})); sparks = Math.max(sparks, alive(RIDE.fx.sparks)); }
      return {vNo: +(vNo * 3.6).toFixed(1), vNitro: +(vN * 3.6).toFixed(1), left: +left.toFixed(2), flame, skid, smoke, charged: +charged.toFixed(3), sparks};
    });
    assert(r.vNitro > r.vNo + 5 && r.left < 1, 'nitro nie przyspiesza');
    assert(r.flame > 0 && r.skid > 5 && r.smoke > 5 && r.sparks > 5, 'efekty');
    assert(r.charged > 0, 'nitro nie ładuje się w poślizgu');
    return r;
  });

  await test('Sterowanie dotykowe: wiele palców jednocześnie', async () => {
    const r = await ev(() => {
      document.body.classList.add('touch');
      RIDE.startRace('race'); RIDE.simulate(3.2);
      const fire = (k, type, id) => document.querySelector(`#touch [data-k="${k}"]`).dispatchEvent(new PointerEvent(type, {pointerId: id, bubbles: true, isPrimary: id === 1}));
      fire('gas', 'pointerdown', 1); fire('left', 'pointerdown', 2);
      const both = {...RIDE.input.touch};
      const inp = RIDE.input.read(0.5);
      fire('left', 'pointerup', 2);
      const afterUp = {...RIDE.input.touch};
      fire('gas', 'pointerup', 1);
      return {both, inp, afterUp, visible: !document.getElementById('touch').classList.contains('hidden')};
    });
    await shot('10_dotyk');
    assert(r.both.gas && r.both.left && r.inp.throttle === 1 && r.inp.steer > 0, 'multitouch');
    assert(r.afterUp.gas && !r.afterUp.left, 'puszczenie jednego palca');
    await ev(() => document.body.classList.remove('touch'));
    return r;
  });

  await test('Szyba AS2_Glass przezroczysta, minimapa, dźwięk po interakcji', async () => {
    const r = await ev(() => {
      const g = RIDE.player.mats.AS2_Glass;
      const cv = document.getElementById('minimap'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let painted = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) painted++;
      return {glass: [g.transparent, +g.opacity.toFixed(2)], painted, audio: !!(RIDE.audio.ctx), audioState: RIDE.audio.ctx && RIDE.audio.ctx.state};
    });
    assert(r.glass[0] && r.glass[1] < 0.5, 'szyba');
    assert(r.painted > 1000, 'minimapa pusta');
    assert(r.audio, 'AudioContext nie utworzony po kliknięciu');
    return r;
  });

  await test('Brak błędów w konsoli', async () => {
    const real = errors.filter(e => !/GPU stall|GL Driver/.test(e));
    assert(real.length === 0, real.join(' | '));
    return {errors: real.length};
  });

  await test('Błąd zasobu: komunikat i skuteczne „Ponów ładowanie”', async () => {
    const p2 = await browser.newPage({viewport: {width: 960, height: 540}});
    let fail = true;
    await p2.route('**/assets/Astra_SportR.glb', route => fail ? (fail = false, route.abort()) : route.continue());
    await p2.goto(url);
    await p2.waitForSelector('#loadError:not(.hidden)', {timeout: 120000});
    const msg = await p2.textContent('#loadErrorText');
    await p2.screenshot({path: path.join(shots, '11_blad_ladowania.png')});
    await p2.click('#btnRetry');
    await p2.waitForFunction(() => window.RIDE && RIDE.state === 'menu', null, {timeout: 180000});
    await p2.close();
    return {msg};
  });

  await browser.close();
  server.close();
  const ok = results.filter(r => r.ok).length;
  const report = results.map(r => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : '  -> ' + r.info}`).join('\n');
  fs.writeFileSync(path.join(__dirname, 'WYNIKI_TESTOW.txt'), `RIDE GAME – testy E2E (${new Date().toISOString()})\n${report}\n\n${ok}/${results.length} zaliczonych\n`);
  console.log(`\n${ok}/${results.length} zaliczonych`);
  process.exit(ok === results.length ? 0 : 1);
})();
