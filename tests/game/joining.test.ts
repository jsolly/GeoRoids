import type { Page } from 'playwright';
import { expect } from 'vitest';
import {
  openUniverseMap,
  playfield,
  startScreen,
  universeMapControls,
} from '../../scripts/ci-browser-sanity-controls';
import { GAME_TICK_MS } from '../../shared/gameClock';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import {
  collectErrors,
  Frames,
  heldPage,
  newVisitor,
  sentOnGameSockets,
  waitForIslands,
} from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  apart,
  boxOf,
  crewmateOverWire,
  GAME_QUERY,
  joinAs,
  openGame,
  reportedHeadings,
  reportedHolds,
  runUntilVisible,
  type Seen,
  titleShipDrawn,
  toolButton,
  within,
} from './game.helpers';

/** The frames the server holds a closed pilot's place for: the 2000 ms reconnect grace. */
const GRACE_FRAMES = Math.round(PLAYER_MOTION.reconnectGraceMs / GAME_TICK_MS);

/** Turns Motion off on the title, so Enter Universe plays no launch. */
async function turnMotionOff(page: Page): Promise<void> {
  const motion = page.locator('#preference-motion');
  if (!(await motion.isVisible())) {
    // A phone keeps the title's settings behind one key.
    await page.locator('#open-settings').click();
  }
  await motion.click();
}

/** Joins with Motion off, so no launch plays: the pilot is in play at once and touches nothing. */
async function joinParked(page: Page, frames: Frames, name: string): Promise<void> {
  const start = startScreen(page);
  await turnMotionOff(page);
  await start.pilotName.fill(name);
  await frames.act(() => start.join.click());
  await playfield(page).waitFor({ state: 'visible' });
}

/** The newest pose the server sent this page for pilot `id`. */
async function poseOf(seen: Seen, id: string) {
  await seen.refresh();
  const pose = seen.poses.get(id);
  if (!pose) {
    throw new Error(`The page was sent no pose for ${id}`);
  }
  return pose;
}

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

