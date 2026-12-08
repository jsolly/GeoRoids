/* @vitest-environment node */
import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import type {
  LoadedWorld,
  WorldCheckpoint,
  WorldPersistence,
  WorldPersistenceDiagnostics,
} from '../../../server/world/worldPersistence';
import { logger } from '../../../setup/serverLogger';
import { GAME } from '../../../shared/constants/gameplay';
import { emptySettlement } from '../../../shared/economy';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';

const WALL_ORIGIN_MS = 10_000;

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
});

function metalDeposit(id: string, position = { x: 400, y: 300 }): AsteroidData {
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size: 25,
    material: 'metal',
    health: 75,
    maxHealth: 75,
    jaggedness: 0.5,
    rotation: 0,
    angularVelocity: 0,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

function world(persistence: WorldPersistence) {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => WALL_ORIGIN_MS, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock, persistence);
  cleanups.push(() => engine.stopGameLoop());
  const socket = new RecordingSocket();
  const miner = engine.addPlayer('miner', 'Miner', socket, { x: 0, y: 0 }, 'hauler');
  assert(engine.pilotSessions.register({ actor: miner, socket: socket }).ok);
  for (const rock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
  const frame = () => {
    elapsed += 1000 / GAME.FPS;
    engine.advanceOneFrame(clock.now());
  };
  return { engine, miner, frame };
}

test('a mining break and a changed score reach the database on the next one-second flush, not on the tick', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');
  const { engine, miner, frame } = world(new InlineWorldPersistence(store));
  const target = metalDeposit('flush-target');
  engine.asteroidLifecycle.insert(target);
  // Storage starts out holding the intact deposit and a score of zero.
  engine.checkpointer.checkpoint();
  expect(store.loadSector('0,0')?.some((rock) => rock.id === target.id)).toBe(true);
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)?.score).toBe(0);
  commits.mockClear();

  miner.score = 77;
  expect(engine.asteroidMining.hit(target.id, miner.id, 'laser').outcome).toBe('damaged');
  expect(engine.asteroidMining.hit(target.id, miner.id, 'laser').outcome).toBe('destroyed');
  expect(miner.score).toBe(77);
  // Neither the broken deposit nor the changed score touches storage yet.
  expect(commits).not.toHaveBeenCalled();
  expect(store.loadSector('0,0')?.some((rock) => rock.id === target.id)).toBe(true);
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)?.score).toBe(0);

  for (let tick = 1; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(commits).not.toHaveBeenCalled();
  frame();
  expect(commits).toHaveBeenCalledTimes(1);
  expect(store.loadSector('0,0')?.some((rock) => rock.id === target.id)).toBe(false);
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)?.score).toBe(77);

  // Another second of ordinary flight is one more batch, and the last
  // pilot's departure flushes at once so a pause leaves nothing pending.
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(commits).toHaveBeenCalledTimes(2);
  miner.score = 999;
  engine.removePlayer(miner.id);
  expect(engine.getDiagnostics().isPaused).toBe(true);
  expect(commits).toHaveBeenCalledTimes(3);
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)?.score).toBe(999);
});

test('a last pilot dropped inside a frame finishes that frame, then pauses and saves everything the frame changed', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => WALL_ORIGIN_MS, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => engine.stopGameLoop());
  const socket = new RecordingSocket();
  const miner = engine.addPlayer('miner', 'Miner', socket, { x: 0, y: 0 }, 'hauler');
  assert(engine.pilotSessions.register({ actor: miner, socket: socket }).ok);
  expect(engine.pause.paused()).toBe(false);
  miner.score = 41;
  const drifter = { ...metalDeposit('drifting-deposit'), velocity: { x: 3, y: -2 } };
  engine.asteroidLifecycle.insert(drifter);
  commits.mockClear();

  // Silent past the stale limit: the frame's first step removes the last
  // pilot while the deposit is still drifting.
  elapsed += 31_000;
  engine.advanceOneFrame(clock.now());
  expect(engine.pause.paused()).toBe(true);
  expect(engine.getPlayer(miner.id)).toBeUndefined();
  expect(engine.drainDepartedPlayers()).toEqual([miner.id]);
  expect(commits).toHaveBeenCalledTimes(1);
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)?.score).toBe(41);
  // That frame still finishes: the belt takes the frame's drift, one step of
  // the deposit's velocity. Only then does the world pause, so the pause's
  // save holds the drift too and a restart resumes from what memory holds.
  expect(engine.asteroidManager.getAsteroid(drifter.id)?.position).toEqual({ x: 403, y: 298 });
  expect(store.loadSector('0,0')?.find((rock) => rock.id === drifter.id)?.position).toEqual({
    x: 403,
    y: 298,
  });

  // A paused world never writes again on its own, and its belt holds still.
  for (let tick = 0; tick < GAME.FPS * 2; tick++) {
    elapsed += 1000 / GAME.FPS;
    engine.advanceOneFrame(clock.now());
  }
  expect(commits).toHaveBeenCalledTimes(1);
  expect(engine.asteroidManager.getAsteroid(drifter.id)?.position).toEqual({ x: 403, y: 298 });
});

