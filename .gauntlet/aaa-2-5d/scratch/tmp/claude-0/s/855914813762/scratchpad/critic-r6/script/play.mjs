// Live rocks play: wild flight, mineral gallery, mining, colossal damage, knocks and a ram.
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { layoutFor, STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const profile = process.argv[2] ?? 'desktop';
const out = join(process.cwd(), `out-${profile}`);
mkdirSync(join(out, 'frames'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const phone = profile === 'phone';
const L = layoutFor(PROFILES[profile], STAGE_ORIGIN);
const stack = await restartServer(4470);
const origin = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
const s = new Session({ baseUrl: 'http://127.0.0.1:4470/', observerUrl: `http://127.0.0.1:4470/?performance=1&renderDpr=${phone ? 3 : 1}`, observerProfile: profile, observerKit: 'scout', wingmanKits: ['hauler', 'scout'], pilots: 3, outDir: out, prefix: '', sound: true });
const notes = [];
const note = (t, x) => { notes.push({ t: Date.now(), n: t, ...x }); console.log(t, JSON.stringify(x ?? {})); };
const shot = (n) => s.capture(n).catch((e) => console.log(n, e.message));
await s.open();
const me = s.observer;
const mine = async (name, tag, max = 24, gap = 330) => {
  const id = s.placed.rocks[name]?.id;
  let st = await me.state();
  let r = st.rocks.find((x) => x.id === id);
  if (!r) { note(`${tag} missing`); return; }
  await me.faceToward(r, { tolerance: 0.08, timeoutMs: 4000 });
  for (let i = 0; i < max; i++) {
    st = await me.state();
    r = st.rocks.find((x) => x.id === id);
    if (!r) { await shot(`${tag}-gone-a`); await sleep(200); await shot(`${tag}-gone-b`); await sleep(500); await shot(`${tag}-gone-c`); note(`${tag} broke`, { shots: i }); return; }
    await me.steerToward(st, r);
    await me.fire(st, r);
    await sleep(Math.max(0, gap - 200));
    if (i % 2 === 0) await shot(`${tag}-${String(i).padStart(2, '0')}`);
    await sleep(gap);
  }
  note(`${tag} still up`, r);
};
try {
  await s.joinAll({ startWingmen: true });
  s.setWingmen({ mode: 'follow', fire: true });
  // Wild flight through the real belt, shooting what is near.
  const t0 = Date.now();
  let k = 0;
  while (Date.now() - t0 < 45_000) {
    const st = await me.state(1400);
    const r = st.rocks.find((x) => x.distance > 120 && x.distance < 1400);
    if (r && r.distance > 220) { await me.approach(st, r, r.distance); } else if (r) { await me.brake(true); await me.steerToward(st, r); await me.fire(st, r); } else { await me.brake(false); await me.steerToward(st, { x: st.ship.x + 400, y: st.ship.y - 300 }); }
    if (Date.now() - t0 > k * 2500) { await shot(`wild-${String(k).padStart(2, '0')}`); note(`wild ${k}`, { rocks: st.rocks.slice(0, 8).map((x) => [x.material, Math.round(x.r), Math.round(x.distance), x.health]) }); k++; }
    await sleep(90);
  }
  // Gallery: every mineral, three sizes.
  const w = PROFILES[profile].followDistance;
  const crew = { observer: L.at(0), wingmen: [L.at(-90, w), L.at(-90, -w)] };
  const m = ['ice', 'metal', 'rubble', 'crystal'];
  s.setWingmen({ mode: 'idle', fire: false });
  const gal = phone
    ? [[180, -115], [190, 0], [180, 115], [300, -60]]
    : [[70, -190], [230, -70], [230, 90], [80, 210]];
  const rocks = m.map((material, i) => ({ name: material, material, size: 42, look: 1, spin: 0.004, at: L.at(...gal[i]) }));
  const far = phone ? [[330, 90], [-190, -120], [-190, 0], [-190, 110]] : [[-60, -330], [420, -220], [430, 0], [420, 230]];
  m.forEach((material, i) => rocks.push({ name: `s-${material}`, material, size: 20, look: 2, spin: 0.01, at: L.at(...far[i]) }));
  await s.stage({ ...crew, rocks }, origin);
  await sleep(1200); await shot('gallery-a'); await sleep(1500); await shot('gallery-b');
  for (const x of m) await mine(x, `mine-${x}`, 8);
  // Colossal, each mineral but ice, cracked to the break.
  for (const material of ['metal', 'rubble', 'crystal', 'ice']) {
    await s.stage({ ...crew, rocks: [{ name: 'big', material, size: 92, health: 300, look: 3, spin: 0.002, at: L.at(phone ? 215 : 280) }, { name: 'o1', material: 'ice', size: 28, at: L.at(-20, phone ? 160 : 400) }] }, origin);
    await sleep(900); await shot(`big-${material}-whole`);
    await mine('big', `big-${material}`, 26, 300);
  }
  // Knocks: every mineral pair drifting together in view.
  const g = phone ? 100 : 140;
  const v = (a, b) => { const o = L.at(0), u = L.at(1, 0), q = L.at(0, 1); return { x: (u.x - o.x) * a + (q.x - o.x) * b, y: (u.y - o.y) * a + (q.y - o.y) * b }; };
  await s.stage({ ...crew, rocks: [
    { name: 'k1', material: 'ice', size: 34, at: L.at(130, -g), velocity: v(0, 0.55) },
    { name: 'k2', material: 'crystal', size: 34, at: L.at(130, g), velocity: v(0, -0.55) },
    { name: 'k3', material: 'metal', size: 34, at: L.at(270, -g), velocity: v(0, 0.55) },
    { name: 'k4', material: 'rubble', size: 34, at: L.at(270, g), velocity: v(0, -0.55) },
  ] }, origin);
  for (let i = 0; i < 16; i++) { await shot(`knock-${String(i).padStart(2, '0')}`); await sleep(170); }
  // Ram with the hull.
  await s.stage({ ...crew, rocks: [{ name: 'r', material: 'metal', size: 44, at: L.at(330) }, { name: 'r2', material: 'ice', size: 36, at: L.at(440, 30) }] }, origin);
  await me.brake(false);
  const end = Date.now() + 5000; let j = 0;
  while (Date.now() < end) { const st = await me.state(); await me.steerToward(st, L.at(600)); await shot(`ram-${String(j++).padStart(2, '0')}`); await sleep(100); }
} catch (e) { note('error', { m: e.stack }); }
const closed = await s.close();
writeFileSync(join(out, 'notes.json'), JSON.stringify({ notes, frames: s.frames, errors: closed.errors, cues: closed.cues }, null, 1));
if (closed.video) renameSync(closed.video, join(out, 'video.webm'));
(closed.audio.results ?? []).forEach((r, i) => { const b = r.base64 ?? r.data; if (typeof b === 'string') writeFileSync(join(out, `audio-${i}.webm`), Buffer.from(b.split(',').pop(), 'base64')); else console.log('audio keys', Object.keys(r)); });
process.exit(0);
