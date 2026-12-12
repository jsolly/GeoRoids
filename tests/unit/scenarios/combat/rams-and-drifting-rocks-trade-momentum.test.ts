import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  asteroidBodyInto,
  asteroidMass,
  emptyContactBody,
  shipBodyInto,
} from '../../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../../shared/physics/contact';
import { FLOWN_HULL_SEPARATION } from '../../../../shared/physics/shipContact';
import { getShipKit, hullRadiusForKit } from '../../../../shared/shipKits';
import { WORLD } from '../../../../shared/world';
import type {
  AsteroidData,
  AsteroidMaterial,
  ImpactEvent,
  Position,
  Velocity,
} from '../../../../shared-types';
import { GameServerWorld, type Pilot, useQuietServerConsole } from '../support/gameServerWorld';

useQuietServerConsole();

function rock(
  id: string,
  position: { x: number; y: number },
  velocity: { x: number; y: number },
  size: number,
  material: AsteroidMaterial
): AsteroidData {
  return {
    id,
    position,
    velocity,
    size,
    material,
    jaggedness: 0.4,
    rotation: 0,
    angularVelocity: 0,
    health: 400,
    maxHealth: 400,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

function impactsReceived(pilot: Pilot): ImpactEvent[] {
  return pilot.socket
    .received('impacts')
    .flatMap((message) => (message.data as { impacts: ImpactEvent[] }).impacts);
}

describe('Ships and rocks trade momentum when they touch', () => {
  let world: GameServerWorld;

  beforeEach(() => {
    world = new GameServerWorld();
  });

  afterEach(() => {
    world.dispose();
  });

  test('a Hauler ramming a metal rock off-centre shoves it and sets it tumbling', () => {
    const alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    world.wearOffJoinInvulnerability();
    world.clearAsteroids();
    const hull = hullRadiusForKit('hauler');
    // The rock touches the nose, its centre a little to one side of the heading.
    const reach = hull + 40 - 0.5;
    const boulder = rock(
      'boulder',
      { x: Math.sqrt(reach * reach - 12 * 12), y: 12 },
      { x: 0, y: 0 },
      40,
      'metal'
    );
    world.engine.asteroidLifecycle.insert(boulder);
    const motion = world.entity(alice).playerMotion;
    assert.ok(motion);
    const pose = (sequence: number, position: Position, velocity: Velocity) =>
      world.send(alice, {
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
    // Alice's browser flies straight at it, one frame short of touching...
    pose(motion.ack + 1, { x: -1.4, y: 0 }, { x: 1.4, y: 0 });
    // ...then meets the rock it predicts with the shared contact and keeps flying.
    const browserHull = { position: { x: 0, y: 0 }, velocity: { x: 1.4, y: 0 } };
    const browserRock = { ...boulder, position: { ...boulder.position }, velocity: { x: 0, y: 0 } };
    const contact = emptyContactResult();
    expect(
      resolveContact(
        shipBodyInto(emptyContactBody(), browserHull, 'hauler', hull),
        asteroidBodyInto(emptyContactBody(), browserRock),
        FLOWN_HULL_SEPARATION,
        contact
      )
    ).toBe(true);
    pose(motion.ack + 2, browserHull.position, browserHull.velocity);
    expect(world.entity(alice).velocity).toEqual(browserHull.velocity);
    expect(world.entity(alice).playerMotion?.epoch).toBe(motion.epoch);

    // What the browser's hull lost, its rock gained; the server read the same blow from the pose.
    const ship = world.entity(alice);
    const shipMass = getShipKit('hauler').mass;
    const rockMass = asteroidMass(boulder);
    expect(boulder.velocity.x).toBeGreaterThan(0.2);
    expect(ship.velocity.x).toBeLessThan(1.4);
    // Its rock took the share the browser predicted (the pose sits shallower in
    // the rock than the browser's hull did, which moves the solver's last digits).
    expect(boulder.velocity.x).toBeCloseTo(browserRock.velocity.x, 3);
    expect(boulder.velocity.y).toBeCloseTo(browserRock.velocity.y, 3);
    expect(shipMass * (1.4 - ship.velocity.x)).toBeCloseTo(rockMass * browserRock.velocity.x, 6);
    expect(shipMass * -ship.velocity.y).toBeCloseTo(rockMass * browserRock.velocity.y, 6);
    // No kick: the browser already flew the bounce.
    expect(ship.playerMotion?.kick).toBeUndefined();

    world.engine.advanceOneFrame();
    // The blow landed below the rock's centre line, so friction spins it.
    expect(Math.abs(boulder.angularVelocity)).toBeGreaterThan(0.001);
    // Heavy metal survives a Hauler's cruise.
    expect(world.engine.asteroidManager.getAsteroid(boulder.id)).toBe(boulder);

    const rotation = boulder.rotation;
    const x = boulder.position.x;
    for (let frame = 0; frame < 30; frame++) {
      world.engine.advanceOneFrame();
    }
    expect(Math.abs(boulder.rotation - rotation)).toBeGreaterThan(0.03);
    expect(boulder.position.x).toBeGreaterThan(x + 6);
  });

  test('two drifting rocks near a pilot bounce apart instead of passing through', () => {
    world.join('Watcher', { x: 0, y: -300 });
    world.clearAsteroids();
    const left = rock('left', { x: -60, y: 0 }, { x: 0.5, y: 0 }, 25, 'ice');
    const right = rock('right', { x: 60, y: 0 }, { x: -0.5, y: 0 }, 25, 'ice');
    world.engine.asteroidLifecycle.insert(left);
    world.engine.asteroidLifecycle.insert(right);

    let closest = Number.POSITIVE_INFINITY;
    for (let frame = 0; frame < 240; frame++) {
      world.engine.advanceOneFrame();
      closest = Math.min(closest, right.position.x - left.position.x);
    }

    // They met, never sank more than a few px into each other, and parted
    // at the slower speed an ice-on-ice knock leaves them.
    expect(closest).toBeLessThan(50);
    expect(closest).toBeGreaterThan(45);
    expect(left.velocity.x).toBeLessThan(-0.1);
    expect(right.velocity.x).toBeGreaterThan(0.1);
    expect(left.velocity.x).toBeGreaterThan(-0.5);
    expect(right.position.x - left.position.x).toBeGreaterThan(closest + 40);
    // A drift-speed knock is no smash: both rocks survive.
    expect(world.engine.asteroidManager.getAsteroid('left')).toBe(left);
    expect(world.engine.asteroidManager.getAsteroid('right')).toBe(right);
  });

  test('a rock-on-rock impact reaches the nearby pilot and not one across the world', () => {
    const near = world.join('Near', { x: 0, y: -300 });
    const far = world.join('Far', { x: WORLD.interestRadius * 4, y: 0 });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(
      rock('left', { x: -24, y: 0 }, { x: 1.2, y: 0 }, 25, 'crystal')
    );
    world.engine.asteroidLifecycle.insert(
      rock('right', { x: 24, y: 0 }, { x: -1.2, y: 0 }, 25, 'crystal')
    );
    world.broadcastGameState();
    expect(impactsReceived(near)).toEqual([]);

    world.engine.advanceOneFrame();
    world.broadcastGameState();

    const impacts = impactsReceived(near);
    expect(impacts).toHaveLength(1);
    const [impact] = impacts;
    assert.ok(impact);
    expect(impact.kinds).toEqual(['rock', 'rock']);
    expect(impact.position.x).toBeCloseTo(0, 6);
    expect(impact.position.y).toBeCloseTo(0, 6);
    expect(Math.abs(impact.normal.x)).toBeCloseTo(1, 6);
    expect(impact.impulse).toBeGreaterThan(0);
    expect(impact.speed).toBeGreaterThan(1);
    expect(impactsReceived(far)).toEqual([]);

    // Each impact is delivered once.
    world.broadcastGameState();
    expect(impactsReceived(near)).toHaveLength(1);
  });
});
