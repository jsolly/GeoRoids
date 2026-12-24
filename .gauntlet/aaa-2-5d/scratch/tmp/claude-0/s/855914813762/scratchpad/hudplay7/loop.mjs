import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { layoutFor } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const profile = process.argv[2];
const out = `${import.meta.dirname}/${profile}`;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 4480;
async function world(scene) {
  const stack = await restartServer(port);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  const r = await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(scene) });
  if (!r.ok) throw new Error(await r.text());
  return origin;
}
async function audit(page, name) {
  const rows = await page.evaluate(() => {
    const res = [];
    for (const el of document.querySelectorAll('body *')) {
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
      const b = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const button = el.matches('button,a,[role=button]');
      if (b.width < 2 || b.height < 2 || s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) < 0.05) continue;
      if (!text && !button) continue;
      res.push({ text: (text || el.getAttribute('aria-label') || '').slice(0, 60), id: el.id, button, font: s.fontSize, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), op: s.opacity });
    }
    return { w: innerWidth, h: innerHeight, rows: res };
  });
  writeFileSync(`${out}/${name}-text.json`, JSON.stringify(rows));
}
async function run(name, { scene = {}, kit = 'scout', kits = ['hauler', 'scout'], stage, body }) {
  const session = new Session({ baseUrl: `http://127.0.0.1:${port}/?performance=1&renderDpr=2`, observerProfile: profile, observerKit: kit, wingmanKits: kits, pilots: 3, outDir: out, prefix: `${name}--`, sound: true });
  const ctx = { session, memo: {}, log: console.log, capture: (f) => session.capture(f), mark: (m) => session.mark(m) };
  const did = async (a, s = {}) => {
    try { const r = await actions[a](ctx, { action: a, ...s }); if (r) console.log(name, a, JSON.stringify(r)); return r; }
    catch (e) { console.log(name, a, 'ERR', e.message); }
  };
  const burst = async (label, n, gap) => { for (let i = 0; i < n; i++) { await session.capture(`${label}-${i}`).catch((e) => console.log(e.message)); await sleep(gap); } };
  let start;
  try {
    const origin = await world({ worker: false, spiders: false, ...scene });
    await session.open();
    ctx.observer = session.observer;
    await session.joinAll({ startWingmen: !stage });
    if (stage) { ctx.stage = await session.stage(stage(PROFILES[profile]), origin); session.startWingmen(); }
    start = Date.now();
    await body({ ctx, session, did, burst, page: session.observer.page });
  } catch (e) { console.log(name, 'FAIL', e.stack); }
  const end = Date.now();
  const closed = await session.close().catch((e) => console.log('close', e.message));
  try {
    if (closed?.video) muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: start, endEpoch: end, out: `${out}/${name}.mp4`, workDir: `${out}/.work` });
  } catch (e) { console.log('mux', e.message); }
  console.log(name, 'errors', JSON.stringify(closed?.errors ?? {}).slice(0, 400));
}
const touch = profile === 'phone';
await run('loop', {
  kit: 'hauler', kits: ['scout', 'hauler'],
  scene: { hazard: { kind: 'meteors', endsInMs: 235_000 } },
  stage: (p) => {
    const t = layoutFor(p, { x: 0, y: 0 });
    const lane = p.followDistance;
    return {
      observer: t.at(-1000), wingmen: [t.at(-980, lane), t.at(-980, -lane)],
      rocks: [
        { name: 'ore', material: 'metal', size: 40, health: 160, at: t.at(-760) },
        { name: 'cargo', material: 'crystal', ore: 'crystal', size: 34, at: t.at(-1192) },
      ],
    };
  },
  body: async ({ ctx, did, burst, page, session }) => {
    await did('wingmen', { mode: 'follow', fire: false });
    await did('waitVulnerable');
    await ctx.capture('rest'); await audit(page, 'rest');
    await did('mine', { rock: 'ore', shotIntervalMs: 420, captures: { hit: 'mine-hit', break: 'mine-break', after: 'mine-after' } });
    await did('tow', { rock: 'cargo', dragMs: 0, captures: { attach: 'tow-attach' } });
    await audit(page, 'tow');
    await did('deliver', { furnace: { x: 0, y: 0 }, captures: { approach: 'tow-approach', delivered: 'deliver', after: 'pour' } });
    await burst('after-deliver', 4, 500);
    await did('wingmen', { mode: 'follow', fire: false, spread: [9, 1] });
    await did('cruise', { ms: 5000, radius: 320, captures: [{ atMs: 2500, name: 'cruise-split-a' }, { atMs: 4800, name: 'cruise-split-b' }] });
    await did('wingmen', { mode: 'follow', fire: false });
    const shots = (async () => { for (let i = 0; i < 24; i++) { await session.capture(`storm-${String(i).padStart(2, '0')}`).catch(() => 0); await sleep(1600); } })();
    await did('goDown', { timeoutMs: 60_000, captures: { downed: 'downed', waiting: 'downed-wait' } });
    await audit(page, 'downed');
    await shots;
    await burst('late', 4, 2500);
  },
});
await run('field', {
  kit: 'scout',
  body: async ({ ctx, did, burst, page, session }) => {
    const o = ctx.observer;
    await did('waitVulnerable');
    await ctx.capture('spawn'); await audit(page, 'spawn');
    await did('wingmen', { mode: 'follow', fire: true });
    await did('cruise', { ms: 9000, radius: 420, fire: true, captures: [{ atMs: 3000, name: 'fire-a' }, { atMs: 6000, name: 'fire-b' }, { atMs: 8800, name: 'fire-c' }] });
    await o.brake(true); await sleep(900); await ctx.capture('braking'); await o.brake(false);
    await o.tool(); await burst('scan', 5, 350);
    await sleep(1500);
    await did('cruise', { ms: 4000, radius: 420 });
    await o.toggleContourLock().catch((e) => console.log('lock', e.message)); await burst('lock', 4, 400);
    await o.toggleContourLock().catch(() => 0);
    await did('wingmen', { mode: 'follow', fire: false, spread: [9, 1] });
    await did('cruise', { ms: 7000, radius: 420, captures: [{ atMs: 3500, name: 'split-a' }, { atMs: 6800, name: 'split-b' }] });
    await audit(page, 'split');
    await did('universeMap', { capture: 'map' });
    await audit(page, 'map');
    await page.keyboard.press('Escape'); await sleep(900); await ctx.capture('map-closed');
  },
});
const r = spawnSync('node', [`${H}/capture.mjs`, '--client-port', String(port), '--profiles', profile, '--scenarios', 'hud-rescue,hud-dodge,hud-spill', '--out', `${out}/cap`], { stdio: 'inherit' });
console.log('capture exit', r.status);