test('a last pilot whose reconnect grace expires inside a frame finishes that frame, then pauses and saves it', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => WALL_ORIGIN_MS, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => engine.stopGameLoop());
  const socket = new RecordingSocket();
  const miner = engine.addPlayer('miner', 'Miner', socket, { x: 0, y: 0 }, 'hauler');
  assert(engine.pilotSessions.register({ actor: miner, socket: socket }).ok);
  elapsed += 1000 / GAME.FPS;
  engine.advanceOneFrame(clock.now());
  // The socket drops, but the session keeps a reconnect grace window.
  expect(engine.pilotSessions.transportClosed(socket)).toBe(true);
  expect(engine.getPlayer(miner.id)).toBeDefined();
  const drifter = { ...metalDeposit('drifting-deposit'), velocity: { x: 3, y: -2 } };
  engine.asteroidLifecycle.insert(drifter);
  const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');

  // Grace runs out well inside the stale limit, so the frame's motion step,
  // not the stale sweep, removes the last pilot while the deposit drifts.
  elapsed += PLAYER_MOTION.reconnectGraceMs + 20;
  expect(engine.entityManager.getStalePlayerIds()).toEqual([]);
  engine.advanceOneFrame(clock.now());
  expect(engine.getPlayer(miner.id)).toBeUndefined();
  expect(engine.pause.paused()).toBe(true);
  expect(commits).toHaveBeenCalledTimes(1);
  expect(engine.asteroidManager.getAsteroid(drifter.id)?.position).toEqual({ x: 403, y: 298 });
  expect(store.loadSector('0,0')?.find((rock) => rock.id === drifter.id)?.position).toEqual({
    x: 403,
    y: 298,
  });
});

/** A solo miner whose next frame finds it silent past the stale limit. */
function soloMinerGoingStale(store: WorldStore) {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => WALL_ORIGIN_MS, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => engine.stopGameLoop());
  const socket = new RecordingSocket();
  const miner = engine.addPlayer('miner', 'Miner', socket, { x: 0, y: 0 }, 'hauler');
  assert(engine.pilotSessions.register({ actor: miner, socket: socket }).ok);
  engine.checkpointer.checkpoint();
  return {
    engine,
    miner,
    frame: (ms: number) => {
      elapsed += ms;
      engine.advanceOneFrame(clock.now());
    },
  };
}

test('a frame that drops the last pilot and then throws surfaces its error and saves nothing through a pause', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  const { engine, miner, frame } = soloMinerGoingStale(store);
  const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');
  // A later step of the same frame fails after the stale drop, so the frame
  // is half run: what reaches disk now belongs to the crash path.
  const deliveryFailure = new Error('furnace delivery failed');
  vi.spyOn(engine.furnaceDeliveries, 'advance').mockImplementationOnce(() => {
    throw deliveryFailure;
  });

  let thrown: unknown;
  try {
    frame(31_000);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBe(deliveryFailure);
  expect(engine.getPlayer(miner.id)).toBeUndefined();
  expect(engine.pause.pending()).toBe(false);
  expect(engine.pause.paused()).toBe(false);
  expect(commits).not.toHaveBeenCalled();

  // The dropped pause is latched like a failed one: a later removal's check does
  // not pause the half-run world, and the next frame stops the server.
  engine.pause.pauseIfEmpty();
  expect(commits).not.toHaveBeenCalled();
  expect(engine.pause.paused()).toBe(false);
  let latched: unknown;
  try {
    frame(1000 / GAME.FPS);
  } catch (error) {
    latched = error;
  }
  assert(latched instanceof Error);
  expect(latched.message).toBe('The world failed to pause');
  expect(latched.cause).toBe(deliveryFailure);
});

