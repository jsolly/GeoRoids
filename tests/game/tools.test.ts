import { expect } from 'vitest';
import { delayGameSockets, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame, toolButton } from './game.helpers';

/** Mineral Scan's recharge with the stock scanner, as the Wiki gives it: 20 seconds. */
const SCAN_RECHARGE_FRAMES = 20 * 60;
/** Long enough for the ring to have closed by more than the few frames an answer takes. */
const HALF_SECOND = 30;
/** Frames for the server to answer the page and the button to show it. */
const ANSWERED_FRAMES = 6;

test('A Scout who scans, then switches tools, refits their scanner or comes back from a closed tab, reads the same recharge on the tool button throughout', async ({
  game,
  browser,
}) => {
  let pilot = await openGame(browser, game, 'half-desktop', 31);
  let frames = new Frames([pilot.page], game);
  const now = async () => (await game.health()).world.gameTime;
  let fired = 0;
  /** The button names `tool`, and its ring has closed by the share of the scan's recharge run. */
  const reads = async (tool: string) => {
    const shown = await toolButton(pilot.page);
    expect(shown.tool).toBe(tool);
    const run = (await now()) - fired;
    expect(run).toBeGreaterThan(HALF_SECOND);
    expect(Math.abs(shown.charge * SCAN_RECHARGE_FRAMES - run)).toBeLessThan(ANSWERED_FRAMES);
  };
  try {
    await frames.act(() => joinAs(pilot.page, 'Ada'));
    const id = await pilot.seen.pilotId();
    game.salvage(id, 'survey_probe');
    await frames.play(ANSWERED_FRAMES);
    expect(await toolButton(pilot.page)).toEqual({ tool: 'MINERAL SCAN', charge: 1 });

    fired = await now();
    await frames.act(() => pilot.page.keyboard.press('KeyE'));
    await frames.play(ANSWERED_FRAMES);

    // The Survey Probe recharges in 3 seconds by itself, but the ship's tools share the scan's.
    await frames.act(() => pilot.page.keyboard.press('Digit2'));
    await frames.play(HALF_SECOND);
    await reads('SURVEY PROBE');

    // A Deep Array recharges slower, from its first scan on.
    await frames.act(() => pilot.page.keyboard.press('Digit1'));
    game.refit(id, 'scan-deep');
    await frames.play(ANSWERED_FRAMES);
    await reads('MINERAL SCAN');

    // The tab closes and the same browser comes back while the server still holds the ship.
    expect(pilot.errors).toEqual([]);
    const keeps = await pilot.context.storageState();
    await pilot.context.close();
    await game.pagesGone();
    pilot = await openGame(browser, game, 'half-desktop', 32, { keeps });
    frames = new Frames([pilot.page], game);
    await frames.act(() => joinAs(pilot.page, 'Ada'));
    expect(await pilot.seen.pilotId()).toBe(id);
    await frames.play(ANSWERED_FRAMES);
    await reads('MINERAL SCAN');
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** How long a message takes each way on a real connection to a server a continent away. */
const ONE_WAY_MS = 80;
/** Frames for a message to reach the server and for its answer to come back and be drawn. */
const ROUND_TRIP_FRAMES = 14;
/** Frames the tool button may take to show what the ship just did: it redraws ten times a second. */
const REDRAWN_FRAMES = 8;

test('A Scout on a slow connection sees every tool they use start the ring once and only ever close it, and gets the tool back when the server never fired it', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 33);
  const frames = new Frames([pilot.page], game);
  const charge = async () => (await toolButton(pilot.page)).charge;
  /** From the press until well after the server's answer, the ring opens once and never reopens. */
  const recharges = async () => {
    await frames.until(async () => (await charge()) < 1, 'the ring opens', REDRAWN_FRAMES);
    let last = await charge();
    for (let frame = 0; frame < ROUND_TRIP_FRAMES + REDRAWN_FRAMES; frame++) {
      await frames.play(1);
      const next = await charge();
      expect(next).toBeLessThan(1);
      expect(next).toBeGreaterThanOrEqual(last);
      last = next;
    }
  };
  const ready = async () => {
    await frames.play(ROUND_TRIP_FRAMES + REDRAWN_FRAMES);
    expect(await charge()).toBe(1);
  };
  try {
    await frames.act(() => joinAs(pilot.page, 'Ada'));
    const id = await pilot.seen.pilotId();
    game.salvage(id, 'survey_probe');
    await delayGameSockets(pilot.page, ONE_WAY_MS);
    await ready();

    // A scan, and the wheel to the Survey Probe before the server has heard of either.
    await frames.act(() => pilot.page.keyboard.press('KeyE'));
    await frames.play(2);
    await frames.act(() => pilot.page.keyboard.press('Digit2'));
    await recharges();
    game.recharge(id);
    await ready();

    await frames.act(() => pilot.page.keyboard.press('KeyE'));
    await recharges();
    game.recharge(id);
    await ready();

    // The ship is wrecked while the shot is on its way, so the server fires nothing.
    await frames.act(() => pilot.page.keyboard.press('KeyE'));
    game.wreck(id);
    await ready();
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});
