import { mkdirSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { layoutFor } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = process.argv[2];
const out = `${process.cwd()}/out-${profile}`;
mkdirSync(out, { recursive: true });
for (const kit of ['scout', 'hauler']) {
  const stack = await restartServer(4460);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const url = 'http://127.0.0.1:4460/';
  const session = new Session({ baseUrl: url, observerUrl: `${url}?performance=1&renderDpr=${profile === 'phone' ? 2 : 1}`,
    observerProfile: profile, observerKit: kit, wingmanKits: kit === 'scout' ? ['hauler', 'scout'] : ['scout', 'hauler'], pilots: 3,
    outDir: out, prefix: `${kit}-`, sound: true, imageFormat: 'png' });
  try {
    await session.open();
    await session.capture('00-title');
    await session.joinAll({ startWingmen: false });
    const lay = layoutFor(PROFILES[profile], STAGE_ORIGIN);
    const d = PROFILES[profile].followDistance;
    const scene = { observer: lay.at(0), wingmen: [lay.at(-20, d), lay.at(-20, -d)],
      rocks: [{ name: 'r1', material: 'ice', size: 30, look: 1, at: lay.at(420, 60) }, { name: 'r2', material: 'metal', size: 34, look: 2, at: lay.at(-420, 0) }] };
    await session.stage(scene, origin);
    session.startWingmen();
    const o = session.observer;
    session.mark('go');
    await sleep(600);
    await session.capture('01-rest');
    session.setWingmen({ mode: 'follow', fire: false });
    const ctx = { session, observer: o, memo: {}, log: console.log, capture: (n) => session.capture(n), mark: (n) => session.mark(n) };
    await actions.carve(ctx, { action: 'carve', fireEveryMs: 700, turns: [[1400, 0], [1600, 120], [500, 0], [1600, -120], [500, 0], [700, 270], [800, 0], [700, -270], [900, 0]],
      captures: [[700, '02-straight'], [1900, '03-turnR'], [2600, '04-turnR2'], [4100, '05-turnL'], [4800, '06-turnL2'], [6000, '07-snap'], [6900, '08-after'], [7700, '09-snapL']].map(([atMs, name]) => ({ atMs, name })) });
    // coast / brake, then thrust again
    const s0 = await o.state(0);
    await o.releaseAll();
    await o.brake(true);
    for (const n of ['10-brake-a', '11-brake-b', '12-brake-c']) { await session.capture(n); await sleep(120); }
    await sleep(700);
    await session.capture('13-stopped');
    const fast = s0?.ship ? Math.hypot(s0.ship.vx ?? 0, s0.ship.vy ?? 0) : null;
    await o.brake(false);
    for (const n of ['14-launch-a', '15-launch-b', '16-launch-c']) { await session.capture(n); await sleep(100); }
    for (let i = 0; i < 6; i++) { const s = await o.state(500); if (s) { await o.fire(s); } await session.capture(`17-fire-${i}`); await sleep(180); }
    session.setWingmen({ mode: 'follow', fire: true });
    await actions.cruise(ctx, { action: 'cruise', ms: 6000, radius: 280, captures: [{ atMs: 1800, name: '18-crew-a' }, { atMs: 3600, name: '19-crew-b' }, { atMs: 5200, name: '20-crew-c' }] });
    console.log(kit, 'speed', fast, JSON.stringify((await o.state(0))?.screen));
    // reduced motion while turning
    await o.page.emulateMedia({ reducedMotion: 'reduce' });
    session.setWingmen({ mode: 'follow', fire: false });
    await actions.carve(ctx, { action: 'carve', fireEveryMs: 700, turns: [[600, 0], [1500, 140], [500, 0]], captures: [{ atMs: 1500, name: '21-reduced-turn' }] });
    session.mark('end');
  } catch (e) { console.log(kit, 'FAILED', e.stack); await session.capture('99-fail').catch(() => 0); }
  const end = Date.now();
  const closed = await session.close();
  console.log(kit, 'errors', JSON.stringify(closed.errors));
  const go = session.marks.find((m) => m.name === 'go');
  if (closed.video && go) {
    console.log(JSON.stringify(muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: go.epoch, endEpoch: Math.min(end, go.epoch + 30000), out: `${out}/${kit}.mp4`, workDir: `${out}/.work-${kit}` })));
  }
}
process.exit(0);
