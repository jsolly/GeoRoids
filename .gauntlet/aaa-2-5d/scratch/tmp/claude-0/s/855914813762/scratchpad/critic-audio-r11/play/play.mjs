// Live play: staged crew moments, then a free flight in the open world, with sound.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const here = dirname(fileURLToPath(import.meta.url));
const profile = process.argv[2];
const port = 4340;
const out = join(here, `res-${profile}`);
mkdirSync(out, { recursive: true });
const { Session } = await import(`${H}/session.mjs`);
const { muxClip, cuesForClip } = await import(`${H}/media.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function free() {
  await restartServer(port);
  const s = new Session({
    baseUrl: `http://127.0.0.1:${port}/`,
    observerProfile: profile, observerKit: 'hauler', wingmanKits: ['scout', 'hauler'],
    pilots: 3, outDir: out, prefix: 'free--', sound: true,
  });
  const notes = [];
  const t0 = Date.now();
  const note = (n, extra = {}) => { notes.push({ t: (Date.now() - t0) / 1000, epoch: Date.now(), n, ...extra }); };
  let start = Date.now();
  try {
    await s.open();
    // a first tap so audio may run, then rest on the title
    start = Date.now();
    await s.observer.page.mouse?.click?.(5, 5).catch(() => {});
    note('title');
    await s.capture('title');
    await sleep(14000);
    note('join');
    await s.joinAll();
    note('joined');
    s.setWingmen({ mode: 'follow', fire: false });
    const p = s.observer;
    await p.brake(false);
    const end = Date.now() + 110000;
    let lastFire = 0; let phase = 0; let target = null; let prev = null; let cap = 0;
    while (Date.now() < end) {
      const st = await p.state(1200);
      if (!st?.ship) { await sleep(200); continue; }
      if (prev && prev.ship.health !== st.ship.health) note('health', { from: prev.ship.health, to: st.ship.health });
      if (prev && prev.score !== st.score) note('score', { to: st.score });
      if (prev && prev.ship.cargo !== st.ship.cargo) note('cargo', { to: st.ship.cargo });
      if (prev && prev.ship.towId !== st.ship.towId) note('tow', { to: st.ship.towId });
      prev = st;
      target = st.rocks.find((r) => r.id === target?.id) ?? st.rocks[0] ?? null;
      const el = Date.now() - (end - 110000);
      if (el < 12000 || !target) {
        await p.steerToward(st, { x: st.ship.x + Math.cos(el / 3500) * 400, y: st.ship.y + Math.sin(el / 3500) * 400 });
      } else {
        const d = target.distance;
        await p.brake(d < 230 && el < 80000);
        await p.steerToward(st, target);
        if (el < 80000 && d < 360 && Date.now() - lastFire > 420) { lastFire = Date.now(); await p.fire(st, target); note('fire', { rock: target.material, r: target.r, hp: target.health }); }
      }
      if (Math.floor(el / 15000) > cap) { cap = Math.floor(el / 15000); await s.capture(`t${cap}`); }
      await sleep(60);
    }
  } catch (e) { note('error', { m: String(e.stack ?? e) }); }
  const endE = Date.now();
  const closed = await s.close();
  writeFileSync(join(out, 'free-notes.json'), JSON.stringify({ start, notes, errors: closed.errors }, null, 1));
  try {
    const clip = join(out, 'free.mp4');
    muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: start, endEpoch: endE, out: clip, workDir: join(out, '.w') });
    writeFileSync(join(out, 'free.cues.json'), JSON.stringify(cuesForClip(closed.cues, { startEpoch: start, durationS: (endE - start) / 1000 })));
  } catch (e) { writeFileSync(join(out, 'free-mux-error.txt'), String(e.stack ?? e)); }
}
await free();
const scenarios = 'title-screen,fly-cruise,mine-damage,rock-field,tow-crew,deliver-crew,smash-crew,take-damage-crew';
const r = spawnSync('node', [join(H, 'capture.mjs'), '--client-port', String(port), '--out', join(out, 'cap'), '--profiles', profile, '--scenarios', scenarios, '--pilots', '3', '--max-clip-s', '30'], { stdio: 'inherit', cwd: H });
console.log('capture exit', r.status);
