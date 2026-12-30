/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { actor, testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** Frames a fired tow line needs to reach a rock 100 units ahead, with room to spare. */
const TOW_LINE_FLIGHT_FRAMES = 90;
/** The drifting rock starts this far past the cargo and closes at this speed (units per frame). */
const INCOMING_GAP = 500;
const INCOMING_SPEED = 4;
/** Frames until the drifting rock has certainly reached the cargo, after the line latched. */
const CLOSING_FRAMES = Math.ceil(INCOMING_GAP / INCOMING_SPEED);

test('A Hauler pilot whose towed rock is struck hard sees both rocks break as one smash, and so does a crewmate', async () => {
  const cargoAt = { x: FIELD.x + 100, y: FIELD.y };
  const world = await testWorld({
    seed: 23,
    scene: {
      pilots: [
        { name: 'Hauler', kit: 'hauler', at: FIELD },
        { name: 'Wingmate', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 200 } },
      ],
      rocks: [
        { id: 'cargo', material: 'ice', size: 25, at: cargoAt },
        {
          id: 'incoming',
          material: 'metal',
          size: 25,
          at: { x: cargoAt.x + INCOMING_GAP, y: cargoAt.y },
          velocity: { x: -INCOMING_SPEED, y: 0 },
        },
      ],
      pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
    },
  });
  const [hauler, wingmate] = [world.pilot('Hauler'), world.pilot('Wingmate')];

  // The Hauler holds still facing the cargo and fires the tow line onto it.
  hauler.send('setHaulerUtility', { utilityId: 'tow_cable' });
  await hauler.fly({ velocity: { x: 0, y: 0 }, angle: 0, thrusting: false });
  hauler.send('useAbility');
  await hauler.settle();
  await world.step(TOW_LINE_FLIGHT_FRAMES);
  expect(actor(await hauler.frame(), hauler.id).towCable?.targetId).toBe('cargo');

  // The drifting metal rock runs into the cargo on the line.
  const [haulerMark, wingmateMark] = [hauler.wire.mark(), wingmate.wire.mark()];
  await world.step(CLOSING_FRAMES);
  const [haulerView, wingmateView] = [await hauler.frame(), await wingmate.frame()];

  for (const [pilot, mark, view] of [
    [hauler, haulerMark, haulerView],
    [wingmate, wingmateMark, wingmateView],
  ] as const) {
    const destroyed = pilot.wire.messages
      .slice(mark)
      .filter((message) => message.type === 'asteroidDestroy')
      .map((message) => message.data as { asteroidId: string; cause?: string });
    expect(destroyed.map((event) => event.asteroidId).sort()).toEqual(['cargo', 'incoming']);
    expect(destroyed.every((event) => event.cause === 'smash')).toBe(true);
    // No deposit is left; only the smash's tumbling fragments, which every pilot sees alike.
    expect(view.state.asteroids.filter((rock) => rock.fragment === undefined)).toEqual([]);
  }
  // The cable went with its cargo.
  expect(actor(haulerView, hauler.id).towCable ?? null).toBeNull();
});
