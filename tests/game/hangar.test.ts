import { appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { expect } from 'vitest';
import { STOCK_LOADOUT, withModule } from '../../shared/loadout';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  bayOpens,
  cardStat,
  closeHangar,
  fitKey,
  HANGAR_FRAMES,
  inventoryItem,
  inventoryStrip,
  joinAs,
  moduleCard,
  openGame,
  openHangar,
  openRefit,
  seatModules,
  shipSystem,
  showTab,
  stageName,
  tapInPlace,
  titleFigure,
} from './game.helpers';

test('A pilot weighs up a Torch Drive in the title hangar, fits it, sees it trade turn for thrust there and on the title, and launches flying it', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 51);
  const frames = new Frames([page], game);
  try {
    const agility = await titleFigure(page, 'Agility');
    await openRefit(page, frames, 'engine');
    const torch = moduleCard(page, 'engine-torch');
    const kestrel = moduleCard(page, 'engine-standard');
    const fitTorch = fitKey(page, 'engine-torch');
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('false');
    expect(await stageName(page).textContent()).toContain('Kestrel Drive');
    const stock = {
      thrust: await cardStat(kestrel, 'thrust'),
      turn: await cardStat(kestrel, 'turn'),
    };

    // Held up over the fitted drive it takes its name; put back, the ship is as it was.
    await frames.act(() => torch.hover());
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('preview');
    await frames.act(() => kestrel.hover());
    expect(await stageName(page).textContent()).toContain('Kestrel Drive');
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('false');

    await frames.act(() => fitTorch.click());
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('fitted');

    // Closed up again, the ship's own figures are the refitted ship's.
    await seatModules(page, frames);
    expect(await shipSystem(page, 'thrust')).toBeGreaterThan(stock.thrust);
    expect(await shipSystem(page, 'turn')).toBeLessThan(stock.turn);
    await closeHangar(page, frames);
    expect(await titleFigure(page, 'Agility')).toBeLessThan(agility);

    await frames.act(() => joinAs(page, 'Ada'));
    await frames.play(4);
    await seen.refresh();
    const ship = seen.poses.get(await seen.pilotId());
    expect(ship?.loadout).toEqual(withModule(STOCK_LOADOUT, 'engine-torch'));
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone taps the engine mount, sees its cards under the ship, holds one up with a tap and fits it with its key', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 53);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    const fitTorch = fitKey(page, 'engine-torch');

    await tapInPlace(page, frames, moduleCard(page, 'engine-torch'));
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('preview');
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('false');

    await tapInPlace(page, frames, fitTorch);
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('fitted');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone holds up the Torch Drive, fits the Vane Thrusters instead, and the stage shows the Vane Thrusters fitted', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 54);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    await frames.act(() => moduleCard(page, 'engine-torch').tap());
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('preview');

    const fitVane = fitKey(page, 'engine-vane');
    await frames.act(() => fitVane.tap());
    expect(await fitVane.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('Vane Thrusters');
    expect(await stageName(page).textContent()).toContain('fitted');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot turns the phone on its side with the engines open, and still reaches the last one without scrolling', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 56);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    await frames.act(() => page.setViewportSize({ width: 844, height: 390 }));
    const fitVane = fitKey(page, 'engine-vane');
    await tapInPlace(page, frames, fitVane);
    expect(await fitVane.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('Vane Thrusters');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone looks at the last satellite in the hangar, and the cargo tab still opens on its first pod', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 55);
  const frames = new Frames([page], game);
  try {
    await openHangar(page, frames);
    await showTab(page, frames, 'satellites');
    await frames.act(() => inventoryItem(page, 'field-worldview-3').tap());
    expect(await stageName(page).textContent()).toContain('WorldView-3');

    await showTab(page, frames, 'cargo');
    expect(await stageName(page).textContent()).toContain('Scout ore pod');
    const strip = await inventoryStrip(page).boundingBox();
    const first = await inventoryItem(page, 'ore-scout').boundingBox();
    assert(strip && first, 'The phone shows no cargo');
    expect(first.x).toBeGreaterThanOrEqual(strip.x);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone steering with one finger opens the hangar with a tap of another', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 52);
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    await frames.play(4);
    const box = await page.locator('#hangar-chip').boundingBox();
    assert(box, 'The phone shows no Hangar pad in flight');
    const steering = { x: 190, y: 300, id: 0 };
    const tapping = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    const session = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
      frames.act(() => session.send('Input.dispatchTouchEvent', { type, touchPoints }));

    await touch('touchStart', [steering]);
    await frames.play(2);
    await touch('touchStart', [steering, tapping]);
    await touch('touchEnd', [tapping]);
    const hangar = page.locator('#hangar-dialog');
    await frames.until(() => hangar.isVisible(), 'the hangar opens', HANGAR_FRAMES);
    await touch('touchEnd', [steering]);
    expect(await hangar.isVisible()).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot phone sees the bay doors part on the ship, and part again on the next visit', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 57);
  const frames = new Frames([page], game);
  const t0 = Date.now(); const lap = (n: string) => appendFileSync('results/laps.txt', `phone ${n} ${Date.now() - t0}\n`);
  const play = frames.play.bind(frames); frames.play = async (n: number) => { const a = Date.now(); await play(n); lap(`play ${n} took ${Date.now() - a} at`); };
  
  try {
    await openHangar(page, frames); lap('open');
    await bayOpens(page, frames); lap('bay');
    await closeHangar(page, frames); lap('closed');
    // The next visit takes up the stage of the first.
    await openHangar(page, frames); lap('open');
    await bayOpens(page, frames); lap('bay');
    const probe = () => page.evaluate(() => { const c = document.querySelector('.stage-gl') as HTMLCanvasElement; const g = c.getContext('webgl2') as WebGL2RenderingContext; const w = window as unknown as { was?: WebGL2RenderingContext }; const same = w.was === g; w.was = g; return JSON.stringify({ same, lost: g.isContextLost(), error: g.getError(), w: c.width, h: c.height }); });
    lap(await probe());
    await closeHangar(page, frames); lap('closed');
    await page.evaluate(() => (window as unknown as { was: WebGL2RenderingContext }).was.getExtension('WEBGL_lose_context')?.loseContext());
    await openHangar(page, frames);
    await bayOpens(page, frames); lap('bay after loss');
    lap(await probe());
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}, 240_000);

test('A pilot small sees the bay doors part on the ship, and part again on the next visit', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 58);
  const frames = new Frames([page], game);
  const t0 = Date.now(); const lap = (n: string) => appendFileSync('results/laps.txt', `small ${n} ${Date.now() - t0}\n`);
  const play = frames.play.bind(frames); frames.play = async (n: number) => { const a = Date.now(); await play(n); lap(`play ${n} took ${Date.now() - a} at`); };
  await page.setViewportSize({ width: 320, height: 480 });
  try {
    await openHangar(page, frames); lap('open');
    await bayOpens(page, frames); lap('bay');
    await closeHangar(page, frames); lap('closed');
    // The next visit takes up the stage of the first.
    await openHangar(page, frames); lap('open');
    await bayOpens(page, frames); lap('bay');
    const probe = () => page.evaluate(() => { const c = document.querySelector('.stage-gl') as HTMLCanvasElement; const g = c.getContext('webgl2') as WebGL2RenderingContext; const w = window as unknown as { was?: WebGL2RenderingContext }; const same = w.was === g; w.was = g; return JSON.stringify({ same, lost: g.isContextLost(), error: g.getError(), w: c.width, h: c.height }); });
    lap(await probe());
    await closeHangar(page, frames); lap('closed');
    await page.evaluate(() => (window as unknown as { was: WebGL2RenderingContext }).was.getExtension('WEBGL_lose_context')?.loseContext());
    await openHangar(page, frames);
    await bayOpens(page, frames); lap('bay after loss');
    lap(await probe());
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}, 240_000);

test('A pilot half sees the bay doors part on the ship, and part again on the next visit', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'half-desktop', 59);
  const frames = new Frames([page], game);
  const t0 = Date.now(); const lap = (n: string) => appendFileSync('results/laps.txt', `half ${n} ${Date.now() - t0}\n`);
  const play = frames.play.bind(frames); frames.play = async (n: number) => { const a = Date.now(); await play(n); lap(`play ${n} took ${Date.now() - a} at`); };
  
  try {
    await openHangar(page, frames); lap('open');
    await bayOpens(page, frames); lap('bay');
    await closeHangar(page, frames); lap('closed');
    // The next visit takes up the stage of the first.
    await openHangar(page, frames); lap('open');
    await bayOpens(page, frames); lap('bay');
    const probe = () => page.evaluate(() => { const c = document.querySelector('.stage-gl') as HTMLCanvasElement; const g = c.getContext('webgl2') as WebGL2RenderingContext; const w = window as unknown as { was?: WebGL2RenderingContext }; const same = w.was === g; w.was = g; return JSON.stringify({ same, lost: g.isContextLost(), error: g.getError(), w: c.width, h: c.height }); });
    lap(await probe());
    await closeHangar(page, frames); lap('closed');
    await page.evaluate(() => (window as unknown as { was: WebGL2RenderingContext }).was.getExtension('WEBGL_lose_context')?.loseContext());
    await openHangar(page, frames);
    await bayOpens(page, frames); lap('bay after loss');
    lap(await probe());
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}, 240_000);

