/* @vitest-environment node */

import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import type { GameEntity } from '../../../server/core/EntityManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { logger } from '../../../setup/serverLogger';
import { createGuestKey, createPageSessionId } from '../../../shared/pilotResume';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { RecordingSocket } from '../../support/recordingSocket';

const stores: WorldStore[] = [];
const engines: GameEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) {
    engine.stopGameLoop();
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  vi.restoreAllMocks();
});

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
    data: { resumeToken?: string; pageSession?: string; takeover?: true },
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
          ...data,
        },
      },
      socket
    );
    const joined = socket.lastReceived('joined')?.data as
      | { id: string; resumeToken: string }
      | undefined;
    return {
      socket,
      joined,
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
    play(key: string) {
      const page = createPageSessionId();
      return join({ resumeToken: key, pageSession: page, takeover: true });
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
      };
    },
  };
}

const NOTHING_REMEMBERED = { rows: 0, digests: 0, unsaved: 0, dirty: 0, holders: 0 };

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
  }
  expect(world.savedRows()).toEqual([]);
  expect(world.remembered()).toEqual(NOTHING_REMEMBERED);
  for (const key of keys) {
    expect(world.engine.pilotSessions.pilotNamedBy(key)).toBeUndefined();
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
  expect(first.engine.pilotSessions.pilotNamedBy(key)).toBe(id);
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

test('a pose, a recent flight and damage are not progress: nothing is saved and the pilot is forgotten when it leaves', () => {
  const world = server();
  const key = createGuestKey();
  const visit = world.play(key);
  assert(visit.joined);
  const actor = world.actor(visit.joined.id);
  actor.position = { x: 1200, y: -800 };
  actor.velocity = { x: 3, y: 4 };
  actor.angle = 1;
  actor.health -= 10;
  world.advance(5000);
  expect(world.savedRows()).toEqual([]);
  world.leave(visit.socket);
  expect(world.savedRows()).toEqual([]);
  expect(world.remembered()).toEqual(NOTHING_REMEMBERED);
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

test('a key whose unsaved pilot’s grace ran out before the frame swept it makes a fresh pilot that takes the key', () => {
  const world = server();
  const key = createGuestKey();
  const first = world.play(key);
  assert(first.joined);
  expect(world.engine.pilotSessions.transportClosed(first.socket)).toBe(true);
  world.advance(GRACE_RUNS_OUT_MS);
  // No frame ran: the join sweeps the expired session and forgets its pilot.
  const fresh = world.play(key);
  assert(fresh.joined);
  expect(fresh.error).toBeUndefined();
  expect(fresh.joined.id).not.toBe(first.joined.id);
  expect(world.engine.getPlayer(first.joined.id)).toBeUndefined();
  expect(world.engine.pilotSessions.pilotNamedBy(key)).toBe(fresh.joined.id);
  world.engine.pilotLedger.awardPoints(fresh.joined.id, 5);
  expect(world.savedRows()).toMatchObject([{ id: fresh.joined.id, tokenHash: digest(key) }]);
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
  expect(world.engine.pilotSessions.pilotNamedBy(key)).toBe('pilot-saved-empty');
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

test('a cached older client’s keyless join is not saved without progress: after it leaves, its key expires and the keyless rejoin flies a fresh pilot', () => {
  const world = server();
  const first = world.join({}, 'old-tab-1');
  assert(first.joined);
  expect(first.joined.id).toBe('old-tab-1');
  expect(world.savedRows()).toEqual([]);
  world.leave(first.socket);
  expect(world.savedRows()).toEqual([]);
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
