/* @vitest-environment node */
import { afterEach, expect, it as test } from 'vitest';
import { actor, Crew, clearTheSky, placePilots, rock, stepFrames } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** Frames a fired tow line needs to reach a rock 100 units ahead, with room to spare. */
const TOW_LINE_FLIGHT_FRAMES = 90;

const crew = new Crew();
afterEach(() => crew.close());

test('A Hauler pilot can tow a rock and every crewmate sees the cable on the Hauler’s row, through a reconnect and until it lets go', async () => {
  const engine = await crew.start();
  const hauler = await crew.join('Hauler', 'hauler');
  const wingmate = await crew.join('Wingmate', 'scout');
  placePilots(engine, [
    [hauler, FIELD],
    [wingmate, { x: FIELD.x, y: FIELD.y + 150 }],
  ]);
  clearTheSky(engine);
  engine.asteroidLifecycle.insert(rock('cargo', 'metal', 25, { x: FIELD.x + 100, y: FIELD.y }));

  // The Hauler picks the tow cable, faces the rock and fires the line.
  hauler.send('setHaulerUtility', { utilityId: 'tow_cable' });
  await hauler.fly({ velocity: { x: 0, y: 0 }, angle: 0, thrusting: false });
  hauler.send('useAbility');
  await hauler.settle();
  stepFrames(engine, TOW_LINE_FLIGHT_FRAMES);

  const [haulerView, wingmateView] = [await hauler.frame(), await wingmate.frame()];
  expect(haulerView.tick).toBe(wingmateView.tick);
  const cable = actor(haulerView, hauler.id).towCable;
  expect(cable?.targetId).toBe('cargo');
  expect(cable?.restLength).toBeGreaterThan(0);
  expect(actor(haulerView, hauler.id).harpoonTargetId).toBe('cargo');
  expect(actor(wingmateView, hauler.id).towCable).toEqual(cable);

  // The connection drops and the same browser key resumes the pilot, cable and all.
  await hauler.drop();
  const back = await crew.join('Hauler', 'hauler', hauler.resumeToken);
  expect(back.id).toBe(hauler.id);
  expect(actor(await back.frame(), hauler.id).towCable).toEqual(cable);
  expect(actor(await wingmate.frame(), hauler.id).towCable).toEqual(cable);

  // Firing again lets the rock go, and the cable leaves every pilot's row.
  back.send('useAbility');
  await back.settle();
  expect(actor(await back.frame(), hauler.id).towCable ?? null).toBeNull();
  expect(actor(await wingmate.frame(), hauler.id).towCable ?? null).toBeNull();
});
