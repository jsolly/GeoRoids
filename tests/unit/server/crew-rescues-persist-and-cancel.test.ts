/* @vitest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import {
  legacyWorldDigest,
  migrateCooperativeWorld,
} from '../../../server/world/cooperativeSchema';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { logger } from '../../../setup/serverLogger';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import { resolveToolFlights } from '../../support/tool-flight';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
});
/** An engine on a saved world whose cooperative campaign is activated. */
function activatedWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'crew-rescue-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'world.sqlite');
  new WorldStore(path).close();
  const db = new DatabaseSync(path);
  migrateCooperativeWorld(db, legacyWorldDigest(db));
  db.exec('UPDATE cooperative_schema SET activated=1');
  db.close();
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed });
  const store = new WorldStore(path);
  cleanups.push(() => store.close());
  const engine = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => engine.stopGameLoop());
  return {
    engine,
    clock,
    store,
    path,
    setElapsed: (ms: number) => {
      elapsed = ms;
    },
  };
}

function scenario() {
  const { engine, clock, store, path, setElapsed } = activatedWorld();
  const socket = new RecordingSocket();
  const downed = engine.addPlayer('downed', 'Downed', socket, { x: 2200, y: 2200 }, 'hauler');
  const joined = engine.pilotSessions.register({ actor: downed, socket: socket });
  if (!joined.ok) {
    throw new Error('Fixture registration failed');
  }
  const rescuerSocket = new RecordingSocket();
  const rescuer = engine.addPlayer(
    'rescuer',
    'Rescuer',
    rescuerSocket,
    { x: 2300, y: 2200 },
    'scout'
  );
  engine.pilotSessions.register({ actor: rescuer, socket: rescuerSocket });
  downed.position = { x: 2200, y: 2200 };
  rescuer.position = { x: 2300, y: 2200 };
  downed.spawnProtectionTimer = 0;
  rescuer.spawnProtectionTimer = 0;
  const outcome = engine.shipDamage.apply(downed.id, 'asteroid', 1000);
  expect(outcome).toMatchObject({ applied: true, isDestroyed: false });
  expect(outcome.entity).toBe(downed);
  const tick = (ms: number) => {
    setElapsed(ms);
    engine.advanceCombatFrame();
  };
  return {
    engine,
    downed,
    rescuer,
    rescuerSocket,
    socket,
    clock,
    setElapsed,
    tick,
    store,
    path,
    token: joined.resumeToken,
  };
}

test('a Hauler downed with its coupling armed frees the rock at once', () => {
  const { engine } = activatedWorld();
  const hauler = (id: string, position: { x: number; y: number }) => {
    const socket = new RecordingSocket();
    const actor = engine.addPlayer(id, id, socket, position, 'hauler');
    expect(engine.pilotSessions.register({ actor, socket }).ok).toBe(true);
    actor.position = { ...position };
    actor.angle = 0;
    actor.spawnProtectionTimer = 0;
    actor.equipment = ['boost_coupling'];
    expect(engine.abilities.setHaulerUtility(id, 'boost_coupling')).toBe(true);
    return actor;
  };
  const alice = hauler('alice', { x: 2200, y: 2200 });
  const bob = hauler('bob', { x: 2200, y: 2400 });
  for (const asteroid of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(asteroid.id);
  }
  const rock: AsteroidData = {
    id: 'downed-boost-rock',
    position: { x: 2350, y: 2200 },
    velocity: { x: 0, y: 0 },
    size: 20,
    jaggedness: 0.4,
    rotation: 0,
    angularVelocity: 0.03,
    health: 75,
    maxHealth: 75,
    vertices: 4,
    offsets: [1, 1, 1, 1],
    material: 'metal',
  };
  engine.asteroidLifecycle.insert(rock);
  const arm = (pilot: typeof alice) => {
    expect(engine.abilities.use(pilot.id)).toBe(true);
    resolveToolFlights(engine);
  };
  arm(alice);
  expect(rock.boost).toMatchObject({ phase: 'armed', ownerId: alice.id });
  expect(engine.shipDamage.apply(alice.id, 'ricochet', 1000)).toMatchObject({
    applied: true,
    isDestroyed: false,
  });
  expect(alice.downedUntil).not.toBeNull();
  // Released by the downing itself, before any frame could prune the wrecked owner.
  expect(rock.boost).toBeNull();
  expect(alice.harpoonTargetId).toBeNull();
  arm(bob);
  expect(bob.harpoonTargetId).toBe(rock.id);
  expect(rock.boost).toMatchObject({ phase: 'armed', ownerId: bob.id });
});

