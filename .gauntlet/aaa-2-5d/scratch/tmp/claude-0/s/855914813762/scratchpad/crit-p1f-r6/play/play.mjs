import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { useStack } = await import(`${H}/stack.mjs`);
const profile = process.argv[2] ?? 'desktop';
const out = new URL(`./out-${profile}`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
try { await useStack(4450); } catch (e) { console.log('useStack', e.message); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = new Session({ baseUrl: 'http://127.0.0.1:4450/', observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: out, sound: true, prefix: '', imageFormat: 'jpeg' });
const log = []; const t0 = Date.now();
const note = (m) => { const l = `${((Date.now() - t0) / 1000).toFixed(1)} ${m}`; log.push(l); console.log(l); };
await s.open();
await s.joinAll();
note('joined');
s.setWingmen({ mode: 'follow', fire: false });
const o = s.observer; let n = 0;
const shot = async (name) => { try { await s.capture(`${String(n++).padStart(2, '0')}-${name}`); } catch (e) { note(e.message); } };
const heading = async (deg) => { const st = await o.state(); const a = deg * Math.PI / 180; await o.brake(false); await o.steerToward(st, { x: st.ship.x + Math.cos(a) * 2000, y: st.ship.y + Math.sin(a) * 2000 }); return st; };
const fly = async (deg, ms, name) => { const end = Date.now() + ms; let i = 0; let next = Date.now() + 1500; while (Date.now() < end) { const st = await heading(deg); if (Date.now() > next && name) { next += 2500; await shot(`${name}${i++}`); note(`${name} speed ${Math.hypot(st.ship.vx, st.ship.vy).toFixed(2)} at ${Math.round(st.ship.x)},${Math.round(st.ship.y)} rocks ${st.rocks.length}`); } await sleep(70); } };
const lock = async (deg, name, rideMs) => {
  let got = false; let presses = 0; const from = Date.now();
  while (!got && Date.now() - from < 9000) { await heading(deg); await o.toggleContourLock(); presses++; await sleep(90); const st = await o.state(); got = st?.ship.contourLock != null; if (presses === 1) await shot(`${name}-press1`); if (!got) await sleep(300); }
  note(`${name} locked=${got} presses=${presses} ms=${Date.now() - from}`);
  if (!got) return;
  await o.releaseSteer?.();
  const start = Date.now(); let k = 0; let st;
  while (Date.now() - start < rideMs) { await shot(`${name}-ride${k++}`); await sleep(700); st = await o.state(); if (!st.ship.contourLock) { note(`${name} lost after ${Date.now() - start}`); await shot(`${name}-lost`); return; } }
  note(`${name} ride speed ${Math.hypot(st.ship.vx, st.ship.vy).toFixed(2)}`);
  await o.toggleContourLock(); await sleep(120); await shot(`${name}-released`); await sleep(500);
};
try {
  await fly(25, 7000, 'spawn-east');
  await lock(25, 'lockA', 5000);
  await fly(60, 9000, 'south-east');
  await lock(60, 'lockB', 6000);
  await o.brake(true); await sleep(700); await shot('braking'); await sleep(1800); await shot('stopped');
  await fly(-30, 9000, 'north-east');
  await lock(-30, 'lockC', 6000);
  await o.page.emulateMedia({ reducedMotion: 'reduce' });
  note('reduced motion');
  await fly(0, 3500, 'reduced');
  await lock(0, 'lockD-reduced', 4000);
  await o.page.emulateMedia({ reducedMotion: 'no-preference' });
  await fly(180, 8000, 'west');
  await lock(180, 'lockE', 5000);
} catch (e) { note(`error ${e.stack}`); }
const r = await s.close();
const res = r.audio?.results ?? [];
note(`audio ${JSON.stringify(res.map((x) => ({ ...x, base64: undefined, data: undefined }))).slice(0, 400)} err ${JSON.stringify(r.audio?.errors)}`);
res.forEach((x, i) => { const d = x.base64 ?? x.data; if (typeof d === 'string') writeFileSync(`${out}/audio${i}.webm`, Buffer.from(d.replace(/^data:[^,]*,/u, ''), 'base64')); });
if (r.video) copyFileSync(r.video, `${out}/play.webm`);
note(`errors ${JSON.stringify(r.errors).slice(0, 1500)}`);
writeFileSync(`${out}/log.txt`, log.join('\n'));
process.exit(0);
