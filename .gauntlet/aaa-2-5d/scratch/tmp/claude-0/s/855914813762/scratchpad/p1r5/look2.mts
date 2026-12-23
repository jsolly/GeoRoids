// Scratch: play a staged scene in lockstep on the WebGL2 renderer and save frames.
// node --import tsx look.mts <scene> <profile> <outDir> [everyFrames]
import { mkdirSync } from 'node:fs';
const WT = process.env.WT ?? '/home/user/wt-p1-floor';
const { heldPage, waitForIslands, Frames } = await import(`${WT}/tests/helpers/browser.ts`);
const { createServerInstance } = await import(`${WT}/server/createServer.ts`);
const { rock } = await import(`${WT}/tests/helpers/rocks.ts`);
const { createRequire } = await import('node:module');
const { chromium } = createRequire(`${WT}/package.json`)('playwright');
const [scene, profile, out, everyArg] = process.argv.slice(2);
const every = Number(everyArg ?? 0);
mkdirSync(out, { recursive: true });
const DIST = process.env.DIST ?? `${WT}/dist/`;
const server = createServerInstance({ port: 0, nodeEnv: 'test', worldPath: ':memory:', loop: 'manual', seed: 0x7ec01d, serveClientFrom: DIST, debugReports: false });
const origin = `http://127.0.0.1:${await server.listening}`;
const wires = new Map<string, { read: number; sent: number }>();
const wireOf = (t: string) => { const c = wires.get(t) ?? { read: 0, sent: 0 }; wires.set(t, c); return c; };
server.wss.prependListener('connection', (ws: any, req: any) => {
  const url = new URL(req.url ?? '/', origin); const tag = url.searchParams.get('wire');
  if (url.pathname !== '/ws' || tag === null) return;
  const c = wireOf(tag); ws.on('message', () => { c.read++; });
  const send = ws.send.bind(ws); ws.send = (...a: any[]) => { if (ws.readyState === 1) c.sent++; send(...a); };
});
const engine: any = server.gameEngine;
engine.bots.advance = () => undefined; engine.spiderField.advance = () => undefined; engine.spiderField.clear();
const world = { step: (n: number) => server.step(n), sent: (t: string) => wireOf(t).sent,
  async read(t: string, n: number) { while (wireOf(t).read < n) await new Promise<void>((r) => setImmediate(r)); } };
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const phone = profile === 'phone';
const ctx = await browser.newContext(phone
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
  : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const named = { content: 'globalThis.__name = (f) => f;' };
await ctx.addInitScript(named);
const page = await heldPage(ctx, 11);
page.on('console', (m: any) => { if (m.type() === 'error' || m.type() === 'warning') console.log('PAGE', m.text().slice(0, 300)); });
page.on('pageerror', (e: any) => console.log('PAGEERR', String(e).slice(0, 400)));
const crewN = Number(process.env.CREW ?? 2);
const mates: any[] = [];
for (let i = 0; i < crewN; i++) {
  const crewCtx = await browser.newContext({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 1 });
  await crewCtx.addInitScript(named); mates.push(await heldPage(crewCtx, 21 + i));
}
const live: any[] = [page]; const frames = new Frames(live, world);
const dpr = process.env.DPR ?? (phone ? '2' : '1');
const twin = process.env.TWIN ? '&worldRenderer=canvas2d' : '';
async function join(p: any, name: string, kit: string, q: string) {
  await p.goto(`${origin}/${q}`); await waitForIslands(p);
  await p.locator('#pilot-name, input[name="pilot"], input').first().fill(name);
  if (kit !== 'scout') await p.locator(`#ship-${kit}`).click({ force: true }).catch(() => undefined);
  await p.locator('#start-game').click(); await p.locator('#gameCanvas').waitFor({ state: 'visible' });
  await p.keyboard.press('KeyS'); await p.locator('#title-stage').waitFor({ state: 'hidden' }).catch(() => undefined);
}
await frames.act(() => join(page, 'Vega', 'scout', `?performance=1&renderDpr=${dpr}${twin}`));
for (let i = 0; i < crewN; i++) { live.push(mates[i]); await frames.act(() => join(mates[i], ['Lyra', 'Orion'][i], ['scout', 'hauler'][i], '?worldRenderer=canvas2d')); }
await frames.play(4);
const id = (n: string) => engine.getAllPlayers().find((a: any) => a.name === n && a.ws).id;
const place = (n: string, x: number, y: number) => { if (!engine.playerMotion.placeActorForTesting(id(n), { x, y }, engine.getServerTime())) throw new Error('place'); };
const clear = () => { engine.asteroidField.ensure(); for (const r of engine.asteroidManager.getAllAsteroids()) engine.asteroidLifecycle.remove(r.id); engine.asteroidField.advanceRegions = () => undefined; engine.lootManager.clear(); };
const aim = (p: any, a: number) => p.evaluate((v: number) => { (globalThis as any).gameController.getCurrPlayer().ship.angle = v; }, a);
const st = (p: any) => p.evaluate(() => { const s = (globalThis as any).gameController.getCurrPlayer().ship; return { x: s.position.x, y: s.position.y, a: s.angle, v: Math.hypot(s.velocity.x, s.velocity.y) * 60, lock: s.contourLock }; });
const brake = async (on: boolean) => { for (const p of [page, ...mates]) await frames.act(() => (on ? p.keyboard.down('KeyS') : p.keyboard.up('KeyS'))); };
let n = 0, shots = 0;
const shot = async (name: string) => { await page.screenshot({ path: `${out}/${name}.png` }); };
async function fly(count: number, each?: (f: number) => Promise<void>) {
  for (let f = 0; f < count; f++) { if (each) await each(f); await page.evaluate(() => { const g=(globalThis as any).gameController; for (const p of [g.getCurrPlayer(), ...g.networkManager.getAllPlayers()]) p.ship.blinkCount = 0; }); await frames.play(1); n++; if (every && n % every === 0) await shot(`v${String(shots++).padStart(4, '0')}`); }
}
const lock = () => frames.act(() => page.keyboard.press('ShiftLeft'));
const follow = async () => { const o = await st(page); for (let i = 0; i < crewN; i++) { const m = await st(mates[i]); const side = i ? 1 : -1;
  const tx = o.x - Math.cos(o.a) * 90 + Math.sin(o.a) * side * 170 + Math.cos(o.a) * 260, ty = o.y + Math.sin(o.a) * 90 + Math.cos(o.a) * side * 170 - Math.sin(o.a) * 260;
  await aim(mates[i], Math.atan2(-(ty - m.y), tx - m.x)); } };
await brake(true); await frames.play(2);
const spots: any = { lock: [2380, 1000], cruise: [1800, -500], turn: [2380, 1000], mine: [1800, -500] };
const [ox, oy] = spots[scene];
place('Vega', ox, oy); if (crewN > 0) place('Lyra', ox - 60, oy - 170); if (crewN > 1) place('Orion', ox - 60, oy + 170);
clear();
if (scene === 'cruise') { const kinds = ['ice', 'metal', 'rubble', 'crystal']; for (let i = 0; i < 9; i++) { const a = i * 0.7; engine.asteroidLifecycle.insert(rock(`r${i}`, kinds[i % 4], 22 + (i % 3) * 14, { x: ox + 420 + Math.cos(a) * (300 + (i % 2) * 220), y: oy + Math.sin(a) * 380 }, { x: 0, y: 0 })); } }
await frames.play(6); await brake(false);
await aim(page, 0); for (const m of mates) await aim(m, 0);
if (scene === 'lock') {
  const heading = Math.atan2(-600, 4000);
  await fly(60, async (f) => { if (f % 6 === 0) { await aim(page, heading); await follow(); } });
  await shot('a-approach');
  let ok = false;
  for (let t = 0; t < 60 && !ok; t++) { await lock(); ok = (await st(page)).lock !== null; if (!ok) await fly(6); }
  console.log('locked', ok, JSON.stringify(await st(page))); if (process.env.MATES !== '0') await frames.act(() => mates[0].keyboard.press('ShiftLeft'));
  await fly(1); await shot('b-lock01');
  await fly(8); await shot('c-lock09'); await fly(9); await shot('d-lock18'); await fly(12); await shot('e-lock30');
  const ride = Number(process.env.RIDE ?? 210);
  await fly(ride, async (f) => { if (f === 40 && process.env.MATES !== '0') await frames.act(() => mates[1].keyboard.press('ShiftLeft')); if (f % 15 === 0) { const s = await st(page); console.log(f, s.lock?.height ?? null, Math.round(s.x), Math.round(s.y), Math.round(s.v)); } if (f === 60) { await shot('f-ride90'); } });
  console.log('ride end', JSON.stringify(await st(page))); await shot('g-ride240');
  await lock(); await fly(4); await shot('h-rel04'); await fly(12); await shot('i-rel16'); await fly(30);
} else if (scene === 'mine') {
  const kinds = ['ice', 'crystal', 'metal'];
  const at = [[ox + 420, oy - 30], [ox + 330, oy - 250], [ox + 360, oy + 260]];
  at.forEach(([x, y], i) => engine.asteroidLifecycle.insert({ ...rock(`m${i}`, kinds[i], [34, 44, 40][i], { x, y }, { x: 0, y: 0 }), ...(i === 1 ? { health: 60, maxHealth: 60 } : {}) }));
  await fly(2); const all = [page, ...mates];
  for (let i = 0; i < all.length; i++) { const s = await st(all[i]); await aim(all[i], Math.atan2(-(at[i][1] - s.y), at[i][0] - s.x)); }
  for (let k = 0; k < 20; k++) { for (const p of all) await frames.act(() => p.keyboard.press('Space')); await fly(k % 2 ? 9 : 4); await shot(`m${String(k).padStart(2, '0')}`); }
} else {
  let h = 0; await fly(20, async () => undefined); await shot('a-slow');
  for (let k = 0; k < 4; k++) { await fly(50, async (f) => { if (scene === 'turn') h += 0.03; else h += k % 2 ? 0.006 : -0.006; await aim(page, h); if (f % 6 === 0) await follow(); }); await shot(`b-cruise${k}`); console.log(JSON.stringify(await st(page))); }
}
await browser.close(); await server.close(); process.exit(0);
