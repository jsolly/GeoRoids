/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { furnaceReward, TOWN_HEARTH } from '../../shared/furnaces';
import type { Velocity } from '../../shared-types';
import {
  actor,
  flyTogether,
  hold,
  latestFrame,
  PredictingClient,
  rockIn,
  testWorld,
} from './server.helpers';

/** Frames a fired tow line needs to reach a rock just ahead, with room to spare. */
const TOW_LINE_FLIGHT_FRAMES = 90;
const THRUST = SHIP.THRUST / GAME.FPS;
const CRUISE = 0.8 * SHIP.MAX_VELOCITY;

/** Full thrust along -x up to cruise, damping sideways drift. */
const haulLeft = (velocity: Velocity): void => {
  velocity.x = Math.max(-CRUISE, velocity.x - THRUST);
  velocity.y *= 0.9;
};

/** Brake to a stop. */
const brake = (velocity: Velocity): void => {
  const speed = Math.hypot(velocity.x, velocity.y);
  const next = Math.max(0, speed - THRUST);
  velocity.x = speed > 0 ? (velocity.x * next) / speed : 0;
  velocity.y = speed > 0 ? (velocity.y * next) / speed : 0;
};

/**
 * Slide off the run: full thrust along +y while holding the westward speed, within the hull's
 * top speed, so the hull stays ahead of the slung rock, one cable length behind it, until it is
 * clear of the rock's line.
 */
const veerAway = (velocity: Velocity): void => {
  velocity.y = Math.min(CRUISE, velocity.y + THRUST);
  const speed = Math.hypot(velocity.x, velocity.y);
  const top = 0.98 * SHIP.MAX_VELOCITY;
  if (speed > top) {
    velocity.x *= top / speed;
    velocity.y *= top / speed;
  }
};

/**
 * A Hauler east of Town Square with a rubble rock ahead of its nose, and a Scout beside the rock
 * who scans it, so the delivery owes points to the surveyor as well as the crew.
 */
async function hauledRock(seed: number) {
  const haulerAt = { x: TOWN_HEARTH.position.x + 320, y: TOWN_HEARTH.position.y };
  const cargoAt = { x: haulerAt.x + 100, y: haulerAt.y };
  const world = await testWorld({
    seed,
    scene: {
      pilots: [
        { name: 'Hauler', kit: 'hauler', at: haulerAt },
        { name: 'Scout', kit: 'scout', at: { x: cargoAt.x, y: cargoAt.y + 200 } },
      ],
      rocks: [{ id: 'cargo', material: 'rubble', size: 25, at: cargoAt }],
      joinProtection: false,
    },
  });
  const [hauler, scout] = [world.pilot('Hauler'), world.pilot('Scout')];
  const client = new PredictingClient(hauler, await hauler.frame(), 0);
  scout.send('useAbility');
  hauler.send('setHaulerUtility', { utilityId: 'tow_cable' });
  await scout.settle();
  await hauler.settle();
  await flyTogether(world, [client], 2, () => hold);
  hauler.send('useAbility');
  await hauler.settle();
  await flyTogether(world, [client], TOW_LINE_FLIGHT_FRAMES, () => hold);
  const latched = latestFrame(hauler);
  expect(actor(latched, hauler.id).towCable?.targetId).toBe('cargo');
  const cargo = rockIn(latched, 'cargo');
  expect(cargo.surveyedBy).toContain(scout.id);
  return { world, hauler, scout, client, points: furnaceReward(cargo) };
}

test('A Hauler that tows a rock into Town Square’s intake delivers it, and the crew and the surveyor are paid', async () => {
  const { world, hauler, scout, client, points } = await hauledRock(61);
  expect(points).toBeGreaterThan(0);
  const scoreBefore = actor(latestFrame(hauler), hauler.id).score ?? 0;

  // Haul west across the square until the furnace swallows the cargo.
  let frames = 0;
  while (hauler.deliveries.length === 0) {
    frames += 1;
    expect(frames).toBeLessThan(900);
    await flyTogether(world, [client], 1, () => haulLeft);
  }
  for (const pilot of [hauler, scout]) {
    await pilot.settle();
    const [delivery] = pilot.deliveries;
    expect(delivery).toMatchObject({ furnaceId: TOWN_HEARTH.id, asteroidId: 'cargo' });
    expect(new Set(delivery?.rewards.map((reward) => reward.playerId))).toEqual(
      new Set([hauler.id, scout.id])
    );
    for (const reward of delivery?.rewards ?? []) {
      expect(reward.points).toBe(points);
    }
  }
  await flyTogether(world, [client], 2, () => brake);
  const after = latestFrame(hauler);
  expect(after.state.asteroids.map((row) => row.id)).not.toContain('cargo');
  expect(actor(after, hauler.id).towCable ?? null).toBeNull();
  expect(actor(after, hauler.id).score ?? 0).toBe(scoreBefore + points);
});

test('A rock slung off the cable short of the intake still drifts in on its own momentum and pays the crew that slung it', async () => {
  const { world, hauler, scout, client, points } = await hauledRock(62);

  // Haul west at cruise, then let go well short of the intake and veer out of the rock's way.
  let frames = 0;
  while (rockIn(latestFrame(hauler), 'cargo').position.x > TOWN_HEARTH.radius + 160) {
    frames += 1;
    expect(frames).toBeLessThan(900);
    await flyTogether(world, [client], 1, () => haulLeft);
  }
  const released = latestFrame(hauler);
  expect(Math.abs(rockIn(released, 'cargo').velocity.x)).toBeGreaterThan(1);
  hauler.send('useAbility');
  await hauler.settle();
  await flyTogether(world, [client], 2, () => veerAway);
  expect(actor(latestFrame(hauler), hauler.id).towCable ?? null).toBeNull();
  expect(hauler.deliveries).toEqual([]);

  // The loose rock coasts on into the furnace, and the delivery is still the Hauler's.
  frames = 0;
  while (hauler.deliveries.length === 0) {
    frames += 1;
    expect(frames).toBeLessThan(240);
    await flyTogether(world, [client], 1, () => veerAway);
  }
  await scout.settle();
  const [delivery] = scout.deliveries;
  expect(delivery).toMatchObject({ furnaceId: TOWN_HEARTH.id, asteroidId: 'cargo' });
  expect(new Set(delivery?.rewards.map((reward) => reward.playerId))).toEqual(
    new Set([hauler.id, scout.id])
  );
  for (const reward of delivery?.rewards ?? []) {
    expect(reward.points).toBe(points);
  }
  // The pilot flew the slide off the rock's line itself: the server never took the hull back.
  expect(client.epochs.size).toBe(1);
});
