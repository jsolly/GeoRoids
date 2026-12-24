// Times every painted frame of a real-time launch and names what ran inside each long one.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const port = 4530;
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(port);
const { browser } = await launchBrowser().then((b) => (b.browser ? b : { browser: b }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const note = (t) => { lines.push(t); console.log(t); writeFileSync(`${out}notes.txt`, lines.join('\n')); };
for (const [label, name, kit] of [['desktop', 'Ada', 'scout'], ['phone', 'Bo', 'hauler'], ['desktop', 'Cy', 'hauler']]) {
  const p = new Pilot({ browser, profile: PROFILES[label], name, kit, baseUrl: `http://127.0.0.1:${port}/`, log: () => {} });
  await p.open(); await p.title(); await p.selectShip(kit); await wait(5000);
  const cdp = await p.page.context().newCDPSession(p.page);
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
  await p.page.evaluate(() => {
    window.__f = []; let last = performance.now(); window.__t0 = last;
    window.addEventListener('gameStart', () => { window.__start = performance.now(); });
    document.addEventListener('click', () => { window.__click ??= performance.now(); }, true);
    const tick = () => { const now = performance.now(); window.__f.push([now, now - last]); last = now; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await cdp.send('Profiler.start');
  const at = await p.page.evaluate(() => performance.now());
  await p.join(); await p.waitForArrival(40000); await wait(1500);
  const { profile } = await cdp.send('Profiler.stop');
  const r = await p.page.evaluate(() => ({ f: window.__f, click: window.__click, start: window.__start }));
  await p.page.screenshot({ path: `${out}${label}-${kit}.jpg`, type: 'jpeg', quality: 85 });
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  for (const n of profile.nodes) for (const c of n.children ?? []) byId.get(c).parent = n;
  const base = profile.startTime; let t = base; const samples = profile.samples.map((id, i) => { t += profile.timeDeltas[i]; return [at + (t - base) / 1000, id, profile.timeDeltas[i] / 1000]; });
  const g = r.f.map((x) => x[1]).sort((a, b) => a - b);
  note(`\n== ${label} ${kit}: click ${Math.round(r.click)}, gameStart +${Math.round(r.start - r.click)}ms; frames ${g.length} p50 ${g[g.length >> 1].toFixed(1)} p95 ${g[Math.floor(g.length * .95)].toFixed(1)} max ${g.at(-1).toFixed(0)}`);
  for (const [end, gap] of r.f.filter((x) => x[1] > 60)) {
    const incl = new Map(), self = new Map();
    for (const [time, id, d] of samples) {
      if (time < end - gap || time > end) continue;
      const seen = new Set(); let n = byId.get(id); const s = n.callFrame.functionName || '(anon)';
      self.set(s, (self.get(s) ?? 0) + d);
      while (n) { const k = n.callFrame.functionName || '(anon)'; if (!seen.has(k)) { seen.add(k); incl.set(k, (incl.get(k) ?? 0) + d); } n = n.parent; }
    }
    const top = (m, c) => [...m].sort((a, b) => b[1] - a[1]).slice(0, c).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', ');
    note(` +${Math.round(end - r.click)}ms gap ${gap.toFixed(0)}\n    self: ${top(self, 8)}\n    incl: ${top(incl, 22)}`);
  }
  if (label === 'desktop') await p.page.evaluate(() => {});
}
await browser.close(); process.exit(0);
