/* @vitest-environment node */
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { AsteroidManager } from '../../../server/core/AsteroidManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { RNGService } from '../../../server/core/RNGService';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { sectorDeposits } from '../../../server/world/depositLayout';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { RegionalAsteroidField } from '../../../server/world/RegionalAsteroidField';
import {
  type PersistentPilot,
  restorableFlight,
  WorldStore,
} from '../../../server/world/WorldStore';
import { logger } from '../../../setup/serverLogger';
import { DEPOSIT_FIELD } from '../../../shared/constants/gameplay';
import { explorationCellAt, isCellExplored } from '../../../shared/exploration';
import { FURNACES } from '../../../shared/furnaces';
import { createPageSessionId } from '../../../shared/pilotResume';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { getTerrainSeed } from '../../../shared/terrainField';
import { nearbyWorldRows, WORLD } from '../../../shared/world';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import { resolveToolFlights } from '../../support/tool-flight';

const PILOT_TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/u;

const directories: string[] = [];
const stores: WorldStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function database(path: string): WorldStore {
  const store = new WorldStore(path);
  stores.push(store);
  return store;
}
function pilot(engine: GameEngine, id: string, kit: 'scout' | 'hauler', position = { x: 0, y: 0 }) {
  const socket = new RecordingSocket();
  const actor = engine.addPlayer(id, id, socket, position, kit);
  const registered = engine.pilotSessions.register({ actor: actor, socket: socket });
  assert(registered.ok);
  return { actor, socket, token: registered.resumeToken };
}
function cargo(id: string, position: { x: number; y: number }): AsteroidData {
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size: 25,
    material: 'metal',
    ore: 'metal',
    health: 75,
    maxHealth: 75,
    rotation: 0,
    angularVelocity: 0,
    jaggedness: 0.2,
    offsets: [1, 1, 1, 1],
    vertices: 4,
  };
}

test('a restart preserves mined sectors, shared discoveries and offline Scout delivery credit', () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-world-'));
  directories.push(directory);
  const path = join(directory, 'world.sqlite');
  const firstStore = database(path);
  const first = new GameEngine(82, undefined, new InlineWorldPersistence(firstStore));
  const scout = pilot(first, 'scout', 'scout');
  const hauler = pilot(first, 'hauler', 'hauler', { x: 80, y: 0 });
  for (const rock of first.asteroidManager.getAllAsteroids()) {
    first.asteroidLifecycle.remove(rock.id);
  }
  const rock = cargo('delivery', { x: 180, y: 0 });
  first.asteroidLifecycle.insert(rock);
  expect(first.abilities.use(scout.actor.id)).toBe(true);
  resolveToolFlights(first);
  expect(rock.surveyedBy).toEqual(['scout']);
  first.removePlayer('scout');
  expect(first.abilities.use(hauler.actor.id)).toBe(true);
  resolveToolFlights(first);
  const station = FURNACES[0];
  assert(station);
  rock.position = { ...station.position };
  hauler.actor.position = { x: station.position.x + 100, y: station.position.y };
  first.furnaceDeliveries.advance();
  const points = 300;
  const settlement = {
    level: 1,
    points: points * 2,
    resources: { ice: 0, metal: 10, rubble: 0, crystal: 0 },
  };
  expect(first.snapshots.wholeWorld().settlement).toEqual(settlement);
  expect(first.getPlayer('hauler')?.score).toBe(points);
  expect(
    first.furnaceDeliveries
      .drainDeliveries()[0]
      ?.rewards.find((reward) => reward.playerId === 'scout')?.points
  ).toBe(points);
  first.removePlayer('hauler');
  expect(first.pause.paused()).toBe(true);
  firstStore.close();
  stores.splice(stores.indexOf(firstStore), 1);

  const second = new GameEngine(999, undefined, new InlineWorldPersistence(database(path)));
  expect(getTerrainSeed()).toBe(82);
  expect(second.snapshots.wholeWorld().settlement).toEqual(settlement);
  const resumed = second.pilotSessions.resume({
    token: scout.token,
    socket: new RecordingSocket(),
    requestedKit: undefined,
    requestedName: 'Bob',
  });
  assert(resumed.ok);
  expect(resumed.resumeToken).toBe(scout.token);
  expect(resumed.actor.id).toBe('scout');
  expect(resumed.actor.name).toBe('Bob');
  expect(resumed.actor.score).toBe(points);
  expect(resumed.actor.health).toBe(resumed.actor.maxHealth);
  expect(second.asteroidManager.getAsteroid('delivery')).toBeUndefined();
  const cell = explorationCellAt({ x: 900, y: 0 });
  assert(cell !== null);
  expect(isCellExplored(second.snapshots.wholeWorld().exploration, cell)).toBe(true);
  expect(
    second.pilotSessions.resume({ token: 'f'.repeat(64), socket: new RecordingSocket() }).ok
  ).toBe(false);
  // The browser's one key keeps naming the same pilot: a second press of Play moves it.
  const moved = second.pilotSessions.resume({ token: scout.token, socket: new RecordingSocket() });
  assert(moved.ok);
  expect(moved.actor).toBe(resumed.actor);
  expect(moved.resumeToken).toBe(scout.token);
});

