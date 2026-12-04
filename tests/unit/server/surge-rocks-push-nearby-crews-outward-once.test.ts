/* @vitest-environment node */
import { expect, test } from 'vitest';
import type { GameEntity } from '../../../server/core/EntityManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { sectorDeposits } from '../../../server/world/depositLayout';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { SHIP } from '../../../shared/constants/gameplay';
import { isAsteroidDto } from '../../../shared/snapshotDto';
import { SURGE, SURGE_LIFETIME_FRAMES, sectorHostsSurge } from '../../../shared/surgeRock';
import { WORLD } from '../../../shared/world';
import type { AsteroidData, Position } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import {
  GameServerWorld,
  type Pilot,
  useQuietServerConsole,
} from '../scenarios/support/gameServerWorld';

useQuietServerConsole();

/** Independent of the shared helper: four and five times the cruise cap. */
const PUSH = 4 * 1.40625;
const CAP = 5 * 1.40625;
const SCOUT_HULL = SHIP.SIZE / 2;

function rock(id: string, position: Position, surge: boolean): AsteroidData {
  return {
    id,
    position: { ...position },
    velocity: { x: 0, y: 0 },
    size: 24,
    material: 'ice',
    jaggedness: 0.5,
    rotation: 0,
    angularVelocity: 0,
    health: 40,
    maxHealth: 40,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    ...(surge ? { phenomenon: { kind: 'surge' as const } } : {}),
  };
}

function epoch(actor: GameEntity): number {
  const motion = actor.playerMotion;
  if (!motion) {
    throw new Error(`${actor.id} has no motion session`);
  }
  return motion.epoch;
}

function breakRock(world: GameServerWorld, id: string, shooter: Pilot): void {
  const hit = world.engine.asteroidMining.apply(id, shooter.id);
  expect(hit.outcome).toBe('destroyed');
  // The same delivery the frame gives an authoritative laser hit.
  world.engine.asteroidHitFeedback.emit([hit]);
}

function runRing(world: GameServerWorld): void {
  for (let frame = 0; frame < SURGE_LIFETIME_FRAMES + 5; frame++) {
    world.engine.advanceOneFrame();
  }
}

test('breaking a surge rock pushes both nearby pilots outward once at a capped speed', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const resting = world.join('Resting', { x: origin.x + 150, y: origin.y });
    const cruising = world.join('Cruising', { x: origin.x, y: origin.y + 200 });
    const distant = world.join('Distant', {
      x: origin.x - (SURGE.maxRadius + SCOUT_HULL + 40),
      y: origin.y,
    });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    const restingShip = world.entity(resting);
    const cruisingShip = world.entity(cruising);
    const distantShip = world.entity(distant);
    restingShip.velocity = { x: 0, y: 0 };
    // Already flying outward at three times cruise: the push must clamp, not add.
    cruisingShip.velocity = { x: 0, y: 3 * 1.40625 };
    distantShip.velocity = { x: 0, y: 0 };
    const healthBefore = [restingShip.health, cruisingShip.health];
    const restingEpoch = epoch(restingShip);
    const cruisingEpoch = epoch(cruisingShip);
    const distantEpoch = epoch(distantShip);

    breakRock(world, 'surge', distant);
    runRing(world);

    expect(restingShip.velocity.x).toBeCloseTo(PUSH, 9);
    expect(restingShip.velocity.y).toBeCloseTo(0, 9);
    expect(cruisingShip.velocity.x).toBeCloseTo(0, 9);
    expect(cruisingShip.velocity.y).toBeCloseTo(CAP, 9);
    // Exactly one server impulse each: one new motion epoch, never a second push.
    expect(epoch(restingShip)).toBe(restingEpoch + 1);
    expect(epoch(cruisingShip)).toBe(cruisingEpoch + 1);
    expect([restingShip.health, cruisingShip.health]).toEqual(healthBefore);

    // The pilot beyond the ring's full radius is untouched.
    expect(distantShip.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(distantShip)).toBe(distantEpoch);

    // The client adopts the push through its own snapshot epoch, as for a ram.
    world.broadcastGameState();
    const seen = world.snapshot(resting).entities.find((row) => row.id === resting.id);
    expect(seen?.playerMotion?.epoch).toBe(restingEpoch + 1);
    expect(seen?.velocity.x).toBeCloseTo(PUSH, 2);
  } finally {
    world.dispose();
  }
});

test('an ordinary rock breaks without a ring or a push', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const pilot = world.join('Pilot', { x: origin.x + 100, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('plain', origin, false));
    const ship = world.entity(pilot);
    ship.velocity = { x: 0, y: 0 };
    const before = epoch(ship);
    pilot.socket.clear();

    breakRock(world, 'plain', pilot);
    runRing(world);
    world.broadcastGameState();

    expect(pilot.socket.received('asteroidDestroy')).toHaveLength(1);
    expect(pilot.socket.received('surgeRing')).toEqual([]);
    expect(ship.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(ship)).toBe(before);
  } finally {
    world.dispose();
  }
});

test('only pilots within interest hear the ring', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const near = world.join('Near', { x: origin.x + 1_000, y: origin.y });
    const far = world.join('Far', { x: origin.x + WORLD.interestRadius + 500, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    near.socket.clear();
    far.socket.clear();

    breakRock(world, 'surge', near);
    world.engine.advanceOneFrame();
    world.broadcastGameState();

    expect(near.socket.received('surgeRing').map((message) => message.data)).toEqual([
      { ringId: 'surge:1', asteroidId: 'surge', origin },
    ]);
    // The shatter itself is world-wide; the ring is not.
    expect(far.socket.received('asteroidDestroy')).toHaveLength(1);
    expect(far.socket.received('surgeRing')).toEqual([]);

    // A ring is announced once, not on every broadcast it lives through.
    near.socket.clear();
    world.engine.advanceOneFrame();
    world.broadcastGameState();
    expect(near.socket.received('surgeRing')).toEqual([]);
  } finally {
    world.dispose();
  }
});

