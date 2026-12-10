/* @vitest-environment node */

import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { logger } from '../../../setup/serverLogger';
import {
  createGuestKey,
  createPageSessionId,
  PILOT_HOLDER_MEMORY_MS,
  PILOT_MOVED_CLOSE_CODE,
} from '../../../shared/pilotResume';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { RecordingSocket } from '../../support/recordingSocket';

const MINTED_PILOT_ID_PATTERN = /^pilot-[0-9a-f-]{36}$/u;
const GUEST_KEY_PATTERN = /^[0-9a-f]{64}$/u;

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

/** One server with a saved world, a clock the test moves, and its join path. */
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
  return {
    engine,
    store,
    advance(ms: number) {
      elapsed += ms;
    },
    /** A join as a browser sends it, on a fresh socket unless one is given. */
    join(
      data: {
        resumeToken?: string;
        pageSession?: string;
        takeover?: true;
        name?: string;
      },
      id = data.pageSession ?? 'legacy-pilot',
      socket = new RecordingSocket()
    ) {
      vi.spyOn(socket, 'close');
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
      const joined = socket.lastReceived('joined')?.data;
      return {
        socket,
        joined:
          joined !== null && typeof joined === 'object'
            ? (joined as { id: string; resumeToken: string })
            : undefined,
        refusal: (socket.lastReceived('resumeRefused')?.data as { reason?: string } | undefined)
          ?.reason,
        error: socket.lastReceived('error')?.data,
      };
    },
    /** The pilot's socket dropped; the server keeps its grace. */
    drop(socket: RecordingSocket) {
      expect(engine.pilotSessions.transportClosed(socket)).toBe(true);
    },
    savedRows() {
      engine.checkpointer.checkpoint();
      return store.loadPilots();
    },
  };
}

const digest = (key: string) => createHash('sha256').update(key).digest('hex');

test('a well-formed key that names nothing makes a pilot under that key, with a server-made id', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  const first = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(first.joined);
  expect(first.joined.id).toMatch(MINTED_PILOT_ID_PATTERN);
  expect(first.joined.id).not.toBe(page);
  expect(first.joined.resumeToken).toBe(key);
  expect(first.socket.received('sessionExpired')).toEqual([]);
  expect(world.savedRows()).toMatchObject([{ id: first.joined.id, tokenHash: digest(key) }]);
});

test('a first join whose socket drops before joined is resumed by its retry: same pilot, one saved row', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  // The server made the pilot and answered, but the socket dropped before
  // the browser read joined; the key was stored before the join left.
  const lost = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(lost.joined);
  world.drop(lost.socket);
  // The page's automatic retry presents the same key.
  const retry = world.join({ resumeToken: key, pageSession: page });
  assert(retry.joined);
  expect(retry.joined.id).toBe(lost.joined.id);
  expect(retry.joined.resumeToken).toBe(key);
  expect(world.engine.getPlayerCount()).toBe(1);
  expect(world.savedRows()).toHaveLength(1);
});

test('a resumed pilot whose joined was lost is resumed again by the reconnect, under the same key and digest', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  const first = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(first.joined);
  world.drop(first.socket);
  // The grace runs out: only the saved row holds the pilot.
  world.advance(Math.max(PLAYER_MOTION.reconnectGraceMs, PLAYER_MOTION.returnToShipMs) + 1);
  world.engine.advanceOneFrame();
  expect(world.engine.getPlayer(first.joined.id)).toBeUndefined();
  const before = world.savedRows();
  // The saved resume is answered, but its joined never reaches the browser.
  const lostAnswer = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(lostAnswer.joined);
  expect(lostAnswer.joined.id).toBe(first.joined.id);
  world.drop(lostAnswer.socket);
  // The reconnect still holds the only key there is.
  const reconnect = world.join({ resumeToken: key, pageSession: page });
  assert(reconnect.joined);
  expect(reconnect.joined.id).toBe(first.joined.id);
  expect(reconnect.joined.resumeToken).toBe(key);
  const after = world.savedRows();
  expect(after).toHaveLength(1);
  expect(after[0]?.tokenHash).toBe(digest(key));
  expect(after[0]?.credentialIssuedAt).toBe(before[0]?.credentialIssuedAt);
});