test('travelling far across the world loads local ore and a quick return finds mined deposits still missing', () => {
  const engine = new GameEngine(82);
  const traveller = pilot(engine, 'traveller', 'scout');
  const original = engine.asteroidManager
    .getAllAsteroids()
    .find((rock) => Math.abs(rock.position.x) < 1_000 && Math.abs(rock.position.y) < 1_000);
  assert(original);
  engine.asteroidLifecycle.remove(original.id);
  traveller.actor.position = { x: 40_000, y: 24_000 };
  engine.asteroidField.ensure();
  expect(engine.asteroidManager.getAllAsteroids().length).toBeLessThan(
    25 * DEPOSIT_FIELD.PEAK_DEPOSITS
  );
  expect(
    nearbyWorldRows(engine.asteroidManager.getAllAsteroids(), traveller.actor.position).length
  ).toBeGreaterThan(80);
  expect(
    engine.asteroidManager
      .getAllAsteroids()
      .every((rock) => Math.abs(rock.position.x - traveller.actor.position.x) < 5_000)
  ).toBe(true);
  traveller.actor.position = { x: 0, y: 0 };
  engine.asteroidField.ensure();
  expect(engine.asteroidManager.getAsteroid(original.id)).toBeUndefined();
  expect(
    nearbyWorldRows(engine.asteroidManager.getAllAsteroids(), traveller.actor.position).length
  ).toBeGreaterThan(80);
});

test('a drifting deposit crosses into a sleeping sector once and preserves that sector’s native ore', () => {
  const store = database(':memory:');
  const field = new RegionalAsteroidField(82, store.loadSectors());
  const manager = new AsteroidManager(new RNGService(82));
  field.update(manager, [{ x: 0, y: 0 }]);
  const drift = manager.getAllAsteroids()[0];
  assert(drift);
  const originalPosition = { ...drift.position };
  drift.position = { x: 8_200, y: 200 };
  const save = () => {
    store.checkpoint(
      {
        seed: 82,
        startedAt: 1,
        generation: WORLD.generation,
        exploration: [],
      },
      field.checkpoint(manager),
      []
    );
    field.saved();
  };
  save();
  save();
  expect(manager.getAsteroid(drift.id)).toBeUndefined();
  const sleeping = store.loadSector('4,0');
  assert(sleeping);
  expect(sleeping.filter((rock) => rock.id === drift.id)).toHaveLength(1);
  expect(sleeping).toHaveLength(sectorDeposits(82, 4, 0).length + 1);

  field.update(manager, [{ x: 8_200, y: 200 }]);
  const arrived = manager.getAsteroid(drift.id);
  assert(arrived);
  arrived.position = { x: 16_200, y: 200 };
  save();
  expect(store.loadSector('4,0')?.some((rock) => rock.id === drift.id)).toBe(false);
  expect(store.loadSector('8,0')?.filter((rock) => rock.id === drift.id)).toHaveLength(1);
  field.update(manager, [originalPosition]);
  expect(manager.getAsteroid(drift.id)).toBeUndefined();
});

test('a private-token reconnect preserves progress while selecting the Hauler kit', () => {
  const engine = new GameEngine(82);
  const original = pilot(engine, 'scout', 'scout', { x: 200, y: 300 });
  original.actor.score = 450;
  const replacement = new RecordingSocket();
  const resumed = engine.pilotSessions.resume({
    token: original.token,
    socket: replacement,
    requestedKit: 'hauler',
    requestedName: 'Bob',
  });
  assert(resumed.ok);
  expect(resumed.resumeToken).toBe(original.token);
  expect(resumed.supersededSocket).toBe(original.socket);
  expect(engine.getPlayerBySocket(original.socket)).toBeUndefined();
  expect(engine.getPlayerBySocket(replacement)).toBe(original.actor);
  expect(resumed.actor).toBe(original.actor);
  expect(resumed.actor).toMatchObject({
    id: 'scout',
    name: 'Bob',
    kitId: 'hauler',
    cargo: 0,
    purchases: [],
    score: 450,
    ws: replacement,
    position: { x: 200, y: 300 },
  });
  expect(engine.getPlayerCount()).toBe(1);
  engine.stopGameLoop();
});

