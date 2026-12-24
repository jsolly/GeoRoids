// Two builds on one Mac, takes turn about: the title, the hangar, the launch and first flight (one
// pilot, plain page), then flight with the graphics card waited for after every frame.
//   node speed.mjs OUT NEWDIR OLDDIR TAKES CASE...   CASE = launch-desktop | gpu-phone | ...
import { mkdirSync, writeFileSync } from 'node:fs';
const H = process.env.HARNESS_DIR;
const { launchBrowser, PROFILES } = await import(`${H}/browser.mjs`);
const { Pilot } = await import(`${H}/pilot.mjs`);
const { measureCase } = await import(`${H}/perf.mjs`);
const { Session } = await import(`${H}/session.mjs`);
const { restartServer, startStack, stopStack } = await import(`${H}/stack.mjs`);
const [out, NEW, OLD, count, ...cases] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const PORT = { old: 4310, new: 4320 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const OPTS = '?performance=1&renderDpr=2';

let probing = false;
let cdp = null; let prof = null;
const sampler = Pilot.prototype.installShipSampler;
Pilot.prototype.installShipSampler = async function (...a) {
  const r = await sampler.apply(this, a);
  if (probing) {
    const c = await this.context.newCDPSession(this.page);
    await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 250 });
    await this.page.evaluate(() => { const n = { on: true, count: 0 }; window.__n = n; const t = () => { if (n.on) { n.count++; requestAnimationFrame(t); } }; requestAnimationFrame(t); });
    await c.send('Profiler.start'); cdp = c;
  }
  return r;
};
const open = Pilot.prototype.open;
Pilot.prototype.open = async function () {
  const self = await open.call(this);
  
  return self;
};
const close = Session.prototype.close;
Session.prototype.close = async function () {
  if (cdp) { const { profile } = await cdp.send('Profiler.stop'); const n = await this.observer.page.evaluate(() => { window.__n.on = false; return window.__n.count; }); prof = { profile, n }; cdp = null; }
  return close.call(this);
};

const frames = async (page, ms, act) => {
  await page.evaluate(() => window.__harnessPerf.start());
  if (act) await act();
  await wait(ms);
  const raw = await page.evaluate(() => window.__harnessPerf.stop());
  const gaps = raw.frames.slice(1).map((t, i) => Math.round((t - raw.frames[i]) * 10) / 10);
  return { gaps, long: raw.longTasks.map((t) => Math.round(t.duration)) };
};

async function profiled(page, context, ms, act) {
  const c = await context.newCDPSession(page);
  await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 });
  await c.send('Profiler.start');
  const f = await frames(page, ms, act);
  const { profile } = await c.send('Profiler.stop'); await c.detach();
  return { f, profile };
}
async function launch(profile, url) {
  const { browser } = await launchBrowser({ headed: true });
  const p = new Pilot({ browser, profile: PROFILES[profile], name: 'Vega', kit: 'scout', baseUrl: url, log: () => undefined });
  try {
    await p.open();
    await p.title();
    await wait(4000);
    const title = await frames(p.page, 6000);
    const h = await profiled(p.page, p.context, 6000, () => p.press('#open-hangar')); const hangar = h.f; prof = { profile: h.profile, n: h.f.gaps.length };
    await p.page.keyboard.press('Escape');
    await wait(3000);
    const enter = await frames(p.page, 9000, () => p.press('#start-game'));
    const flight = await frames(p.page, 6000);
    return { title, hangar, enter, flight, errors: p.errors };
  } finally {
    await browser.close();
  }
}

const all = []; const warnings = [];
const open2 = Pilot.prototype.open;
Pilot.prototype.open = async function () { const r = await open2.call(this); this.page.on('console', (m) => { if (['warning', 'error'].includes(m.type())) { warnings.push(m.text().slice(0, 200)); console.log('CONSOLE', m.type(), m.text().slice(0, 200)); } }); return r; };
const save = () => writeFileSync(`${out}/takes.json`, JSON.stringify(all));
for (const [build, checkout] of [['old', OLD], ['new', NEW]]) await startStack({ checkout, 'client-port': PORT[build], mode: 'built' });
try {
  for (const name of cases) {
    const [kind, profile] = name.split('-');
    for (let n = 0; n <= Number(count); n++) {
      for (const build of n % 2 === 0 ? ['old', 'new'] : ['new', 'old']) {
        const row = { name, build, n };
        try {
          await restartServer(PORT[build]);
          const base = `http://127.0.0.1:${PORT[build]}/`;
          if (kind === 'launch') {
            Object.assign(row, await launch(profile, base + OPTS)); writeFileSync(`${out}/${name}-${build}-${n}.json`, JSON.stringify(prof)); prof = null;
          } else {
            probing = true;
            const r = await measureCase(profile, { baseUrl: base, observerUrl: base + OPTS, pilots: 1, throttle: 1, seconds: 14, warmupS: 5, headed: true });
            probing = false;
            Object.assign(row, { summary: r.summary, error: r.error, errors: r.pageErrors });
            if (prof) { writeFileSync(`${out}/${name}-${build}-${n}.json`, JSON.stringify(prof)); prof = null; }
          }
        } catch (e) { row.error = e.stack; probing = false; cdp = null; }
        all.push(row); save();
        const mid = (v) => v?.toSorted((a, b) => a - b)[v.length >> 1];
        console.log(name, build, n, row.error ?? '', kind === 'launch' ? ['title', 'hangar', 'enter', 'flight'].map((k) => row[k] && `${k} p50 ${mid(row[k].gaps)} max ${Math.max(...row[k].gaps)} long ${row[k].long.length}`).join(' | ') : row.summary?.pageWorkMs);
      }
    }
  }
} finally { for (const port of Object.values(PORT)) await stopStack(port); }
