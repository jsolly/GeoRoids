import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { layoutFor } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = join(import.meta.dirname, 'shots');
for (const [profile, kit] of [['desktop', 'scout'], ['desktop', 'hauler'], ['phone', 'scout'], ['phone', 'hauler']]) {
  const tag = `${profile}-${kit}`;
  const outDir = join(root, tag);
  mkdirSync(outDir, { recursive: true });
  const stack = await restartServer(4460);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const s = new Session({ baseUrl: 'http://127.0.0.1:4460/', observerUrl: 'http://127.0.0.1:4460/?performance=1&renderDpr=2', observerProfile: profile, observerKit: kit, wingmanKits: kit === 'scout' ? ['hauler', 'scout'] : ['scout', 'hauler'], outDir, prefix: `${tag}--`, imageFormat: 'png' });
  try {
    await s.open();
    await s.capture('title').catch(() => 0);
    await s.joinAll({ startWingmen: false });
    const lay = layoutFor(PROFILES[profile], { x: 1800, y: -500 });
    const d = profile === 'phone' ? 100 : 150;
    await s.stage({ observer: lay.at(0), wingmen: [lay.at(-30, d), lay.at(-30, -d)], rocks: [
      { name: 'a', material: 'metal', size: 40, ...lay.at(520, 60) }, { name: 'b', material: 'ice', size: 34, ...lay.at(300, 380) }, { name: 'c', material: 'crystal', size: 34, ...lay.at(200, -420) }] }, origin).catch((e) => console.log('stage', e.message));
    await s.capture('rest');
    s.mark('clip-start');
    const o = s.observer;
    const base = profile === 'phone' ? -Math.PI / 2 : 0;
    const t0 = Date.now();
    // heading offset, ms, braking, firing
    const plan = [[0, 1500, 0, 0], [100, 1000, 0, 1], [200, 1200, 0, 1], [60, 700, 0, 1], [60, 1100, 1, 0], [-90, 900, 0, 0], [90, 900, 0, 1], [-90, 900, 0, 1], [-90, 1500, 0, 1], [-90, 1400, 1, 0]];
    const total = plan.reduce((a, p) => a + p[1], 0);
    const headingAt = () => { let t = Date.now() - t0; for (const p of plan) { if (t < p[1]) return base + (p[0] * Math.PI) / 180; t -= p[1]; } return base; };
    s.wingmanMode = { mode: 'carve', carve: { headingAt, fireEveryMs: 500 } };
    s.startWingmen();
    let shot = 0, n = 0, i = 0, acc = 0;
    const shooter = (async () => { while (Date.now() - t0 < total) { await s.capture(`f${String(n++).padStart(2, '0')}-${Date.now() - t0}`).catch(() => 0); await sleep(120); } })();
    while (Date.now() - t0 < total) {
      const t = Date.now() - t0; acc = 0; i = 0;
      while (i < plan.length - 1 && t > acc + plan[i][1]) acc += plan[i++][1];
      const [, , brake, fire] = plan[i];
      const st = await o.state(400);
      if (st?.ship) {
        const h = headingAt();
        const ahead = { x: st.ship.x + Math.cos(h) * 200, y: st.ship.y + Math.sin(h) * 200 };
        await o.brake(!!brake); await o.steerToward(st, ahead);
        if (fire && Date.now() - shot > 420) { shot = Date.now(); await o.fire(st, ahead); }
      }
      await sleep(16);
    }
    await shooter;
    s.mark('clip-end');
  } catch (e) { console.log(tag, e.stack); }
  const c = await s.close();
  writeFileSync(join(outDir, 'errors.json'), JSON.stringify(c.errors));
  try {
    const a = s.marks.find((m) => m.name === 'clip-start')?.epoch, b = s.marks.find((m) => m.name === 'clip-end')?.epoch;
    if (c.video && a && b) console.log(tag, JSON.stringify(muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: a, endEpoch: b, out: join(outDir, `${tag}.mp4`), workDir: join(outDir, 'work') })).slice(0, 1500));
  } catch (e) { console.log('media', e.message); }
}
