// Scratch check of the smash-frames patches. node verify.mjs smash|ring|look --out DIR ...
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { gzipSync } from 'node:zlib';
import { actions } from './actions.mjs';
import { PROFILES } from './browser.mjs';
import { layoutFor, STAGE_ORIGIN, scenarios } from './scenarios.mjs';
import { Session } from './session.mjs';
import { restartServer, startStack, stopStack } from './stack.mjs';
import { exitOnSignals, harnessStateRoot, listArg, log, parseArgs, sleep } from './util.mjs';

/** Hold an idle build's game server still, so only the build being timed uses the machine. */
function hold(build, on) {
  const file = join(harnessStateRoot(), `stack-${PORTS[build]}`, 'stack.json');
  const { pid } = JSON.parse(readFileSync(file, 'utf8')).processes.server;
  process.kill(-pid, on ? 'SIGSTOP' : 'SIGCONT');
}
const PORTS = { plain: 4310, p1: 4320, p12: 4330, all: 4340, p3: 4350 };

/** In the page: frames, long animation frames with the script behind each, and game moments. */
function installWatch() {
  const w = { frames: [], loaf: [], events: [], towing: null, ring: false, region: null, on: true };
  window.__watch = w;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      w.loaf.push({
        start: e.startTime, duration: e.duration, render: e.renderStart, blocking: e.blockingDuration,
        scripts: e.scripts.map((s) => ({
          invoker: s.invoker, type: s.invokerType, start: s.startTime, duration: s.duration,
          fn: s.sourceFunctionName, at: s.sourceCharPosition, url: s.sourceURL.split('/').pop(),
        })),
      });
    }
  }).observe({ type: 'long-animation-frame', buffered: false });
  const mark = (name, extra) => w.events.push({ name, at: performance.now(), ...extra });
  const tick = (now) => {
    if (!w.on) return;
    w.frames.push(now);
    const ship = window.gameController?.getCurrPlayer?.()?.ship;
    if (ship) {
      const tow = ship.harpoonTargetId ?? null;
      if (tow !== w.towing) mark(tow ? 'attach' : 'tow-end');
      w.towing = tow;
      const region = `${Math.round(ship.position.x / 1024)}:${Math.round(ship.position.y / 1024)}`;
      if (region !== w.region) mark('region', { region });
      w.region = region;
    }
    const ring = document.querySelector('.recharge-ring') !== null;
    if (ring !== w.ring) mark(ring ? 'ring-on' : 'ring-off');
    w.ring = ring;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const readWatch = () => {
  const w = window.__watch;
  w.on = false;
  return { frames: w.frames, loaf: w.loaf, events: w.events };
};

async function openScene(name, build, { sceneOf, hideRing = false } = {}) {
  const { serverPort } = await restartServer(PORTS[build]);
  const origin = `http://127.0.0.1:${serverPort}`;
  const [profile, scenarioName] = [name.split('/')[0], name.split('/')[1]];
  const scenario = scenarios[scenarioName];
  await fetch(`${origin}/harness/scene`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worker: false, spiders: false }),
  });
  const baseUrl = `http://127.0.0.1:${PORTS[build]}/`;
  const session = new Session({
    baseUrl, observerUrl: `${baseUrl}?performance=1&renderDpr=2`, observerProfile: profile,
    observerKit: scenario.observerKit, wingmanKits: ['hauler', 'scout'], pilots: scenario.pilots ?? 3,
    outDir: null, headed: true, lightCrew: true,
  });
  await session.open();
  if (hideRing) {
    await session.observer.page.addStyleTag({ content: '.recharge-ring{display:none!important}' });
  }
  await session.joinAll({ startWingmen: false });
  const scene = (sceneOf ?? scenario.stage)(layoutFor(PROFILES[profile], STAGE_ORIGIN));
  const stage = await session.stage(scene, origin);
  return { session, stage, scenario };
}

async function smashTake(what, build) {
  const load = loadavg()[0];
  const { session, stage, scenario } = await openScene(what, build);
  try {
    session.startWingmen();
    const { observer } = session;
    const ctx = { session, observer, stage, memo: {}, log, capture: async () => undefined, mark: () => undefined };
    const notes = [];
    await observer.page.evaluate(installWatch);
    for (const step of scenario.steps) {
      const { reason } = (await actions[step.action](ctx, step)) ?? {};
      if (reason !== undefined) notes.push(`${step.action}: ${reason}`);
    }
    return { load, notes, ...(await observer.page.evaluate(readWatch)) };
  } finally {
    await session.close();
  }
}

