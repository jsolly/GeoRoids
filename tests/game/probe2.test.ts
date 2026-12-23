import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from 'playwright';
import { collectErrors, Frames, heldPage, lagGameSockets, sentOnGameSockets, waitForIslands } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame, reportedHeadings, reportedHolds, Seen } from './game.helpers';

const CASE = process.env['REMOTE_CASE'] ?? 'keys';
const [what, arg = ''] = CASE.split('-');
mkdirSync('results', { recursive: true });
const T = { timeout: 2_300_000 };
const lockLabel = (page: Page) => page.evaluate(() => {
  const b = document.querySelector('#touch-contour-lock');
  return [b?.getAttribute('aria-label') ?? '', b?.getAttribute('title') ?? ''] as const;
});
const kinds = async (page: Page) => (await sentOnGameSockets(page)).flatMap((m) => {
  if (m === '') return [];
  const t = (JSON.parse(m) as { type: string }).type;
  return /update|ack|ping|log|Ack|Ready|ready/.test(t) ? [] : [t];
});

if (what === 'lock') test('lock', T, async ({ game, browser }) => {
  const pilot = await openGame(browser, game, 'half-desktop', 61);
  const { page } = pilot;
  const frames = new Frames([page], game);
  await frames.act(() => joinAs(page, 'Ada'));
  const id = await pilot.seen.pilotId();
  await frames.play(4);
  const spawn = game.peek(id) as { x: number; y: number };
  const spots = [{ x: spawn.x, y: spawn.y }, { x: 770, y: 300 }];
  const spot = spots[Number(arg.slice(0, 1))] ?? spots[0]!;
  const head = Number(arg.slice(1)) || 0;
  const rows: unknown[] = [];
  await frames.act(() => page.keyboard.press('KeyD'));
  const run = async (old: boolean, place: { x: number; y: number } | null) => {
    await page.evaluate((o) => { (globalThis as unknown as { __old: boolean }).__old = o; }, old);
    game.boulders(40, []);
    if ((await lockLabel(page))[0] === 'RELEASE LOCK') await frames.act(() => page.keyboard.press('ShiftLeft'));
    game.place(id, spot);
    await frames.act(() => page.keyboard.down('KeyS'));
    const a = (head * Math.PI) / 180;
    await page.mouse.move(320 + 200 * Math.cos(a), 360 + 200 * Math.sin(a));
    await frames.play(50);
    game.place(id, spot);
    if (place) game.boulders(40, [place]);
    await frames.play(6);
    const before = await lockLabel(page);
    await frames.act(() => page.keyboard.up('KeyS'));
    await frames.act(() => page.keyboard.press('ShiftLeft'));
    const seen: string[] = [];
    for (const n of [1, 7, 6, 16]) { await frames.play(n); seen.push((await lockLabel(page))[0] === 'RELEASE LOCK' ? 'L' : '-'); }
    return { title: before[1], seen: seen.join(''), angle: (game.peek(id) as { angle: number }).angle };
  };
  try {
    rows.push(['clear', await run(true, null), await run(false, null)]);
    for (const gap of [-3, 0.5, 3, 8, 20]) for (let i = 0; i < 12; i++) {
      const d = 40 + 20 + gap; const th = (i * Math.PI) / 6;
      const p = { x: spot.x + d * Math.cos(th), y: spot.y + d * Math.sin(th) };
      rows.push([gap, i * 30, await run(true, p), await run(false, p)]);
      writeFileSync('results/lock.json', JSON.stringify({ spot, head, rows, errors: pilot.errors }));
    }
  } finally { await pilot.context.close(); }
});

