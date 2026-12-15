/* @vitest-environment node */
import { afterEach, expect, it as test } from 'vitest';
import { hullRadiusForKit } from '../../shared/shipKits';
import {
  actor,
  Crew,
  clearTheSky,
  placePilots,
  rock,
  rockIn,
  stepFrames,
  wearOffJoinProtection,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** Far beyond every pilot's interest square around FIELD. */
const ACROSS_THE_WORLD = { x: 9_000, y: -9_000 };
/** A Hauler's cruise, in world units per frame. */
const CRUISE = 1.4;

const crew = new Crew();
afterEach(() => crew.close());

test('A Hauler pilot can ram a rock off-centre and shove it, and a crewmate sees the rock where the Hauler does and feels the same impact', async () => {
  const engine = await crew.start();
  const hauler = await crew.join('Hauler', 'hauler');
  const wingmate = await crew.join('Wingmate', 'scout');
  placePilots(engine, [
    [hauler, FIELD],
    [wingmate, { x: FIELD.x, y: FIELD.y - 300 }],
  ]);
  clearTheSky(engine);
  wearOffJoinProtection(engine, [hauler, wingmate]);
  // A metal boulder just touching the Hauler's nose, its centre a little to one side.
  const reach = hullRadiusForKit('hauler') + 40 - 0.5;
  engine.asteroidLifecycle.insert(
    rock('boulder', 'metal', 40, { x: FIELD.x + Math.sqrt(reach * reach - 144), y: FIELD.y + 12 })
  );

  // The Hauler reports flying straight at it, and the world moves one frame.
  await hauler.fly({ velocity: { x: CRUISE, y: 0 }, angle: 0, thrusting: true });
  stepFrames(engine, 1);

  const [haulerView, wingmateView] = [await hauler.frame(), await wingmate.frame()];
  expect(haulerView.tick).toBe(wingmateView.tick);
  const boulder = rockIn(haulerView, 'boulder');
  expect(boulder.velocity.x).toBeGreaterThan(0);
  expect(actor(haulerView, hauler.id).velocity.x).toBeLessThan(CRUISE);
  expect(rockIn(wingmateView, 'boulder').position).toEqual(boulder.position);
  expect(rockIn(wingmateView, 'boulder').velocity).toEqual(boulder.velocity);

  const [felt] = await hauler.felt(1);
  expect(felt?.kinds).toContain('ship');
  expect(felt?.kinds).toContain('rock');
  expect(await wingmate.felt(1)).toEqual(hauler.impacts);
});

test('A pilot can watch two drifting rocks knock apart instead of passing through, and a pilot across the world feels nothing', async () => {
  const engine = await crew.start();
  const watcher = await crew.join('Watcher', 'scout');
  const faraway = await crew.join('Faraway', 'scout');
  placePilots(engine, [
    [watcher, { x: FIELD.x, y: FIELD.y - 300 }],
    [faraway, ACROSS_THE_WORLD],
  ]);
  clearTheSky(engine);
  engine.asteroidLifecycle.insert(
    rock('left', 'crystal', 25, { x: FIELD.x - 24, y: FIELD.y }, { x: 1.2, y: 0 })
  );
  engine.asteroidLifecycle.insert(
    rock('right', 'crystal', 25, { x: FIELD.x + 24, y: FIELD.y }, { x: -1.2, y: 0 })
  );

  stepFrames(engine, 1);

  const seen = await watcher.frame();
  expect(rockIn(seen, 'left').velocity.x).toBeLessThan(0);
  expect(rockIn(seen, 'right').velocity.x).toBeGreaterThan(0);
  const [impact] = await watcher.felt(1);
  expect(impact?.kinds).toEqual(['rock', 'rock']);
  await faraway.settle();
  expect(faraway.impacts).toEqual([]);
});
