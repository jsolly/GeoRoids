import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  drawnFlight,
  headingSteps,
  joinAs,
  latestFlownTick,
  openGame,
  reportedHeadings,
  stopPainting,
} from './game.helpers';

/** Half a second of flight. */
const HALF_SECOND = 30;
/** Frames for the action bar to show what the ship did. */
const SHOWN_FRAMES = 6;
/** Longer than a cruising pilot takes to come within reach of a contour line from this start. */
const NEXT_LINE_FRAMES = 600;
/** Two thirds of a second without a repaint: a busy machine, or a long screenshot. */
const STALL_FRAMES = 40;
/** Three seconds without one: longer than the page makes up, so it drops steps it never flew. */
const HANG_FRAMES = 180;

test('A pilot’s ship turns on the very frame the key goes down, by the same amount every frame, and is drawn exactly where it flies', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'desktop', 7);
  const frames = new Frames([pilot.page], game);
  try {
    await frames.act(() => joinAs(pilot.page, 'Pilot'));
    await frames.play(HALF_SECOND);
    await drawnFlight(pilot.page, true);

    // Hold the right arrow for half a second, then let go and fly on.
    const pressedFrom = (await reportedHeadings(pilot.page)).length - 1;
    await frames.act(async () => {
      await playfield(pilot.page).focus();
      await pilot.page.keyboard.down('ArrowRight');
    });
    await frames.play(1);
    // The first pose reported after the key went down already shows the turn: nothing waits
    // for a smoothing filter to catch up.
    const first = headingSteps((await reportedHeadings(pilot.page)).slice(pressedFrom));
    expect(first.some((step) => step < 0)).toBe(true);
    await frames.play(HALF_SECOND - 1);
    await frames.act(() => pilot.page.keyboard.up('ArrowRight'));
    await frames.play(HALF_SECOND);

    // Every reported turn is a whole number of frames at one rate: an eased heading would
    // start with smaller steps and trail off after the key came up.
    const steps = headingSteps((await reportedHeadings(pilot.page)).slice(pressedFrom));
    const turning = steps.filter((step) => step !== 0);
    const perFrame = Math.max(...turning);
    expect(perFrame).toBeLessThan(0);
    for (const step of turning) {
      expect(Math.abs(step / perFrame - Math.round(step / perFrame))).toBeLessThan(1e-9);
    }
    expect(Math.round(turning.reduce((sum, step) => sum + step, 0) / perFrame)).toBe(HALF_SECOND);

    // The drawn hull moved exactly as its velocity carried it on every repaint, and nothing
    // eased it toward a server correction.
    const drawn = await drawnFlight(pilot.page);
    expect(drawn.renders).toBeGreaterThan(HALF_SECOND);
    expect(drawn.maxDrawnDeviationPx).toBeLessThan(1e-6);
    expect([drawn.hardCorrections, drawn.blendedCorrections]).toEqual([0, 0]);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

test('A cruising pilot whose page stops painting for a moment keeps their ship and flies on from where they were', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'desktop', 7);
  const frames = new Frames([pilot.page], game);
  try {
    await frames.act(() => joinAs(pilot.page, 'Pilot'));
    const id = await pilot.seen.pilotId();
    // The ship cruises forward by itself; a second and a half brings it to speed.
    await frames.play(3 * HALF_SECOND);
    await drawnFlight(pilot.page, true);
    await pilot.seen.refresh();
    const before = pilot.seen.poses.get(id);

    const paintAgain = await stopPainting(pilot.page);
    await frames.play(STALL_FRAMES);
    await paintAgain();
    await frames.play(HALF_SECOND);

    await pilot.seen.refresh();
    const after = pilot.seen.poses.get(id);
    expect(before && after).toBeDefined();
    // The server never took the ship back, so nothing the pilot saw was put right by a jump.
    expect(after?.takeovers).toBe(before?.takeovers);
    expect((await drawnFlight(pilot.page)).hardCorrections).toBe(0);
    // It flew on: the server shows it further along.
    expect(
      Math.hypot(
        (after?.position.x ?? 0) - (before?.position.x ?? 0),
        (after?.position.y ?? 0) - (before?.position.y ?? 0)
      )
    ).toBeGreaterThan(STALL_FRAMES);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

test('A pilot whose page hangs for three seconds flies on in step with the world from the next frame', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'desktop', 7);
  const frames = new Frames([pilot.page], game);
  /** How far ahead of the server's latest frame the ship is flown. */
  const lead = async () => {
    await pilot.seen.refresh();
    return (await latestFlownTick(pilot.page)) - pilot.seen.tick;
  };
  try {
    await frames.act(() => joinAs(pilot.page, 'Pilot'));
    await frames.play(HALF_SECOND);
    const before = await lead();

    const paintAgain = await stopPainting(pilot.page);
    await frames.play(HANG_FRAMES);
    await paintAgain();
    await frames.play(4);

    expect(Math.abs((await lead()) - before)).toBeLessThanOrEqual(2);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

test('A desktop pilot can see on the action bar when a contour is in reach, catch it with Shift and let it go again', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'desktop', 7);
  const frames = new Frames([pilot.page], game);
  const lock = pilot.page.locator('#touch-contour-lock');
  const shown = async () => ({
    reads: ((await lock.textContent()) ?? '').replace(/\s+/gu, ' ').trim(),
    ready: await lock.isEnabled(),
    held: (await lock.getAttribute('aria-pressed')) === 'true',
  });
  try {
    await frames.act(() => joinAs(pilot.page, 'Pilot'));
    await playfield(pilot.page).focus();
    let flown = 0;
    while (!(await lock.isEnabled()) && flown < NEXT_LINE_FRAMES) {
      await frames.play(1);
      flown += 1;
    }
    expect(await shown()).toEqual({ reads: 'CONTOUR LOCKSHIFT', ready: true, held: false });

    await frames.act(() => pilot.page.keyboard.press('Shift'));
    await frames.play(SHOWN_FRAMES);
    expect(await shown()).toEqual({ reads: 'RELEASE LOCKSHIFT', ready: true, held: true });

    await frames.act(() => pilot.page.keyboard.press('Shift'));
    await frames.play(SHOWN_FRAMES);
    expect((await shown()).held).toBe(false);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});
