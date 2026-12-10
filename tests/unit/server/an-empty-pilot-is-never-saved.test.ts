/* @vitest-environment node */

import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import type { GameEntity } from '../../../server/core/EntityManager';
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
import { frontierSite } from '../../../shared/frontier';
import { civicLot, furnaceReward, nearestFurnace, TOWN_HEARTH } from '../../../shared/furnaces';
import {
  createGuestKey,
  createPageSessionId,
  PILOT_HOLDER_MEMORY_MS,
} from '../../../shared/pilotResume';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import type { AsteroidData, CooperativeRecord, ShipKitId } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import { resolveToolFlights } from '../../support/tool-flight';

const stores: WorldStore[] = [];
const engines: GameEngine[] = [];
const directories: string[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) {
    engine.stopGameLoop();
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

/** A saved world whose cooperative campaign is on, holding `records`. */
function activatedStore(records: CooperativeRecord[] = []): WorldStore {
  const directory = mkdtempSync(joinPath(tmpdir(), 'empty-pilot-'));
  directories.push(directory);
  const path = joinPath(directory, 'world.sqlite');
  new WorldStore(path).close();
  const db = new DatabaseSync(path);
  migrateCooperativeWorld(db, legacyWorldDigest(db));
  db.exec('UPDATE cooperative_schema SET activated=1');
  db.close();
  const store = new WorldStore(path);
  store.checkpoint(undefined, new Map(), [], undefined, { records, removed: [] });
  return store;
}

/** A deliverable ore rock at Town Square's intake. */
function ore(id: string): AsteroidData {
  return {
    id,
    position: { x: 0, y: 0 },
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

const digest = (key: string) => createHash('sha256').update(key).digest('hex');
const GRACE_RUNS_OUT_MS =
  Math.max(PLAYER_MOTION.reconnectGraceMs, PLAYER_MOTION.returnToShipMs) + 1;

/** One server with a saved world and a clock the test moves; a restart reuses the store. */
function server(store = new WorldStore(':memory:')) {
  let elapsed = 0;
  if (!stores.includes(store)) {
    stores.push(store);
  }
  const engine = new GameEngine(
    82,
    new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed }),
    new InlineWorldPersistence(store)
  );
  engines.push(engine);
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  /** A join as a browser sends it, on a fresh socket. */
  const join = (
    data: {
      resumeToken?: string;
      pageSession?: string;
      takeover?: true;
      kitId?: ShipKitId;
      name?: string;
    },
    id?: string
  ) => {
    const socket = new RecordingSocket();
    handler.handleMessage(
      {
        type: 'join',
        id: id ?? data.pageSession ?? 'legacy-pilot',
        data: {
          name: 'Runtime pilot',
          snapshotVersion: SNAPSHOT_VERSION,
          asteroidInteractions: 1,
          explorationVersion: 1,
          cooperativeVersion: 1,
          ...data,
        },
      },
      socket
    );
    const joined = socket.lastReceived('joined')?.data as
      | { id: string; resumeToken: string }
      | undefined;
    const refused = socket.lastReceived('resumeRefused')?.data as { reason: string } | undefined;
    return {
      socket,
      joined,
      refusal: refused?.reason,
      expired: socket.lastReceived('sessionExpired') !== undefined,
      error: socket.lastReceived('error')?.data,
    };
  };
  return {
    join,
    engine,
    store,
    advance(ms: number) {
      elapsed += ms;
    },
    /** A current page's first visit or return: its key, a page session, Play. */
    play(key: string, kitId?: ShipKitId) {
      const page = createPageSessionId();
      return join({ resumeToken: key, pageSession: page, takeover: true, ...(kitId && { kitId }) });
    },
    /** The holder window passes after a departure, and a frame runs. */
    holderWindowPasses() {
      elapsed += PILOT_HOLDER_MEMORY_MS;
      engine.advanceOneFrame();
    },
    /** The pilot a key names now, saved or still in memory. */
    named(key: string) {
      return engine.pilotLedger.findByTokenHash(digest(key))?.id;
    },
    /** The shared settlement's banked points. */
    settlementPoints(): number {
      return (
        Reflect.get(engine, 'settlementLedger') as { current(): { points: number } }
      ).current().points;
    },
    /** The page leaves (the title screen), as the client's disconnect sends it. */
    leave(socket: RecordingSocket) {
      handler.handleMessage({ type: 'leave', data: {} }, socket);
    },
    /** The socket drops; the grace runs out and the frame sweeps the session. */
    dropUntilGone(socket: RecordingSocket) {
      expect(engine.pilotSessions.transportClosed(socket)).toBe(true);
      elapsed += GRACE_RUNS_OUT_MS;
      engine.advanceOneFrame();
    },
    savedRows() {
      engine.checkpointer.checkpoint();
      return store.loadPilots();
    },
    actor(id: string): GameEntity {
      const actor = engine.getPlayer(id);
      assert(actor, `pilot ${id} is live`);
      return actor;
    },
    /** Everything the server remembers about pilots, beyond live actors. */
    remembered() {
      const ledger = engine.pilotLedger;
      return {
        rows: (Reflect.get(ledger, 'pilots') as Map<string, unknown>).size,
        digests: (Reflect.get(ledger, 'pilotByTokenHash') as Map<string, unknown>).size,
        unsaved: (Reflect.get(ledger, 'unsavedPilots') as Set<string>).size,
        dirty: (Reflect.get(ledger, 'dirtyPilots') as Set<string>).size,
        holders: (Reflect.get(engine.pilotSessions, 'holders') as Map<string, unknown>).size,
        lapsing: (Reflect.get(engine.pilotSessions, 'lapsing') as Map<string, unknown>).size,
      };
    },
  };
}

const NOTHING_REMEMBERED = {
  rows: 0,
  digests: 0,
  unsaved: 0,
  dirty: 0,
  holders: 0,
  lapsing: 0,
};

test('fifty join-and-leave cycles with fresh keys across sockets save no row and leave nothing behind', () => {
  const world = server();
  const keys: string[] = [];
  for (let cycle = 0; cycle < 50; cycle++) {
    const key = createGuestKey();
    keys.push(key);
    const visit = world.play(key);
    assert(visit.joined, `cycle ${cycle} made a pilot`);
    // Half leave from the title screen; half close the tab and let the grace run out.
    if (cycle % 2 === 0) {
      world.leave(visit.socket);
    } else {
      world.dropUntilGone(visit.socket);
    }
    expect(world.engine.getPlayerCount()).toBe(0);
    // Nothing reaches the disk at any point.
    expect(world.savedRows()).toEqual([]);
  }
  // Recent departures stay in memory only, until their holder window ends.
  expect(world.remembered().unsaved).toBeGreaterThan(0);
  world.holderWindowPasses();
  expect(world.savedRows()).toEqual([]);
  expect(world.remembered()).toEqual(NOTHING_REMEMBERED);
  for (const key of keys) {
    expect(world.named(key)).toBeUndefined();
  }
});

test('a new pilot that banks a score is saved under its key’s digest at the next checkpoint and resumes after leave and a restart', () => {
  const first = server();
  const key = createGuestKey();
  const visit = first.play(key);
  assert(visit.joined);
  const id = visit.joined.id;
  expect(first.savedRows()).toEqual([]);
  // Progress reaches memory now and the disk only through the once-a-second batch.
  expect(first.engine.pilotLedger.awardPoints(id, 25)).toBe(25);
  expect(first.store.loadPilots()).toEqual([]);
  expect(first.savedRows()).toMatchObject([{ id, tokenHash: digest(key), score: 25 }]);
  first.leave(visit.socket);
  first.holderWindowPasses();
  expect(first.named(key)).toBe(id);
  first.engine.stopGameLoop();

  const restarted = server(first.store);
  const back = restarted.play(key);
  assert(back.joined);
  expect(back.joined.id).toBe(id);
  expect(restarted.actor(id).score).toBe(25);
  expect(restarted.savedRows()).toMatchObject([{ id, tokenHash: digest(key), score: 25 }]);
});

test.each([
  ['cargo in the hold', (actor: GameEntity) => Object.assign(actor, { cargo: 3 })],
  [
    'a purchase receipt',
    (actor: GameEntity) => Object.assign(actor, { purchases: ['placeholder-1'] }),
  ],
  ['a bought hull paint', (actor: GameEntity) => Object.assign(actor, { color: '#F97316' })],
  ['silk', (actor: GameEntity) => Object.assign(actor, { silk: 1 })],
  [
    'salvaged equipment',
    (actor: GameEntity) => Object.assign(actor, { equipment: ['survey_probe'] }),
  ],
])('%s is progress: the checkpoint saves the pilot', (_kind, gain) => {
  const world = server();
  const key = createGuestKey();
  const visit = world.play(key);
  assert(visit.joined);
  gain(world.actor(visit.joined.id));
  expect(world.savedRows()).toMatchObject([{ id: visit.joined.id, tokenHash: digest(key) }]);
});

test('a pose, a recent flight and damage are not progress: nothing is saved, a return within the holder window gets the same ship back, and the pilot is forgotten after it', () => {
  const world = server();
  const key = createGuestKey();
  const visit = world.play(key);
  assert(visit.joined);
  const id = visit.joined.id;
  const actor = world.actor(id);
  actor.position = { x: 1200, y: -800 };
  actor.velocity = { x: 3, y: 4 };
  actor.angle = 1;
  actor.health -= 10;
  world.advance(5000);
  expect(world.savedRows()).toEqual([]);
  world.leave(visit.socket);
  expect(world.savedRows()).toEqual([]);
  // A brief interruption: the same pilot and pose come back, still unsaved.
  world.advance(10_000);
  const back = world.play(key);
  assert(back.joined);
  expect(back.joined.id).toBe(id);
  expect(world.actor(id).position).toEqual({ x: 1200, y: -800 });
  expect(world.actor(id).angle).toBe(1);
  expect(world.savedRows()).toEqual([]);
  world.leave(back.socket);
  world.advance(PILOT_HOLDER_MEMORY_MS - 1);
  world.engine.advanceOneFrame();
  expect(world.named(key)).toBe(id);
  world.advance(1);
  world.engine.advanceOneFrame();
  expect(world.savedRows()).toEqual([]);
  expect(world.remembered()).toEqual(NOTHING_REMEMBERED);
  expect(world.named(key)).toBeUndefined();
});

test('a page that loses its socket keeps a pilot without progress: another page’s automatic join is refused as elsewhere, and the page that held it gets the same pilot back', () => {
  const world = server();
  const key = createGuestKey();
  const tabA = createPageSessionId();
  const tabB = createPageSessionId();
  const a = world.join({ resumeToken: key, pageSession: tabA, takeover: true });
  assert(a.joined);
  const b = world.join({ resumeToken: key, pageSession: tabB, takeover: true });
  assert(b.joined);
  expect(b.joined.id).toBe(a.joined.id);
  // B's network drops; its grace runs out and the frame departs the pilot.
  expect(world.engine.pilotSessions.transportClosed(b.socket)).toBe(true);
  world.advance(PLAYER_MOTION.reconnectGraceMs + 1);
  world.engine.advanceOneFrame();
  expect(world.engine.getPlayerCount()).toBe(0);
  // A's automatic reconnect does not take the key from B.
  const automatic = world.join({ resumeToken: key, pageSession: tabA });
  expect(automatic.joined).toBeUndefined();
  expect(automatic.refusal).toBe('elsewhere');
  expect(world.engine.getPlayerCount()).toBe(0);
  // B returns to the same pilot, still unsaved.
  const returned = world.join({ resumeToken: key, pageSession: tabB });
  assert(returned.joined);
  expect(returned.joined.id).toBe(a.joined.id);
  expect(world.savedRows()).toEqual([]);
});

test('a pilot that never had progress is gone after leave and a restart: its key makes a fresh pilot and nothing errors', () => {
  const errors = vi.spyOn(logger, 'error');
  const first = server();
  const key = createGuestKey();
  const visit = first.play(key);
  assert(visit.joined);
  first.leave(visit.socket);
  expect(first.savedRows()).toEqual([]);
  first.engine.stopGameLoop();

  const restarted = server(first.store);
  const again = restarted.play(key);
  assert(again.joined);
  expect(again.error).toBeUndefined();
  expect(again.joined.id).not.toBe(visit.joined.id);
  expect(again.joined.resumeToken).toBe(key);
  expect(restarted.savedRows()).toEqual([]);
  expect(errors).not.toHaveBeenCalled();
});

test('the first join dropped before joined is resumed by its in-grace retry as the same pilot, still unsaved', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  const lost = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(lost.joined);
  expect(world.engine.pilotSessions.transportClosed(lost.socket)).toBe(true);
  world.advance(PLAYER_MOTION.reconnectGraceMs - 1);
  const retry = world.join({ resumeToken: key, pageSession: page });
  assert(retry.joined);
  expect(retry.joined.id).toBe(lost.joined.id);
  expect(world.engine.getPlayerCount()).toBe(1);
  expect(world.savedRows()).toEqual([]);
  // Once it has progress, the row it gets carries the same key's digest.
  world.engine.pilotLedger.awardPoints(retry.joined.id, 1);
  expect(world.savedRows()).toMatchObject([{ id: lost.joined.id, tokenHash: digest(key) }]);
});

