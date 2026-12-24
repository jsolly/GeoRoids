import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { restartServer } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
import { muxClip } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/media.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const profile = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const kit of ['hauler', 'scout']) {
  const outDir = new URL(`./out-${profile}-${kit}`, import.meta.url).pathname;
  mkdirSync(outDir, { recursive: true });
  const stack = await restartServer(4460);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const s = new Session({
    baseUrl: 'http://127.0.0.1:4460/',
    observerUrl: 'http://127.0.0.1:4460/?performance=1&renderDpr=2',
    observerProfile: profile, observerKit: kit, wingmanKits: kit === 'scout' ? ['hauler', 'scout'] : ['scout', 'hauler'],
    pilots: 3, outDir, prefix: '', sound: true, imageFormat: 'png',
  });
  const o = () => s.observer;
  const log = [];
  try {
    await s.open(); for (const p of [s.observer, ...s.wingmen]) p.page.setDefaultTimeout(120000);
    await s.joinAll({ startWingmen: false });
    const c = { x: 1800, y: -500 };
    const d = profile === 'phone' ? 95 : 150;
    await s.stage({ observer: c, wingmen: [{ x: c.x - 30, y: c.y + d }, { x: c.x - 30, y: c.y - d }], rocks: [{ name: 'm', material: 'metal', size: 34, look: 1, at: { x: c.x + 700, y: c.y + 500 } }] }, origin);
    const shot = async (n) => {
      const st = await o().state(0);
      await s.capture(n);
      log.push({ n, a: st.ship.angle, v: Math.hypot(st.ship.vx, st.ship.vy), others: st.players.map((p) => [p.name, Math.round(p.x - st.ship.x), Math.round(p.y - st.ship.y)]) });
    };
    await sleep(3500);
    await shot('01-rest');
    s.setWingmen({ mode: 'follow', fire: true });
    s.startWingmen();
    const steer = async (h) => {
      const st = await o().state(0);
      await o().steerToward(st, { x: st.ship.x + Math.cos(h) * 300, y: st.ship.y + Math.sin(h) * 300 });
    };
    s.mark('clip-start');
    await o().brake(false);
    await steer(0); await sleep(900); await shot('02-thrust-a'); await sleep(500); await shot('02-thrust-b');
    // hard turns: a sweeping heading, frames through it
    let k = 0;
    for (const rate of [2.4, -2.4]) {
      let h = (await o().state(0)).ship.angle * -1;
      for (let i = 0; i < 14; i++) {
        h += rate * 0.16;
        await steer(h); await sleep(120);
        if (i % 3 === 2) { await shot(`03-turn-${k++}`); }
      }
    }
    // snap reversal
    const h0 = -(await o().state(0)).ship.angle;
    await steer(h0 + Math.PI * 0.9); await sleep(80); await shot('04-snap-a'); await steer(h0 + Math.PI * 0.9); await sleep(80); await shot('04-snap-b'); await sleep(200); await shot('04-snap-c');
    // fire while flying
    for (let i = 0; i < 4; i++) { const st = await o().state(600); await o().fire(st); await shot(`05-fire-${i}`); await sleep(200); }
    // coast / brake
    await o().brake(true); await sleep(60); await shot('06-coast-a'); await sleep(200); await shot('06-coast-b'); await sleep(900); await shot('06-coast-c');
    await o().brake(false); await sleep(60); await shot('07-relight-a'); await sleep(150); await shot('07-relight-b');
    await o().tool(); await sleep(150); await shot('08-tool');
    await sleep(500);
  } catch (e) { console.log('ERR', e.stack); try { await s.capture('99-error'); } catch {} }
  s.mark('clip-end');
  writeFileSync(`${outDir}/log.json`, JSON.stringify({ log, marks: s.marks }, null, 1));
  const closed = await s.close();
  console.log(JSON.stringify(closed.errors));
  try {
    const a = s.marks.find((m) => m.name === 'clip-start').epoch - 300; const b = s.marks.findLast((m) => m.name === 'clip-end').epoch;
    console.log(JSON.stringify(muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: a, endEpoch: b, out: `${outDir}/clip.mp4`, workDir: `${outDir}/.work` })));
  } catch (e) { console.log('mux', e.message); }
}
