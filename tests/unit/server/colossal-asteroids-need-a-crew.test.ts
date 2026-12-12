/* @vitest-environment node */
import { strict as assert } from 'node:assert';
import { afterEach, describe, expect, test } from 'vitest';
import { AsteroidManager } from '../../../server/core/AsteroidManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { RNGService } from '../../../server/core/RNGService';
import type { AppliedAsteroidHit } from '../../../server/core/types';
import { sectorDeposits } from '../../../server/world/depositLayout';
import { RegionalAsteroidField } from '../../../server/world/RegionalAsteroidField';
import { beltAsteroid, beltSlots } from '../../../shared/asteroidBelt';
import {
  applyColossalDeposit,
  asteroidCrewNeeded,
  colossalMiningHealth,
  isColossalAsteroid,
  sectorHostsColossal,
} from '../../../shared/asteroidScale';
import { DAMAGE, ROID } from '../../../shared/constants/gameplay';
import { SHIP_ABILITY } from '../../../shared/shipKits';
import { WORLD } from '../../../shared/world';
import type { AsteroidData, HaulerUtilityId } from '../../../shared-types';
import { rammingRock } from '../../support/ram';
import { attachTowForScenario, resolveToolFlights } from '../../support/tool-flight';
import {
  GameServerWorld,
  type Pilot,
  useQuietServerConsole,
} from '../scenarios/support/gameServerWorld';

useQuietServerConsole();

function colossalRock(id: string, position = { x: 0, y: 0 }): AsteroidData {
  const rock: AsteroidData = {
    id,
    position: { ...position },
    velocity: { x: 0.4, y: 0 },
    size: 40,
    jaggedness: 0.25,
    rotation: 0,
    angularVelocity: 0,
    health: 25,
    maxHealth: 25,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    material: 'ice',
  };
  applyColossalDeposit(rock);
  return rock;
}

function findHostedSector(seed: number): { x: number; y: number } {
  for (let y = -8; y <= 8; y++) {
    for (let x = -8; x <= 8; x++) {
      if (sectorHostsColossal(x, y, seed)) {
        return { x, y };
      }
    }
  }
  throw new Error('No colossal host sector in the sample window');
}

