import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  crewmateFrom,
  crewmateOverWire,
  crewReadout,
  crewVolley,
  fireEast,
  joinAs,
  openGame,
  reportedHeadings,
  showsLatestHeading,
  turnedThrough,
} from './game.helpers';

/** Half a second of flight: long enough to turn well past a right angle. */
const HALF_SECOND = 30;

/** Long enough to see a heading hold: a key stuck down would turn it by most of a right angle. */
const QUARTER_SECOND = 15;

/**
 * Frames for the observer to see a heading the subject's client reported: the client reports its
 * pose every frame and the server broadcasts every second frame, so a second is ample.
 */
const SEEN_WITHIN_FRAMES = 60;

/** A destroyed pilot has a new ship in under a second: one is ample. */
const BACK_WITHIN_FRAMES = 60;

/** A second and a half of braking: a pilot holding the brake from cruise is at rest by then. */
const BRAKE_TO_REST_FRAMES = 90;

/** Open sky, clear of every furnace: a crewmate at a rock, and the pilot who watches them. */
const ROCK_FACE = { x: 1500, y: 300 };
const WATCHING = { x: 1500, y: 500 };
/** A partner counts as mining for two and a half seconds after a chip; four are ample. */
const PUT_DOWN_WITHIN_FRAMES = 240;

/**
 * How the HUD words a crewmate: name, their callsign color, hull, then range in whole tens of
 * metres (or kilometres to a tenth) and compass point.
 */
const CREWMATE =
  /^(?<name>.+?), (?<color>[a-z ]+), hull (?<hull>\d+)%, (?<amount>[\d.]+) (?<unit>m|km) (?<compass>[a-z-]+)(?:, just destroyed (?<fell>.+))?$/u;

/** How the HUD words a downed crewmate: a rescue call in place of the hull, still with the way there. */
const DOWNED_CREWMATE =
  /^(?<name>.+?), (?<color>[a-z ]+), needs rescue, (?<amount>[\d.]+) (?<unit>m|km) (?<compass>[a-z-]+)$/u;

/** How the HUD words a crewmate whose ship was just destroyed: the way to where it fell, and the wait. */
const LOST_CREWMATE =
  /^(?<name>.+?), (?<color>[a-z ]+), destroyed (?<amount>[\d.]+) (?<unit>m|km) (?<compass>[a-z-]+), back in (?<seconds>\d)s$/u;

test('A pilot can see another pilot in the universe and watch them steer right, and only while they hold the key', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'half-desktop', 5);
  const subject = await openGame(browser, game, 'half-desktop', 6);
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
    await frames.play(QUARTER_SECOND);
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

    // With the key up the subject holds that heading for another quarter second, and the observer
    // still sees it there: a key that stuck down would keep the heading falling.
    const heldFrom = (await reportedHeadings(subject.page)).length - 1;
    await frames.play(QUARTER_SECOND);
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
  expect(differs, `the runs first differ in picture ${differs + 1} after the volley`).toBe(-1);
  expect(again.hashes).toHaveLength(first.hashes.length);
  expect([...first.errors, ...again.errors]).toEqual([]);
});

test('A pilot can tell crewmates apart by color and read from the HUD how damaged each one is, how far away they are and which way to fly', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 11);
  const frames = new Frames([observer.page], game);
  const crew: Awaited<ReturnType<typeof crewmateOverWire>>[] = [];
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    const self = await observer.seen.pilotId();
    const partners = new Map<string, string>();
    for (const name of ['Lyra', 'Orion']) {
      const mate = await crewmateOverWire(game, name);
      crew.push(mate);
      partners.set(name, mate.id);
    }

    // The crew sits where it joined and the observer brakes to rest, so the ranges stand still.
    await frames.act(async () => {
      await playfield(observer.page).focus();
      await observer.page.keyboard.down('s');
    });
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

    for (const { wire } of crew) {
      wire.assertHealthy();
    }
    expect(await observer.seen.decodeFailures()).toEqual([]);
    expect(observer.errors).toEqual([]);
  } finally {
    await Promise.all(crew.map(({ wire }) => wire.close()));
    await observer.context.close();
  }
});

