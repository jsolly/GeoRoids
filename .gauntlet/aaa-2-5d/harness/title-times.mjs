// Times the title of several builds on one machine: when a letter lands in the name field, how long
// the page's thread is held, when the first stage picture and both ship cards are up.
//   node title-times.mjs --builds old=DIR,new=DIR --out DIR [--takes 5] [--profiles desktop,phone]
//     [--loads idle,busy] [--headed 1] [--cpu 1]
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { launchBrowser, PROFILES } from './browser.mjs';
import { startStack, stopStack } from './stack.mjs';
import { ensureDir, exitOnSignals, listArg, log, parseArgs, sleep } from './util.mjs';

const options = parseArgs(process.argv.slice(2));
const out = ensureDir(resolve(options.out));
const builds = listArg(options.builds, []).map((word, i) => {
  const [name, dir] = word.split('=');
  return { name, dir: resolve(dir), port: 4310 + i * 10 };
});
const takes = Number(options.takes ?? 5);
const profiles = listArg(options.profiles, ['desktop', 'phone']);
const loads = listArg(options.loads, ['idle', 'busy']);
const headed = options.headed !== '0';
const query = options.query ?? '';

function watch() {
  const seen = { tasks: [], letters: [], cards: [], stage: null, still: null, menu: null, ready: null };
  window.__title = seen;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) seen.tasks.push([Math.round(e.startTime), Math.round(e.duration)]);
  }).observe({ type: 'longtask', buffered: true });
  document.addEventListener('input', (e) => {
    if (e.target?.id === 'playerNameInput') seen.letters.push([Math.round(e.timeStamp), Math.round(performance.now())]);
  }, true);
  const look = () => {
    const now = Math.round(performance.now());
    const field = document.querySelector('#playerNameInput');
    if (field && seen.menu === null) seen.menu = now;
    const key = document.querySelector('#start-game');
    if (key && !key.disabled && seen.ready === null) seen.ready = now;
    const canvas = document.querySelector('canvas[data-painted]');
    if (canvas && seen.stage === null) seen.stage = now;
    const n = document.querySelectorAll('.ship-card img.render').length;
    while (seen.cards.length < n) seen.cards.push(now);
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true });
}

async function crew(browser, port) {
  const pages = [];
  for (const name of ['Orion', 'Lyra']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/${query}`);
    await page.locator('#playerNameInput').fill(name, { timeout: 120_000 });
    await page.locator('#start-game:not([disabled])').waitFor({ timeout: 120_000 });
    await page.locator('#start-game').click();
    await page.locator('#gameCanvas').waitFor({ state: 'visible', timeout: 120_000 });
    await page.keyboard.press('KeyS');
    pages.push(context);
  }
  await sleep(8000);
  return pages;
}

async function take(browser, build, profile, { cpu } = {}) {
  const context = await browser.newContext({ ...PROFILES[profile].context, reducedMotion: 'no-preference' });
  await context.addInitScript(watch);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const cdp = await context.newCDPSession(page);
  let profiler = null;
  if (cpu) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
    profiler = cdp;
  }
  try {
    await page.goto(`http://127.0.0.1:${build.port}/${query}`, { waitUntil: 'commit' });
    await page.waitForSelector('#playerNameInput', { timeout: 120_000 });
    // Focus as a tap would, then a letter every 120 ms whatever the page is doing.
    await page.evaluate(() => document.querySelector('#playerNameInput').focus());
    const start = Date.now();
    let sent = 0;
    const pending = [];
    const limit = Number(options.limit ?? 75) * 1000;
    let state = null;
    let reading = null;
    let doneAt = null;
    while (Date.now() - start < limit) {
      sent++;
      pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'char', text: 'a' }).catch(() => undefined));
      if (sent % 14 === 0) for (let i = 0; i < 14; i++) pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }).then(() => cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })).catch(() => undefined));
      reading ??= page.evaluate(() => structuredClone(window.__title)).then((s) => { state = s; reading = null; });
      if (state?.stage !== null && state?.cards?.length === 2) {
        doneAt ??= Date.now();
        if (Date.now() - doneAt > 4000) break;
      }
      await sleep(120);
    }
    await Promise.race([Promise.all(pending), sleep(30_000)]);
    state = await page.evaluate(() => structuredClone(window.__title));
    if (profiler) {
      const { profile: data } = await profiler.send('Profiler.stop');
      writeFileSync(join(out, `${build.name}-${profile}.cpuprofile`), JSON.stringify(data));
    }
    if (options.shots) await page.screenshot({ path: join(out, `${build.name}-${profile}.png`), timeout: 20_000 }).catch((e) => log(`no picture: ${String(e).split('\n')[0]}`));
    const waits = state.letters.map(([sentAt, at]) => at - sentAt);
    return {
      menu: state.menu, ready: state.ready,
      firstLetter: state.letters[0]?.[1] ?? null,
      longestWait: Math.max(0, ...waits),
      longestTask: Math.max(0, ...state.tasks.map(([, d]) => d)),
      held: state.tasks.reduce((sum, [, d]) => sum + d, 0),
      stage: state.stage, cards: state.cards, tasks: state.tasks, errors,
    };
  } finally {
    await context.close();
  }
}

exitOnSignals();
const results = [];
try {
  for (const build of builds) await startStack({ checkout: build.dir, 'client-port': build.port });
  for (const load of loads) {
    const { browser } = await launchBrowser({ headed });
    if (load === 'busy') await crew(browser, builds.at(-1).port);
    for (const profile of profiles) {
      for (let n = 0; n <= takes; n++) {
        for (const build of n % 2 ? builds : builds.toReversed()) {
          const result = await take(browser, build, profile).catch((e) => ({ failed: String(e) }));
          const { tasks, ...shown } = result;
          log(`${load} ${profile} ${build.name} ${n}: ${JSON.stringify(shown)} over50=${JSON.stringify(tasks?.filter(([, d]) => d > 60))}`);
          if (n > 0) results.push({ load, profile, build: build.name, n, ...result });
        }
      }
      if (options.cpu && load === 'idle') for (const build of builds) await take(browser, build, profile, { cpu: true });
    }
    await browser.close();
  }
} finally {
  writeFileSync(join(out, 'takes.json'), JSON.stringify(results));
  const mid = (list) => { const s = list.filter((v) => v !== null && v !== undefined).toSorted((a, b) => a - b); return s.length ? `${s[s.length >> 1]} (${s[0]}-${s.at(-1)})` : 'none'; };
  const lines = ['| case | build | menu | first letter | longest key wait | longest task | held | stage | both cards |', '|---|---|---|---|---|---|---|---|---|'];
  for (const load of loads) for (const profile of profiles) for (const { name } of builds) {
    const rows = results.filter((r) => r.load === load && r.profile === profile && r.build === name);
    const col = (read) => mid(rows.filter((r) => !r.failed).map(read));
    lines.push(`| ${load} ${profile} | ${name} | ${col((r) => r.menu)} | ${col((r) => r.firstLetter)} | ${col((r) => r.longestWait)} | ${col((r) => r.longestTask)} | ${col((r) => r.held)} | ${col((r) => r.stage)} | ${col((r) => r.cards[1])} |`);
  }
  writeFileSync(join(out, 'times.md'), lines.join('\n'));
  log(`\n${lines.join('\n')}`);
  for (const build of builds) await stopStack(build.port).catch(() => undefined);
}
