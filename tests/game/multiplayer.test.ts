import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  crewVolley,
  joinAs,
  openGame,
  reportedHeadings,
  showsLatestHeading,
  turnedThrough,
} from './game.helpers';

/** Half a second of flight: long enough to see a heading hold, or turn well past a right angle. */
const HALF_SECOND = 30;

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
    await joinAs(observer.page, 'Observer');
    await joinAs(subject.page, 'Subject');
    subjectId = await subject.seen.pilotId();
    expect([await observer.seen.pilotId(), subjectId]).toEqual(['pilot-1', 'pilot-2']);
    expect((await game.health()).world.players).toBe(2);
    await frames.until(
      () => observerSeesSubject(),
      'the observer sees the subject where its client says it is heading'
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
    await playfield(subject.page).focus();
    await subject.page.keyboard.down('ArrowRight');
    await frames.play(HALF_SECOND);
    await subject.page.keyboard.up('ArrowRight');
    const released = (await reportedHeadings(subject.page)).length;
    await frames.until(
      () => observerSeesSubject(released + 2),
      'the observer sees the heading the subject stopped at'
    );
    const turned = turnedThrough((await reportedHeadings(subject.page)).slice(pressedFrom));
    expect(turned).toBeLessThan(-Math.PI / 2);
    expect(turned).toBeGreaterThan(-2 * Math.PI);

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
  // Both pilots' shots left on the same frame, the first page's reaching the server first, and
  // the server named every shot the same way on both runs.
  expect(new Set(first.shots.map((shot) => shot.ownerId))).toEqual(new Set(first.pilots));
  expect(first.shots[0]?.ownerId).toBe('pilot-1');
  expect(again.shots).toEqual(first.shots);
  const differs = first.hashes.findIndex((hash, frame) => again.hashes[frame] !== hash);
  expect(differs, `the runs first differ ${differs + 1} frame(s) after the volley`).toBe(-1);
  expect(again.hashes).toHaveLength(first.hashes.length);
  expect([...first.errors, ...again.errors]).toEqual([]);
});