describe('Colossal asteroids need a crew', () => {
  let world: GameServerWorld;

  afterEach(() => {
    world?.dispose();
  });

  function equip(pilot: Pilot, utilityId: HaulerUtilityId): void {
    if (utilityId !== 'tow_cable') {
      world.entity(pilot).equipment = [utilityId];
    }
    world.send(pilot, { type: 'setHaulerUtility', id: pilot.id, data: { utilityId } });
  }

  function activate(pilot: Pilot, targetId?: string): void {
    const actor = world.entity(pilot);
    const target = world.engine.asteroidManager
      .getAllAsteroids()
      .find((rock) =>
        targetId != null && targetId !== '' ? rock.id === targetId : rock.id.startsWith('colossal')
      );
    if (target && actor.haulerUtility === 'tow_cable') {
      actor.angle = Math.atan2(
        actor.position.y - target.position.y,
        target.position.x - actor.position.x
      );
    }
    world.send(pilot, {
      type: 'useAbility',
      id: pilot.id,
      data: {},
    });
    resolveToolFlights(world.engine);
  }

  test('the launch neighborhood stays free of colossal deposits and crew size follows rock scale', () => {
    expect(isColossalAsteroid(ROID.COLOSSAL_MIN_SIZE - 1)).toBe(false);
    expect(isColossalAsteroid(ROID.COLOSSAL_MIN_SIZE)).toBe(true);
    expect(isColossalAsteroid(ROID.COLOSSAL_SIZE)).toBe(true);
    expect(asteroidCrewNeeded(40)).toBe(1);
    expect(asteroidCrewNeeded(ROID.COLOSSAL_SIZE)).toBe(ROID.COLOSSAL_CREW);
    expect(colossalMiningHealth()).toBe(DAMAGE.LASER_HIT * ROID.COLOSSAL_LASER_HITS);
    expect(sectorHostsColossal(0, 0, 82)).toBe(false);
    expect(sectorHostsColossal(1, -1, 82)).toBe(false);
  });

  test('fresh non-core sectors host one stationary colossal deposit without adding a slot', () => {
    const seed = 82;
    const hosted = findHostedSector(seed);
    const field = new RegionalAsteroidField(seed);
    const manager = new AsteroidManager(new RNGService(seed));
    const observer = {
      x: (hosted.x + 0.5) * WORLD.sectorSize,
      y: (hosted.y + 0.5) * WORLD.sectorSize,
    };
    field.update(manager, [observer]);
    const rocks = manager
      .getAllAsteroids()
      .filter((rock) => rock.id.startsWith(`deposit-${seed}-${hosted.x}-${hosted.y}-`));
    const colossal = rocks.filter((rock) => isColossalAsteroid(rock.size));
    expect(rocks).toHaveLength(sectorDeposits(seed, hosted.x, hosted.y).length);
    expect(colossal).toHaveLength(1);
    expect(colossal[0]?.id).toMatch(
      new RegExp(`^deposit-${seed}-${hosted.x}-${hosted.y}-\\d+$`, 'u')
    );
    expect(colossal[0]?.size).toBe(ROID.COLOSSAL_SIZE);
    expect(colossal[0]?.health).toBe(colossalMiningHealth());
    expect(colossal[0]?.velocity).toEqual({ x: 0, y: 0 });
    expect(colossal[0]?.phenomenon).toBeUndefined();
    expect(sectorHostsColossal(0, 0, seed)).toBe(false);
  });

  test('one Tow Cable holds a colossal deposit; two haul it', () => {
    world = new GameServerWorld();
    const alice = world.join('Alice', { x: -40, y: 0 }, { kitId: 'hauler' });
    const bob = world.join('Bob', { x: 40, y: 0 }, { kitId: 'hauler' });
    world.clearAsteroids();
    const rock = colossalRock('colossal-tow', { x: 0, y: 0 });
    world.engine.asteroidLifecycle.insert(rock);
    equip(alice, 'tow_cable');
    equip(bob, 'tow_cable');
    activate(alice);
    expect(world.entity(alice).harpoonTargetId).toBe(rock.id);
    world.engine.updatePlayer(alice.id, { position: { x: -400, y: 0 } });
    world.tick();
    expect(rock.velocity).toEqual({ x: 0, y: 0 });
    activate(bob);
    expect(world.entity(bob).harpoonTargetId).toBe(rock.id);
    world.engine.updatePlayer(alice.id, { position: { x: -400, y: 0 } });
    world.tick();
    expect(rock.velocity.x).toBeLessThan(0);
  });

  test('the largest natural belt rocks need two Haulers while a smaller neighbor moves with one', () => {
    const rocks = beltSlots().map((slot) => beltAsteroid(82, slot, 0));
    const large = rocks.find((rock) => isColossalAsteroid(rock.size));
    const small = rocks.find((rock) => !isColossalAsteroid(rock.size));
    if (!large || !small) {
      throw new Error('Belt fixture needs both natural size classes');
    }
    world = new GameServerWorld();
    const alice = world.join('Alice', { x: -40, y: 0 }, { kitId: 'hauler' });
    const bob = world.join('Bob', { x: 40, y: 0 }, { kitId: 'hauler' });
    world.clearAsteroids();
    large.position = { x: 0, y: 0 };
    world.engine.asteroidLifecycle.insert(large);
    activate(alice, large.id);
    expect(world.entity(alice).harpoonTargetId).toBe(large.id);
    world.engine.updatePlayer(alice.id, { position: { x: -400, y: 0 } });
    world.tick();
    expect(large.velocity).toEqual({ x: 0, y: 0 });
    activate(bob, large.id);
    expect(world.entity(bob).harpoonTargetId).toBe(large.id);
    world.tick();
    expect(large.velocity.x).toBeLessThan(0);

    activate(alice);
    activate(bob);
    world.clearAsteroids();
    small.position = { x: 0, y: 0 };
    world.engine.asteroidLifecycle.insert(small);
    world.engine.updatePlayer(alice.id, { position: { x: -40, y: 0 } });
    world.entity(alice).abilityCooldownFrames = 0;
    activate(alice, small.id);
    expect(world.entity(alice).harpoonTargetId).toBe(small.id);
    world.engine.updatePlayer(alice.id, { position: { x: -400, y: 0 } });
    world.tick();
    expect(small.velocity.x).toBeLessThan(0);
  });

  test('a full burning crew refuses a third coupling and every Tow Cable', () => {
    world = new GameServerWorld();
    const alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    const bob = world.join('Bob', { x: 0, y: 80 }, { kitId: 'hauler' });
    const cleo = world.join('Cleo', { x: 0, y: -80 }, { kitId: 'hauler' });
    world.clearAsteroids();
    const rock = colossalRock('colossal-full-crew', { x: 150, y: 0 });
    world.engine.asteroidLifecycle.insert(rock);
    for (const pilot of [alice, bob, cleo]) {
      world.entity(pilot).angle = 0;
    }
    equip(alice, 'boost_coupling');
    equip(bob, 'boost_coupling');
    activate(alice);
    activate(bob);
    activate(alice);
    expect(rock.boost?.phase).toBe('burning');
    expect(boostCrew(rock)).toEqual([alice.id, bob.id]);

    equip(cleo, 'boost_coupling');
    activate(cleo);
    expect(boostCrew(rock)).toEqual([alice.id, bob.id]);
    expect(world.entity(cleo).harpoonTargetId).toBeNull();

    equip(cleo, 'tow_cable');
    activate(cleo);
    expect(world.entity(cleo).harpoonTargetId).toBeNull();
    expect(boostCrew(rock)).toEqual([alice.id, bob.id]);
  });

  test('two armed Boost Couplings ignite a colossal deposit at full speed', () => {
    world = new GameServerWorld();
    const alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    const bob = world.join('Bob', { x: 0, y: 80 }, { kitId: 'hauler' });
    world.clearAsteroids();
    const rock = colossalRock('colossal-crew-boost', { x: 150, y: 0 });
    world.engine.asteroidLifecycle.insert(rock);
    world.entity(alice).angle = 0;
    world.entity(bob).angle = 0;
    equip(alice, 'boost_coupling');
    equip(bob, 'boost_coupling');
    activate(alice);
    activate(bob);
    expect(boostCrew(rock)).toEqual([alice.id, bob.id]);
    activate(alice);
    expect(rock.boost?.phase).toBe('burning');
    expect(rock.boost?.couplings).toEqual([alice.id, bob.id]);
    expect(world.entity(bob).harpoonTargetId).toBeNull();
  });

  test('a Scout needs many laser hits to fragment a colossal deposit', () => {
    const engine = new GameEngine();
    engine.addPlayer('p1', 'One', {} as never, { x: 0, y: 0 });
    for (const existing of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(existing.id);
    }
    const rock = colossalRock('colossal-mine', { x: 400, y: 300 });
    engine.asteroidLifecycle.insert(rock);
    const hits = ROID.COLOSSAL_LASER_HITS;
    for (let shot = 0; shot < hits - 1; shot++) {
      const damaged = engine.asteroidMining.apply(rock.id, 'p1');
      expect(damaged.outcome).toBe('damaged');
      expect(engine.asteroidManager.getAsteroid(rock.id)).toBeDefined();
    }
    expect(engine.asteroidManager.getAsteroid(rock.id)).toBeDefined();
    const last = engine.asteroidMining.apply(rock.id, 'p1');
    expect(last.outcome).toBe('destroyed');
    expect(last.newAsteroids).toHaveLength(2);
    expect(last.newAsteroids.every((fragment) => !isColossalAsteroid(fragment.size))).toBe(true);
    expect(last.newAsteroids[0]?.size).toBe(ROID.COLOSSAL_SIZE * 0.5);
    expect(last.newAsteroids[1]?.size).toBe(ROID.COLOSSAL_SIZE * 0.5);
    expect(engine.getPlayer('p1')?.score).toBe(0);
  });

  test('a Hauler fragments a colossal deposit in half as many hits', () => {
    const engine = new GameEngine();
    engine.addPlayer('h1', 'Haul', {} as never, { x: 0, y: 0 }, 'hauler');
    for (const existing of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(existing.id);
    }
    const rock = colossalRock('colossal-hauler-mine', { x: 400, y: 300 });
    engine.asteroidLifecycle.insert(rock);
    const hits = ROID.COLOSSAL_LASER_HITS / SHIP_ABILITY.ASTEROID_DAMAGE_MULTIPLIER;
    for (let shot = 0; shot < hits - 1; shot++) {
      expect(engine.asteroidMining.apply(rock.id, 'h1').outcome).toBe('damaged');
    }
    expect(engine.asteroidMining.apply(rock.id, 'h1').outcome).toBe('destroyed');
  });

  test('ramming a colossal deposit damages the ship and leaves the rock', () => {
    world = new GameServerWorld();
    const alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'scout' });
    world.clearAsteroids();
    world.engine.entityManager.updateEntity(alice.id, { spawnProtectionTimer: 0 });
    const actor = world.entity(alice);
    const rammed = rammingRock(actor, colossalRock('colossal-ram'));
    // Even a blow hard enough to hurt the hull barely moves a colossal deposit.
    expect(rammed.rockDelta).toBeLessThan(0.1);
    world.engine.asteroidLifecycle.insert(rammed.rock);
    const rock = world.engine.asteroidManager.getAsteroid('colossal-ram');
    assert.ok(rock);
    const healthBefore = actor.health;
    const overlap = { ...actor.position };
    const epoch = actor.playerMotion?.epoch ?? 0;
    world.engine.contactCombat.advance();
    expect(world.engine.asteroidManager.getAsteroid(rock.id)).toBeDefined();
    expect(world.entity(alice).health).toBe(healthBefore - DAMAGE.ASTEROID_COLLISION);
    const distance = Math.hypot(
      world.entity(alice).position.x - rock.position.x,
      world.entity(alice).position.y - rock.position.y
    );
    expect(distance).toBeGreaterThan(rock.size);
    expect(world.entity(alice).playerMotion?.epoch).toBe(epoch + 1);
    const now = world.engine.getServerTime();
    expect(
      world.engine.playerMotion.acceptFreePose(
        alice.socket,
        {
          epoch,
          sequence: 1,
          position: overlap,
          velocity: { x: 0, y: 0 },
          angle: 0,
          thrusting: false,
        },
        now + 17
      ).ok
    ).toBe(false);
    const healthAfter = world.entity(alice).health;
    world.engine.contactCombat.advance();
    expect(world.entity(alice).health).toBe(healthAfter);
    expect(world.engine.asteroidManager.getAsteroid(rock.id)).toBeDefined();
  });

  test('towing a colossal deposit into another rock breaks the other rock only', () => {
    world = new GameServerWorld();
    const alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    const bob = world.join('Bob', { x: 0, y: 400 }, { kitId: 'hauler' });
    world.clearAsteroids();
    const rock = colossalRock('colossal-bumper', { x: 200, y: 200 });
    world.engine.asteroidLifecycle.insert(rock);
    const fieldRock: AsteroidData = {
      id: 'field-rock',
      position: { x: 600, y: 200 },
      velocity: { x: 0, y: 0 },
      size: 20,
      jaggedness: 0.4,
      rotation: 0,
      angularVelocity: 0,
      health: 20,
      maxHealth: 20,
      vertices: 8,
      offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    };
    world.engine.asteroidLifecycle.insert(fieldRock);
    equip(alice, 'tow_cable');
    equip(bob, 'tow_cable');
    attachTowForScenario(world.engine, alice.id, rock.id);
    attachTowForScenario(world.engine, bob.id, rock.id);
    expect(world.entity(alice).harpoonTargetId).toBe(rock.id);
    expect(world.entity(bob).harpoonTargetId).toBe(rock.id);
    world.engine.entityManager.updateEntity(alice.id, { spawnProtectionTimer: 0 });
    world.engine.entityManager.updateEntity(bob.id, { spawnProtectionTimer: 0 });
    // The crew swings the deposit into the field rock.
    rock.position = { x: fieldRock.position.x - rock.size - fieldRock.size + 0.5, y: 200 };
    rock.velocity = { x: 1.2, y: 0 };
    world.engine.asteroidLifecycle.insert(rock);
    const healthBefore = world.entity(alice).health;
    const feedback: AppliedAsteroidHit[] = [];
    world.engine.asteroidHitFeedback.setListener((hits) => feedback.push(...hits));
    world.engine.contactCombat.advance();
    expect(world.entity(alice).health).toBe(healthBefore);
    expect(world.entity(alice).harpoonTargetId).toBe(rock.id);
    expect(world.engine.asteroidManager.getAsteroid(rock.id)).toBeDefined();
    expect(world.engine.asteroidManager.getAsteroid('field-rock')).toBeUndefined();
    expect(feedback.map((hit) => [hit.asteroidId, hit.playerId])).toEqual([
      ['field-rock', alice.id],
    ]);
  });
});

function boostCrew(rock: AsteroidData): string[] {
  return rock.boost?.couplings ?? (rock.boost ? [rock.boost.ownerId] : []);
}
