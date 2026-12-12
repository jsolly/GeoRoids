import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DAMAGE } from '../../../../shared/constants/gameplay';
import { rockBreaksOnImpact } from '../../../../shared/physics/impact';
import { rammingRock } from '../../../support/ram';
import { resolveToolFlights } from '../../../support/tool-flight';
import { GameServerWorld, type Pilot, useQuietServerConsole } from '../support/gameServerWorld';

useQuietServerConsole();

describe('A Hauler tows a nearby asteroid to a furnace', () => {
  let world: GameServerWorld;
  let alice: Pilot;

  beforeEach(() => {
    world = new GameServerWorld();
  });

  afterEach(() => {
    world.dispose();
  });

  function addRock(id = 'haul-rock', velocity = { x: 0, y: 0 }): void {
    world.engine.asteroidLifecycle.insert({
      id,
      position: { x: 80, y: 0 },
      velocity,
      size: 20,
      jaggedness: 0.4,
      rotation: 0,
      angularVelocity: 0,
      health: 20,
      maxHealth: 20,
      vertices: 8,
      offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    });
  }

  test('E attaches the nearest rock, preserves its initial momentum, and tows it when taut', () => {
    world.clearAsteroids();
    addRock('haul-rock', { x: 0.04, y: -0.03 });
    alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    world.send(alice, {
      type: 'useAbility',
      id: alice.id,
      data: {},
    });
    resolveToolFlights(world.engine);

    const rock = world.engine.asteroidManager.getAsteroid('haul-rock');
    expect(rock).toBeDefined();
    expect(world.entity(alice).kitId).toBe('hauler');
    expect(world.entity(alice).harpoonTargetId).toBe('haul-rock');
    expect(rock?.velocity).toEqual({ x: 0.04, y: -0.03 });

    world.engine.updatePlayer(alice.id, { position: { x: -100, y: 0 } });
    world.tick();

    expect(world.entity(alice).harpoonTargetId).toBe('haul-rock');
    expect(rock?.velocity.x).toBeLessThan(0);
    expect(Math.abs(rock?.velocity.x ?? 0)).toBeLessThan(1);
    expect(world.entity(alice).exploding).toBe(false);
  });

  test('a second E releases the persistent tow without throwing the asteroid', () => {
    world.clearAsteroids();
    addRock('haul-rock', { x: 0.06, y: 0.02 });
    alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    world.send(alice, {
      type: 'useAbility',
      id: alice.id,
      data: {},
    });
    resolveToolFlights(world.engine);
    const rock = world.engine.asteroidManager.getAsteroid('haul-rock');
    expect(rock).toBeDefined();
    expect(world.entity(alice).harpoonTargetId).toBe('haul-rock');
    expect(rock?.velocity).toEqual({ x: 0.06, y: 0.02 });
    const beforeRelease = { ...rock?.velocity };

    world.send(alice, {
      type: 'useAbility',
      id: alice.id,
      data: {},
    });
    resolveToolFlights(world.engine);

    expect(world.entity(alice).harpoonTargetId).toBeNull();
    expect(rock?.velocity).toEqual(beforeRelease);
  });

  test('towing a rock into another asteroid breaks both and drops the cable', () => {
    world.clearAsteroids();
    addRock();
    world.engine.asteroidLifecycle.insert({
      id: 'field-rock',
      position: { x: 200, y: 0 },
      velocity: { x: 0, y: 0 },
      size: 20,
      jaggedness: 0.4,
      rotation: 0,
      angularVelocity: 0,
      health: 20,
      maxHealth: 20,
      vertices: 8,
      offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    });
    alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    world.send(alice, {
      type: 'useAbility',
      id: alice.id,
      data: {},
    });
    resolveToolFlights(world.engine);
    expect(world.entity(alice).harpoonTargetId).toBe('haul-rock');
    // Alice's turn whips the cargo into the field rock.
    const cargo = world.engine.asteroidManager.getAsteroid('haul-rock');
    assert.ok(cargo);
    cargo.position = { x: 200 - 39.5, y: 0 };
    cargo.velocity = { x: 1.5, y: 0 };
    world.engine.asteroidLifecycle.insert(cargo);

    const healthBefore = world.entity(alice).health;
    world.engine.contactCombat.advance();

    expect(world.entity(alice).health).toBe(healthBefore);
    expect(world.entity(alice).harpoonTargetId).toBeNull();
    expect(world.engine.asteroidManager.getAsteroid('haul-rock')).toBeUndefined();
    expect(world.engine.asteroidManager.getAsteroid('field-rock')).toBeUndefined();
  });

  test('towing a rock into another ship damages that hull, breaks the cargo, and drops the cable', () => {
    world.clearAsteroids();
    addRock();
    alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    const bob = world.join('Bob', { x: 300, y: 0 }, { kitId: 'scout' });
    world.send(alice, {
      type: 'useAbility',
      id: alice.id,
      data: {},
    });
    resolveToolFlights(world.engine);
    world.engine.entityManager.updateEntity(alice.id, { spawnProtectionTimer: 0 });
    world.engine.entityManager.updateEntity(bob.id, { spawnProtectionTimer: 0 });
    expect(world.entity(alice).harpoonTargetId).toBe('haul-rock');
    // The cargo swings into Bob's hull hard enough to hurt it and shatter.
    const cargo = world.engine.asteroidManager.getAsteroid('haul-rock');
    assert.ok(cargo);
    const swung = rammingRock(world.entity(bob), cargo, undefined, { x: -1, y: 0 });
    expect(rockBreaksOnImpact(swung.rock, swung.rockDelta)).toBe(true);
    world.engine.asteroidLifecycle.insert(swung.rock);

    const aliceHealth = world.entity(alice).health;
    const bobHealth = world.entity(bob).health;
    const bobEpoch = world.entity(bob).playerMotion?.epoch;
    // Bob's browser draws Alice's cargo from snapshots, so its next pose shows
    // no bounce: the server meets the rock there and kicks Bob's hull instead.
    world.hitBy(bob);

    expect(world.entity(alice).health).toBe(aliceHealth);
    expect(world.entity(alice).harpoonTargetId).toBeNull();
    expect(world.entity(bob).health).toBe(bobHealth - DAMAGE.ASTEROID_COLLISION);
    expect(world.entity(bob).playerMotion?.epoch).toBe(bobEpoch);
    expect(world.entity(bob).playerMotion?.kick?.count).toBe(1);
    expect(world.entity(bob).playerMotion?.kick?.x ?? 0).toBeGreaterThan(0);
    expect(world.engine.asteroidManager.getAsteroid('haul-rock')).toBeUndefined();
  });

  test('a Scout cannot attach the Hauler tow to the same asteroid', () => {
    addRock();
    alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'scout' });
    world.send(alice, {
      type: 'useAbility',
      id: alice.id,
      data: {},
    });
    resolveToolFlights(world.engine);

    expect(world.entity(alice).harpoonTargetId).toBeNull();
    expect(world.engine.asteroidManager.getAsteroid('haul-rock')?.velocity).toEqual({ x: 0, y: 0 });
  });
});
