import { strict as assert } from 'node:assert';
import { afterEach, expect, test } from 'vitest';
import { asteroidBodyInto, emptyContactBody, shipBodyInto } from '../../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../../shared/physics/contact';
import { FLOWN_HULL_SEPARATION } from '../../../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../../../shared/shipKits';
import type { AsteroidData, Position, Velocity } from '../../../../shared-types';
import { GameServerWorld, type Pilot, useQuietServerConsole } from '../support/gameServerWorld';

useQuietServerConsole();

let world: GameServerWorld | undefined;
afterEach(() => {
  world?.dispose();
  world = undefined;
});

test('after one pilot rams a rock, every pilot near it is sent the same knocked rock', () => {
  const crew = new GameServerWorld();
  world = crew;
  const alice = crew.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
  const bob = crew.join('Bob', { x: 0, y: -220 }, { kitId: 'scout' });
  const carol = crew.join('Carol', { x: 60, y: 260 }, { kitId: 'hauler' });
  crew.wearOffJoinInvulnerability();
  crew.clearAsteroids();
  const hull = hullRadiusForKit('hauler');
  const reach = hull + 30 - 0.5;
  const boulder: AsteroidData = {
    id: 'boulder',
    position: { x: Math.sqrt(reach * reach - 10 * 10), y: 10 },
    velocity: { x: 0, y: 0 },
    size: 30,
    material: 'metal',
    jaggedness: 0.4,
    rotation: 0,
    angularVelocity: 0,
    health: 4000,
    maxHealth: 4000,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
  crew.engine.asteroidLifecycle.insert(boulder);
  const motion = crew.entity(alice).playerMotion;
  assert.ok(motion);
  const pose = (sequence: number, position: Position, velocity: Velocity) =>
    crew.send(alice, {
      type: 'update',
      id: alice.id,
      data: {
        position,
        velocity,
        angle: 0,
        thrusting: true,
        motionEpoch: motion.epoch,
        motionSequence: sequence,
      },
    });
  // Alice flies at the rock and her browser bounces off the rock it predicts.
  pose(motion.ack + 1, { x: -1.4, y: 0 }, { x: 1.4, y: 0 });
  const browserHull = { position: { x: 0, y: 0 }, velocity: { x: 1.4, y: 0 } };
  const contact = emptyContactResult();
  assert.ok(
    resolveContact(
      shipBodyInto(emptyContactBody(), browserHull, 'hauler', hull),
      asteroidBodyInto(emptyContactBody(), {
        ...boulder,
        position: { ...boulder.position },
        velocity: { x: 0, y: 0 },
      }),
      FLOWN_HULL_SEPARATION,
      contact
    )
  );
  pose(motion.ack + 2, browserHull.position, browserHull.velocity);
  expect(crew.entity(alice).playerMotion?.epoch).toBe(motion.epoch);

  // Half a second of play, with the 30 Hz snapshots every pilot receives.
  for (let frame = 0; frame < 30; frame++) {
    crew.engine.advanceOneFrame();
    if (frame % 2 === 1) {
      crew.broadcastGameState();
    }
  }

  const seen = [alice, bob, carol].map((pilot: Pilot) => {
    const snapshot = crew.snapshot(pilot);
    const row = snapshot.asteroids.find((asteroid) => asteroid.id === 'boulder');
    assert.ok(row, `${pilot.name} was not sent the rammed rock`);
    return { tick: snapshot.gameTime, row };
  });
  // The rock really was knocked: it is moving and tumbling off the blow.
  expect(boulder.velocity.x).toBeGreaterThan(0.1);
  expect(Math.abs(boulder.angularVelocity)).toBeGreaterThan(0.001);
  for (const { tick, row } of seen) {
    expect(tick).toBe(crew.gameTime());
    expect(row.position.x).toBeCloseTo(boulder.position.x, 3);
    expect(row.position.y).toBeCloseTo(boulder.position.y, 3);
    expect(row.velocity.x).toBeCloseTo(boulder.velocity.x, 3);
    expect(row.velocity.y).toBeCloseTo(boulder.velocity.y, 3);
    expect(row.rotation).toBeCloseTo(boulder.rotation, 3);
    expect(row).toEqual(seen[0]?.row);
  }
});