test('a key whose unsaved pilot’s grace ran out before the frame swept it resumes that same pilot', () => {
  const world = server();
  const key = createGuestKey();
  const first = world.play(key);
  assert(first.joined);
  expect(world.engine.pilotSessions.transportClosed(first.socket)).toBe(true);
  world.advance(GRACE_RUNS_OUT_MS);
  // No frame ran: the join vacates the expired session and the same pilot arrives.
  const back = world.play(key);
  assert(back.joined);
  expect(back.error).toBeUndefined();
  expect(back.joined.id).toBe(first.joined.id);
  expect(world.engine.getPlayerCount()).toBe(1);
  expect(world.engine.getPlayer(first.joined.id)?.ws).toBe(back.socket);
  expect(world.savedRows()).toEqual([]);
  world.engine.pilotLedger.awardPoints(back.joined.id, 5);
  expect(world.savedRows()).toMatchObject([{ id: first.joined.id, tokenHash: digest(key) }]);
  expect(world.remembered()).toMatchObject({ rows: 1, digests: 1, unsaved: 0 });
});

test('an empty row already on disk loads, resumes by its key, and is never deleted', () => {
  const key = createGuestKey();
  const store = new WorldStore(':memory:');
  stores.push(store);
  store.checkpoint(undefined, new Map(), [
    { id: 'pilot-saved-empty', tokenHash: digest(key), name: 'Saved pilot', score: 0 },
  ]);
  const world = server(store);
  const back = world.play(key);
  assert(back.joined);
  expect(back.joined.id).toBe('pilot-saved-empty');
  world.leave(back.socket);
  world.holderWindowPasses();
  expect(world.named(key)).toBe('pilot-saved-empty');
  // Its grace path keeps it too.
  const again = world.play(key);
  assert(again.joined);
  expect(again.joined.id).toBe('pilot-saved-empty');
  world.dropUntilGone(again.socket);
  expect(world.savedRows().map((row) => row.id)).toEqual(['pilot-saved-empty']);
  world.engine.stopGameLoop();

  const restarted = server(store);
  expect(restarted.store.loadPilots().map((row) => row.id)).toEqual(['pilot-saved-empty']);
  const resumed = restarted.play(key);
  assert(resumed.joined);
  expect(resumed.joined.id).toBe('pilot-saved-empty');
});