test('checkpoints store the saved score and a recent flight', () => {
  const store = database(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  const original = pilot(engine, 'scout', 'scout', { x: 200, y: 300 });
  original.actor.score = 450;
  engine.checkpointer.checkpoint();
  const saved = store.loadPilots()[0];
  assert(saved);
  expect(saved).toMatchObject({
    id: 'scout',
    name: 'scout',
    score: 450,
    kitId: 'scout',
    position: { x: 200, y: 300 },
    cargo: 0,
    purchases: [],
  });
  expect(saved.tokenHash).toMatch(PILOT_TOKEN_HASH_PATTERN);
  expect(saved.lastSeenAt).toEqual(expect.any(Number));
  engine.stopGameLoop();
});

test('resuming during an explosion keeps the pending respawn until the server respawns', () => {
  const engine = new GameEngine(82);
  const original = pilot(engine, 'scout', 'scout');
  original.actor.spawnProtectionTimer = 0;
  original.actor.score = 210;
  expect(engine.shipDamage.apply('scout', 'asteroid', original.actor.health).isDestroyed).toBe(
    true
  );
  const remaining = original.actor.respawnTimer;
  const resumed = engine.pilotSessions.resume({
    token: original.token,
    socket: new RecordingSocket(),
  });
  assert(resumed.ok);
  expect(resumed.actor).toBe(original.actor);
  expect(resumed.actor).toMatchObject({
    health: 0,
    cargo: 0,
    purchases: [],
    score: 210,
    exploding: true,
    respawnTimer: remaining,
  });
  assert(remaining !== undefined);
  for (let frame = 0; frame <= remaining; frame++) {
    engine.advanceCombatFrame();
  }
  expect(resumed.actor.health).toBe(resumed.actor.maxHealth);
  expect(resumed.actor.score).toBe(210);
  expect(resumed.actor.exploding).toBe(false);
  expect(resumed.actor.spawnProtectionTimer).toBeGreaterThan(0);
  engine.stopGameLoop();
});

test('a restart preserves the damaged pilot recovery wait across saved flight restoration', () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-regen-'));
  directories.push(directory);
  const path = join(directory, 'world.sqlite');
  const firstStore = database(path);
  const first = new GameEngine(82, undefined, new InlineWorldPersistence(firstStore));
  vi.spyOn(first, 'getServerTime').mockReturnValue(10_000);
  const original = pilot(first, 'damaged', 'scout');
  delete original.actor.spawnProtectionTimer;
  first.shipDamage.apply(original.actor.id, 'asteroid', 20);
  first.removePlayer(original.actor.id);
  first.checkpointer.checkpoint();
  firstStore.close();
  stores.splice(stores.indexOf(firstStore), 1);
  const second = new GameEngine(82, undefined, new InlineWorldPersistence(database(path)));
  vi.spyOn(second, 'getServerTime').mockReturnValue(11_000);
  const resumed = second.pilotSessions.resume({
    token: original.token,
    socket: new RecordingSocket(),
  });
  assert(resumed.ok);
  expect(resumed.actor.health).toBe(80);
  expect(resumed.actor.healthRegenTimer).toBe(240);
  for (let frame = 0; frame < 240; frame++) {
    second.advanceCombatFrame();
  }
  expect(resumed.actor.health).toBe(80);
  second.advanceCombatFrame();
  expect(resumed.actor.health).toBeGreaterThan(80);
});

test('diagnostic rearrangement and last departure preserve saved identity while explicit reset permits a fresh same-ID pilot', () => {
  const store = database(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  const original = pilot(engine, 'persistent', 'scout', { x: 200, y: 300 });
  original.actor.score = 450;
  engine.checkpointer.checkpoint();
  const provenance = engine.pilotLedger.provenance(original.actor.id);
  expect(engine.pilotSessions.transportClosed(original.socket)).toBe(true);
  expect(engine.pilotLedger.has(original.actor.id)).toBe(true);
  engine.prepareDiagnosticWorld('traversal');
  expect(engine.pilotLedger.has(original.actor.id)).toBe(true);
  expect(engine.pilotLedger.provenance(original.actor.id)).toEqual(provenance);
  engine.removePlayer(original.actor.id);
  expect(engine.getPlayerCount()).toBe(0);
  expect(engine.pilotLedger.has(original.actor.id)).toBe(true);
  expect(store.loadPilots().find((saved) => saved.id === original.actor.id)?.score).toBe(450);
  engine.resetForTesting();
  expect(engine.pilotLedger.has(original.actor.id)).toBe(false);
  expect(engine.pilotLedger.checkpointRows()).toEqual([]);
  const socket = new RecordingSocket();
  const replacement = engine.addPlayer(original.actor.id, 'Replacement', socket, { x: 0, y: 0 });
  engine.pilotLedger.capture(replacement.id);
  expect(engine.pilotLedger.has(replacement.id)).toBe(false);
  expect(engine.pilotLedger.checkpointRows()).toEqual([]);
  const registered = engine.pilotSessions.register({ actor: replacement, socket: socket });
  assert(registered.ok);
  expect(registered.resumeToken).not.toBe(original.token);
  engine.checkpointer.checkpoint();
  expect(store.loadPilots()).toHaveLength(1);
  expect(store.loadPilots()[0]?.name).toBe('Replacement');
  engine.stopGameLoop();
});

test('expired transport grace removes and recaptures the latest actor before saved resume without a sweep frame', ({
  onTestFinished,
}) => {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock);
  onTestFinished(() => engine.stopGameLoop());
  const original = pilot(engine, 'grace', 'scout', { x: 200, y: 300 });
  expect(engine.pilotSessions.transportClosed(original.socket)).toBe(true);
  original.actor.score = 450;
  original.actor.cargo = 40;
  original.actor.position = { x: 2_400, y: 1_800 };
  elapsed = Math.max(PLAYER_MOTION.reconnectGraceMs, PLAYER_MOTION.returnToShipMs) + 1;
  const socket = new RecordingSocket();
  const resumed = engine.pilotSessions.resume({ token: original.token, socket: socket });
  assert(resumed.ok);
  expect(resumed.actor).not.toBe(original.actor);
  expect(resumed.resumeToken).toBe(original.token);
  expect(resumed.actor).toMatchObject({ score: 450, cargo: 40, position: { x: 2_400, y: 1_800 } });
  expect(engine.getPlayerCount()).toBe(1);
  expect(engine.getPlayerBySocket(socket)).toBe(resumed.actor);
  expect(engine.getPlayerBySocket(original.socket)).toBeUndefined();
});

