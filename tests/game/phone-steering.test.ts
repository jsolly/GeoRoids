import { expect } from 'vitest';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { Fingers, joinAs, noseOff, openGame } from './game.helpers';

/** Level floor far from the Town Square and everything built there. */
const FAR_FLOOR = { x: -8_150, y: 8_950 };
/** Open sky a little short of a contour line the ship heads for. */
const SHORT_OF_A_LINE = { x: 700, y: 300 };
/** Over the hearth's intake in the Town Square, where a ship with ore stops to unload. */
const ON_THE_INTAKE = { x: -100, y: 0 };
/** On the way to that intake, for a ship heading east: far enough to arrive at cruise. */
const SHORT_OF_THE_INTAKE = { x: -350, y: 0 };
/** Ore the furnace takes about two seconds to unload: long enough for a ship that left to be gone. */
const ORE = 250;
/** Ore it takes many seconds to unload. */
const MUCH_ORE = 1_500;
/** Moves in a thumb's slow swing of a quarter circle. */
const SWING_MOVES = 6;
const ONE_SECOND = 60;
/** The phone's pads are redrawn ten times a second; this shows what a tap did. */
const PAD_FRAMES = 12;
/** How near the nose comes to where the thumb points, in radians: about half a degree. */
const POINTS_THERE = 0.01;
/** As near while the ship flies, when the camera leads it and the ground bends its course. */
const FLIES_THERE = 0.05;
/** A turn no pilot could miss, in radians: a quarter of a circle. */
const QUARTER_TURN = Math.PI / 2;

test('A pilot can hold Brake on a phone and turn all the way to where a still thumb points', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 51);
  const { page } = pilot;
  // A device that draws 30 pictures a second: seconds of flight are a lot to draw.
  const frames = new Frames([page], game, 2);
  try {
    await frames.act(() => joinAs(page, 'Ada', 'hauler'));
    game.leaveBouldersAt();
    game.place(await pilot.seen.pilotId(), FAR_FLOOR);
    await frames.play(3 * ONE_SECOND);
    const fingers = await Fingers.on(page, frames);

    // Behind the ship and to its left: it flies due east.
    const thumb = { x: 130, y: 330 };
    expect(await noseOff(page, thumb)).toBeGreaterThan(QUARTER_TURN);
    await fingers.press('steering thumb', thumb);
    await fingers.hold('braking thumb', page.locator('.touch-brake'));
    await frames.play(3 * ONE_SECOND);

    expect(await noseOff(page, thumb)).toBeLessThan(POINTS_THERE);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

test('A pilot can ride a line with a thumb down and steer with it again once they let go', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 52);
  const { page } = pilot;
  const frames = new Frames([page], game);
  const lock = page.locator('#touch-contour-lock');
  const locked = async () => (await lock.getAttribute('aria-pressed')) === 'true';
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    game.leaveBouldersAt();
    game.place(await pilot.seen.pilotId(), SHORT_OF_A_LINE);
    const fingers = await Fingers.on(page, frames);
    // Straight ahead, where the ship is going: due east.
    const thumb = { x: 300, y: 422 };
    await fingers.press('steering thumb', thumb);
    await frames.until(async () => !(await lock.isEnabled()), 'no line is near', ONE_SECOND);
    await frames.until(() => lock.isEnabled(), 'the pad offers the line ahead', 2 * ONE_SECOND);

    await fingers.tap('other thumb', lock);
    await frames.until(locked, 'the lock catches the line', ONE_SECOND);
    await frames.play(ONE_SECOND);
    expect(await locked()).toBe(true);
    expect(await noseOff(page, thumb)).toBeGreaterThan(QUARTER_TURN / 2);

    await fingers.tap('other thumb', lock);
    await frames.play(PAD_FRAMES);
    expect(await locked()).toBe(false);
    await frames.play(ONE_SECOND);
    expect(await noseOff(page, thumb)).toBeLessThan(FLIES_THERE);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

test('A pilot can unload at a furnace in mid-turn, then fly where the same thumb points', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 53);
  const { page } = pilot;
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Ada', 'hauler'));
    const id = await pilot.seen.pilotId();
    game.leaveBouldersAt();
    game.place(id, FAR_FLOOR);
    await frames.play(ONE_SECOND);
    const fingers = await Fingers.on(page, frames);
    const thumb = { x: 110, y: 340 };
    game.load(id, ORE);
    game.place(id, ON_THE_INTAKE);
    await fingers.press('steering thumb', thumb);

    await frames.play(PAD_FRAMES);
    const stoppedAt = await noseOff(page, thumb);
    expect(stoppedAt).toBeGreaterThan(QUARTER_TURN / 2);
    await frames.play(ONE_SECOND);
    expect(game.hold(id)).toBeGreaterThan(0);
    expect(await noseOff(page, thumb)).toBe(stoppedAt);
    await frames.until(() => game.hold(id) === 0, 'the furnace takes all the ore', 5 * ONE_SECOND);
    await frames.play(ONE_SECOND);
    expect(await noseOff(page, thumb)).toBeLessThan(FLIES_THERE);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

test('A pilot can swing a thumb they never lifted to leave a furnace with ore aboard', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 54);
  const { page } = pilot;
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    const id = await pilot.seen.pilotId();
    game.leaveBouldersAt();
    game.load(id, MUCH_ORE);
    game.place(id, SHORT_OF_THE_INTAKE);
    await frames.play(ONE_SECOND / 2);
    const fingers = await Fingers.on(page, frames);
    // A little ahead of a ship flying east. The view swings back over it as it stops, and brings it
    // almost under the thumb.
    await fingers.press('thumb', { x: 220, y: 422 });
    const unloading = () => game.hold(id) < MUCH_ORE;
    await frames.until(unloading, 'the ship stops and unloads', 5 * ONE_SECOND);

    // Out from the ship, then round to its left in small moves.
    const swung = (angle: number) => ({
      x: 195 + 140 * Math.cos(angle),
      y: 422 - 140 * Math.sin(angle),
    });
    const left = swung(QUARTER_TURN);
    expect(await noseOff(page, left)).toBeGreaterThan(QUARTER_TURN / 2);
    for (let move = 0; move <= SWING_MOVES; move++) {
      await fingers.drag('thumb', swung((move / SWING_MOVES) * QUARTER_TURN));
      await frames.play(6);
    }
    await frames.play(ONE_SECOND / 2);
    const aboard = game.hold(id);
    expect(aboard).toBeGreaterThan(0);
    expect(await noseOff(page, left)).toBeLessThan(FLIES_THERE);
    await frames.play(ONE_SECOND / 2);
    expect(game.hold(id)).toBe(aboard);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});
