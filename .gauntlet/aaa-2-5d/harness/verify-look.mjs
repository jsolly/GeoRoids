// The recharge ring: its picture in each browser, and a second visit with the same browser profile.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { startStack, stopStack, restartServer } from './stack.mjs';
import { exitOnSignals, log } from './util.mjs';
const PORTS = { plain: 4310, p3: 4350 };
const out = resolve('times');
mkdirSync(out, { recursive: true });
exitOnSignals();
const playwright = createRequire(join(process.cwd(), 'package.json'))('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
async function join_(page, build) {
  await page.goto(`http://127.0.0.1:${PORTS[build]}/`);
  await page.locator('#start-game:not([disabled])').waitFor({ timeout: 90000 });
  await page.locator('#playerNameInput').fill(`Look${build}`, { force: true });
  await page.locator('#ship-hauler').click({ force: true });
  await page.locator('#start-game').click({ force: true });
  await page.waitForFunction(() => window.gameController?.getIsGameRunning?.() && document.querySelector('#touch-ability')?.offsetWidth > 0, null, { timeout: 90000 });
  await sleep(7000);
  await page.keyboard.down('KeyS');
  await sleep(2000);
}
async function look(engine) {
  const browser = await playwright[engine].launch({ headless: false });
  for (const build of Object.keys(PORTS)) {
    await restartServer(PORTS[build]);
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
    await join_(page, build);
    await page.evaluate(() => {
      window.__copied = false;
      const poll = setInterval(() => {
        const ring = document.querySelector('#touch-controls .recharge-ring');
        if (!ring) return;
        clearInterval(poll);
        const copy = document.querySelector('#touch-controls').cloneNode(true);
        copy.id = 'copy';
        copy.style.cssText = 'z-index:99999;position:fixed;inset:0;background:#0b1020';
        document.body.append(copy);
        window.__copied = true;
      }, 5);
    });
    for (let i = 0; i < 4 && !(await page.evaluate(() => window.__copied)); i++) { await page.keyboard.press('KeyE'); await sleep(4000); }
    const info = await page.evaluate(() => {
      const ring = document.querySelector('#copy .recharge-ring').getBoundingClientRect();
      const b = document.querySelector('#copy .touch-ability').getBoundingClientRect();
      return { ring: [ring.x - b.x, ring.y - b.y, ring.width, ring.height], button: [b.width, b.height] };
    });
    results.push({ engine, version: browser.version(), build, ...info });
    log(JSON.stringify(results.at(-1)));
    for (const [tool, name] of [['tow', null], ['long', 'MINERAL SCANNER XL'] ]) {
      if (name) await page.evaluate((text) => { document.querySelector('#copy .touch-ability .tool-name').textContent = text; }, name);
      for (const e of name ? [0.02, 0.5] : [0, 0.02, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 0.98, 1]) {
        await page.evaluate((v) => document.querySelector('#copy .touch-ability').style.setProperty('--action-energy', v), e);
        await sleep(250);
        const at = await page.locator('#copy .touch-ability').boundingBox();
        await page.screenshot({ path: join(out, `${engine}-${build}-${tool}-${e}.png`), clip: { x: at.x - 8, y: at.y - 8, width: at.width + 16, height: at.height + 16 } });
      }
    }
    await page.context().close();
  }
  await browser.close();
}
async function visit(dir, build, label) {
  await restartServer(PORTS[build]);
  const context = await playwright.chromium.launchPersistentContext(dir, { headless: false, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = context.pages()[0] ?? (await context.newPage());
  await join_(page, build);
  await page.evaluate(() => {
    const w = (window.__w = { frames: [], ring: null, on: true });
    const tick = (now) => { if (!w.on) return; w.frames.push(now); if (w.ring === null && document.querySelector('.recharge-ring')) w.ring = performance.now(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await sleep(1500);
  await page.keyboard.press('KeyE');
  await sleep(4000);
  const w = await page.evaluate(() => { window.__w.on = false; return window.__w; });
  const gaps = w.frames.slice(1).map((t, i) => [Math.round(t - w.frames[i]), Math.round(w.frames[i] - (w.ring ?? 0))]).filter(([g]) => g > 25);
  const near = gaps.filter(([g, at]) => at + g > -50 && at < 600).map(([g]) => g);
  results.push({ label, build, ring: w.ring !== null, near, gaps });
  log(`${label} ${build} ring ${w.ring !== null} frames over 25 ms within 0.6 s of the ring: ${near.join(' ') || 'none'} (all ${JSON.stringify(gaps)})`);
  await context.close();
}
try {
  for (const build of Object.keys(PORTS)) await startStack({ checkout: resolve(`../b-${build}`), 'client-port': PORTS[build] });
  for (let i = 0; i < 4; i++) {
    execSync('d=$(getconf DARWIN_USER_CACHE_DIR); find "$d" -maxdepth 2 -iname "*metal*" -exec rm -rf {} + 2>/dev/null || true');
    const dir = mkdtempSync(join(tmpdir(), 'profile-'));
    for (const n of [1, 2, 3]) { try { await visit(dir, 'plain', `profile ${i} visit ${n}`); } catch (error) { log(`visit FAILED ${error.message}`); } }
  }
  const old = process.env.PLAYWRIGHT_BROWSERS_PATH;
  await look('chromium').catch((e) => log(`chromium FAILED ${e.stack}`));
  execSync('node node_modules/playwright/cli.js install firefox', { stdio: 'inherit' });
  await look('firefox').catch((e) => log(`firefox FAILED ${e.stack}`));
} finally {
  writeFileSync(join(out, 'look.json'), JSON.stringify(results, null, 1));
  for (const build of Object.keys(PORTS)) await stopStack(PORTS[build]);
}