test('a different live pilot revives at 100 units after three seconds to 35% hull', () => {
  const { engine, downed, rescuer, tick } = scenario();
  expect(downed.downedUntil).toBe(130_000);
  expect(downed.exploding).toBe(false);
  downed.equipment = ['resource_tap'];
  expect(engine.abilities.setHaulerUtility(downed.id, 'resource_tap')).toBe(false);
  expect(downed.haulerUtility).not.toBe('resource_tap');
  expect(engine.crewRescue.act(downed.id, { kind: 'revive', targetId: downed.id })).toBe(false);
  rescuer.position.x = 2300.01;
  expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(false);
  rescuer.position.x = 2300;
  expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(true);
  tick(2999);
  expect(downed.health).toBe(0);
  tick(3000);
  expect(downed.health).toBe(downed.maxHealth * 0.35);
  expect(downed.downedUntil).toBeNull();
  expect(downed.spawnProtectionTimer).toBeGreaterThan(0);
  expect(rescuer.rescue).toBeNull();
});

test('a downed pilot who opens and closes the map stays a wreck without a respawn blink', () => {
  const { engine, downed, rescuer, socket, tick } = scenario();
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  const blink = () =>
    engine.snapshots.state().entities.find((row) => row.id === downed.id)?.spawnProtectionTimer ??
    0;
  expect(blink()).toBe(0);
  for (const overlayHold of [true, false]) {
    handler.handleMessage({ type: 'update', id: downed.id, data: { overlayHold } }, socket);
  }
  expect(downed.overlayHold).toBe(false);
  expect(blink()).toBe(0);
  expect(downed.health).toBe(0);
  expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(true);
  tick(3000);
  expect(downed.health).toBe(downed.maxHealth * 0.35);
});

test.each(['release', 'movement', 'overlay', 'damage', 'disconnect'] as const)(
  '%s cancels an active rescue',
  (cause) => {
    const { engine, downed, rescuer, rescuerSocket, tick } = scenario();
    engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id });
    switch (cause) {
      case 'release':
        engine.crewRescue.act(rescuer.id, { kind: 'release' });
        break;
      case 'movement':
        engine.crewRescue.cancelOnMovement(rescuer.id, { x: 2301, y: 2200 });
        break;
      case 'overlay':
        engine.pilotSessions.setOverlayHold(rescuer.id, true);
        break;
      case 'damage':
        engine.shipDamage.apply(rescuer.id, 'asteroid', 1);
        break;
      case 'disconnect':
        engine.pilotSessions.transportClosed(rescuerSocket);
        break;
      default: {
        const unhandled: never = cause;
        throw new Error(unhandled);
      }
    }
    expect(rescuer.rescue).toBeNull();
    tick(3000);
    expect(downed.health).toBe(0);
    expect(rescuer.rescue).toBeNull();
  }
);

test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
  'invalid damage %s leaves an active rescue and cargo untouched',
  (damage) => {
    const { engine, downed, rescuer, tick } = scenario();
    rescuer.cargo = 30;
    const health = rescuer.health;
    expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(true);
    const rescue = rescuer.rescue;
    expect(rescue).toBeDefined();
    expect(engine.shipDamage.apply(rescuer.id, 'asteroid', damage)).toEqual({
      applied: false,
      isDestroyed: false,
    });
    expect(rescuer.rescue).toBe(rescue);
    expect(rescuer.cargo).toBe(30);
    expect(rescuer.health).toBe(health);
    expect(engine.lootManager.getAll()).toEqual([]);
    tick(3000);
    expect(downed.health).toBe(downed.maxHealth * 0.35);
    expect(rescuer.rescue).toBeNull();
  }
);

