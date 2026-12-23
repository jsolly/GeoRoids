import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { actions } from './actions.mjs';
import { launchBrowser } from './browser.mjs';
import { timeFrames } from './perf.mjs';
import { Session } from './session.mjs';
import { restartServer, startStack, stopStack } from './stack.mjs';
import { ensureDir, log, sleep } from './util.mjs';
const out = ensureDir('diag');
const secs = (t) => t.split(':').reduce((a, b) => a * 60 + Number(b), 0);
function cpu() {
  const r = spawnSync('ps', ['-Axo', 'pid=,time=,command='], { encoding: 'utf8', maxBuffer: 1e8 });
  return new Map(r.stdout.split('\n').filter(Boolean).map((l) => { const m = l.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/); return [m[1], { t: secs(m[2]), c: m[3] }]; }));
}
const nameOf = (c) => { const type = c.match(/--type=(\S+)/)?.[1]; const sub = c.match(/--utility-sub-type=(\S+)/)?.[1]; if (type) return type + (sub ? ' ' + sub : ''); return c.split(' --')[0].split('/').at(-1).slice(0, 60); };
function shares(a, b, s) {
  const o = [];
  for (const [pid, { t, c }] of b) { const d = t - (a.get(pid)?.t ?? 0); if (d / s > 0.02) o.push([nameOf(c) + ' ' + pid, +(d / s).toFixed(2)]); }
  return o.sort((x, y) => y[1] - x[1]);
}
const cap30 = () => { const raf = window.requestAnimationFrame.bind(window); let n = 0; window.requestAnimationFrame = (cb) => raf(function f(t) { if (++n % 2) raf(f); else cb(t); }); };
const VARIANTS = {
  crew3: { pilots: 3 },
  solo: { pilots: 1 },
  crew2: { pilots: 2 },
  noHud: { pilots: 3, css: '#app *:not(canvas), body > *:not(:has(canvas)):not(canvas) {backdrop-filter:none!important;animation:none!important;transition:none!important;box-shadow:none!important}' },
  crew30: { pilots: 3, init: cap30 },
  headlessCrew: { pilots: 3, separate: true },
};
await startStack({ checkout: process.cwd(), 'client-port': 4310 });
const results = [];
for (const round of [0, 1, 2]) for (const [name, v] of Object.entries(VARIANTS)) {
  if (round === 0 && name !== 'crew3') continue;
  await restartServer(4310);
  const baseUrl = 'http://127.0.0.1:4310/';
  const session = new Session({ baseUrl, observerUrl: baseUrl + '?performance=1&renderDpr=2', observerProfile: 'desktop', observerKit: 'scout', pilots: v.pilots, outDir: null, music: true, headed: true, undrawnCrew: true });
  if (v.separate) {
    // Give the crew a headless browser: swap it in after construction of pilots.
    const { browser } = await launchBrowser({ headed: false });
    session.crewBrowser = browser;
  }
  const row = { name, round };
  try {
    session.hook = async () => {
      for (const w of session.wingmen) { if (v.init) await w.context.addInitScript(v.init); }
    };
    await session.open();
    await session.joinAll();
    if (v.css) for (const w of session.wingmen) await w.page.addStyleTag({ content: v.css });
    session.setWingmen({ mode: 'follow', fire: true });
    const ctx = { session, observer: session.observer, memo: {}, log, capture: async () => undefined, mark: () => undefined };
    let busy = true;
    const driver = (async () => { while (busy) await actions.cruise(ctx, { ms: 4000, radius: 240, fire: true }).catch(() => undefined); })();
    await sleep(6000);
    const stop = await timeFrames(session.observer);
    const stops = await Promise.all(session.wingmen.map((w) => timeFrames(w)));
    const a = cpu(); const t0 = Date.now();
    await sleep(15000);
    const b = cpu(); const s = (Date.now() - t0) / 1000;
    row.sum = await stop(); row.crewFps = (await Promise.all(stops.map((f) => f()))).map((x) => [x.fps, x.pageWorkMs]);
    row.shares = shares(a, b, s); row.total = +row.shares.reduce((x, y) => x + y[1], 0).toFixed(2); row.load = loadavg()[0];
    busy = false; await driver;
  } catch (e) { row.error = e.stack; }
  await session.close(); await session.crewBrowser?.close();
  results.push(row);
  log(`${name} ${round}: ${row.error ?? `fps ${row.sum.fps} p50 ${row.sum.frameMs.p50} p95 ${row.sum.frameMs.p95} long ${row.sum.longTasks.totalMs} work ${row.sum.pageWorkMs} crew ${JSON.stringify(row.crewFps)} total ${row.total} load ${row.load.toFixed(0)} ${row.shares.slice(0, 12).map((x) => x.join('=')).join(' ')}`}`);
  writeFileSync(join(out, 'diag.json'), JSON.stringify(results, null, 1));
}
await stopStack(4310);
