import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { CONTOUR_LOCK } from '../../shared/contourLock';
import { Frames, restartUnder } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  drawnFlight,
  headingSteps,
  hudCalls,
  joinAs,
  latestFlownTick,
  noseOff,
  openGame,
  reportedHeadings,
  reportedRide,
  southOf,
  stopPainting,
} from './game.helpers';

/** Where the sheet every fireball is played from is served; the build adds its own mark to the name. */
const FIREBALL_SHEET = '**/fireballs*';
/** Frames for one shot to leave, cross to the rock and be answered. */
const SHOT_FRAMES = 20;
/** Frames in which a rock holds, bursts and turns to smoke. */
const BURST_FRAMES = 45;
/** More shots than any rock a pilot shoots here takes. */
const MOST_SHOTS = 40;
/** Half a second of flight. */
const HALF_SECOND = 30;
/** Frames in which a line pulls a hull it has just caught onto itself. */
const DRAWN_IN_FRAMES = 20;
/** The most the line turns between two reports, in radians. */
const LINE_BEND = 0.05;
/** Open sky a little short of a contour line the ship heads for. */
const SHORT_OF_A_LINE = { x: 700, y: 300 };
/** Two seconds of cruise: more than the ship needs to reach that line. */
const TWO_SECONDS = 120;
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
  // A small window drawn 30 times a second: the flight is as long, at a quarter of the painting.
  const pilot = await openGame(browser, game, 'half-desktop', 7);
  const frames = new Frames([pilot.page], game, 2);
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