test('downed deadlines persist and giving up cannot finalize the same death twice', () => {
  const { engine, downed, tick, store } = scenario();
  downed.cargo = 250;
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records).toContainEqual({
    kind: 'downed',
    id: downed.id,
    position: downed.position,
    deadline: 130_000,
    cause: 'asteroid',
  });
  expect(engine.crewRescue.act(downed.id, { kind: 'give-up' })).toBe(true);
  expect(engine.crewRescue.act(downed.id, { kind: 'give-up' })).toBe(false);
  expect(downed.cargo).toBe(0);
  const timer = downed.respawnTimer;
  tick(30_000);
  expect(downed.respawnTimer).toBeLessThan(timer ?? 0);
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records).toEqual([]);
});

test('owned crew commands reject an impostor and rescue disconnects at either end', () => {
  const { engine, downed, rescuer, rescuerSocket, socket, tick } = scenario();
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  const message = {
    type: 'crewAction',
    id: rescuer.id,
    data: { kind: 'revive', targetId: downed.id },
  };
  handler.handleMessage(message, new RecordingSocket());
  expect(rescuer.rescue).toBeUndefined();
  handler.handleMessage(message, rescuerSocket);
  expect(rescuer.rescue?.targetId).toBe(downed.id);
  engine.pilotSessions.transportClosed(socket);
  tick(3000);
  expect(rescuer.rescue).toBeNull();
  expect(downed.health).toBe(0);
});

test('an activated campaign refuses unsupported clients before creating a pilot', () => {
  const { engine } = scenario();
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  const socket = new RecordingSocket();
  const data = {
    name: 'Newcomer',
    position: { x: 0, y: 0 },
    kitId: 'scout',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
  };
  handler.handleMessage({ type: 'join', id: 'newcomer', data }, socket);
  expect(engine.getPlayerBySocket(socket)).toBeUndefined();
  expect(socket.lastReceived('error')?.data).toBe(
    'Refresh this client to join the cooperative campaign'
  );
  handler.handleMessage(
    { type: 'join', id: 'newcomer', data: { ...data, cooperativeVersion: 1 } },
    socket
  );
  expect(engine.getPlayerBySocket(socket)?.id).toBe('newcomer');
  expect(socket.received('joined')).toHaveLength(1);
});

test('restart before the deadline restores cargo and kit, then connected bleed-out finalizes once', () => {
  const { engine, downed, store, token, clock, tick } = scenario();
  downed.cargo = 250;
  engine.checkpointer.checkpoint();
  engine.stopGameLoop();
  const restarted = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => restarted.stopGameLoop());
  const resumed = restarted.pilotSessions.resume({
    token: token,
    socket: new RecordingSocket(),
    requestedKit: 'scout',
  });
  if (!resumed.ok) {
    throw new Error(resumed.error);
  }
  expect(resumed.actor).toMatchObject({
    downedUntil: 130_000,
    health: 0,
    cargo: 250,
    kitId: 'hauler',
  });
  tick(30_000);
  restarted.advanceCombatFrame();
  expect(resumed.actor.downedUntil).toBeNull();
  expect(resumed.actor.cargo).toBe(0);
  const timer = resumed.actor.respawnTimer;
  restarted.advanceCombatFrame();
  expect(resumed.actor.respawnTimer).toBe((timer ?? 0) - 1);
  restarted.checkpointer.checkpoint();
  expect(store.load().cooperative?.records.some((row) => row.kind === 'downed')).toBe(false);
});

