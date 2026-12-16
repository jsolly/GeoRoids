import { expect } from 'vitest';
import { startScreen } from '../../scripts/ci-browser-sanity-controls';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame, pilotId } from './game.helpers';

test('A pilot on a desktop can enter the universe under their name, and leaving frees their place', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'desktop');
  try {
    await startScreen(page).title.waitFor();
    expect((await game.health()).world.players).toBe(0);

    await joinAs(page, 'Ada');
    expect(await pilotId(seen)).not.toBe('');
    await expect.poll(async () => (await game.health()).world.players).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
  // The server holds a closed pilot's place for its reconnect grace before freeing it.
  await expect
    .poll(async () => (await game.health()).world.players, {
      timeout: PLAYER_MOTION.reconnectGraceMs + 5_000,
    })
    .toBe(0);
});

test('A pilot on a phone can enter the universe and gets the touch controls', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'phone');
  try {
    const touchControls = page.locator('#touch-controls');
    expect(await touchControls.isVisible()).toBe(false);

    await joinAs(page, 'Grace');
    await touchControls.waitFor();
    expect(await touchControls.getAttribute('class')).toContain('is-touch');
    expect(await pilotId(seen)).not.toBe('');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A tester on the debug page can enter the universe and read the pilot id the server gave them', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'desktop', '/debug');
  try {
    await page.locator('#debug-identity').waitFor();
    expect(await page.locator('#debug-session-id').inputValue()).not.toBe('');

    await joinAs(page, 'Linus');
    const id = await pilotId(seen);
    await expect
      .poll(() => page.locator('#debug-hud-player-id').textContent(), { timeout: 15_000 })
      .toBe(id);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