test('a pilot near the deadly world rim is never pushed toward it', () => {
  const world = new GameServerWorld();
  try {
    // Just inside the rim guard band, with the rock farther in.
    const edge = { x: WORLD.radius - SURGE.rimGuard + 50, y: 0 };
    const origin = { x: edge.x - 200, y: 0 };
    const pilot = world.join('Edge', edge);
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    const ship = world.entity(pilot);
    ship.velocity = { x: 0, y: 0 };
    const before = epoch(ship);

    breakRock(world, 'surge', pilot);
    runRing(world);

    expect(ship.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(ship)).toBe(before);
  } finally {
    world.dispose();
  }
});

test('a ring in flight does not survive a restart, while the surge rock itself is saved', () => {
  const store = new WorldStore(':memory:');
  const origin = { x: 600, y: -400 };
  const waiting = { x: origin.x + 380, y: origin.y };
  const engine = new GameEngine(123, undefined, new InlineWorldPersistence(store));
  let restored: GameEngine | undefined;
  try {
    const socket = new RecordingSocket();
    const pilot = engine.addPlayer('pilot', 'Pilot', socket, waiting);
    engine.pilotSessions.register({ actor: pilot, socket });
    pilot.position = { ...waiting };
    for (const row of engine.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(row.id);
    }
    engine.asteroidLifecycle.insert(rock('surge-broken', origin, true));
    engine.asteroidLifecycle.insert(rock('surge-kept', { x: origin.x, y: origin.y - 300 }, true));
    expect(engine.asteroidMining.apply('surge-broken', pilot.id).outcome).toBe('destroyed');
    // The front is still far short of the waiting pilot when the process stops.
    for (let frame = 0; frame < 10; frame++) {
      engine.advanceOneFrame();
    }
    expect(pilot.velocity).toEqual({ x: 0, y: 0 });
    engine.checkpointWorld();
    engine.stopGameLoop();

    restored = new GameEngine(123, undefined, new InlineWorldPersistence(store));
    const resumedSocket = new RecordingSocket();
    const resumed = restored.addPlayer('returning', 'Returning', resumedSocket, waiting);
    restored.pilotSessions.register({ actor: resumed, socket: resumedSocket });
    resumed.position = { ...waiting };
    resumed.velocity = { x: 0, y: 0 };
    const before = epoch(resumed);
    expect(restored.getAsteroid('surge-kept')?.phenomenon).toEqual({ kind: 'surge' });
    expect(restored.getAsteroid('surge-broken')).toBeUndefined();

    for (let frame = 0; frame < SURGE_LIFETIME_FRAMES; frame++) {
      restored.advanceOneFrame();
    }
    expect(restored.surgeRings.drainIgnitions()).toEqual([]);
    expect(resumed.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(resumed)).toBe(before);

    // The saved surge rock still works after the restart.
    expect(restored.asteroidMining.apply('surge-kept', resumed.id).outcome).toBe('destroyed');
    expect(restored.surgeRings.drainIgnitions()).toEqual([
      {
        ringId: 'surge-kept:1',
        asteroidId: 'surge-kept',
        origin: { x: origin.x, y: origin.y - 300 },
      },
    ]);
  } finally {
    engine.stopGameLoop();
    restored?.stopGameLoop();
  }
});

test('the last pilot leaving stops a ring, so returning crews are not pushed by it', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const leaver = world.join('Leaver', { x: origin.x + 380, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    breakRock(world, 'surge', leaver);
    world.engine.advanceOneFrame();
    world.disconnect(leaver);
    world.engine.removePlayer(leaver.id);
    world.engine.updatePauseState();
    expect(world.engine.isGamePaused()).toBe(true);

    const returning = world.join('Returning', { x: origin.x + 380, y: origin.y });
    const ship = world.entity(returning);
    ship.velocity = { x: 0, y: 0 };
    const before = epoch(ship);
    runRing(world);
    expect(ship.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(ship)).toBe(before);
  } finally {
    world.dispose();
  }
});

test('surge rocks are rare generated slots that regrow identically', () => {
  const seed = 0x5eed;
  let hosts = 0;
  let sectors = 0;
  for (let y = -8; y <= 8; y++) {
    for (let x = -8; x <= 8; x++) {
      sectors++;
      const rows = sectorDeposits(seed, x, y);
      const surges = rows.filter((row) => row.phenomenon?.kind === 'surge');
      expect(surges.length).toBeLessThanOrEqual(1);
      if (!sectorHostsSurge(x, y, seed)) {
        expect(surges).toEqual([]);
        continue;
      }
      const [surge] = surges;
      if (!surge) {
        continue;
      }
      hosts++;
      // A marked slot keeps its generated identity and every other property.
      expect(surge.id.startsWith(`deposit-${seed}-${x}-${y}-`)).toBe(true);
      expect(surge.glowtoy).toBeUndefined();
      expect(surge.contourRider).toBeUndefined();
      const again = sectorDeposits(seed, x, y).find((row) => row.id === surge.id);
      expect(again).toEqual(surge);
    }
  }
  // One sector in six by construction; far from every sector, and never none.
  expect(hosts).toBeGreaterThan(0);
  expect(hosts).toBeLessThan(sectors / 3);
});

test('snapshots and saves accept only the bare surge marker', () => {
  const base = rock('marker', { x: 0, y: 0 }, true);
  expect(isAsteroidDto(base)).toBe(true);
  expect(isAsteroidDto({ ...base, phenomenon: { kind: 'pull' } })).toBe(false);
});
