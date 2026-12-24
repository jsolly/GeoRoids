import assert from 'node:assert/strict';
import { expect } from 'vitest';
import { STOCK_LOADOUT, withModule } from '../../shared/loadout';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  cardStat,
  closeHangar,
  HANGAR_FRAMES,
  joinAs,
  moduleCard,
  openGame,
  openRefit,
  seatModules,
  shipSystem,
  stageName,
} from './game.helpers';

test('A pilot weighs up a Torch Drive in the title hangar, fits it, sees it trade turn for thrust, and launches flying it', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 51);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    const torch = moduleCard(page, 'engine-torch');
    const kestrel = moduleCard(page, 'engine-standard');
    expect(await torch.getAttribute('aria-pressed')).toBe('false');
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
    expect(await torch.getAttribute('aria-pressed')).toBe('false');

    await frames.act(() => torch.click());
    expect(await torch.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('fitted');

    // Closed up again, the ship's own figures are the refitted ship's.
    await seatModules(page, frames);
    expect(await shipSystem(page, 'thrust')).toBeGreaterThan(stock.thrust);
    expect(await shipSystem(page, 'turn')).toBeLessThan(stock.turn);
    await closeHangar(page, frames);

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

test('A pilot on a phone taps the engine mount, sees its cards under the ship, and taps one to fit it', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 53);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    const torch = moduleCard(page, 'engine-torch');
    expect(await torch.getAttribute('aria-pressed')).toBe('false');
    // A finger lands where the card stands on the glass: no scrolling brings it there.
    const box = await torch.boundingBox();
    assert(box, 'The phone shows no Torch Drive card');
    await frames.act(() => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2));
    expect(await torch.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('fitted');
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
