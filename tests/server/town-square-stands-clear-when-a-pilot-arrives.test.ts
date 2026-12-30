/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { TOWN_SPAWN_RADIUS } from '../../shared/furnaces';
import { depositsIn, testWorld } from './server.helpers';

// A new pilot lands on the ring round Town Square and looks around before touching anything. The
// generated rocks start outside that ground and drift past it, never through it, so the first view
// is open, the Enter prompt is readable and nothing knocks the parked ship.

/** Room for a hull on the ring, past the ring itself. */
const OPEN_GROUND = TOWN_SPAWN_RADIUS + 60;
/** Fifteen seconds at the world's 60 frames a second. */
const FIRST_LOOK_FRAMES = 900;

test('A pilot who lands in a fresh world and only looks around sees no rock reach the ground round Town Square for the first fifteen seconds', async () => {
  const world = await testWorld({ seed: 71 });
  const pilot = await world.join('Newcomer', 'scout');
  await world.step(FIRST_LOOK_FRAMES);

  expect(pilot.frames.length).toBeGreaterThan(0);
  expect(depositsIn(await pilot.frame()).length).toBeGreaterThan(0);
  const reached = pilot.frames.flatMap((frame) =>
    depositsIn(frame)
      .filter((rock) => Math.hypot(rock.position.x, rock.position.y) - rock.size < OPEN_GROUND)
      .map((rock) => rock.id)
  );
  expect([...new Set(reached)]).toEqual([]);
});
