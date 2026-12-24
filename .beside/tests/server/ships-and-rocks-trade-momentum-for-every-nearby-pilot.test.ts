/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { hullRadiusForKit } from '../../shared/shipKits';
import { actor, flyTogether, PredictingClient, rockIn, testWorld, thrustX } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** Far beyond every pilot's interest square around FIELD. */
const ACROSS_THE_WORLD = { x: 9_000, y: -9_000 };
/** A Hauler's cruise, in world units per frame. */
const CRUISE = 1.4;
/**
 * A metal boulder's radius; placed a little to one side of the Hauler's nose, just short of
 * touching it, so one frame of cruise carries the hull into it.
 */
const BOULDER = 40;
const REACH = hullRadiusForKit('hauler') + BOULDER + 0.9;

test('A Hauler pilot can ram a rock off-centre and shove it, and a crewmate sees the rock where the Hauler does and feels the same impact', async () => {
  const world = await testWorld({
    seed: 13,
    scene: {
      pilots: [
        { name: 'Hauler', kit: 'hauler', at: FIELD },
        { name: 'Wingmate', kit: 'scout', at: { x: FIELD.x, y: FIELD.y - 300 } },
      ],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: BOULDER,
          at: { x: FIELD.x + Math.sqrt(REACH * REACH - 144), y: FIELD.y + 12 },
        },
      ],
      joinProtection: false,
    },
  });
  const [hauler, wingmate] = [world.pilot('Hauler'), world.pilot('Wingmate')];

  // The Hauler reports cruising straight at it, and the world moves one frame; then it reports
  // the next frame of that flight, which carries its nose into the boulder, and the world moves
  // another. The server resolves the blow from the cruise it already accepted.
  await hauler.fly({ velocity: { x: CRUISE, y: 0 }, angle: 0, thrusting: true });
  await world.step(1);
  const cruising = actor(await hauler.frame(), hauler.id);
  hauler.send('update', {
    id: hauler.id,
    motionEpoch: cruising.playerMotion?.epoch,
    motionSequence: (cruising.playerMotion?.ack ?? 0) + 1,
    position: { x: cruising.position.x + CRUISE, y: cruising.position.y },
    velocity: { x: CRUISE, y: 0 },
    angle: 0,
    thrusting: true,
  });
  await world.step(1);

  const [haulerView, wingmateView] = [await hauler.frame(), await wingmate.frame()];
  expect(haulerView.tick).toBe(wingmateView.tick);
  const boulder = rockIn(haulerView, 'boulder');
  expect(boulder.velocity.x).toBeGreaterThan(0);
  // The Hauler's own browser flies it, so the share of the blow it did not
  // fly itself reaches it as a kick on its motion row, pushing it back.
  const kick = actor(haulerView, hauler.id).playerMotion?.kick;
  expect(kick?.count).toBe(1);
  expect(kick?.x).toBeLessThan(0);
  expect(rockIn(wingmateView, 'boulder').position).toEqual(boulder.position);
  expect(rockIn(wingmateView, 'boulder').velocity).toEqual(boulder.velocity);

  const [felt] = await hauler.felt(1);
  expect(felt?.kinds).toContain('ship');
  expect(felt?.kinds).toContain('rock');
  expect(await wingmate.felt(1)).toEqual(hauler.impacts);
});

test('A pilot can watch two drifting rocks knock apart instead of passing through, and a pilot across the world feels nothing', async () => {
  const world = await testWorld({
    seed: 13,
    scene: {
      pilots: [
        { name: 'Watcher', kit: 'scout', at: { x: FIELD.x, y: FIELD.y - 300 } },
        { name: 'Faraway', kit: 'scout', at: ACROSS_THE_WORLD },
      ],
      rocks: [
        {
          id: 'left',
          material: 'crystal',
          size: 25,
          at: { x: FIELD.x - 24, y: FIELD.y },
          velocity: { x: 1.2, y: 0 },
        },
        {
          id: 'right',
          material: 'crystal',
          size: 25,
          at: { x: FIELD.x + 24, y: FIELD.y },
          velocity: { x: -1.2, y: 0 },
        },
      ],
    },
  });
  const [watcher, faraway] = [world.pilot('Watcher'), world.pilot('Faraway')];

  await world.step(1);

  const seen = await watcher.frame();
  expect(rockIn(seen, 'left').velocity.x).toBeLessThan(0);
  expect(rockIn(seen, 'right').velocity.x).toBeGreaterThan(0);
  const [impact] = await watcher.felt(1);
  expect(impact?.kinds).toEqual(['rock', 'rock']);
  await faraway.settle();
  expect(faraway.impacts).toEqual([]);
});

test('A Hauler leaning on a boulder at full thrust drives it no faster than she flies the same line through open sky', async () => {
  // Her line runs straight up a steep slope, where only a hull along the contours flies faster.
  const foot = { x: -6_350, y: 9_750 };
  const boulder = {
    id: 'boulder',
    material: 'metal',
    size: 30,
    at: { x: foot.x + 80, y: foot.y },
  } as const;
  /** Her top speed over four seconds of full thrust, and how often she touched a rock. */
  const flight = async (rocks: readonly (typeof boulder)[]) => {
    const world = await testWorld({
      seed: 23,
      scene: { pilots: [{ name: 'Hauler', kit: 'hauler', at: foot }], rocks },
    });
    const hauler = world.pilot('Hauler');
    const client = new PredictingClient(hauler, await hauler.frame(), 9);
    let fastest = 0;
    await flyTogether(
      world,
      [client],
      240,
      () => thrustX(1),
      () => {
        fastest = Math.max(fastest, Math.hypot(client.ship.velocity.x, client.ship.velocity.y));
      }
    );
    return { fastest, contacts: client.diagnostics.report().localContacts };
  };
  const open = await flight([]);
  const leaning = await flight([boulder]);
  // She leaned on it for a second at least, not just rammed it once.
  expect(leaning.contacts).toBeGreaterThan(60);
  expect(leaning.fastest).toBeLessThanOrEqual(open.fastest + 0.01);
});
