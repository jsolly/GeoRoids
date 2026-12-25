import { appendFileSync, mkdirSync } from 'node:fs';
import type { Browser, CDPSession, Page } from 'playwright';
import { Frames, sentOnGameSockets } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import type { GameServer } from '../helpers/game-server';
import { joinAs, openGame } from './game.helpers';

const T = 900_000;
mkdirSync('results', { recursive: true });
const out = (c: string, o: unknown) => {
  const l = JSON.stringify({ c, ...(o as object) });
  appendFileSync('results/probe.jsonl', `${l}\n`);
  console.debug(`PROBE ${l}`);
};
const FAR = { x: -8_150, y: 8_950 };
const LINE = { x: 700, y: 300 };
const INTAKE = { x: -100, y: 0 };
type P = { x: number; y: number };
type Pr = { nose: number; heading: number | null; offset: P; locked: boolean; hover: boolean; cargo: number; moveLock: boolean; health: number; exploding: boolean; speed: number; pos: P; charging: boolean; brake: boolean; diag: unknown };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const deg = (a: number) => Math.round((wrap(a) * 1800) / Math.PI) / 10;

class Rig {
  held = new Map<string, { id: number; x: number; y: number }>();
  n = 0;
  shots = 0;
  constructor(readonly page: Page, readonly s: CDPSession, readonly frames: Frames, readonly game: GameServer, readonly id: string, readonly errors: string[], readonly size: P) {}
  async send(type: string, touchPoints: unknown[], timestamp?: number) {
    await this.frames.act(() => this.s.send('Input.dispatchTouchEvent', { type, touchPoints, ...(timestamp ? { timestamp } : {}) } as never));
  }
  async down(k: string, p: P, ts?: number) { this.held.set(k, { id: ++this.n, ...p }); await this.send('touchStart', [...this.held.values()], ts); }
  async move(k: string, p: P, ts?: number) {
    Object.assign(this.held.get(k)!, p);
    // Chromium holds a move for the next drawn frame: have one drawn.
    await this.frames.act(async () => {
      await this.s.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [...this.held.values()], ...(ts ? { timestamp: ts } : {}) } as never);
    });
    await this.page.screenshot({ clip: { x: 0, y: 0, width: 2, height: 2 } }).catch(() => undefined);
  }
  async up(k: string, ts?: number) { const p = this.held.get(k)!; this.held.delete(k); await this.send('touchEnd', [p], ts); }
  async on(k: string, sel: string) {
    const b = (await this.page.locator(sel).boundingBox())!;
    await this.down(k, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
  }
  async tap(sel: string) { await this.on('tap', sel); await this.up('tap'); }
  st(): Promise<Pr> { return this.page.evaluate(() => (globalThis as unknown as { __probe: Pr }).__probe); }
  ship(p: Pr): P { return { x: this.size.x / 2 + p.offset.x, y: this.size.y / 2 + p.offset.y }; }
  /** Where the page point lies off the nose, seen from the ship where it is drawn. */
  off(p: Pr, t: P) { const c = this.ship(p); return deg(Math.atan2(c.y - t.y, t.x - c.x) - p.nose); }
  /** A page point `a` degrees off the nose at `r` px from the drawn ship. */
  at(p: Pr, a: number, r: number): P { const c = this.ship(p); const h = p.nose + (a * Math.PI) / 180; return { x: Math.round(c.x + Math.cos(h) * r), y: Math.round(c.y - Math.sin(h) * r) }; }
  async fired() { return (await sentOnGameSockets(this.page)).map((m) => { try { return JSON.parse(m) as { type: string; data?: unknown }; } catch { return { type: '?' }; } }).filter((m) => !['position', 'snapshotAck', 'ack', 'heartbeat', 'update', 'ping', 'join'].includes(m.type)).map((m) => m.type); }
}
async function rig(browser: Browser, game: GameServer, seed: number, o: { hauler?: boolean; land?: boolean; place?: P } = {}): Promise<Rig> {
  const v = await openGame(browser, game, 'phone', seed);
  const size = o.land ? { x: 844, y: 390 } : { x: 390, y: 844 };
  if (o.land) await v.page.setViewportSize({ width: 844, height: 390 });
  const frames = new Frames([v.page], game);
  await frames.act(() => joinAs(v.page, 'Ada', o.hauler ? 'hauler' : undefined));
  game.leaveBouldersAt();
  const id = await v.seen.pilotId();
  game.place(id, o.place ?? FAR);
  await frames.play(120);
  return new Rig(v.page, await v.context.newCDPSession(v.page), frames, game, id, v.errors, size);
}
const kits = [false, true];
const which = process.env['REMOTE_CASE'] ?? 'all';
const it = (name: string, f: (g: { game: GameServer; browser: Browser }) => Promise<void>) =>
  test.runIf(which === 'all' || which === name.split(' ')[0])(name, async ({ game, browser }) => f({ game, browser }), T);