function clearShaderCaches() {
  if (process.platform === 'darwin') {
    execSync('d=$(getconf DARWIN_USER_CACHE_DIR); find "$d" -maxdepth 2 -iname "*metal*" -print -exec rm -rf {} + ; find "$d" -maxdepth 1 | head -40', { stdio: 'inherit' });
  }
}

/** One hauler at rest, nothing in reach, throws its tow: the first ring of the visit. */
async function ringTake(variant, trace) {
  const [build, how] = variant.split('+');
  if (how !== 'warm') clearShaderCaches();
  const load = loadavg()[0];
  const { session } = await openScene('desktop/smash', build, {
    sceneOf: (layout) => ({ observer: layout.at(0), rocks: [] }), hideRing: how === 'hidden',
  });
  try {
    const { observer } = session;
    await observer.settle();
    await sleep(3000);
    if (trace) {
      await session.browser.startTracing(observer.page, { categories: ['gpu', 'viz', 'cc', 'toplevel', 'blink', 'skia', 'disabled-by-default-skia', 'disabled-by-default-skia.gpu', 'disabled-by-default-skia.gpu.cache', 'disabled-by-default-skia.shaders', 'disabled-by-default-gpu.service', 'devtools.timeline', 'blink.user_timing'] });
    }
    await observer.page.evaluate(installWatch);
    await sleep(1500);
    await observer.page.evaluate(() => { performance.mark('PRESS-E'); window.__watch.events.push({ name: 'press', at: performance.now() }); });
    await observer.tool();
    await sleep(5000);
    // A second use in the same visit.
    await observer.page.evaluate(() => window.__watch.events.push({ name: 'press2', at: performance.now() }));
    await observer.tool();
    await sleep(3000);
    const result = await observer.page.evaluate(readWatch);
    const traceData = trace ? await session.browser.stopTracing() : null;
    return { load, traceData, ...result };
  } finally {
    await session.close();
  }
}

/** The ring itself in three browsers: the live dock key, frozen at set charges. */
async function look(builds, out) {
  const playwright = createRequire(join(process.cwd(), 'package.json'))('playwright');
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(process.env.RUNNER_TEMP ?? '/tmp', 'look-browsers') };
  execSync('node node_modules/playwright/cli.js install webkit firefox', { stdio: 'inherit', env });
  const notes = [];
  for (const engine of ['chromium', 'webkit', 'firefox']) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = engine === 'chromium' ? process.env.OLD_BROWSERS : env.PLAYWRIGHT_BROWSERS_PATH;
    const code = `
      const { ${engine}: engine } = require('playwright');
      (async () => {
        const browser = await engine.launch({ headless: false });
        for (const [build, port] of ${JSON.stringify(builds.map((b) => [b, PORTS[b]]))}) {
          const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
          await page.goto('http://127.0.0.1:' + port + '/');
          await page.locator('#start-game:not([disabled])').waitFor({ timeout: 90000 });
          await page.locator('#playerNameInput').fill('Look' + build);
          await page.locator('#ship-hauler').click();
          await page.locator('#start-game').click();
          await page.waitForFunction(() => window.gameController?.getIsGameRunning?.() && document.querySelector('#touch-ability')?.offsetWidth > 0, null, { timeout: 60000 });
          await page.waitForTimeout(6000);
          await page.keyboard.down('KeyS');
          await page.waitForTimeout(1500);
          await page.keyboard.press('KeyE');
          await page.locator('.recharge-ring').waitFor({ state: 'attached', timeout: 15000 });
          await page.waitForTimeout(150);
          const box = await page.locator('#touch-ability').boundingBox();
          await page.screenshot({ path: '${out}/${engine}-' + build + '-live.png', clip: { x: box.x - 20, y: box.y - 20, width: box.width + 40, height: box.height + 40 } });
          const info = await page.evaluate(() => {
            const ring = document.querySelector('.recharge-ring');
            const copy = document.querySelector('#touch-controls').cloneNode(true);
            copy.id = 'copy'; copy.style.zIndex = 99999; copy.style.position = 'fixed'; copy.style.background = '#0b1020';
            document.body.append(copy);
            const r = ring.getBoundingClientRect(); const b = ring.parentElement.getBoundingClientRect();
            return { ring: [r.x - b.x, r.y - b.y, r.width, r.height], button: [b.width, b.height], animations: document.querySelector('#copy .recharge-ring').getAnimations().length, dash: getComputedStyle(document.querySelector('#copy .recharged') ?? ring).strokeDasharray };
          });
          console.log(JSON.stringify({ engine: '${engine}', build, version: browser.version(), ...info }));
          for (const e of [0, 0.02, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 0.98, 1]) {
            await page.evaluate((v) => document.querySelector('#copy .touch-ability').style.setProperty('--action-energy', v), e);
            await page.waitForTimeout(300);
            const at = await page.locator('#copy .touch-ability').boundingBox();
            await page.screenshot({ path: '${out}/${engine}-' + build + '-' + e + '.png', clip: { x: at.x - 8, y: at.y - 8, width: at.width + 16, height: at.height + 16 } });
          }
          await page.close();
        }
        await browser.close();
      })().catch((error) => { console.error(error); process.exit(1); });`;
    writeFileSync('look-one.cjs', code);
    try {
      const said = execSync('node look-one.cjs', { encoding: 'utf8', timeout: 240_000, env: { ...process.env } });
      log(said);
      notes.push(said);
    } catch (error) {
      log(`look ${engine} FAILED: ${error.message} ${error.stdout} ${error.stderr}`);
      notes.push(`${engine} FAILED ${error.message}`);
    }
  }
  writeFileSync(join(out, 'look.txt'), notes.join('\n'));
}

