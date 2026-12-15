import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame, showsLatestHeading } from './game.helpers';

/** Half a second of flight: long enough to see a heading hold, or turn well past a right angle. */
const HALF_SECOND = 30;

test('A pilot can see another pilot in the universe and watch them steer right, and only while they hold the key', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop');
  const subject = await openGame(browser, game, 'desktop');
  const frames = new Frames([observer.page, subject.page], game);
  try {
    await joinAs(observer.page, 'Observer');
    await joinAs(subject.page, 'Subject');
    const subjectId = await subject.seen.pilotId;
    expect(subjectId).not.toBe(await observer.seen.pilotId);
    expect((await game.health()).world.players).toBe(2);
    await frames.until(
      () => showsLatestHeading(observer.seen, subjectId, subject.seen),
      'the observer sees the subject where its client says it is heading'
    );

    // With no key held the subject flies on, and its heading holds.
    const steady = observer.seen.poses.get(subjectId);
    await frames.play(HALF_SECOND);
    await frames.until(
      () => (observer.seen.poses.get(subjectId)?.sequence ?? 0) > (steady?.sequence ?? 0),
      'the observer receives a later frame'
    );
    expect(observer.seen.poses.get(subjectId)?.turned).toBe(steady?.turned);

    // Holding the right arrow for half a second turns the subject clockwise (its angle falls),
    // by well over a right angle; once the key is up the observer sees where it stopped.
    await playfield(subject.page).focus();
    await subject.page.keyboard.down('ArrowRight');
    await frames.play(HALF_SECOND);
    await subject.page.keyboard.up('ArrowRight');
    const released = subject.seen.reported.length;
    await frames.until(
      () => showsLatestHeading(observer.seen, subjectId, subject.seen, released + 2),
      'the observer sees the heading the subject stopped at'
    );
    const turned = (observer.seen.poses.get(subjectId)?.turned ?? 0) - (steady?.turned ?? 0);
    expect(turned).toBeLessThan(-Math.PI / 2);
    expect(turned).toBeGreaterThan(-2 * Math.PI);

    expect([...observer.seen.failures, ...subject.seen.failures]).toEqual([]);
    expect([...observer.errors, ...subject.errors]).toEqual([]);
  } finally {
    await Promise.all([observer.context.close(), subject.context.close()]);
  }
});