test('A pilot on a phone can put the title settings away with Escape, or by tapping anything outside them, and a tap on a setting keeps them open', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 1);
  const key = page.locator('#open-settings');
  const sheet = page.locator('#title-settings');
  const music = page.locator('#preference-music');
  try {
    await startScreen(page).title.waitFor();
    expect(await sheet.isVisible()).toBe(false);

    await key.tap();
    await sheet.waitFor({ state: 'visible' });
    const before = await music.getAttribute('aria-checked');
    await music.tap();
    expect(await music.getAttribute('aria-checked')).not.toBe(before);
    expect(await sheet.isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    expect(await key.evaluate((element) => element === document.activeElement)).toBe(true);

    await key.tap();
    await sheet.waitFor({ state: 'visible' });
    await page.locator('label[for="ship-hauler"]').tap();
    await sheet.waitFor({ state: 'hidden' });
    expect(await page.locator('#ship-hauler').getAttribute('aria-checked')).toBe('true');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** A flat spot in Town Square, further from every contour than a ship can catch one. */
const OPEN_FLOOR = { x: -60, y: -40 };
/** Frames for the server to place a ship, the page to hear of it and the buttons to redraw. */
const PLACED_FRAMES = 20;

test.for([
  { device: 'phone', control: 'the Lock pad' },
  { device: 'desktop', control: 'Shift' },
] as const)(
  'A new pilot on a $device can lock a contour as their first move with $control, and with none in reach their ship stays parked',
  async ({ device, control }, { game, browser }) => {
    const pilot = await openGame(browser, game, device, 2);
    const { page } = pilot;
    const frames = new Frames([page], game);
    const touchControls = page.locator('#touch-controls');
    const pad = page.locator('#touch-contour-lock');
    /** What the Lock pad, or the desktop bar's Contour Lock button, says it would do. */
    const says = () => pad.getAttribute('title');
    const press = async () => {
      if (control === 'Shift') {
        await frames.act(() => page.keyboard.press('Shift'));
      } else {
        const box = await pad.boundingBox();
        if (!box) {
          throw new Error('The Lock pad is not drawn');
        }
        await frames.act(() => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2));
      }
    };
    const parked = async () => (await reportedHolds(page)).at(-1);
    try {
      expect(await touchControls.isVisible()).toBe(false);
      await joinParked(page, frames, 'Grace');
      const id = await pilot.seen.pilotId();
      const arrival = (await poseOf(pilot.seen, id)).position;
      if (device === 'phone') {
        await touchControls.waitFor();
        expect(await touchControls.getAttribute('class')).toContain('is-touch');
      }

      game.place(id, OPEN_FLOOR);
      await frames.play(PLACED_FRAMES);
      expect(await says()).toBe('Contour Lock unavailable: approach a contour');
      await press();
      await frames.play(PLACED_FRAMES);
      expect(await parked()).toBe(true);
      expect((await poseOf(pilot.seen, id)).position).toEqual(OPEN_FLOOR);

      // Every place on the town ring, where new pilots arrive, has a contour in reach.
      game.place(id, arrival);
      await frames.play(PLACED_FRAMES);
      expect(await says()).toBe('Contour Lock: lock onto the nearest contour');
      expect(await parked()).toBe(true);
      await press();
      await frames.until(
        async () => (await says()) === 'Release lock',
        'the ship locks on',
        PLACED_FRAMES
      );
      expect(await parked()).toBe(false);

      game.wreck(id);
      await frames.until(
        async () => (await says()) === 'Contour Lock unavailable while the ship is destroyed',
        'the wrecked ship offers no lock',
        PLACED_FRAMES
      );
      expect(await pilot.seen.decodeFailures()).toEqual([]);
      expect(pilot.errors).toEqual([]);
    } finally {
      await pilot.context.close();
    }
  }
);

test.for(['desktop', 'phone'] as const)(
  'A pilot on a %s who enters under a name another pilot is flying with reads that the name is taken, changes it and gets in',
  async (device, { game, browser }) => {
    const partner = await crewmateOverWire(game, 'Lyra');
    const { context, page, errors, seen } = await openGame(browser, game, device, 11);
    const { pilotName, join } = startScreen(page);
    const typing = () => pilotName.evaluate((field) => field === document.activeElement);
    try {
      await turnMotionOff(page);
      // Names are one whatever their capitals.
      await pilotName.fill('lyra');
      await join.click();
      const told = page.getByRole('alert').filter({ visible: true });
      await told.waitFor();
      await page.locator('#start-game:enabled').waitFor();
      // The one message on the screen, and it leaves the name and the way in clear.
      expect(await told.allInnerTexts()).toEqual(['A pilot online has that name; pick another.']);
      for (const control of [pilotName, join]) {
        expect(apart(await boxOf(told), await boxOf(control))).toBe(true);
      }
      expect((await game.health()).world.players).toBe(1);

      // A keyboard types straight over the name; a phone's stays down until the pilot taps the name.
      expect(await typing()).toBe(device === 'desktop');
      if (device === 'desktop') {
        await page.keyboard.type('LYRA');
        // The field asks once: the pilot moves on to the ships and stays there.
        await page.locator('label[for="ship-hauler"]').click();
        await page.locator('#ship-hauler[aria-checked="true"]').waitFor();
        expect(await typing()).toBe(false);
        // Refused again, it asks again.
        await join.click();
        await page.waitForFunction(() => document.activeElement?.id === 'playerNameInput');
        await page.keyboard.type('Vega');
      } else {
        await pilotName.fill('Vega');
      }
      expect(await pilotName.inputValue()).toBe('Vega');
      await join.click();
      await playfield(page).waitFor({ state: 'visible' });
      expect(await seen.pilotId()).not.toBe(partner.id);
      expect((await game.health()).world.players).toBe(2);
      expect(await told.count()).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      await partner.wire.close();
    }
  }
);

test.for(['phone', 'phone on its side'] as const)(
  'A pilot on a %s whose pilot flies on in another tab reads so on the title, clear of the logo, and can take it back',
  async (device, { game, browser }) => {
    const first = await openGame(browser, game, device, 12);
    try {
      await new Frames([first.page], game).act(() => joinAs(first.page, 'Ada'));
      const second = await heldPage(first.context, 13);
      const errors = collectErrors(second);
      await second.goto(`${game.origin}/${GAME_QUERY}`);
      await waitForIslands(second);
      await joinAs(second, 'Ada');

      const told = first.page.locator('#network-status-banner');
      await told.waitFor();
      expect(await told.innerText()).toContain('Your pilot is playing in another tab.');
      const { pilotName, join } = startScreen(first.page);
      for (const part of [first.page.locator('#title-brand'), pilotName, join]) {
        expect(apart(await boxOf(told), await boxOf(part))).toBe(true);
      }
      await told.getByRole('button', { name: 'Play here' }).click();
      await playfield(first.page).waitFor({ state: 'visible' });
      expect([...first.errors, ...errors]).toEqual([]);
    } finally {
      await first.context.close();
    }
  }
);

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

test('A pilot who opens the title on a phone while a partner is flying reads the tagline, and who is out there on the invite key, upright and sideways', async ({
  game,
  browser,
}) => {
  const partner = await crewmateOverWire(game, 'Lyra');
  const { context, page, errors } = await openGame(browser, game, 'phone', 10);
  try {
    const flying = page.getByRole('heading', { name: '1 pilot flying now' });
    await flying.waitFor();
    expect(await page.getByText('Two pilots against the world').isVisible()).toBe(true);
    const invite = page.getByRole('button', { name: 'Copy invite link' });
    expect(within(await boxOf(flying), await boxOf(invite))).toBe(true);
    // The same phone, turned on its side.
    await page.setViewportSize({ width: 844, height: 390 });
    expect(within(await boxOf(flying), await boxOf(invite))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await partner.wire.close();
  }
});

/** World frames to each picture: the page draws 20 a second, for the Canvas twin’s lit ship is dear to draw. */
const TURNING_PICTURE = 3;
/** A second on a title whose ships are still loading. */
const LOADING_FRAMES = 60;
/** Two seconds at rest: the title's lens has swung well off its best side. */
const SWUNG_FRAMES = 120;
/** A second after the hand lets go. */
const LET_GO_FRAMES = 60;

test('A pilot is offered the ship to turn only once it is there, and a second after they let go the shot is home, with the partner’s name clear of the logo', async ({
  game,
  browser,
}) => {
  const context = await newVisitor(browser, 'desktop');
  const { promise: arrives, resolve: arrive } = Promise.withResolvers<void>();
  await context.route('**/*.bin', async (route) => {
    await arrives;
    await route.continue();
  });
  try {
    const page = await heldPage(context, 11);
    const errors = collectErrors(page);
    await page.goto(`${game.origin}/${GAME_QUERY}`);
    await waitForIslands(page);
    const frames = new Frames([page], game, TURNING_PICTURE);
    const cue = page.getByText('Drag to turn');
    const tag = page.locator('#title-partner-tag');
    const logo = page.locator('#title-brand');
    await frames.play(LOADING_FRAMES);
    expect(await cue.isVisible()).toBe(false);

    arrive();
    await runUntilVisible(page, cue);
    const home = await boxOf(tag);

    await frames.play(SWUNG_FRAMES);
    const swung = await boxOf(tag);
    expect(Math.abs(swung.x - home.x)).toBeGreaterThan(10);

    const window = await boxOf(page.locator('#title-stage-window'));
    const grip = { x: window.x + window.width / 2, y: window.y + window.height * 0.6 };
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x - 300, grip.y, { steps: 5 });
    await page.mouse.up();
    await frames.play(LET_GO_FRAMES);
    const settled = await boxOf(tag);
    expect(Math.abs(settled.x - home.x)).toBeLessThan(5);
    expect(apart(settled, await boxOf(logo))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    arrive();
    await context.close();
  }
});

/** The four seconds play waits for a ship that is not drawn yet, to within a frame. */
const WAITED_FRAMES = 239;
/** From there past the end of the wait: the ship is drawn 8 ms before it, and up 8 ms after it. */
const LAST_MOMENT_MS = 20;
/** What the ship needs to stand on its pad and lift off once it is drawn. */
const LIFT_OFF_FRAMES = 30;

test('A pilot can type a name and double-click Enter Universe while the title is still being dressed, and a ship drawn just as the wait for it runs out still lifts off', async ({
  game,
  browser,
}) => {
  const context = await newVisitor(browser, 'desktop');
  const { promise: dressed, resolve: dress } = Promise.withResolvers<void>();
  // Everything the title downloads is there; the work of making its ships and cards is not done.
  await context.route('**/stageKit.worker*.js', async (route) => {
    await dressed;
    await route.continue();
  });
  const { promise: clicked, resolve: letIn } = Promise.withResolvers<void>();
  // Play waits for the pilot's own ship, so both clicks land before there is any play to skip to.
  await context.route('**/shipBake.worker*.js', async (route) => {
    await clicked;
    await route.continue();
  });
  try {
    const page = await heldPage(context, 13);
    const errors = collectErrors(page);
    // The worker closes once it has handed the ships over to a launch.
    const { promise: made, resolve: handOver } = Promise.withResolvers<void>();
    page.on('worker', (worker) => {
      if (worker.url().includes('stageKit')) {
        worker.once('close', () => handOver());
      }
    });
    await page.goto(`${game.origin}/${GAME_QUERY}`);
    await waitForIslands(page);
    const frames = new Frames([page], game);
    await frames.play(LOADING_FRAMES);
    const start = startScreen(page);
    const ship = page.locator('#title-stage[data-painted]');
    // The page never stops to do that work itself, so the pilot can type.
    expect(await ship.count()).toBe(0);
    await start.pilotName.pressSequentially('Mira');
    expect(await start.pilotName.inputValue()).toBe('Mira');
    await frames.act(() => start.join.dblclick());
    letIn();
    await playfield(page).waitFor({ state: 'visible' });
    expect((await game.health()).world.players).toBe(1);
    // The second click is the same wish as the first, not a skip.
    expect(await page.locator('#title-stage').getAttribute('hidden')).toBeNull();

    await frames.play(WAITED_FRAMES);
    dress();
    await made;
    await page.clock.runFor(LAST_MOMENT_MS);
    expect(await ship.count()).toBe(0);
    expect(await page.locator('#title-stage').getAttribute('hidden')).toBeNull();
    await frames.until(() => ship.isVisible(), 'the ship lifts off', LIFT_OFF_FRAMES);
    await page.keyboard.press('KeyS');
    await ship.waitFor({ state: 'hidden' });
    await openUniverseMap(page, false);
    expect(errors).toEqual([]);
  } finally {
    letIn();
    dress();
    await context.close();
  }
});

/** Half a second: the join is answered on the first frame or two. */
const JOINED_FRAMES = 30;

test('A pilot with Motion off who enters before their ship is built stays on the title until it is, and then is in play', async ({
  game,
  browser,
}) => {
  const context = await newVisitor(browser, 'desktop');
  const { promise: built, resolve: build } = Promise.withResolvers<void>();
  await context.route('**/shipBake.worker*.js', async (route) => {
    await built;
    await route.continue();
  });
  try {
    const page = await heldPage(context, 14);
    const errors = collectErrors(page);
    await page.goto(`${game.origin}/${GAME_QUERY}`);
    await waitForIslands(page);
    const frames = new Frames([page], game);
    const start = startScreen(page);
    await page.locator('#preference-motion').click();
    await start.pilotName.fill('Mira');
    await frames.act(() => start.pilotName.press('Enter'));
    await frames.play(JOINED_FRAMES);
    // They are in the world, but play would show them no ship.
    expect((await game.health()).world.players).toBe(1);
    expect(await start.join.isVisible()).toBe(true);
    expect(await playfield(page).isVisible()).toBe(false);

    build();
    await playfield(page).waitFor({ state: 'visible' });
    await openUniverseMap(page, false);
    expect(errors).toEqual([]);
  } finally {
    build();
    await context.close();
  }
});

test('A pilot on a tall screen reads the ship cards larger than on a laptop, with Enter Universe still in view', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'desktop', 12);
  const card = page.locator('label[for="ship-scout"]');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    const laptop = await boxOf(card);
    await page.setViewportSize({ width: 2560, height: 1440 });
    expect((await boxOf(card)).height).toBeGreaterThan(laptop.height * 1.4);
    const enter = await boxOf(startScreen(page).join);
    expect(enter.y + enter.height).toBeLessThanOrEqual(1440);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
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

test('A pilot whose device starts or stops asking for reduced motion while the title is open finds Motion off and locked, or back', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'desktop', 8);
  try {
    const free = page.getByRole('switch', { name: 'Motion', checked: true, disabled: false });
    const held = page.getByRole('switch', { name: 'Motion', checked: false, disabled: true });
    await free.waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await held.waitFor();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await free.waitFor();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone can open the hangar from the title, beside the invite under Enter Universe', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 9);
  try {
    // A press lands only on a key that nothing covers.
    await page.getByRole('button', { name: 'Hangar' }).click();
    await page.getByRole('heading', { name: 'Hangar' }).waitFor();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** Half a second of play. */
const HALF_SECOND = 30;
/** Play in which a page sends several poses. */
const SEVERAL_POSES = 16;
/**
 * The most frames a launch watched to the end can take: its 4.2 s from the press to the landing
 * (`LAUNCH_DONE` in `src/rendering/stage/stageScene.ts`) and the brief hand-over to play's own
 * hull is about 279, with room to spare.
 */
const LAUNCH_FRAMES = 320;
/** World frames to each picture: the phone draws 30 a second, so the flight takes half the painting. */
const PHONE_PICTURE = 2;

test('A phone pilot who watches the whole launch is held still and out of harm until they first tap after the landing, and then flies', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 3);
  const frames = new Frames([pilot.page], game, PHONE_PICTURE);
  const stage = pilot.page.locator('#title-stage');
  try {
    await titleShipDrawn(pilot.page);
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
    await frames.play(SEVERAL_POSES);
    const parked = await reportedHolds(pilot.page);
    expect(parked.at(-1)).toBe(true);

    // The pilot's first tap, on open space, lets the hull go, and the server's spawn blink
    // covers their first moments in control.
    await frames.act(() => pilot.page.touchscreen.tap(80, 300));
    await frames.play(SEVERAL_POSES);
    const flown = (await reportedHolds(pilot.page)).slice(parked.length);
    expect(flown.length).toBeGreaterThan(0);
    expect(flown.some((held) => held)).toBe(false);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** A second and a half of play: the camera is at rest, or a braked ship has turned to a still thumb. */
const COME_TO_REST = 90;
/** The middle of an upright phone, as shares of its width: the pilot's own ship stands in it. */
const MIDDLE = { left: 0.4, right: 0.6 } as const;

test('A pilot who arrives on an upright phone finds their own ship in the middle of the screen, with Town Square beside it', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 21);
  const { page } = pilot;
  const frames = new Frames([page], game);
  try {
    await joinParked(page, frames, 'Juno');
    await frames.play(COME_TO_REST);
    const field = await boxOf(playfield(page));
    const touches = await page.context().newCDPSession(page);
    // With Brake held the ship stays where it arrived and turns its nose to a thumb: up and to the
    // left for a thumb over the middle's left edge, and to the right for one over its right edge.
    await frames.act(() => page.keyboard.down('KeyS'));
    const noseTo = async (share: number) => {
      const thumb = { x: field.x + field.width * share, y: field.y + field.height * 0.3 };
      const touch = (type: 'touchStart' | 'touchEnd') =>
        touches.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchStart' ? [thumb] : [],
        });
      await frames.act(() => touch('touchStart'));
      await frames.play(COME_TO_REST);
      const nose = (await reportedHeadings(page)).at(-1) ?? 0;
      await frames.act(() => touch('touchEnd'));
      return { up: Math.sin(nose), right: Math.cos(nose) };
    };
    const left = await noseTo(MIDDLE.left);
    const right = await noseTo(MIDDLE.right);
    expect(left.up).toBeGreaterThan(0.5);
    expect(right.up).toBeGreaterThan(0.5);
    expect(left.right).toBeLessThan(0);
    expect(right.right).toBeGreaterThan(0);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Frames the map may take to open or close on its key. */
const MAP_FRAMES = 6;

test('A pilot who reaches for the ships and settings while the game still loads finds them waiting, and then every choice holds', async ({
  game,
  browser,
}) => {
  const context = await newVisitor(browser, 'desktop');
  const { promise: arrives, resolve: arrive } = Promise.withResolvers<void>();
  await context.route('**/gameRuntime.*.js', async (route) => {
    await arrives;
    await route.continue();
  });
  try {
    const page = await heldPage(context, 7);
    const errors = collectErrors(page);
    await page.goto(`${game.origin}/${GAME_QUERY}`);
    await waitForIslands(page);
    const start = startScreen(page);
    const motion = page.locator('#preference-motion');
    expect(await start.join.isEnabled()).toBe(false);
    expect(await motion.isEnabled()).toBe(false);
    expect(await start.ship('hauler').isEnabled()).toBe(false);

    arrive();
    await motion.click();
    await start.ship('hauler').click();
    expect(await motion.getAttribute('aria-checked')).toBe('false');
    expect(await start.ship('hauler').isChecked()).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    arrive();
    await context.close();
  }
});

test('A pilot who plays with Motion off and touches nothing after joining stays parked and unhurt as a boulder drifts into them, and flies clear from their first flight key', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'desktop', 5);
  const frames = new Frames([pilot.page], game);
  try {
    await joinParked(pilot.page, frames, 'Vera');
    expect(await pilot.page.locator('#title-stage').isVisible()).toBe(false);
    const id = await pilot.seen.pilotId();
    const seen = () => poseOf(pilot.seen, id);
    const joined = await seen();

    // The pilot reads the screen; their spawn shield runs out, and a boulder arrives.
    await frames.play(game.driftRockThrough(id));
    const parked = await seen();
    expect(parked.hull).toBe(1);
    expect(parked.position).toEqual(joined.position);
    const holds = await reportedHolds(pilot.page);
    expect(holds.length).toBeGreaterThan(0);
    expect(holds.every((held) => held)).toBe(true);

    // They switch to another window and back, walk the page's own buttons, then look at the map.
    // None of it flies the ship, so it stays parked and out of harm, though Shift by itself is
    // Contour Lock.
    await frames.act(() => pilot.page.keyboard.press('Alt+Tab'));
    await frames.act(() => pilot.page.keyboard.press('Shift+Tab'));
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
    await pilot.page.evaluate(() => {
      const w = window as unknown as { __keys: unknown[] };
      w.__keys = [];
      for (const type of ['keydown', 'keyup'] as const) {
        window.addEventListener(
          type,
          (ev) =>
            w.__keys.push([
              type,
              ev.code,
              ev.altKey,
              ev.shiftKey,
              (ev.target as Element).id || (ev.target as Element).tagName,
            ]),
          true
        );
      }
    });
    await frames.act(() => pilot.page.keyboard.press('KeyD'));
    await frames.play(HALF_SECOND);
    const flying = await seen();
    for (let more = 0; more < 4; more++) {
      const report = await pilot.page.evaluate(() => [
        (window as unknown as { __keys: unknown[] }).__keys,
        document.hasFocus(),
        document.activeElement?.outerHTML.slice(0, 120),
        document.querySelector('[role=dialog]')?.id,
      ]);
      console.info(
        'DIAG',
        JSON.stringify([report, await seen(), (await reportedHolds(pilot.page)).slice(-3)])
      );
      await frames.act(() => pilot.page.keyboard.press('KeyD'));
      await frames.play(HALF_SECOND);
    }
    expect(flying.hull).toBe(1);
    expect(flying.position).not.toEqual(parked.position);
    expect((await reportedHolds(pilot.page)).at(-1)).toBe(false);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Every shortcut whose key by itself is one of the game's: fire, scan, brake, switch, map, hangar. */
const SHORTCUTS = [
  'Control+Space',
  'Control+KeyE',
  'Alt+KeyE',
  'Meta+KeyE',
  'Control+KeyS',
  'Control+Digit2',
  'Control+KeyM',
  'Control+KeyH',
];

test('A pilot who uses browser and system shortcuts fires, scans, switches and opens nothing, parked or in flight, and the same keys alone do as ever', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'desktop', 6);
  const { page } = pilot;
  const frames = new Frames([page], game);
  /** What the pilot's page has asked the server to do with their weapon and tools. */
  const commands = async () =>
    (await sentOnGameSockets(page))
      .map((message) => (JSON.parse(message) as { type: string }).type)
      .filter((type) => ['shoot', 'chargeWeapon', 'useAbility', 'setScoutUtility'].includes(type));
  const map = universeMapControls(page).map;
  const hangar = page.locator('#hangar-dialog');
  const useShortcuts = async () => {
    const before = await commands();
    for (const shortcut of SHORTCUTS) {
      await frames.act(() => page.keyboard.press(shortcut));
      await frames.play(MAP_FRAMES);
      expect(await map.isVisible()).toBe(false);
      expect(await hangar.isVisible()).toBe(false);
    }
    expect(await commands()).toEqual(before);
    expect((await toolButton(page)).tool).toBe('MINERAL SCAN');
  };
  try {
    await joinParked(page, frames, 'Edith');
    game.salvage(await pilot.seen.pilotId(), 'survey_probe');
    await frames.play(MAP_FRAMES);
    await useShortcuts();
    expect((await reportedHolds(page)).every((held) => held)).toBe(true);

    await frames.act(() => page.keyboard.press('KeyD'));
    await frames.play(HALF_SECOND);
    expect((await reportedHolds(page)).at(-1)).toBe(false);
    await useShortcuts();

    const before = (await commands()).length;
    for (const key of ['Space', 'KeyE', 'Digit2']) {
      await frames.act(() => page.keyboard.press(key));
      await frames.play(MAP_FRAMES);
    }
    expect((await commands()).slice(before)).toEqual(['shoot', 'useAbility', 'setScoutUtility']);
    await frames.act(() => page.keyboard.press('KeyM'));
    await frames.play(MAP_FRAMES);
    expect(await map.isVisible()).toBe(true);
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

/** Over the Town Square hearth's intake, where a Hauler can take on its stock. */
const ON_THE_INTAKE = { x: -80, y: 0 };
/** Frames for the offer to show, and for the supply to come onto the cable. */
const SUPPLY_FRAMES = 60;

test('A Hauler who has not flown yet can tow a supply out of a stocked furnace with one press', async ({
  crewGame: game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 64);
  const { page } = pilot;
  const frames = new Frames([page], game);
  try {
    await startScreen(page).ship('hauler').click();
    await joinParked(page, frames, 'Ada');
    const id = await pilot.seen.pilotId();
    game.leaveBouldersAt();
    game.stockTownFurnace();
    game.place(id, ON_THE_INTAKE);
    const supply = page.getByRole('button', { name: /^Tow supply/u });
    await frames.until(() => supply.isVisible(), 'the supply is offered', SUPPLY_FRAMES);
    expect((await reportedHolds(page)).at(-1)).toBe(true);

    await frames.act(() => supply.click());
    await frames.until(
      async () => (await toolButton(page)).tool === 'RELEASE ROCK',
      'the supply is on the cable',
      SUPPLY_FRAMES
    );
    expect((await reportedHolds(page)).at(-1)).toBe(false);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});
