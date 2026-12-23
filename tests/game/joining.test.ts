import { expect } from 'vitest';
import {
  playfield,
  startScreen,
  universeMapControls,
} from '../../scripts/ci-browser-sanity-controls';
import { GAME_TICK_MS } from '../../shared/gameClock';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { crewmateOverWire, joinAs, openGame, reportedHolds } from './game.helpers';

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

test('A pilot who opens the title while a partner is flying sees one pilot flying now before they enter', async ({
  game,
  browser,
}) => {
  const partner = await crewmateOverWire(game, 'Lyra');
  const { context, page, errors } = await openGame(browser, game, 'desktop', 5);
  try {
    await page.getByRole('heading', { name: '1 pilot flying now' }).waitFor();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await partner.wire.close();
  }
});

/** A small phone on its side, and one held upright with its keyboard open. */
const SHORT_SCREENS = [
  { width: 740, height: 360 },
  { width: 360, height: 380 },
] as const;

test('A pilot on a small phone, turned sideways or typing with the keyboard open, sees the name field and Enter Universe without scrolling', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 6);
  try {
    const start = startScreen(page);
    for (const screen of SHORT_SCREENS) {
      await page.setViewportSize(screen);
      for (const control of [start.pilotName, start.join]) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box?.y).toBeGreaterThanOrEqual(0);
        expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(screen.height);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(screen.width);
      }
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** Half a second of play. */
const HALF_SECOND = 30;
/**
 * The most frames a launch watched to the end can take: its 3.9 s from the press to the landing
 * (`LAUNCH_DONE` in `src/rendering/stage/stageScene.ts`) and the brief hand-over to play's own
 * hull is about 244, with room to spare.
 */
const LAUNCH_FRAMES = 320;

test('A phone pilot who watches the whole launch is held still and out of harm until they first tap after the landing, and then flies', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 3);
  const frames = new Frames([pilot.page], game);
  const stage = pilot.page.locator('#title-stage');
  try {
    const start = startScreen(pilot.page);
    await start.pilotName.fill('Juno');
    await frames.act(() => start.join.click());
    await playfield(pilot.page).waitFor({ state: 'visible' });

    // Half a second in, the launch is still flying the ship in over play, and every pose the
    // page has sent asks the server to hold the hull still and out of collisions.
    await frames.play(HALF_SECOND);
    expect(await stage.isVisible()).toBe(true);
    const flying = await reportedHolds(pilot.page);
    expect(flying.length).toBeGreaterThan(0);
    expect(flying.every((held) => held)).toBe(true);

    // The ship lands where play draws it and the stage hands over to play's own hull. The pilot
    // has not touched the screen yet, so the hull stays parked and out of harm.
    await frames.until(
      async () => !(await stage.isVisible()),
      'the launch lands and hands over to play',
      LAUNCH_FRAMES
    );
    await frames.play(HALF_SECOND);
    const parked = await reportedHolds(pilot.page);
    expect(parked.at(-1)).toBe(true);

    // The pilot's first tap, on open space, lets the hull go, and the server's spawn blink
    // covers their first moments in control.
    await frames.act(() => pilot.page.touchscreen.tap(80, 300));
    await frames.play(HALF_SECOND);
    const flown = (await reportedHolds(pilot.page)).slice(parked.length);
    expect(flown.length).toBeGreaterThan(0);
    expect(flown.some((held) => held)).toBe(false);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Frames the map may take to open or close on its key. */
const MAP_FRAMES = 6;

test('A pilot who plays with Motion off and touches nothing after joining stays parked and unhurt as a boulder drifts into them, and flies clear from their first flight key', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'desktop', 5);
  const frames = new Frames([pilot.page], game);
  try {
    const start = startScreen(pilot.page);
    await pilot.page.locator('#preference-motion').click();
    await start.pilotName.fill('Vera');
    await frames.act(() => start.join.click());
    // With Motion off no launch plays: the pilot is in play at once.
    await playfield(pilot.page).waitFor({ state: 'visible' });
    expect(await pilot.page.locator('#title-stage').isVisible()).toBe(false);
    const id = await pilot.seen.pilotId();
    const seen = async () => {
      await pilot.seen.refresh();
      const pose = pilot.seen.poses.get(id);
      if (!pose) {
        throw new Error(`The page was sent no pose for ${id}`);
      }
      return pose;
    };
    const joined = await seen();

    // The pilot reads the screen; their spawn shield runs out, and a boulder arrives.
    await frames.play(game.driftRockThrough(id));
    const parked = await seen();
    expect(parked.hull).toBe(1);
    expect(parked.position).toEqual(joined.position);
    const holds = await reportedHolds(pilot.page);
    expect(holds.length).toBeGreaterThan(0);
    expect(holds.every((held) => held)).toBe(true);

    // They switch to another window and back, then look at the map. Neither flies the ship, so it
    // stays parked and out of harm.
    await frames.act(() => pilot.page.keyboard.press('Alt+Tab'));
    const map = universeMapControls(pilot.page).map;
    await frames.act(() => pilot.page.keyboard.press('KeyM'));
    await frames.play(MAP_FRAMES);
    expect(await map.isVisible()).toBe(true);
    await frames.act(() => pilot.page.keyboard.press('Escape'));
    await frames.play(MAP_FRAMES);
    expect(await map.isVisible()).toBe(false);
    expect((await reportedHolds(pilot.page)).every((held) => held)).toBe(true);
    expect((await seen()).position).toEqual(joined.position);

    // Their first flight key hands them the ship, under a fresh shield, and they fly clear.
    await frames.act(() => pilot.page.keyboard.press('KeyD'));
    await frames.play(HALF_SECOND);
    const flying = await seen();
    expect(flying.hull).toBe(1);
    expect(flying.position).not.toEqual(parked.position);
    expect((await reportedHolds(pilot.page)).at(-1)).toBe(false);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Frames the debug HUD may take to show the pilot id the join answer named. */
const DEBUG_HUD_FRAMES = 30;

test('A tester on the debug page can enter the universe and read the pilot id the server gave them', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'desktop', 4, {
    route: '/debug',
  });
  const frames = new Frames([page], game);
  try {
    await page.locator('#debug-identity').waitFor();
    expect(await page.locator('#debug-session-id').inputValue()).not.toBe('');

    await joinAs(page, 'Linus');
    const id = await seen.pilotId();
    expect(id).toBe('pilot-1');
    await frames.until(
      async () => (await page.locator('#debug-hud-player-id').textContent()) === id,
      'the debug HUD shows the pilot id the server gave',
      DEBUG_HUD_FRAMES
    );
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
