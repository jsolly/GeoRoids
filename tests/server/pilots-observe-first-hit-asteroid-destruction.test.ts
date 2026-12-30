/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { DAMAGE, ROID } from '../../shared/constants/gameplay';
import { testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };

test('A pilot cracks a large ice rock with one shot and breaks it with the next while a crewmate watches, and both see it half worn, then one removal, who broke it and one reward', async () => {
  const rock = { x: FIELD.x + 100, y: FIELD.y };
  const world = await testWorld({
    seed: 53,
    scene: {
      pilots: [
        { name: 'First', kit: 'scout', at: FIELD },
        { name: 'Second', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 20 } },
      ],
      rocks: [{ id: 'wire-first-hit', material: 'ice', size: 50, at: rock }],
      pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
    },
  });
  const [first, second] = [world.pilot('First'), world.pilot('Second')];
  const marks = [first.wire.mark(), second.wire.mark()] as const;

  await world.shoot(first, 'wire-first-hit');
  for (const view of [await first.frame(), await second.frame()]) {
    const cracked = view.state.asteroids.find((row) => row.id === 'wire-first-hit');
    expect(cracked).toMatchObject({ health: DAMAGE.LASER_HIT, maxHealth: 2 * DAMAGE.LASER_HIT });
    expect(view.state.loot.filter((drop) => drop.kind === 'points')).toEqual([]);
  }

  await world.shoot(first, 'wire-first-hit');
  const views = [await first.frame(), await second.frame()];

  [first, second].forEach((pilot, index) => {
    const told = pilot.wire.messages.slice(marks[index]);
    expect(told.filter((message) => message.type === 'asteroidDestroy')).toEqual([
      {
        type: 'asteroidDestroy',
        data: {
          asteroidId: 'wire-first-hit',
          origin: rock,
          debris: { velocity: { x: 0, y: 0 }, spin: 0, size: 50, material: 'ice' },
          breakerId: first.id,
        },
      },
    ]);
  });
  for (const view of views) {
    expect(view.state.asteroids.some((row) => row.id === 'wire-first-hit')).toBe(false);
    // What the break left is fragments alone: no new deposit, and nothing to mine.
    expect(view.state.asteroids.every((row) => row.fragment !== undefined)).toBe(true);
    expect(
      view.state.loot.filter((drop) => drop.kind === 'points').map((drop) => drop.points)
    ).toEqual([ROID.POINTS_LARGE]);
  }
});