test('a cached older client’s keyless join is not saved without progress: once it has left and its holder window ends, its key expires and the keyless rejoin flies a fresh pilot', () => {
  const world = server();
  const first = world.join({}, 'old-tab-1');
  assert(first.joined);
  expect(first.joined.id).toBe('old-tab-1');
  expect(world.savedRows()).toEqual([]);
  world.leave(first.socket);
  expect(world.savedRows()).toEqual([]);
  world.holderWindowPasses();
  expect(world.remembered()).toEqual(NOTHING_REMEMBERED);
  // Its stored key names nothing now: it is answered as its own server did.
  const stale = world.join({ resumeToken: first.joined.resumeToken }, 'old-tab-2');
  expect(stale.expired).toBe(true);
  expect(stale.joined).toBeUndefined();
  // It clears the key and joins without one, under a fresh id; its id is free again.
  const rejoined = world.join({}, 'old-tab-1');
  assert(rejoined.joined);
  expect(rejoined.joined.id).toBe('old-tab-1');
  // With progress, its row is saved and its key resumes it.
  world.engine.pilotLedger.awardPoints('old-tab-1', 3);
  expect(world.savedRows()).toMatchObject([
    { id: 'old-tab-1', tokenHash: digest(rejoined.joined.resumeToken) },
  ]);
  world.leave(rejoined.socket);
  const resumed = world.join({ resumeToken: rejoined.joined.resumeToken }, 'old-tab-3');
  assert(resumed.joined);
  expect(resumed.joined.id).toBe('old-tab-1');
});

