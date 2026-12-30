/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import type { AsteroidMaterial } from '../../shared-types';
import { testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** More bolts than an ice or rubble pebble takes; the scenario fails if one still stands. */
const MOST_SHOTS = 12;

const ROCKS: ReadonlyArray<{
  id: string;
  material: AsteroidMaterial;
  at: { x: number; y: number };
}> = [
  { id: 'ice-pebble', material: 'ice', at: { x: FIELD.x + 120, y: FIELD.y - 160 } },
  { id: 'rubble-pebble', material: 'rubble', at: { x: FIELD.x + 120, y: FIELD.y + 160 } },
];

test('A pilot shoots an ice rock and a rubble rock apart, and the shard and points each leaves are its own mineral for the whole crew', async () => {
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [
        { name: 'Miner', kit: 'scout', at: FIELD },
        { name: 'Watcher', kit: 'scout', at: { x: FIELD.x - 60, y: FIELD.y } },
      ],
      rocks: ROCKS.map((rock) => ({ id: rock.id, material: rock.material, size: 24, at: rock.at })),
      pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
    },
  });
  const [miner, watcher] = [world.pilot('Miner'), world.pilot('Watcher')];

  for (const rock of ROCKS) {
    let shots = 0;
    while ((await miner.frame()).state.asteroids.some((row) => row.id === rock.id)) {
      if (shots === MOST_SHOTS) {
        throw new Error(`${rock.id} still stands after ${MOST_SHOTS} shots`);
      }
      await world.shoot(miner, rock.id);
      shots++;
    }
  }
  await watcher.settle();

  for (const view of [await miner.frame(), await watcher.frame()]) {
    for (const rock of ROCKS) {
      const left = view.state.loot.filter(
        (drop) =>
          (drop.kind === 'shard' || drop.kind === 'points') &&
          Math.hypot(drop.position.x - rock.at.x, drop.position.y - rock.at.y) < 60
      );
      expect(left.map((drop) => drop.kind).sort((a, b) => a.localeCompare(b))).toEqual([
        'points',
        'shard',
      ]);
      expect(left.map((drop) => drop.mineral)).toEqual([rock.material, rock.material]);
    }
  }
});