test('a pause whose checkpoint fails after a clean frame surfaces the failure and leaves the world unpaused', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  const { engine, frame } = soloMinerGoingStale(store);
  vi.spyOn(WorldStore.prototype, 'checkpoint').mockImplementationOnce(() => {
    throw new Error('disk full');
  });

  expect(() => frame(31_000)).toThrow('Persistent world checkpoint failed');
  expect(engine.pause.paused()).toBe(false);
  expect(engine.pause.pending()).toBe(false);
});

test('a pause that fails when the last pilot leaves by message stops the server on the next frame', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => WALL_ORIGIN_MS, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => engine.stopGameLoop());
  const socket = new RecordingSocket();
  const miner = engine.addPlayer('miner', 'Miner', socket, { x: 0, y: 0 }, 'hauler');
  assert(engine.pilotSessions.register({ actor: miner, socket: socket }).ok);
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  const errors = vi.spyOn(logger, 'error');
  // A pause step after the fleet clear fails, so no AI ship is left either.
  const suspendFailure = new Error('spider suspension failed');
  vi.spyOn(engine.spiderManager, 'suspend').mockImplementationOnce(() => {
    throw suspendFailure;
  });

  // The leave handler swallows the failure after logging it.
  handler.handleMessage({ type: 'leave', id: miner.id, data: {} }, socket);
  expect(engine.getPlayer(miner.id)).toBeUndefined();
  expect(errors).toHaveBeenCalledWith('Error handling message', expect.anything(), suspendFailure);
  expect(engine.pause.paused()).toBe(false);

  // A later removal's check before the next tick, such as another socket closing,
  // does not pause the half-cleared world again: no write, no pause notice.
  const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');
  const notices = vi.spyOn(logger, 'info');
  engine.pause.pauseIfEmpty();
  expect(commits).not.toHaveBeenCalled();
  expect(notices).not.toHaveBeenCalledWith('🔄 Game paused - no players online');
  expect(engine.pause.paused()).toBe(false);

  // Nobody is left to evaluate the pause again, so the next frame stops the
  // server rather than run an empty world unpaused, before its clock moves.
  const gameTime = engine.getDiagnostics().gameTime;
  elapsed += 1000 / GAME.FPS;
  let thrown: unknown;
  try {
    engine.advanceOneFrame(clock.now());
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof Error);
  expect(thrown.message).toBe('The world failed to pause');
  expect(thrown.cause).toBe(suspendFailure);
  expect(engine.getDiagnostics().gameTime).toBe(gameTime);
  expect(engine.pause.paused()).toBe(false);
  // The combat frame scenario tests drive is stopped by the latch too.
  expect(() => engine.advanceCombatFrame()).toThrow('The world failed to pause');
  expect(engine.getDiagnostics().gameTime).toBe(gameTime);
  // The production tick is refused before it reads the clock, so a refused
  // tick far ahead cannot make the next real frame look backwards.
  expect(() => engine.stepClock(clock.now() + 5_000)).toThrow('The world failed to pause');
  // A pilot arriving in the half-cleared world does not seed it; the next
  // frame still stops the server.
  const seeding = vi.spyOn(engine.asteroidField, 'ensure');
  engine.addPlayer('late', 'Late', new RecordingSocket(), { x: 0, y: 0 }, 'hauler');
  expect(seeding).not.toHaveBeenCalled();
  expect(() => engine.advanceOneFrame(clock.now())).toThrow('The world failed to pause');

  // A test reset starts a fresh world, so the latch does not outlive it.
  engine.resetForTesting();
  elapsed += 1000 / GAME.FPS;
  expect(() => engine.advanceOneFrame(clock.now())).not.toThrow();
});