test('a downed pilot whose deadline passed offline keeps its downing when its resume fails to save the credential', () => {
  const { engine, downed, store, token, clock, setElapsed } = scenario();
  downed.cargo = 250;
  engine.checkpointer.checkpoint();
  engine.stopGameLoop();
  const saved = store.loadPilots().find((row) => row.id === downed.id);
  const downing = store.load().cooperative?.records.filter((row) => row.kind === 'downed');
  expect(downing).toHaveLength(1);
  setElapsed(30_001);
  const restarted = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => restarted.stopGameLoop());
  cleanups.push(() => {
    vi.restoreAllMocks();
  });
  const wrecks = () =>
    restarted.snapshots.state().mapAssets.filter((asset) => asset.kind === 'ship-remains');
  expect(wrecks()).toEqual([]);
  const failure = new Error('the resumed credential could not be saved');
  vi.spyOn(restarted.pilotLedger, 'recordRegistration').mockImplementationOnce(() => {
    throw failure;
  });

  expect(() =>
    restarted.pilotSessions.resume({ token: token, socket: new RecordingSocket() })
  ).toThrow(failure);

  // The failed resume settled nothing: the downing, its hold and the wreck
  // field are as saved, in memory and in the empty world's pause checkpoint.
  expect(restarted.getPlayerCount()).toBe(0);
  expect(restarted.pause.paused()).toBe(true);
  expect(restarted.cooperative.get('downed', downed.id)).toBeDefined();
  expect(store.load().cooperative?.records.filter((row) => row.kind === 'downed')).toEqual(downing);
  expect(store.loadPilots().find((row) => row.id === downed.id)).toEqual(saved);
  expect(wrecks()).toEqual([]);

  // The old token still resumes; only that successful resume settles the death.
  const returned = restarted.pilotSessions.resume({ token: token, socket: new RecordingSocket() });
  if (!returned.ok) {
    throw new Error(returned.error);
  }
  expect(returned.actor).toMatchObject({ id: downed.id, health: 0, downedUntil: null, cargo: 0 });
  expect(restarted.cooperative.get('downed', downed.id)).toBeUndefined();
  expect(wrecks()).toHaveLength(1);
});

test('a resumed pilot whose expired downing fails to settle stops the next frame, and the shutdown flush keeps its saved row, token digest and downing', async () => {
  const { engine, downed, store, path, token, clock, setElapsed } = scenario();
  downed.score = 450;
  downed.cargo = 250;
  engine.checkpointer.checkpoint();
  engine.stopGameLoop();
  const saved = store.loadPilots().find((row) => row.id === downed.id);
  const downing = store.load().cooperative?.records.filter((row) => row.kind === 'downed');
  expect(downing).toHaveLength(1);
  setElapsed(30_001);
  const restarted = new GameEngine(82, clock, new InlineWorldPersistence(new WorldStore(path)));
  cleanups.push(() => restarted.stopGameLoop());
  cleanups.push(() => {
    vi.restoreAllMocks();
  });
  const failure = new Error('the death could not be settled');
  // The settlement gets as far as dropping the downing and the hold, then throws.
  vi.spyOn(restarted.shipDamage, 'terminalDeath').mockImplementationOnce((actor) => {
    actor.cargo = 0;
    throw failure;
  });
  const errors = vi.spyOn(logger, 'error');

  // The resume had committed, so no undo can reverse a half-settled death:
  // the error surfaces, and the world refuses to run another frame.
  expect(() =>
    restarted.pilotSessions.resume({ token: token, socket: new RecordingSocket() })
  ).toThrow(failure);
  // The first hold wins: a later failure for the same pilot, with a different
  // restore point, changes neither its held row nor its downing, and the latch
  // keeps the first failure.
  const held = restarted.pilotLedger.saved(downed.id);
  if (!held) {
    throw new Error('The held pilot has no saved row');
  }
  restarted.pilotSessions.withhold(
    { id: downed.id, pilot: { ...held, score: 1 }, downed: undefined },
    new Error('a later failure for the same pilot')
  );
  expect(() => restarted.advanceOneFrame()).toThrow(
    'A resumed pilot’s expired downing failed to settle'
  );

  // The crash path's shutdown flush writes neither the new token digest the
  // client never received nor the half-settled death: the saved row and the
  // downing stay exactly as they were, and the log says what was withheld.
  restarted.stopGameLoop();
  await restarted.checkpointer.shutdown();
  expect(store.loadPilots().find((row) => row.id === downed.id)).toEqual(saved);
  expect(store.load().cooperative?.records.filter((row) => row.kind === 'downed')).toEqual(downing);
  expect(errors).toHaveBeenCalledWith(
    'WORLD',
    'world_flush_withheld_pilots',
    expect.objectContaining({ pilots: [downed.id] })
  );

  // After the restart the old token still resumes, and only then settles the death.
  const thirdStore = new WorldStore(path);
  cleanups.push(() => thirdStore.close());
  const third = new GameEngine(82, clock, new InlineWorldPersistence(thirdStore));
  cleanups.push(() => third.stopGameLoop());
  const returned = third.pilotSessions.resume({ token: token, socket: new RecordingSocket() });
  if (!returned.ok) {
    throw new Error(returned.error);
  }
  expect(returned.actor).toMatchObject({ id: downed.id, score: 450, downedUntil: null, cargo: 0 });
});

