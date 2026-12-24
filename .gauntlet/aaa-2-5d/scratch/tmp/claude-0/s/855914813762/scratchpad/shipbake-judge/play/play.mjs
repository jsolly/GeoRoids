// Three pilots: refit in the hangar, launch, a crewmate joining in play, turns, a ram, a tow.
import { writeFileSync, mkdirSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H + 'session.mjs');
const { actions } = await import(H + 'actions.mjs');
const { restartServer } = await import(H + 'stack.mjs');
const { sleep } = await import(H + 'util.mjs');
const here = new URL('.', import.meta.url).pathname;
const CASES = {
  desktop: { profile: 'desktop', kit: 'scout', slot: 'engine', module: 'engine-torch' },
  phone: { profile: 'phone', kit: 'hauler', slot: 'engine', module: 'engine-torch' },
  hauler: { profile: 'desktop', kit: 'hauler', slot: 'hull', module: 'frame-bastion' },
  twin: { profile: 'desktop', kit: 'hauler', slot: 'engine', module: 'engine-torch', query: '&worldRenderer=canvas2d' },
};
const watch = () => {
  const log = (window.__gaps = { frames: [], bakes: [], count: 0 });
  let last = performance.now();
  const tick = (now) => { if (now - last > 50) log.frames.push([Math.round(last), Math.round(now - last)]); log.count += 1; last = now; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const Real = window.Worker;
  window.Worker = class extends Real {
    constructor(url, options) { super(url, options); this.hull = String(url).includes('shipBake'); if (this.hull) this.addEventListener('message', (e) => log.bakes.push(['done', Math.round(performance.now()), e.data.fit.kitId, e.data.fit.utility, JSON.stringify(e.data.fit.loadout)])); }
    postMessage(...a) { if (this.hull) log.bakes.push(['ask', Math.round(performance.now()), a[0].kitId, a[0].utility, JSON.stringify(a[0].loadout)]); super.postMessage(...a); }
  };
};
for (const name of process.argv.slice(2)) {
  const c = CASES[name];
  const out = `${here}out/${name}`;
  mkdirSync(out, { recursive: true });
  const stack = await restartServer(4470);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  const session = new Session({ baseUrl: 'http://127.0.0.1:4470/?a=1' + (c.query ?? ''), observerProfile: c.profile, observerKit: c.kit, wingmanKits: ['scout', 'hauler'], pilots: 3, outDir: out, sound: false, music: false, prefix: '', imageFormat: 'png' });
  const say = (...a) => console.log(name, ...a);
  const report = { name };
  const step = async (label, fn) => { try { const r = await fn(); report[label] = r ?? 'ok'; say(label, JSON.stringify(r ?? 'ok')?.slice(0, 500)); } catch (e) { report[label] = 'ERR ' + e.message; say(label, 'ERR', e.message.slice(0, 400)); } };
  try {
    await session.open();
    const o = session.observer;
    await o.page.addInitScript(watch);
    await o.title();
    await o.selectShip(c.kit);
    const ctx = { session, observer: o, memo: {}, log: say, capture: (n) => session.capture(n), mark: () => undefined };
    await step('hangar', () => actions.hangar(ctx, { slot: c.slot, module: c.module, captures: { swapped: 'h-swapped', reassembled: 'h-done' }, tailMs: 200 }));
    await o.press('#hangar-close');
    await sleep(800);
    const [early, late] = session.wingmen;
    await early.join({}); await early.skipFlyIn(); await early.brake(true);
    const now = () => o.page.evaluate(() => Math.round(performance.now()));
    report.enter = await now();
    await o.join({});
    // straight after Enter: is the hull there from the first frame of flight?
    for (let i = 0; i < 6; i++) { await session.capture(`launch-${i}`); await sleep(250); }
    await o.skipFlyIn().catch((e) => say('flyin', e.message));
    report.flying = await now();
    report.loadout = await o.page.evaluate(() => window.gameController.getCurrPlayer().ship.loadout);
    say('loadout', JSON.stringify(report.loadout));
    await o.brake(true);
    await session.capture('landed');
    // third pilot arrives while the first two sit together
    const joining = late.join({}).then(() => late.skipFlyIn()).then(() => late.brake(true));
    for (let i = 0; i < 8; i++) { await sleep(400); if (i % 3 === 0) await session.capture(`joining-${i}`); }
    await joining;
    await step('crew', () => session.waitForCrew());
    const at = { x: 1800, y: -500 };
    const phone = c.profile === 'phone';
    const away = phone ? { x: at.x, y: at.y - 330 } : { x: at.x + 330, y: at.y };
    const wing = phone ? [{ x: at.x - 110, y: at.y + 130 }, { x: at.x + 110, y: at.y + 150 }] : [{ x: at.x - 60, y: at.y - 190 }, { x: at.x - 60, y: at.y + 190 }];
    const rocks = [{ name: 'cargo', material: 'ice', size: 34, x: at.x - (phone ? 0 : 210), y: at.y + (phone ? 210 : 0), at: { x: at.x - (phone ? 0 : 190), y: at.y + (phone ? 190 : 0) } }, { name: 'wall', material: 'metal', size: 40, health: 100000, at: away }];
    await step('stage', () => session.stage({ observer: at, wingmen: wing, rocks: rocks.map(({ x, y, ...r }) => r), joinProtection: false }, origin).then(() => 'staged'));
    await sleep(1500);
    await session.capture('parked');
    if (c.kit === 'hauler') {
      await step('tow', () => actions.tow(ctx, { rock: 'cargo', dragMs: 3500, captures: { attach: 'tow-attach', drag: [{ atMs: 1200, name: 'tow-a' }, { atMs: 2800, name: 'tow-b' }] } }));
      await o.tool().catch(() => undefined);
      await o.brake(true);
      await step('stage2', () => session.stage({ observer: at, wingmen: wing, rocks: rocks.slice(1).map(({ x, y, ...r }) => r), joinProtection: false }, origin).then(() => 'staged'));
    }
    await step('ram', () => actions.ram(ctx, { rock: 'wall', afterMs: 60, captures: { impact: 'hit', after: 'hit-after' } }));
    session.startWingmen();
    session.setWingmen({ mode: 'follow', fire: true });
    await step('cruise', () => actions.cruise(ctx, { ms: 9000, radius: phone ? 150 : 220, fire: true, captures: [900, 2200, 3500, 4800, 6100, 7400].map((atMs, i) => ({ atMs, name: `turn-${i}` })) }));
    report.gaps = await o.page.evaluate(() => window.__gaps);
    report.backend = await o.page.evaluate(() => ({ gl: !!document.querySelector('canvas'), canvases: [...document.querySelectorAll('canvas')].map((q) => [q.id, q.width, q.height]) }));
    const over = report.gaps.frames.filter((f) => f[0] > report.flying);
    say('frames', report.gaps.count, 'gaps>50 in flight', over.length, 'max', Math.max(0, ...over.map((f) => f[1])));
    for (const b of report.gaps.bakes) say(b.join(' '));
  } catch (e) { report.fatal = e.stack; say('FATAL', e.stack); }
  report.errors = Object.fromEntries([session.observer, ...session.wingmen].map((p) => [p.name, p.errors]));
  say('errors', JSON.stringify(report.errors).slice(0, 1500));
  writeFileSync(`${out}/out.json`, JSON.stringify(report, null, 1));
  session.stopWingmen = true;
  await session.browser.close().catch(() => undefined);
}
process.exit(0);