test('frames do not nest, and a pilot cannot appear inside the frame that emptied the world', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  const { engine, miner, frame } = soloMinerGoingStale(store);
  const gameTime = engine.getDiagnostics().gameTime;
  const ahead = engine.getServerTime() + 60_000;
  expect(() => engine.pause.frame(() => engine.advanceOneFrame(ahead))).toThrow(
    'A simulation frame cannot start inside another frame'
  );
  expect(() => engine.pause.frame(() => engine.advanceCombatFrame())).toThrow(
    'A simulation frame cannot start inside another frame'
  );
  expect(() => engine.pause.frame(() => engine.pause.frame(() => {}))).toThrow(
    'A simulation frame cannot start inside another frame'
  );
  // A refused frame moves neither clock: the frame count stays put, and the
  // next real frame, earlier than the refused one's time, is not "backwards".
  expect(engine.getDiagnostics().gameTime).toBe(gameTime);
  frame(1);
  expect(engine.getDiagnostics().gameTime).toBe(gameTime + 1);

  // Pilots join only from message handlers, between frames; a frame that
  // sees one return after its last pilot left breaks that rule loudly, at the
  // arrival, before it can admit sectors inside the frame.
  expect(() =>
    engine.pause.frame(() => {
      engine.removePlayer(miner.id);
      engine.addPlayer('returning', 'Returning', new RecordingSocket(), { x: 0, y: 0 });
    })
  ).toThrow('A pilot cannot arrive inside a simulation frame');
  // The refusal comes before registration, so no half-made pilot is left.
  expect(engine.getPlayer('returning')).toBeUndefined();
  expect(engine.getPlayerCount()).toBe(0);
  expect(engine.pause.pending()).toBe(false);
  expect(engine.pause.paused()).toBe(false);
  // The broken invariant is latched, so the next frame stops the server.
  expect(() => engine.advanceOneFrame()).toThrow('The world failed to pause');

  // A pilot written straight into the registry skips the arrival; the frame's
  // end still refuses to pause a world that has one.
  const freshStore = new WorldStore(':memory:');
  cleanups.push(() => freshStore.close());
  const bypassed = soloMinerGoingStale(freshStore);
  expect(() =>
    bypassed.engine.pause.frame(() => {
      bypassed.engine.removePlayer(bypassed.miner.id);
      bypassed.engine.entityManager.addPlayer('registry', 'Registry', new RecordingSocket(), {
        x: 0,
        y: 0,
      });
    })
  ).toThrow('A pause requested inside a frame found pilots at its end');
  expect(bypassed.engine.pause.paused()).toBe(false);
  expect(() => bypassed.engine.advanceOneFrame()).toThrow('The world failed to pause');
});

test('a pilot who leaves while the crew keeps flying reaches the database on the next one-second flush, not on the leave', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  const commits = vi.spyOn(WorldStore.prototype, 'checkpoint');
  const { engine, miner, frame } = world(new InlineWorldPersistence(store));
  const crewSocket = new RecordingSocket();
  const crewmate = engine.addPlayer('crewmate', 'Crewmate', crewSocket, { x: 80, y: 0 }, 'scout');
  assert(engine.pilotSessions.register({ actor: crewmate, socket: crewSocket }).ok);
  engine.checkpointer.checkpoint();
  commits.mockClear();

  // The miner's last moments are plain state changes; none of them is saved yet.
  miner.score = 640;
  miner.cargo = 35;
  miner.position = { x: 1_200, y: -300 };
  engine.removePlayer(miner.id);

  // The crew keeps flying: the leave neither pauses the world nor writes.
  expect(engine.getDiagnostics().isPaused).toBe(false);
  expect(commits).not.toHaveBeenCalled();
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)?.score).toBe(0);

  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(commits).toHaveBeenCalledTimes(1);
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)).toMatchObject({
    score: 640,
    cargo: 35,
    position: { x: 1_200, y: -300 },
  });
});

