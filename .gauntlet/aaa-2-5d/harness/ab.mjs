// node ab.mjs --new DIR --old DIR --out DIR --takes N : two builds played turn about by one pilot with a crewmate, from page load to hangar
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import process from 'node:process';
import { actions } from './actions.mjs';
import { installEventLog, launchBrowser, PROFILES, runEveryNthFrame, skipDrawing, WATCHED_EVENTS } from './browser.mjs';
import { Pilot } from './pilot.mjs';
import { layoutFor, STAGE_ORIGIN, scenarios } from './scenarios.mjs';
import { Session } from './session.mjs';
import { restartServer, startStack, stopStack } from './stack.mjs';
import { ensureDir, log, parseArgs, requireCheckout, sleep } from './util.mjs';
const args = parseArgs(process.argv.slice(2));
const PORTS = { old: 4310, new: 4320 };
const out = ensureDir(args.out);
function watch() {
  const f = []; const l = []; window.__ab = { f, l, usable: null, joined: null };
  const tick = (now) => { f.push(now); if (window.__ab.usable === null) { const b = document.querySelector('#start-game'); if (b && !b.disabled) window.__ab.usable = now; } requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((list) => { for (const e of list.getEntries()) l.push([e.startTime, e.duration]); }).observe({ entryTypes: ['longtask'] });
}
async function open(pilot, scripts) {
  pilot.context = await pilot.browser.newContext({ ...pilot.profile.context, colorScheme: 'dark', reducedMotion: 'no-preference' });
  for (const [fn, arg] of scripts) await pilot.context.addInitScript(fn, arg);
  pilot.page = await pilot.context.newPage();
  pilot.page.on('pageerror', (e) => pilot.errors.push(`pageerror: ${e.message}`));
  pilot.page.on('console', (m) => { if (m.type() === 'error') pilot.errors.push(m.text().slice(0, 300)); });
  if (pilot.touch) pilot.cdp = await pilot.context.newCDPSession(pilot.page);
}
function coldShaders() {
  if (process.platform !== 'darwin' || !homedir().startsWith('/Users/runner')) return;
  const cache = execFileSync('getconf', ['DARWIN_USER_CACHE_DIR']).toString().trim();
  execFileSync('find', [cache, '-maxdepth', '4', '-name', 'com.apple.metal*', '-prune', '-exec', 'rm', '-rf', '{}', '+']);
}
async function take(build, profile, number) {
  coldShaders();
  const { serverPort } = await restartServer(PORTS[build]);
  const origin = `http://127.0.0.1:${serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const base = `http://127.0.0.1:${PORTS[build]}/`;
  const url = `${base}?performance=1&renderDpr=${profile === 'phone' ? 2 : 1}`;
  const { browser } = await launchBrowser({ headed: true, args: ['--window-position=0,0'] });
  const { browser: aside } = await launchBrowser({ headed: true, args: ['--window-position=1500,700', '--window-size=300,300'] });
  const observer = new Pilot({ browser, profile: PROFILES[profile], name: 'Vega', kit: 'scout', baseUrl: url, log });
  const mate = new Pilot({ browser: aside, profile: PROFILES.wingman, name: 'Orion', kit: 'hauler', baseUrl: base, log });
  const session = new Session({ baseUrl: base, observerProfile: profile, observerKit: 'scout', pilots: 2, outDir: null, headed: true });
  Object.assign(session, { browser, observer, wingmen: [mate] });
  const phases = [];
  const phase = async (name) => { phases.push([name, await observer.page.evaluate(() => performance.now())]); };
  const ctx = { session, observer, memo: {}, log, capture: async () => undefined, mark: () => undefined };
  const step = async (name, a) => { const r = await actions[name](ctx, a); if (r?.reason) { log(`  ${name}: ${r.reason}`); misses.push(`${name}: ${r.reason}`); } };
  const misses = []; let failure = null;
  const layout = layoutFor(PROFILES[profile], STAGE_ORIGIN);
  const stage = async (scene) => { await phase('staging'); ctx.stage = await session.stage(scene, origin); await sleep(800); };
  try {
    await open(observer, [[installEventLog, WATCHED_EVENTS], [watch]]);
    await observer.title(); await sleep(5000);
    await phase('mate-joins');
    await open(mate, [[skipDrawing], [runEveryNthFrame, 3]]);
    await mate.title(); await mate.join({ sound: false, music: false }); await mate.skipFlyIn(); await mate.brake(true);
    await phase('title-idle'); await sleep(3000);
    await phase('launch'); await observer.join({ sound: true, music: true }); await observer.waitForArrival(30_000);
    await phase('first-flight'); await step('cruise', { ms: 10_000, radius: 320, fire: true });
    await stage({ ...scenarios['mine-damage'].stage(layout), wingmen: [layout.at(0, 170)], rocks: scenarios['mine-damage'].stage(layout).rocks.filter((r) => r.name === 'ore').concat([{ name: 'gem', material: 'crystal', size: 30, spin: 0.004, at: layout.at(150, -170) }]) });
    await phase('mining'); await step('mine', { rock: 'ore', shotIntervalMs: 420 }); await sleep(800); await step('mine', { rock: 'gem' }); await sleep(800);
    const ride = scenarios['contour-lock'].stage(layout);
    await stage({ ...ride, wingmen: ride.wingmen.slice(0, 1) });
    await phase('ride'); await step('contourRide', { toward: { dx: 4000, dy: 600 }, approachMs: 2000, rideMs: 3000, flyOn: true });
    const town = scenarios['hangar-play'].stage(layout);
    await stage({ ...town, wingmen: town.wingmen.slice(0, 1) });
    await phase('town'); await step('cruise', { ms: 6000, radius: 420, center: 'town' });
    await observer.releaseAll?.(); await observer.brake(true); await sleep(500);
    for (const n of [1, 2]) { await phase(`hangar-open-${n}`); await observer.page.keyboard.press('KeyH'); await sleep(5000); await phase(`hangar-close-${n}`); await observer.page.keyboard.press('KeyH'); await sleep(1500); }
    await phase('end');
  } catch (error) { failure = String(error.message).slice(0, 400); await phase('end').catch(() => 0); }
  const got = await observer.page.evaluate(() => window.__ab).catch(() => ({ f: [], l: [] }));
  await browser.close(); await aside.close();
  const row = { build, profile, number, phases, usable: got.usable, frames: got.f.map((x) => Math.round(x * 10) / 10), long: got.l.map((p) => p.map(Math.round)), errors: observer.errors, mateErrors: mate.errors, misses, failure };
  const from = phases.find(([n]) => n === 'launch')?.[1] ?? Infinity;
  const gaps = row.frames.slice(1).map((t, i) => [t, t - row.frames[i]]).filter(([t]) => t > from).map(([, d]) => d).sort((a, b) => b - a);
  log(`TAKE ${profile} ${build} ${number} usable ${Math.round(row.usable)} worst ${gaps.slice(0, 6).map(Math.round).join(' ')} long ${row.long.filter(([t]) => t > from).reduce((s, [, d]) => s + d, 0)} ${failure ?? ''} errors ${row.errors.length} ${misses.join('; ')}`);
  return row;
}
const takes = [];
await startStack({ checkout: requireCheckout(args.old), 'client-port': PORTS.old }); await startStack({ checkout: requireCheckout(args.new), 'client-port': PORTS.new });
try {
  const { browser } = await launchBrowser({ headed: true }); const p = await browser.newPage();
  log('renderer', await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); })); await browser.close();
  for (let n = 0; n < Number(args.takes ?? 6); n++) for (const profile of (args.profiles ?? 'desktop,phone').split(',')) for (const build of n % 2 ? ['new', 'old'] : ['old', 'new']) {
    try { takes.push(await take(build, profile, n)); } catch (e) { log('TAKE BROKE', build, profile, e.stack); }
    writeFileSync(`${out}/ab.json`, JSON.stringify(takes));
  }
} finally { await stopStack(PORTS.old).catch((e) => log(e.message)); await stopStack(PORTS.new).catch((e) => log(e.message)); }
