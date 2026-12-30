/* @vitest-environment node */
import { expect, test } from 'vitest';
import { ROID } from '../../shared/constants/gameplay';
import type { AsteroidData } from '../../shared-types';
import { actor, testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };

test.for([
  { size: 'medium', radius: 20, points: ROID.POINTS_MEDIUM, cracked: false, fragments: false },
  { size: 'large', radius: 40, points: ROID.POINTS_LARGE, cracked: true, fragments: true },
])(
  'A pilot can shoot a $size ice rock to nothing, see no deposit left behind, and find its points left as loot',
  async ({ radius, points, cracked, fragments }) => {
    const target = { x: FIELD.x + radius + 30, y: FIELD.y };
    const world = await testWorld({
      seed: 41,
      scene: {
        pilots: [{ name: 'Shooter', kit: 'scout', at: FIELD }],
        rocks: [
          { id: 'solo-ice', material: 'ice', size: radius, cracked, at: target },
          { id: 'untouched-ice', material: 'ice', size: 20, at: { x: FIELD.x, y: FIELD.y - 900 } },
        ],
        pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
      },
    });
    const shooter = world.pilot('Shooter');
    const scoreBefore = actor(await shooter.frame(), shooter.id).score;
    const before = shooter.wire.mark();

    await world.shoot(shooter, 'solo-ice');
    const seen = await shooter.frame();

    const told = shooter.wire.messages.slice(before);
    // The break tells the crew the rock's motion and stuff, for each browser's own dust and sparks.
    expect(told.filter((message) => message.type === 'asteroidDestroy')).toEqual([
      {
        type: 'asteroidDestroy',
        data: {
          asteroidId: 'solo-ice',
          origin: target,
          debris: { velocity: { x: 0, y: 0 }, spin: 0, size: radius, material: 'ice' },
          breakerId: shooter.id,
        },
      },
    ]);
    // Ice never splits into smaller deposits; a large rock throws only tumbling fragments.
    const created = told
      .filter((message) => message.type === 'asteroidCreateBatch')
      .flatMap((message) => (message.data as { asteroids: AsteroidData[] }).asteroids);
    expect(created.length > 0).toBe(fragments);
    expect(created.every((row) => row.fragment !== undefined && row.ore === null)).toBe(true);
    expect(
      seen.state.asteroids.filter((rock) => rock.fragment === undefined).map((rock) => rock.id)
    ).toEqual(['untouched-ice']);
    // A break's points fall as loot for a pilot to collect; the shooter's score has not moved.
    expect(actor(seen, shooter.id).score).toBe(scoreBefore);
    expect(
      seen.state.loot.filter((drop) => drop.kind === 'points').map((drop) => drop.points)
    ).toEqual([points]);
  }
);