/** A writer whose commits finish only when the test says so. */
class InFlightPersistence implements WorldPersistence {
  readonly batches: WorldCheckpoint[] = [];
  pendingBatches = 0;
  shutdownCalls = 0;
  /** When set, the next hand-over throws this instead of accepting the batch. */
  rejectNextBatchWith: Error | undefined;
  private readonly idleWaiters: Array<() => void> = [];
  private readonly failureListeners: Array<(error: Error) => void> = [];
  private failure: Error | undefined;
  load(): LoadedWorld {
    return { world: undefined, sectors: new Map(), pilots: [] };
  }
  persist(batch: WorldCheckpoint): void {
    if (this.rejectNextBatchWith) {
      const error = this.rejectNextBatchWith;
      this.rejectNextBatchWith = undefined;
      throw error;
    }
    this.batches.push(batch);
  }
  reset(): void {}
  onFailure(listener: (error: Error) => void): void {
    this.failureListeners.push(listener);
  }
  /**
   * The worker reports, after the hand-over, that a batch never committed.
   * Like the real writer it drops what was pending, releases idle waiters,
   * stays failed and reports once.
   */
  reportCommitFailure(cause: Error): void {
    if (this.failure) {
      return;
    }
    this.failure = cause;
    this.drain();
    for (const listener of this.failureListeners) {
      listener(cause);
    }
  }
  whenIdle(): Promise<void> {
    if (this.pendingBatches === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }
  drain(): void {
    this.pendingBatches = 0;
    for (const resolve of this.idleWaiters.splice(0)) {
      resolve();
    }
  }
  shutdown(): Promise<void> {
    this.shutdownCalls++;
    return Promise.resolve();
  }
  diagnostics(): WorldPersistenceDiagnostics {
    return {
      mode: 'worker',
      pendingBatches: this.pendingBatches,
      committedBatches: 0,
      failed: this.failure !== undefined,
    };
  }
}

test('settlement transitions replace queued state and checkpoint neutral intake and diagnostic reset', () => {
  const persistence = new InFlightPersistence();
  const { engine, miner } = world(persistence);
  engine.checkpointer.checkpoint();
  const initial = persistence.batches[0]?.economy?.settlement;
  assert(initial);
  expect(initial).toEqual(emptySettlement());

  const ore = metalDeposit('settlement-ore', { x: 0, y: 0 });
  ore.ore = 'metal';
  ore.boost = { phase: 'burning', ownerId: miner.id, angle: 0 };
  engine.asteroidLifecycle.insert(ore);
  engine.furnaceDeliveries.advance();
  const delivered = engine.snapshots.wholeWorld().settlement;
  expect(delivered).toEqual({
    level: 1,
    points: 300,
    resources: { ice: 0, metal: 10, rubble: 0, crystal: 0 },
  });
  expect(delivered).not.toBe(initial);
  expect(initial).toEqual(emptySettlement());
  expect(miner.score).toBe(300);
  engine.checkpointer.checkpoint();
  expect(persistence.batches[1]?.economy?.settlement).toBe(delivered);
  engine.checkpointer.checkpoint();
  expect(persistence.batches[2]?.economy).toBeUndefined();

  const barren = metalDeposit('neutral-intake', { x: 0, y: 0 });
  barren.ore = null;
  barren.boost = { phase: 'burning', ownerId: 'absent-pilot', angle: 0 };
  engine.asteroidLifecycle.insert(barren);
  engine.furnaceDeliveries.advance();
  expect(engine.asteroidManager.getAsteroid(barren.id)).toBeUndefined();
  const neutral = engine.snapshots.wholeWorld().settlement;
  expect(neutral).toEqual(delivered);
  expect(neutral).not.toBe(delivered);
  expect(miner.score).toBe(300);
  engine.checkpointer.checkpoint();
  expect(persistence.batches[3]?.economy?.settlement).toBe(neutral);

  engine.prepareDiagnosticWorld('traversal');
  const reset = engine.snapshots.wholeWorld().settlement;
  expect(reset).toEqual(emptySettlement());
  expect(reset).not.toBe(neutral);
  expect(engine.getPlayer(miner.id)).toBe(miner);
  expect(miner.score).toBe(300);
  engine.checkpointer.checkpoint();
  expect(persistence.batches[4]?.economy?.settlement).toBe(reset);
  expect(initial).toEqual(emptySettlement());
  expect(delivered.resources.metal).toBe(10);
});

test('a commit still in flight defers the next flush, which then carries everything that changed meanwhile', async () => {
  const persistence = new InFlightPersistence();
  const { engine, miner, frame } = world(persistence);
  const target = metalDeposit('deferred-target', { x: 40, y: 0 });
  engine.asteroidLifecycle.insert(target);
  expect(persistence.batches).toHaveLength(0);
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(persistence.batches).toHaveLength(1);
  // The first flush carries the world row with the pilot's discoveries.
  expect(persistence.batches[0]?.world?.exploration.length).toBeGreaterThan(0);
  expect(persistence.batches[0]?.sectors.get('0,0')?.map((rock) => rock.id)).toEqual([target.id]);

  // The worker is still committing: this second's cadence passes without a
  // new batch, even though a deposit breaks and a score changes meanwhile.
  persistence.pendingBatches = 1;
  expect(engine.asteroidMining.hit(target.id, miner.id, 'laser').outcome).toBe('damaged');
  expect(engine.asteroidMining.hit(target.id, miner.id, 'laser').outcome).toBe('destroyed');
  expect(miner.score).toBe(0);
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(persistence.batches).toHaveLength(1);

  // Explicit flushes coalesce too: the last pilot leaving and a repeated
  // request add nothing while the writer is busy...
  miner.score = 123;
  engine.removePlayer(miner.id);
  expect(engine.getDiagnostics().isPaused).toBe(true);
  engine.checkpointer.checkpoint();
  expect(persistence.batches).toHaveLength(1);

  // ...and exactly one flush follows as soon as the writer is idle again,
  // carrying the emptied sector and the score from the deferred window. The
  // world row stays home: nothing in it changed since the first flush.
  persistence.drain();
  await Promise.resolve();
  expect(persistence.batches).toHaveLength(2);
  const deferred = persistence.batches[1];
  assert(deferred);
  expect(deferred.sectors.get('0,0')).toEqual([]);
  expect(deferred.pilots.map((pilot) => [pilot.id, pilot.score])).toEqual([[miner.id, 123]]);
  expect(deferred.world).toBeUndefined();
  expect(engine.getDiagnostics().persistence).toMatchObject({ mode: 'worker', pendingBatches: 0 });
});

test('a commit that fails after the last pilot leaves stops the paused world on its next tick', () => {
  const failureLog = vi.spyOn(logger, 'error').mockImplementation(() => {});
  const persistence = new InFlightPersistence();
  const { engine, miner, frame } = world(persistence);
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(persistence.batches).toHaveLength(1);

  // The last pilot leaves: the world pauses and hands the departure to the writer.
  miner.score = 512;
  engine.removePlayer(miner.id);
  expect(engine.getDiagnostics().isPaused).toBe(true);
  expect(persistence.batches).toHaveLength(2);
  expect(persistence.batches[1]?.pilots.map((pilot) => [pilot.id, pilot.score])).toEqual([
    [miner.id, 512],
  ]);
  // An empty world keeps ticking quietly until the writer answers.
  frame();
  const pausedTime = engine.getDiagnostics().gameTime;

  // The worker then reports that the departure never reached the disk.
  persistence.reportCommitFailure(new Error('disk I/O error'));
  expect(engine.checkpointer.healthy()).toBe(false);
  expect(failureLog).toHaveBeenCalledWith(
    'WORLD',
    'world_persistence_failed',
    expect.objectContaining({ players: 0, persistence: expect.objectContaining({ failed: true }) })
  );
  // Nobody is connected, yet the next tick reaches the fatal path instead of
  // idling on memory the database no longer matches, and it does not tick.
  expect(frame).toThrow('Persistent world checkpoint failed');
  expect(engine.getDiagnostics()).toMatchObject({ isPaused: true, gameTime: pausedTime });
  expect(frame).toThrow('Persistent world checkpoint failed');
});

test('the last pilot leaving behind a busy writer still writes deferred chip damage', async () => {
  const persistence = new InFlightPersistence();
  const { engine, miner, frame } = world(persistence);
  const chipped = metalDeposit('chipped-metal', { x: 40, y: 0 });
  engine.asteroidLifecycle.insert(chipped);
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(persistence.batches).toHaveLength(1);

  // Chipping leaves the sector's rock set unchanged, so a periodic flush
  // would defer it; the writer is still busy when the last pilot leaves.
  persistence.pendingBatches = 1;
  expect(engine.asteroidMining.hit(chipped.id, miner.id, 'laser').outcome).toBe('damaged');
  const health = chipped.health;
  expect(health).toBeLessThan(75);
  engine.removePlayer(miner.id);
  expect(persistence.batches).toHaveLength(1);

  persistence.drain();
  await Promise.resolve();
  expect(persistence.batches).toHaveLength(2);
  expect(
    persistence.batches[1]?.sectors.get('0,0')?.find((rock) => rock.id === chipped.id)?.health
  ).toBe(health);

  // The full flush was a one-off: a later periodic flush skips the unchanged sector.
  engine.checkpointer.checkpoint();
  expect(persistence.batches).toHaveLength(3);
  expect(persistence.batches[2]?.sectors.has('0,0')).toBe(false);
});

test('shutdown flushes the final state once the writer is idle and then releases it', async () => {
  const persistence = new InFlightPersistence();
  const { engine, miner, frame } = world(persistence);
  const chipped = metalDeposit('shutdown-chipped', { x: 40, y: 0 });
  engine.asteroidLifecycle.insert(chipped);
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  miner.score = 77;
  // A chip without a rock-set change must not wait for the next drift flush.
  expect(engine.asteroidMining.hit(chipped.id, miner.id, 'laser').outcome).toBe('damaged');
  await engine.checkpointer.shutdown();
  expect(persistence.shutdownCalls).toBe(1);
  const last = persistence.batches.at(-1);
  expect(last?.pilots.map((pilot) => [pilot.id, pilot.score])).toEqual([[miner.id, 77]]);
  expect(last?.sectors.get('0,0')?.find((rock) => rock.id === chipped.id)?.health).toBe(
    chipped.health
  );
  expect(chipped.health).toBeLessThan(75);
});

test('a deferred flush that fails while shutdown drains the writer still fails the shutdown', async () => {
  const persistence = new InFlightPersistence();
  const { engine, frame } = world(persistence);
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  // A flush is coalesced behind the in-flight commit; nothing awaits it.
  persistence.pendingBatches = 1;
  engine.checkpointer.checkpoint();
  expect(persistence.batches).toHaveLength(1);
  persistence.rejectNextBatchWith = new Error('World persistence is shutting down');
  const closing = engine.checkpointer.shutdown();
  persistence.drain();
  await expect(closing).rejects.toThrow('Persistent world checkpoint failed');
  expect(engine.checkpointer.healthy()).toBe(false);
  expect(persistence.shutdownCalls).toBe(1);
});

test('shutdown waits a bounded time for an in-flight commit, then closes the writer and reports the skipped flush', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  cleanups.push(() => {
    vi.useRealTimers();
  });
  const persistence = new InFlightPersistence();
  const { engine, frame } = world(persistence);
  for (let tick = 0; tick < GAME.FPS; tick++) {
    frame();
  }
  expect(persistence.batches).toHaveLength(1);
  // The writer never answers; shutdown must not wait for the stall watchdog.
  persistence.pendingBatches = 1;
  const closing = engine.checkpointer.shutdown();
  const outcome = closing.then(
    () => 'resolved',
    (error: Error) => error.message
  );
  await vi.advanceTimersByTimeAsync(1_400);
  expect(persistence.shutdownCalls).toBe(0);
  await vi.advanceTimersByTimeAsync(200);
  expect(persistence.shutdownCalls).toBe(1);
  expect(await outcome).toBe(
    'World writer did not drain within 1500 ms; the final flush was skipped'
  );
  expect(persistence.batches).toHaveLength(1);
});