if (what === 'keys') test('keys', T, async ({ game, browser }) => {
  const pilot = await openGame(browser, game, 'desktop', 62);
  const { page } = pilot;
  const frames = new Frames([page], game);
  await page.evaluate(() => {
    const w = globalThis as unknown as { __p: string[] }; w.__p = [];
    for (const t of ['keydown', 'wheel']) window.addEventListener(t, (e) => {
      const k = e as KeyboardEvent; if (e.defaultPrevented && (k.ctrlKey || k.altKey || k.metaKey)) w.__p.push(`${t} ${k.code ?? ''}`);
    });
  });
  const log: unknown[] = [];
  const open = () => page.evaluate(() => [...document.querySelectorAll('[role=dialog]')].filter((d) => (d as HTMLElement).offsetParent !== null || getComputedStyle(d).display !== 'none').map((d) => d.id));
  const tool = () => page.locator('#touch-ability .tool-name').textContent();
  const state = async () => ({ k: await kinds(page), o: await open(), tool: (await tool())?.trim(), lock: (await lockLabel(page))[0], hold: (await reportedHolds(page)).at(-1), h: (await reportedHeadings(page)).at(-1) });
  const KEYS = ['Space', 'KeyE', 'KeyS', 'KeyD', 'KeyA', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Digit1', 'Digit2', 'Digit3', 'KeyM', 'KeyH', 'KeyF', 'ShiftLeft', 'ShiftRight', 'Enter', 'Escape', 'Tab', 'Home', 'Equal', 'Minus', 'Digit0', 'KeyR', 'KeyT', 'KeyW', 'KeyP'];
  const MODS = ['Control', 'Alt', 'Meta', 'Control+Shift'];
  const sweep = async (where: string) => {
    for (const mod of MODS) for (const key of KEYS) {
      const a = await state();
      const parts = [...mod.split('+'), key];
      for (const p of parts) await frames.act(() => page.keyboard.down(p));
      await frames.play(3);
      for (const p of parts.toReversed()) await frames.act(() => page.keyboard.up(p));
      await frames.play(8);
      const b = await state();
      const turned = Math.abs((b.h ?? 0) - (a.h ?? 0));
      if (b.k.length !== a.k.length || b.o.join() !== a.o.join() || b.tool !== a.tool || b.lock !== a.lock || b.hold !== a.hold || turned > 1e-3)
        log.push([where, `${mod}+${key}`, b.k.slice(a.k.length), b.o, b.tool, b.lock, b.hold, turned]);
      for (const o of b.o) if (o) { await frames.act(() => page.keyboard.press('Escape')); await frames.play(10); }
    }
    // Shift first, then the modifier.
    for (const mod of ['Control', 'Alt', 'Meta']) {
      const a = await state();
      await frames.act(() => page.keyboard.down('ShiftLeft'));
      await frames.act(() => page.keyboard.down(mod));
      await frames.act(() => page.keyboard.up('ShiftLeft'));
      await frames.act(() => page.keyboard.up(mod));
      await frames.play(8);
      const b = await state();
      log.push([where, `Shift then ${mod}`, b.lock, 'hold', a.hold, b.hold]);
      if (b.lock === 'RELEASE LOCK') { await frames.act(() => page.keyboard.press('ShiftLeft')); await frames.play(8); }
    }
    const a = await state();
    await page.mouse.move(640, 300);
    for (const mod of ['Control', 'Alt', 'Meta']) { await frames.act(() => page.keyboard.down(mod)); await frames.act(() => page.mouse.wheel(0, 200)); await frames.play(8); await frames.act(() => page.keyboard.up(mod)); }
    const b = await state();
    log.push([where, 'mod+wheel', a.tool, b.tool, b.k.slice(a.k.length)]);
  };
  try {
    await frames.act(() => joinAs2(page, 'Edith'));
    const id = await pilot.seen.pilotId();
    game.salvage(id, 'survey_probe' as never);
    await frames.play(8);
    log.push(['joined hold', (await state()).hold]);
    log.push(['still parked', (await reportedHolds(page)).every(Boolean)]);
    // plain Tab + Shift+Tab, then lone Shift
    await frames.act(() => page.keyboard.press('Shift+Tab')); await frames.play(8);
    log.push(['Shift+Tab hold', (await state()).hold]);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await frames.act(() => page.keyboard.press('ShiftLeft')); await frames.play(8);
    log.push(['lone Shift', (await lockLabel(page)), (await state()).hold]);
    await frames.act(() => page.keyboard.press('ShiftLeft')); await frames.play(8);
    log.push(['Shift again', (await lockLabel(page)), (await state()).hold]);
    game.boulders(40, []);
    await frames.act(() => page.keyboard.press('KeyD')); await frames.play(20);
    log.push(['flying: hold', (await state()).hold, await lockLabel(page)]);
    await sweep('flight');
    log.push(['after flight sweep hold', (await state()).hold]);
    // Plain keys, and letting go of a held key under a modifier.
    await frames.act(() => page.keyboard.down('KeyD')); await frames.play(5);
    await frames.act(() => page.keyboard.down('Control')); await frames.play(2);
    await frames.act(() => page.keyboard.up('KeyD')); await frames.play(4);
    const h1 = (await state()).h; await frames.play(20); const h2 = (await state()).h;
    await frames.act(() => page.keyboard.up('Control'));
    log.push(['held D let go under Ctrl: still turning?', Math.abs((h2 ?? 0) - (h1 ?? 0))]);
    const k0 = (await kinds(page)).length;
    await frames.act(() => page.keyboard.down('Space')); await frames.act(() => page.keyboard.down('Control'));
    await frames.act(() => page.keyboard.up('Space')); await frames.act(() => page.keyboard.up('Control')); await frames.play(5);
    log.push(['Space let go under Ctrl', (await kinds(page)).slice(k0)]);
    for (const key of ['Space', 'KeyE', 'Digit2', 'Digit1', 'KeyM', 'Escape', 'KeyH', 'Escape']) {
      const a = await state(); await frames.act(() => page.keyboard.press(key)); await frames.play(14); const b = await state();
      log.push(['plain', key, b.k.slice(a.k.length), b.o, b.tool]);
    }
    await frames.act(() => page.keyboard.press('KeyM')); await frames.play(14);
    const zoom = () => page.evaluate(() => document.querySelector('#universe-map-dialog')?.textContent?.replace(/\s+/g, ' ').slice(0, 300));
    log.push(['map open', await open(), await zoom()]);
    for (const c of ['Control+Equal', 'Control+Minus', 'Meta+Equal', 'Alt+ArrowLeft', 'Control+KeyM', 'Equal']) { await frames.act(() => page.keyboard.press(c)); await frames.play(6); log.push(['map', c, await open(), await zoom()]); }
    await page.mouse.move(640, 400);
    await frames.act(() => page.keyboard.down('Control')); await frames.act(() => page.mouse.wheel(0, -200)); await frames.play(4); await frames.act(() => page.keyboard.up('Control'));
    log.push(['map ctrl wheel', await zoom()]);
    log.push(['prevented with modifier', await page.evaluate(() => (globalThis as unknown as { __p: string[] }).__p)]);
  } finally {
    writeFileSync('results/keys.json', JSON.stringify({ log, errors: pilot.errors }, null, 1));
    await pilot.context.close();
  }
});

/** Joins and skips the launch with a key the ship does not read, so it stays parked. */
async function joinAs2(page: Page, name: string) {
  await page.locator('#playerNameInput').fill(name);
  await page.locator('#start-game').click();
  await page.locator('#gameCanvas').waitFor({ state: 'visible' });
  await page.keyboard.press('KeyX');
  await page.locator('#title-stage').waitFor({ state: 'hidden' });
}

if (what === 'shots') test('shots', T, async ({ game, browser }) => {
  for (const [w, h, touch] of [[390, 844, true], [360, 740, true], [320, 568, true], [844, 390, true], [740, 360, true], [1280, 800, false], [640, 720, false]] as const) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: touch, hasTouch: touch, timezoneId: 'UTC', locale: 'en-US' });
    await context.route('**/_vercel/speed-insights/script.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
    const page = await heldPage(context, w * 10 + (touch ? 1 : 2));
    const errors = collectErrors(page); const seen = new Seen(page);
    await page.goto(`${game.origin}/?worldRenderer=canvas2d`); await waitForIslands(page);
    const frames = new Frames([page], game);
    await frames.act(() => joinAs(page, `Ada${w}`));
    const id = await seen.pilotId();
    game.salvage(id, 'survey_probe' as never);
    await frames.play(20);
    if (touch) { const b = await page.locator('#hangar-chip').boundingBox(); writeFileSync(`results/${w}x${h}.txt`, JSON.stringify(b)); }
    await frames.act(() => page.keyboard.press('KeyE'));
    await frames.play(40);
    await page.screenshot({ path: `results/${w}x${h}-town.png` });
    // At the store, where the Enter prompt stands.
    game.recharge(id); game.place(id, { x: 20, y: 60 });
    await frames.act(() => page.keyboard.down('KeyS'));
    await frames.play(30);
    await frames.act(() => page.keyboard.press('KeyE'));
    await frames.play(40);
    await page.screenshot({ path: `results/${w}x${h}-prompt.png` });
    writeFileSync(`results/${w}x${h}.err`, JSON.stringify(errors));
    await context.close();
    await game.pagesGone();
  }
});

