import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { layoutFor, scenarios } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/scenarios.mjs';
import { restartServer } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
import { muxClip, analyzeAudio } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/media.mjs';

const port = 4460;
const profile = process.argv[2];
const here = import.meta.dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(kit) {
  const outDir = join(here, 'out', `${profile}-${kit}`);
  mkdirSync(join(outDir, 'frames'), { recursive: true });
  const stack = await restartServer(port);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worker: false, spiders: false }),
  });
  const base = `http://127.0.0.1:${port}/`;
  const s = new Session({
    baseUrl: base,
    observerUrl: `${base}?performance=1&renderDpr=${profile === 'phone' ? 2 : 1}`,
    observerProfile: profile,
    observerKit: kit,
    wingmanKits: kit === 'scout' ? ['hauler', 'scout'] : ['scout', 'hauler'],
    pilots: 3,
    outDir,
    prefix: '',
    sound: true,
    imageFormat: 'jpeg',
  });
  const log = [];
  try {
    await s.open();
    const tj = Date.now();
    try { await s.joinAll({ startWingmen: false }); } catch (e) {
      console.log('join failed after', Date.now() - tj, String(e).slice(0, 200));
      for (const p of [s.observer, ...s.wingmen]) {
        await p.page.screenshot({ path: join(outDir, `joinfail-${p.name}.png`), timeout: 60000 }).catch((x) => console.log(String(x).slice(0, 200)));
        console.log(p.name, await p.page.evaluate(() => { const i = document.querySelector('#playerNameInput'); const r = i.getBoundingClientRect(); const c = getComputedStyle(i); return JSON.stringify({ disabled: i.disabled, readOnly: i.readOnly, r: [r.x, r.y, r.width, r.height], v: c.visibility, o: c.opacity, inert: Boolean(i.closest('[inert]')) }); }).catch(String));
      }
      for (const p of [s.observer, ...s.wingmen]) p.page.setDefaultTimeout(120000);
      await s.joinAll({ startWingmen: false });
    }
    console.log('joined in', Date.now() - tj);
    const scene = scenarios[`carve-${kit}`].stage(layoutFor(PROFILES[profile], { x: 1800, y: -500 }));
    await s.stage(scene, origin);
    await sleep(3500);
    const o = s.observer;
    s.mark('clip-start');
    const shot = async (name) => {
      const st = await o.state(0);
      await s.capture(name);
      log.push({ name, t: Date.now(), angle: st.ship.angle, v: Math.hypot(st.ship.vx, st.ship.vy), health: st.ship.health, crew: st.players.map((p) => [p.name, p.kit]) });
    };
    const head = async (deg) => {
      const st = await o.state(0);
      const a = (deg * Math.PI) / 180;
      await o.steerToward(st, { x: st.ship.x + Math.cos(a) * 200, y: st.ship.y + Math.sin(a) * 200 });
      return st;
    };
    const d0 = o.touch ? -90 : 0;
    let deg = d0;
    s.setWingmen({ mode: 'carve', carve: { headingAt: () => (deg * Math.PI) / 180, fireEveryMs: 700 } });
    await shot('00-rest');
    s.startWingmen();
    await o.brake(false);
    await head(deg);
    for (let i = 0; i < 4; i++) { await sleep(200); await head(deg); await shot(`01-thrust-${i}`); }
    deg = d0 + 170;
    for (let i = 0; i < 7; i++) { await head(deg); await shot(`02-reverse-${i}`); }
    // sustained turn at a hard rate
    const t0 = Date.now();
    for (let i = 0; Date.now() - t0 < 2800; i++) {
      deg = d0 + 170 + ((Date.now() - t0) / 1000) * 130;
      await head(deg);
      if (i % 6 === 5) await shot(`03-turn-${String(i).padStart(3, '0')}`);
      await sleep(16);
    }
    for (let i = 0; i < 4; i++) {
      const st = await head(deg);
      const a = (deg * Math.PI) / 180;
      await o.fire(st, { x: st.ship.x + Math.cos(a) * 200, y: st.ship.y + Math.sin(a) * 200 });
      await shot(`04-fire-${i}`);
      await sleep(150);
    }
    await o.releaseSteer();
    await o.brake(true);
    for (let i = 0; i < 5; i++) { await shot(`05-coast-${i}`); await sleep(120); }
    await o.brake(false);
    await sleep(250);
    await shot('06-rethrust-0');
    // turn the hull slowly through a circle to see the light on it from every side
    for (let k = 0; k < 8; k++) {
      deg += 45;
      const until = Date.now() + 420;
      while (Date.now() < until) { await head(deg); await sleep(25); }
      await shot(`07-around-${k}`);
    }
  } catch (e) {
    log.push({ error: String(e.stack ?? e) });
    console.log(String(e.stack ?? e));
  }
  s.mark('clip-end');
  const closed = await s.close();
  writeFileSync(join(outDir, 'log.json'), JSON.stringify({ log, errors: closed.errors }, null, 1));
  try {
    const a = s.marks.find((m) => m.name === 'clip-start').epoch;
    const b = s.marks.findLast((m) => m.name === 'clip-end').epoch;
    muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: a, endEpoch: b, out: join(outDir, 'clip.mp4'), workDir: join(outDir, 'work') });
    const an = analyzeAudio(join(outDir, 'clip.mp4'));
    delete an.envelope50ms;
    console.log(profile, kit, JSON.stringify(an));
  } catch (e) { console.log('mux', String(e)); }
}
for (const kit of ['scout', 'hauler']) await run(kit);
