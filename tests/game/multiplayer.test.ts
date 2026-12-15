import { setTimeout as delay } from 'node:timers/promises';
import { expect } from 'vitest';
import { playfield } from '../../scripts/ci-browser-sanity-controls';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame, pilotId } from './game.helpers';

test('Two pilots in the universe see each other, and one sees the other steer', async ({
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
    await expect.poll(async () => (await game.health()).world.players).toBe(2);

    await expect.poll(() => seen.poses.has(subjectId)).toBe(true);
    const before = seen.poses.get(subjectId);
    await playfield(subject.page).focus();
    await subject.page.keyboard.down('ArrowRight');
    try {
      await delay(800);
    } finally {
      await subject.page.keyboard.up('ArrowRight');
    }
    await expect
      .poll(() => {
        const after = seen.poses.get(subjectId);
        return (
          before !== undefined &&
          after !== undefined &&
          after.sequence > before.sequence &&
          Math.hypot(after.x - before.x, after.y - before.y) > 1
        );
      })
      .toBe(true);
    expect(seen.failures).toEqual([]);
    expect([...observer.errors, ...subject.errors]).toEqual([]);
  } finally {
    await Promise.all([observer.context.close(), subject.context.close()]);
  }
});
