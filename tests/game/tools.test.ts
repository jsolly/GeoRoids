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

/**
 * Frames to each picture: these scenarios read the button on every one, for seconds of play, so their
 * device draws 30 a second, half the painting of the usual 60.
 */
const PICTURE = 2;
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
  const frames = new Frames([pilot.page], game, PICTURE);
  const charge = async () => (await toolButton(pilot.page)).charge;
  /** From the press until well after the server's answer, the ring opens once and never reopens. */
  const recharges = async () => {
    await frames.until(async () => (await charge()) < 1, 'the ring opens', REDRAWN_FRAMES);
    let last = await charge();
    for (let frame = 0; frame < ROUND_TRIP_FRAMES + REDRAWN_FRAMES; frame += PICTURE) {
      await frames.play(PICTURE);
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

/** The same connection once it has slowed: the shot and all that follows take this long each way. */
const SLOWED_ONE_WAY_MS = 200;
const SLOWED_ROUND_TRIP_FRAMES = 28;
/** A Survey Probe's recharge, as the Wiki gives it: 3 seconds. */
const PROBE_RECHARGE_FRAMES = 3 * 60;

test('A Scout whose connection slows as they fire a Survey Probe sees the ring only ever close, and the next probe leaves as soon as it has', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 36);
  const frames = new Frames([pilot.page], game, PICTURE);
  const charge = async () => (await toolButton(pilot.page)).charge;
  const opens = () =>
    frames.until(async () => (await charge()) < 1, 'the ring opens', REDRAWN_FRAMES);
  /** Plays `count` frames, or until the ring has closed, in which it never reopens. */
  const closes = async (count: number) => {
    let last = await charge();
    for (let frame = 0; frame < count && last < 1; frame += PICTURE) {
      await frames.play(PICTURE);
      const next = await charge();
      expect(next).toBeGreaterThanOrEqual(last);
      last = next;
    }
    return last;
  };
  try {
    await frames.act(() => joinAs(pilot.page, 'Ada'));
    game.salvage(await pilot.seen.pilotId(), 'survey_probe');
    await delayGameSockets(pilot.page, ONE_WAY_MS);
    await frames.play(ROUND_TRIP_FRAMES);
    await frames.act(() => pilot.page.keyboard.press('Digit2'));
    await frames.play(ROUND_TRIP_FRAMES + REDRAWN_FRAMES);
    expect(await toolButton(pilot.page)).toEqual({ tool: 'SURVEY PROBE', charge: 1 });

    await delayGameSockets(pilot.page, SLOWED_ONE_WAY_MS);
    await frames.act(() => pilot.page.keyboard.press('KeyE'));
    await opens();
    expect(await closes(PROBE_RECHARGE_FRAMES + SLOWED_ROUND_TRIP_FRAMES)).toBe(1);

    await frames.act(() => pilot.page.keyboard.press('KeyE'));
    await opens();
    expect(await closes(SLOWED_ROUND_TRIP_FRAMES + REDRAWN_FRAMES)).toBeLessThan(0.5);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Where the ship stands, and a boulder in reach of its tools and clear of its hull. */
const BERTH = { x: -60, y: -40 };
const IN_REACH = { x: 100, y: -40 };
/** The one recharge a Hauler's tools share, as the Wiki gives it: 3 seconds. */
const HAULER_RECHARGE_FRAMES = 3 * 60;

test('A Hauler on a slow connection sees every shot start the recharge at once and only ever close it, straight after letting a rock go as well, sees none start when a press finds no rock or calls the line back, and gets the tool back when the server never fired it', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 34);
  const { keyboard } = pilot.page;
  const frames = new Frames([pilot.page], game, PICTURE);
  const shown = () => toolButton(pilot.page);
  /** The frames of `rechargeOf`'s shot the ring has closed over, or null with the tool ready. */
  const run = (charge: number) => (charge < 1 ? charge * HAULER_RECHARGE_FRAMES : null);
  /**
   * Plays `count` frames after a press. While the button names `tool`, and not what a line or its
   * cargo makes of it, the ring has closed over just the frames since the shot.
   */
  const rechargesSinceShot = async (tool: string, since: number, count: number) => {
    let read = 0;
    let last = 0;
    for (let frame = since; frame < since + count; frame += PICTURE) {
      await frames.play(PICTURE);
      const button = await shown();
      const closed = run(button.charge);
      if (button.tool !== tool || (closed === null && frame < REDRAWN_FRAMES)) {
        continue;
      }
      expect(closed).not.toBeNull();
      expect(Math.abs((closed ?? 0) - frame)).toBeLessThan(REDRAWN_FRAMES);
      expect(closed).toBeGreaterThanOrEqual(last);
      last = closed ?? 0;
      read++;
    }
    return read;
  };
  const ready = async (tool: string) => {
    await frames.play(ROUND_TRIP_FRAMES + REDRAWN_FRAMES);
    expect(await shown()).toEqual({ tool, charge: 1 });
  };
  /** Plays on from `since` frames after a shot until the server's answer names `tool`. */
  const answersWith = async (tool: string, since: number) => {
    let frame = since;
    while ((await shown()).tool !== tool) {
      expect(frame).toBeLessThan(ROUND_TRIP_FRAMES + REDRAWN_FRAMES);
      frame += PICTURE;
      await frames.play(PICTURE);
    }
    return frame;
  };
  try {
    await frames.act(() => joinAs(pilot.page, 'Ada', 'hauler'));
    const id = await pilot.seen.pilotId();
    game.salvage(id, 'resource_tap');
    // The brake stays on, so the ship holds still beside whatever the scene leaves there.
    await frames.act(() => keyboard.down('KeyS'));
    game.place(id, BERTH);
    game.leaveBouldersAt();
    await delayGameSockets(pilot.page, ONE_WAY_MS);
    await ready('TOW CABLE');

    // The line leaves; the ring starts before the server's answer puts the line in the pilot's
    // hands, and calling it back leaves the ring where the shot's own recharge has it.
    await frames.act(() => keyboard.press('KeyE'));
    expect(await rechargesSinceShot('TOW CABLE', 0, REDRAWN_FRAMES)).toBeGreaterThan(0);
    let since = await answersWith('RECALL LINE', REDRAWN_FRAMES);
    await frames.act(() => keyboard.press('KeyE'));
    const answered = ROUND_TRIP_FRAMES + REDRAWN_FRAMES;
    expect(await rechargesSinceShot('TOW CABLE', since, answered)).toBeGreaterThan(0);
    game.recharge(id);
    await ready('TOW CABLE');

    // With no rock in reach the tap takes hold of nothing and spends nothing.
    await frames.act(() => keyboard.press('Digit2'));
    await ready('RESOURCE TAP');
    await frames.act(() => keyboard.press('KeyE'));
    for (let frame = 0; frame < answered; frame += PICTURE) {
      await frames.play(PICTURE);
      expect(await shown()).toEqual({ tool: 'RESOURCE TAP', charge: 1 });
    }

    // Beside a rock it does.
    game.leaveBouldersAt(IN_REACH);
    await ready('RESOURCE TAP');
    await frames.act(() => keyboard.press('KeyE'));
    expect(await rechargesSinceShot('RESOURCE TAP', 0, REDRAWN_FRAMES)).toBeGreaterThan(0);
    await answersWith('RELEASE ROCK', REDRAWN_FRAMES);
    game.recharge(id);
    await ready('RELEASE ROCK');

    // The rock is let go at once, and the next shot, fired before the server has heard of that,
    // starts the ring as any other does. Letting go again is no shot, and starts no second one.
    await frames.act(() => keyboard.press('KeyE'));
    await frames.play(REDRAWN_FRAMES);
    expect(await shown()).toEqual({ tool: 'RESOURCE TAP', charge: 1 });
    await frames.act(() => keyboard.press('KeyE'));
    expect(await rechargesSinceShot('RESOURCE TAP', 0, REDRAWN_FRAMES)).toBeGreaterThan(0);
    since = await answersWith('RELEASE ROCK', REDRAWN_FRAMES);
    await frames.act(() => keyboard.press('KeyE'));
    expect(await rechargesSinceShot('RESOURCE TAP', since, answered)).toBeGreaterThan(0);
    game.recharge(id);
    await ready('RESOURCE TAP');

    // The boulder is gone before the shot arrives, so the server fires nothing.
    await frames.act(() => keyboard.press('KeyE'));
    game.leaveBouldersAt();
    await frames.until(async () => (await shown()).charge < 1, 'the ring opens', REDRAWN_FRAMES);
    await ready('RESOURCE TAP');
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Frames between a shot and the wheel: less than an answer takes, more than the button's redraw. */
const WHEEL_FRAMES = 6;

test('A Hauler on a slow connection who wheels to another tool straight after a shot never sees the line or the cargo they left behind come back', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 35);
  const { keyboard } = pilot.page;
  const frames = new Frames([pilot.page], game, PICTURE);
  /** From the switch until well after the server's answer to it, the button is the new tool's own. */
  const staysOn = async (tool: string) => {
    await frames.until(
      async () => (await toolButton(pilot.page)).tool === tool,
      `the button names ${tool}`,
      REDRAWN_FRAMES
    );
    for (let frame = 0; frame < ROUND_TRIP_FRAMES + REDRAWN_FRAMES; frame += PICTURE) {
      await frames.play(PICTURE);
      const { tool: named, charge } = await toolButton(pilot.page);
      expect(named).toBe(tool);
      expect(charge).toBeLessThan(1);
    }
  };
  try {
    await frames.act(() => joinAs(pilot.page, 'Ada', 'hauler'));
    const id = await pilot.seen.pilotId();
    game.salvage(id, 'resource_tap');
    await frames.act(() => keyboard.down('KeyS'));
    game.place(id, BERTH);
    game.leaveBouldersAt(IN_REACH);
    await delayGameSockets(pilot.page, ONE_WAY_MS);
    await frames.play(ROUND_TRIP_FRAMES);

    // The server fires the line, and hears of the wheel to the tap only a few frames later.
    await frames.act(() => keyboard.press('KeyE'));
    await frames.play(WHEEL_FRAMES);
    await frames.act(() => keyboard.press('Digit2'));
    await staysOn('RESOURCE TAP');

    // The tap takes hold of the boulder the same way, and the pilot is back on Tow Cable by then.
    game.recharge(id);
    await frames.play(ROUND_TRIP_FRAMES);
    await frames.act(() => keyboard.press('KeyE'));
    await frames.play(WHEEL_FRAMES);
    await frames.act(() => keyboard.press('Digit1'));
    await staysOn('TOW CABLE');
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Frames for the line to reach the boulder, and for the prompt to follow what the cable does. */
const CAUGHT_FRAMES = 60;
/** Frames for a tap to let the rock go: a rock still on the cable stays on it for longer. */
const LET_GO_FRAMES = 40;
/** Let go beside the hearth, the rock is a delivery, and its payout has the moment first. */
const PAID_FRAMES = 6 * 60;

test('A Hauler at Town Square is offered the way in, not while a rock is on their cable, and again once they let it go', async ({
  game,
  browser,
}) => {
  const { context, page, seen, errors } = await openGame(browser, game, 'half-desktop', 37);
  const { keyboard } = page;
  const frames = new Frames([page], game, PICTURE);
  const enter = page.locator('#furnace-travel-prompt');
  try {
    await frames.act(() => joinAs(page, 'Ada', 'hauler'));
    const id = await seen.pilotId();
    await frames.act(() => keyboard.down('KeyS'));
    game.place(id, BERTH);
    game.leaveBouldersAt(IN_REACH);
    await frames.until(() => enter.isVisible(), 'the way in is offered', CAUGHT_FRAMES);

    await frames.act(() => keyboard.press('KeyE'));
    await frames.until(async () => !(await enter.isVisible()), 'the way in waits', CAUGHT_FRAMES);
    expect((await toolButton(page)).tool).toBe('RELEASE ROCK');
    await frames.act(() => keyboard.press('KeyE'));
    await frames.until(() => enter.isVisible(), 'the way in is offered again', PAID_FRAMES);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a desktop can read the whole furnace travel sheet without scrolling it', async ({
  game,
  browser,
}) => {
  const { context, page, seen, errors } = await openGame(browser, game, 'desktop', 39);
  const frames = new Frames([page], game);
  const enter = page.locator('#furnace-travel-prompt');
  const sheet = page.getByRole('dialog');
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    await frames.act(() => page.keyboard.down('KeyS'));
    game.place(await seen.pilotId(), BERTH);
    await frames.until(() => enter.isVisible(), 'the way in is offered', CAUGHT_FRAMES);
    await frames.act(() => enter.click());
    await frames.act(() => sheet.getByRole('button', { name: 'Fast Travel' }).click());
    await sheet.getByRole('heading', { name: 'Destination map' }).waitFor();
    const hidden = await sheet
      .locator('.town-panel')
      .evaluate(({ parentElement: box }) => (box ? box.scrollHeight - box.clientHeight : null));
    expect(hidden).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A Hauler on a phone with a rock on the cable reads Release on the tool pad, and one tap there lets the rock go', async ({
  game,
  browser,
}) => {
  const { context, page, seen, errors } = await openGame(browser, game, 'phone', 38);
  const frames = new Frames([page], game);
  const pad = page.locator('#equipment-chip');
  const says = (word: string) => pad.getByText(word, { exact: true }).isVisible();
  try {
    await frames.act(() => joinAs(page, 'Ada', 'hauler'));
    const id = await seen.pilotId();
    await frames.act(() => page.keyboard.down('KeyS'));
    game.place(id, BERTH);
    game.leaveBouldersAt(IN_REACH);
    await frames.play(CAUGHT_FRAMES);
    expect(await says('Tow')).toBe(true);

    await frames.act(() => page.keyboard.press('KeyE'));
    await frames.until(() => says('Release'), 'the pad offers to let the rock go', CAUGHT_FRAMES);
    expect(await pad.getAttribute('aria-label')).toBe('Release rock');

    await frames.act(() => pad.tap());
    await frames.until(() => says('Tow'), 'the rock is off the cable', LET_GO_FRAMES);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