test('A desktop pilot sees on the action bar that a contour is coming into reach, catches it with one early press of Shift, turns once onto the line without swinging back, and lets it go again', async ({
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
    await frames.act(() => pilot.page.keyboard.press('KeyD'));
    // Clear sky: no rock stands by the line.
    game.leaveBouldersAt();
    game.place(await pilot.seen.pilotId(), SHORT_OF_A_LINE);
    await frames.until(
      async () => !(await lock.isEnabled()),
      'the button says no line is near',
      HALF_SECOND
    );
    await frames.until(() => lock.isEnabled(), 'the button offers the line ahead', TWO_SECONDS);
    expect(await shown()).toEqual({ reads: 'LockShift', ready: true, held: false });

    // The line is still ahead: the press holds until the ship gets to it, and nothing is refused.
    await frames.act(() => pilot.page.keyboard.press('Shift'));
    await frames.play(1);
    expect((await shown()).held).toBe(false);
    await frames.until(
      async () => (await shown()).held,
      'the held press catches the line',
      CONTOUR_LOCK.pressHoldFrames
    );
    expect(await shown()).toEqual({ reads: 'LockShift', ready: true, held: true });

    // The line draws the hull in from the side while the nose banks onto the way the ride goes:
    // one turn, which it never takes back faster than the line itself bends, and by the time the
    // hull is on the line it turns only as the line does.
    const caughtAt = (await reportedHeadings(pilot.page)).length - 1;
    await frames.play(DRAWN_IN_FRAMES);
    const steps = headingSteps((await reportedHeadings(pilot.page)).slice(caughtAt));
    const settled = steps.slice(-steps.length / 4);
    expect(settled.length).toBeGreaterThan(0);
    const turned = steps.reduce((sum, step) => sum + step, 0);
    // The line crosses the ship's course, so the short way onto it is less than half a turn.
    expect(Math.abs(turned)).toBeGreaterThan(LINE_BEND);
    expect(Math.abs(turned)).toBeLessThan(Math.PI);
    const way = Math.sign(turned);
    expect(Math.min(...steps.map((step) => step * way))).toBeGreaterThan(-LINE_BEND);
    expect(Math.max(...settled.map(Math.abs))).toBeLessThan(LINE_BEND);

    await frames.act(() => pilot.page.keyboard.press('Shift'));
    await frames.play(1);
    expect((await shown()).held).toBe(false);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** Long enough for a held brake to bring a ride down to its crawl, and for one to pick up again. */
const RIDE_BRAKED_FRAMES = 76;
/** A key pressed between two frames shows in the pose the page sends on the second. */
const FRAMES_TO_REPORT = 2;

test('A desktop pilot on a contour holds S to slow to a crawl without leaving the line, speeds up when S comes back up, and turns the ride round with a tap of S', async ({
  game,
  browser,
}) => {
  // A flight of some eight seconds, so the window is small and drawn 30 times a second.
  const pilot = await openGame(browser, game, 'half-desktop', 7);
  const { page } = pilot;
  const frames = new Frames([page], game, 2);
  const lock = page.locator('#touch-contour-lock');
  try {
    await frames.act(() => joinAs(page, 'Pilot'));
    await playfield(page).focus();
    await frames.act(() => page.keyboard.press('KeyD'));
    game.leaveBouldersAt();
    game.place(await pilot.seen.pilotId(), SHORT_OF_A_LINE);
    await frames.until(
      async () => !(await lock.isEnabled()),
      'the button says no line is near',
      HALF_SECOND
    );
    await frames.until(() => lock.isEnabled(), 'the button offers the line ahead', TWO_SECONDS);
    await frames.act(() => page.keyboard.press('Shift'));
    await frames.play(CONTOUR_LOCK.pressHoldFrames + RIDE_BRAKED_FRAMES);
    const riding = await reportedRide(page);
    expect(riding.way).not.toBeNull();

    await frames.act(() => page.keyboard.down('KeyS'));
    await frames.play(RIDE_BRAKED_FRAMES);
    const crawling = await reportedRide(page);
    expect(crawling.way).toBe(riding.way);
    expect(crawling.speed).toBeGreaterThan(0);
    expect(crawling.speed).toBeLessThan(0.15 * riding.speed);

    await frames.act(() => page.keyboard.up('KeyS'));
    await frames.play(2 * RIDE_BRAKED_FRAMES);
    const again = await reportedRide(page);
    expect(again.way).toBe(riding.way);
    expect(again.speed).toBeCloseTo(riding.speed, 3);

    await frames.act(() => page.keyboard.press('KeyS'));
    await frames.play(FRAMES_TO_REPORT);
    expect((await reportedRide(page)).way).toBe(-(riding.way ?? 0));
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** A boulder the ship noses into beside that line. */
const BOULDER_BY_THE_LINE = { x: 810, y: 300 };
/** On that line, and a boulder just touching the hull there with the line running clear of it. */
const ON_THE_LINE = { x: 795, y: 300 };
const BOULDER_ASTERN = { x: 740.2, y: 354.8 };
/** Half a second along the line: far longer than a lock the boulder ends would last. */
const RIDE_FRAMES = 30;
/** The phone's pads are redrawn ten times a second; this shows what a tap did. */
const PAD_FRAMES = 12;

test('A pilot on a phone nosing into a boulder reads that Contour Lock waits for the rock, and with one against the hull but behind it locks on with one tap and rides the line', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 8);
  const { page } = pilot;
  const frames = new Frames([page], game);
  const pad = page.locator('#touch-contour-lock');
  const says = (words: string) => async () =>
    (await pad.getAttribute('title'))?.includes(words) === true;
  const tapPad = async () => {
    const box = await pad.boundingBox();
    if (!box) {
      throw new Error('No Lock pad on the page');
    }
    await frames.act(() => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2));
    await frames.play(PAD_FRAMES);
  };
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    await frames.act(() => page.keyboard.press('KeyD'));
    const id = await pilot.seen.pilotId();
    game.place(id, SHORT_OF_A_LINE);
    game.leaveBouldersAt(BOULDER_BY_THE_LINE);

    await frames.until(
      says('until the ship is clear of a rock'),
      'the pad names the rock',
      TWO_SECONDS
    );
    expect(await pad.isDisabled()).toBe(true);
    await tapPad();
    expect(await pad.getAttribute('aria-pressed')).toBe('false');

    // The brake holds the ship where it is put, so only the line can take it off the boulder.
    await frames.act(() => page.keyboard.down('KeyS'));
    game.place(id, ON_THE_LINE);
    game.leaveBouldersAt(BOULDER_ASTERN);
    await frames.play(PAD_FRAMES);
    await frames.until(
      says('lock onto the nearest contour'),
      'the pad offers the line',
      TWO_SECONDS
    );
    await tapPad();
    await frames.play(RIDE_FRAMES);
    expect(await pad.getAttribute('aria-pressed')).toBe('true');
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/**
 * Half on that line, well under a second down it: only the wave that goes out as a ride begins shoves
 * it clear in time, so no ride is offered past it without one.
 */
const BOULDER_DOWN_THE_LINE = { x: 780, y: 470 };
/** Near enough to a heading to be flying that way, in radians. */
const FACING = 0.5;
/** Long enough to ride past where it stood. */
const PAST_THE_BOULDER_FRAMES = 120;
/** Longer than a page waits to try a dropped connection again. */
const RECONNECT_FRAMES = 60;
/** The restart cuts the socket a page sends its logs on as well, and the page reports that itself. */
const LOG_SOCKET_DROPPED = /\[LOG_FORWARD\]|\/logs'/u;

test('A pilot whose page stays open while the server restarts is offered the line past a boulder as before, and their wave clears it for them as before', async ({
  savedGame: game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 7);
  const { page, seen } = pilot;
  const frames = new Frames([page], game, 2);
  const lock = page.locator('#touch-contour-lock');
  let pressedAt = 0;
  const ridePastTheBoulder = async () => {
    const id = await seen.pilotId();
    // The brake holds the ship on the line until its pilot takes it.
    await frames.act(() => page.keyboard.down('KeyS'));
    game.place(id, ON_THE_LINE);
    game.leaveBouldersAt(BOULDER_DOWN_THE_LINE);
    // The line runs south from here, and the ride goes the way the nose points.
    await frames.act(() => page.keyboard.down('ArrowRight'));
    await frames.until(
      async () => (await noseOff(page, await southOf(page))) < FACING,
      'the nose comes round to the south',
      TWO_SECONDS
    );
    await frames.act(() => page.keyboard.up('ArrowRight'));
    await frames.play(PAD_FRAMES);
    const offers = await lock.getAttribute('title');
    await drawnFlight(page, true);
    await frames.act(() => page.keyboard.up('KeyS'));
    await seen.refresh();
    pressedAt = seen.tick;
    await frames.act(() => page.keyboard.press('Shift'));
    const calls = new Set<string>();
    for (let frame = 0; frame < PAST_THE_BOULDER_FRAMES; frame += FRAMES_TO_REPORT) {
      await frames.play(FRAMES_TO_REPORT);
      calls.add((await hudCalls(page)).incoming);
    }
    await seen.refresh();
    const { hardCorrections, blendedCorrections } = await drawnFlight(page);
    return {
      offers,
      calls: [...calls],
      way: (await reportedRide(page)).way,
      hull: seen.poses.get(id)?.hull,
      corrections: hardCorrections + blendedCorrections,
    };
  };
  const asEver = {
    offers: 'Contour Lock: lock onto the nearest contour',
    calls: [''],
    way: -1,
    hull: 1,
    corrections: 0,
  };
  try {
    await frames.act(() => joinAs(page, 'Pilot'));
    await playfield(page).focus();
    expect(await ridePastTheBoulder()).toEqual(asEver);
    const { tick } = seen;

    await restartUnder(page, () => game.restart());
    await frames.until(
      async () => (await game.health()).world.players === 1,
      'the page joins the next server',
      RECONNECT_FRAMES
    );
    expect(await ridePastTheBoulder()).toEqual(asEver);
    // The next server counted from zero, so that press came at a tick the page had flown before.
    expect(pressedAt).toBeLessThan(tick);
    expect(pilot.errors.filter((error) => !LOG_SOCKET_DROPPED.test(error))).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** A Scout's full hold: as much ore as the hardest blow knocks out. */
const FULL_HOLD = 500;
/**
 * Level floor far from the Town Square and everything built there: a slope speeds a ship up and eases
 * it off again before it lands, and would leave what the blow takes hanging on where it lands.
 */
const FAR_FLOOR = { x: -8_150, y: 8_950 };
/** Room for a ship to come up to speed and for the HUD to call the boulder well before it lands. */
const RUN_UP = 320;
/** More than that run takes from a standstill. */
const RUN_FRAMES = 200;

test('A pilot with a full hold is warned how much ore the boulder ahead would cost them, and told what it took when they hit it', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 43);
  const frames = new Frames([pilot.page], game);
  try {
    await frames.act(() => joinAs(pilot.page, 'Hana'));
    const id = await pilot.seen.pilotId();
    game.place(id, FAR_FLOOR);
    game.leaveBouldersAt({ x: FAR_FLOOR.x + RUN_UP, y: FAR_FLOOR.y });
    game.load(id, FULL_HOLD);

    // They have not turned since they joined, so they fly due east, straight at the boulder.
    let warned = '';
    let lost = '';
    await frames.until(
      async () => {
        const { incoming, loss } = await hudCalls(pilot.page);
        warned = incoming || warned;
        lost = loss;
        return loss !== '';
      },
      'the HUD says what the boulder took',
      RUN_FRAMES
    );
    const spilled = FULL_HOLD - game.hold(id);
    expect(spilled).toBeGreaterThan(0);
    expect(warned).toBe(`Collision course from the east, ${spilled} ore at risk`);
    expect(lost).toBe(`Lost ${spilled} ore`);

    // The hold paid for the whole blow: the hull is as sound as it was.
    await pilot.seen.refresh();
    expect(pilot.seen.poses.get(id)?.hull).toBe(1);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

/** What the lost ship carried. */
const LOST_ORE = 240;
/** Every ship respawns 180 units from the center of Town Square, and flies on from there meanwhile. */
const TOWN_REACH = 600;

test('A pilot whose ship is destroyed is told that it is lost and what ore went with it, and then that they are back at Town Square', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'half-desktop', 44);
  const frames = new Frames([pilot.page], game);
  const told = async () => (await hudCalls(pilot.page)).loss;
  try {
    await frames.act(() => joinAs(pilot.page, 'Hana'));
    const id = await pilot.seen.pilotId();
    game.place(id, FAR_FLOOR);
    game.load(id, LOST_ORE);
    await frames.play(SHOT_FRAMES);

    game.wreck(id);
    await frames.until(
      async () => (await told()) === `Ship lost, and ${LOST_ORE} ore with it`,
      'the HUD calls the loss and what it cost',
      TWO_SECONDS
    );
    await frames.until(
      async () => (await told()) === 'Back at Town Square',
      'the HUD says where the pilot is now',
      TWO_SECONDS
    );
    await pilot.seen.refresh();
    const pose = pilot.seen.poses.get(id);
    expect(pose?.hull).toBe(1);
    expect(Math.hypot(pose?.position.x ?? Infinity, pose?.position.y ?? Infinity)).toBeLessThan(
      TOWN_REACH
    );
    // It is said once and goes.
    await frames.until(async () => (await told()) === '', 'the line goes', TWO_SECONDS);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

// Held back on purpose: a sheet that is late fails nothing the server or the console would report,
// and the pilot would only see the join hang, or a rock vanish without its burst.
test('A pilot on a slow line flies and breaks a rock before the picture of the fire has arrived, and flies on and breaks another once it has', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone', 36, { late: FIREBALL_SHEET });
  const { page } = pilot;
  const frames = new Frames([page], game);
  const breaksRock = async (id: string) => {
    game.leaveRubbleAhead(id);
    for (let shot = 0; game.rocksLeft().length > 0; shot++) {
      expect(shot, 'the rock breaks under fire').toBeLessThan(MOST_SHOTS);
      await frames.act(() => page.keyboard.press('Space'));
      await frames.play(SHOT_FRAMES);
    }
    // Into the burst and its smoke, so a fault in drawing them fails here.
    await frames.play(BURST_FRAMES);
  };
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    const id = await pilot.seen.pilotId();
    await frames.act(() => page.keyboard.down('KeyS'));
    game.place(id, SHORT_OF_A_LINE);
    await frames.play(SHOT_FRAMES);
    await breaksRock(id);

    await pilot.arrive();
    await breaksRock(id);
    expect(await pilot.seen.decodeFailures()).toEqual([]);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});