if (what === 'nat') test('nat', T, async ({ game, browser }) => {
  // arg: spot digit, brake digit, then frames flown
  const pilot = await openGame(browser, game, 'half-desktop', 71);
  const { page } = pilot;
  const frames = new Frames([page], game);
  await frames.act(() => joinAs(page, 'Ada'));
  const id = await pilot.seen.pilotId();
  await frames.play(4);
  const s = game.peek(id) as { x: number; y: number };
  const out = Math.hypot(s.x, s.y);
  const spot = arg[0] === '0' ? { x: s.x, y: s.y } : { x: (s.y / out) * -150 * 1.2, y: (s.x / out) * 150 * 1.2 };
  const braked = arg[1] === '1';
  const flown = Number(arg.slice(2));
  await frames.act(() => page.keyboard.press('KeyD'));
  const rows: unknown[] = [];
  const run = async (old: boolean, th: number) => {
    await page.evaluate((o) => { (globalThis as unknown as { __old: boolean }).__old = o; }, old);
    game.boulders(40, []);
    if ((await lockLabel(page))[0] === 'RELEASE LOCK') await frames.act(() => page.keyboard.press('ShiftLeft'));
    game.place(id, spot);
    await frames.act(() => page.keyboard.down('KeyS'));
    await page.mouse.move(320 + 200 * Math.cos(th), 360 + 200 * Math.sin(th));
    await frames.play(60);
    game.place(id, spot);
    game.boulders(40, [{ x: spot.x + 100 * Math.cos(th), y: spot.y + 100 * Math.sin(th) }]);
    await frames.play(6);
    await frames.act(() => page.keyboard.up('KeyS'));
    await frames.play(flown);
    if (braked) { await frames.act(() => page.keyboard.down('KeyS')); await frames.play(40); }
    const before = await lockLabel(page);
    const at = game.peek(id) as { x: number; y: number };
    await page.evaluate(() => { delete (globalThis as unknown as { __rule?: boolean }).__rule; });
    await frames.act(() => page.keyboard.press('ShiftLeft'));
    const rule = await page.evaluate(() => (globalThis as unknown as { __rule?: boolean }).__rule ?? null);
    const seen: string[] = []; const path: unknown[] = [];
    for (let i = 0; i < 6; i++) { await frames.play(i === 0 ? 8 : 6); seen.push((await lockLabel(page))[0] === 'RELEASE LOCK' ? 'L' : '-'); const q = game.peek(id) as { x: number; y: number }; path.push(Math.round(Math.hypot(q.x - at.x, q.y - at.y))); }
    if (braked) await frames.act(() => page.keyboard.up('KeyS'));
    if (old && rule === true && seen.join('') === 'LLLLLL' ) await page.screenshot({ path: `results/${CASE}-${Math.round(th * 57.3)}.png` });
    return { title: before[1], rule, seen: seen.join(''), path, rockGap: Math.round((Math.hypot(at.x - spot.x - 100 * Math.cos(th), at.y - spot.y - 100 * Math.sin(th)) - 40) * 100) / 100 };
  };
  try {
    for (let i = 0; i < 12; i++) {
      const th = (i * Math.PI) / 6;
      rows.push([i * 30, await run(true, th), await run(false, th)]);
      writeFileSync('results/nat.json', JSON.stringify({ spot, braked, flown, rows, errors: pilot.errors }));
    }
  } finally { await pilot.context.close(); }
});

