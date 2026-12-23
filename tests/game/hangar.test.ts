import { expect } from 'vitest';
import { STOCK_LOADOUT, withModule } from '../../shared/loadout';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { closeHangar, joinAs, moduleCard, openGame, openRefit, shipSystem } from './game.helpers';

test('A pilot weighs up a Torch Drive in the title hangar, fits it, sees it trade turn for thrust, and launches flying it', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 51);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    const torch = moduleCard(page, 'engine-torch');
    expect(await torch.getAttribute('aria-pressed')).toBe('false');
    const stock = {
      thrust: await shipSystem(page, 'thrust'),
      turn: await shipSystem(page, 'turn'),
    };

    // Held up over the fitted drive, it shows what it would change; put back, the ship is as it was.
    await frames.act(() => torch.hover());
    expect(await shipSystem(page, 'thrust')).toBeGreaterThan(stock.thrust);
    await frames.act(() => moduleCard(page, 'engine-standard').hover());
    expect(await shipSystem(page, 'thrust')).toBe(stock.thrust);
    expect(await torch.getAttribute('aria-pressed')).toBe('false');

    await frames.act(() => torch.click());
    // The panel now reads the ship as refitted, not the hovered card's preview of it.
    expect(await torch.getAttribute('aria-pressed')).toBe('true');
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