test('A pilot can read from the HUD that a crewmate is mining while their shots chip a rock, and that they have stopped once they rest', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 23);
  const frames = new Frames([observer.page], game);
  const partner = await crewmateOverWire(game, 'Lyra');
  const reads = (said: RegExp, label: string, within: number) =>
    frames.until(
      async () => said.test((await crewReadout(observer.page))[0] ?? ''),
      `the observer's HUD ${label}`,
      within
    );
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    // The observer holds the brake beside the rock face a crewmate works.
    await frames.act(() => observer.page.keyboard.down('s'));
    game.place(await observer.seen.pilotId(), WATCHING);
    game.place(partner.id, ROCK_FACE);
    game.leaveBouldersAt({ x: ROCK_FACE.x + 120, y: ROCK_FACE.y });
    await reads(/^Lyra, [a-z ]+, hull 100%, \d+ m/u, 'lists a partner at rest', SEEN_WITHIN_FRAMES);

    await frames.act(() => fireEast(partner, ROCK_FACE));
    await reads(/^Lyra, .*, mining, \d+ m/u, 'says they are mining', SEEN_WITHIN_FRAMES);
    await reads(/^Lyra, [a-z ]+, hull 100%, \d+ m/u, 'says they stopped', PUT_DOWN_WITHIN_FRAMES);

    partner.wire.assertHealthy();
    expect(await observer.seen.decodeFailures()).toEqual([]);
    expect(observer.errors).toEqual([]);
  } finally {
    await partner.wire.close();
    await observer.context.close();
  }
});

test('A pilot can read from the HUD that a downed crewmate needs rescue, how far away they are and which way to fly', async ({
  crewGame: game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 21);
  const frames = new Frames([observer.page], game);
  const partner = await crewmateOverWire(game, 'Lyra');
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    const self = await observer.seen.pilotId();
    game.wreck(partner.id);

    // The downed partner drifts nowhere; the observer brakes to rest, so the range holds still.
    await frames.act(async () => {
      await playfield(observer.page).focus();
      await observer.page.keyboard.down('s');
    });
    await frames.play(BRAKE_TO_REST_FRAMES);
    await frames.until(
      async () => DOWNED_CREWMATE.test((await crewReadout(observer.page))[0] ?? ''),
      "the observer's HUD calls for the partner's rescue",
      SEEN_WITHIN_FRAMES
    );

    const shown = DOWNED_CREWMATE.exec((await crewReadout(observer.page))[0] ?? '')?.groups;
    const truth = await crewmateFrom(observer.seen, self, partner.id);
    const metres = Number(shown?.['amount']) * (shown?.['unit'] === 'km' ? 1000 : 1);
    expect(shown?.['name']).toBe('Lyra');
    expect(truth.hull).toBe(0);
    const rounding = shown?.['unit'] === 'km' ? 50 : 5;
    expect(Math.abs(metres - truth.range)).toBeLessThanOrEqual(rounding + 1);
    expect(truth.compass).toContain(shown?.['compass']);

    partner.wire.assertHealthy();
    expect(await observer.seen.decodeFailures()).toEqual([]);
    expect(observer.errors).toEqual([]);
  } finally {
    await partner.wire.close();
    await observer.context.close();
  }
});

test('A downed pilot reads one distance to the crewmate who could save them, on the rescue panel and in the roster', async ({
  crewGame: game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 23);
  const frames = new Frames([observer.page], game);
  const partner = await crewmateOverWire(game, 'Lyra');
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    const self = await observer.seen.pilotId();
    game.place(self, { x: 1500, y: 300 });
    game.place(partner.id, { x: 1500, y: 570 });
    game.wreck(self);
    const panel = observer.page.getByRole('region', { name: 'Hull down' });
    await frames.until(() => panel.isVisible(), 'the rescue panel opens', SEEN_WITHIN_FRAMES);
    await frames.play(SEEN_WITHIN_FRAMES);

    const row = CREWMATE.exec((await crewReadout(observer.page))[0] ?? '')?.groups;
    expect(row).toMatchObject({ name: 'Lyra', amount: '270', unit: 'm' });
    expect(await panel.getByText('270 m', { exact: true }).isVisible()).toBe(true);

    partner.wire.assertHealthy();
    expect(observer.errors).toEqual([]);
  } finally {
    await partner.wire.close();
    await observer.context.close();
  }
});

