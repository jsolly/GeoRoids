const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { layoutFor, STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
import { mkdirSync, writeFileSync } from 'node:fs';
const profile = process.argv[2];
const out = `${import.meta.dirname}/out-${profile}`;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stack = await restartServer(4470);
const origin = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
const s = new Session({ baseUrl: 'http://127.0.0.1:4470/', observerUrl: 'http://127.0.0.1:4470/?performance=1&renderDpr=2', observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: out, prefix: '', sound: true, imageFormat: 'jpeg' });
const phone = profile === 'phone';
const L = layoutFor(PROFILES[profile], STAGE_ORIGIN);
const logs = [];
const note = (m) => { console.log(m); logs.push(m); };
const cap = async (n) => { try { await s.capture(n); } catch (e) { note(`cap ${n}: ${e.message}`); } };
const spots = phone ? [L.at(0), L.at(-120, 60), L.at(-120, -60)] : [L.at(0), L.at(-70, 120), L.at(-70, -120)];
const stage = async (rocks) => {
  for (let k = 0; k < 3; k++) {
    try { await s.stage({ observer: spots[0], wingmen: [spots[1], spots[2]], rocks, holdField: true }, origin); return true; }
    catch (e) { note(`stage: ${e.message.slice(0, 300)}`); }
  }
  return false;
};
const mine = async (name, tag, states, cadence = 420, max = 40000) => {
  const id = s.placed.rocks[name].id;
  const end = Date.now() + max; let last = 0; let shots = 0; const done = new Set();
  while (Date.now() < end) {
    const st = await s.observer.state();
    const t = st?.rocks.find((r) => r.id === id);
    if (!t) { for (const d of [0, 90, 120, 200, 400, 700]) { await sleep(d); await cap(`${tag}-break-${d}`); } note(`${tag} broke after ${shots}`); return; }
    const share = t.health / t.maxHealth;
    for (const q of states) if (share < q && !done.has(q)) { done.add(q); await sleep(60); await cap(`${tag}-${Math.round(q * 100)}`); break; }
    if (Date.now() - last > cadence) { last = Date.now(); await s.observer.fire(st, t); shots++; if (shots === 1) { await sleep(130); await cap(`${tag}-firsthit`); } }
    await sleep(16);
  }
  note(`${tag} not broken in ${max}`);
};
let closed;
const t0 = [];
try {
  await s.open();
  await s.joinAll({ startWingmen: false });
  s.mark('clip-start');
  // 1. every mineral at every size
  const mats = ['ice', 'metal', 'rubble', 'crystal'];
  const sizes = phone ? [16, 30, 50] : [18, 34, 60];
  const line = [];
  mats.forEach((material, m) => sizes.forEach((size, z) => {
    const at = phone ? { x: L.at(0).x + (-165 + m * 110), y: L.at(0).y + [-330, -245, -140][z] } : { x: L.at(0).x + (-520 + m * 340) + (z - 1) * 95 + (z === 2 ? 20 : 0), y: L.at(0).y + (m % 2 ? 1 : -1) * 270 + (z - 1) * 20 };
    line.push({ name: `${material}-${size}`, material, size: phone && z === 2 ? 44 : size, look: m + z, spin: 0.004 * (z + 1), at });
  }));
  if (await stage(line)) { await sleep(600); await cap('lineup-1'); await sleep(1500); await cap('lineup-2'); }
  // 2. a colossal block of each mineral through its damage
  for (const material of ['rubble', 'crystal', 'metal', 'ice']) {
    s.mark(`colossal-${material}`);
    const size = 90;
    if (await stage([{ name: 'ore', material, size, health: 260, look: 1, spin: 0.003, at: L.at(size + PROFILES[profile].standoff + 20) }])) {
      await sleep(400); await cap(`col-${material}-whole`);
      await mine('ore', `col-${material}`, [0.75, 0.5, 0.25]);
    }
  }
  // 3. small rocks, one bolt each
  for (const [material, size] of [['crystal', 34], ['rubble', 40], ['ice', 30]]) {
    s.mark(`small-${material}`);
    if (await stage([{ name: 'ore', material, size, look: 2, spin: 0.008, at: L.at(size + PROFILES[profile].standoff) }])) { await mine('ore', `small-${material}`, []); }
  }
  // 4. rocks run into each other
  const pairs = [['ice', 'metal', 1.6], ['rubble', 'crystal', 1.2], ['metal', 'metal', 2.4]];
  for (const [a, b, v] of pairs) {
    s.mark(`bump-${a}-${b}`);
    const c = L.at(phone ? 200 : 210); const span = phone ? 120 : 170;
    if (await stage([{ name: 'a', material: a, size: 40, look: 1, spin: 0.004, velocity: { x: v, y: 0 }, at: { x: c.x - span, y: c.y } }, { name: 'b', material: b, size: 36, look: 3, spin: -0.006, velocity: { x: -v, y: 0 }, at: { x: c.x + span, y: c.y + 14 } }])) {
      for (let k = 0; k < 14; k++) { await cap(`bump-${a}-${b}-${String(k).padStart(2, '0')}`); await sleep(60); }
    }
  }
  // 5. own hull into a rock, then fly free with the crew mining what they pass
  const field = [];
  const cols = phone ? 5 : 7;
  for (let i = 0; i < 48; i++) {
    const size = [16, 40, 24, 64, 20, 48, 30, 92][i % 8];
    field.push({ name: `f${i}`, material: mats[(i * 3 + (i >> 2)) % 4], size, look: i % 6, spin: ((i % 5) - 2) * 0.006, ...(mats[(i * 3 + (i >> 2)) % 4] === 'metal' ? { health: 100, damage: (i % 3) * 0.3 } : {}), at: L.at(320 + Math.floor(i / cols) * 270 + (i % 2) * 70, ((i % cols) - (cols - 1) / 2) * 230) });
  }
  s.mark('free-flight');
  if (await stage(field)) {
    s.startWingmen(); s.setWingmen({ mode: 'follow', fire: true });
    await cap('fly-start');
    await s.observer.brake(false);
    const end = Date.now() + 32000; let last = 0; let n = 0; let shot = 0;
    while (Date.now() < end) {
      const st = await s.observer.state(500);
      if (!st) { await sleep(50); continue; }
      const goal = L.at(3000, Math.sin((end - Date.now()) / 5000) * 300);
      const near = st.rocks[0];
      await s.observer.steerToward(st, near && near.distance < 260 && (n % 3 !== 0) ? near : goal);
      if (near && Date.now() - last > 380) { last = Date.now(); await s.observer.fire(st, near); }
      if (Date.now() - shot > 1100) { shot = Date.now(); await cap(`fly-${String(n++).padStart(2, '0')}`); }
      await sleep(30);
    }
  }
} catch (e) { note(e.stack); }
s.mark('clip-end');
closed = await s.close();
writeFileSync(`${out}/log.json`, JSON.stringify({ logs, marks: s.marks, errors: closed.errors }, null, 1));
try {
  const a = s.marks.find((m) => m.name === 'clip-start').epoch, b = s.marks.findLast((m) => m.name === 'clip-end').epoch;
  mkdirSync(`${out}/clips`, { recursive: true });
  muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: a, endEpoch: b, out: `${out}/clips/all.mp4`, workDir: `${out}/.work` });
} catch (e) { console.log('mux', e.message); }
process.exit(0);
