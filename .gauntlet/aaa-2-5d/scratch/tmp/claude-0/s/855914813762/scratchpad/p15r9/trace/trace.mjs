// Traces a real-time launch and lists every long task of every thread, the GPU process above all.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const port = 4520;
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(port);
const { browser } = await launchBrowser().then((b) => (b.browser ? b : { browser: b }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const note = (t) => { lines.push(t); console.log(t); writeFileSync(`${out}notes.txt`, lines.join('\n')); };
for (const [label, name, kit] of [['desktop', 'Ada', 'scout'], ['phone', 'Bo', 'hauler']]) {
  const p = new Pilot({ browser, profile: PROFILES[label], name, kit, baseUrl: `http://127.0.0.1:${port}/`, log: () => {} });
  await p.open(); await p.title(); await p.selectShip(kit); await wait(6000);
  await p.page.evaluate(() => {
    window.addEventListener('gameStart', () => performance.mark('GAMESTART'));
    let last = performance.now();
    const tick = () => { const now = performance.now(); if (now - last > 80) performance.mark('GAP' + Math.round(now - last)); last = now; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await browser.startTracing(p.page, { categories: ['blink.user_timing', 'toplevel', 'gpu', 'gpu.service', 'disabled-by-default-gpu.service', 'disabled-by-default-gpu.device', 'viz', 'devtools.timeline', 'v8', 'gpu.angle', 'disabled-by-default-gpu.dawn'] });
  await p.join(); await p.waitForArrival(40000); await wait(800);
  const { traceEvents: ev } = JSON.parse((await browser.stopTracing()).toString());
  const names = new Map(), procs = new Map();
  for (const e of ev) { if (e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args.name); if (e.name === 'process_name') procs.set(e.pid, e.args.name); }
  const start = ev.find((e) => e.name === 'GAMESTART')?.ts ?? 0;
  note(`\n== ${label} ${kit}`);
  for (const e of ev) if (/^GAP\d/.test(e.name) && e.ts > start - 1.5e6) note(`  gap ${e.name.slice(3)}ms ending ${Math.round((e.ts - start) / 1000)}`);
  const long = ev.filter((e) => e.ph === 'X' && e.dur > 25000 && e.ts > start - 1.5e6 && /GPU/i.test(procs.get(e.pid) ?? '')).sort((a, b) => a.ts - b.ts);
  for (const e of long) note(`  ${Math.round((e.ts - start) / 1000)} +${Math.round(e.dur / 1000)}ms ${names.get(`${e.pid}:${e.tid}`)} ${e.name} ${JSON.stringify(e.args).slice(0, 160)}`);
  const sum = new Map();
  for (const e of ev) if (e.ph === 'X' && e.ts > start - 1e6 && /GPU/i.test(procs.get(e.pid) ?? '')) { const s = sum.get(e.name) ?? [0, 0, 0]; s[0] += e.dur / 1000; s[1]++; s[2] = Math.max(s[2], e.dur / 1000); sum.set(e.name, s); }
  note(`  totals: ${[...sum].sort((a, b) => b[1][0] - a[1][0]).slice(0, 25).map(([k, v]) => `${k} ${v[0].toFixed(0)}ms/${v[1]} max ${v[2].toFixed(0)}`).join('; ')}`);
  await p.page.close();
}
await browser.close(); process.exit(0);
