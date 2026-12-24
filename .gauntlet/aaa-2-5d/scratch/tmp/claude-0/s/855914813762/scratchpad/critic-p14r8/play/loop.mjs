import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { sleep } = await import(`${H}/util.mjs`);
const { layoutFor, scenarios, STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const port = 4480;
const here = process.cwd();
const log = (...a) => console.log(...a);

const readHud = () => {
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const button = el.tagName === 'BUTTON';
    if (!(own || button) || r.width < 2 || r.height < 2) continue;
    const c = getComputedStyle(el);
    if (c.visibility === 'hidden' || c.opacity === '0') continue;
    out.push({ tag: el.tagName, text: (el.innerText ?? el.textContent).trim().slice(0, 60),
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      font: c.fontSize, weight: c.fontWeight, color: c.color, aria: el.getAttribute('aria-label') });
  }
  return out;
};

async function play(profile) {
  const outDir = `${here}/out/${profile}`;
  mkdirSync(outDir, { recursive: true });
  const stack = await restartServer(port);
  await fetch(`http://127.0.0.1:${stack.serverPort}/harness/scene`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: true, spiders: true }) });
  const session = new Session({ baseUrl: `http://127.0.0.1:${port}/`, observerProfile: profile === 'landscape' ? 'landscape' : profile,
    observerUrl: `http://127.0.0.1:${port}/?performance=1&renderDpr=2`,
    observerKit: 'scout', wingmanKits: ['hauler', 'scout'], pilots: 3, outDir, prefix: 'loop--', sound: true });
  const ctx = { session, memo: {}, log, capture: (f) => session.capture(f), mark: (m) => session.mark(m) };
  const hud = {};
  const step = async (name, fn) => { try { log(profile, name, JSON.stringify(await fn() ?? {}).slice(0, 300)); } catch (e) { log(profile, name, 'ERR', e.message.slice(0, 300)); } };
  try {
    await session.open();
    ctx.observer = session.observer;
    await session.joinAll({ startWingmen: true });
    const page = session.observer.page;
    const cap = async (n) => { await session.capture(n); hud[n] = await page.evaluate(readHud); };
    await cap('spawn'); await sleep(2500); await cap('spawn-3s');
    await step('vuln', () => actions.waitVulnerable(ctx, {}));
    session.setWingmen({ mode: 'follow', fire: true });
    await step('cruise', () => actions.cruise(ctx, { ms: 9000, radius: 420, fire: true, captures: [{ atMs: 3000, name: 'c1' }, { atMs: 6000, name: 'c2' }, { atMs: 8800, name: 'c3' }] }));
    await cap('after-cruise');
    await step('scan', async () => { await session.observer.tool(); await sleep(350); await cap('scan-a'); await sleep(1200); await cap('scan-b'); await sleep(2500); await cap('scan-c'); });
    await step('lock', async () => { await session.observer.toggleContourLock(); await sleep(1200); await cap('lock-a'); await sleep(1500); await cap('lock-b'); await session.observer.toggleContourLock(); });
    session.setWingmen({ mode: 'follow', fire: false, spread: [12, 6] });
    await step('split', () => actions.cruise(ctx, { ms: 9000, radius: 500, captures: [{ atMs: 5000, name: 'split-a' }, { atMs: 8800, name: 'split-b' }] }));
    await cap('split-end');
    await step('radar-click', async () => {
      const r = await page.evaluate(() => [...document.querySelectorAll('canvas,button,[role=button]')].map((e) => { const b = e.getBoundingClientRect(); return { id: e.id, cls: String(e.className).slice(0, 60), aria: e.getAttribute('aria-label'), x: b.x, y: b.y, w: b.width, h: b.height }; }));
      hud.controls = r; return r.length; });
    await step('map', () => actions.universeMap(ctx, { capture: 'map' }));
    await sleep(800); await cap('after-map');
  } catch (e) { log(profile, 'FAILED', e.stack); }
  writeFileSync(`${outDir}/hud.json`, JSON.stringify(hud, null, 1));
  const closed = await session.close();
  log(profile, 'errors', JSON.stringify(closed.errors).slice(0, 1500));
}
if (process.argv[2] === 'loop') for (const p of process.argv.slice(3)) await play(p);
else {
  const r = spawnSync('node', [`${H}/capture.mjs`, '--client-port', String(port), '--out', `${here}/out/cap`, '--profiles', process.argv[3], '--scenarios', process.argv[4]], { stdio: 'inherit' });
  process.exitCode = r.status;
}