test('a persistence flush never parks a custom diagnostic belt in dormant regional sectors', () => {
  const store = new WorldStore(':memory:');
  cleanups.push(() => store.close());
  const { engine, miner, frame } = world(new InlineWorldPersistence(store));
  engine.prepareDiagnosticWorld('traversal');
  for (const rock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
  const target = metalDeposit('diagnostic-nest-deposit', { x: 15_000, y: 5_000 });
  engine.asteroidLifecycle.insert(target);
  expect(
    engine.playerMotion.placeActorForTesting(miner.id, { x: 13_000, y: 5_000 }, WALL_ORIGIN_MS)
  ).toBe(true);
  miner.score = 321;
  engine.checkpointer.checkpoint();
  expect(engine.asteroidManager.getAllAsteroids()).toContainEqual(target);
  expect(store.loadSector('7,2')).toBeUndefined();
  expect(store.loadPilots().find((pilot) => pilot.id === miner.id)?.score).toBe(321);
  for (let tick = 0; tick < GAME.FPS * 2; tick++) {
    frame();
  }
  expect(engine.asteroidManager.getAllAsteroids()).toContainEqual(target);
  expect(engine.spiderField.snapshot().nests).toContainEqual(
    expect.objectContaining({
      resourceId: target.id,
      cleared: false,
      position: target.position,
    })
  );
});
