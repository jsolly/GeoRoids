import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { SatellitePickupManager } from '../../../server/core/SatellitePickupManager';
import { SATELLITE_PICKUP } from '../../../shared/constants/gameplay';
import { ECONOMY } from '../../../shared/economy';
import { civicLot, TOWN_HEARTH } from '../../../shared/furnaces';
import { orbitRadiusForOwner } from '../../../shared/satellitePickupMath';
import { GROWTH } from '../../../shared/shipGrowth';
import { hullRadiusForKit } from '../../../shared/shipKits';
import { RecordingSocket } from '../../support/recordingSocket';
import { parkSatellitePickups, satellitePickupRow } from '../../support/satellitePickups';

const SERVER_PICKUP_ID_PREFIX_PATTERN = /^server-pickup-/u;

vi.mock('../../../setup/serverLogger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('Satellite pickups', () => {
  let gameEngine: GameEngine;

  beforeEach(() => {
    gameEngine = new GameEngine(12345);
  });

  afterEach(() => {
    gameEngine.stopGameLoop();
    vi.restoreAllMocks();
  });

  function addPilot(id = 'pilot', position = { x: 0, y: 0 }, kitId: 'scout' | 'hauler' = 'scout') {
    const pilot = gameEngine.addPlayer(id, id, new RecordingSocket(), position, kitId);
    gameEngine.updatePlayer(id, { spawnProtectionTimer: 0 });
    return pilot;
  }

  function moveNearPickup(playerId: string, pickupId: string, distance = 110): void {
    const pickup = satellitePickupRow(gameEngine.satellitePickupManager, pickupId);
    assert.ok(pickup, `pickup ${pickupId}`);
    gameEngine.updatePlayer(playerId, {
      position: { x: pickup.position.x + distance, y: pickup.position.y },
    });
  }

  test('ticks project hardware only for collection and never while the world is paused', () => {
    addPilot('departed');
    gameEngine.removePlayer('departed');
    const project = vi.spyOn(SatellitePickupManager.prototype, 'getAllPickups');
    gameEngine.satelliteField.advance();
    expect(project).not.toHaveBeenCalled();

    const pilot = addPilot();
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    moveNearPickup(pilot.id, pickup.id);
    project.mockClear();

    gameEngine.satelliteField.advance();

    expect(project).toHaveBeenCalledTimes(1);
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'orbiting',
      ownerId: pilot.id,
      health: SATELLITE_PICKUP.HEALTH,
    });
    expect(gameEngine.satelliteField.drainCollections()).toContainEqual(
      expect.objectContaining({ pickupId: pickup.id, playerId: pilot.id })
    );
    project.mockClear();
    gameEngine.satelliteField.advance();
    expect(project).toHaveBeenCalledTimes(1);
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.health).toBeCloseTo(
      SATELLITE_PICKUP.HEALTH - SATELLITE_PICKUP.HEALTH / SATELLITE_PICKUP.LIFETIME_FRAMES
    );
    expect(gameEngine.satelliteField.drainCollections()).toEqual([]);
  });

  function collectNearest(playerId = 'pilot', distance = 110) {
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup, 'a pickup exists');
    moveNearPickup(playerId, pickup.id, distance);
    gameEngine.satelliteField.advance();
    const collected = satellitePickupRow(gameEngine.satellitePickupManager, pickup.id);
    assert.ok(collected, 'pickup remains in the roster');
    return collected;
  }

  test('pickups appear with authoritative health in the game state when a player joins', () => {
    addPilot();
    const state = gameEngine.snapshots.wholeWorld();

    expect(state.satellitePickups).toHaveLength(6);
    expect(state.satellitePickups?.[0]?.id).toMatch(SERVER_PICKUP_ID_PREFIX_PATTERN);
    expect(state.satellitePickups?.map((pickup) => pickup.typeId)).toEqual([
      'landsat-7',
      'terra',
      'aqua',
      'goes-16',
      'envisat',
      'worldview-3',
    ]);
    expect(state.satellitePickups?.map((pickup) => pickup.assetKey)).toEqual([
      'eo/landsat-7',
      'eo/terra',
      'eo/aqua',
      'eo/goes-16',
      'eo/envisat',
      'eo/worldview-3',
    ]);
    expect(state.satellitePickups?.[0]?.state).toBe('loose');
    expect(state.satellitePickups?.[0]?.health).toBe(SATELLITE_PICKUP.HEALTH);
    expect(state.satellitePickups?.[0]?.maxHealth).toBe(SATELLITE_PICKUP.HEALTH);
    expect(state.satellitePickups?.[0]?.color.toLowerCase()).toBe('#c4b5fd');
    expect(state.loot).toEqual([]);
    expect(gameEngine.getDiagnostics().loot).toBe(0);
    expect(gameEngine.getDiagnostics().satellitePickups).toBe(6);
  });

  test('loose hardware stays still and invulnerable without spending charge', () => {
    addPilot();
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    expect(gameEngine.satellitePickupManager.damage(pickup.id, 1000)).toBeNull();
    for (let frame = 0; frame < 180; frame += 1) {
      gameEngine.satelliteField.advance();
    }
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'loose',
      position: pickup.position,
      angle: pickup.angle,
      velocity: { x: 0, y: 0 },
      health: pickup.health,
    });
  });

  test('a nearby player collects a satellite for a score bonus and it deploys into orbit', () => {
    addPilot();
    const attached = collectNearest('pilot', 110);
    const pilot = gameEngine.getPlayer('pilot');
    assert.ok(pilot);

    expect(pilot.cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS);
    expect(pilot.spawnProtectionTimer).toBe(0);
    expect(attached.state).toBe('orbiting');
    expect(attached.ownerId).toBe('pilot');
    expect(attached.health).toBe(SATELLITE_PICKUP.HEALTH);

    gameEngine.updatePlayer('pilot', { position: { x: 80, y: 40 } });
    gameEngine.satelliteField.advance();
    const later = satellitePickupRow(gameEngine.satellitePickupManager, attached.id);
    assert.ok(later);
    const dist = Math.hypot(later.position.x - 80, later.position.y - 40);
    expect(dist).toBeCloseTo(orbitRadiusForOwner(hullRadiusForKit(pilot.kitId), later.radius), 6);
  });

  test('the nearest competing player wins once and a later tick cannot duplicate the score', () => {
    addPilot('first');
    addPilot('second');
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    moveNearPickup('first', pickup.id, 80);
    moveNearPickup('second', pickup.id, 120);

    gameEngine.satelliteField.advance();

    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.ownerId).toBe('first');
    expect(gameEngine.getPlayer('first')?.cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS);
    expect(gameEngine.getPlayer('second')?.cargo).toBe(0);
    gameEngine.satelliteField.advance();
    expect(gameEngine.getPlayer('first')?.cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS);
    expect(gameEngine.getPlayer('second')?.cargo).toBe(0);
  });

  test('equidistant human collectors use pilot ID while a closer worker cannot take hardware', () => {
    const zulu = addPilot('zulu');
    const alpha = addPilot('alpha');
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    moveNearPickup(zulu.id, pickup.id, 80);
    moveNearPickup(alpha.id, pickup.id, 80);
    const worker = gameEngine.entityManager.addBot('worker', { ...pickup.position });

    gameEngine.satelliteField.advance();

    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'orbiting',
      ownerId: alpha.id,
    });
    expect(alpha.cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS);
    expect(zulu.cargo).toBe(0);
    expect(worker.cargo).toBe(0);
    expect(gameEngine.satelliteField.drainCollections()).toEqual([
      {
        pickupId: pickup.id,
        playerId: alpha.id,
        playerName: alpha.name,
        pickupName: pickup.name,
        position: pickup.position,
        scoreBonus: SATELLITE_PICKUP.SCORE_BONUS,
      },
    ]);
    expect(gameEngine.satelliteField.drainCollections()).toEqual([]);
  });

  test('a refused hardware transition cannot credit cargo or announce a collection', () => {
    const pilot = addPilot();
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    moveNearPickup(pilot.id, pickup.id);
    vi.spyOn(SatellitePickupManager.prototype, 'collect').mockReturnValue(null);

    gameEngine.satelliteField.advance();

    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'loose',
      ownerId: null,
    });
    expect(pilot.cargo).toBe(0);
    expect(gameEngine.satelliteField.drainCollections()).toEqual([]);
  });

  test('only the full simulation frame collects nearby hardware', () => {
    const pilot = addPilot();
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    moveNearPickup(pilot.id, pickup.id);
    for (const rock of gameEngine.asteroidManager.getAllAsteroids()) {
      gameEngine.asteroidLifecycle.remove(rock.id);
    }
    gameEngine.spiderField.clear();

    gameEngine.advanceCombatFrame();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.state).toBe('loose');
    expect(pilot.cargo).toBe(0);
    gameEngine.advanceOneFrame();

    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'orbiting',
      ownerId: pilot.id,
    });
    expect(pilot.cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS);
    expect(gameEngine.satelliteField.drainCollections()).toContainEqual(
      expect.objectContaining({ pickupId: pickup.id, playerId: pilot.id })
    );
  });

  test('last-human departure discards pending pickup news before a later arrival', () => {
    const pilot = addPilot();
    const [first, second] = gameEngine.satellitePickupManager.getAllPickups();
    assert.ok(first && second);
    moveNearPickup(pilot.id, first.id);
    gameEngine.satelliteField.advance();
    expect(gameEngine.satelliteField.drainCollections()).toContainEqual(
      expect.objectContaining({ pickupId: first.id, playerId: pilot.id })
    );
    moveNearPickup(pilot.id, second.id);
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)?.ownerId).toBe(
      pilot.id
    );
    expect(pilot.cargo).toBe(2 * SATELLITE_PICKUP.SCORE_BONUS);

    gameEngine.removePlayer(pilot.id);
    addPilot('later');

    expect(gameEngine.satelliteField.drainCollections()).toEqual([]);
    expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)).toMatchObject({
      state: 'loose',
      ownerId: null,
    });
  });

  test('a satellite fills the nearest hold and the next satellite goes to another eligible pilot in the same tick', () => {
    const first = addPilot('first', { x: 1000, y: 1000 });
    const second = addPilot('second', { x: 1020, y: 1000 });
    parkSatellitePickups(gameEngine.satellitePickupManager, first.position);
    first.cargo = ECONOMY.scoutCapacity - SATELLITE_PICKUP.SCORE_BONUS;
    second.cargo = ECONOMY.scoutCapacity - SATELLITE_PICKUP.SCORE_BONUS;
    gameEngine.satelliteField.advance();
    const pickups = gameEngine.satellitePickupManager.getAllPickups();
    const collected = pickups.filter((pickup) => pickup.state === 'orbiting');
    expect(
      collected.map((pickup) => pickup.ownerId).sort((a, b) => (a ?? '').localeCompare(b ?? ''))
    ).toEqual(['first', 'second']);
    expect(pickups.filter((pickup) => pickup.state === 'loose')).toHaveLength(4);
    expect(first.cargo).toBe(ECONOMY.scoutCapacity);
    expect(second.cargo).toBe(ECONOMY.scoutCapacity);
    expect(gameEngine.lootManager.getAll()).toEqual([]);
  });

  test('a satellite claimed by a nearly full hold fills it and leaves the rest as a points crate for the crew', () => {
    const claimant = addPilot('claimant');
    const teammate = addPilot('teammate', { x: 4000, y: 0 });
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    moveNearPickup(claimant.id, pickup.id);
    claimant.cargo = ECONOMY.scoutCapacity - 20;
    const hull = { ...claimant.position };
    expect(hull).not.toEqual(pickup.position);
    expect(gameEngine.lootManager.getAll()).toEqual([]);

    gameEngine.satelliteField.advance();

    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'orbiting',
      ownerId: claimant.id,
    });
    expect(claimant.cargo).toBe(ECONOMY.scoutCapacity);
    expect(teammate.cargo).toBe(0);
    const crates = gameEngine.lootManager.getAll();
    expect(crates).toEqual([
      expect.objectContaining({
        kind: 'points',
        points: SATELLITE_PICKUP.SCORE_BONUS - 20,
        position: hull,
      }),
    ]);
    const crate = crates[0];
    assert.ok(crate);

    gameEngine.satelliteField.advance();
    gameEngine.lootCollection.collect();
    expect(claimant.cargo).toBe(ECONOMY.scoutCapacity);
    expect(gameEngine.lootManager.getAll().map((drop) => drop.id)).toEqual([crate.id]);

    gameEngine.updatePlayer(teammate.id, { position: { ...crate.position } });
    gameEngine.lootCollection.collect();
    expect(teammate.cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS - 20);
    expect(gameEngine.lootManager.getAll()).toEqual([]);
  });

  test('picking up a satellite with none equipped deploys it, and a second one waits as a spare', () => {
    const pilot = addPilot();
    addPilot('other', { x: 4000, y: 0 });
    const [first, second] = gameEngine.satellitePickupManager.getAllPickups();
    assert.ok(first);
    assert.ok(second);

    moveNearPickup(pilot.id, first.id);
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, first.id)).toMatchObject({
      state: 'orbiting',
      ownerId: pilot.id,
      health: SATELLITE_PICKUP.HEALTH,
    });

    moveNearPickup(pilot.id, second.id);
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)).toMatchObject({
      state: 'stored',
      ownerId: pilot.id,
      health: SATELLITE_PICKUP.HEALTH,
    });
    // Only the deployed satellite spends lifetime; a stored spare cannot be hit.
    expect(satellitePickupRow(gameEngine.satellitePickupManager, first.id)?.health).toBeCloseTo(
      SATELLITE_PICKUP.HEALTH * (1 - 1 / SATELLITE_PICKUP.LIFETIME_FRAMES)
    );
    expect(gameEngine.satellitePickupManager.damage(second.id, 1000)).toBeNull();
    expect(gameEngine.satellitePickupManager.countOrbitingFor(pilot.id)).toBe(1);
    expect(gameEngine.satellitePickupManager.countOrbitingFor('other')).toBe(0);

    gameEngine.updatePlayer(pilot.id, { health: 0 });
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, first.id)?.state).toBe('loose');
    expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)?.state).toBe('loose');
  });

  test.each([
    ['runs out of lifetime', 'expiry'],
    ['is shot down', 'hit'],
  ] as const)(
    'when the equipped satellite %s, the next spare deploys on the field tick that sees the loss',
    (_label, loss) => {
      const pilot = addPilot();
      const [first, second] = gameEngine.satellitePickupManager.getAllPickups();
      assert.ok(first);
      assert.ok(second);
      moveNearPickup(pilot.id, first.id);
      gameEngine.satelliteField.advance();
      moveNearPickup(pilot.id, second.id);
      gameEngine.satelliteField.advance();
      expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)?.state).toBe(
        'stored'
      );

      if (loss === 'hit') {
        expect(gameEngine.satellitePickupManager.damage(first.id, 1000)?.state).toBe('broken');
        expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)?.state).toBe(
          'stored'
        );
        gameEngine.satelliteField.advance();
      } else {
        // The tick that stored the spare drained one frame; the last drain breaks it and deploys the spare.
        for (let frame = 2; frame < SATELLITE_PICKUP.LIFETIME_FRAMES; frame += 1) {
          gameEngine.satelliteField.advance();
        }
        expect(satellitePickupRow(gameEngine.satellitePickupManager, first.id)?.state).toBe(
          'orbiting'
        );
        expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)?.state).toBe(
          'stored'
        );
        gameEngine.satelliteField.advance();
      }

      expect(satellitePickupRow(gameEngine.satellitePickupManager, first.id)).toMatchObject({
        state: 'broken',
        ownerId: null,
        health: 0,
      });
      const next = satellitePickupRow(gameEngine.satellitePickupManager, second.id);
      assert.ok(next);
      expect(next).toMatchObject({
        state: 'orbiting',
        ownerId: pilot.id,
        health: SATELLITE_PICKUP.HEALTH,
      });
      expect(
        Math.hypot(next.position.x - pilot.position.x, next.position.y - pilot.position.y)
      ).toBeCloseTo(orbitRadiusForOwner(hullRadiusForKit(pilot.kitId), next.radius), 6);
    }
  );

  test('a spare stays stored while its pilot rides a furnace pipe and deploys on arrival', () => {
    const pilot = addPilot();
    const [first, second] = gameEngine.satellitePickupManager.getAllPickups();
    assert.ok(first);
    assert.ok(second);
    moveNearPickup(pilot.id, first.id);
    gameEngine.satelliteField.advance();
    moveNearPickup(pilot.id, second.id);
    gameEngine.satelliteField.advance();
    const street = civicLot('street-1-0');
    assert.ok(street);
    gameEngine.furnaces.light(street.id);
    gameEngine.updatePlayer(pilot.id, { position: { ...TOWN_HEARTH.position } });
    expect(gameEngine.furnaceTravel.start(pilot.id, street.id)).toBeUndefined();

    expect(gameEngine.satellitePickupManager.damage(first.id, 1000)?.state).toBe('broken');
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)).toMatchObject({
      state: 'stored',
      ownerId: pilot.id,
    });

    gameEngine.furnaceTravel.finish(pilot, gameEngine.getServerTime());
    expect(pilot.position).toEqual(street.position);
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, second.id)).toMatchObject({
      state: 'orbiting',
      ownerId: pilot.id,
    });
  });

  test('a Hauler satellite identifies nearby deposits until it exhausts, without activating the core ability', () => {
    const pilot = addPilot('pilot', { x: 0, y: 0 }, 'hauler');
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    moveNearPickup(pilot.id, pickup.id);
    for (const asteroid of gameEngine.asteroidManager.getAllAsteroids()) {
      gameEngine.asteroidLifecycle.remove(asteroid.id);
    }
    const template = {
      velocity: { x: 0, y: 0 },
      size: 25,
      health: 75,
      maxHealth: 75,
      jaggedness: 0,
      rotation: 0,
      angularVelocity: 0,
      vertices: 4,
      offsets: [1, 1, 1, 1],
    };
    const near = {
      ...template,
      id: 'near',
      position: { x: pilot.position.x + SATELLITE_PICKUP.SCAN_RANGE, y: pilot.position.y },
    };
    const far = {
      ...template,
      id: 'far',
      position: { x: near.position.x + 1, y: pilot.position.y },
    };
    gameEngine.asteroidLifecycle.insert(near);
    gameEngine.asteroidLifecycle.insert(far);
    gameEngine.abilities.advance();
    expect(gameEngine.asteroidManager.getAsteroid('near')?.surveyedBy).toBeUndefined();
    gameEngine.satelliteField.advance();
    const stored = satellitePickupRow(gameEngine.satellitePickupManager, pickup.id);
    assert.ok(stored);
    expect(stored.state).toBe('orbiting');
    gameEngine.abilities.advance();
    expect(gameEngine.asteroidManager.getAsteroid('near')?.surveyedBy).toEqual(['pilot']);
    expect(gameEngine.asteroidManager.getAsteroid('far')?.surveyedBy).toBeUndefined();
    expect(pilot.abilityActiveFrames).toBe(0);
    for (let frame = 0; frame < SATELLITE_PICKUP.LIFETIME_FRAMES - 1; frame++) {
      gameEngine.satelliteField.advance();
    }
    expect(satellitePickupRow(gameEngine.satellitePickupManager, stored.id)?.state).toBe(
      'orbiting'
    );
    expect(satellitePickupRow(gameEngine.satellitePickupManager, stored.id)?.health).toBeCloseTo(
      SATELLITE_PICKUP.HEALTH / SATELLITE_PICKUP.LIFETIME_FRAMES,
      8
    );
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, stored.id)).toMatchObject({
      state: 'broken',
      ownerId: null,
      health: 0,
    });
    gameEngine.updatePlayer('pilot', {
      position: { x: pilot.position.x + 1, y: pilot.position.y },
    });
    gameEngine.abilities.advance();
    expect(gameEngine.asteroidManager.getAsteroid('far')?.surveyedBy).toBeUndefined();
    expect(gameEngine.asteroidManager.getAsteroid('near')?.surveyedBy).toEqual(['pilot']);
  });

  test('a half-health impact removes half the lifetime and expires at the shortened deadline', () => {
    addPilot();
    const pickup = collectNearest();
    gameEngine.satellitePickupManager.damage(pickup.id, SATELLITE_PICKUP.HEALTH / 2);
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.health).toBe(
      SATELLITE_PICKUP.HEALTH / 2
    );
    for (let frame = 0; frame < SATELLITE_PICKUP.LIFETIME_FRAMES / 2 - 1; frame++) {
      gameEngine.satelliteField.advance();
    }
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.state).toBe(
      'orbiting'
    );
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.health).toBeCloseTo(
      SATELLITE_PICKUP.HEALTH / SATELLITE_PICKUP.LIFETIME_FRAMES,
      8
    );
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'broken',
      health: 0,
    });
  });

  test('two ordinary physical hits break a pickup and it respawns loose after the delay', () => {
    addPilot();
    const attached = collectNearest();

    expect(gameEngine.satellitePickupManager.damage(attached.id, DAMAGE_PER_SHOT)).not.toBeNull();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, attached.id)?.health).toBe(
      SATELLITE_PICKUP.HEALTH - DAMAGE_PER_SHOT
    );
    expect(gameEngine.satellitePickupManager.damage(attached.id, DAMAGE_PER_SHOT)?.state).toBe(
      'broken'
    );
    expect(satellitePickupRow(gameEngine.satellitePickupManager, attached.id)?.health).toBe(0);
    expect(satellitePickupRow(gameEngine.satellitePickupManager, attached.id)?.ownerId).toBeNull();

    gameEngine.updatePlayer('pilot', { position: { x: 0, y: 0 } });
    for (let frame = 0; frame < SATELLITE_PICKUP.RESPAWN_FRAMES - 1; frame += 1) {
      gameEngine.satelliteField.advance();
    }
    expect(satellitePickupRow(gameEngine.satellitePickupManager, attached.id)?.state).toBe(
      'broken'
    );
    gameEngine.satelliteField.advance();

    const respawned = satellitePickupRow(gameEngine.satellitePickupManager, attached.id);
    expect(respawned?.state).toBe('loose');
    expect(respawned?.ownerId).toBeNull();
    expect(respawned?.health).toBe(SATELLITE_PICKUP.HEALTH);
    expect(gameEngine.getPlayer('pilot')?.cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS);
  });

  test('owner death releases a damaged orbiting pickup while preserving its remaining health', () => {
    addPilot();
    const attached = collectNearest();
    expect(gameEngine.satellitePickupManager.damage(attached.id, DAMAGE_PER_SHOT)).not.toBeNull();
    const pilot = gameEngine.getPlayer('pilot');
    assert.ok(pilot);

    gameEngine.shipDamage.apply(
      'pilot',
      'asteroid',
      pilot.health + pilot.cargo / ECONOMY.cargoPointsPerHp
    );

    const released = satellitePickupRow(gameEngine.satellitePickupManager, attached.id);
    expect(released?.state).toBe('loose');
    expect(released?.ownerId).toBeNull();
    expect(released?.health).toBe(SATELLITE_PICKUP.HEALTH - DAMAGE_PER_SHOT);
    expect(gameEngine.satellitePickupManager.damage(attached.id, 1000)).toBeNull();
    for (let frame = 0; frame < 60; frame += 1) {
      gameEngine.satelliteField.advance();
    }
    expect(satellitePickupRow(gameEngine.satellitePickupManager, attached.id)).toEqual(released);
  });

  test('Scout mass does not expand a satellite orbit beyond the kit hull', () => {
    addPilot();
    gameEngine.updatePlayer('pilot', { mass: GROWTH.SOFT_MAX_MASS });
    const pilot = gameEngine.getPlayer('pilot');
    assert.ok(pilot);
    const attached = collectNearest('pilot', 110);
    const expected = orbitRadiusForOwner(hullRadiusForKit(pilot.kitId), attached.radius);
    const distance = Math.hypot(
      attached.position.x - pilot.position.x,
      attached.position.y - pilot.position.y
    );

    expect(expected).toBe(SATELLITE_PICKUP.ORBIT_RADIUS);
    expect(distance).toBeCloseTo(expected, 6);
    expect(pilot.mass).toBe(GROWTH.SOFT_MAX_MASS);
  });

  test('a Hauler satellite orbits farther than a same-mass Scout and clears the barge hull', () => {
    addPilot('scout', { x: 0, y: 0 }, 'scout');
    addPilot('barge', { x: 4000, y: 0 }, 'hauler');
    const [scoutPickup, bargePickup] = gameEngine.satellitePickupManager.getAllPickups();
    assert.ok(scoutPickup);
    assert.ok(bargePickup);
    moveNearPickup('scout', scoutPickup.id, 110);
    moveNearPickup('barge', bargePickup.id, 110);
    gameEngine.satelliteField.advance();

    const scout = gameEngine.getPlayer('scout');
    const barge = gameEngine.getPlayer('barge');
    const scoutSat = satellitePickupRow(gameEngine.satellitePickupManager, scoutPickup.id);
    const bargeSat = satellitePickupRow(gameEngine.satellitePickupManager, bargePickup.id);
    assert.ok(scout);
    assert.ok(barge);
    assert.ok(scoutSat);
    assert.ok(bargeSat);
    expect(scoutSat.ownerId).toBe('scout');
    expect(bargeSat.ownerId).toBe('barge');

    const scoutDist = Math.hypot(
      scoutSat.position.x - scout.position.x,
      scoutSat.position.y - scout.position.y
    );
    const bargeDist = Math.hypot(
      bargeSat.position.x - barge.position.x,
      bargeSat.position.y - barge.position.y
    );
    const bargeClearance = hullRadiusForKit('hauler') + bargeSat.radius;
    expect(scoutDist).toBeCloseTo(SATELLITE_PICKUP.ORBIT_RADIUS, 6);
    expect(bargeDist).toBeGreaterThan(scoutDist);
    expect(bargeDist).toBeGreaterThanOrEqual(bargeClearance + SATELLITE_PICKUP.ORBIT_GAP - 1e-6);
    expect(bargeDist).toBeCloseTo(
      orbitRadiusForOwner(hullRadiusForKit('hauler'), bargeSat.radius),
      6
    );
  });

  test('distant and dead players are never automatic collectors', () => {
    addPilot();
    const pickup = gameEngine.satellitePickupManager.getAllPickups()[0];
    assert.ok(pickup);
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.state).toBe('loose');

    gameEngine.updatePlayer('pilot', {
      position: { ...pickup.position },
      health: 0,
    });
    gameEngine.satelliteField.advance();
    expect(satellitePickupRow(gameEngine.satellitePickupManager, pickup.id)?.state).toBe('loose');
    expect(gameEngine.getPlayer('pilot')?.cargo).toBe(0);
  });

  test('resetting the world clears pickups', () => {
    addPilot();
    expect(gameEngine.satellitePickupManager.getCount()).toBeGreaterThan(0);
    gameEngine.resetForTesting();
    expect(gameEngine.satellitePickupManager.getCount()).toBe(0);
    expect(gameEngine.snapshots.wholeWorld().satellitePickups).toEqual([]);
  });
});

const DAMAGE_PER_SHOT = 25;
