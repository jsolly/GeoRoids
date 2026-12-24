import { Session } from './session.mjs'; const [, , port, label] = process.argv;
const s = new Session({ baseUrl: `http://127.0.0.1:${port}/`, observerProfile: 'desktop', observerKit: 'scout', pilots: 1, outDir: null, sound: false, music: false });
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
try { await s.open(); await s.joinAll(); const p = s.observer.page; await nap(6000);
  await p.evaluate(() => { const f = (window.__f = []); let last = performance.now(); const t = () => { const n = performance.now(); f.push([n, n - last, !!document.querySelector('.recharge-ring')]); last = n; requestAnimationFrame(t); }; requestAnimationFrame(t); });
  await nap(4000); const at = await p.evaluate(() => performance.now()); await p.keyboard.down('e'); await nap(80); await p.keyboard.up('e'); await p.waitForSelector('.recharge-ring', { state: 'attached', timeout: 40000 }).catch(() => console.log('no ring')); await nap(3000);
  const f = await p.evaluate(() => window.__f); const first = f.find((x) => x[2])?.[0] ?? 0; const most = (a, b) => Math.max(0, ...f.filter((x) => x[0] >= a && x[0] < b).map((x) => x[1])).toFixed(0);
  console.log(label, 'ring', (first - at).toFixed(0), 'ms after the press | longest frame: 3 s before', most(at - 3000, at), '| press to ring', most(at, first), '| first 1.5 s of the ring', most(first, first + 1500), '| after', most(first + 1500, first + 3000));
} finally { await s.close(); }
