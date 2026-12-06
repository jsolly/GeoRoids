/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, test } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { DAMAGE } from '../../../shared/constants/gameplay';
import { WORLD } from '../../../shared/world';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';

function crew() {
  const engine = new GameEngine(82);
  const shooter = engine.addPlayer('miner', 'Miner', new RecordingSocket(), {
    x: WORLD.radius - 1000,
    y: 0,
  });
  const teammate = engine.addPlayer(
    'hauler',
    'Hauler',
    new RecordingSocket(),
    { x: WORLD.radius - 60, y: 0 },
    'hauler'
  );
  shooter.spawnProtectionTimer = 0;
  teammate.spawnProtectionTimer = 0;
  for (const fieldRock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(fieldRock.id);
  }
  return { engine, shooter, teammate };
}

function rock(id: string, x: number): AsteroidData {
  return {
    id,
    position: { x, y: 0 },
    velocity: { x: 0, y: 0 },
    size: 10,
    health: 10,
    maxHealth: 10,
    material: 'ice',
    jaggedness: 0.5,
    rotation: 0,
    angularVelocity: 0,
    vertices: 4,
    offsets: [1, 1, 1, 1],
  };
}

test('a pilot cannot inject an inward laser from beyond the world wall', () => {
  const { engine, shooter } = crew();
  shooter.position = { x: WORLD.radius - 30, y: 0 };
  expect(
    engine.laserCombat.spawnPlayer(shooter.id, { x: WORLD.radius + 1, y: 0 }, { x: -3, y: 0 })
  ).toBeNull();
  expect(engine.laserCombat.shots()).toEqual([]);
});

test('a muzzle exactly on the wall still fires a reflected shot into the world', () => {
  const { engine, shooter } = crew();
  shooter.position = { x: WORLD.radius - 30, y: 0 };
  const shot = engine.laserCombat.spawnPlayer(
    shooter.id,
    { x: WORLD.radius, y: 0 },
    { x: 3, y: 0 }
  );
  assert(shot);
  engine.laserCombat.advance();
  expect(shot.bounces).toBe(1);
  expect(shot.velocity.x).toBe(-3);
  expect(shot.position.x).toBeLessThan(WORLD.radius);
});

test('a wall ricochet damages the crew hull it meets and is consumed', () => {
  const { engine, shooter, teammate } = crew();
  const beforeShooter = {
    health: shooter.health,
    cargo: shooter.cargo,
    purchases: shooter.purchases,
    score: shooter.score,
  };
  const beforeTeammate = {
    health: teammate.health,
    cargo: teammate.cargo,
    purchases: teammate.purchases,
    score: teammate.score,
  };
  const shot = engine.laserCombat.spawn(
    shooter.id,
    { x: WORLD.radius - 10, y: 0 },
    { x: 100, y: 0 }
  );
  assert(shot);
  expect(engine.laserCombat.advance()).toEqual([]);
  engine.contactCombat.advance();
  expect(shot.bounces).toBe(1);
  expect(shot.hasExploded).toBe(true);
  expect(engine.laserCombat.shots()).toEqual([]);
  expect(teammate.health).toBe(beforeTeammate.health - DAMAGE.LASER_HIT);
  expect(teammate.score).toBe(beforeTeammate.score);
  expect({
    health: shooter.health,
    cargo: shooter.cargo,
    purchases: shooter.purchases,
    score: shooter.score,
  }).toEqual(beforeShooter);
});

test('a throwing ricochet sink sees an exploded registered shot which the next advance removes without another hit', () => {
  const { engine, shooter, teammate } = crew();
  engine.laserCombat.observeFixtureShots('test', [shooter.id]);
  const shot = engine.laserCombat.spawn(
    shooter.id,
    { x: WORLD.radius - 10, y: 0 },
    { x: 100, y: 0 }
  );
  assert(shot);
  const healthBefore = teammate.health;
  const failure = new Error('ricochet delivery failed');
  const targets: string[] = [];
  engine.contactCombat.setSink((result) => {
    targets.push(result.targetId);
    expect(shot.hasExploded).toBe(true);
    expect(engine.laserCombat.shots()).toContain(shot);
    expect(teammate.health).toBe(healthBefore - DAMAGE.LASER_HIT);
    throw failure;
  });

  assert.throws(
    () => engine.laserCombat.advance(),
    (error) => error === failure
  );

  expect(targets).toEqual([teammate.id]);
  expect(shot.hasExploded).toBe(true);
  expect(engine.laserCombat.shots()).toEqual([shot]);
  expect(
    engine.laserCombat
      .getFixtureCombatEvidence()
      .events.filter((event) => event.kind === 'terminal')
  ).toEqual([]);
  expect(engine.laserCombat.advance()).toEqual([]);
  expect(engine.laserCombat.shots()).toEqual([]);
  expect(teammate.health).toBe(healthBefore - DAMAGE.LASER_HIT);
  expect(
    engine.laserCombat
      .getFixtureCombatEvidence()
      .events.filter((event) => event.kind === 'terminal')
  ).toMatchObject([{ projectileId: shot.id, reason: 'already-exploded', targetId: null }]);
});

test('a reflected crew shot mines the asteroid on its returning path exactly once', () => {
  const { engine, shooter, teammate } = crew();
  teammate.position.y = 300;
  const target = rock('returning-path', WORLD.radius - 70);
  engine.asteroidLifecycle.insert(target);
  assert(engine.laserCombat.spawn(shooter.id, { x: WORLD.radius - 10, y: 0 }, { x: 100, y: 0 }));
  const hits = engine.laserCombat.advance();
  expect(hits).toHaveLength(1);
  expect(hits[0]?.asteroidId).toBe(target.id);
  expect(engine.asteroidManager.getAsteroid(target.id)).toBeUndefined();
  expect(engine.laserCombat.shots()).toHaveLength(0);
  const score = shooter.score;
  expect(score).toBe(0);
  expect(
    engine.lootManager.getAll().some((drop) => drop.kind === 'points' && (drop.points ?? 0) > 0)
  ).toBe(true);
  expect(engine.laserCombat.advance()).toEqual([]);
  expect(shooter.score).toBe(score);
});

test('an asteroid before the wall absorbs the shot before any boundary reflection', () => {
  const { engine, shooter } = crew();
  const target = rock('outgoing-path', WORLD.radius - 50);
  engine.asteroidLifecycle.insert(target);
  const shot = engine.laserCombat.spawn(
    shooter.id,
    { x: WORLD.radius - 100, y: 0 },
    { x: 120, y: 0 }
  );
  assert(shot);
  expect(engine.laserCombat.advance()[0]?.asteroidId).toBe(target.id);
  expect(shot.bounces).toBe(0);
});

test.each(['scout', 'hauler'] as const)(
  'a full-health grown %s is destroyed on the boundary',
  (kitId) => {
    const { engine, shooter } = crew();
    shooter.kitId = kitId;
    shooter.mass = 500;
    shooter.maxHealth = 400;
    shooter.health = 400;
    shooter.position = { x: WORLD.radius - 1, y: 0 };
    expect(
      engine.contactCombat.advance().find((hit) => hit.targetId === shooter.id)?.isDestroyed
    ).toBe(true);
    expect(shooter.health).toBe(0);
    expect(shooter.deathCause).toBe('boundary');
    engine.contactCombat.advance();
  }
);
