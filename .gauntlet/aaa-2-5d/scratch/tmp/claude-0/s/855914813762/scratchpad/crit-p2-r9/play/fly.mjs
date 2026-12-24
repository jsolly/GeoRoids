import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const here = dirname(fileURLToPath(import.meta.url));
const profile = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const kit of ['scout', 'hauler']) {
  const out = join(here, 'out', `${profile}-${kit}`);
  mkdirSync(out, { recursive: true });
  const s = new Session({
    baseUrl: 'http://127.0.0.1:4460/',
    observerProfile: profile,
    observerKit: kit,
    observerName: `Vega${kit[0]}`,
    wingmanKits: kit === 'scout' ? ['hauler', 'scout'] : ['scout', 'hauler'],
    outDir: out,
    prefix: '',
    imageFormat: 'png',
    sound: true,
  });
  const log = [];
  try {
    await s.open();
    await s.capture('00-title');
    await s.joinAll();
    const p = s.observer;
    let head = Math.PI / 2;
    const step = async (heading, fire) => {
      const st = await p.state(300);
      const to = { x: st.ship.x + Math.cos(heading) * 200, y: st.ship.y + Math.sin(heading) * 200 };
      if (fire) await p.fire(st, to); else await p.steerToward(st, to);
      log.push({ t: Date.now(), heading, fire, ship: st.ship, players: st.players.length });
    };
    const leg = async (name, turnPerTick, ticks, shots, fireEvery = 0) => {
      for (let i = 0; i < ticks; i++) {
        head += turnPerTick;
        await step(head, fireEvery && i % fireEvery === 0);
        if (shots.includes(i)) await s.capture(`${name}-${i}`);
        await sleep(80);
      }
    };
    s.mark('clip-start');
    await s.capture('01-arrive');
    await leg('02-cruise', 0, 30, [8, 20, 29]);
    await leg('03-turn-right', 0.28, 24, [3, 7, 11, 15, 19, 23]);
    await leg('04-turn-left', -0.28, 24, [3, 7, 11, 15, 19, 23]);
    s.setWingmen({ fire: true });
    await leg('05-fire', 0, 24, [1, 5, 9, 13, 17], 4);
    await leg('06-turn-fire', 0.2, 24, [5, 9, 13, 17, 21], 4);
    // Flip straight back.
    head += Math.PI;
    await leg('07-reversal', 0, 14, [1, 3, 5, 8, 12]);
    // Coast: brake held, then released.
    await p.brake(true);
    for (let i = 0; i < 6; i++) { await sleep(220); await s.capture(`08-coast-${i}`); }
    await sleep(1500);
    await s.capture('09-parked');
    await p.brake(false);
    for (let i = 0; i < 6; i++) { await step(head, false); await s.capture(`10-relight-${i}`); await sleep(100); }
    s.mark('clip-end');
    await p.page.emulateMedia({ reducedMotion: 'reduce' });
    await leg('11-reduced-turn', 0.28, 16, [5, 9, 13]);
  } catch (error) {
    console.log(`${profile} ${kit}: ${error.stack}`);
  }
  const closed = await s.close();
  const at = (n) => s.marks.findLast((m) => m.name === n)?.epoch;
  try {
    muxClip({
      video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio,
      startEpoch: at('clip-start'), endEpoch: at('clip-end') ?? Date.now(),
      out: join(out, 'play.mp4'), workDir: join(out, 'work'),
    });
  } catch (error) { console.log('mux', String(error)); }
  writeFileSync(join(out, 'log.json'), JSON.stringify({ log, marks: s.marks, errors: closed.errors, sounds: closed.audio?.sounds, frames: s.frames }));
}