test('a surveyor without progress that leaves is saved, so the delivery it surveyed pays its row and the settlement counts it', () => {
  const world = server();
  const key = createGuestKey();
  const scout = world.play(key, 'scout');
  assert(scout.joined);
  const surveyor = scout.joined.id;
  // A Hauler keeps the field awake and launches the rock later.
  const hauler = world.join({
    resumeToken: createGuestKey(),
    pageSession: createPageSessionId(),
    takeover: true,
    kitId: 'hauler',
    name: 'Launcher',
  });
  assert(hauler.joined);
  world.engine.pilotLedger.awardPoints(hauler.joined.id, 1);
  const rock = ore('surveyed-haul');
  world.engine.asteroidLifecycle.insert(rock);
  world.engine.abilities.survey(surveyor, rock.position, [rock], 100);
  expect(rock.surveyedBy).toEqual([surveyor]);
  // The survey is a claim on the delivery's points, which outlasts the visit.
  world.leave(scout.socket);
  world.holderWindowPasses();
  const settled = world.settlementPoints();
  rock.boost = { phase: 'burning', ownerId: hauler.joined.id, angle: 0 };
  world.engine.asteroidManager.noteBoost(rock.id);
  world.engine.furnaceDeliveries.advance();
  expect(world.engine.asteroidManager.getAsteroid(rock.id)).toBeUndefined();
  const reward = furnaceReward(rock);
  expect(world.settlementPoints() - settled).toBe(2 * reward);
  expect(world.savedRows().find((row) => row.id === surveyor)).toMatchObject({
    tokenHash: digest(key),
    score: reward,
  });
});

