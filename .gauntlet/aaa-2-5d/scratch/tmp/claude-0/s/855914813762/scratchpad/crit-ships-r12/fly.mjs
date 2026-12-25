// Flies the observer (scout then hauler) with two wingmen on one profile and takes stills and clips.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { layoutFor, STAGE_ORIGIN, scenarios } = await import(`${H}/scenarios.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const HERE = dirname(fileURLToPath(import.meta.url));
const profiles = (process.argv[2] ?? 'desktop,phone').split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
for (const profile of profiles) for (const kit of ['scout', 'hauler']) {
  const out = join(HERE, 'out', `${profile}-${kit}`);
  mkdirSync(out, { recursive: true });
  const note = (m) => { log.push(`${profile}-${kit}: ${m}`); console.log(`${profile}-${kit}: ${m}`); };
  const stack = await restartServer(4460);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const s = new Session({ baseUrl: 'http://127.0.0.1:4460/', observerUrl: 'http://127.0.0.1:4460/?performance=1&renderDpr=2', observerProfile: profile, observerKit: kit, wingmanKits: kit === 'scout' ? ['hauler', 'scout'] : ['scout', 'hauler'], pilots: 3, outDir: out, prefix: '', sound: true, imageFormat: 'png', lightCrew: true });
  try {
    await s.open();
    await s.observer.selectShip(kit); await sleep(1200);
    await s.capture('00-title');
    await s.joinAll({ startWingmen: false });
    const scene = scenarios['carve-scout'].stage(layoutFor(PROFILES[profile], STAGE_ORIGIN));
    await s.stage(scene, origin);
    s.startWingmen();
    s.mark('clip-start');
    await sleep(500);
    await s.capture('01-rest');
    const run = async (label, rate, ms, fireEveryMs, every) => {
      const start = Date.now(); const h0 = heading;
      const headingAt = () => h0 + ((Date.now() - start) / 1000) * rate * Math.PI / 180;
      const carve = { headingAt, fireEveryMs };
      s.setWingmen({ mode: 'carve', carve });
      let shot = start; let n = 0; let next = every; const pend = [];
      while (Date.now() - start < ms) {
        shot = await s.observer.carve(carve, shot);
        if (Date.now() - start >= next) { pend.push(s.capture(`${label}-${n++}`)); next += every; }
        await sleep(16);
      }
      heading = headingAt(); await Promise.all(pend);
    };
    let heading = profile === 'phone' ? -Math.PI / 2 : 0;
    await run('02-straight', 0, 1000, 1e9, 400);
    await run('03-right', 130, 2200, 1e9, 500);
    await run('04-left', -130, 2200, 1e9, 500);
    await run('05-fire', 60, 2200, 350, 350);
    s.setWingmen({ mode: 'idle' });
    await s.observer.brake(true);
    for (let i = 0; i < 4; i++) { await sleep(150); await s.capture(`06-coast-${i}`); }
    await s.observer.brake(false);
    s.setWingmen({ mode: 'follow', fire: false });
    await run('07-again', 200, 1800, 1e9, 400);
    s.mark('clip-end');
  } catch (e) { note(`error ${e.stack}`); }
  const closed = await s.close();
  note(JSON.stringify({ errors: closed?.errors, video: closed?.video, audio: closed?.audio?.results?.length }));
  try {
    const a = s.marks.find((m) => m.name === 'clip-start'); const b = s.marks.find((m) => m.name === 'clip-end');
    muxClip({ video: closed.video, audio: closed.audio, videoStartEpoch: closed.videoStartEpoch, startEpoch: a.epoch, endEpoch: b.epoch + 300, out: join(out, 'clip.mp4'), workDir: join(out, '.work') });
  } catch (e) { note(`clip ${e.message}`); }
}
writeFileSync(join(HERE, 'out', 'log.json'), JSON.stringify(log, null, 1));
