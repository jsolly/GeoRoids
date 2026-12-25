import { mkdirSync, writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { layoutFor, STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const profile = process.argv[2];
const phone = profile === 'phone';
const out = new URL(`./out-${profile}`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stack = await restartServer(4470);
const world = { origin: `http://127.0.0.1:${stack.serverPort}` };
const scene = await fetch(`${world.origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
if (!scene.ok) throw new Error(await scene.text());
const s = new Session({
  baseUrl: 'http://127.0.0.1:4470/',
  observerUrl: 'http://127.0.0.1:4470/?performance=1&renderDpr=2',
  observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: out, prefix: '', sound: true, imageFormat: 'jpeg',
});
const log = [];
const note = (m) => { log.push({ t: Date.now(), m }); console.log(m); };
await s.open();
await s.joinAll({ startWingmen: false });
const L = layoutFor(PROFILES[profile], STAGE_ORIGIN);
const k = phone ? 0.5 : 1;
const lane = PROFILES[profile].followDistance;
const crew = { observer: L.at(0), wingmen: [L.at(-40, lane), L.at(-40, -lane)] };
const M = ['ice', 'metal', 'rubble', 'crystal'];
s.mark('clip-start');
const o = s.observer;
async function shotBurst(name, n = 6, gap = 60) {
  for (let i = 0; i < n; i++) { await s.capture(`${name}-${String(i).padStart(2, '0')}`); await sleep(gap); }
}
async function part(name, fn) {
  try { s.mark(name); await fn(); } catch (e) { note(`${name}: ${e.message}`); }
}
// 1: every mineral, three sizes, at rest
await part('gallery', async () => {
  const rocks = [];
  M.forEach((material, i) => {
    const across = (i - 1.5) * (phone ? 92 : 190);
    [[phone ? 330 : 520, phone ? 40 : 62], [phone ? 215 : 350, phone ? 26 : 36], [phone ? 140 : 235, phone ? 14 : 18]].forEach(([a, size], j) =>
      rocks.push({ name: `g${i}-${j}`, material, size, look: i + j, spin: 0.006, at: L.at(a, across) }));
  });
  await s.stage({ ...crew, wingmen: [L.at(-150, lane), L.at(-150, -lane)], rocks }, world.origin);
  await sleep(1500);
  await shotBurst('gallery', 4, 700);
});
// 2: mine one of each until it breaks
for (const material of M) {
  await part(`mine-${material}`, async () => {
    const size = material === 'metal' ? (phone ? 40 : 60) : 90;
    const ahead = size + (phone ? 110 : 170);
    const id = `ore-${material}`;
    const side = phone ? 130 : 260;
    const placed = await s.stage({ ...crew, rocks: [
      { name: id, material, size, health: 400, look: 1, spin: 0.004, at: L.at(ahead) },
      { name: 'n1', material: M[(M.indexOf(material) + 1) % 4], size: 30, look: 1, spin: 0.01, at: L.at(ahead, -side) },
      { name: 'n2', material: M[(M.indexOf(material) + 2) % 4], size: 34, look: 2, spin: 0.01, at: L.at(ahead + 40, side) },
    ] }, world.origin);
    const rid = placed.rocks[id].id;
    const end = Date.now() + 45000;
    let last = 0; let n = 0; const done = new Set(); let max = null;
    while (Date.now() < end) {
      const st = await o.state();
      const r = st.rocks.find((x) => x.id === rid);
      if (!r) { note(`${material} broke after ${n} shots`); await shotBurst(`${material}-break`, 9, 40); break; }
      max ??= r.health;
      const share = r.health / max;
      for (const th of [0.99, 0.7, 0.4, 0.15]) if (share <= th && !done.has(th)) { done.add(th); await s.capture(`${material}-dmg-${th}`); }
      await o.brake(true);
      if (Math.abs(o.headingError(st, r)) < 0.12) { if (Date.now() - last > 300) { last = Date.now(); await o.fire(st, r); n++; } } else await o.steerToward(st, r);
      await sleep(30);
    }
    await sleep(900);
  });
}
// 3: knocks between rocks of every pair, and small one-hit rocks
await part('knocks', async () => {
  const rocks = [];
  const row = phone ? 95 : 150;
  [['ice', 'metal'], ['rubble', 'crystal'], ['crystal', 'metal'], ['ice', 'rubble']].forEach(([a, b], i) => {
    const across = (i - 1.5) * row * (phone ? 0.95 : 1);
    const u = phone ? { x: 0, y: -1 } : { x: 1, y: 0 };
    const v = 0.9;
    const size = phone ? 26 : 38;
    rocks.push({ name: `a${i}`, material: a, size, look: i, spin: 0.01, velocity: { x: u.x * v, y: u.y * v }, at: L.at(phone ? 90 : 160, across) });
    rocks.push({ name: `b${i}`, material: b, size, look: i + 1, spin: -0.01, velocity: { x: -u.x * v, y: -u.y * v }, at: L.at(phone ? 330 : 560, across) });
  });
  await s.stage({ ...crew, wingmen: [L.at(-150, lane), L.at(-150, -lane)], rocks }, world.origin);
  await shotBurst('knock', 22, 60);
});
// 4: fly free through a natural and a staged field, ram and shoot, wingmen following
await part('fly', async () => {
  const rocks = [];
  for (let i = 0; i < 26; i++) {
    const a = 180 + (i % 13) * 115; const c = (i < 13 ? 1 : -1) * (phone ? 80 + (i * 37) % 90 : 110 + (i * 67) % 190);
    const size = 16 + ((i * 13) % 42);
    if (rocks.every((r) => { const p = L.at(a, c); return Math.hypot(p.x - r.at.x, p.y - r.at.y) > r.size + size + 12; }))
      rocks.push({ name: `f${i}`, material: M[i % 4], size, look: i, spin: 0.008, at: L.at(a, c) });
  }
  await s.stage({ ...crew, wingmen: [L.at(-150, lane), L.at(-150, -lane)], rocks }, world.origin);
  s.setWingmen({ mode: 'follow', fire: true });
  s.startWingmen();
  await o.brake(false);
  const start = Date.now(); let last = 0; let shot = 0; let f = 0;
  while (Date.now() - start < 22000) {
    const st = await o.state();
    const near = st.rocks.find((r) => r.distance < 330 && Math.abs(o.headingError(st, r)) < 0.5);
    const dest = near ?? L.at(4000);
    await o.steerToward(st, dest);
    if (near && Date.now() - last > 420) { last = Date.now(); await o.fire(st, near); shot++; }
    if (Date.now() - start > f * 1100) { await s.capture(`fly-${String(f++).padStart(2, '0')}`); }
    await sleep(40);
  }
  note(`flight shots ${shot}, hull ${(await o.state()).ship.health}`);
});
s.mark('clip-end');
const c = await s.close();
const m = (n) => s.marks.find((x) => x.name === n)?.epoch;
try {
  const start = m('clip-start');
  note(JSON.stringify(muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: start, endEpoch: m('clip-end'), out: `${out}/play.mp4`, workDir: `${out}/work` })).slice(0, 400));
} catch (e) { note(`mux ${e.message}`); }
writeFileSync(`${out}/log.json`, JSON.stringify({ log, marks: s.marks, frames: s.frames, errors: c.errors }, null, 1));