test('a pilot without progress that is downed is saved with its downing, so a restart finds no downing that names a missing pilot', () => {
  const first = server(activatedStore());
  const key = createGuestKey();
  const visit = first.play(key);
  assert(visit.joined, JSON.stringify(visit.error));
  const id = visit.joined.id;
  first.actor(id).spawnProtectionTimer = 0;
  expect(first.engine.shipDamage.apply(id, 'asteroid', 1000)).toMatchObject({
    applied: true,
    isDestroyed: false,
  });
  expect(first.savedRows().map((row) => row.id)).toEqual([id]);
  // The server stops without a goodbye; the downing and the row are both on disk.
  first.engine.stopGameLoop();

  const restarted = server(first.store);
  const saved = new Set(restarted.store.loadPilots().map((row) => row.id));
  const downings = (restarted.store.load().cooperative?.records ?? []).filter(
    (record) => record.kind === 'downed'
  );
  expect(downings.map((record) => record.id)).toEqual([id]);
  for (const downing of downings) {
    expect(saved.has(downing.id)).toBe(true);
  }
  const back = restarted.play(key);
  assert(back.joined);
  expect(back.joined.id).toBe(id);
  expect(restarted.actor(id).downedUntil).toBeGreaterThan(0);
});

test('a pilot without progress named as a hive contributor is saved, so a restart finds no contributor that names a missing pilot', () => {
  const site = frontierSite('frontier:2,0');
  assert(site);
  const hive: CooperativeRecord = {
    kind: 'hive',
    id: site.id,
    position: site.position,
    frontier: site.frontier,
    queenHealth: 0,
    birthFramesLeft: 480,
    clearedAt: 1,
    sacs: [0, 0],
    sacDeadline: null,
    sacsCompletedAt: 1,
    restoredValue: 0,
    contributors: [],
    commissionedAt: null,
  };
  const first = server(
    activatedStore([
      hive,
      { kind: 'supply', id: TOWN_HEARTH.id, availableValue: 500, nextShipment: 0 },
    ])
  );
  const key = createGuestKey();
  const visit = first.play(key, 'hauler');
  assert(visit.joined);
  const id = visit.joined.id;
  const pilot = first.actor(id);
  pilot.haulerUtility = 'tow_cable';
  pilot.position = { x: 0, y: 0 };
  // A supply shipment pays no points: the hive's contributor list is the only claim.
  expect(first.engine.supplyRestoration.withdraw(id)).toBe(true);
  const shipment = pilot.harpoonTargetId ?? '';
  const rock = first.engine.asteroidManager.getAsteroid(shipment);
  assert(rock);
  pilot.position = { ...site.position };
  rock.position = { ...site.position };
  rock.velocity = { x: 0, y: 0 };
  first.engine.advanceOneFrame();
  first.engine.furnaceDeliveries.advance();
  expect(first.engine.asteroidManager.getAsteroid(shipment)).toBeUndefined();
  expect(first.engine.cooperative.get('hive', site.id)?.contributors).toEqual([id]);
  expect(first.actor(id).score).toBe(0);
  first.leave(visit.socket);
  first.holderWindowPasses();
  expect(first.savedRows().map((row) => row.id)).toEqual([id]);
  first.engine.stopGameLoop();

  const restarted = server(first.store);
  const saved = new Set(restarted.store.loadPilots().map((row) => row.id));
  const contributors = (restarted.store.load().cooperative?.records ?? []).flatMap((record) =>
    record.kind === 'hive' ? record.contributors : []
  );
  expect(contributors).toEqual([id]);
  for (const contributor of contributors) {
    expect(saved.has(contributor)).toBe(true);
  }
});

