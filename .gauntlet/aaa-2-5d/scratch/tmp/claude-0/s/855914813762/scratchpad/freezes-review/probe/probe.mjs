// title hangar: first visit, shut half way, tabs, many visits. node probe.mjs profile tag port
import { writeFileSync } from 'node:fs'; import { join } from 'node:path'; import process from 'node:process'; import { execFileSync } from 'node:child_process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { launchBrowser, PROFILES } = await import(`${H}/browser.mjs`); const { Pilot } = await import(`${H}/pilot.mjs`); const { sleep, log } = await import(`${H}/util.mjs`);
const [profile, tag, port] = process.argv.slice(2); const HERE = process.cwd(); const { browser } = await launchBrowser({ headed: process.platform === 'darwin' });
const pilot = new Pilot({ browser, profile: PROFILES[profile], name: 'Vega', kit: 'hauler', baseUrl: `http://127.0.0.1:${port}/`, log });
pilot.context = await browser.newContext({ ...pilot.profile.context, colorScheme: 'dark', reducedMotion: 'no-preference' });
await pilot.context.addInitScript(() => { window.__f = []; window.__d = []; let was = null; let host = null; const t = (now) => { window.__f.push(now); const d = document.querySelector('.doors'); const s = d ? (d.classList.contains('is-open') ? 'open' : 'shut') : 'none'; if (s !== was) { window.__d.push([now, s]); was = s; } requestAnimationFrame(t); }; requestAnimationFrame(t);
  window.__ctx = 0; const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { if (k === 'webgl2' && !this.__seen) { this.__seen = 1; window.__ctx++; } return g.call(this, k, ...a); }; });
pilot.page = await pilot.context.newPage(); pilot.page.on('pageerror', (e) => pilot.errors.push(e.message)); pilot.page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) pilot.errors.push(m.text().slice(0, 300)); });
if (pilot.touch) pilot.cdp = await pilot.context.newCDPSession(pilot.page);
const page = pilot.page; const cdp = await pilot.context.newCDPSession(page);
await pilot.title(); await sleep(8000); const out = { tag, visits: [], mem: [] };
const mem = async (n) => { await cdp.send('HeapProfiler.collectGarbage'); const h = await cdp.send('Runtime.getHeapUsage'); const ps = execFileSync('ps', ['-axo', 'rss,command']).toString().split('\n'); const g = (t) => ps.filter((l) => l.includes(`--type=${t}`)).map((l) => Math.round(parseInt(l) / 1024)); out.mem.push({ n, heap: +(h.usedSize / 1e6).toFixed(1), gpu: g('gpu-process'), rend: g('renderer'), ctx: await page.evaluate(() => window.__ctx) }); };
const now = () => page.evaluate(() => performance.now());
const openH = async (name, hold, shot) => { const at = await now(); await pilot.press('#open-hangar'); await sleep(hold); const end = await now(); const v = await page.evaluate(([a, b]) => { const f = window.__f; const d = f.slice(1).map((t, i) => [t, t - f[i]]).filter(([t]) => t > a && t <= b); const open = window.__d.find(([t, s]) => t > a && s === 'open'); const shut = window.__d.find(([t, s]) => t > a && s === 'shut'); return { shown: shut && Math.round(shut[0] - a), door: open && open[0] <= b ? Math.round(open[0] - a) : null, longest: d.map(([t, x]) => [Math.round(x), Math.round(t - a)]).sort((x, y) => y[0] - x[0]).slice(0, 6) }; }, [at, end]); if (shot) await page.screenshot({ path: join(HERE, `${profile}-${tag}-${shot}.png`) }); out.visits.push({ name, ...v }); log(name, JSON.stringify(v)); };
const shut = async (ms = 1200) => { await page.keyboard.press('Escape'); await sleep(60); await sleep(ms); };
await mem('title');
if (tag.includes('half')) { await openH('half', 500); await shut(); await openH('after-half', 8000, 'after-half'); } else await openH('first', 8000, 'first');
await mem('one'); await shut(); await page.screenshot({ path: join(HERE, `${profile}-${tag}-title.png`) }); await mem('one-shut');
await openH('second', 5000, 'second');
for (const tab of ['equipment', 'satellites', 'ship']) { await pilot.press(`[data-hangar-tab="${tab}"]`); await sleep(2500); await page.screenshot({ path: join(HERE, `${profile}-${tag}-${tab}.png`) }); }
await page.locator('.kit-switch button').first().click(); await sleep(3500); await page.screenshot({ path: join(HERE, `${profile}-${tag}-scout.png`) }); await shut();
await openH('scout-again', 4000, 'scout-again'); await shut();
for (let i = 0; i < 8; i++) { await openH(`many${i}`, 1500); await shut(400); } await mem('many');
await openH('last', 4000, 'last'); await shut(); out.errors = pilot.errors; writeFileSync(join(HERE, `probe-${profile}-${tag}.json`), JSON.stringify(out, null, 1)); console.log(JSON.stringify(out)); await browser.close();
