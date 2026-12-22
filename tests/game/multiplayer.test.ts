import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { SHIP } from '../../shared/constants/gameplay';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  crewmateFrom,
  crewReadout,
  crewVolley,
  joinAs,
  openGame,
  reportedHeadings,
  showsLatestHeading,
  turnedThrough,
} from './game.helpers';

/** Half a second of flight: long enough to see a heading hold, or turn well past a right angle. */
const HALF_SECOND = 30;

/**
 * Frames for the observer to see a heading the subject's client reported: the client reports its
 * pose every few frames and the server broadcasts every second frame, so a second is ample.
 */
const SEEN_WITHIN_FRAMES = 60;

/** A second and a half of braking: a pilot holding the brake from cruise is at rest by then. */
const BRAKE_TO_REST_FRAMES = 90;

/**
 * How the HUD words a crewmate: name, their callsign color, hull, then range in whole tens of
 * metres (or kilometres to a tenth) and compass point.
 */
const CREWMATE =
  /^(?<name>.+?), (?<color>[a-z ]+), hull (?<hull>\d+)%, (?<amount>[\d.]+) (?<unit>m|km) (?<compass>[a-z-]+)$/u;

/** How the HUD words a downed crewmate: a rescue call in place of the hull, still with the way there. */
const DOWNED_CREWMATE =
  /^(?<name>.+?), (?<color>[a-z ]+), needs rescue, (?<amount>[\d.]+) (?<unit>m|km) (?<compass>[a-z-]+)$/u;

test('A pilot can see another pilot in the universe and watch them steer right, and only while they hold the key', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 5);
  const subject = await openGame(browser, game, 'desktop', 6);
  const frames = new Frames([observer.page, subject.page], game);
  let subjectId = '';
  const observerSeesSubject = async (after = 0) =>
    showsLatestHeading(observer.seen, subjectId, await reportedHeadings(subject.page), after);
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    await frames.act(() => joinAs(subject.page, 'Subject'));
    subjectId = await subject.seen.pilotId();
    expect([await observer.seen.pilotId(), subjectId]).toEqual(['pilot-1', 'pilot-2']);
    expect((await game.health()).world.players).toBe(2);
    await frames.until(
      () => observerSeesSubject(),
      'the observer sees the subject where its client says it is heading',
      SEEN_WITHIN_FRAMES
    );

    // With no key held the subject flies on, and every heading its client reports is the same.
    const steadyFrom = (await reportedHeadings(subject.page)).length - 1;
    await frames.play(HALF_SECOND);
    const steady = (await reportedHeadings(subject.page)).slice(steadyFrom);
    expect(steady.length).toBeGreaterThan(1);
    expect(turnedThrough(steady)).toBe(0);

    // Holding the right arrow for half a second turns the subject clockwise (its angle falls),
    // by well over a right angle; once the key is up the observer sees where it stopped.
    const pressedFrom = (await reportedHeadings(subject.page)).length - 1;
    await frames.act(async () => {
      await playfield(subject.page).focus();
      await subject.page.keyboard.down('ArrowRight');
    });
    await frames.play(HALF_SECOND);
    await frames.act(() => subject.page.keyboard.up('ArrowRight'));
    const released = (await reportedHeadings(subject.page)).length;
    await frames.until(
      () => observerSeesSubject(released + 2),
      'the observer sees the heading the subject stopped at',
      SEEN_WITHIN_FRAMES
    );
    const turned = turnedThrough((await reportedHeadings(subject.page)).slice(pressedFrom));
    expect(turned).toBeLessThan(-Math.PI / 2);
    expect(turned).toBeGreaterThan(-2 * Math.PI);

    // With the key up the subject holds that heading for another half second, and the observer
    // still sees it there: a key that stuck down would keep the heading falling.
    const heldFrom = (await reportedHeadings(subject.page)).length - 1;
    await frames.play(HALF_SECOND);
    const held = (await reportedHeadings(subject.page)).slice(heldFrom);
    expect(held.length).toBeGreaterThan(1);
    expect(turnedThrough(held)).toBe(0);
    await frames.until(
      () => observerSeesSubject(heldFrom + held.length),
      'the observer sees the heading the subject holds',
      SEEN_WITHIN_FRAMES
    );

    expect([
      ...(await observer.seen.decodeFailures()),
      ...(await subject.seen.decodeFailures()),
    ]).toEqual([]);
    expect([...observer.errors, ...subject.errors]).toEqual([]);
  } finally {
    await Promise.all([observer.context.close(), subject.context.close()]);
  }
});

test('A pilot can fire on the same frame as a crewmate, and the world plays that volley out the same way on every run', async ({
  game,
  replayGame,
  browser,
}) => {
  const first = await crewVolley(browser, game);
  const again = await crewVolley(browser, replayGame);

  expect(first.pilots).toEqual(['pilot-1', 'pilot-2']);
  // Nothing was in flight before the volley; after it, exactly the two shots, the first page's
  // read first, so the server named them in that order, the same way on both runs.
  expect(first.before).toEqual([]);
  expect(first.shots).toEqual([
    { id: 'laser-1', ownerId: 'pilot-1' },
    { id: 'laser-2', ownerId: 'pilot-2' },
  ]);
  expect(again.before).toEqual([]);
  expect(again.shots).toEqual(first.shots);
  const differs = first.hashes.findIndex((hash, frame) => again.hashes[frame] !== hash);
  expect(differs, `the runs first differ ${differs + 1} frame(s) after the volley`).toBe(-1);
  expect(again.hashes).toHaveLength(first.hashes.length);
  expect([...first.errors, ...again.errors]).toEqual([]);
});

