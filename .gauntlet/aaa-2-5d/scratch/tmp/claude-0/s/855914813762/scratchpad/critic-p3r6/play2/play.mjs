// Live rock play: three pilots, every mineral. node play.mjs desktop|phone
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { layoutFor } = await import(`${H}/scenarios.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const profile = process.argv[2];
const phone = profile === 'phone';
const out = join(dirname(fileURLToPath(import.meta.url)), `out-${profile}`);
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stack = await restartServer(4470);
const origin = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
const s = new Session({
  baseUrl: 'http://127.0.0.1:4470/',
  observerUrl: 'http://127.0.0.1:4470/?performance=1&renderDpr=2',
  observerProfile: profile, observerKit: 'scout', wingmanKits: ['hauler', 'scout'],
  pilots: 3, outDir: out, prefix: '', sound: true, imageFormat: 'jpeg',
});
const L = layoutFor(PROFILES[profile], { x: 1800, y: -500 });
const f = PROFILES[profile].followDistance;
const k = phone ? 0.6 : 1;
const at = (a, b) => L.at(a * k, b * k);
const crew = { observer: L.at(0), wingmen: [L.at(-90, f), L.at(-90, -f)] };
const ctx = { session: s, memo: {}, log: console.log, capture: (n) => s.capture(n), mark: (m) => s.mark(m) };
const step = async (name, fn) => { s.mark(name); try { const r = await fn(); console.log(name, JSON.stringify(r ?? 'ok')); } catch (e) { console.log(name, 'FAILED', e.message); } };
const burst = async (name, n) => { for (let i = 0; i < n; i++) await s.capture(`${name}-${i}`); };
const pair = (n, a, b, m1, m2, r1, r2, v = 1.1) => {
  const o = L.at(0), u = L.at(0, 1); const d = { x: u.x - o.x, y: u.y - o.y };
  return [
    { name: `${n}1`, material: m1, size: r1, spin: 0.01, at: at(a, b - 115), velocity: { x: d.x * v, y: d.y * v } },
    { name: `${n}2`, material: m2, size: r2, spin: -0.006, at: at(a, b + 115), velocity: { x: -d.x * v, y: -d.y * v } },
  ];
};
try {
  await s.open(); ctx.observer = s.observer;
  await s.joinAll({ startWingmen: true });
  s.mark('clip-start');
  // the real, unstaged field: fly out through it with the crew following
  await step('free-flight', async () => {
    const targets = [[900, -700], [1800, -200], [1500, 900]];
    for (const [i, [x, y]] of targets.entries()) {
      const r = await s.observer.flyTo({ x, y }, { arrive: 160, timeoutMs: 9000, brakeOnArrive: false });
      await s.capture(`free-${i}`);
      console.log('free', i, r.arrived, (await s.observer.state(600)).rocks.map((q) => `${q.material}${Math.round(q.r)}`).join(' '));
    }
  });
  s.setWingmen({ mode: 'idle' });
  await step('ram', async () => {
    const st = await s.observer.state(1200);
    const rock = st.rocks.find((q) => q.r > 30);
    if (!rock) return 'none';
    await s.observer.flyTo((z) => z.rocks.find((q) => q.id === rock.id) ?? null, { arrive: rock.r + 30, timeoutMs: 9000, brakeOnArrive: false });
    await burst('ram', 4);
    return rock;
  });
  // one of each mineral, two sizes, in the same light
  await step('lineup', async () => {
    ctx.stage = await s.stage({ ...crew, rocks: [
      { name: 'ice', material: 'ice', size: 46, spin: 0.006, look: 1, at: at(230, -230) },
      { name: 'rubble', material: 'rubble', size: 46, spin: 0.006, look: 1, at: at(300, -75) },
      { name: 'crystal', material: 'crystal', size: 46, spin: 0.006, look: 1, at: at(300, 85) },
      { name: 'metal', material: 'metal', size: 46, spin: 0.006, look: 1, health: 120, at: at(230, 240) },
      { name: 's1', material: 'rubble', size: 20, look: 2, spin: 0.01, at: at(470, -170) },
      { name: 's2', material: 'crystal', size: 20, look: 3, spin: 0.01, at: at(470, 0) },
      { name: 's3', material: 'metal', size: 20, look: 3, spin: 0.01, at: at(470, 160) },
      { name: 's4', material: 'ice', size: 20, look: 3, spin: 0.01, at: at(480, 260) },
    ] }, origin);
    await s.capture('lineup-a'); await sleep(1500); await s.capture('lineup-b');
  });
  for (const m of ['ice', 'rubble', 'crystal', 'metal'])
    await step(`break-${m}`, () => actions.mine(ctx, { rock: m, shotIntervalMs: 420, breakDelayMs: 60, afterMs: 250, timeoutMs: 25000, hitWhenLanded: true, captures: { approach: `${m}-aim`, hit: `${m}-hit`, break: `${m}-break`, after: `${m}-debris` } }));
  for (const m of ['crystal', 'rubble', 'ice'])
    await step(`colossal-${m}`, async () => {
      ctx.stage = await s.stage({ ...crew, rocks: [
        { name: 'big', material: m, size: 90, health: 300, spin: 0.002, look: 1, at: L.at(90 + PROFILES[profile].standoff + 20) },
        { name: 'lw', material: 'metal', size: 34, health: 100000, look: 1, at: L.at(130, f + (phone ? 10 : 60)) },
        { name: 'rw', material: 'metal', size: 34, health: 100000, look: 2, at: L.at(130, -f - (phone ? 10 : 60)) },
      ] }, origin);
      s.setWingmen({ mode: 'hold', fire: true, targets: ['lw', 'rw'] });
      return await actions.mine(ctx, { rock: 'big', shotIntervalMs: 420, breakDelayMs: 100, afterMs: 400, timeoutMs: 60000, hitWhenLanded: true,
        captures: { hit: `big-${m}-hit`, break: `big-${m}-break`, after: `big-${m}-debris` },
        damageCaptures: [{ belowShare: 0.6, name: `big-${m}-60` }, { belowShare: 0.25, name: `big-${m}-25` }] });
    });
  s.setWingmen({ mode: 'idle' });
  await step('knock', async () => {
    ctx.stage = await s.stage({ ...crew, rocks: phone
      ? [...pair('a', 230, 0, 'ice', 'rubble', 34, 34), ...pair('b', 420, 0, 'metal', 'crystal', 34, 34), ...pair('c', 610, 0, 'metal', 'metal', 34, 28, 1.6)]
      : [...pair('a', 200, 0, 'ice', 'rubble', 42, 42), ...pair('b', 370, 0, 'metal', 'crystal', 42, 42), ...pair('c', 540, 0, 'metal', 'metal', 42, 34, 1.6)] }, origin);
    await burst('knock', 14);
  });
  await sleep(1500);
} finally {
  s.mark('clip-end');
  const c = await s.close();
  writeFileSync(join(out, 'marks.json'), JSON.stringify({ marks: s.marks, errors: c.errors, frames: s.frames }, null, 1));
  const a = s.marks.find((m) => m.name === 'clip-start'); const b = s.marks.at(-1);
  if (a && c.video) {
    try { console.log(JSON.stringify(muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: a.epoch, endEpoch: b.epoch, out: join(out, 'play.mp4'), workDir: join(out, 'work') })).slice(0, 400)); } catch (e) { console.log(e.message); }
  }
}
process.exit(0);
