import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame, pilotId, turnedRightSince } from './game.helpers';

test('A pilot can see another pilot in the universe and watch them steer right', async ({
  game,
  browser,
}) => {
  const observer = await openGame(browser, game, 'desktop');
  const subject = await openGame(browser, game, 'desktop');
  try {
    const { seen } = observer;
    await joinAs(observer.page, 'Observer');
    await joinAs(subject.page, 'Subject');
    const subjectId = await pilotId(subject.seen);
    expect(subjectId).not.toBe(await pilotId(observer.seen));
    await expect.poll(async () => (await game.health()).world.players, { timeout: 15_000 }).toBe(2);

    await expect.poll(() => seen.poses.has(subjectId), { timeout: 15_000 }).toBe(true);
    const before = seen.poses.get(subjectId);
    await playfield(subject.page).focus();
    // The subject holds the key until the observer's frames show the ship's heading turned
    // right: the wait is on what the server reports, never on how long the key was held.
    await subject.page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(() => turnedRightSince(before, seen.poses.get(subjectId)), { timeout: 15_000 })
        .toBe(true);
    } finally {
      await subject.page.keyboard.up('ArrowRight');
    }
    expect(seen.failures).toEqual([]);
    expect([...observer.errors, ...subject.errors]).toEqual([]);
  } finally {
    await Promise.all([observer.context.close(), subject.context.close()]);
  }
});