test('A pilot can read from the HUD that a crewmate was just destroyed and where they fell, and that they fly again as soon as they do', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 22);
  const frames = new Frames([observer.page], game);
  const partner = await crewmateOverWire(game, 'Lyra');
  const row = async () => (await crewReadout(observer.page))[0] ?? '';
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    const self = await observer.seen.pilotId();
    // The observer holds still, so the way to the place holds still too.
    await frames.act(() => observer.page.keyboard.down('KeyS'));
    game.place(self, { x: 1500, y: 300 });
    game.place(partner.id, { x: 1500, y: 700 });
    await frames.until(
      async () => (await row()).includes('400 m south'),
      "the observer's HUD shows the partner to the south",
      SEEN_WITHIN_FRAMES
    );

    game.wreck(partner.id);
    await frames.until(
      async () => LOST_CREWMATE.test(await row()),
      "the observer's HUD says the partner was destroyed",
      SEEN_WITHIN_FRAMES
    );
    const lost = LOST_CREWMATE.exec(await row())?.groups;
    expect(lost).toMatchObject({ name: 'Lyra', amount: '400', unit: 'm', compass: 'south' });
    expect(lost?.['seconds']).toBe('1');

    await frames.until(
      async () => CREWMATE.test(await row()),
      "the observer's HUD has the partner back with a whole hull",
      BACK_WITHIN_FRAMES
    );
    // A voice has had no time to say so yet, so the place is still told.
    expect(CREWMATE.exec(await row())?.groups).toMatchObject({
      name: 'Lyra',
      hull: '100',
      fell: '400 m south',
    });

    partner.wire.assertHealthy();
    expect(await observer.seen.decodeFailures()).toEqual([]);
    expect(observer.errors).toEqual([]);
  } finally {
    await partner.wire.close();
    await observer.context.close();
  }
});

test('A pilot can keep telling a crewmate by the same color after another crewmate leaves and comes back', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop', 31);
  const frames = new Frames([observer.page], game);
  const crew: Awaited<ReturnType<typeof crewmateOverWire>>[] = [];
  const joins = async (name: string, resumeToken?: string) => {
    const mate = await crewmateOverWire(game, name, resumeToken);
    crew.push(mate);
    return mate;
  };
  /** The partners the observer's HUD lists once there are `count` of them, by name, with their colors. */
  const colorsOf = async (count: number) => {
    await frames.until(
      async () => (await crewReadout(observer.page)).length === count,
      `the observer's HUD lists ${count} partner(s)`,
      SEEN_WITHIN_FRAMES
    );
    const lines = await crewReadout(observer.page);
    return Object.fromEntries(
      lines.map((line) => {
        const shown = CREWMATE.exec(line)?.groups;
        return [shown?.['name'], shown?.['color']];
      })
    );
  };
  try {
    await frames.act(() => joinAs(observer.page, 'Observer'));
    const lyra = await joins('Lyra');
    await joins('Orion');
    const together = await colorsOf(2);
    expect(together).toEqual({ Lyra: 'sky blue', Orion: 'pink' });

    lyra.wire.send({ type: 'leave', data: {} });
    expect(await colorsOf(1)).toEqual({ Orion: 'pink' });

    const back = await joins('Lyra', lyra.resumeToken);
    expect(back.id).toBe(lyra.id);
    expect(await colorsOf(2)).toEqual(together);

    expect(await observer.seen.decodeFailures()).toEqual([]);
    expect(observer.errors).toEqual([]);
  } finally {
    await Promise.all(crew.map(({ wire }) => wire.close()));
    await observer.context.close();
  }
});