test('the last tab to press Play takes the pilot, and the tab it left cannot take it back on its own', () => {
  const world = server();
  const key = createGuestKey();
  const tabA = createPageSessionId();
  const tabB = createPageSessionId();
  const a = world.join({ resumeToken: key, pageSession: tabA, takeover: true });
  assert(a.joined);
  const b = world.join({ resumeToken: key, pageSession: tabB, takeover: true });
  assert(b.joined);
  expect(b.joined.id).toBe(a.joined.id);
  expect(a.socket.close).toHaveBeenCalledWith(PILOT_MOVED_CLOSE_CODE, expect.any(String));
  expect(world.engine.getPlayer(a.joined.id)?.ws).toBe(b.socket);

  // Tab A's automatic join, from a client that would retry, is refused.
  const automatic = world.join({ resumeToken: key, pageSession: tabA });
  expect(automatic.refusal).toBe('elsewhere');
  expect(world.engine.getPlayer(a.joined.id)?.ws).toBe(b.socket);

  // Tab B's socket drops. Its own page may come back at once; the other may
  // not, until the holder has been gone longer than a reconnect run lasts.
  world.drop(b.socket);
  expect(world.join({ resumeToken: key, pageSession: tabA }).refusal).toBe('elsewhere');
  world.advance(PILOT_HOLDER_MEMORY_MS - 1);
  expect(world.join({ resumeToken: key, pageSession: tabA }).refusal).toBe('elsewhere');
  const holderBack = world.join({ resumeToken: key, pageSession: tabB });
  assert(holderBack.joined);
  world.drop(holderBack.socket);
  world.advance(PILOT_HOLDER_MEMORY_MS);
  const taken = world.join({ resumeToken: key, pageSession: tabA });
  assert(taken.joined);
  expect(taken.joined.id).toBe(a.joined.id);

  // Play here always wins.
  const playHere = world.join({ resumeToken: key, pageSession: tabB, takeover: true });
  assert(playHere.joined);
  expect(taken.socket.close).toHaveBeenCalledWith(PILOT_MOVED_CLOSE_CODE, expect.any(String));
});

test('a cached older client is refused with a reason it retries, and only while another page is connected', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  const current = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(current.joined);
  // An older client sends no page session; its join id is its own tab's id.
  const older = world.join({ resumeToken: key }, 'old-tab');
  expect(older.refusal).toBe('conflict');
  expect(current.socket.close).not.toHaveBeenCalled();
  world.drop(current.socket);
  const resumed = world.join({ resumeToken: key }, 'old-tab');
  assert(resumed.joined);
  expect(resumed.joined.id).toBe(current.joined.id);
  // The older tab now holds the pilot, so its own reconnect may return.
  world.drop(resumed.socket);
  assert(world.join({ resumeToken: key }, 'old-tab').joined);
});

test('a cached older client’s keyless join keeps the id it asked for and gets a key the server made', () => {
  const world = server();
  const first = world.join({}, 'old-client-id');
  assert(first.joined);
  expect(first.joined.id).toBe('old-client-id');
  expect(first.joined.resumeToken).toMatch(GUEST_KEY_PATTERN);
  expect(world.savedRows()).toMatchObject([
    { id: 'old-client-id', tokenHash: digest(first.joined.resumeToken) },
  ]);
  // That id is now a pilot's: another keyless join asking for it is refused,
  // since an older client accepts no other id.
  const other = world.join({ name: 'Other pilot' }, 'old-client-id');
  expect(other.error).toBe('This pilot id is taken; refresh GeoRoids');
  // Its key resumes it.
  world.drop(first.socket);
  const resumed = world.join({ resumeToken: first.joined.resumeToken }, 'old-client-id');
  assert(resumed.joined);
  expect(resumed.joined.id).toBe('old-client-id');
});

test('a malformed key or page session is refused loudly and makes no pilot', () => {
  const world = server();
  const warnings = vi.spyOn(logger, 'warn');
  for (const data of [
    { resumeToken: 'A'.repeat(64), pageSession: createPageSessionId() },
    { resumeToken: 'a'.repeat(63), pageSession: createPageSessionId() },
    { resumeToken: createGuestKey(), pageSession: 'short' },
  ]) {
    const refused = world.join(data);
    expect(refused.joined).toBeUndefined();
    expect(['Invalid guest key', 'Invalid page session']).toContain(refused.error);
  }
  expect(world.engine.getPlayerCount()).toBe(0);
  expect(warnings).toHaveBeenCalledWith('STATE', 'join_rejected', expect.anything());
});
