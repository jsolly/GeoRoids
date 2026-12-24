import { mkdirSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { scenarios, layoutFor, STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const here = dirname(fileURLToPath(import.meta.url));
const profile = process.argv[2];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const kit of ['scout', 'hauler']) {
  const outDir = join(here, 'out', `${profile}-${kit}`);
  mkdirSync(outDir, { recursive: true });
  const sc = scenarios[`carve-${kit}`];
  const stack = await restartServer(4460);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const s = new Session({ baseUrl: 'http://127.0.0.1:4460/', observerProfile: profile, observerKit: kit, wingmanKits: sc.wingmanKits, pilots: 3, outDir, prefix: '', sound: true, imageFormat: 'png' });
  const poses = [];
  try {
    await s.open();
    await wait(2500); await s.observer.page.screenshot({ path: join(outDir, 'title.png') });
    await s.joinAll({ startWingmen: false });
    await s.stage(sc.stage(layoutFor(PROFILES[profile], STAGE_ORIGIN)), origin);
    s.startWingmen();
    await wait(1200);
    s.mark('clip-start');
    await s.capture('00-rest');
    const base = profile === 'phone' ? -90 : 0;
    let n = 1;
    const shot = async (name) => { const st = await s.observer.state(0); poses.push({ name, ship: st?.ship }); await s.capture(`${String(n++).padStart(2, '0')}-${name}`); };
    const leg = async (name, from, rate, ms, fireEveryMs, times) => {
      const t0 = Date.now();
      const headingAt = () => ((from + (rate * Math.min(Date.now() - t0, ms)) / 1000) * Math.PI) / 180;
      s.setWingmen({ mode: 'carve', carve: { headingAt, fireEveryMs } });
      let last = t0; const due = [...times]; let busy = null;
      while (Date.now() - t0 < ms) {
        last = await s.observer.carve({ headingAt, fireEveryMs }, last);
        if (due.length && Date.now() - t0 >= due[0] && !busy) { const at = due.shift(); busy = shot(`${name}-${at}`).finally(() => { busy = null; }); }
        await wait(16);
      }
      await busy;
      return from + (rate * ms) / 1000;
    };
    let h = base;
    h = await leg('thrust', h, 0, 1100, 1e9, [120, 700]);
    h = await leg('hardright', h, 170, 1800, 380, [350, 900, 1500]);
    h = await leg('straightfire', h, 0, 900, 260, [300, 700]);
    h = await leg('hardleft', h, -170, 1900, 380, [350, 1000, 1600]);
    h = await leg('uturn', h + 170, 0, 1100, 1e9, [150, 450, 800]);
    s.setWingmen({ mode: 'idle' });
    await s.observer.releaseSteer();
    await s.observer.brake(true);
    await wait(180); await shot('coast-early');
    await wait(500); await shot('coast-mid');
    await wait(1200); await shot('stopped');
    h = await leg('relaunch', h, 90, 1400, 300, [120, 500, 1000]);
    s.setWingmen({ mode: 'follow', fire: false });
    for (let i = 0; i < 28; i++) { const st = await s.observer.state(0); await s.observer.brake(false); await s.observer.steerToward(st, { x: 0, y: 0 }); await wait(120); if (i === 14) { await shot('formation'); } }
    await shot('formation2');
    writeFileSync(join(outDir, 'poses.json'), JSON.stringify(poses, null, 1));
  } catch (e) { console.log('FAILED', kit, e.stack); }
  s.mark('clip-end');
  const c = await s.close();
  console.log(JSON.stringify(c.errors));
  if (c.video && existsSync(c.video)) {
    const a = s.marks.find((m) => m.name === 'clip-start')?.epoch ?? c.videoStartEpoch;
    const b = s.marks.findLast((m) => m.name === 'clip-end').epoch;
    try { muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: a, endEpoch: b, out: join(outDir, 'clip.mp4'), workDir: join(outDir, 'work') }); } catch (e) { console.log('mux', e.message); }
    rmSync(c.video, { force: true });
  }
  rmSync(join(outDir, 'work'), { recursive: true, force: true });
}