test('a solo pilot rejoining after its grace ran out keeps the world running: no pause, no pause save, spiders stay', ({
  onTestFinished,
}) => {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const store = database(':memory:');
  const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
  onTestFinished(() => engine.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const original = pilot(engine, 'grace', 'scout', { x: 200, y: 300 });
  const spider = engine.spiderManager.spawnSpider({ x: 400, y: 300 });
  assert(spider);
  const spiders = () => engine.spiderField.snapshot().spiders.map((body) => body.id);
  expect(spiders()).toContain(spider.id);
  expect(engine.pilotSessions.transportClosed(original.socket)).toBe(true);
  // The grace window has closed, but no frame has run to remove the actor yet.
  elapsed = PLAYER_MOTION.reconnectGraceMs + 1;
  const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');
  const notices = vi.spyOn(logger, 'info');

  const resumed = engine.pilotSessions.resume({
    token: original.token,
    socket: new RecordingSocket(),
  });

  assert(resumed.ok);
  expect(resumed.actor).not.toBe(original.actor);
  expect(engine.getPlayerCount()).toBe(1);
  // Swapping the expired actor for the rejoining one is not the world emptying:
  // the pause's spider suspension and full save never run, and nothing resumes.
  expect(engine.pause.paused()).toBe(false);
  expect(commits).not.toHaveBeenCalled();
  expect(notices).not.toHaveBeenCalledWith('🔄 Game paused - no players online');
  expect(notices).not.toHaveBeenCalledWith('▶️ Game resumed - players are back online');
  expect(spiders()).toContain(spider.id);
});

test('a first pilot whose arrival fails leaves no pilot behind and the world paused', ({
  onTestFinished,
}) => {
  const engine = new GameEngine(82);
  onTestFinished(() => engine.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  // Server startup with nobody connected.
  engine.pause.pauseIfEmpty();
  expect(engine.pause.paused()).toBe(true);
  const failure = new Error('sector admission failed for the first pilot');
  vi.spyOn(engine.asteroidField, 'ensure').mockImplementationOnce(() => {
    throw failure;
  });

  expect(() => engine.addPlayer('newcomer', 'Newcomer', new RecordingSocket())).toThrow(failure);

  // No sessionless hull stays online to keep an empty world running.
  expect(engine.getPlayer('newcomer')).toBeUndefined();
  expect(engine.getPlayerCount()).toBe(0);
  expect(engine.pause.paused()).toBe(true);
});

test('an arrival whose undo also fails reports the arrival and stops the next frame', ({
  onTestFinished,
}) => {
  const engine = new GameEngine(82);
  onTestFinished(() => engine.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  engine.pause.pauseIfEmpty();
  const failure = new Error('sector admission failed for the first pilot');
  const cleanupFailure = new Error('the half-made session could not be released');
  vi.spyOn(engine.asteroidField, 'ensure').mockImplementationOnce(() => {
    throw failure;
  });
  vi.spyOn(engine.pilotSessions, 'abandon').mockImplementationOnce(() => {
    throw cleanupFailure;
  });
  const errors = vi.spyOn(logger, 'error');

  // The arrival's own error is the one the join reports; the failed undo is
  // logged once.
  expect(() => engine.addPlayer('newcomer', 'Newcomer', new RecordingSocket())).toThrow(failure);
  expect(errors).toHaveBeenCalledTimes(1);
  expect(errors).toHaveBeenCalledWith('❌ A failed arrival could not be undone:', cleanupFailure);

  // The half-made pilot is still registered and would keep the world awake,
  // so the next frame stops the server instead of running it.
  expect(engine.getPlayer('newcomer')).toBeDefined();
  expect(() => engine.advanceOneFrame()).toThrow('A failed arrival could not be undone');
});

test('a first join whose credential cannot be saved leaves no pilot, session or saved row, and the world paused', ({
  onTestFinished,
}) => {
  const store = database(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  onTestFinished(() => engine.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  engine.pause.pauseIfEmpty();
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  const failure = new Error('the new pilot credential could not be saved');
  vi.spyOn(engine.pilotLedger, 'recordRegistration').mockImplementationOnce(() => {
    throw failure;
  });
  const errors = vi.spyOn(logger, 'error');
  const socket = new RecordingSocket();
  const joinMessage = {
    type: 'join',
    id: 'newcomer',
    data: {
      name: 'Newcomer',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
    },
  };

  handler.handleMessage(joinMessage, socket);

  // The join reports the step's own error, and the client gets no token.
  expect(errors).toHaveBeenCalledWith('Error handling message', expect.anything(), failure);
  expect(socket.received('joined')).toEqual([]);
  // No pilot holds the socket or keeps the empty world awake, and no saved
  // row names it.
  expect(engine.getPlayer('newcomer')).toBeUndefined();
  expect(engine.getPlayerBySocket(socket)).toBeUndefined();
  expect(engine.pilotLedger.has('newcomer')).toBe(false);
  expect(engine.pause.paused()).toBe(true);
  expect(store.loadPilots()).toEqual([]);

  // The same socket joins cleanly once the step works.
  handler.handleMessage(joinMessage, socket);
  expect(socket.received('joined')).toHaveLength(1);
  expect(engine.getPlayerBySocket(socket)?.id).toBe('newcomer');
  expect(engine.pause.paused()).toBe(false);
});

test('a rejoin whose undo also fails reports that failure once and stops the next frame', ({
  onTestFinished,
}) => {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock);
  onTestFinished(() => engine.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const original = pilot(engine, 'grace', 'scout', { x: 200, y: 300 });
  expect(engine.pilotSessions.transportClosed(original.socket)).toBe(true);
  elapsed = PLAYER_MOTION.reconnectGraceMs + 1;
  const failure = new Error('sector admission failed for the returning pilot');
  const cleanupFailure = new Error('the half-made session could not be released');
  vi.spyOn(engine.asteroidField, 'ensure').mockImplementationOnce(() => {
    throw failure;
  });
  vi.spyOn(engine.pilotSessions, 'abandon').mockImplementation(() => {
    throw cleanupFailure;
  });
  const errors = vi.spyOn(logger, 'error');

  expect(() =>
    engine.pilotSessions.resume({ token: original.token, socket: new RecordingSocket() })
  ).toThrow(failure);

  // One arrival, one undo: its failure is logged once and latched.
  expect(errors).toHaveBeenCalledTimes(1);
  expect(errors).toHaveBeenCalledWith('❌ A failed arrival could not be undone:', cleanupFailure);
  expect(() => engine.advanceOneFrame()).toThrow('A failed arrival could not be undone');
});

test('a resume whose undo also fails leaves the pilot’s saved row on disk through the crash-path shutdown, while the crew’s progress still saves', async ({
  onTestFinished,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-world-'));
  directories.push(directory);
  const path = join(directory, 'world.sqlite');
  const savedPilot = (id: string) => {
    const reader = new WorldStore(path);
    try {
      return reader.loadPilots().find((row) => row.id === id);
    } finally {
      reader.close();
    }
  };
  const first = new GameEngine(82, undefined, new InlineWorldPersistence(new WorldStore(path)));
  onTestFinished(() => first.stopGameLoop());
  const banked = pilot(first, 'banked', 'hauler', { x: 640, y: -320 });
  banked.actor.score = 450;
  banked.actor.cargo = 120;
  banked.actor.health = banked.actor.maxHealth / 2;
  first.removePlayer('banked');
  expect(first.pause.paused()).toBe(true);
  await first.checkpointer.shutdown();
  const saved = savedPilot('banked');
  expect(saved).toMatchObject({ score: 450, cargo: 120, position: { x: 640, y: -320 } });

  const restarted = new GameEngine(82, undefined, new InlineWorldPersistence(new WorldStore(path)));
  onTestFinished(() => restarted.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const crewmate = pilot(restarted, 'crewmate', 'scout');
  const failure = new Error('the registry stored the returning hull, then threw');
  const cleanupFailure = new Error('the half-made session could not be released');
  const register = restarted.entityManager.addPlayer.bind(restarted.entityManager);
  vi.spyOn(restarted.entityManager, 'addPlayer').mockImplementationOnce((...hull) => {
    register(...hull);
    throw failure;
  });
  vi.spyOn(restarted.pilotSessions, 'abandon').mockImplementationOnce(() => {
    throw cleanupFailure;
  });
  const errors = vi.spyOn(logger, 'error');

  expect(() =>
    restarted.pilotSessions.resume({ token: banked.token, socket: new RecordingSocket() })
  ).toThrow(failure);
  // The half-made hull is still registered, with none of the banked progress.
  const halfMade = restarted.getPlayer('banked');
  expect(halfMade).toMatchObject({ score: 0, cargo: 0 });
  // The client's automatic retry before the server stops is refused up front,
  // without running an arrival that would vacate that hull, since no
  // credential could be saved. The refusal is retryable, so the browser keeps
  // the token that resumes the saved row after the restart.
  const handler = new MessageHandler(restarted, new GameStateBroadcaster(restarted));
  const retry = new RecordingSocket();
  handler.handleMessage(
    {
      type: 'join',
      id: 'banked',
      data: {
        name: 'banked',
        resumeToken: banked.token,
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
      },
    },
    retry
  );
  expect(retry.lastReceived('resumeRefused')?.data).toEqual({ reason: 'restarting' });
  expect(retry.received('joined')).toEqual([]);
  expect(errors).toHaveBeenCalledWith(
    'WORLD',
    'held_pilot_arrival_refused',
    expect.objectContaining({ playerId: 'banked' })
  );
  expect([...restarted.pilotLedger.withheld()]).toEqual(['banked']);
  expect(restarted.getPlayer('banked')).toBe(halfMade);
  // Nor does a delivery credit it: the shared total counts no points that no
  // saved pilot holds.
  const settled = restarted.snapshots.wholeWorld().settlement.points;
  expect(restarted.pilotLedger.awardPoints('banked', 50)).toBeUndefined();
  expect(restarted.snapshots.wholeWorld().settlement.points).toBe(settled);
  expect(() => restarted.advanceOneFrame()).toThrow('A failed arrival could not be undone');

  // The crash path stops the loop and flushes once more. The crew's progress
  // still saves; the half-made hull is not captured over the banked row, which
  // stays exactly as it was, token digest included, and the log says so.
  crewmate.actor.score = 900;
  restarted.stopGameLoop();
  await restarted.checkpointer.shutdown();
  expect(savedPilot('banked')).toEqual(saved);
  expect(savedPilot('crewmate')).toMatchObject({ score: 900 });
  expect(errors).toHaveBeenCalledWith(
    'WORLD',
    'world_flush_withheld_pilots',
    expect.objectContaining({ pilots: ['banked'] })
  );

  // After the restart the old token still brings back the banked pilot.
  const third = new GameEngine(82, undefined, new InlineWorldPersistence(database(path)));
  onTestFinished(() => third.stopGameLoop());
  const returned = third.pilotSessions.resume({
    token: banked.token,
    socket: new RecordingSocket(),
  });
  assert(returned.ok);
  expect(returned.actor).toMatchObject({ id: 'banked', score: 450, cargo: 120 });
});

test('a rejoin inside a simulation frame is refused before the expired actor leaves', ({
  onTestFinished,
}) => {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock);
  onTestFinished(() => engine.stopGameLoop());
  const original = pilot(engine, 'grace', 'scout', { x: 200, y: 300 });
  expect(engine.pilotSessions.transportClosed(original.socket)).toBe(true);
  elapsed = PLAYER_MOTION.reconnectGraceMs + 1;

  // Pilots rejoin only from message handlers, between frames.
  expect(() =>
    engine.pause.frame(() => {
      engine.pilotSessions.resume({ token: original.token, socket: new RecordingSocket() });
    })
  ).toThrow('A pilot cannot arrive inside a simulation frame');

  // Nothing was swapped: the expired actor is still the one the next frame drops.
  expect(engine.getPlayer(original.actor.id)).toBe(original.actor);
  expect(engine.pause.paused()).toBe(false);
});

test.for([
  ['the registry refuses the returning hull', 'registry'],
  ['the registry stores the returning hull, then throws', 'stored'],
  ['sector admission fails once the hull is registered', 'admission'],
  ['seeding fails after the pilot session opened', 'seeding'],
] as const)(
  'a solo rejoin that fails after its expired actor left (%s) surfaces the failure and pauses the empty world',
  ([_label, step], { onTestFinished }) => {
    let elapsed = 0;
    const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
    const store = database(':memory:');
    const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
    onTestFinished(() => engine.stopGameLoop());
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const original = pilot(engine, 'grace', 'scout', { x: 200, y: 300 });
    expect(engine.pilotSessions.transportClosed(original.socket)).toBe(true);
    original.actor.score = 450;
    elapsed = PLAYER_MOTION.reconnectGraceMs + 1;
    const failure = new Error(`${step} failed for the returning pilot`);
    const fail = () => {
      throw failure;
    };
    if (step === 'registry') {
      vi.spyOn(engine.entityManager, 'addPlayer').mockImplementationOnce(fail);
    } else if (step === 'stored') {
      const register = engine.entityManager.addPlayer.bind(engine.entityManager);
      vi.spyOn(engine.entityManager, 'addPlayer').mockImplementationOnce((...hull) => {
        register(...hull);
        throw failure;
      });
    } else if (step === 'admission') {
      vi.spyOn(engine.asteroidField, 'ensure').mockImplementationOnce(fail);
    } else {
      vi.spyOn(engine.asteroidField, 'seedFixtures').mockImplementationOnce(fail);
    }
    const registrations = vi.spyOn(engine.pilotLedger, 'recordRegistration');
    const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');

    let thrown: unknown;
    try {
      engine.pilotSessions.resume({ token: original.token, socket: new RecordingSocket() });
    } catch (error) {
      thrown = error;
    }

    // The arrival's own error surfaces unchanged, no half-made pilot stays
    // online to keep the world awake, and the world its expired actor left
    // empty pauses at once with its full save, as a departure would. The saved
    // score is the expired actor's, never a half-restored hull's, and no new
    // token digest replaced the old one, which the server still accepts.
    expect(thrown).toBe(failure);
    expect(registrations).not.toHaveBeenCalled();
    expect(engine.getPlayer(original.actor.id)).toBeUndefined();
    expect(engine.getPlayerCount()).toBe(0);
    expect(engine.pause.paused()).toBe(true);
    expect(commits).toHaveBeenCalledTimes(1);
    expect(store.loadPilots().find((saved) => saved.id === original.actor.id)?.score).toBe(450);
    const returned = engine.pilotSessions.resume({
      token: original.token,
      socket: new RecordingSocket(),
    });
    assert(returned.ok);
    expect(returned.actor).toMatchObject({ id: original.actor.id, score: 450 });
  }
);

test('a hull with no mass is never saved, while the rest of its pilot is', ({ onTestFinished }) => {
  const store = database(':memory:');
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
  onTestFinished(() => engine.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const original = pilot(engine, 'grace', 'scout', { x: 200, y: 300 });
  const crew = pilot(engine, 'hal', 'hauler', { x: -200, y: 300 });
  original.actor.score = 450;
  engine.checkpointer.checkpoint();
  const onDisk = () => store.loadPilots().find((row) => row.id === 'grace');
  const hull = (row: Partial<PersistentPilot> | undefined) => ({
    lastSeenAt: row?.lastSeenAt,
    kitId: row?.kitId,
    position: row?.position,
    velocity: row?.velocity,
    angle: row?.angle,
    mass: row?.mass,
    health: row?.health,
    healthRegenTimer: row?.healthRegenTimer,
  });
  const goodHull = hull(onDisk());
  expect(goodHull.mass).toBe(original.actor.mass);
  const errors = vi.spyOn(logger, 'error');

  // A corrupt hull: whatever left it without mass, no write may keep it, but
  // the pilot's score is still saved and the checkpoint saves every other
  // pilot, every second.
  // Time passes, so a stale hull stamped as recent would show a newer time.
  elapsed = 1000;
  original.actor.mass = 0;
  original.actor.position = { x: 900, y: 900 };
  original.actor.health = 1;
  original.actor.score = 900;
  crew.actor.score = 77;
  engine.checkpointer.checkpoint();
  engine.checkpointer.checkpoint();
  expect(onDisk()?.score).toBe(900);
  expect(hull(onDisk())).toEqual(goodHull);
  expect(onDisk()?.lastSeenAt).toBe(100_000);
  expect(store.loadPilots().find((row) => row.id === 'hal')?.score).toBe(77);
  const refused = "❌ Refused to save an invalid hull; kept the pilot's last saved flight";
  expect(errors).toHaveBeenCalledTimes(1);
  expect(errors).toHaveBeenCalledWith(refused, { playerId: 'grace', faults: { mass: 0 } });

  // An award to the pilot reaches disk, and its departure still removes it.
  expect(engine.pilotLedger.awardPoints('grace', 5)).toBe(905);
  engine.removePlayer('grace');
  expect(engine.getPlayer('grace')).toBeUndefined();
  engine.checkpointer.checkpoint();
  expect(onDisk()?.score).toBe(905);
  expect(hull(onDisk())).toEqual(goodHull);
  expect(errors).toHaveBeenCalledTimes(1);

  // The pilot returns on its last good hull with its banked score, and a
  // later invalid episode is reported again.
  const returned = engine.pilotSessions.resume({
    token: original.token,
    socket: new RecordingSocket(),
  });
  assert(returned.ok);
  expect(returned.actor).toMatchObject({ id: 'grace', score: 905, mass: goodHull.mass });
  returned.actor.mass = Number.NaN;
  engine.pilotLedger.capture('grace');
  expect(errors).toHaveBeenCalledTimes(2);
  expect(errors).toHaveBeenLastCalledWith(refused, {
    playerId: 'grace',
    faults: { mass: Number.NaN },
  });
});

test('a hull with no mass can neither return from a saved flight nor open a motion session', ({
  onTestFinished,
}) => {
  const engine = new GameEngine(82);
  onTestFinished(() => engine.stopGameLoop());
  const original = pilot(engine, 'grace', 'scout', { x: 200, y: 300 });
  const saved = engine.pilotLedger.saved('grace');
  const lastSeenAt = saved?.lastSeenAt;
  assert(saved !== undefined && lastSeenAt !== undefined);

  expect(() => restorableFlight({ ...saved, mass: 0 }, lastSeenAt)).toThrow(
    'Saved flight for pilot grace is not a finite hull with positive mass'
  );
  const socket = new RecordingSocket();
  const massless = engine.addPlayer('massless', 'Massless', socket, { x: 0, y: 0 }, 'scout');
  massless.mass = 0;
  expect(() => engine.pilotSessions.register({ actor: massless, socket })).toThrow(
    'Motion session owner massless is not a live, finite hull'
  );
  // Nor can its credential be committed, so an arrival is undone instead.
  expect(() =>
    engine.pilotLedger.recordRegistration({
      actor: massless,
      tokenHash: 'a'.repeat(64),
      clientReleaseId: undefined,
    })
  ).toThrow('Refused to register pilot massless: its hull is not finite or has no mass');
  expect(engine.pilotLedger.has('massless')).toBe(false);
  expect(original.actor.mass).toBeGreaterThan(0);
});

test('a resumed pilot cannot take another live human name or merge into that human socket', ({
  onTestFinished,
}) => {
  const engine = new GameEngine(82);
  onTestFinished(() => engine.stopGameLoop());
  const original = pilot(engine, 'alice', 'scout');
  original.actor.name = 'Alice';
  const other = pilot(engine, 'bob', 'scout');
  other.actor.name = 'Bob';
  expect(engine.pilotSessions.resume({ token: original.token, socket: other.socket }).ok).toBe(
    false
  );
  expect(engine.getPlayerBySocket(other.socket)).toBe(other.actor);
  expect(engine.getPlayerBySocket(original.socket)).toBe(original.actor);
  const replacement = new RecordingSocket();
  const resumed = engine.pilotSessions.resume({
    token: original.token,
    socket: replacement,
    requestedKit: 'hauler',
    requestedName: 'BoB',
  });
  assert(resumed.ok);
  expect(resumed.actor).toBe(original.actor);
  expect(resumed.actor.name).toBe('Alice');
  expect(resumed.actor.kitId).toBe('hauler');
  expect(resumed.resumeToken).toBe(original.token);
  expect(engine.getPlayerCount()).toBe(2);
});

test('a join on a socket already carrying a pilot makes no pilot for an unknown key, and is a conflict for a live, saved or held one', ({
  onTestFinished,
}) => {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock);
  onTestFinished(() => engine.stopGameLoop());
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  const live = pilot(engine, 'alice', 'scout');
  const away = pilot(engine, 'carol', 'scout', { x: 400, y: 0 });
  const carrier = pilot(engine, 'bob', 'scout', { x: 800, y: 0 });
  // Carol's grace runs out and a frame retires her actor: only her saved row holds her token.
  expect(engine.pilotSessions.transportClosed(away.socket)).toBe(true);
  elapsed = PLAYER_MOTION.reconnectGraceMs + 1;
  engine.advanceOneFrame();
  expect(engine.getPlayer('carol')).toBeUndefined();
  const resumeOnCarrier = (resumeToken: string, pageSession?: string) =>
    handler.handleMessage(
      {
        type: 'join',
        id: 'forged',
        data: {
          name: 'Forged',
          resumeToken,
          ...(pageSession === undefined ? {} : { pageSession }),
          snapshotVersion: SNAPSHOT_VERSION,
          asteroidInteractions: 1,
          explorationVersion: 1,
        },
      },
      carrier.socket
    );

  // From a current client, a key that matches nothing would make a new
  // pilot, and a socket carries one. A cached older client's is expired.
  resumeOnCarrier('f'.repeat(64), createPageSessionId());
  expect(carrier.socket.lastReceived('error')?.data).toBe(
    'A gameplay socket can only own one pilot'
  );
  resumeOnCarrier('e'.repeat(64));
  expect(carrier.socket.received('sessionExpired')).toHaveLength(1);
  expect(carrier.socket.received('resumeRefused')).toEqual([]);

  // A live or saved pilot's token is kept, but never merged into Bob's socket.
  for (const token of [live.token, away.token]) {
    resumeOnCarrier(token);
    expect(carrier.socket.lastReceived('resumeRefused')?.data).toEqual({ reason: 'conflict' });
  }
  // A held pilot's token is still another pilot's: a conflict here, not the
  // `restarting` refusal or the held-arrival error its own socket would get.
  engine.pilotSessions.withhold(
    engine.pilotSessions.restorePoint('carol'),
    new Error('carol’s arrival could not be undone')
  );
  const errors = vi.spyOn(logger, 'error');
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  resumeOnCarrier(away.token);
  expect(carrier.socket.lastReceived('resumeRefused')?.data).toEqual({ reason: 'conflict' });
  expect(errors).not.toHaveBeenCalledWith('WORLD', 'held_pilot_arrival_refused', expect.anything());
  expect(carrier.socket.received('resumeRefused')).toHaveLength(3);
  expect(carrier.socket.received('error')).toHaveLength(1);
  expect(carrier.socket.received('joined')).toEqual([]);
  expect(engine.getPlayerBySocket(carrier.socket)).toBe(carrier.actor);
  expect(engine.getPlayerBySocket(live.socket)).toBe(live.actor);
  expect(engine.getPlayer('carol')).toBeUndefined();
});

test('a saved pilot returning to a full session table is refused before its arrival runs, and its token still resumes once a session frees', ({
  onTestFinished,
}) => {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock);
  onTestFinished(() => engine.stopGameLoop());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const away = pilot(engine, 'away', 'scout', { x: 200, y: 300 });
  away.actor.score = 450;
  expect(engine.pilotSessions.transportClosed(away.socket)).toBe(true);
  elapsed = PLAYER_MOTION.reconnectGraceMs + 1;
  engine.advanceOneFrame();
  expect(engine.getPlayer('away')).toBeUndefined();
  for (let seat = 0; seat < PLAYER_MOTION.maxSessions; seat++) {
    pilot(engine, `crew-${seat}`, 'scout');
  }
  const admissions = vi.spyOn(engine.pause, 'admitArrival');
  const placements = vi.spyOn(engine.entityManager, 'addPlayer');

  const refused = engine.pilotSessions.resume({ token: away.token, socket: new RecordingSocket() });

  expect(refused).toEqual({
    ok: false,
    refusal: 'capacity',
    error: 'Motion session capacity exhausted',
  });
  // No arrival ran: nothing was admitted, vacated or placed for the refusal.
  expect(admissions).not.toHaveBeenCalled();
  expect(placements).not.toHaveBeenCalled();
  expect(engine.getPlayerCount()).toBe(PLAYER_MOTION.maxSessions);

  engine.removePlayer('crew-0');
  const resumed = engine.pilotSessions.resume({ token: away.token, socket: new RecordingSocket() });
  assert(resumed.ok);
  expect(resumed.actor).toMatchObject({ id: 'away', score: 450 });
});

test('a pilot whose expired-grace session holds the last seat still resumes from its saved row', ({
  onTestFinished,
}) => {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock);
  onTestFinished(() => engine.stopGameLoop());
  const away = pilot(engine, 'away', 'scout', { x: 200, y: 300 });
  away.actor.score = 450;
  for (let seat = 1; seat < PLAYER_MOTION.maxSessions; seat++) {
    pilot(engine, `crew-${seat}`, 'scout');
  }
  expect(engine.pilotSessions.transportClosed(away.socket)).toBe(true);
  // The grace has run out, but no frame has retired the actor, so its session
  // still fills the table; the arrival vacates it before registering.
  elapsed = PLAYER_MOTION.reconnectGraceMs + 1;

  const resumed = engine.pilotSessions.resume({ token: away.token, socket: new RecordingSocket() });

  assert(resumed.ok);
  expect(resumed.actor).not.toBe(away.actor);
  expect(resumed.actor).toMatchObject({ id: 'away', score: 450 });
  expect(engine.getPlayerCount()).toBe(PLAYER_MOTION.maxSessions);
});
