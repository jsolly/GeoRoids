/* @vitest-environment node */
import { strict as assert } from 'node:assert';
import { describe, expect, test } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import type { LaserCombat } from '../../../server/core/LaserCombat';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { previewChargedReflections } from '../../../shared/asteroidPhenomena';
import { GAME, LASER, ROID } from '../../../shared/constants/gameplay';
import { captureSnapshot } from '../../../shared/snapshotProtocol';
import type { AsteroidData, AsteroidPhenomenon } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';

/** Stored charge of a reflective rock; any other phenomenon has none. */
function reflectorEnergy(phenomenon: AsteroidPhenomenon | undefined): number | undefined {
  return phenomenon?.kind === 'reflective' ? phenomenon.energy : undefined;
}

function arena() {
  const engine = new GameEngine(419);
  const ws = new RecordingSocket();
  const pilot = engine.addPlayer('pilot', 'Pilot', ws, { x: -500, y: 0 }, 'scout');
  delete pilot.spawnProtectionTimer;
  engine.ensureAsteroidField();
  for (const rock of engine.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
  const reflector: AsteroidData = {
    id: 'reflector',
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    size: 32,
    jaggedness: 0,
    rotation: Math.PI / 4,
    angularVelocity: 0,
    health: 75,
    maxHealth: 75,
    vertices: 4,
    offsets: [1, 1, 1, 1],
    material: 'metal',
    phenomenon: { kind: 'reflective', clusterId: 'cluster', energy: 0, maxEnergy: 6 },
  };
  engine.asteroidLifecycle.insert(reflector);
  return { engine, pilot, ws, reflector };
}

function snapshot(engine: GameEngine) {
  return captureSnapshot({
    ...engine.getGameState(),
    playerProjectiles: engine.laserCombat.projectiles(),
  });
}

describe('reflected shots remain authoritative across snapshots and resource collection', () => {
  test('a flat face reverses one shot and fractional energy survives the actual snapshot validator', () => {
    const { engine, reflector } = arena();
    const shot = engine.laserCombat.spawn('pilot', { x: -50, y: 0 }, { x: 40, y: 0 });
    assert.ok(shot, 'initial reflected shot');
    engine.laserCombat.advance();
    expect(shot.velocity.x).toBeCloseTo(-40);
    expect(shot.velocity.y).toBeCloseTo(0);
    expect(shot.bounces).toBe(1);
    expect(shot.energy).toBe(1.5);
    expect(snapshot(engine).playerProjectiles?.[0]?.energy).toBe(1.5);
    const next = engine.laserCombat.spawn('pilot', { x: -50, y: 0 }, { x: 40, y: 0 });
    assert.ok(next, 'second reflected shot');
    next.energy = 1.5;
    engine.laserCombat.advance();
    expect(reflector.phenomenon?.kind === 'reflective' && reflector.phenomenon.energy).toBe(2.5);
    expect(() => snapshot(engine)).not.toThrow();
    next.energy = Number.NaN;
    expect(() => snapshot(engine)).toThrow();
  });

  test('another shot never replays the chord of an already resolved ricochet', () => {
    const { engine, pilot, ws, reflector } = arena();
    const shot = engine.laserCombat.spawn(pilot.id, { x: -50, y: 0 }, { x: 40, y: 20 });
    assert.ok(shot, 'chord test shot');
    engine.laserCombat.advance();
    expect(shot.bounces).toBe(1);
    const blocker: AsteroidData = {
      ...reflector,
      id: 'off-path-rock',
      size: 1,
      material: 'ice',
      position: {
        x: (shot.prevPosition.x + shot.position.x) / 2,
        y: (shot.prevPosition.y + shot.position.y) / 2,
      },
    };
    delete blocker.phenomenon;
    // This tiny rock is on the false start/end chord, outside both actual legs.
    engine.asteroidLifecycle.insert(blocker);
    const before = structuredClone(shot);
    const charge = reflectorEnergy(reflector.phenomenon);
    const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
    handler.handleMessage(
      {
        type: 'shoot',
        id: pilot.id,
        data: {
          laserStart: { ...pilot.position },
          laserDirection: { x: 0, y: -LASER.SPEED / GAME.FPS },
        },
      },
      ws
    );
    expect(engine.laserCombat.shots()).toHaveLength(2);
    expect(shot).toEqual(before);
    expect(engine.getAsteroid(blocker.id)?.health).toBe(75);
    expect(reflectorEnergy(reflector.phenomenon)).toBe(charge);
  });

  test('charging a reflector destroys it once, leaves ordinary salvage, and preserves normal firing', () => {
    const { engine, pilot, reflector } = arena();
    const admitted = new Set<string>();
    const overloadHits: ReturnType<LaserCombat['advance']> = [];
    let destructionOrigin = { ...reflector.position };
    for (let index = 0; index < 6; index++) {
      const shot = engine.laserCombat.spawn(pilot.id, { x: -50, y: 0 }, { x: 40, y: 0 });
      assert.ok(shot, `charge shot ${index + 1} was admitted`);
      expect(admitted.has(shot.id)).toBe(false);
      admitted.add(shot.id);
      if (index === 5) {
        destructionOrigin = { ...reflector.position };
      }
      const hits = engine.laserCombat.advance();
      if (index === 5) {
        overloadHits.push(...hits);
      }
      const state = snapshot(engine);
      if (index < 5) {
        expect(engine.getAsteroid(reflector.id)).toBe(reflector);
        expect(reflector.health).toBe(75);
        expect(reflectorEnergy(reflector.phenomenon)).toBe(index + 1);
        expect(
          reflectorEnergy(state.asteroids.find((rock) => rock.id === reflector.id)?.phenomenon)
        ).toBe(index + 1);
        expect(shot.bounces).toBe(1);
        expect(engine.getLoot()).toHaveLength(0);
      } else {
        expect(state.asteroids.some((rock) => rock.id === reflector.id)).toBe(false);
        expect(shot.hasExploded).toBe(true);
      }
    }
    const overload = overloadHits.find((hit) => hit.asteroidId === reflector.id);
    assert.ok(overload, 'the actual overload shot returns its asteroid outcome');
    expect(overload).toMatchObject({
      applied: true,
      outcome: 'destroyed',
      playerId: pilot.id,
      points: ROID.POINTS_MEDIUM,
      origin: destructionOrigin,
    });
    reflector.position.x += 1000;
    expect(overload.origin).toEqual(destructionOrigin);
    expect(engine.getAsteroid(reflector.id)).toBeUndefined();
    expect(engine.getLoot().filter((drop) => drop.kind === 'shard')).toHaveLength(1);
    const shard = engine.getLoot().find((drop) => drop.kind === 'shard');
    assert.ok(shard, 'ordinary salvage');
    expect(shard.kind).toBe('shard');
    expect(
      Math.hypot(shard.position.x - destructionOrigin.x, shard.position.y - destructionOrigin.y)
    ).toBeLessThan(80);
    const score = pilot.cargo;
    engine.asteroidMining.hit(reflector.id, pilot.id);
    expect(pilot.cargo).toBe(score);
    pilot.position = { ...shard.position };
    engine.lootCollection.collect();
    expect(engine.getLoot().some((drop) => drop.id === shard.id)).toBe(false);
    const collectedScore = pilot.cargo;
    expect(collectedScore).toBeGreaterThan(score);
    engine.lootCollection.collect();
    expect(pilot.cargo).toBe(collectedScore);
    for (let index = 0; index < 7; index++) {
      expect(engine.laserCombat.spawn(pilot.id, { x: 500, y: 500 }, { x: 1, y: 0 })?.energy).toBe(
        1
      );
    }
  });

  test('the aim preview ends at the same energy threshold as an already energized ricochet', () => {
    const { engine, reflector } = arena();
    if (reflector.phenomenon?.kind !== 'reflective') {
      throw new Error('fixture');
    }
    reflector.phenomenon.energy = 4;
    const normal = previewChargedReflections({ x: -50, y: 0 }, { x: 1, y: 0 }, [reflector], 200, 1);
    const energized = previewChargedReflections(
      { x: -50, y: 0 },
      { x: 1, y: 0 },
      [reflector],
      200,
      2
    );
    expect(normal.segments).toHaveLength(2);
    expect(energized.segments).toHaveLength(1);
    expect(energized.termination).toBe('blocked');
    const shot = engine.laserCombat.spawn('pilot', { x: -50, y: 0 }, { x: 40, y: 0 });
    assert.ok(shot, 'threshold shot');
    shot.energy = 2;
    engine.laserCombat.advance();
    expect(shot.hasExploded).toBe(true);
    expect(shot.bounces).toBe(0);
    expect(engine.getAsteroid(reflector.id)).toBeUndefined();
  });

  test('projectile identities never repeat across world reset or a new server instance', () => {
    const { engine } = arena();
    const beforeShot = engine.laserCombat.spawn('pilot', { x: 500, y: 0 }, { x: 1, y: 0 });
    assert.ok(beforeShot, 'pre-reset shot');
    const before = beforeShot.id;
    engine.removePlayer('pilot');
    const afterShot = engine.laserCombat.spawn('pilot', { x: 500, y: 0 }, { x: 1, y: 0 });
    assert.ok(afterShot, 'post-reset shot');
    const after = afterShot.id;
    const restartedShot = new GameEngine().laserCombat.spawn(
      'pilot',
      { x: 500, y: 0 },
      { x: 1, y: 0 }
    );
    assert.ok(restartedShot, 'restarted server shot');
    const restarted = restartedShot.id;
    expect(new Set([before, after, restarted]).size).toBe(3);
  });

  test('world preparation and full reset retain the same shot nonce and monotonic sequence', () => {
    const { engine, pilot } = arena();
    try {
      const first = engine.laserCombat.spawn(pilot.id, { x: 500, y: 0 }, { x: 0, y: 0 });
      assert.ok(first);
      const nonce = first.id.slice(0, -'-pilot-1'.length);
      expect(first.id).toBe(`${nonce}-pilot-1`);
      engine.prepareDiagnosticWorld('combat');
      expect(engine.laserCombat.shots()).toEqual([]);
      const second = engine.laserCombat.spawn(pilot.id, { x: 500, y: 0 }, { x: 0, y: 0 });
      assert.ok(second);
      expect(second.id).toBe(`${nonce}-pilot-2`);
      engine.resetForTesting();
      expect(engine.laserCombat.shots()).toEqual([]);
      const third = engine.laserCombat.spawn(pilot.id, { x: 500, y: 0 }, { x: 0, y: 0 });
      assert.ok(third);
      expect(third.id).toBe(`${nonce}-pilot-3`);
    } finally {
      engine.stopGameLoop();
    }
  });
});
