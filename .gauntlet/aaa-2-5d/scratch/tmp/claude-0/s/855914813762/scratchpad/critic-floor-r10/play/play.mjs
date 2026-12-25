import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { muxClip, analyzeAudio, spectrogram } = await import(`${H}/media.mjs`);
const profile = process.argv[2];
const out = join(process.cwd(), `res-${profile}`);
mkdirSync(join(out, 'frames'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = new Session({ baseUrl: 'http://127.0.0.1:4450', observerUrl: 'http://127.0.0.1:4450/?performance=1&renderDpr=2',
  observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: out, prefix: '', sound: true });
const events = [];
let n = 0;
await s.open();
await s.joinAll({ startWingmen: true });
s.setWingmen({ mode: 'follow', fire: false });
const o = s.observer;
const shot = async (name) => {
  const st = await o.state(700);
  events.push({ t: Date.now(), name, x: st.ship.x, y: st.ship.y, v: Math.hypot(st.ship.vx, st.ship.vy), lock: st.ship.contourLock, rocks: st.rocks.length, hp: st.ship.health });
  await s.capture(`${String(n++).padStart(2, '0')}-${name}`);
};
const steerFor = async (heading, ms, each) => {
  const until = Date.now() + ms; let next = Date.now() + 1500; let k = 0;
  await o.brake(false);
  while (Date.now() < until) {
    const st = await o.state();
    if (!st) break;
    await o.steerToward(st, { x: st.ship.x + Math.cos(heading) * 300, y: st.ship.y + Math.sin(heading) * 300 });
    if (each && Date.now() > next) { next += 2500; await shot(`${each}-${k++}`); }
    await sleep(60);
  }
};
const tryLock = async (tag, heading) => {
  for (let i = 0; i < 12; i++) {
    await steerFor(heading, 250);
    await o.toggleContourLock();
    await sleep(60);
    const st = await o.state();
    if (st?.ship.contourLock) {
      events.push({ t: Date.now(), name: `${tag}-locked`, tries: i + 1 });
      await shot(`${tag}-lock-00`);
      for (let k = 0; k < 4; k++) { await sleep(650); await shot(`${tag}-ride-${k}`); }
      const still = (await o.state())?.ship.contourLock;
      if (still) { await o.toggleContourLock(); await sleep(40); await shot(`${tag}-release`); await sleep(250); await shot(`${tag}-release-late`); }
      return true;
    }
    if (i === 0) await shot(`${tag}-refused`);
  }
  events.push({ t: Date.now(), name: `${tag}-never-locked` });
  return false;
};
try {
  s.mark('clip-start');
  await shot('spawn');
  await steerFor(0.55, 9000, 'legA');
  await tryLock('lockA', 0.55);
  s.setWingmen({ mode: 'follow', fire: true });
  await steerFor(-0.6, 9000, 'legB');
  await tryLock('lockB', -0.6);
  // slow: brake to a stop, look at the floor at rest, then a slow lock
  await o.settle({ timeoutMs: 3500 });
  await sleep(500);
  await shot('rest');
  await tryLock('lockSlow', 1.4);
  await steerFor(1.6, 8000, 'legC');
  await tryLock('lockC', 1.6);
  await o.tool();
  await sleep(900);
  await shot('scan');
  if (profile === 'desktop') {
    await o.page.emulateMedia({ reducedMotion: 'reduce' });
    await sleep(600);
    await steerFor(3.0, 3500, 'reduced');
    await tryLock('lockReduced', 3.0);
  }
} catch (e) { events.push({ t: Date.now(), error: String(e.stack) }); console.log(e); }
s.mark('clip-end');
const c = await s.close();
const start = s.marks.find((m) => m.name === 'clip-start').epoch;
const end = s.marks.at(-1).epoch;
for (const e of events) e.t = (e.t - start) / 1000;
s.writeJson(join(out, 'events.json'), { events, frames: s.frames, errors: c.errors });
try {
  muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: start, endEpoch: end, out: join(out, 'clip.mp4'), workDir: join(out, '.work') });
  const a = analyzeAudio(join(out, 'clip.mp4')); delete a.envelope50ms; s.writeJson(join(out, 'audio.json'), a);
  s.writeJson(join(out, 'cues.json'), c.cues);
  spectrogram(join(out, 'clip.mp4'), join(out, 'audio.png'));
} catch (e) { console.log(e); }
