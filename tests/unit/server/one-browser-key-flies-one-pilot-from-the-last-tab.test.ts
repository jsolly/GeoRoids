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
  SHARED_GUEST_KEY_ERROR,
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
        snapshotVersion?: number;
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
    /** The pilot banks a score, which is progress: its row is saved from now on. */
    progress(id: string) {
      expect(engine.pilotLedger.awardPoints(id, 10)).toBeGreaterThan(0);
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
  // Nothing is saved until the pilot has progress; then its row carries the key's digest.
  expect(world.savedRows()).toEqual([]);
  world.progress(first.joined.id);
  expect(world.savedRows()).toMatchObject([{ id: first.joined.id, tokenHash: digest(key) }]);
});

test('a current client’s key that makes a new pilot is logged with its origin and never the key; a resume and an older client’s join are not', () => {
  const world = server();
  const info = vi.spyOn(logger, 'info');
  const newPilots = () =>
    info.mock.calls.filter((call) => call[1] === 'guest_key_new_pilot').map((call) => call[2]);
  const player = createGuestKey();
  const automatic = createGuestKey();
  const taken = world.join({
    resumeToken: player,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  const reconnected = world.join({
    resumeToken: automatic,
    pageSession: createPageSessionId(),
    name: 'Second pilot',
  });
  assert(taken.joined && reconnected.joined);
  expect(newPilots()).toEqual([
    { playerId: taken.joined.id, origin: 'takeover' },
    { playerId: reconnected.joined.id, origin: 'automatic' },
  ]);
  // Resuming the key's pilot, or an older client's keyless join, makes no such line.
  world.join({ resumeToken: player, pageSession: createPageSessionId(), takeover: true });
  world.join({ name: 'Older pilot' }, 'older-tab');
  expect(newPilots()).toHaveLength(2);
  expect(JSON.stringify(info.mock.calls)).not.toContain(player);
  expect(JSON.stringify(info.mock.calls)).not.toContain(automatic);
});

test('a first join whose socket drops before joined is resumed by its retry: same pilot, no row until progress', () => {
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
  expect(world.savedRows()).toEqual([]);
  world.progress(retry.joined.id);
  expect(world.savedRows()).toMatchObject([{ id: lost.joined.id, tokenHash: digest(key) }]);
});

test('a resumed pilot whose joined was lost is resumed again by the reconnect, under the same key and digest', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  const first = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(first.joined);
  world.progress(first.joined.id);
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
  // A saved pilot: its holder outlasts its grace. (One without progress is
  // forgotten when its grace ends; its key then names nothing.)
  world.progress(a.joined.id);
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

test('a cached older client is refused with a reason it retries while another page holds the pilot, its grace included', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  const current = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(current.joined);
  world.progress(current.joined.id);
  // An older client sends no page session; its join id is its own tab's id.
  const older = world.join({ resumeToken: key }, 'old-tab');
  expect(older.refusal).toBe('conflict');
  expect(current.socket.close).not.toHaveBeenCalled();
  // The holder's socket drops: through its grace and the holder window the
  // older tab still may not take the pilot, as a current tab's reconnect may not.
  world.drop(current.socket);
  expect(world.join({ resumeToken: key }, 'old-tab').refusal).toBe('conflict');
  world.advance(PILOT_HOLDER_MEMORY_MS - 1);
  expect(world.join({ resumeToken: key }, 'old-tab').refusal).toBe('conflict');
  // The holder's own page may still come back in that window.
  const holderBack = world.join({ resumeToken: key, pageSession: page });
  assert(holderBack.joined);
  world.drop(holderBack.socket);
  world.advance(PILOT_HOLDER_MEMORY_MS);
  const resumed = world.join({ resumeToken: key }, 'old-tab');
  assert(resumed.joined);
  expect(resumed.joined.id).toBe(current.joined.id);
  // The older tab now holds the pilot, so its own reconnect may return.
  world.drop(resumed.socket);
  assert(world.join({ resumeToken: key }, 'old-tab').joined);
});

test('a cached older tab that leaves comes straight back under the new id it mints, within the holder window', () => {
  const world = server();
  // An older client's first join sends no key; the server makes one.
  const first = world.join({}, 'old-tab-1');
  assert(first.joined);
  const key = first.joined.resumeToken;
  world.progress(first.joined.id);
  // A reload or kit change: the socket closes and the older client mints a
  // new join id for the next Enter Universe.
  world.drop(first.socket);
  const reloaded = world.join({ resumeToken: key }, 'old-tab-2');
  assert(reloaded.joined);
  expect(reloaded.joined.id).toBe(first.joined.id);
  // Back to the menu, which removes the pilot, then in again a moment later.
  world.engine.removePlayer(reloaded.joined.id);
  world.advance(1);
  const again = world.join({ resumeToken: key }, 'old-tab-3');
  assert(again.joined);
  expect(again.joined.id).toBe(first.joined.id);
  expect(world.savedRows()).toHaveLength(1);
});

test('an older holder never blocks an older tab, even before its old socket closes; a current holder does', () => {
  const world = server();
  const olderHolder = world.join({}, 'old-tab-1');
  assert(olderHolder.joined);
  const key = olderHolder.joined.resumeToken;
  // The older tab's new socket joins under a new id before its old socket's
  // close reaches the server: it resumes the pilot, as on main.
  const rejoined = world.join({ resumeToken: key }, 'old-tab-2');
  assert(rejoined.joined);
  expect(rejoined.joined.id).toBe(olderHolder.joined.id);
  expect(olderHolder.socket.close).toHaveBeenCalledWith(PILOT_MOVED_CLOSE_CODE, expect.any(String));
  // A current tab's automatic reconnect still may not take it from that tab.
  expect(world.join({ resumeToken: key, pageSession: createPageSessionId() }).refusal).toBe(
    'elsewhere'
  );
  expect(rejoined.socket.close).not.toHaveBeenCalled();
  // A current page takes it with Play here and holds it against older tabs.
  const page = createPageSessionId();
  const currentHolder = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(currentHolder.joined);
  expect(world.join({ resumeToken: key }, 'old-tab-3').refusal).toBe('conflict');
  expect(currentHolder.socket.close).not.toHaveBeenCalled();
});

test('a live session that refuses the socket as a conflict never falls through to a saved arrival that vacates its pilot', () => {
  const world = server();
  const key = createGuestKey();
  const flying = world.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  assert(flying.joined);
  const actor = world.engine.getPlayer(flying.joined.id);
  assert(actor);
  world.progress(flying.joined.id);
  expect(world.savedRows()).toHaveLength(1);
  // The live session refuses this socket; the pilot also has a saved row.
  vi.spyOn(world.engine.playerMotion, 'resume').mockReturnValueOnce({
    ok: false,
    refusal: 'conflict',
    error: 'Socket already owns a different motion session',
  });
  const refused = world.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  expect(refused.refusal).toBe('conflict');
  expect(world.engine.getPlayer(flying.joined.id)).toBe(actor);
  expect(actor.ws).toBe(flying.socket);
  expect(flying.socket.close).not.toHaveBeenCalled();
  expect(world.engine.getPlayerCount()).toBe(1);
});

test('a cached older client’s keyless join keeps the id it asked for and gets a key the server made', () => {
  const world = server();
  const first = world.join({}, 'old-client-id');
  assert(first.joined);
  expect(first.joined.id).toBe('old-client-id');
  expect(first.joined.resumeToken).toMatch(GUEST_KEY_PATTERN);
  expect(world.savedRows()).toEqual([]);
  world.progress(first.joined.id);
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

test('a flood of malformed joins on one socket closes it and logs a bounded number of rejections', () => {
  const world = server();
  const warnings = vi.spyOn(logger, 'warn');
  const socket = new RecordingSocket();
  for (let attempt = 0; attempt < 50; attempt++) {
    world.join(
      { resumeToken: 'A'.repeat(64), pageSession: createPageSessionId() },
      'flood',
      socket
    );
  }
  expect(socket.close).toHaveBeenCalledWith(1008, 'Too many join requests');
  const rejected = warnings.mock.calls.filter((call) => call[1] === 'join_rejected');
  expect(rejected.length).toBeLessThanOrEqual(5);
  expect(world.engine.getPlayerCount()).toBe(0);
});

test('a cached outdated client’s join is answered with its refresh message at info and never counts toward the join limit', () => {
  const world = server();
  const warnings = vi.spyOn(logger, 'warn');
  const info = vi.spyOn(logger, 'info');
  const socket = new RecordingSocket();
  for (let attempt = 0; attempt < 12; attempt++) {
    const refused = world.join({ snapshotVersion: SNAPSHOT_VERSION - 1 }, `old-${attempt}`, socket);
    expect(refused.error).toBe('Client update required; refresh GeoRoids');
    expect(socket.received('error')).toHaveLength(attempt + 1);
  }
  expect(socket.close).not.toHaveBeenCalled();
  expect(warnings.mock.calls.filter((call) => call[1] === 'join_rejected')).toEqual([]);
  // One line for the socket, however many outdated joins it sends.
  expect(info.mock.calls.filter((call) => call[1] === 'join_outdated_client')).toHaveLength(1);
  // The same socket still joins: the refusals used none of its allowance.
  const joined = world.join({ name: 'Current pilot' }, 'older-join-id', socket);
  expect(joined.joined).toBeDefined();
  expect(world.engine.getPlayerCount()).toBe(1);
});

test('a pilot whose grace runs out while its resume is read is judged at one instant, never half live and half expired', () => {
  const world = server();
  const key = createGuestKey();
  const page = createPageSessionId();
  const first = world.join({ resumeToken: key, pageSession: page, takeover: true });
  assert(first.joined);
  world.drop(first.socket);
  // The last millisecond of the grace: the clock moves past it after the
  // session's owner is looked up, before anything else in the resume reads it.
  world.advance(PLAYER_MOTION.reconnectGraceMs - 1);
  const motion = world.engine['playerMotion'];
  const liveOwner = motion.liveOwner.bind(motion);
  vi.spyOn(motion, 'liveOwner').mockImplementation((...args) => {
    const owner = liveOwner(...args);
    world.advance(1);
    return owner;
  });
  const resume = vi.spyOn(motion, 'resume');
  const back = world.join({ resumeToken: key, pageSession: page });
  expect(back.error).not.toBe('Internal server error');
  expect(back.joined?.id).toBe(first.joined.id);
  // The owner lookup and the resume it leads to judge the grace at one instant.
  const lookedUpAt = vi.mocked(motion.liveOwner).mock.calls.at(-1)?.[1];
  expect(lookedUpAt).toBeDefined();
  expect(resume.mock.calls.at(-1)?.[2]).toBe(lookedUpAt);
});

test('join debug logs name the page session or an older client’s join id, and a pilot id only once known', () => {
  const world = server();
  const debug = vi.spyOn(logger, 'debug');
  const page = createPageSessionId();
  const current = world.join({ resumeToken: createGuestKey(), pageSession: page, takeover: true });
  assert(current.joined);
  const older = world.join({ name: 'Older pilot' }, 'older-join-id');
  assert(older.joined);
  const fields = (message: string) =>
    debug.mock.calls
      .filter((call) => call[0] === message)
      .map((call) => Object.keys((call[1] ?? {}) as object));
  for (const message of ['Handling join message', 'Player join']) {
    const logged = debug.mock.calls.filter((call) => call[0] === message);
    expect(logged.map((call) => call[1])).toEqual([
      expect.objectContaining({ pageSession: page }),
      expect.objectContaining({ joinId: 'older-join-id' }),
    ]);
    for (const keys of fields(message)) {
      expect(keys).not.toContain('playerId');
      expect(keys).not.toContain('id');
    }
  }
  expect(debug).toHaveBeenCalledWith('📤 Sent joined confirmation', {
    playerId: current.joined.id,
  });
});

test('a cached older client’s malformed stored token is expired, as its own server did, so its keyless rejoin flies', () => {
  const world = server();
  for (const [index, resumeToken] of ['A'.repeat(64), 'a'.repeat(63), ''].entries()) {
    const stale = world.join({ resumeToken }, `old-tab-${index}`);
    expect(stale.socket.lastReceived('sessionExpired')).toBeDefined();
    expect(stale.error).toBeUndefined();
    expect(stale.joined).toBeUndefined();
  }
  expect(world.engine.getPlayerCount()).toBe(0);
  expect(world.savedRows()).toEqual([]);
  // That client clears its token, makes a new id and joins without a key.
  const rejoined = world.join({}, 'old-tab-fresh');
  assert(rejoined.joined);
  expect(rejoined.joined.id).toBe('old-tab-fresh');
  expect(rejoined.joined.resumeToken).toMatch(GUEST_KEY_PATTERN);
});

test('saved rows that share a key digest still load, are logged, and the key resumes or makes no pilot', () => {
  const first = server();
  const key = createGuestKey();
  const original = first.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  assert(original.joined);
  first.progress(original.joined.id);
  const [row] = first.savedRows();
  assert(row);
  // Copied data: a second row under the same digest.
  first.store.checkpoint(undefined, new Map(), [{ ...row, id: 'copied-pilot' }]);
  first.engine.stopGameLoop();
  const errors = vi.spyOn(logger, 'error');

  // The world loads, and the log names both pilots but never the digest.
  const restarted = server(first.store);
  const shared = errors.mock.calls.find((call) => call[1] === 'saved_pilots_share_guest_key');
  assert(shared);
  const failure = shared[2];
  assert(failure instanceof Error);
  const logged = failure.message;
  expect(logged).toContain(original.joined.id);
  expect(logged).toContain('copied-pilot');
  expect(logged).not.toContain(digest(key));

  // A current client's join and a cached older client's are both refused loudly.
  for (const data of [
    { resumeToken: key, pageSession: createPageSessionId(), takeover: true as const },
    { resumeToken: key },
  ]) {
    const refused = restarted.join(data);
    expect(refused.joined).toBeUndefined();
    expect(refused.refusal).toBeUndefined();
    expect(refused.error).toBe(SHARED_GUEST_KEY_ERROR);
    expect(refused.socket.received('sessionExpired')).toEqual([]);
  }
  expect(errors).toHaveBeenCalledWith('STATE', 'join_guest_key_shared', expect.any(Error));
  expect(restarted.engine.getPlayerCount()).toBe(0);
  const rows = restarted.savedRows();
  expect(rows.map((saved) => saved.id).sort()).toEqual([original.joined.id, 'copied-pilot'].sort());
  expect(rows.filter((saved) => saved.tokenHash === digest(key))).toHaveLength(2);
});

test('a shared digest forgets each dropped sharer, and names the pilot left once only one remains', () => {
  const first = server();
  const key = createGuestKey();
  const original = first.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  assert(original.joined);
  first.progress(original.joined.id);
  const [row] = first.savedRows();
  assert(row);
  first.store.checkpoint(undefined, new Map(), [
    { ...row, id: 'copied-pilot' },
    { ...row, id: 'second-copy' },
  ]);
  first.engine.stopGameLoop();
  vi.spyOn(logger, 'error');
  const info = vi.spyOn(logger, 'info');
  const sharers = (saved: typeof first.engine.pilotLedger) =>
    [...(saved.pilotsSharing(digest(key)) ?? [])].sort();

  // A sharer's own rewrite under the same digest keeps the key shared.
  const rewritten = server(first.store).engine.pilotLedger;
  expect(rewritten.withhold('second-copy', { ...row, id: 'second-copy', score: 1 })).toBe(true);
  expect(sharers(rewritten)).toEqual([original.joined.id, 'copied-pilot', 'second-copy'].sort());
  expect(rewritten.findByTokenHash(digest(key))).toBeUndefined();

  // Dropping sharers: two left still name none; one left is named again.
  const ledger = server(first.store).engine.pilotLedger;
  expect(ledger.withhold('copied-pilot', undefined)).toBe(true);
  expect(sharers(ledger)).toEqual([original.joined.id, 'second-copy'].sort());
  expect(ledger.findByTokenHash(digest(key))).toBeUndefined();
  expect(ledger.withhold('second-copy', undefined)).toBe(true);
  expect(ledger.pilotsSharing(digest(key))).toBeUndefined();
  expect(ledger.findByTokenHash(digest(key))?.id).toBe(original.joined.id);
  expect(info).toHaveBeenCalledWith('STATE', 'saved_pilot_guest_key_unshared', {
    playerId: original.joined.id,
  });
  expect(JSON.stringify(info.mock.calls)).not.toContain(digest(key));
});

test('a returning pilot whose key a prior release saved joins without a prior-release credential log', () => {
  const first = server();
  const key = createGuestKey();
  const original = first.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  assert(original.joined);
  first.progress(original.joined.id);
  const [row] = first.savedRows();
  assert(row);
  // The key never rotates, so a returning pilot's credential is always older
  // than the running release.
  first.store.checkpoint(undefined, new Map(), [{ ...row, credentialReleaseId: '1'.repeat(40) }]);
  first.engine.stopGameLoop();
  const info = vi.spyOn(logger, 'info');
  const restarted = server(first.store);
  const back = restarted.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  assert(back.joined);
  expect(back.joined.id).toBe(original.joined.id);
  expect(info.mock.calls.map((call) => call[1])).toContain('player_joined');
  expect(info.mock.calls.map((call) => call[1])).not.toContain(
    'pilot_credential_from_prior_release'
  );
});

test('a join does constant holder work however many pilots were held before', () => {
  const world = server();
  const lifecycle = world.engine.pilotSessions as unknown as { holders: Map<string, unknown> };
  // Count every entry a join reads or walks in the holder map.
  let touched = 0;
  class CountingHolders<K, V> extends Map<K, V> {
    override get(key: K): V | undefined {
      touched++;
      return super.get(key);
    }
    override entries(): MapIterator<[K, V]> {
      const inner = super.entries();
      return Object.assign(Object.create(inner) as MapIterator<[K, V]>, {
        next: () => {
          touched++;
          return inner.next();
        },
      });
    }
    override [Symbol.iterator](): MapIterator<[K, V]> {
      return this.entries();
    }
  }
  const holders = new CountingHolders<string, unknown>();
  // A thousand pilots whose pages left long ago.
  for (let index = 0; index < 1000; index++) {
    holders.set(`pilot-gone-${index}`, { holder: `page-${index}`, legacy: false, departedAt: 0 });
  }
  Object.assign(lifecycle, { holders });
  world.advance(PILOT_HOLDER_MEMORY_MS + 1);
  touched = 0;
  const joined = world.join({
    resumeToken: createGuestKey(),
    pageSession: createPageSessionId(),
    takeover: true,
  });
  assert(joined.joined);
  expect(touched).toBeLessThanOrEqual(8);
  // Gone holders are still forgotten, a few per join, and on being read.
  expect(holders.size).toBeLessThan(1001);
  expect(holders.has(joined.joined.id)).toBe(true);
});

test('a cached older client’s key that names nothing is expired, as its own server did, and makes no pilot', () => {
  const world = server();
  const taken = world.join({}, 'old-client-id');
  assert(taken.joined);
  const before = world.savedRows();
  // A stale key from that older client, whose id another pilot now flies
  // under, and one whose id is free: neither makes a pilot.
  for (const id of ['old-client-id', 'free-client-id']) {
    const stale = world.join({ resumeToken: createGuestKey(), name: `Stale ${id}` }, id);
    expect(stale.joined).toBeUndefined();
    expect(stale.socket.received('sessionExpired')).toHaveLength(1);
    expect(stale.error).toBeUndefined();
  }
  expect(world.engine.getPlayerCount()).toBe(1);
  expect(world.savedRows()).toEqual(before);
  // That client then drops its key, makes a new id and joins without a key.
  const fresh = world.join({ name: 'Stale old-client-id' }, 'replacement-client-id');
  assert(fresh.joined);
  expect(fresh.joined.id).toBe('replacement-client-id');
  expect(fresh.joined.resumeToken).toMatch(GUEST_KEY_PATTERN);
});

test('a key whose expired session the frame has not swept yet still makes its pilot', () => {
  const world = server();
  const key = createGuestKey();
  // A hull holding a session under the key with no saved row, as a tool or
  // test hull does; its socket drops and its grace runs out before a frame.
  const strayed = new RecordingSocket();
  const stray = world.engine.addPlayer('stray-hull', 'Stray', strayed, { x: 0, y: 0 }, 'scout');
  expect(
    world.engine.playerMotion.register(stray, strayed, world.engine.getServerTime(), key).ok
  ).toBe(true);
  world.drop(strayed);
  world.advance(PLAYER_MOTION.reconnectGraceMs + 1);
  const joined = world.join({
    resumeToken: key,
    pageSession: createPageSessionId(),
    takeover: true,
  });
  assert(joined.joined);
  expect(joined.joined.resumeToken).toBe(key);
  // The next frame departs the stray hull as its own sweep would have.
  world.engine.advanceOneFrame();
  expect(world.engine.getPlayer('stray-hull')).toBeUndefined();
  expect(world.engine.getPlayer(joined.joined.id)?.ws).toBe(joined.socket);
  expect(world.engine.pilotSessions.pilotNamedBy(key)).toBe(joined.joined.id);
});

test('a hull swept early by a join that reused its key, then departed another way, leaves once', () => {
  const world = server();
  const key = createGuestKey();
  const strayed = new RecordingSocket();
  const stray = world.engine.addPlayer('stray-hull', 'Stray', strayed, { x: 0, y: 0 }, 'scout');
  expect(
    world.engine.playerMotion.register(stray, strayed, world.engine.getServerTime(), key).ok
  ).toBe(true);
  world.drop(strayed);
  // Its grace has run out, and it has sent nothing for long enough to be stale.
  world.advance(PLAYER_MOTION.reconnectGraceMs + 30_001);
  // The join's own registration sweeps it. (The message handler retires such
  // a hull before it makes a pilot; this is the sweep that stays behind it.)
  const joined = world.engine.pilotSessions.join({
    id: 'pilot-under-reused-key',
    name: 'Runtime pilot',
    socket: new RecordingSocket(),
    position: undefined,
    kitId: undefined,
    clientReleaseId: undefined,
    key,
  });
  expect(joined.ok).toBe(true);
  world.engine.drainDepartedPlayers();
  // The frame's stale sweep departs the hull before the motion step would.
  world.engine.advanceOneFrame();
  expect(world.engine.getPlayer('stray-hull')).toBeUndefined();
  expect(world.engine.drainDepartedPlayers()).toEqual(['stray-hull']);
  world.engine.advanceOneFrame();
  expect(world.engine.drainDepartedPlayers()).toEqual([]);
});

test('a held pilot’s reconnect from the tab it left hears restarting, which it retries, not elsewhere', () => {
  const world = server();
  const key = createGuestKey();
  const tabA = createPageSessionId();
  const a = world.join({ resumeToken: key, pageSession: tabA, takeover: true });
  assert(a.joined);
  const b = world.join({ resumeToken: key, pageSession: createPageSessionId(), takeover: true });
  assert(b.joined);
  // A failure past undoing holds the pilot's row until the restart.
  vi.spyOn(logger, 'error').mockImplementation(() => {});
  world.engine.pilotLedger.withhold(a.joined.id, world.engine.pilotLedger.saved(a.joined.id));
  expect(world.join({ resumeToken: key, pageSession: tabA }).refusal).toBe('restarting');
});