if (what === 'touch') test('touch', T, async ({ game, browser }) => {
  // An unprotected hull at rest against a rock (0.1 px of overlap, inside the contact's own slop).
  const pilot = await openGame(browser, game, 'half-desktop', 73);
  const { page } = pilot;
  const frames = new Frames([page], game);
  await frames.act(() => joinAs(page, 'Ada'));
  const id = await pilot.seen.pilotId();
  await frames.play(4);
  const spot = game.peek(id) as { x: number; y: number };
  await frames.act(() => page.keyboard.press('KeyD'));
  game.boulders(40, []);
  await page.evaluate(() => { (globalThis as unknown as { __old: boolean }).__old = true; });
  await frames.play(500);
  const rows: unknown[] = [];
  const hull = await page.evaluate(() => 0);
  try {
    for (const overlap of [0.1, 1]) for (let i = 0; i < 24; i++) {
      const th = (i * Math.PI) / 12;
      if ((await lockLabel(page))[0] === 'RELEASE LOCK') await frames.act(() => page.keyboard.press('ShiftLeft'));
      game.boulders(40, []);
      game.place(id, spot);
      await frames.act(() => page.keyboard.down('KeyS'));
      await frames.play(30);
      game.place(id, spot);
      const d = 40 + Number(arg) / 2 - overlap + hull;
      game.boulders(40, [{ x: spot.x + d * Math.cos(th), y: spot.y + d * Math.sin(th) }]);
      await frames.play(8);
      await frames.act(() => page.keyboard.up('KeyS'));
      const hp0 = (game.peek(id) as { hp: number }).hp;
      await page.evaluate(() => { delete (globalThis as unknown as { __rule?: boolean }).__rule; });
      await frames.act(() => page.keyboard.press('ShiftLeft'));
      const rule = await page.evaluate(() => (globalThis as unknown as { __rule?: boolean }).__rule ?? null);
      const seen: string[] = [];
      for (let j = 0; j < 6; j++) { await frames.play(j === 0 ? 8 : 6); seen.push((await lockLabel(page))[0] === 'RELEASE LOCK' ? 'L' : '-'); }
      rows.push([overlap, i * 15, rule, seen.join(''), hp0, (game.peek(id) as { hp: number }).hp]);
      writeFileSync('results/touch.json', JSON.stringify({ rows, errors: pilot.errors }));
    }
  } finally { await pilot.context.close(); }
});