test('a bleed-out that fails to settle in the frame stops the server, and the shutdown flush keeps the pilot’s saved row and downing', async () => {
  const { engine, downed, store, path, token, clock, setElapsed } = scenario();
  downed.score = 450;
  downed.cargo = 250;
  engine.checkpointer.checkpoint();
  engine.stopGameLoop();
  // The pilot comes back before its deadline, still downed, and that resume is saved.
  const restarted = new GameEngine(82, clock, new InlineWorldPersistence(new WorldStore(path)));
  cleanups.push(() => restarted.stopGameLoop());
  cleanups.push(() => {
    vi.restoreAllMocks();
  });
  const resumed = restarted.pilotSessions.resume({ token: token, socket: new RecordingSocket() });
  if (!resumed.ok) {
    throw new Error(resumed.error);
  }
  expect(resumed.actor).toMatchObject({ health: 0, downedUntil: 130_000, cargo: 250 });
  restarted.checkpointer.checkpoint();
  const saved = store.loadPilots().find((row) => row.id === downed.id);
  const downing = store.load().cooperative?.records.filter((row) => row.kind === 'downed');
  expect(downing).toHaveLength(1);
  const failure = new Error('the death could not be settled');
  // The bleed-out gets as far as dropping the downing and the hold, then throws.
  vi.spyOn(restarted.shipDamage, 'terminalDeath').mockImplementationOnce((actor) => {
    actor.cargo = 0;
    throw failure;
  });

  setElapsed(30_001);
  expect(() => restarted.advanceOneFrame()).toThrow(failure);
  expect(() => restarted.advanceOneFrame()).toThrow('A downed pilot’s death failed to settle');

  // The crash path's shutdown flush saves neither the half-settled death nor
  // the dropped downing.
  restarted.stopGameLoop();
  await restarted.checkpointer.shutdown();
  expect(store.loadPilots().find((row) => row.id === downed.id)).toEqual(saved);
  expect(store.load().cooperative?.records.filter((row) => row.kind === 'downed')).toEqual(downing);
});

test('a live resume whose downing fails to settle stops the next frame', () => {
  const { engine, token } = scenario();
  cleanups.push(() => {
    vi.restoreAllMocks();
  });
  const failure = new Error('the death could not be settled');
  vi.spyOn(engine.crewRescue, 'finishIfExpired').mockImplementationOnce(() => {
    throw failure;
  });

  expect(() =>
    engine.pilotSessions.resume({ token: token, socket: new RecordingSocket() })
  ).toThrow(failure);
  expect(() => engine.advanceOneFrame()).toThrow(
    'A resumed pilot’s expired downing failed to settle'
  );
});

