import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import type { LaserCombat } from '../../../server/core/LaserCombat';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { ROID } from '../../../shared/constants/gameplay';
import { cargoCapacity } from '../../../shared/economy';
import { isEquipmentId } from '../../../shared/equipment';
import { LOOT_BLAST } from '../../../shared/lootBlast';
import { GROWTH } from '../../../shared/shipGrowth';
import { RecordingSocket } from '../../support/recordingSocket';
import { parkSatellitePickups } from '../../support/satellitePickups';

function addSmallAsteroid(
  engine: GameEngine,
  id: string,
  size = 12,
  position = { x: 20, y: 30 }
): void {
  engine.asteroidLifecycle.insert({
    id,
    position: { ...position },
    velocity: { x: 2, y: -1 },
    size,
    jaggedness: 0.5,
    rotation: 0,
    angularVelocity: 0,
    health: 10,
    maxHealth: 10,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  });
}

describe('destroying asteroids drops shared shards into game state', () => {
  let engine: GameEngine;

  beforeEach(() => {
    engine = new GameEngine(99);
  });

  afterEach(() => {
    engine.stopGameLoop();
  });

  test('destroying a roid drops a shared shard in game state', () => {
    const ws = new RecordingSocket();
    const player = engine.addPlayer('p1', 'Pilot', ws, { x: 0, y: 0 });
    addSmallAsteroid(engine, 'roid-1', 12);

    const result = engine.asteroidMining.hit('roid-1', player.id, 'laser');

    expect(result.outcome).toBe('destroyed');
    const shards = engine.lootManager.getAll().filter((drop) => drop.kind === 'shard');
    expect(shards).toHaveLength(1);
    expect(shards[0]?.position).toEqual({ x: 20, y: 30 });
    expect(shards[0]?.mass).toBe(GROWTH.SHARD_MASS);
    expect(engine.snapshots.wholeWorld().loot).toHaveLength(2);
    expect(engine.getDiagnostics().loot).toBe(2);
    expect(player.score).toBe(0);
  });

  test.each(['laser', 'collision'] as const)(
    'a seeded %s break preserves reward quantities and the laser-only equipment draw',
    (cause) => {
      engine = new GameEngine(7);
      addSmallAsteroid(engine, 'equipment-order-rock');
      const rock = engine.asteroidManager.getAsteroid('equipment-order-rock');
      assert.ok(rock);
      rock.material = 'ice';

      expect(engine.asteroidMining.hit(rock.id, 'unknown-miner', cause).outcome).toBe('destroyed');
      const loot = engine.lootManager.getAll();
      expect(loot.filter((drop) => drop.kind === 'points').map((drop) => drop.points)).toEqual([
        ROID.POINTS_SMALL,
      ]);
      expect(
        loot
          .filter((drop) => drop.kind === 'shard')
          .map((drop) => ({ position: drop.position, mass: drop.mass, points: drop.points }))
      ).toEqual([{ position: { x: 20, y: 30 }, mass: 0.25, points: GROWTH.SHARD_SCORE }]);
      expect(
        loot
          .filter((drop) => isEquipmentId(drop.kind))
          .map((drop) => ({
            kind: drop.kind,
            position: drop.position,
          }))
      ).toEqual(cause === 'laser' ? [{ kind: 'resource_tap', position: { x: 20, y: 30 } }] : []);
    }
  );

  test('a terminal metal hit can leave equipment after earlier chips leave no rewards', () => {
    engine = new GameEngine(7);
    addSmallAsteroid(engine, 'terminal-metal');
    const rock = engine.asteroidManager.getAsteroid('terminal-metal');
    assert.ok(rock);
    rock.material = 'metal';
    rock.health = 75;
    rock.maxHealth = 75;
    for (let hit = 0; hit < 2; hit++) {
      expect(engine.asteroidMining.hit(rock.id, 'unknown-miner').outcome).toBe('damaged');
      expect(engine.lootManager.getAll()).toEqual([]);
    }
    expect(engine.asteroidMining.hit(rock.id, 'unknown-miner').outcome).toBe('destroyed');
    expect(
      engine.lootManager
        .getAll()
        .filter((drop) => isEquipmentId(drop.kind))
        .map((drop) => drop.kind)
    ).toEqual(['resource_tap']);
    expect(engine.lootManager.getAll().find((drop) => drop.kind === 'shard')?.mass).toBe(0.75);
  });

  test('a frame collects a shard as cargo without changing hull mass or health', () => {
    const ws = new RecordingSocket();
    const player = engine.addPlayer('p1', 'Pilot', ws, { x: 20, y: 30 });
    engine.entityManager.updateEntity('p1', { spawnProtectionTimer: 0 });
    addSmallAsteroid(engine, 'roid-1', 12);
    engine.asteroidMining.hit('roid-1', player.id, 'laser');
    const beforeMass = player.mass;
    const beforeHealth = { health: player.health, maxHealth: player.maxHealth };

    const drops = engine.lootManager.getAll();
    expect(drops).toHaveLength(2);
    engine.advanceOneFrame();
    expect(player.mass).toBe(beforeMass);
    expect(player).toMatchObject(beforeHealth);
    expect(player.cargo).toBe(ROID.POINTS_SMALL + GROWTH.SHARD_SCORE);
    expect(
      engine.lootManager
        .getAll()
        .filter((drop) => drops.some((original) => original.id === drop.id))
    ).toEqual([]);
    const broadcaster = new GameStateBroadcaster(engine);
    broadcaster.negotiateSnapshot(ws);
    broadcaster.broadcastGameState();
    broadcaster.broadcastGameState();
    expect(engine.getPlayer(player.id)).toBe(player);
    expect(player.ws).toBe(ws);
    const notifications = ws.inbox.filter((message) => message.type === 'lootCollected');
    expect(notifications).toHaveLength(2);
    expect(notifications.map((message) => message.data)).toEqual(
      expect.arrayContaining(
        drops.map((drop) => ({
          eventId: expect.any(String),
          lootId: drop.id,
          collectorId: player.id,
          kind: drop.kind,
          position: { x: 20, y: 30 },
        }))
      )
    );
    expect(engine.lootCollection.drainCollections()).toEqual([]);
  });

  test('returning for the same points drop creates a distinct collection receipt', () => {
    const player = engine.addPlayer('p1', 'Pilot', new RecordingSocket(), { x: 20, y: 30 });
    player.spawnProtectionTimer = 0;
    player.cargo = cargoCapacity(player.kitId) - GROWTH.SHARD_SCORE - 1;
    addSmallAsteroid(engine, 'partial-rock', 12);
    engine.asteroidMining.hit('partial-rock', player.id, 'laser');
    const points = engine.lootManager.getAll().find((drop) => drop.kind === 'points');
    assert.ok(points && typeof points.points === 'number');
    player.position = { ...points.position };
    engine.lootCollection.collect();
    const first = engine.lootCollection
      .drainCollections()
      .find((event) => event.lootId === points.id);
    assert.ok(first);
    expect(player.cargo).toBe(cargoCapacity(player.kitId));
    expect(engine.lootManager.getAll().find((drop) => drop.id === points.id)?.points).toBe(
      points.points - 1
    );
    expect(first).toMatchObject({ collectorId: player.id, lootId: points.id, kind: 'points' });
    player.cargo = 0;
    engine.lootCollection.collect();
    const second = engine.lootCollection
      .drainCollections()
      .find((event) => event.lootId === points.id);
    assert.ok(second);
    expect(second).toMatchObject({ collectorId: player.id, lootId: points.id, kind: 'points' });
    expect(player.cargo).toBe(points.points - 1);
    expect(engine.lootManager.getAll().some((drop) => drop.id === points.id)).toBe(false);
    expect(first.eventId).toEqual(expect.any(String));
    expect(second.eventId).toEqual(expect.any(String));
    expect(second.eventId).not.toBe(first.eventId);
  });

  test.each(['last pilot leaves', 'world reset'] as const)(
    '%s discards pickup feedback before another pilot joins',
    (ending) => {
      const player = engine.addPlayer('p1', 'Pilot', new RecordingSocket(), { x: 20, y: 30 });
      addSmallAsteroid(engine, 'roid-1');
      engine.asteroidMining.hit('roid-1', player.id, 'laser');
      engine.lootCollection.collect();
      expect(engine.lootManager.getAll()).toEqual([]);
      if (ending === 'last pilot leaves') {
        engine.removePlayer(player.id);
        expect(engine.pause.paused()).toBe(true);
      } else {
        engine.resetForTesting();
      }
      const nextSocket = new RecordingSocket();
      engine.addPlayer('next', 'Next', nextSocket, { x: 0, y: 0 });
      const broadcaster = new GameStateBroadcaster(engine);
      broadcaster.negotiateSnapshot(nextSocket);
      broadcaster.broadcastGameState();
      expect(nextSocket.received('lootCollected')).toEqual([]);
      expect(engine.lootCollection.drainCollections()).toEqual([]);
    }
  );

  test('shooting a shard detonates it while preserving every crew hull', () => {
    const ws = new RecordingSocket();
    const shooter = engine.addPlayer('p1', 'Pilot', ws, { x: 20, y: 30 });
    const bystander = engine.addPlayer('p2', 'Near', ws, { x: 36, y: 30 });
    engine.entityManager.updateEntity('p1', { spawnProtectionTimer: 0 });
    engine.entityManager.updateEntity('p2', { spawnProtectionTimer: 0 });
    addSmallAsteroid(engine, 'roid-1', 12);
    engine.asteroidMining.hit('roid-1', shooter.id, 'laser');
    const shard = engine.lootManager.getAll().find((drop) => drop.kind === 'shard');
    assert.ok(shard, 'shard loot');

    const healthBefore = bystander.health;
    const blast = engine.laserCombat.explodeLoot(shooter.id, shard.id);

    expect(blast.success).toBe(true);
    expect(engine.lootManager.getAll().filter((drop) => drop.kind !== 'points')).toHaveLength(0);
    expect(bystander.health).toBe(healthBefore);
    expect(shooter.health).toBe(100);
  });

  test('blast pushes small roids away and leaves big ones', () => {
    const ws = new RecordingSocket();
    const shooter = engine.addPlayer('p1', 'Pilot', ws, { x: 0, y: 0 });
    engine.entityManager.updateEntity('p1', { spawnProtectionTimer: 0 });
    engine.asteroidLifecycle.insert({
      id: 'seed-roid',
      position: { x: 0, y: 0 },
      velocity: { x: 0, y: 0 },
      size: 12,
      jaggedness: 0.5,
      rotation: 0,
      angularVelocity: 0,
      health: 10,
      maxHealth: 10,
      vertices: 8,
      offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    });
    engine.asteroidLifecycle.insert({
      id: 'small-1',
      position: { x: 10, y: 0 },
      velocity: { x: 0, y: 0 },
      size: 12,
      jaggedness: 0.5,
      rotation: 0,
      angularVelocity: 0,
      health: 10,
      maxHealth: 10,
      vertices: 8,
      offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    });
    engine.asteroidLifecycle.insert({
      id: 'big-1',
      position: { x: 12, y: 0 },
      velocity: { x: 0, y: 0 },
      size: 50,
      jaggedness: 0.5,
      rotation: 0,
      angularVelocity: 0,
      health: 10,
      maxHealth: 10,
      vertices: 8,
      offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    });

    engine.asteroidMining.hit('seed-roid', shooter.id, 'laser');
    const shard = engine.lootManager.getAll().find((drop) => drop.kind === 'shard');
    assert.ok(shard, 'shard loot');
    const blast = engine.laserCombat.explodeLoot(shooter.id, shard.id);

    expect(blast.success).toBe(true);
    expect(blast.pushedAsteroidIds).toContain('small-1');
    expect(blast.pushedAsteroidIds).not.toContain('big-1');
    expect(engine.asteroidManager.getAsteroid('small-1')?.velocity.x).toBeGreaterThan(0);
    expect(engine.asteroidManager.getAsteroid('big-1')?.velocity.x).toBe(0);
  });

  test('a burning asteroid holds its course through a shard blast that pushes an unpowered neighbour', () => {
    const shooter = engine.addPlayer('p1', 'Pilot', new RecordingSocket(), { x: 0, y: 0 });
    shooter.spawnProtectionTimer = 0;
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    addSmallAsteroid(engine, 'seed-roid');
    expect(engine.asteroidMining.hit('seed-roid', shooter.id, 'laser').outcome).toBe('destroyed');
    const shard = engine.lootManager.getAll().find((drop) => drop.kind === 'shard');
    assert.ok(shard, 'shard loot');
    // Both rocks sit 40 units from the shard, well inside the 92-unit reach of a size-12 rock.
    addSmallAsteroid(engine, 'burning', 12, { x: shard.position.x + 40, y: shard.position.y });
    addSmallAsteroid(engine, 'drifting', 12, { x: shard.position.x - 40, y: shard.position.y });
    engine.asteroidLifecycle.update('burning', {
      boost: { phase: 'burning', ownerId: shooter.id, angle: 0 },
    });
    const burning = engine.asteroidManager.getAsteroid('burning');
    const drifting = engine.asteroidManager.getAsteroid('drifting');
    assert.ok(burning?.boost?.phase === 'burning' && drifting);
    const burningBefore = { ...burning.velocity };
    const driftingBefore = { ...drifting.velocity };

    const blast = engine.laserCombat.explodeLoot(shooter.id, shard.id);

    expect(blast.success).toBe(true);
    expect(engine.asteroidManager.getAsteroid('burning')?.velocity).toEqual(burningBefore);
    expect(engine.asteroidManager.getAsteroid('drifting')?.velocity.x).toBeLessThan(
      driftingBefore.x
    );
    expect(blast.pushedAsteroidIds).toEqual(['drifting']);
  });

  test('blast reaches its exact edge without reading rocks beyond it', () => {
    // A rock qualifies only when `size <= SMALL_ROID_MAX` (24) and within
    // `RADIUS + size` (80 + size), so 104 bounds every possible push. Reading
    // `boost` is the loop's first act, so a distant rock that is examined at all
    // increments the counter.
    let distantReads = 0;
    const ws = new RecordingSocket();
    const shooter = engine.addPlayer('p1', 'Pilot', ws, { x: 0, y: 0 });
    engine.entityManager.updateEntity('p1', { spawnProtectionTimer: 0 });
    const place = (id: string, x: number, size: number) => {
      engine.asteroidLifecycle.insert({
        id,
        position: { x, y: 0 },
        velocity: { x: 0, y: 0 },
        size,
        jaggedness: 0.5,
        rotation: 0,
        angularVelocity: 0,
        health: 10,
        maxHealth: 10,
        vertices: 8,
        offsets: [1, 1, 1, 1, 1, 1, 1, 1],
      });
    };
    place('seed-roid', 0, 12);
    place('edge', 92, 12); // d === 80 + 12 exactly; the predicate is `<=`
    place('past-edge', 93, 12); // one unit beyond the same reach
    // Candidates are cell-granular, so these sit several cells out: a rock
    // sharing the blast's own cells is a legitimate candidate the exact
    // predicates reject, while these must never be looked at.
    const countRead = () => {
      distantReads++;
      return undefined;
    };
    for (const [index, x] of [2000, 4000, 8000, 16_000].entries()) {
      const id = `far-${index}`;
      place(id, x, 12);
      const row = engine.asteroidManager.getAsteroid(id);
      assert.ok(row, id);
      Object.defineProperty(row, 'boost', { get: countRead });
    }

    engine.asteroidMining.hit('seed-roid', shooter.id, 'laser');
    const shard = engine.lootManager.getAll().find((drop) => drop.kind === 'shard');
    assert.ok(shard, 'shard loot');
    distantReads = 0;
    const blast = engine.laserCombat.explodeLoot(shooter.id, shard.id);

    expect(blast.success).toBe(true);
    expect(blast.pushedAsteroidIds).toContain('edge');
    expect(blast.pushedAsteroidIds).not.toContain('past-edge');
    expect(engine.asteroidManager.getAsteroid('edge')?.velocity.x).toBeGreaterThan(0);
    expect(engine.asteroidManager.getAsteroid('past-edge')?.velocity.x).toBe(0);
    expect(distantReads).toBe(0);
  });

  test('a shot still in flight when its pilot dies stops at a shard without detonating it', () => {
    const shooter = engine.addPlayer('p1', 'Pilot', new RecordingSocket(), { x: 0, y: 0 });
    shooter.spawnProtectionTimer = 0;
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    parkSatellitePickups(engine.satellitePickupManager);
    engine.spiderField.clear();
    addSmallAsteroid(engine, 'seed-roid', 12, { x: 200, y: 0 });
    expect(engine.asteroidMining.hit('seed-roid', shooter.id, 'laser').outcome).toBe('destroyed');
    const shard = engine.lootManager.getAll().find((drop) => drop.kind === 'shard');
    assert.ok(shard, 'shard loot');
    // Off the shot's line, inside the blast it would take.
    addSmallAsteroid(engine, 'neighbour', 12, { x: 200, y: 40 });
    const neighbour = engine.asteroidManager.getAsteroid('neighbour');
    assert.ok(neighbour);
    const neighbourBefore = { ...neighbour.velocity };
    engine.laserCombat.observeFixtureShots('test', [shooter.id]);
    const shot = engine.laserCombat.spawn(shooter.id, { x: 0, y: 0 }, { x: 20, y: 0 });
    assert.ok(shot);
    const pose = { ...shooter.position };

    expect(engine.shipDamage.apply(shooter.id, 'asteroid', 1e3).isDestroyed).toBe(true);
    expect(shooter.respawnTimer).toBeDefined();
    expect(shooter.position).toEqual(pose);
    for (let frame = 0; frame < 20 && engine.laserCombat.shots().length > 0; frame++) {
      engine.laserCombat.advance();
    }

    expect(engine.laserCombat.shots()).toEqual([]);
    expect(engine.laserCombat.getFixtureCombatEvidence().events).toContainEqual(
      expect.objectContaining({
        kind: 'terminal',
        projectileId: shot.id,
        reason: 'loot',
        targetId: shard.id,
      })
    );
    expect(engine.lootManager.getAll().some((drop) => drop.id === shard.id)).toBe(true);
    expect(engine.laserCombat.drainLootBlasts()).toEqual([]);
    expect(engine.asteroidManager.getAsteroid('neighbour')?.velocity).toEqual(neighbourBefore);
  });

  test('reset clears shards with the rest of the world', () => {
    const ws = new RecordingSocket();
    engine.addPlayer('p1', 'Pilot', ws, { x: 0, y: 0 });
    addSmallAsteroid(engine, 'roid-1', 12);
    engine.asteroidMining.hit('roid-1', 'p1', 'laser');
    expect(engine.getDiagnostics().loot).toBe(2);

    engine.resetForTesting();
    expect(engine.lootManager.getAll().filter((drop) => drop.kind !== 'points')).toHaveLength(0);
    expect(engine.getDiagnostics().loot).toBe(0);
  });

  test.each(['broadcast', 'last pilot leaves', 'world reset'] as const)(
    '%s handles laser-created blast feedback without replaying a detonation',
    (ending) => {
      const blastEffect = vi.spyOn(engine.laserCombat, 'explodeLoot');
      try {
        const socket = new RecordingSocket();
        const shooter = engine.addPlayer('blast-pilot', 'Pilot', socket, { x: 0, y: 0 });
        for (const rock of engine.asteroidManager.getAllAsteroids()) {
          engine.asteroidLifecycle.remove(rock.id);
        }
        parkSatellitePickups(engine.satellitePickupManager);
        const expected: ReturnType<LaserCombat['drainLootBlasts']> = [];
        for (const id of ['first-blast', 'second-blast']) {
          addSmallAsteroid(engine, id);
          expect(engine.asteroidMining.hit(id, shooter.id, 'laser').outcome).toBe('destroyed');
          const shard = engine.lootManager.getAll().find((drop) => drop.kind === 'shard');
          assert.ok(shard);
          const origin = { ...shard.position };
          const shot = engine.laserCombat.spawn(shooter.id, origin, { x: 0, y: 0 });
          assert.ok(shot);
          expect(engine.laserCombat.resolveSpawned(shot.id)).toEqual([]);
          expect(shot.hasExploded).toBe(true);
          expect(engine.lootManager.getAll().some((drop) => drop.id === shard.id)).toBe(false);
          expect(engine.laserCombat.shots()).toEqual([]);
          expected.push({
            lootId: shard.id,
            position: origin,
            radius: LOOT_BLAST.RADIUS,
            shooterId: shooter.id,
          });
          const effect = blastEffect.mock.results.at(-1);
          assert.ok(effect?.type === 'return' && effect.value.origin);
          effect.value.origin.x += 1000;
        }
        if (ending === 'broadcast') {
          const broadcaster = new GameStateBroadcaster(engine);
          broadcaster.negotiateSnapshot(socket);
          broadcaster.broadcastGameState();
          broadcaster.broadcastGameState();
          expect(engine.getPlayer(shooter.id)).toBe(shooter);
          expect(shooter.ws).toBe(socket);
          expect(socket.received('lootExploded').map((message) => message.data)).toEqual(expected);
        } else if (ending === 'last pilot leaves') {
          engine.removePlayer(shooter.id);
          expect(engine.pause.paused()).toBe(true);
        } else {
          engine.resetForTesting();
        }
        expect(engine.laserCombat.drainLootBlasts()).toEqual([]);
      } finally {
        blastEffect.mockRestore();
      }
    }
  );
});