for (const land of [false, true]) {
  for (const hauler of kits)
  it(`brake${land ? 'l' : 'p'}${hauler ? 'h' : 's'}`, async ({ game, browser }) => {
    {
      const r = await rig(browser, game, 50 + Number(hauler), { hauler, land });
      for (const mode of ['still', 'moving', 'brakefirst']) {
        for (const a of [60, 100, 140, 180, -120]) {
          await r.frames.play(50);
          const t = r.at(await r.st(), a, 150);
          if (mode === 'brakefirst') { await r.on('b', '.touch-brake'); await r.frames.play(20); await r.down('s', t); }
          else { await r.down('s', t); await r.frames.play(4); await r.on('b', '.touch-brake'); }
          if (mode === 'moving') for (let i = 0; i < 12; i++) { await r.frames.play(6); t.x += i % 2 ? 5 : -5; t.y += 2; await r.move('s', t); }
          await r.frames.play(110);
          const p = await r.st();
          out('brake', { hauler, land, mode, a, end: r.off(p, t), speed: p.speed, brake: p.brake });
          await r.up('s'); await r.up('b');
        }
      }
      out('errors', { e: r.errors }); await r.page.context().close();
    }
  });
}
for (const hauler of kits) it(`near${hauler ? 'h' : 's'}`, async ({ game, browser }) => {
  {
    const r = await rig(browser, game, 60 + Number(hauler), { hauler });
    for (const d of [30, 45, 60, 90]) for (const a of [90, 150, 180]) {
      await r.frames.play(30);
      const t = r.at(await r.st(), a, d);
      await r.down('s', t);
      let last = (await r.st()).nose, turned = 0; let abs = 0;
      const seen: number[] = [];
      for (let i = 0; i < 48; i++) { await r.frames.play(6); const p = await r.st(); const dd = wrap(p.nose - last); turned += dd; abs += Math.abs(dd); last = p.nose; if (i % 6 === 5) seen.push(r.off(p, t)); }
      const p = await r.st();
      out('near', { hauler, d, a, turned: Math.round(turned * 57.3), abs: Math.round(abs * 57.3), seen, offset: p.offset, fromCentre: { x: t.x - 195, y: t.y - 422 } });
      await r.up('s');
    }
    await r.page.context().close();
  }
});
for (const hauler of kits) for (const land of [false, true]) it(`lock ${hauler} ${land}`, async ({ game, browser }) => {
  if (!hauler && !land) return;
  {
    const r = await rig(browser, game, 70, { hauler, land, place: LINE });
    game.place(r.id, LINE);
    const lock = r.page.locator('#touch-contour-lock');
    for (const a of [0, 90, 170]) {
      game.place(r.id, LINE);
      await r.frames.play(20);
      // thumb already down when it catches
      const t = r.at(await r.st(), a, 140);
      await r.down('s', t);
      let caught = -1;
      for (let i = 0; i < 40 && caught < 0; i++) { if (await lock.isEnabled()) await r.tap('#touch-contour-lock'); await r.frames.play(6); if ((await r.st()).locked) caught = i; }
      let broke = 0; const at: number[] = [];
      for (let i = 0; i < 15; i++) { await r.frames.play(6); if (i === 7) await r.move('s', { x: t.x + 30, y: t.y + 20 }); const p = await r.st(); if (!p.locked) broke++; at.push(r.off(p, r.held.get('s')!)); }
      const wasLocked = (await r.st()).locked;
      if (wasLocked) await r.tap('#touch-contour-lock');
      await r.frames.play(100);
      const p = await r.st();
      out('lock', { hauler, land, a, caught, broke, offWhileLocked: at.at(-1), wasLocked, lockedAfter: p.locked, end: r.off(p, r.held.get('s')!) });
      await r.up('s');
    }
    out('errors', { e: r.errors }); await r.page.context().close();
  }
});
for (const hauler of kits) {
    const cases: Array<[string, number, number, (r: Rig, t: P) => Promise<P>]> = [
      ['still', 120, 140, async (_r, t) => t],
      ['drag40', 120, 140, async (r) => { const n = r.at(await r.st(), 60, 140); await r.move('s', n); return n; }],
      ['sweepTo90', 0, 140, async (r) => { const n = r.at(await r.st(), 90, 140); await r.move('s', n); return n; }],
      ['onShipDragOut', 0, 5, async (r) => { const n = r.at(await r.st(), 90, 140); await r.move('s', n); return n; }],
      ['justAheadDragOut', 0, 45, async (r) => { const n = r.at(await r.st(), 90, 140); await r.move('s', n); return n; }],
      ['lift+press', 120, 140, async (r) => { await r.up('s'); const n = r.at(await r.st(), 90, 140); await r.down('s', n); return n; }],
      ['noThumbThenPress', -1, 0, async (r) => { const n = r.at(await r.st(), 90, 140); await r.down('s', n); return n; }],
    ];
    for (const [name, a, d, act] of cases) it(`dock${hauler ? 'h' : 's'} ${name}`, async ({ game, browser }) => {
      const r = await rig(browser, game, 80, { hauler });
      let t: P = { x: 0, y: 0 };
      if (a >= 0) { t = r.at(await r.st(), a, d); await r.down('s', t); }
      await r.frames.play(name === 'justAheadDragOut' || name === 'onShipDragOut' ? 40 : 2);
      const heldAtDock = r.off(await r.st(), t);
      game.load(r.id, 1500);
      game.place(r.id, INTAKE);
      await r.frames.play(60);
      const s0 = await r.st();
      if (d === 5 || d === 45) out('dockthumb', { name, fromShip: Math.hypot(t.x - r.ship(s0).x, t.y - r.ship(s0).y) });
      const n = await act(r, t);
      await r.frames.play(90);
      const s1 = await r.st();
      let empt = -1;
      for (let i = 0; i < 120 && empt < 0; i++) { if ((await r.st()).cargo <= 0) empt = i; else await r.frames.play(6); }
      await r.frames.play(90);
      const s2 = await r.st();
      out('dock', { hauler, name, heldAtDock, dockedHover: s0.hover, cargo0: s0.cargo, hoverAfterAct: s1.hover, speedAfterAct: s1.speed, offAfterAct: r.off(s1, n), cargoAfter: s1.cargo, emptied: empt, endHover: s2.hover, end: r.off(s2, n) });
      if (r.errors.length) out('errors', { e: r.errors });
      await r.page.context().close();
    });
}
for (const land of [false, true]) it(`menu ${land}`, async ({ game, browser }) => {
  {
    const r = await rig(browser, game, 90, { land });
    const map = r.page.locator('#universe-map-dialog');
    const openMap = async () => { await r.on('m', '#universe-map-toggle'); await r.frames.until(() => map.isVisible(), 'map', 60); await r.up('m'); await r.frames.play(5); };
    const closeMap = async () => { await r.frames.act(() => r.page.evaluate(() => (document.querySelector('#universe-map-close') as HTMLElement).click())); await r.frames.play(30); };
    // held throughout
    let t = r.at(await r.st(), 100, 120);
    await r.down('s', t); await r.frames.play(3); await openMap();
    const inMenu = await r.st(); await closeMap(); await r.frames.play(120);
    let p = await r.st();
    out('menu', { land, k: 'held', inMenu: { h: inMenu.heading, ml: inMenu.moveLock }, vis: await map.isVisible(), ml: p.moveLock, end: r.off(p, t), diag: p.diag });
    await r.up('s');
    // lifted while the menu is open
    t = r.at(await r.st(), 100, 120);
    await r.down('s', t); await r.frames.play(3); await openMap(); await r.up('s'); await r.frames.play(5); await closeMap();
    const n0 = (await r.st()).nose; await r.frames.play(90); p = await r.st();
    out('menu', { land, k: 'liftedInMenu', turned: deg(p.nose - n0), diag: p.diag, vis: await map.isVisible() });
    // finger moved over the map while open
    t = r.at(await r.st(), 100, 120);
    await r.down('s', t); await r.frames.play(3); await openMap(); await r.move('s', { x: t.x + 40, y: t.y + 40 }); await r.frames.play(5); await closeMap(); await r.frames.play(120); p = await r.st();
    out('menu', { land, k: 'movedInMenu', end: r.off(p, { x: t.x + 40, y: t.y + 40 }), diag: p.diag });
    await r.up('s');
    out('errors', { e: r.errors }); await r.page.context().close();
  }
});
for (const mode of ['downOnWreck', 'liftedOnWreck']) it(`wreck ${mode}`, async ({ game, browser }) => {
  {
    const r = await rig(browser, game, 100);
    const t = { x: 300, y: 250 };
    if (mode !== 'downOnWreck') await r.down('s', t);
    await r.frames.play(5); game.wreck(r.id); await r.frames.play(12);
    const w = await r.st();
    if (mode === 'downOnWreck') await r.down('s', t);
    if (mode === 'liftedOnWreck') await r.up('s');
    let k = 0; for (; k < 200; k++) { await r.frames.play(10); const p = await r.st(); if (p.health > 0 && !p.exploding) break; }
    const n0 = (await r.st()).nose;
    await r.frames.play(150); const p = await r.st();
    out('wreck', { mode, wrecked: w.health <= 0 || w.exploding, respawnFrames: k * 10, turned: deg(p.nose - n0), end: r.off(p, t), diag: p.diag, ml: p.moveLock, fired: await r.fired() });
    out('errors', { e: r.errors }); await r.page.context().close();
  }
});
for (const hauler of kits) it(`taps ${hauler}`, async ({ game, browser }) => {
  {
    const r = await rig(browser, game, 110, { hauler });
    const count = async () => { const f = await r.fired(); const c: Record<string, number> = {}; for (const x of f) c[x] = (c[x] ?? 0) + 1; return c; };
    let ts = 1000;
    const step = async (k: string, f: () => Promise<void>) => { const b = await count(); await f(); await r.frames.play(4); const a = await count(); const d: Record<string, number> = {}; for (const x of Object.keys(a)) if (a[x] !== (b[x] ?? 0)) d[x] = a[x]! - (b[x] ?? 0); const p = await r.st(); out('taps', { hauler, k, sent: d, charging: p.charging, diag: p.diag }); await r.frames.play(40); ts += 100; };
    await step('tap', async () => { await r.down('s', { x: 300, y: 300 }, ts); await r.up('s', ts + 0.08); });
    await step('slowhold(no shot)', async () => { await r.down('s', { x: 300, y: 300 }, ts); await r.frames.play(30); await r.up('s', ts + 0.5); });
    await step('tapOnShip', async () => { const c = r.ship(await r.st()); await r.down('s', c, ts); await r.up('s', ts + 0.08); });
    await r.frames.play(300);
    await step('twoFingerTap', async () => { await r.down('s', { x: 300, y: 300 }, ts); await r.down('q', { x: 100, y: 300 }, ts + 0.02); await r.up('s', ts + 0.09); await r.up('q', ts + 0.1); });
    await step('charge,lift second', async () => { await r.down('s', { x: 300, y: 300 }, ts); await r.down('q', { x: 100, y: 300 }, ts + 0.02); await r.frames.play(60); out('taps', { mid: (await r.st()).charging }); await r.up('q', ts + 1); await r.up('s', ts + 1.1); });
    await step('charge,lift first,second takes over', async () => { await r.down('s', { x: 300, y: 300 }, ts); await r.down('q', { x: 100, y: 300 }, ts + 0.02); await r.frames.play(60); out('taps', { mid: (await r.st()).charging }); await r.up('s', ts + 1); await r.frames.play(5); const a = r.off(await r.st(), r.held.get('q')!); await r.move('q', { x: 90, y: 310 }); await r.frames.play(120); out('taps', { before: a, end: r.off(await r.st(), { x: 90, y: 310 }) }); await r.up('q', ts + 4); });
    await step('shake', async () => { await r.down('s', { x: 300, y: 300 }, ts); await r.up('s', ts + 0.05); });
    // long press
    const pic = await r.page.evaluate(() => document.querySelectorAll('[role=dialog],dialog[open]').length);
    const c = r.ship(await r.st()); const n0 = (await r.st()).nose;
    await r.down('s', c); await r.frames.play(45);
    const pic2 = await r.page.evaluate(() => [...document.querySelectorAll('[role=dialog],dialog[open]')].map((e) => e.id || e.getAttribute('aria-label')));
    const pl = await r.st();
    out('taps', { hauler, k: 'longpress', before: pic, after: pic2, ml: pl.moveLock, turned: deg(pl.nose - n0), diag: pl.diag });
    await r.up('s'); await r.frames.play(10);
    await r.page.keyboard.press('Escape'); await r.frames.play(30);
    out('taps', { k: 'afterpicker', ml: (await r.st()).moveLock });
    out('errors', { e: r.errors }); await r.page.context().close();
  }
});
it('hop', async ({ game, browser }) => {
  const r = await rig(browser, game, 70, { place: LINE });
  const lock = r.page.locator('#touch-contour-lock');
  for (let i = 0; i < 40 && !(await r.st()).locked; i++) { if (await lock.isEnabled()) await r.tap('#touch-contour-lock'); await r.frames.play(6); }
  await r.frames.play(60);
  const lines: unknown[] = [];
  let ts = 5000;
  for (const [dx, dy] of [[60, 0], [-60, 0], [0, 60], [0, -60], [45, 45]] as const) {
    const b = await r.st();
    await r.down('s', { x: 200, y: 420 }, ts); await r.move('s', { x: 200 + dx, y: 420 + dy }, ts + 0.06); await r.up('s', ts + 0.1); ts += 10;
    await r.frames.play(60); const a = await r.st();
    lines.push({ dx, dy, locked: [b.locked, a.locked], nose: [deg(b.nose), deg(a.nose)], moved: { x: Math.round(a.pos.x - b.pos.x), y: Math.round(a.pos.y - b.pos.y) } });
  }
  out('hop', { lines, sent: await r.fired(), e: r.errors });
  await r.page.context().close();
});
it('tow', async ({ game, browser }) => {
  const r = await rig(browser, game, 120, { hauler: true });
  const here = (await r.st()).pos;
  game.leaveBouldersAt({ x: here.x + 260, y: here.y });
  await r.on('b', '.touch-brake'); await r.frames.play(40); await r.up('b'); await r.frames.play(10);
  for (let i = 0; i < 4; i++) { await r.tap('#touch-ability').catch(() => undefined); await r.frames.play(20); }
  const tows = await r.page.evaluate(() => document.body.innerText.slice(0, 600));
  for (const [a, brake] of [[100, true], [180, true], [100, false]] as const) {
    const t = r.at(await r.st(), a, 140);
    await r.down('s', t); if (brake) await r.on('b', '.touch-brake');
    await r.frames.play(200); const p = await r.st();
    out('tow', { a, brake, end: r.off(p, t), speed: p.speed, tows }); await r.up('s'); if (brake) await r.up('b');
  }
  out('errors', { e: r.errors }); await r.page.context().close();
});
it('turnphone', async ({ game, browser }) => {
  const r = await rig(browser, game, 130);
  await r.down('s', { x: 60, y: 300 }); await r.frames.play(5);
  await r.page.setViewportSize({ width: 844, height: 390 });
  await r.page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
  (r as { size: P }).size = { x: 844, y: 390 };
  await r.frames.play(60); const a = await r.st();
  await r.move('s', { x: 62, y: 302 }); await r.frames.play(120); const b = await r.st();
  out('turnphone', { idle: a.diag, end: r.off(b, { x: 62, y: 302 }), diag: b.diag });
  await r.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await r.up('s'); await r.frames.play(5); const n = (await r.st()).nose; await r.frames.play(60);
  out('turnphone', { afterBlurLift: deg((await r.st()).nose - n), diag: (await r.st()).diag });
  await r.down('s', { x: 700, y: 300 }); await r.frames.play(120); out('turnphone', { fresh: r.off(await r.st(), { x: 700, y: 300 }) });
  await r.page.context().close();
});
