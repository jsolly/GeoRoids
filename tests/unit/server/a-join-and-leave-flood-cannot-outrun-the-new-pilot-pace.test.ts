/* @vitest-environment node */

import { strict as assert } from 'node:assert';
import { afterEach, expect, test, vi } from 'vitest';
import {
  MessageHandler,
  NEW_PILOTS_PACED_ERROR,
} from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { NEW_PILOT_PACE } from '../../../server/core/pilotSeats';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { logger } from '../../../setup/serverLogger';
import { createGuestKey, createPageSessionId } from '../../../shared/pilotResume';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { RecordingSocket } from '../../support/recordingSocket';

// Independent of the production constant, so a change to it is a decision.
const BURST = 20;
const REFILL_MS = 20_000;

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

/** One server at production's new-pilot pace, with a saved world and a clock the test moves. */
function server() {
  let elapsed = 0;
  const store = new WorldStore(':memory:');
  stores.push(store);
  const engine = new GameEngine(
    82,
    new ServerClock({ wallNow: () => 100_000, monotonicNow: () => elapsed }),
    new InlineWorldPersistence(store)
  );
  engines.push(engine);
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  /** A join as a browser sends it, on a fresh socket unless one is given. */
  const join = (
    data: { resumeToken?: string; pageSession?: string; takeover?: true; name?: string },
    id = data.pageSession ?? 'legacy-pilot',
    socket = new RecordingSocket()
  ) => {
    const before = socket.inbox.length;
    handler.handleMessage(
      {
        type: 'join',
        id,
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
    const replies = socket.inbox.slice(before);
    const joined = replies.find((reply) => reply.type === 'joined')?.data as
      | { id: string; resumeToken: string }
      | undefined;
    return {
      socket,
      joined,
      refusal: (
        replies.find((reply) => reply.type === 'resumeRefused')?.data as
          | { reason?: string }
          | undefined
      )?.reason,
      error: replies.find((reply) => reply.type === 'error')?.data,
    };
  };
  return {
    engine,
    advance(ms: number) {
      elapsed += ms;
    },
    join,
    /** A current client's join with a key no pilot has, as a first visit sends it. */
    joinFresh(socket = new RecordingSocket()) {
      return join(
        { resumeToken: createGuestKey(), pageSession: createPageSessionId(), takeover: true },
        undefined,
        socket
      );
    },
    leave(socket: RecordingSocket) {
      handler.handleMessage({ type: 'leave', data: {} }, socket);
    },
    savedRows() {
      engine.checkpointer.checkpoint();
      return store.loadPilots();
    },
    /** Pages remembered as holding a pilot; read only to show a refusal left none. */
    holders(): number {
      const holders: unknown = Reflect.get(engine.pilotSessions, 'holders');
      assert(holders instanceof Map);
      return holders.size;
    },
  };
}

/** Spend the whole new-pilot budget on pilots that leave at once. */
function spendBudget(world: ReturnType<typeof server>): void {
  for (let made = 0; made < BURST; made++) {
    const fresh = world.joinFresh();
    assert(fresh.joined, `new pilot ${made + 1} of the burst was refused`);
    world.leave(fresh.socket);
  }
}

test('the production pace is the burst and refill these scenarios assume', () => {
  expect(NEW_PILOT_PACE).toEqual({ burst: BURST, refillMs: REFILL_MS });
});

test('quick join and leave cycles with fresh keys save at most the burst, refuse the rest as capacity and make pilots again as the budget refills', () => {
  const world = server();
  const outcomes: Array<'joined' | 'capacity' | 'other'> = [];
  // Six sockets, five join-and-leave cycles each: the per-socket join limit's
  // whole allowance, so only the new-pilot pace can stop the flood.
  for (let socketIndex = 0; socketIndex < 6; socketIndex++) {
    const socket = new RecordingSocket();
    for (let cycle = 0; cycle < 5; cycle++) {
      const attempt = world.joinFresh(socket);
      if (attempt.joined) {
        outcomes.push('joined');
        world.leave(socket);
      } else {
        outcomes.push(attempt.refusal === 'capacity' ? 'capacity' : 'other');
        expect(attempt.error).toBeUndefined();
      }
    }
  }
  expect(outcomes.filter((outcome) => outcome === 'joined')).toHaveLength(BURST);
  expect(outcomes.slice(BURST)).toEqual(Array(30 - BURST).fill('capacity'));
  // Every pilot the burst made left, and its row stayed; no refused join left
  // a pilot or a row behind.
  expect(world.engine.getAllPlayers()).toEqual([]);
  expect(world.savedRows()).toHaveLength(BURST);

  world.advance(REFILL_MS - 1);
  expect(world.joinFresh().refusal).toBe('capacity');
  world.advance(1);
  const refilled = world.joinFresh();
  assert(refilled.joined);
  world.leave(refilled.socket);
  expect(world.joinFresh().refusal).toBe('capacity');
  expect(world.savedRows()).toHaveLength(BURST + 1);

  world.advance(3 * REFILL_MS);
  const later: Array<string | undefined> = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const fresh = world.joinFresh();
    later.push(fresh.joined ? 'joined' : fresh.refusal);
    world.leave(fresh.socket);
  }
  expect(later).toEqual(['joined', 'joined', 'joined', 'capacity']);
  expect(world.savedRows()).toHaveLength(BURST + 4);
});

test('a refused new pilot leaves no actor, saved row or holder, and its key makes the pilot once the budget refills', () => {
  const world = server();
  spendBudget(world);
  const holders = world.holders();
  const key = createGuestKey();
  const page = createPageSessionId();
  const refused = world.join({ resumeToken: key, pageSession: page, takeover: true });
  expect(refused.refusal).toBe('capacity');
  expect(refused.joined).toBeUndefined();
  expect(world.engine.getPlayerBySocket(refused.socket)).toBeUndefined();
  expect(world.engine.pilotSessions.pilotNamedBy(key)).toBeUndefined();
  expect(world.savedRows()).toHaveLength(BURST);
  expect(world.holders()).toBe(holders);

  world.advance(REFILL_MS);
  // The browser kept its key, so its automatic retry makes the pilot under it.
  const retried = world.join({ resumeToken: key, pageSession: page });
  assert(retried.joined);
  expect(retried.joined.resumeToken).toBe(key);
  expect(world.engine.pilotSessions.pilotNamedBy(key)).toBe(retried.joined.id);
});

test('a saved pilot resumes and a live pilot reconnects while the new-pilot budget is empty', () => {
  const world = server();
  const savedKey = createGuestKey();
  const saved = world.join({
    resumeToken: savedKey,
    pageSession: createPageSessionId(),
    takeover: true,
    name: 'Saved pilot',
  });
  assert(saved.joined);
  world.leave(saved.socket);
  const liveKey = createGuestKey();
  const livePage = createPageSessionId();
  const live = world.join({
    resumeToken: liveKey,
    pageSession: livePage,
    takeover: true,
    name: 'Live pilot',
  });
  assert(live.joined);
  // The live pilot's socket drops; its session waits out its grace.
  expect(world.engine.pilotSessions.transportClosed(live.socket)).toBe(true);
  for (let made = 2; made < BURST; made++) {
    const fresh = world.joinFresh();
    assert(fresh.joined);
    world.leave(fresh.socket);
  }
  expect(world.joinFresh().refusal).toBe('capacity');

  const resumed = world.join({
    resumeToken: savedKey,
    pageSession: createPageSessionId(),
    takeover: true,
    name: 'Saved pilot',
  });
  assert(resumed.joined, `saved resume refused: ${String(resumed.refusal ?? resumed.error)}`);
  expect(resumed.joined.id).toBe(saved.joined.id);
  const reconnected = world.join({
    resumeToken: liveKey,
    pageSession: livePage,
    name: 'Live pilot',
  });
  assert(
    reconnected.joined,
    `live reconnect refused: ${String(reconnected.refusal ?? reconnected.error)}`
  );
  expect(reconnected.joined.id).toBe(live.joined.id);

  // Neither resume spent from the budget, nor did either refill it.
  expect(world.joinFresh().refusal).toBe('capacity');
  expect(world.savedRows()).toHaveLength(BURST);
});

test('an older client’s keyless join is paced the same way, ends at once with an error, and its retry keeps its id', () => {
  const world = server();
  spendBudget(world);
  const refused = world.join({}, 'older-tab');
  // That client ignores a resume refusal for a keyless join and waits out
  // its join deadline; an error ends its join now, so Enter Universe retries.
  expect(refused.error).toBe(NEW_PILOTS_PACED_ERROR);
  expect(refused.refusal).toBeUndefined();
  expect(refused.joined).toBeUndefined();
  expect(world.engine.getPlayer('older-tab')).toBeUndefined();
  expect(world.engine.pilotLedger.has('older-tab')).toBe(false);
  expect(world.savedRows()).toHaveLength(BURST);

  world.advance(REFILL_MS);
  const retried = world.join({}, 'older-tab');
  assert(retried.joined);
  expect(retried.joined.id).toBe('older-tab');
  expect(world.savedRows()).toHaveLength(BURST + 1);
});

test('a flood of refused new pilots logs one warning a minute with the count it suppressed, and no line per join', () => {
  const world = server();
  spendBudget(world);
  const warn = vi.spyOn(logger, 'warn');
  const info = vi.spyOn(logger, 'info');
  const paced = () =>
    warn.mock.calls.filter((call) => call[1] === 'new_pilots_paced').map((call) => call[2]);

  for (let attempt = 0; attempt < 200; attempt++) {
    const refused = attempt % 2 === 0 ? world.joinFresh() : world.join({}, `older-tab-${attempt}`);
    expect(refused.joined).toBeUndefined();
    world.advance(100);
  }
  expect(paced()).toEqual([{ releaseId: expect.any(String) }]);
  expect(info.mock.calls.filter((call) => call[1] === 'pilot_resume_refused')).toEqual([]);

  // A minute after the first warning the budget has refilled by three; the
  // refusal after those three pilots logs the next line with the count.
  world.advance(60_000 - 200 * 100);
  for (let made = 0; made < 3; made++) {
    const fresh = world.joinFresh();
    assert(fresh.joined);
    world.leave(fresh.socket);
  }
  expect(world.joinFresh().refusal).toBe('capacity');
  expect(paced()).toEqual([
    { releaseId: expect.any(String) },
    { releaseId: expect.any(String), suppressed: 199 },
  ]);
});