test('a mining hit names the miner in the rock’s saved history, so a miner without progress is saved', () => {
  const world = server();
  const key = createGuestKey();
  const visit = world.play(key);
  assert(visit.joined);
  const rock = ore('mined-deposit');
  world.engine.asteroidLifecycle.insert(rock);
  world.engine.asteroidManager.recordMiningHit(rock.id, visit.joined.id);
  expect(rock.miningContributors).toEqual([visit.joined.id]);
  expect(world.savedRows().map((row) => row.id)).toEqual([visit.joined.id]);
  world.leave(visit.socket);
  world.holderWindowPasses();
  expect(world.named(key)).toBe(visit.joined.id);
});

test('a pilot without progress online when the server shuts down is kept, so the restart resumes it by its key at its pose; one that left more than two minutes before is not', async () => {
  const directory = mkdtempSync(joinPath(tmpdir(), 'georoids-shutdown-'));
  directories.push(directory);
  const path = joinPath(directory, 'world.sqlite');
  const first = server(new WorldStore(path));
  const goneKey = createGuestKey();
  const gone = first.play(goneKey);
  assert(gone.joined);
  first.dropUntilGone(gone.socket);
  first.holderWindowPasses();
  const onlineKey = createGuestKey();
  const online = first.play(onlineKey);
  assert(online.joined);
  const id = online.joined.id;
  const ship = first.actor(id);
  ship.position.x = 1234;
  ship.position.y = -567;
  expect(first.savedRows()).toEqual([]);

  // A deploy's SIGTERM: the loop stops, the transports close (the pilot is in
  // its reconnect grace), and the shutdown flush runs and closes the store.
  first.engine.stopGameLoop();
  expect(first.engine.pilotSessions.transportClosed(online.socket)).toBe(true);
  await first.engine.checkpointer.shutdown();
  stores.splice(stores.indexOf(first.store), 1);

  const restarted = server(new WorldStore(path));
  expect(restarted.store.loadPilots()).toMatchObject([
    { id, tokenHash: digest(onlineKey), position: { x: 1234, y: -567 } },
  ]);
  // The new server's clock runs on from the old one's, a few seconds later.
  restarted.advance(GRACE_RUNS_OUT_MS + PILOT_HOLDER_MEMORY_MS + 5_000);
  const back = restarted.play(onlineKey);
  assert(back.joined);
  expect(back.joined.id).toBe(id);
  expect(restarted.actor(id).position).toEqual({ x: 1234, y: -567 });
  // The pilot that left before its holder window ended was forgotten: its key names nothing.
  expect(restarted.named(goneKey)).toBeUndefined();
});

