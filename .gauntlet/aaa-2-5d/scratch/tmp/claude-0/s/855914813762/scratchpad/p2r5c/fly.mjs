// fly.mjs PROFILE SCENARIO OUT N GAPMS: short stills probe of one flying scene, no video.
import { mkdirSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H + 'session.mjs');
const { restartServer } = await import(H + 'stack.mjs');
const { exitOnSignals } = await import(H + 'util.mjs');
exitOnSignals();
const [, , profile, kit, out, n = '8', gap = '600', query = ''] = process.argv;
mkdirSync(out, { recursive: true });
const stack = await restartServer(4460);
const server = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${server}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
const s = new Session({ baseUrl: `http://127.0.0.1:4460/?performance=1${query}`, observerProfile: profile, observerKit: kit, wingmanKits: kit === 'scout' ? ['hauler', 'scout'] : ['scout', 'hauler'], pilots: 3, outDir: null, sound: false });
try {
  await s.open();
  await s.joinAll({ startWingmen: false });
  const o = { x: 1800, y: -500 };
  const d = profile === 'phone' ? 105 : 190;
  const crew = [s.observer, ...s.wingmen];
  const courses = [[-90, -90], [-40, 60], [150, 40], [20, -100]];
  for (let i = 0; i < Number(n); i++) {
    // Restaged for every still, so slow software frames cannot let the crew drift apart.
    await s.stage({ observer: o, wingmen: [{ x: o.x - d, y: o.y + 60 }, { x: o.x + d, y: o.y + 60 }], rocks: [], holdField: true }, server);
    const aim = async (deg) => { const r = (deg * Math.PI) / 180; await Promise.all(crew.map(async (p) => { const st = await p.state(0); await p.steerToward(st, { x: st.ship.x + Math.cos(r) * 400, y: st.ship.y + Math.sin(r) * 400 }); })); };
    const [first, second] = courses[i % courses.length];
    await aim(first);
    await Promise.all(crew.map((p) => p.brake(false)));
    await new Promise((r) => setTimeout(r, Number(gap)));
    await aim(second);
    if (i % 2 === 1) { const r = (second * Math.PI) / 180; const st = await s.observer.state(0); await s.observer.fire(st, { x: st.ship.x + Math.cos(r) * 300, y: st.ship.y + Math.sin(r) * 300 }); }
    await s.observer.page.screenshot({ path: `${out}/${profile}-${kit}-${i}.png` });
    console.log('shot', i);
  }
} finally { await s.close?.(); }
