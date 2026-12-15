import { expect } from 'vitest';
import { startScreen } from '../../scripts/ci-browser-sanity-controls';
import { GAME_TICK_MS } from '../../shared/gameClock';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame } from './game.helpers';

/** The frames the server holds a closed pilot's place for: the 2000 ms reconnect grace. */
const GRACE_FRAMES = Math.round(PLAYER_MOTION.reconnectGraceMs / GAME_TICK_MS);

test('A pilot on a desktop can enter the universe under their name, and leaving frees their place once the reconnect grace runs out', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'desktop', 1);
  try {
    await startScreen(page).title.waitFor();
    expect((await game.health()).world.players).toBe(0);

    await joinAs(page, 'Ada');
    // A fresh world names its first pilot from its counter, the same on every run.
    expect(await seen.pilotId()).toBe('pilot-1');
    // The server took the join before it answered the page, so /health already counts the pilot.
    expect((await game.health()).world.players).toBe(1);
    expect(await seen.decodeFailures()).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
  await game.pagesGone();
  // The world holds the closed pilot's place through the grace and frees it on the next frame.
  game.step(GRACE_FRAMES - 1);
  expect((await game.health()).world.players).toBe(1);
  game.step(2);
  expect((await game.health()).world.players).toBe(0);
});

test('A pilot on a phone can enter the universe and gets the touch controls', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'phone', 2);
  try {
    const touchControls = page.locator('#touch-controls');
    expect(await touchControls.isVisible()).toBe(false);

    await joinAs(page, 'Grace');
    await touchControls.waitFor();
    expect(await touchControls.getAttribute('class')).toContain('is-touch');
    expect(await seen.pilotId()).toBe('pilot-1');
    expect(await seen.decodeFailures()).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
