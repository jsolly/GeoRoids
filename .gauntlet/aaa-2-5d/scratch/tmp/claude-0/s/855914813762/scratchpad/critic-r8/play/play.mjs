import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { muxClip, analyzeAudio, spectrogram } = await import(`${H}/media.mjs`);
const profile = process.argv[2] ?? 'desktop';
const here = new URL('.', import.meta.url).pathname;
const out = join(here, `out-${profile}`);
mkdirSync(join(out, 'frames'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stack = await restartServer(4450);
await fetch(`http://127.0.0.1:${stack.serverPort}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
const s = new Session({ baseUrl: 'http://127.0.0.1:4450/', observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: out, prefix: '', sound: true, lightCrew: true });
const events = [];
const t0 = Date.now();
const ev = (name, extra = {}) => { events.push({ name, t: Date.now() - t0, ...extra }); console.log(name, JSON.stringify(extra)); };
let n = 0;
const shot = async (name) => { try { await s.capture(`${String(n++).padStart(3, '0')}-${name}`); } catch (e) { ev('shot-failed', { m: e.message }); } };
async function fly(o, angle, ms, name, every = 900) {
  const end = Date.now() + ms; let last = Date.now();
  while (Date.now() < end) {
    const st = await o.state();
    if (st) await o.steerToward(st, { x: st.ship.x + Math.cos(angle) * 600, y: st.ship.y + Math.sin(angle) * 600 });
    if (Date.now() - last > every) { last = Date.now(); await shot(name); }
    await sleep(60);
  }
}
const lockState = async (o) => (await o.state(0))?.ship.contourLock != null;
async function lockTry(o, angle, name, rideMs) {
  const st0 = await o.state(600);
  const label = await o.page.evaluate(() => document.querySelector('#touch-contour-lock')?.textContent ?? '');
  let ok = false; let tries = 0;
  const until = Date.now() + 5000;
  while (!ok && Date.now() < until) { tries++; await o.toggleContourLock(); await sleep(80); ok = await lockState(o); if (ok) break; await fly(o, angle, 220, name, 1e9); }
  ev(`lock-${name}`, { ok, tries, label, x: st0?.ship.x, y: st0?.ship.y });
  if (!ok) { await shot(`${name}-nolock`); return; }
  for (let i = 0; i < 4; i++) await shot(`${name}-lock${i}`);
  const end = Date.now() + rideMs; let k = 0;
  while (Date.now() < end) { await sleep(500); const on = await lockState(o); await shot(`${name}-ride${k++}${on ? '' : '-dropped'}`); if (!on) { ev(`dropped-${name}`); return; } }
  await o.toggleContourLock();
  for (let i = 0; i < 4; i++) await shot(`${name}-release${i}`);
  ev(`released-${name}`, { on: await lockState(o) });
}
try {
  await s.open();
  await s.joinAll();
  s.mark('clip-start');
  const o = s.observer;
  await shot('spawn');
  s.setWingmen({ mode: 'follow', fire: false });
  const legs = [0.35, 1.3, 2.4, -2.5, -1.4, -0.3, 0.9];
  for (const [i, a] of legs.entries()) {
    await fly(o, a, 4500, `leg${i}`);
    await lockTry(o, a, `leg${i}`, 3500);
    const st = await o.state(); ev('pose', { x: st?.ship.x, y: st?.ship.y, v: st && Math.hypot(st.ship.vx, st.ship.vy), rocks: st?.rocks.length, hp: st?.ship.health });
    if (i === 1 || i === 4) { await o.brake(true); for (let k = 0; k < 5; k++) { await sleep(450); await shot(`leg${i}-brake${k}`); }
      ev('brake', { v: await o.state().then((q) => Math.hypot(q.ship.vx, q.ship.vy)) }); await o.brake(false); for (let k = 0; k < 4; k++) { await sleep(150); await shot(`leg${i}-go${k}`); } }
    if (i === 2) { const near = (await o.state(500)).rocks[0]; if (near) { for (let k = 0; k < 5; k++) { const q = await o.state(500); const r = q.rocks.find((z) => z.id === near.id) ?? q.rocks[0]; if (r) await o.fire(q, r); await sleep(250); await shot(`leg${i}-fire${k}`); } } }
  }
  await o.page.emulateMedia({ reducedMotion: 'reduce' });
  await fly(o, 1.9, 2500, 'reduced'); await lockTry(o, 1.9, 'reduced', 2000);
} catch (e) { ev('error', { m: e.stack }); }
s.mark('clip-end');
const c = await s.close();
writeFileSync(join(out, 'log.json'), JSON.stringify({ events, marks: s.marks, frames: s.frames, errors: c.errors, cues: c.cues }, null, 1));
try {
  const a = s.marks.find((m) => m.name === 'clip-start').epoch; const b = s.marks.findLast((m) => m.name === 'clip-end').epoch;
  muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: a, endEpoch: b, out: join(out, 'live.mp4'), workDir: join(out, 'work') });
  const au = analyzeAudio(join(out, 'live.mp4')); writeFileSync(join(out, 'audio.json'), JSON.stringify(au));
  spectrogram(join(out, 'live.mp4'), join(out, 'spec.png'));
} catch (e) { console.log('mux', e.message); }
process.exit(0);