test('A pilot can tell crewmates apart by color and read from the HUD how damaged each one is, how far away they are and which way to fly', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 11);
  const first = await openGame(browser, game, 'desktop', 12);
  const second = await openGame(browser, game, 'desktop', 13);
  const pilots = [observer, first, second];
  const frames = new Frames(
    pilots.map(({ page }) => page),
    game
  );
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    await frames.act(() => joinAs(first.page, 'Lyra'));
    await frames.act(() => joinAs(second.page, 'Orion'));
    const self = await observer.seen.pilotId();
    const partners = new Map([
      ['Lyra', await first.seen.pilotId()],
      ['Orion', await second.seen.pilotId()],
    ]);

    // Every pilot holds the brake until they rest, so the ranges the HUD shows stand still.
    for (const { page } of pilots) {
      await frames.act(async () => {
        await playfield(page).focus();
        await page.keyboard.down('s');
      });
    }
    await frames.play(BRAKE_TO_REST_FRAMES);
    await frames.until(
      async () => (await crewReadout(observer.page)).length === 2,
      "the observer's HUD lists both partners",
      SEEN_WITHIN_FRAMES
    );

    const colors = new Set<string>();
    for (const line of await crewReadout(observer.page)) {
      const shown = CREWMATE.exec(line)?.groups;
      expect(shown, `the HUD words a partner as "${line}"`).toBeDefined();
      const id = partners.get(shown?.['name'] ?? '');
      expect(id, `"${line}" names a partner who joined`).toBeDefined();
      const truth = await crewmateFrom(observer.seen, self, id ?? '');
      const metres = Number(shown?.['amount']) * (shown?.['unit'] === 'km' ? 1000 : 1);
      // The HUD rounds to tens of metres (a tenth of a kilometre past one), never further.
      const rounding = shown?.['unit'] === 'km' ? 50 : 5;
      expect(Math.abs(metres - truth.range)).toBeLessThanOrEqual(rounding + 1);
      expect(truth.compass).toContain(shown?.['compass']);
      expect(Number(shown?.['hull'])).toBe(Math.round(truth.hull * 100));
      colors.add(shown?.['color'] ?? '');
    }
    // Each partner wears their own color, and neither wears the observer's teal.
    expect(colors.size).toBe(2);
    expect(colors.has('teal')).toBe(false);

    for (const { page } of pilots) {
      await frames.act(() => page.keyboard.up('s'));
    }
    const failures = await Promise.all(pilots.map(({ seen }) => seen.decodeFailures()));
    expect(failures.flat()).toEqual([]);
    expect(pilots.flatMap(({ errors }) => errors)).toEqual([]);
  } finally {
    await Promise.all(pilots.map(({ context }) => context.close()));
  }
});

test('A pilot can read from the HUD that a downed crewmate needs rescue, how far away they are and which way to fly', async ({
  crewGame: game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 21);
  const partner = await openGame(browser, game, 'desktop', 22);
  const pilots = [observer, partner];
  const frames = new Frames(
    pilots.map(({ page }) => page),
    game
  );
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    await frames.act(() => joinAs(partner.page, 'Lyra'));
    const self = await observer.seen.pilotId();
    const partnerId = await partner.seen.pilotId();

    // Both hold the brake until they rest and the partner's spawn protection has run out.
    for (const { page } of pilots) {
      await frames.act(async () => {
        await playfield(page).focus();
        await page.keyboard.down('s');
      });
    }
    await frames.play(Math.max(BRAKE_TO_REST_FRAMES, SHIP.INVINCIBILITY_DURATION_FRAMES + 1));
    game.wreck(partnerId);
    await frames.until(
      async () => DOWNED_CREWMATE.test((await crewReadout(observer.page))[0] ?? ''),
      "the observer's HUD calls for the partner's rescue",
      SEEN_WITHIN_FRAMES
    );

    const shown = DOWNED_CREWMATE.exec((await crewReadout(observer.page))[0] ?? '')?.groups;
    const truth = await crewmateFrom(observer.seen, self, partnerId);
    const metres = Number(shown?.['amount']) * (shown?.['unit'] === 'km' ? 1000 : 1);
    expect(shown?.['name']).toBe('Lyra');
    expect(truth.hull).toBe(0);
    const rounding = shown?.['unit'] === 'km' ? 50 : 5;
    expect(Math.abs(metres - truth.range)).toBeLessThanOrEqual(rounding + 1);
    expect(truth.compass).toContain(shown?.['compass']);

    const failures = await Promise.all(pilots.map(({ seen }) => seen.decodeFailures()));
    expect(failures.flat()).toEqual([]);
    expect(pilots.flatMap(({ errors }) => errors)).toEqual([]);
  } finally {
    await Promise.all(pilots.map(({ context }) => context.close()));
  }
});