test('a held pilot whose row goes is no longer unsaved, and a world record naming a held unsaved pilot writes its restore point', () => {
  const world = server();
  const ledger = world.engine.pilotLedger;
  const dropped = world.play(createGuestKey());
  assert(dropped.joined);
  expect(ledger.withhold(dropped.joined.id, undefined)).toBe(true);
  expect(ledger.unsaved(dropped.joined.id)).toBe(false);
  expect(world.remembered().unsaved).toBe(0);
  world.leave(dropped.socket);

  const key = createGuestKey();
  const held = world.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
    name: 'Held pilot',
  });
  assert(held.joined);
  const restorePoint = ledger.saved(held.joined.id);
  expect(ledger.withhold(held.joined.id, restorePoint)).toBe(true);
  expect(ledger.unsaved(held.joined.id)).toBe(true);
  ledger.retain(held.joined.id);
  expect(ledger.unsaved(held.joined.id)).toBe(false);
  expect(world.savedRows()).toMatchObject([{ id: held.joined.id, tokenHash: digest(key) }]);
});

test('a cached older client’s keyless join cannot take a forgotten pilot’s server-made id, and still keeps its own client id', () => {
  const world = server();
  const visit = world.play(createGuestKey());
  assert(visit.joined);
  const forgotten = visit.joined.id;
  expect(forgotten.startsWith('pilot-')).toBe(true);
  world.leave(visit.socket);
  world.holderWindowPasses();
  expect(world.engine.pilotLedger.has(forgotten)).toBe(false);

  const taking = world.join({}, forgotten);
  expect(taking.joined).toBeUndefined();
  expect(taking.error).toBe('Player ID or name is missing or invalid');
  expect(world.engine.getPlayer(forgotten)).toBeUndefined();

  const own = world.join({}, 'client-0f4c1d2e-older-tab');
  assert(own.joined);
  expect(own.joined.id).toBe('client-0f4c1d2e-older-tab');
});

/** A pilot with a banked point, online so the field stays awake while another pilot is away. */
function bystander(world: ReturnType<typeof server>, kitId: ShipKitId = 'hauler') {
  const joined = world.join({
    resumeToken: createGuestKey(),
    pageSession: createPageSessionId(),
    takeover: true,
    kitId,
    name: 'Bystander',
  });
  assert(joined.joined);
  world.engine.pilotLedger.awardPoints(joined.joined.id, 1);
  return joined.joined.id;
}

test('a coupling Hauler without progress is saved when its coupling activates, so the burn it launched pays its row after it leaves and a restart', () => {
  const first = server();
  bystander(first);
  const key = createGuestKey();
  const visit = first.play(key, 'hauler');
  assert(visit.joined);
  const id = visit.joined.id;
  const hauler = first.actor(id);
  // The utility alone, with no tool in the hold, so nothing else is progress.
  hauler.haulerUtility = 'boost_coupling';
  hauler.position = { x: 0, y: 0 };
  hauler.angle = 0;
  const rock = { ...ore('coupled-rock'), position: { x: 150, y: 0 } };
  first.engine.asteroidLifecycle.insert(rock);
  expect(first.engine.abilities.use(id)).toBe(true);
  expect(first.savedRows().map((row) => row.id)).toContain(id);
  expect(first.engine.abilities.use(id)).toBe(true);
  expect(rock.boost?.phase).toBe('burning');
  first.leave(visit.socket);
  first.holderWindowPasses();
  const furnace = nearestFurnace(rock.position);
  rock.position = { x: furnace.position.x + furnace.radius, y: furnace.position.y };
  first.engine.furnaceDeliveries.advance();
  expect(first.engine.asteroidManager.getAsteroid(rock.id)).toBeUndefined();
  const reward = furnaceReward(rock);
  expect(first.savedRows().find((row) => row.id === id)).toMatchObject({
    tokenHash: digest(key),
    score: reward,
  });
  first.engine.stopGameLoop();

  const restarted = server(first.store);
  const back = restarted.play(key, 'hauler');
  assert(back.joined);
  expect(back.joined.id).toBe(id);
  expect(restarted.actor(id).score).toBe(reward);
});

