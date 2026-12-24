/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { GAME_TICK_MS } from '../../shared/gameClock';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { actor, testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** Frames a fired tow line needs to reach a rock 100 units ahead, with room to spare. */
const TOW_LINE_FLIGHT_FRAMES = 90;
/** Half the reconnect grace (2000 ms, 120 frames): the dropped Hauler's place is still held. */
const OFFLINE_FRAMES = Math.floor(PLAYER_MOTION.reconnectGraceMs / GAME_TICK_MS / 2);

test('A Hauler pilot can tow a rock and every crewmate sees the cable on the Hauler’s row, through a reconnect and until it lets go', async () => {
  const world = await testWorld({
    seed: 17,
    scene: {
      pilots: [
        { name: 'Hauler', kit: 'hauler', at: FIELD },
        { name: 'Wingmate', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 150 } },
      ],
      rocks: [{ id: 'cargo', material: 'metal', size: 25, at: { x: FIELD.x + 100, y: FIELD.y } }],
    },
  });
  const [hauler, wingmate] = [world.pilot('Hauler'), world.pilot('Wingmate')];

  // The Hauler picks the tow cable, faces the rock and fires the line.
  hauler.send('setHaulerUtility', { utilityId: 'tow_cable' });
  await hauler.fly({ velocity: { x: 0, y: 0 }, angle: 0, thrusting: false });
  hauler.send('useAbility');
  await hauler.settle();
  await world.step(TOW_LINE_FLIGHT_FRAMES);

  const [haulerView, wingmateView] = [await hauler.frame(), await wingmate.frame()];
  expect(haulerView.tick).toBe(wingmateView.tick);
  const cable = actor(haulerView, hauler.id).towCable;
  expect(cable?.targetId).toBe('cargo');
  expect(cable?.restLength).toBeGreaterThan(0);
  expect(actor(haulerView, hauler.id).harpoonTargetId).toBe('cargo');
  expect(actor(wingmateView, hauler.id).towCable).toEqual(cable);

  // The connection drops; for a second of game time the server holds the Hauler's place, cable
  // and all, and the same browser key resumes the pilot.
  await hauler.drop();
  await world.left(hauler);
  await world.step(OFFLINE_FRAMES);
  expect(actor(await wingmate.frame(), hauler.id).towCable).toEqual(cable);
  const back = await world.join('Hauler', 'hauler', hauler.resumeToken);
  expect(back.id).toBe(hauler.id);
  expect(actor(await back.frame(), hauler.id).towCable).toEqual(cable);
  expect(actor(await wingmate.frame(), hauler.id).towCable).toEqual(cable);

  // Firing again lets the rock go, and the cable leaves every pilot's row.
  back.send('useAbility');
  await back.settle();
  expect(actor(await back.frame(), hauler.id).towCable ?? null).toBeNull();
  expect(actor(await wingmate.frame(), hauler.id).towCable ?? null).toBeNull();
});
