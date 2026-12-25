// node title3.mjs --new DIR --old DIR --out DIR --takes N : how long a title takes to answer a press, alone and beside two crew titles
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import process from 'node:process';
import { launchBrowser, PROFILES, installEventLog, WATCHED_EVENTS } from './browser.mjs';
import { Pilot } from './pilot.mjs';
import { restartServer, startStack, stopStack } from './stack.mjs';
import { ensureDir, log, parseArgs, requireCheckout, sleep } from './util.mjs';
const args = parseArgs(process.argv.slice(2));
const PORTS = { old: 4310, new: 4320 };
const out = ensureDir(args.out);
function watch() {
  const f = []; const l = []; window.__ab = { f, l };
  const tick = (now) => { f.push(Math.round(now * 10) / 10); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((list) => { for (const e of list.getEntries()) l.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] });
}
function coldShaders() {
  if (process.platform !== 'darwin' || !homedir().startsWith('/Users/runner')) return;
  const cache = execFileSync('getconf', ['DARWIN_USER_CACHE_DIR']).toString().trim();
  execFileSync('find', [cache, '-maxdepth', '4', '-name', 'com.apple.metal*', '-prune', '-exec', 'rm', '-rf', '{}', '+']);
}
async function take(build, profile, crew, number) {
  coldShaders(); await restartServer(PORTS[build]);
  const base = `http://127.0.0.1:${PORTS[build]}/`;
  const { browser } = await launchBrowser({ headed: true });
  const make = (p, name, url) => new Pilot({ browser, profile: PROFILES[p], name, kit: 'scout', baseUrl: url, log });
  const observer = make(profile, 'Vega', `${base}?renderDpr=${profile === 'phone' ? 2 : 1}`);
  const mates = crew ? [make('wingman', 'Orion', base), make('wingman', 'Lyra', base)] : [];
  await observer.open(); await observer.context.addInitScript(watch);
  await Promise.all(mates.map((m) => m.open()));
  const start = Date.now(); const row = { build, profile, crew, number, failure: null };
  const crewTitles = Promise.allSettled(mates.map((m) => m.title()));
  try {
    await observer.title(); row.enabled = Date.now() - start;
    observer.page.setDefaultTimeout(120_000);
    await observer.selectShip('hauler'); row.pressed = Date.now() - start;
    await observer.page.waitForFunction(() => document.querySelector('#ship-hauler')?.getAttribute('aria-checked') === 'true'); row.answered = Date.now() - start;
    if (!crew) { await sleep(500); await observer.page.screenshot({ path: `${out}/${profile}-${build}-${number}.jpg`, type: 'jpeg', quality: 60, timeout: 60_000 }); }
    await sleep(6000);
  } catch (e) { row.failure = String(e.message).slice(0, 200); }
  await crewTitles;
  Object.assign(row, await observer.page.evaluate(() => window.__ab).catch(() => ({ f: [], l: [] })), { errors: observer.errors });
  await browser.close();
  const gaps = row.f.map((t, i) => t - (row.f[i - 1] ?? 0)).sort((a, b) => b - a);
  log(`TITLE ${profile} ${crew ? 'crew' : 'solo'} ${build} ${number} enabled ${row.enabled} pressed ${row.pressed} answered ${row.answered} gaps ${gaps.slice(0, 5).map(Math.round).join(' ')} long ${row.l.reduce((s, [, d]) => s + d, 0)} ${row.failure ?? ''}`);
  return row;
}
const takes = [];
for (const b of ['old', 'new']) await startStack({ checkout: requireCheckout(args[b]), 'client-port': PORTS[b] });
try {
  for (let n = 0; n < Number(args.takes ?? 5); n++) for (const crew of [false, true]) for (const profile of ['desktop', 'phone']) for (const build of n % 2 ? ['new', 'old'] : ['old', 'new']) {
    try { takes.push(await take(build, profile, crew, n)); } catch (e) { log('TAKE BROKE', build, profile, e.stack); }
    writeFileSync(`${out}/title.json`, JSON.stringify(takes));
  }
} finally { for (const p of Object.values(PORTS)) await stopStack(p).catch((e) => log(e.message)); }