test('a Scout without progress is saved when it launches a probe, before the probe names it anywhere, so the rock it scans pays its row after it leaves and a restart', () => {
  const first = server();
  const launcher = bystander(first);
  const key = createGuestKey();
  const visit = first.play(key, 'scout');
  assert(visit.joined);
  const id = visit.joined.id;
  const scout = first.actor(id);
  // The utility alone, with no probe tool in the hold, so nothing else is progress.
  scout.scoutUtility = 'survey_probe';
  scout.position = { x: 0, y: 0 };
  scout.angle = 0;
  const rock = { ...ore('probed-rock'), position: { x: 200, y: 0 } };
  first.engine.asteroidLifecycle.insert(rock);
  expect(first.engine.abilities.use(id)).toBe(true);
  // The probe is still in flight: only the launch can have saved the Scout.
  expect(rock.surveyedBy ?? []).toEqual([]);
  expect(first.savedRows().map((row) => row.id)).toContain(id);
  resolveToolFlights(first.engine);
  expect(rock.surveyedBy).toEqual([id]);
  first.leave(visit.socket);
  first.holderWindowPasses();
  rock.position = { x: 0, y: 0 };
  rock.boost = { phase: 'burning', ownerId: launcher, angle: 0 };
  first.engine.asteroidManager.noteBoost(rock.id);
  first.engine.furnaceDeliveries.advance();
  expect(first.engine.asteroidManager.getAsteroid(rock.id)).toBeUndefined();
  const reward = furnaceReward(rock);
  expect(first.savedRows().find((row) => row.id === id)).toMatchObject({
    tokenHash: digest(key),
    score: reward,
  });
  first.engine.stopGameLoop();

  const restarted = server(first.store);
  const back = restarted.play(key, 'scout');
  assert(back.joined);
  expect(back.joined.id).toBe(id);
  expect(restarted.actor(id).score).toBe(reward);
});

test('a Scout that spends its last points on a civic furnace is saved as its builder, so a restart finds no module that names a missing pilot', () => {
  const lot = civicLot('street-1-0');
  assert(lot);
  const first = server();
  const key = createGuestKey();
  const visit = first.play(key, 'scout');
  assert(visit.joined);
  const id = visit.joined.id;
  const scout = first.actor(id);
  scout.position = { ...lot.position };
  // Exactly the cost, never checkpointed: after the build the Scout holds nothing.
  scout.score = lot.cost;
  expect(first.engine.civicTransactions.build(scout)).toBe(true);
  expect(scout.score).toBe(0);
  expect(first.savedRows().map((row) => row.id)).toEqual([id]);
  first.leave(visit.socket);
  first.holderWindowPasses();
  expect(first.named(key)).toBe(id);
  first.engine.stopGameLoop();

  const restarted = server(first.store);
  const builders = (restarted.store.loadWorld()?.civicModules ?? []).map(
    (module) => module.builderId
  );
  expect(builders).toEqual([id]);
  const saved = new Set(restarted.store.loadPilots().map((row) => row.id));
  expect(saved.has(id)).toBe(true);
});

test('a pilot without progress that left in the last two minutes when the server shuts down is kept, so the restart resumes it by its key', async () => {
  const directory = mkdtempSync(joinPath(tmpdir(), 'georoids-lapsing-'));
  directories.push(directory);
  const path = joinPath(directory, 'world.sqlite');
  const first = server(new WorldStore(path));
  const key = createGuestKey();
  const visit = first.play(key);
  assert(visit.joined);
  const id = visit.joined.id;
  // Its Wi-Fi drops; the grace runs out and the pilot departs, still unsaved.
  first.dropUntilGone(visit.socket);
  expect(first.engine.getPlayer(id)).toBeUndefined();
  expect(first.named(key)).toBe(id);
  expect(first.savedRows()).toEqual([]);

  // A deploy a few seconds later, well inside its holder window.
  first.advance(5_000);
  first.engine.stopGameLoop();
  await first.engine.checkpointer.shutdown();
  stores.splice(stores.indexOf(first.store), 1);

  const restarted = server(new WorldStore(path));
  expect(restarted.store.loadPilots()).toMatchObject([{ id, tokenHash: digest(key) }]);
  const back = restarted.play(key);
  assert(back.joined);
  expect(back.joined.id).toBe(id);
});