function quick(take) {
  const gaps = take.frames.slice(1).map((t, i) => [t - take.frames[i], take.frames[i]]);
  const fps = ((take.frames.length - 1) * 1000) / (take.frames.at(-1) - take.frames[0]);
  const events = take.events.map((e) => `${e.name}@${Math.round(e.at - take.frames[0])}`).join(' ');
  return `${fps.toFixed(1)} fps; over 25 ms: ${gaps.filter(([g]) => g > 25).map(([g, t]) => `${Math.round(g)}@${Math.round(t - take.frames[0])}`).join(' ')}; ${events}`;
}

const [mode, ...rest] = process.argv.slice(2);
const options = parseArgs(rest);
exitOnSignals();
const out = resolve(options.out);
mkdirSync(out, { recursive: true });
const variants = listArg(options.variants, ['plain', 'all']);
const builds = [...new Set(variants.map((v) => v.split('+')[0]))];
const all = [];
let failed = 0;
try {
  for (const build of builds) {
    await startStack({ checkout: resolve(`../b-${build}`), 'client-port': PORTS[build] });
  }
  if (mode === 'look') {
    process.env.OLD_BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH ?? '';
    await look(builds, out);
  } else {
    for (const build of builds) hold(build, true);
    for (let i = 0; i < 40 && loadavg()[0] > 3; i++) await sleep(10_000);
    log(`load ${loadavg()[0]}`);
    try { log(execSync('ps -Aceo pcpu,comm -r | head -8', { encoding: 'utf8' })); } catch {}
    for (let n = mode === 'smash' ? 0 : 1; n <= Number(options.takes ?? 3); n++) {
      const order = variants.map((_, i) => variants[(i + n) % variants.length]);
      for (const variant of n % 2 ? order : order.toReversed()) {
        try {
          hold(variant.split('+')[0], false);
          const take = mode === 'smash' ? await smashTake(options.scene ?? 'desktop/smash-crew', variant) : await ringTake(variant, false);
          all.push({ variant, n, ...take });
          log(`${mode} ${variant} take ${n} load ${take.load.toFixed(1)} ${(take.notes ?? []).join('|')}: ${quick(take)}`);
        } catch (error) {
          failed++;
          log(`${mode} ${variant} take ${n} FAILED ${error.stack}`);
          all.push({ variant, n, error: String(error.stack) });
        }
        hold(variant.split('+')[0], true);
      }
      writeFileSync(join(out, `${mode}.json`), JSON.stringify({ cores: cpus().length, cpu: cpus()[0].model, all }));
    }
    if (mode === 'ring') {
      for (const build of builds) hold(build, false);
      for (const variant of variants.filter((v) => !v.includes('warm'))) {
        try {
          const { traceData, ...take } = await ringTake(variant, true);
          log(`traced ${variant}: ${quick(take)}`);
          writeFileSync(join(out, `trace-${variant}.json.gz`), gzipSync(traceData));
          writeFileSync(join(out, `trace-${variant}-watch.json`), JSON.stringify(take));
        } catch (error) {
          failed++;
          log(`traced ${variant} FAILED ${error.stack}`);
        }
      }
    }
  }
} finally {
  for (const build of builds) {
    try { hold(build, false); } catch {}
    await stopStack(PORTS[build]);
  }
}
process.exitCode = failed ? 1 : 0;
