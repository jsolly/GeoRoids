// Short scripted play: join with sound, brake, relight, bank both ways, lock, fire. Keeps only the sound and cue times.
import { writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(`${H}session.mjs`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const profile of process.argv.slice(2)) {
  const s = new Session({ baseUrl: 'http://127.0.0.1:4340/', observerProfile: profile, observerKit: 'scout', pilots: 1, outDir: null, sound: true });
  const log = [];
  try {
    await s.open();
    const o = s.observer;
    await wait(4000);
    log.push(['join', Date.now()]);
    await s.joinAll({ skipObserverFlyIn: false });
    const go = async (name, ms, turn) => {
      log.push([name, Date.now()]);
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const st = await o.state();
        const a = Math.atan2(st.ship.vy ?? 0, st.ship.vx ?? 1) + turn;
        await o.steerToward(st, { x: st.ship.x + Math.cos(a) * 400, y: st.ship.y + Math.sin(a) * 400 });
        if (name === 'fire' && st.rocks[0]) await o.fire(st, st.rocks[0]);
        await wait(60);
      }
    };
    await go('straight', 3000, 0);
    log.push(['brake', Date.now()]); await o.brake(true); await wait(1800); await o.brake(false);
    await go('relight', 2500, 0);
    await go('bank right', 1200, 1.2);
    await go('straight', 2000, 0);
    await go('bank left', 1200, -1.2);
    await go('fire', 5000, 0.1);
  } catch (e) { log.push(['ERROR ' + e.message, Date.now()]); }
  const c = await s.close();
  c.audio.results.forEach((r, i) => writeFileSync(`${process.env.OUT}/${profile}-${i}.webm`, Buffer.from(r.base64 ?? '', 'base64')));
  writeFileSync(`${process.env.OUT}/${profile}.json`, JSON.stringify({ log, cues: c.cues, errors: c.errors, audioErrors: c.audio.errors, rec: c.audio.results.map(({ base64, ...r }) => r) }));
}