test.for([
  ['seeding the asteroid field throws', 'seeding'],
  ['restoring the rescue window throws', 'rescue'],
  ['the motion sessions are full', 'capacity'],
] as const)(
  'a downed pilot whose resume fails after a restart (%s) keeps its saved row, and its own token still brings it back downed',
  ([_label, step]) => {
    const { engine, downed, store, token, clock } = scenario();
    downed.score = 450;
    downed.cargo = 250;
    engine.checkpointer.checkpoint();
    engine.stopGameLoop();
    const saved = store.loadPilots().find((row) => row.id === downed.id);
    expect(saved).toMatchObject({ health: 0, score: 450, cargo: 250 });
    const restarted = new GameEngine(82, clock, new InlineWorldPersistence(store));
    cleanups.push(() => restarted.stopGameLoop());
    cleanups.push(() => {
      vi.restoreAllMocks();
    });
    const failure = new Error(`${step} failed for the returning pilot`);
    const fail = () => {
      throw failure;
    };
    if (step === 'seeding') {
      vi.spyOn(restarted.asteroidField, 'seedFixtures').mockImplementationOnce(fail);
    } else if (step === 'rescue') {
      vi.spyOn(restarted.crewRescue, 'restoreDowned').mockImplementationOnce(fail);
    } else {
      vi.spyOn(restarted.playerMotion, 'register').mockReturnValueOnce({
        ok: false,
        refusal: 'capacity',
        error: 'Motion session capacity exhausted',
      });
    }

    let thrown: unknown;
    let outcome: ReturnType<typeof restarted.pilotSessions.resume> | undefined;
    try {
      outcome = restarted.pilotSessions.resume({ token: token, socket: new RecordingSocket() });
    } catch (error) {
      thrown = error;
    }

    // The failure surfaces as itself: the step's own error, or the refusal.
    if (step === 'capacity') {
      expect(outcome).toEqual({
        ok: false,
        refusal: 'capacity',
        error: 'Motion session capacity exhausted',
      });
    } else {
      expect(thrown).toBe(failure);
    }
    // Nobody is left online, and the empty world paused. Its pause checkpoint
    // wrote nothing of the attempt: no new token digest the client never
    // received, and no half-restored hull at full health or a fresh spawn.
    expect(restarted.getPlayerCount()).toBe(0);
    expect(restarted.pause.paused()).toBe(true);
    expect(store.loadPilots().find((row) => row.id === downed.id)).toEqual(saved);

    // The server still accepts the old token, which brings the same pilot
    // back, still downed, with its banked score and hold.
    const returned = restarted.pilotSessions.resume({
      token: token,
      socket: new RecordingSocket(),
    });
    if (!returned.ok) {
      throw new Error(returned.error);
    }
    expect(returned.actor).toMatchObject({
      id: downed.id,
      health: 0,
      downedUntil: 130_000,
      score: 450,
      cargo: 250,
    });
  }
);

test('simultaneous rescuers complete one revival and retire both holds', () => {
  const { engine, downed, rescuer, tick } = scenario();
  const other = engine.addPlayer(
    'other',
    'Other',
    new RecordingSocket(),
    { x: 2250, y: 2200 },
    'scout'
  );
  other.position = { x: 2250, y: 2200 };
  engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id });
  engine.crewRescue.act(other.id, { kind: 'revive', targetId: downed.id });
  const epoch = downed.playerMotion?.epoch;
  tick(3000);
  expect(downed.health).toBe(downed.maxHealth * 0.35);
  expect(downed.playerMotion?.epoch).toBe((epoch ?? 0) + 1);
  expect(rescuer.rescue).toBeNull();
  expect(other.rescue).toBeNull();
});

test('bleed-out wins when a revive would complete exactly at the downed deadline', () => {
  const { engine, downed, rescuer, tick } = scenario();
  downed.cargo = 100;
  tick(27_000);
  expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(true);
  tick(30_000);
  expect(downed.downedUntil).toBeNull();
  expect(downed.health).toBe(0);
  expect(downed.cargo).toBe(0);
  expect(downed.respawnTimer).toBeGreaterThan(0);
  expect(rescuer.rescue).toBeNull();
});

