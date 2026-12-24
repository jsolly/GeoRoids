// Frame gaps from the title on, in the game itself, and what the hull baker was doing at the time.
import { writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H + 'session.mjs');
const { actions } = await import(H + "actions.mjs");
const { sleep } = await import(H + 'util.mjs');
const out = new URL('./out/', import.meta.url).pathname;
const session = new Session({ baseUrl: 'http://127.0.0.1:4470', observerProfile: 'desktop', observerKit: 'scout', pilots: 3, outDir: null, sound: false, music: true });
await session.open();
const observer = session.observer;
await observer.page.addInitScript(() => {
  const log = (window.__gaps = { frames: [], tasks: [], bakes: [] });
  let last = performance.now();
  const tick = (now) => { if (now - last > 30) log.frames.push([Math.round(last), Math.round(now - last)]); log.count = (log.count ?? 0) + 1; last = now; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((list) => { for (const e of list.getEntries()) log.tasks.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] });
  const Real = window.Worker;
  window.Worker = class extends Real {
    constructor(url, options) { super(url, options); this.bakes = String(url).includes('shipBake'); if (this.bakes) this.addEventListener('message', (e) => log.bakes.push(['done', Math.round(performance.now()), JSON.stringify(e.data.fit)])); }
    postMessage(...a) { if (this.bakes) log.bakes.push(['ask', Math.round(performance.now()), JSON.stringify(a[0])]); super.postMessage(...a); }
  };
});
await observer.page.reload();
await sleep(9000);
const at = {};
const now = () => observer.page.evaluate(() => Math.round(performance.now()));
at.join = await now();
await session.joinAll();
at.flying = await now();
session.setWingmen({ mode: 'follow', fire: true });
const ctx = { session, observer, memo: {}, log: console.log, capture: async () => undefined, mark: () => undefined };
await actions.cruise(ctx, { ms: 12000, radius: 240, fire: true }).catch((e) => console.log('cruise', e.message));
// A refit in flight: the wingmen's hulls as another crew would fit them, one new fit every two seconds.
at.refits = await now();
await observer.page.evaluate(() => {
  const fits = [{ engine: 'engine-torch' }, { engine: 'engine-vane' }, { laser: 'laser-lance' }, { frame: 'frame-bastion' }, { laser: 'laser-stitcher' }];
  const begun = performance.now();
  const wear = () => {
    const fit = fits[Math.min(fits.length - 1, Math.floor((performance.now() - begun) / 2500))];
    for (const p of window.gameController.getNetworkManager().getAllPlayers()) p.ship.loadout = { ...p.ship.loadout, ...fit };
    if (performance.now() - begun < 14000) requestAnimationFrame(wear);
  };
  wear();
});
await actions.cruise(ctx, { ms: 14000, radius: 240, fire: true }).catch((e) => console.log('cruise', e.message));
at.end = await now();
const gaps = await observer.page.evaluate(() => window.__gaps);
await observer.page.screenshot({ path: out + (process.argv[2] ?? 'live') + '.png' });
writeFileSync(out + (process.argv[2] ?? 'live') + '.json', JSON.stringify({ at, ...gaps }));
console.log(JSON.stringify(at), 'frames', gaps.count, 'over 50 ms', JSON.stringify(gaps.frames.filter((f) => f[1] > 50)), 'tasks', JSON.stringify(gaps.tasks));
for (const b of gaps.bakes) console.log(b.join(' '));
await session.close?.();
process.exit(0);