test('bleed-out remains connected through the real frame stale-pilot sweep and respawns', () => {
  const { engine, downed, setElapsed } = scenario();
  // A downed browser sends no movement poses for the full thirty-second rescue window.
  for (const rock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
  engine.asteroidField.createFixtures(0);
  setElapsed(30_001);
  engine.advanceOneFrame();
  expect(engine.getPlayer(downed.id)).toBe(downed);
  expect(downed.downedUntil).toBeNull();
  for (let frame = 0; frame < 300; frame++) {
    engine.advanceOneFrame();
  }
  expect(engine.getPlayer(downed.id)).toBe(downed);
  expect(downed.health).toBe(downed.maxHealth);
  expect(downed.respawnTimer).toBeUndefined();
});

test('a saved downed pilot expiring offline finalizes on resume and stays finalized after another restart', () => {
  const { engine, downed, store, token, clock, setElapsed } = scenario();
  downed.cargo = 250;
  engine.checkpointer.checkpoint();
  engine.stopGameLoop();
  setElapsed(30_001);
  const restarted = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => restarted.stopGameLoop());
  const schedule = vi.spyOn(restarted.entityManager, 'scheduleShipRespawn');
  const resumed = restarted.pilotSessions.resume({
    token: token,
    socket: new RecordingSocket(),
    requestedKit: 'scout',
  });
  if (!resumed.ok) {
    throw new Error(resumed.error);
  }
  expect(resumed.actor).toMatchObject({
    health: 0,
    downedUntil: null,
    cargo: 0,
    kitId: 'hauler',
    exploding: true,
  });
  expect(resumed.actor.respawnTimer).toBeGreaterThan(0);
  expect(schedule).toHaveBeenCalledTimes(1);
  const timer = resumed.actor.respawnTimer;
  restarted.advanceCombatFrame();
  expect(resumed.actor.respawnTimer).toBe((timer ?? 0) - 1);
  expect(schedule).toHaveBeenCalledTimes(1);
  restarted.checkpointer.checkpoint();
  expect(store.load().cooperative?.records.some((row) => row.kind === 'downed')).toBe(false);
  restarted.stopGameLoop();
  const again = new GameEngine(82, clock, new InlineWorldPersistence(store));
  cleanups.push(() => again.stopGameLoop());
  const restored = again.pilotSessions.resume({
    token: resumed.resumeToken,
    socket: new RecordingSocket(),
  });
  if (!restored.ok) {
    throw new Error(restored.error);
  }
  expect(restored.actor.downedUntil).toBeUndefined();
  expect(restored.actor.cargo).toBe(0);
  expect(
    again.snapshots.state().mapAssets.filter((asset) => asset.kind === 'ship-remains')
  ).toEqual([]);
  again.checkpointer.checkpoint();
  expect(store.load().cooperative?.records.some((row) => row.kind === 'downed')).toBe(false);
});

test('the full always frame completes a stationary rescue without a combat-only step', () => {
  const { engine, downed, rescuer, setElapsed, store } = scenario();
  expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(true);
  const completion = rescuer.rescue?.completesAt;
  setElapsed(1000);
  expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(true);
  expect(rescuer.rescue?.completesAt).toBe(completion);
  setElapsed(3000);
  engine.advanceOneFrame();
  expect(downed.health).toBe(downed.maxHealth * 0.35);
  expect(downed.downedUntil).toBeNull();
  expect(rescuer.rescue).toBeNull();
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records.some((row) => row.kind === 'downed')).toBe(false);
});

test('a full test reset retires pilots and deactivates the campaign', () => {
  const { engine } = scenario();
  engine.resetForTesting();
  expect(engine.getAllPlayers()).toEqual([]);
  expect(engine.cooperative.activated).toBe(false);
});

test('sub-threshold movement preserves the hold and a turn beyond the existing threshold cancels it', () => {
  const { engine, downed, rescuer, tick } = scenario();
  expect(engine.crewRescue.act(rescuer.id, { kind: 'revive', targetId: downed.id })).toBe(true);
  const completion = rescuer.rescue?.completesAt;
  engine.crewRescue.cancelOnMovement(
    rescuer.id,
    { x: rescuer.position.x + 0.5, y: rescuer.position.y },
    { x: 0.01, y: 0 },
    rescuer.angle
  );
  expect(rescuer.rescue?.completesAt).toBe(completion);
  engine.crewRescue.cancelOnMovement(rescuer.id, undefined, undefined, rescuer.angle + 0.02);
  tick(3000);
  expect(downed.health).toBe(0);
  expect(rescuer.rescue).toBeNull();
});

test('an expired downed live session finalizes on socket takeover without waiting for a frame', () => {
  const { engine, downed, token, setElapsed, store } = scenario();
  downed.cargo = 250;
  setElapsed(30_001);
  const resumed = engine.pilotSessions.resume({ token: token, socket: new RecordingSocket() });
  if (!resumed.ok) {
    throw new Error(resumed.error);
  }
  expect(resumed.actor).toBe(downed);
  expect(downed).toMatchObject({ health: 0, downedUntil: null, cargo: 0, kitId: 'hauler' });
  expect(downed.respawnTimer).toBeGreaterThan(0);
  const timer = downed.respawnTimer;
  const again = engine.pilotSessions.resume({
    token: resumed.resumeToken,
    socket: new RecordingSocket(),
  });
  expect(again.ok).toBe(true);
  expect(downed.respawnTimer).toBe(timer);
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records.some((row) => row.kind === 'downed')).toBe(false);
});
