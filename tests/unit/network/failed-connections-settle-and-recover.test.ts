import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { PILOT_MOVED_CLOSE_CODE, SHARED_GUEST_KEY_ERROR } from '../../../shared/pilotResume';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import * as feedback from '../../../src/audio/feedbackSounds';
import { readDebugHudMetrics } from '../../../src/diagnostics/debugHudMetrics';
import { clientPerformance } from '../../../src/diagnostics/performanceMetrics';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import {
  ConnectionManager,
  type PlayerJoinOutcome,
} from '../../../src/network/services/ConnectionManager';
import {
  CONNECTION_HANDSHAKE_TIMEOUT_MS,
  HEARTBEAT_INTERVAL_MS,
  JOIN_COMPLETION_TIMEOUT_MS,
} from '../../../src/network/services/connectionHealth';
import { RECONNECT_DELAYS_MS } from '../../../src/network/services/connectionReconnect';
import {
  DISCONNECT_BANNER_TEXT,
  mountNetworkStatus,
  PILOT_REPLACED_BANNER_TEXT,
  PLAYING_ELSEWHERE_BANNER_TEXT,
  RECONNECTING_BANNER_TEXT,
  RESUME_REFUSED_BANNER_TEXT,
  RESUME_RETRYING_BANNER_TEXT,
  readNetworkStatus,
  SAVED_PILOT_UNLOADABLE_BANNER_TEXT,
} from '../../../src/ui/networkStatus';
import { logger } from '../../../src/utils/Logger';
import { LiveSnapshotFixture as SnapshotEncoder } from '../../support/liveSnapshotFixture';
import { snapshotFixture } from './snapshotFixture';

/** The public id the server assigns the pilot in these exchanges. */
const ACCEPTED_PILOT_ID = 'pilot-accepted';

class Transport {
  static OPEN = 1;
  static CONNECTING = 0;
  static created: Transport[] = [];
  readyState = Transport.CONNECTING;
  onopen: (() => void) | null = null;
  onclose: ((event?: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  send = vi.fn<(text: string) => void>();
  close = vi.fn(() => {
    this.readyState = 3;
    this.onclose?.();
  });
  constructor() {
    Transport.created.push(this);
  }
  open(): void {
    this.readyState = Transport.OPEN;
    this.onopen?.();
  }
  receive(type: string, data: unknown): void {
    this.onmessage?.({ data: JSON.stringify({ type, data, timestamp: 1 }) });
  }
}

let manager: ConnectionManager;

beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
  vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('WebSocket', Transport);
  manager = ConnectionManager.getInstance();
  manager.disconnect();
  Transport.created = [];
});
afterEach(() => {
  manager.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function latest(): Transport {
  const socket = Transport.created.at(-1);
  if (!socket) {
    throw new Error('Expected a connection attempt');
  }
  return socket;
}
async function open(): Promise<Transport> {
  const connected = manager.connect();
  const socket = latest();
  socket.open();
  await connected;
  return socket;
}

test('heartbeat identities keep HUD latency correct without optional performance collection', async () => {
  expect(clientPerformance.enabled).toBe(false);
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const socket = await open();
  const latestProbe = (transport: Transport): number => {
    for (const [text] of transport.send.mock.calls.toReversed()) {
      const message: unknown = JSON.parse(text);
      if (
        message !== null &&
        typeof message === 'object' &&
        'type' in message &&
        message.type === 'ping' &&
        'probeId' in message &&
        typeof message.probeId === 'number'
      ) {
        return message.probeId;
      }
    }
    throw new Error('Expected a sent heartbeat with its probe identity');
  };
  const pong = (transport: Transport, probeId: number) => {
    transport.onmessage?.({ data: JSON.stringify({ type: 'pong', probeId }) });
  };

  await vi.advanceTimersByTimeAsync(HEARTBEAT_INTERVAL_MS);
  const first = latestProbe(socket);
  now.mockReturnValue(3000);
  await vi.advanceTimersByTimeAsync(HEARTBEAT_INTERVAL_MS);
  const second = latestProbe(socket);
  expect(second).toBeGreaterThan(first);
  now.mockReturnValue(3100);
  pong(socket, first);
  expect(readDebugHudMetrics(3100).rttMs).toBeUndefined();
  now.mockReturnValue(3120);
  pong(socket, second);
  expect(readDebugHudMetrics(3120).rttMs).toBe(120);

  manager.disconnect();
  expect(readDebugHudMetrics(3120).rttMs).toBeUndefined();
  const nextSession = await open();
  now.mockReturnValue(5000);
  await vi.advanceTimersByTimeAsync(HEARTBEAT_INTERVAL_MS);
  const current = latestProbe(nextSession);
  expect(current).toBeGreaterThan(second);
  now.mockReturnValue(5010);
  pong(nextSession, second);
  expect(readDebugHudMetrics(5010).rttMs).toBeUndefined();
  now.mockReturnValue(5020);
  pong(nextSession, current);
  expect(readDebugHudMetrics(5020).rttMs).toBe(20);
});

test('an unanswered initial handshake times out and permits an explicit retry', async () => {
  const failure = expect(manager.connect()).rejects.toThrow('timed out');
  const abandoned = latest();
  await vi.advanceTimersByTimeAsync(CONNECTION_HANDSHAKE_TIMEOUT_MS);
  await failure;
  expect(manager.isConnected).toBe(false);
  expect(manager.getSocket()).toBeNull();
  expect(abandoned.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  await open();
  expect(manager.isConnected).toBe(true);
});

test('closing before open rejects the handshake without waiting for its deadline', async () => {
  const failure = expect(manager.connect()).rejects.toThrow('closed before connecting');
  latest().close();
  await failure;
  expect(manager.getSocket()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  await open();
  expect(manager.isConnected).toBe(true);
});

test('leaving while connecting settles the promise and ignores a late open callback', async () => {
  const failure = expect(manager.connect()).rejects.toThrow('cancelled');
  const abandoned = latest();
  const lateOpen = abandoned.onopen;
  manager.disconnect();
  await failure;
  await open();
  const current = manager.getSocket();
  lateOpen?.();
  expect(manager.getSocket()).toBe(current);
  expect(Transport.created).toHaveLength(2);
});

test('a thrown gameplay send reports failure and reconnects without replaying the command', async () => {
  const socket = await open();
  manager.setLocalPlayerName('Runtime pilot');
  manager.initializeAsteroidSync(true);
  socket.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: 'a'.repeat(64),
  });
  const cause = new Error('transport write failed');
  socket.send.mockImplementation(() => {
    throw cause;
  });
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  expect(
    manager.sendMessage({ type: 'useAbility', id: manager.getLocalPlayerId(), data: {} })
  ).toBe(false);
  expect(error).toHaveBeenCalledWith(
    'NETWORK',
    'Failed to send gameplay message',
    expect.objectContaining({ name: 'Error', message: 'transport write failed' })
  );
  expect(manager.getSocket()).toBeNull();
  expect(manager.isConnected).toBe(false);
  await vi.advanceTimersByTimeAsync(500);
  const replacement = latest();
  expect(replacement).not.toBe(socket);
  replacement.open();
  await Promise.resolve();
  expect(manager.isConnected).toBe(true);
  // The reopened socket re-joins; the failed command is never replayed.
  expect(
    replacement.send.mock.calls.map(([text]) => (JSON.parse(text) as { type: string }).type)
  ).toEqual(['join']);
});

test('a socket close failure still clears local state and never retries an intentional leave', async () => {
  const socket = await open();
  const cause = new Error('close failed');
  socket.close.mockImplementation(() => {
    throw cause;
  });
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  manager.disconnect();
  expect(manager.getSocket()).toBeNull();
  expect(manager.isConnected).toBe(false);
  expect(socket.onopen).toBeNull();
  expect(socket.onclose).toBeNull();
  expect(error).toHaveBeenCalledWith(
    'NETWORK',
    'Failed to close retired WebSocket',
    expect.objectContaining({ message: 'close failed' })
  );
  expect(logger.warn).not.toHaveBeenCalledWith('NETWORK', 'WebSocket connection closed');
  expect(logger.info).toHaveBeenCalledWith(
    'STATE',
    'transport_closed',
    expect.objectContaining({ userRequested: true, reason: 'requested' })
  );
  await vi.advanceTimersByTimeAsync(30_000);
  expect(Transport.created).toHaveLength(1);
});

test('five failed reconnect handshakes end in one permanent disconnect with no remaining retry', async () => {
  const socket = await open();
  const permanentlyDisconnected = vi.fn();
  window.addEventListener('networkPermanentlyDisconnected', permanentlyDisconnected);
  try {
    socket.close();
    expect(logger.warn).toHaveBeenCalledWith('NETWORK', 'WebSocket connection closed');
    expect(logger.info).toHaveBeenCalledWith(
      'STATE',
      'transport_closed',
      expect.objectContaining({ userRequested: false, reason: 'unexpected' })
    );
    const delays = [500, 1000, 2000, 4000, 8000];
    for (const [index, delay] of delays.entries()) {
      await vi.advanceTimersByTimeAsync(delay);
      expect(Transport.created).toHaveLength(index + 2);
      await vi.advanceTimersByTimeAsync(CONNECTION_HANDSHAKE_TIMEOUT_MS);
    }
    expect(permanentlyDisconnected).toHaveBeenCalledOnce();
    expect(manager.isConnected).toBe(false);
    expect(manager.getSocket()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(Transport.created).toHaveLength(6);
  } finally {
    window.removeEventListener('networkPermanentlyDisconnected', permanentlyDisconnected);
  }
});

function joinMessages(socket: Transport): { type: string; data?: { resumeToken?: string } }[] {
  return socket.send.mock.calls
    .map(([text]) => JSON.parse(text) as { type: string; data?: { resumeToken?: string } })
    .filter((message) => message.type === 'join');
}
/** A pilot that joined once, then left: its saved credential resumes the next join. */
async function savedPilot(token: string): Promise<void> {
  const socket = await open();
  manager.setLocalPlayerName('Runtime pilot');
  manager.initializeAsteroidSync(true);
  socket.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: token,
  });
  manager.disconnect();
}
function recordLifecycle() {
  const lost: unknown[] = [];
  const reconnecting: unknown[] = [];
  const onLost = (event: Event) => lost.push((event as CustomEvent).detail);
  const onReconnecting = (event: Event) => reconnecting.push((event as CustomEvent).detail);
  window.addEventListener('networkPermanentlyDisconnected', onLost);
  window.addEventListener('networkReconnecting', onReconnecting);
  return {
    lost,
    reconnecting,
    stop: () => {
      window.removeEventListener('networkPermanentlyDisconnected', onLost);
      window.removeEventListener('networkReconnecting', onReconnecting);
    },
  };
}

test('a menu join whose socket drops before joined returns to the title screen once every reconnect fails', async () => {
  const socket = await open();
  const lifecycle = recordLifecycle();
  try {
    let joined: PlayerJoinOutcome | undefined;
    void manager.joinAndWaitForWorld().then((ok) => {
      joined = ok;
    });
    socket.close();
    for (const delay of RECONNECT_DELAYS_MS) {
      await vi.advanceTimersByTimeAsync(delay);
      await vi.advanceTimersByTimeAsync(CONNECTION_HANDSHAKE_TIMEOUT_MS);
    }
    expect(lifecycle.lost).toEqual([{ reason: 'Reconnect exhausted' }]);
    // startGame awaits this: it must end, or Enter Universe never returns.
    expect(joined).toBe(false);
  } finally {
    lifecycle.stop();
  }
});

test('a menu join whose reconnects are all refused ends at the title screen with its pilot saved', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const unmountStatus = mountNetworkStatus();
  const token = 'b'.repeat(64);
  await savedPilot(token);
  const socket = await open();
  const lifecycle = recordLifecycle();
  try {
    let joined: PlayerJoinOutcome | undefined;
    void manager.joinAndWaitForWorld().then((ok) => {
      joined = ok;
    });
    expect(joinMessages(socket).at(-1)?.data?.resumeToken).toBe(token);
    // The socket drops before the server answers, and every retry is refused.
    socket.close();
    for (const delay of RECONNECT_DELAYS_MS) {
      await vi.advanceTimersByTimeAsync(delay);
      const attempt = latest();
      attempt.open();
      expect(joinMessages(attempt).map((message) => message.data?.resumeToken)).toEqual([token]);
      attempt.receive('resumeRefused', { reason: 'capacity' });
      expect(attempt.close).toHaveBeenCalled();
    }
    expect(lifecycle.lost).toEqual([{ reason: 'Reconnect exhausted', refusal: 'capacity' }]);
    expect(readNetworkStatus()?.message).toBe(RESUME_REFUSED_BANNER_TEXT.capacity);
    await Promise.resolve();
    expect(joined).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    // The run is over: the next Enter Universe opens a first connection, not
    // attempt six of a dead run, and its join presents the same key.
    const connected = vi.fn();
    window.addEventListener('networkConnected', connected);
    try {
      const fresh = await open();
      expect(connected).toHaveBeenCalledOnce();
      expect(joinMessages(fresh)).toEqual([]);
      void manager.joinAndWaitForWorld();
      expect(joinMessages(fresh).map((message) => message.data?.resumeToken)).toEqual([token]);
      // A drop now starts a new run at its first backoff step.
      fresh.close();
      expect(lifecycle.reconnecting.at(-1)).toMatchObject({ delayMs: RECONNECT_DELAYS_MS[0] });
    } finally {
      window.removeEventListener('networkConnected', connected);
    }
  } finally {
    lifecycle.stop();
    unmountStatus();
  }
});

test('a menu join whose every reconnect opens and then drops before joined still runs out and returns to the title screen', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const unmountStatus = mountNetworkStatus();
  const socket = await open();
  const lifecycle = recordLifecycle();
  try {
    let joined: PlayerJoinOutcome | undefined;
    void manager.joinAndWaitForWorld().then((ok) => {
      joined = ok;
    });
    socket.close();
    // As during a deploy: every upgrade succeeds, then the server closes the
    // socket before it answers the join.
    for (const delay of RECONNECT_DELAYS_MS) {
      await vi.advanceTimersByTimeAsync(delay);
      const attempt = latest();
      attempt.open();
      expect(joinMessages(attempt)).toHaveLength(1);
      attempt.close();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(lifecycle.reconnecting).toHaveLength(RECONNECT_DELAYS_MS.length);
    expect(lifecycle.lost).toEqual([{ reason: 'Reconnect exhausted' }]);
    expect(readNetworkStatus()?.message).toBe(DISCONNECT_BANNER_TEXT);
    expect(joined).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    lifecycle.stop();
    unmountStatus();
  }
});

test('a reconnect is announced only once its resumed join completes, and a stalled attempt retires its socket while the run tries again', async () => {
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  manager.setLocalPlayerName('Runtime pilot');
  const joinedAs = (socket: Transport) =>
    socket.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'e'.repeat(64),
    });
  const firstWorld = (socket: Transport) => {
    const state = snapshotFixture();
    const local = state.entities[0];
    if (!local) {
      throw new Error('Expected a local snapshot fixture entity');
    }
    local.id = ACCEPTED_PILOT_ID;
    local.name = 'Runtime pilot';
    socket.receive('snapshot', new SnapshotEncoder(state).encode(1));
  };
  const reconnected = vi.fn();
  window.addEventListener('networkReconnected', reconnected);
  const lifecycle = recordLifecycle();
  try {
    const playing = await open();
    manager.initializeAsteroidSync(true);
    joinedAs(playing);
    firstWorld(playing);

    // The socket drops; the reconnect's resume is joined, then its world arrives.
    playing.close();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
    const resumed = latest();
    resumed.open();
    joinedAs(resumed);
    expect(reconnected).not.toHaveBeenCalled();
    firstWorld(resumed);
    expect(reconnected).toHaveBeenCalledOnce();

    // It drops again; this resume is joined but its world never arrives, as
    // from a server still loading the world during a deploy.
    resumed.close();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
    const stalled = latest();
    stalled.open();
    joinedAs(stalled);
    await vi.advanceTimersByTimeAsync(JOIN_COMPLETION_TIMEOUT_MS);
    // The stalled attempt's socket retires and the run's backoff continues.
    expect(stalled.close).toHaveBeenCalledOnce();
    expect(lifecycle.lost).toEqual([]);
    expect(reconnected).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[1]);
    const retry = latest();
    expect(retry).not.toBe(stalled);
    retry.open();
    const retryJoin = retry.send.mock.calls
      .map(([text]) => JSON.parse(text))
      .find((message) => message.type === 'join');
    expect(retryJoin?.data?.resumeToken).toBe('e'.repeat(64));
    expect(retryJoin?.data).not.toHaveProperty('takeover');
    joinedAs(retry);
    firstWorld(retry);
    expect(reconnected).toHaveBeenCalledTimes(2);
    expect(lifecycle.lost).toEqual([]);
  } finally {
    window.removeEventListener('networkReconnected', reconnected);
    lifecycle.stop();
  }
});

test('a pilot another tab takes over stays off: no reconnect, no loss cue, and the banner offers Play here', async () => {
  const sound = vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const unmountStatus = mountNetworkStatus();
  const lifecycle = recordLifecycle();
  try {
    const playing = await open();
    manager.initializeAsteroidSync(true);
    playing.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'a'.repeat(64),
    });
    const created = Transport.created.length;
    // The server moved the pilot to the tab where Play was pressed.
    playing.readyState = 3;
    playing.onclose?.({ code: PILOT_MOVED_CLOSE_CODE });
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS.reduce((sum, delay) => sum + delay, 0));
    expect(Transport.created).toHaveLength(created);
    expect(lifecycle.reconnecting).toEqual([]);
    expect(lifecycle.lost).toEqual([
      { reason: 'Pilot playing in another tab', refusal: 'elsewhere' },
    ]);
    expect(readNetworkStatus()).toEqual({
      message: PLAYING_ELSEWHERE_BANNER_TEXT,
      action: 'play-here',
    });
    expect(manager.isConnected).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // The pilot flies on in the other tab: nothing was lost.
    expect(sound).not.toHaveBeenCalledWith('connectionLost');
  } finally {
    lifecycle.stop();
    unmountStatus();
  }
});

test('a pilot moved to another tab mid-play ends no join as refused; one moved while its join waits does', async ({
  onTestFinished,
}) => {
  // Collect performance as `/?performance=1` does, on a fresh client.
  const page = window.location.href;
  window.history.replaceState(null, '', '/?performance=1');
  onTestFinished(() => window.history.replaceState(null, '', page));
  vi.resetModules();
  const { clientPerformance: recorder, mountPerformanceMetrics } = await import(
    '../../../src/diagnostics/performanceMetrics'
  );
  const { ConnectionManager: Client } = await import(
    '../../../src/network/services/ConnectionManager'
  );
  const { PlayerManager: Players } = await import('../../../src/entities/player/PlayerManager');
  const client = Client.getInstance();
  Players.getInstance({ networkPort: client, combatNetwork: client.combatNetwork });
  onTestFinished(mountPerformanceMetrics());
  onTestFinished(() => client.disconnect());
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(Players.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  client.setLocalPlayerName('Runtime pilot');
  const enter = async () => {
    client.disconnect();
    recorder.join(performance.now());
    const connecting = client.connect();
    latest().open();
    await connecting;
    return { socket: latest(), joined: client.joinAndWaitForWorld() };
  };
  const moved = (socket: Transport) => {
    socket.readyState = 3;
    socket.onclose?.({ code: PILOT_MOVED_CLOSE_CODE });
  };

  // Mid-play: the join completed (joined and its world), and the first frame
  // has not drawn yet when another tab takes the pilot.
  const playing = await enter();
  playing.socket.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: 'b'.repeat(64),
  });
  const state = snapshotFixture();
  const local = state.entities[0];
  if (!local) {
    throw new Error('Expected a local snapshot fixture entity');
  }
  local.id = ACCEPTED_PILOT_ID;
  local.name = 'Runtime pilot';
  playing.socket.receive('snapshot', new SnapshotEncoder(state).encode(1));
  await expect(playing.joined).resolves.toBe(true);
  moved(playing.socket);
  expect(recorder.read().counters['joinRefusals']).toBeUndefined();

  // A join still waiting for joined when another tab takes the pilot is refused.
  const waiting = await enter();
  moved(waiting.socket);
  await expect(waiting.joined).resolves.toBe('elsewhere');
  expect(recorder.read().counters['joinRefusals']).toBe(1);
});

test('another tab ending a reconnect run records a refused recovery, and a refused join only for a join the player started', async ({
  onTestFinished,
}) => {
  // Collect performance as `/?performance=1` does, on a fresh client.
  const page = window.location.href;
  window.history.replaceState(null, '', '/?performance=1');
  onTestFinished(() => window.history.replaceState(null, '', page));
  vi.resetModules();
  const { clientPerformance: recorder, mountPerformanceMetrics } = await import(
    '../../../src/diagnostics/performanceMetrics'
  );
  const { ConnectionManager: Client } = await import(
    '../../../src/network/services/ConnectionManager'
  );
  const { PlayerManager: Players } = await import('../../../src/entities/player/PlayerManager');
  const client = Client.getInstance();
  Players.getInstance({ networkPort: client, combatNetwork: client.combatNetwork });
  onTestFinished(mountPerformanceMetrics());
  onTestFinished(() => client.disconnect());
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(Players.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  client.setLocalPlayerName('Runtime pilot');
  const enter = async () => {
    client.disconnect();
    recorder.join(performance.now());
    const connecting = client.connect();
    latest().open();
    await connecting;
    return { socket: latest(), joined: client.joinAndWaitForWorld() };
  };
  const refuseTheReconnect = async () => {
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
    const attempt = latest();
    attempt.open();
    attempt.receive('resumeRefused', { reason: 'elsewhere' });
  };

  // In play, before the first frame drew: the socket drops, and the server
  // refuses the automatic reconnect's own join because another tab holds the pilot.
  const playing = await enter();
  playing.socket.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: 'b'.repeat(64),
  });
  const state = snapshotFixture();
  const local = state.entities[0];
  if (!local) {
    throw new Error('Expected a local snapshot fixture entity');
  }
  local.id = ACCEPTED_PILOT_ID;
  local.name = 'Runtime pilot';
  playing.socket.receive('snapshot', new SnapshotEncoder(state).encode(1));
  await expect(playing.joined).resolves.toBe(true);
  playing.socket.close();
  await refuseTheReconnect();
  expect(recorder.read()).toMatchObject({
    pendingRecovery: false,
    counters: { recoveryAttempts: 1, recoveryRefusals: 1 },
  });
  expect(recorder.read().counters['joinRefusals']).toBeUndefined();

  // From the menu: Enter Universe's socket drops before joined, and the
  // reconnect carrying that join is refused the same way.
  const entering = await enter();
  entering.socket.close();
  await refuseTheReconnect();
  await expect(entering.joined).resolves.toBe('elsewhere');
  expect(recorder.read()).toMatchObject({
    pendingJoin: false,
    pendingRecovery: false,
    counters: { joinRefusals: 1, recoveryAttempts: 2, recoveryRefusals: 2 },
  });
});

test('an automatic reconnect refused because another tab holds the pilot stops at once and offers Play here', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const unmountStatus = mountNetworkStatus();
  const lifecycle = recordLifecycle();
  try {
    const playing = await open();
    manager.initializeAsteroidSync(true);
    playing.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'a'.repeat(64),
    });
    playing.close();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
    const attempt = latest();
    attempt.open();
    attempt.receive('resumeRefused', { reason: 'elsewhere' });
    const created = Transport.created.length;
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS.reduce((sum, delay) => sum + delay, 0));
    expect(Transport.created).toHaveLength(created);
    expect(lifecycle.lost).toEqual([
      { reason: 'Pilot playing in another tab', refusal: 'elsewhere' },
    ]);
    expect(readNetworkStatus()).toEqual({
      message: PLAYING_ELSEWHERE_BANNER_TEXT,
      action: 'play-here',
    });
    expect(vi.getTimerCount()).toBe(0);
    // Play here is a player join: it takes the pilot over with the same key.
    const playHere = await open();
    void manager.joinAndWaitForWorld();
    expect(joinMessages(playHere).at(-1)?.data).toMatchObject({
      resumeToken: 'a'.repeat(64),
      takeover: true,
    });
  } finally {
    lifecycle.stop();
    unmountStatus();
  }
});

test('a reconnect run whose last attempt is refused records a refused recovery, and a refused join only for a menu join riding it', async ({
  onTestFinished,
}) => {
  // Collect performance as `/?performance=1` does, on a fresh client.
  const page = window.location.href;
  window.history.replaceState(null, '', '/?performance=1');
  onTestFinished(() => window.history.replaceState(null, '', page));
  vi.resetModules();
  const { clientPerformance: recorder, mountPerformanceMetrics } = await import(
    '../../../src/diagnostics/performanceMetrics'
  );
  const { ConnectionManager: Client } = await import(
    '../../../src/network/services/ConnectionManager'
  );
  const { PlayerManager: Players } = await import('../../../src/entities/player/PlayerManager');
  const client = Client.getInstance();
  Players.getInstance({ networkPort: client, combatNetwork: client.combatNetwork });
  onTestFinished(mountPerformanceMetrics());
  onTestFinished(() => client.disconnect());
  expect(recorder.enabled).toBe(true);
  const token = 'd'.repeat(64);
  const connected = async () => {
    const connecting = client.connect();
    latest().open();
    await connecting;
    return latest();
  };
  const refuseEveryRetry = async () => {
    for (const delay of RECONNECT_DELAYS_MS) {
      await vi.advanceTimersByTimeAsync(delay);
      const attempt = latest();
      attempt.open();
      expect(joinMessages(attempt).map((message) => message.data?.resumeToken)).toEqual([token]);
      attempt.receive('resumeRefused', { reason: 'capacity' });
    }
  };

  // In play: the pilot's socket drops and the server refuses every retry.
  const playing = await connected();
  client.setLocalPlayerName('Runtime pilot');
  client.initializeAsteroidSync(true);
  playing.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: token,
  });
  playing.close();
  await refuseEveryRetry();
  expect(recorder.read()).toMatchObject({
    pendingRecovery: false,
    counters: { recoveryAttempts: 1, recoveryRefusals: 1 },
  });
  expect(recorder.read().counters['recoveryFailures']).toBeUndefined();
  // Play had started: no join was pending, so none is refused.
  expect(recorder.read().counters['joinRefusals']).toBeUndefined();

  // From the menu: Enter Universe starts a join whose socket drops before
  // joined, and every retry is refused.
  client.disconnect();
  recorder.join(performance.now());
  const entering = await connected();
  void client.joinAndWaitForWorld();
  entering.close();
  await refuseEveryRetry();
  expect(recorder.read()).toMatchObject({
    pendingJoin: false,
    pendingRecovery: false,
    counters: { joinAttempts: 1, joinRefusals: 1, recoveryAttempts: 2, recoveryRefusals: 2 },
  });
  expect(recorder.read().counters['joinFailures']).toBeUndefined();
  expect(recorder.read().counters['recoveryFailures']).toBeUndefined();
});

test('a handshake that fails mid-run ends no menu join: the join ends as the run does, refused or completed', async ({
  onTestFinished,
}) => {
  // Collect performance as `/?performance=1` does, on a fresh client.
  const page = window.location.href;
  window.history.replaceState(null, '', '/?performance=1');
  onTestFinished(() => window.history.replaceState(null, '', page));
  vi.resetModules();
  const { clientPerformance: recorder, mountPerformanceMetrics } = await import(
    '../../../src/diagnostics/performanceMetrics'
  );
  const { ConnectionManager: Client } = await import(
    '../../../src/network/services/ConnectionManager'
  );
  const { PlayerManager: Players } = await import('../../../src/entities/player/PlayerManager');
  const client = Client.getInstance();
  Players.getInstance({ networkPort: client, combatNetwork: client.combatNetwork });
  onTestFinished(mountPerformanceMetrics());
  onTestFinished(() => client.disconnect());
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(Players.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  client.setLocalPlayerName('Runtime pilot');
  // Enter Universe: a menu join whose first socket drops before joined, so the
  // join rides the reconnect run; the run's first attempt never completes its
  // handshake.
  const enterAndFailOneHandshake = async () => {
    client.disconnect();
    recorder.join(performance.now());
    const connecting = client.connect();
    latest().open();
    await connecting;
    const joined = client.joinAndWaitForWorld();
    latest().close();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
    latest().onerror?.();
    await vi.advanceTimersByTimeAsync(0);
    // The failed handshake ended nothing: the join is still pending.
    expect(recorder.read().pendingJoin).toBe(true);
    expect(recorder.read().counters['joinFailures']).toBeUndefined();
    return { joined };
  };

  // Ending one: every later attempt is refused, so the join ends refused.
  const { joined: refused } = await enterAndFailOneHandshake();
  for (const delay of RECONNECT_DELAYS_MS.slice(1)) {
    await vi.advanceTimersByTimeAsync(delay);
    const attempt = latest();
    attempt.open();
    attempt.receive('resumeRefused', { reason: 'capacity' });
  }
  await expect(refused).resolves.toBe(false);
  expect(recorder.read()).toMatchObject({
    pendingJoin: false,
    counters: { joinAttempts: 1, joinRefusals: 1 },
  });
  expect(recorder.read().counters['joinFailures']).toBeUndefined();

  // Ending two: the next attempt is joined and its world arrives.
  const { joined: completed } = await enterAndFailOneHandshake();
  await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[1]);
  const attempt = latest();
  attempt.open();
  attempt.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: 'f'.repeat(64),
  });
  const state = snapshotFixture();
  const local = state.entities[0];
  if (!local) {
    throw new Error('Expected a local snapshot fixture entity');
  }
  local.id = ACCEPTED_PILOT_ID;
  local.name = 'Runtime pilot';
  attempt.receive('snapshot', new SnapshotEncoder(state).encode(1));
  await expect(completed).resolves.toBe(true);
  recorder.rendered(performance.now());
  expect(recorder.read()).toMatchObject({
    pendingJoin: false,
    counters: { joinAttempts: 2, joinRefusals: 1 },
  });
  expect(recorder.read().counters['joinFailures']).toBeUndefined();
});

test('an attempt that fails for another reason drops the last refusal from the reconnect banner', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const unmountStatus = mountNetworkStatus();
  const token = 'c'.repeat(64);
  await savedPilot(token);
  const socket = await open();
  manager.initializeAsteroidSync(true);
  socket.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: token,
  });
  const lifecycle = recordLifecycle();
  const refusals = () =>
    lifecycle.reconnecting.map((detail) => (detail as { refusal?: string }).refusal);
  // Each backoff slot opens one attempt, and every attempt keeps its place
  // in the backoff until a resume completes, whether or not its socket opened.
  const next = async (slot: number) => {
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[slot] ?? Number.NaN);
    return latest();
  };
  const refuse = (attempt: Transport) => {
    attempt.open();
    attempt.receive('resumeRefused', { reason: 'capacity' });
  };
  try {
    socket.close();
    refuse(await next(0));
    expect(readNetworkStatus()?.message).toBe(RESUME_RETRYING_BANNER_TEXT.capacity);
    // The refusal retired the attempt's join deadline with its socket: only
    // the backoff remains.
    expect(vi.getTimerCount()).toBe(1);
    // A socket that opens and drops without an answer is no refusal.
    const dropped = await next(1);
    dropped.open();
    dropped.close();
    expect(refusals()).toEqual([undefined, 'capacity', undefined]);
    expect(readNetworkStatus()?.message).toBe(RECONNECTING_BANNER_TEXT);
    // Refused again, then the server goes down: a handshake that never opens.
    refuse(await next(2));
    (await next(3)).close();
    await vi.advanceTimersByTimeAsync(0);
    expect(refusals()).toEqual([undefined, 'capacity', undefined, 'capacity', undefined]);
    expect(readNetworkStatus()?.message).toBe(RECONNECTING_BANNER_TEXT);
    // The last attempt errors: the run ends on the generic loss, not "Server busy".
    (await next(4)).onerror?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(lifecycle.lost).toEqual([{ reason: 'Reconnect exhausted' }]);
    expect(readNetworkStatus()?.message).not.toBe(RESUME_REFUSED_BANNER_TEXT.capacity);
  } finally {
    lifecycle.stop();
    unmountStatus();
  }
});

test('join completion timeout restores the permanent-disconnect path and settles diagnostics', async () => {
  const wallClock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const socket = await open();
  const joinFailure = vi.spyOn(clientPerformance, 'joinFailed');
  const recoveryFailure = vi.spyOn(clientPerformance, 'recoveryFailed');
  const permanentDisconnect = vi.fn();
  window.addEventListener('networkPermanentlyDisconnected', permanentDisconnect);
  try {
    manager.initializeAsteroidSync(true);
    await vi.advanceTimersByTimeAsync(JOIN_COMPLETION_TIMEOUT_MS);

    expect(joinFailure).toHaveBeenCalledOnce();
    expect(recoveryFailure).toHaveBeenCalledOnce();
    expect(permanentDisconnect).toHaveBeenCalledOnce();
    expect(manager.isConnected).toBe(false);
    expect(manager.getSocket()).toBeNull();
    expect(socket.close).toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      'NETWORK',
      'Failed to complete server join',
      expect.any(Error)
    );
    expect(logger.info).toHaveBeenCalledWith(
      'STATE',
      'transport_closed',
      expect.objectContaining({ userRequested: false, reason: 'join-failed' })
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(Transport.created).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    wallClock.mockRestore();
    window.removeEventListener('networkPermanentlyDisconnected', permanentDisconnect);
  }
});

test('intentional disconnect settles an open pending join before teardown', async () => {
  const socket = await open();
  const joinFailure = vi.spyOn(clientPerformance, 'joinFailed');
  manager.initializeAsteroidSync(true);

  manager.disconnect();
  await vi.advanceTimersByTimeAsync(JOIN_COMPLETION_TIMEOUT_MS);

  expect(joinFailure).toHaveBeenCalledOnce();
  expect(manager.isConnected).toBe(false);
  expect(manager.getSocket()).toBeNull();
  expect(socket.close).toHaveBeenCalled();
});

test('a pre-join server error fails the attempt while a post-join error leaves the socket alive', async () => {
  const preJoin = await open();
  const permanentDisconnect = vi.fn();
  window.addEventListener('networkPermanentlyDisconnected', permanentDisconnect);
  try {
    manager.initializeAsteroidSync(true);
    preJoin.receive('error', 'The game server is full');
    expect(permanentDisconnect).toHaveBeenCalledOnce();
    expect(manager.isConnected).toBe(false);
    expect(logger.info).toHaveBeenCalledWith(
      'STATE',
      'transport_closed',
      expect.objectContaining({ userRequested: false, reason: 'join-failed' })
    );
  } finally {
    window.removeEventListener('networkPermanentlyDisconnected', permanentDisconnect);
  }

  const postJoin = await open();
  const postJoinPermanentDisconnect = vi.fn();
  window.addEventListener('networkPermanentlyDisconnected', postJoinPermanentDisconnect);
  try {
    manager.initializeAsteroidSync(true);
    postJoin.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'a'.repeat(64),
    });
    postJoin.receive('error', 'Ability unavailable');
    expect(postJoinPermanentDisconnect).not.toHaveBeenCalled();
    expect(manager.isConnected).toBe(true);
  } finally {
    window.removeEventListener('networkPermanentlyDisconnected', postJoinPermanentDisconnect);
  }
});

test('join waits for the joined pose and first snapshot before play can start', async () => {
  const player = createPlayer({ name: 'Bob', type: 'local', position: { x: 12, y: 34 } });
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  manager.setLocalPlayerName('Bob');
  const socket = await open();
  const waiting = manager.joinAndWaitForWorld();
  socket.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Bob',
    position: { x: 500, y: 600 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: 'a'.repeat(64),
  });
  expect(player.ship.position).toEqual({ x: 500, y: 600 });
  let settled: PlayerJoinOutcome | undefined;
  void waiting.then((ok) => {
    settled = ok;
  });
  await Promise.resolve();
  expect(settled).toBeUndefined();

  const state = snapshotFixture();
  const local = state.entities[0];
  if (!local) {
    throw new Error('Expected a local snapshot fixture entity');
  }
  local.id = ACCEPTED_PILOT_ID;
  local.name = 'Bob';
  local.position = { x: 500, y: 600 };
  socket.receive('snapshot', new SnapshotEncoder(state).encode(1));
  expect(await waiting).toBe(true);
  expect(settled).toBe(true);
});

test('the first local authoritative state clears the join completion deadline', async () => {
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  manager.setLocalPlayerName('Runtime pilot');
  const socket = await open();
  const permanentDisconnect = vi.fn();
  const wallClock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  window.addEventListener('networkPermanentlyDisconnected', permanentDisconnect);
  try {
    manager.initializeAsteroidSync(true);
    socket.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'a'.repeat(64),
    });
    const state = snapshotFixture();
    const local = state.entities[0];
    if (!local) {
      throw new Error('Expected a local snapshot fixture entity');
    }
    local.id = ACCEPTED_PILOT_ID;
    local.name = 'Runtime pilot';
    socket.receive('snapshot', new SnapshotEncoder(state).encode(1));

    await vi.advanceTimersByTimeAsync(JOIN_COMPLETION_TIMEOUT_MS);
    expect(permanentDisconnect).not.toHaveBeenCalled();
    expect(manager.isConnected).toBe(true);
  } finally {
    wallClock.mockRestore();
    window.removeEventListener('networkPermanentlyDisconnected', permanentDisconnect);
  }
});

test('resync diagnostics count successful sends only', async () => {
  const first = await open();
  const count = vi.spyOn(clientPerformance, 'count');
  const acknowledgeJoin = (socket: Transport) => {
    manager.initializeAsteroidSync(true);
    socket.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Resync pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'a'.repeat(64),
    });
  };

  acknowledgeJoin(first);
  count.mockClear();
  first.send.mockClear();
  first.receive('snapshot', { kind: 'delta', sequence: 2, baseline: 1 });
  expect(first.send).toHaveBeenCalledOnce();
  expect(JSON.parse(first.send.mock.calls[0]?.[0] ?? '{}')).toMatchObject({
    type: 'snapshotResync',
  });
  expect(count).toHaveBeenCalledWith('resyncs');

  manager.disconnect();
  const second = await open();
  acknowledgeJoin(second);
  count.mockClear();
  second.send.mockImplementation(() => {
    throw new Error('resync send failed');
  });
  second.receive('snapshot', { kind: 'delta', sequence: 2, baseline: 1 });
  expect(count).not.toHaveBeenCalledWith('resyncs');
  expect(manager.isConnected).toBe(false);
  expect(second.close).toHaveBeenCalled();
});

test('a keyless join an older server asked for lasts only its socket: the reconnect presents the browser key', async () => {
  const key = 'c'.repeat(64);
  await savedPilot(key);
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  const socket = await open();
  void manager.joinAndWaitForWorld();
  expect(joinMessages(socket).map((message) => message.data?.resumeToken)).toEqual([key]);
  // An older server does not know the key: the page joins again without it,
  // and that socket drops before joined.
  socket.receive('sessionExpired', {});
  expect(joinMessages(socket).map((message) => message.data?.resumeToken)).toEqual([
    key,
    undefined,
  ]);
  socket.close();
  await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
  const reconnect = latest();
  expect(reconnect).not.toBe(socket);
  reconnect.open();
  expect(joinMessages(reconnect).map((message) => message.data?.resumeToken)).toEqual([key]);
});

test('a page keeps flying its own pilot when an older release’s tab stores another key: Enter Universe and Play here both present it', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const own = 'e'.repeat(64);
  const olderTabKey = '9'.repeat(64);
  const storageName = 'georoids-resume-token';
  // This page flies pilot P under its key K.
  await savedPilot(own);
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  const enterUniverse = async () => {
    const socket = await open();
    void manager.joinAndWaitForWorld();
    return socket;
  };
  // An older release's tab made a keyless join and stored the key its server made.
  localStorage.setItem(storageName, olderTabKey);
  const entered = await enterUniverse();
  expect(joinMessages(entered).at(-1)?.data).toMatchObject({ resumeToken: own, takeover: true });
  expect(localStorage.getItem(storageName)).toBe(own);
  entered.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: own,
  });
  // The older tab stores its key again and takes the pilot's socket away (4001):
  // Play here still flies P under K.
  localStorage.setItem(storageName, olderTabKey);
  entered.readyState = 3;
  entered.onclose?.({ code: PILOT_MOVED_CLOSE_CODE });
  const playHere = await enterUniverse();
  expect(joinMessages(playHere).at(-1)?.data).toMatchObject({ resumeToken: own, takeover: true });
  expect(localStorage.getItem(storageName)).toBe(own);
  localStorage.removeItem(storageName);
});

/** A `joined` naming `id` under `token`, as a server with the shared atlas sends it. */
function joinedWith(socket: Transport, id: string, token: string): void {
  socket.receive('joined', {
    id,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    explorationVersion: 1,
    terrainSeed: 7,
    resumeToken: token,
  });
}
/** The first authoritative snapshot carrying pilot `id`, which completes its join. */
function worldWith(socket: Transport, id: string): void {
  const state = snapshotFixture();
  const local = state.entities[0];
  if (!local) {
    throw new Error('Expected a local snapshot fixture entity');
  }
  local.id = id;
  local.name = 'Runtime pilot';
  socket.receive('snapshot', new SnapshotEncoder(state).encode(1));
}
/** Another page load of the current release in this browser: its own client, the same storage. */
async function anotherTab(onTestFinished: (cleanup: () => void) => void) {
  vi.resetModules();
  const { ConnectionManager: Client } = await import(
    '../../../src/network/services/ConnectionManager'
  );
  const { PlayerManager: Players } = await import('../../../src/entities/player/PlayerManager');
  const { logger: tabLogger } = await import('../../../src/utils/Logger');
  vi.spyOn(tabLogger, 'info').mockImplementation(() => undefined);
  vi.spyOn(tabLogger, 'debug').mockImplementation(() => undefined);
  vi.spyOn(tabLogger, 'warn').mockImplementation(() => undefined);
  const errors = vi.spyOn(tabLogger, 'error').mockImplementation(() => undefined);
  const client = Client.getInstance();
  Players.getInstance({ networkPort: client, combatNetwork: client.combatNetwork });
  onTestFinished(() => client.disconnect());
  client.setLocalPlayerName('Runtime pilot');
  return {
    client,
    errors,
    async open(): Promise<Transport> {
      const connected = client.connect();
      const socket = latest();
      socket.open();
      await connected;
      return socket;
    },
  };
}

test('two current tabs follow the key an older server rotates for their pilot, so neither strands it', async ({
  onTestFinished,
}) => {
  const storageName = 'georoids-resume-token';
  const own = '3'.repeat(64);
  onTestFinished(() => localStorage.clear());
  // Tab A flies pilot P under key K.
  await savedPilot(own);
  // Tab B, another page of the current release, flies P under K too.
  const tabB = await anotherTab(onTestFinished);
  const firstB = await tabB.open();
  tabB.client.initializeAsteroidSync(false);
  expect(joinMessages(firstB).at(-1)?.data?.resumeToken).toBe(own);
  joinedWith(firstB, ACCEPTED_PILOT_ID, own);
  tabB.client.disconnect();

  // Deploy skew: an older server resumes the pilot its live key names and
  // rotates that key; it answers any other key `sessionExpired`, and makes a
  // new pilot for a keyless join.
  let liveKey = own;
  let rotations = 0;
  const olderServer = (socket: Transport) => {
    const presented = joinMessages(socket).at(-1)?.data?.resumeToken;
    if (presented === undefined) {
      joinedWith(socket, 'pilot-stranding', 'b'.repeat(64));
    } else if (presented === liveKey) {
      rotations += 1;
      liveKey = String(rotations).repeat(64);
      joinedWith(socket, ACCEPTED_PILOT_ID, liveKey);
    } else {
      socket.receive('sessionExpired', {});
    }
  };
  const tabA = await open();
  manager.initializeAsteroidSync(false);
  olderServer(tabA);
  expect(localStorage.getItem(storageName)).toBe('1'.repeat(64));
  manager.disconnect();

  // Tab B adopts the key issued for its pilot instead of writing K back.
  const nextB = await tabB.open();
  tabB.client.initializeAsteroidSync(false);
  olderServer(nextB);
  expect(joinMessages(nextB).map((message) => message.data?.resumeToken)).toEqual(['1'.repeat(64)]);
  expect(localStorage.getItem(storageName)).toBe('2'.repeat(64));
  tabB.client.disconnect();
  // And tab A follows tab B's rotation the same way.
  const nextA = await open();
  manager.initializeAsteroidSync(false);
  olderServer(nextA);
  expect(joinMessages(nextA).map((message) => message.data?.resumeToken)).toEqual(['2'.repeat(64)]);
  expect(rotations).toBe(3);

  // A key issued for another pilot (an older server's new pilot) moves no tab.
  manager.disconnect();
  localStorage.setItem(storageName, '8'.repeat(64));
  localStorage.setItem(
    'georoids-guest-key-issued',
    JSON.stringify({ key: '8'.repeat(64), pilotId: 'pilot-other' })
  );
  const keptA = await open();
  manager.initializeAsteroidSync(false);
  expect(joinMessages(keptA).at(-1)?.data?.resumeToken).toBe('3'.repeat(64));
  expect(localStorage.getItem(storageName)).toBe('3'.repeat(64));
});

test('a tab whose join was never answered reads the key another tab was issued since, instead of writing its own back', async ({
  onTestFinished,
}) => {
  const storageName = 'georoids-resume-token';
  const own = '3'.repeat(64);
  const issued = '1'.repeat(64);
  onTestFinished(() => localStorage.clear());
  // Tab A flies pilot P under key K.
  await savedPilot(own);
  // Tab B presents K, but its join ends before any `joined`: it flew nothing.
  const tabB = await anotherTab(onTestFinished);
  const unanswered = await tabB.open();
  tabB.client.initializeAsteroidSync(false);
  expect(joinMessages(unanswered).at(-1)?.data?.resumeToken).toBe(own);
  tabB.client.disconnect();
  // Meanwhile an older server rotated P's key in tab A.
  const tabA = await open();
  manager.initializeAsteroidSync(false);
  joinedWith(tabA, ACCEPTED_PILOT_ID, issued);
  expect(localStorage.getItem(storageName)).toBe(issued);
  // Tab B's next join presents the issued key and leaves storage alone.
  const next = await tabB.open();
  tabB.client.initializeAsteroidSync(false);
  expect(joinMessages(next).at(-1)?.data?.resumeToken).toBe(issued);
  expect(localStorage.getItem(storageName)).toBe(issued);
});

test('every keyless join an older server asks for sends a fresh join id, so its second one is joined too', async ({
  onTestFinished,
}) => {
  onTestFinished(() => localStorage.clear());
  localStorage.setItem('georoids-resume-token', '2'.repeat(64));
  const page = await anotherTab(onTestFinished);
  // An older server knows only the keys it made, takes a keyless join's id as
  // the new pilot's id, and refuses an id it has already used.
  const keys = new Set<string>();
  const ids = new Set<string>();
  const olderServer = (socket: Transport) => {
    const join = socket.send.mock.calls
      .map(
        ([text]) => JSON.parse(text) as { type: string; id: string; data: { resumeToken?: string } }
      )
      .filter((message) => message.type === 'join')
      .at(-1);
    if (!join) {
      throw new Error('Expected a join');
    }
    if (join.data.resumeToken !== undefined && !keys.has(join.data.resumeToken)) {
      socket.receive('sessionExpired', {});
      olderServer(socket);
    } else if (join.data.resumeToken === undefined && ids.has(join.id)) {
      socket.receive('error', 'This pilot requires its private resume token');
    } else if (join.data.resumeToken === undefined) {
      ids.add(join.id);
      const key = String(ids.size + 4).repeat(64);
      keys.add(key);
      joinedWith(socket, join.id, key);
    }
  };
  const first = await page.open();
  page.client.initializeAsteroidSync(false);
  olderServer(first);
  const firstPilot = page.client.getLocalPlayerId();
  expect([...ids]).toEqual([firstPilot]);
  // The world it saved is lost; the next socket's key is unknown again.
  page.client.disconnect();
  keys.clear();
  const second = await page.open();
  page.client.initializeAsteroidSync(false);
  olderServer(second);
  expect(ids.size).toBe(2);
  expect(page.client.getLocalPlayerId()).not.toBe(firstPilot);
  expect(ids.has(page.client.getLocalPlayerId())).toBe(true);
});

test('a reconnect that comes back as a new pilot says so; a first join and a same-pilot join stay quiet', async ({
  onTestFinished,
}) => {
  const unmountStatus = mountNetworkStatus();
  onTestFinished(unmountStatus);
  const key = '6'.repeat(64);
  // A fresh page's first join is quiet, whatever pilot it names.
  const tab = await anotherTab(onTestFinished);
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  const first = await tab.open();
  tab.client.initializeAsteroidSync(true);
  joinedWith(first, 'pilot-first', key);
  // Back at the title screen, Enter Universe resumes the same pilot: quiet too.
  tab.client.disconnect();
  const again = await tab.open();
  tab.client.initializeAsteroidSync(true);
  joinedWith(again, 'pilot-first', key);
  expect(tab.errors).not.toHaveBeenCalled();

  // This page flies a pilot; its socket drops and the reconnect's `joined`
  // names a new pilot, as when the server could not find the old one.
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  manager.setLocalPlayerName('Runtime pilot');
  const playing = await open();
  manager.initializeAsteroidSync(true);
  joinedWith(playing, ACCEPTED_PILOT_ID, key);
  worldWith(playing, ACCEPTED_PILOT_ID);
  expect(readNetworkStatus()).toBeNull();
  const errors = vi.mocked(logger.error);
  errors.mockClear();
  playing.close();
  await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
  const resumed = latest();
  resumed.open();
  joinedWith(resumed, 'pilot-replacement', key);
  worldWith(resumed, 'pilot-replacement');
  expect(readNetworkStatus()).toEqual({ message: PILOT_REPLACED_BANNER_TEXT });
  expect(errors).toHaveBeenCalledWith('NETWORK', 'pilot_replaced', expect.any(Error));
  expect(JSON.stringify(errors.mock.calls)).not.toContain(key);
});

test('a key the server cannot load ends the join with a banner saying what to do, and the key stays', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const unmountStatus = mountNetworkStatus();
  try {
    const own = '7'.repeat(64);
    await savedPilot(own);
    const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const socket = await open();
    const joined = manager.joinAndWaitForWorld();
    socket.receive('error', SHARED_GUEST_KEY_ERROR);
    await expect(joined).resolves.toBe('unloadable');
    expect(readNetworkStatus()).toEqual({ message: SAVED_PILOT_UNLOADABLE_BANNER_TEXT });
    // Refused, not dropped: the next join presents the same key.
    expect(localStorage.getItem('georoids-resume-token')).toBe(own);
    const retry = await open();
    void manager.joinAndWaitForWorld();
    expect(joinMessages(retry).at(-1)?.data?.resumeToken).toBe(own);
  } finally {
    unmountStatus();
  }
});

test('a key the server cannot load counts as a refused join and recovery, never a failed one', async ({
  onTestFinished,
}) => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const page = window.location.href;
  window.history.replaceState(null, '', '/?performance=1');
  onTestFinished(() => window.history.replaceState(null, '', page));
  vi.resetModules();
  const { clientPerformance: recorder, mountPerformanceMetrics } = await import(
    '../../../src/diagnostics/performanceMetrics'
  );
  const { ConnectionManager: Client } = await import(
    '../../../src/network/services/ConnectionManager'
  );
  const { PlayerManager: Players } = await import('../../../src/entities/player/PlayerManager');
  const client = Client.getInstance();
  Players.getInstance({ networkPort: client, combatNetwork: client.combatNetwork });
  onTestFinished(mountPerformanceMetrics());
  onTestFinished(() => client.disconnect());
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(Players.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  client.setLocalPlayerName('Runtime pilot');
  recorder.join(performance.now());
  const connecting = client.connect();
  latest().open();
  await connecting;
  const joined = client.joinAndWaitForWorld();
  latest().receive('error', SHARED_GUEST_KEY_ERROR);
  await expect(joined).resolves.toBe('unloadable');
  const counters = recorder.read().counters;
  expect(counters['joinRefusals']).toBe(1);
  expect(counters['joinFailures']).toBeUndefined();
  expect(counters['recoveryFailures']).toBeUndefined();
});

test('once this site’s data is cleared after a key the server cannot load, the next Enter Universe makes a new key', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const storageName = 'georoids-resume-token';
  const shared = '6'.repeat(64);
  await savedPilot(shared);
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  const enterUniverse = async () => {
    const socket = await open();
    const joined = manager.joinAndWaitForWorld();
    return { socket, joined };
  };
  const refused = await enterUniverse();
  refused.socket.receive('error', SHARED_GUEST_KEY_ERROR);
  await expect(refused.joined).resolves.toBe('unloadable');
  // The player clears this site's data without reloading the page.
  localStorage.clear();
  const fresh = await enterUniverse();
  const presented = joinMessages(fresh.socket).at(-1)?.data?.resumeToken;
  expect(presented).toMatch(/^[0-9a-f]{64}$/u);
  expect(presented).not.toBe(shared);
  expect(localStorage.getItem(storageName)).toBe(presented);
  // Later joins keep the new key; nothing writes the refused one back.
  fresh.socket.close();
  await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
  const reconnect = latest();
  reconnect.open();
  expect(joinMessages(reconnect).at(-1)?.data?.resumeToken).toBe(presented);
  expect(localStorage.getItem(storageName)).toBe(presented);
  localStorage.removeItem(storageName);
});

test('a key a rolled-back server rotates is kept even though that server is too old for the atlas', async () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const storageName = 'georoids-resume-token';
  const own = '5'.repeat(64);
  const rotated = '4'.repeat(64);
  await savedPilot(own);
  const player = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  const socket = await open();
  const joined = manager.joinAndWaitForWorld();
  expect(joinMessages(socket).at(-1)?.data?.resumeToken).toBe(own);
  // A server from before the shared atlas resumes the pilot under a new key.
  socket.receive('joined', {
    id: ACCEPTED_PILOT_ID,
    name: 'Runtime pilot',
    position: { x: 0, y: 0 },
    color: '#fff',
    snapshotVersion: SNAPSHOT_VERSION,
    asteroidInteractions: 1,
    terrainSeed: 7,
    resumeToken: rotated,
  });
  await expect(joined).resolves.toBe(false);
  // Only that key reaches the pilot there, so it is kept for the roll-forward.
  expect(localStorage.getItem(storageName)).toBe(rotated);
  const retry = await open();
  void manager.joinAndWaitForWorld();
  expect(joinMessages(retry).at(-1)?.data?.resumeToken).toBe(rotated);
  localStorage.removeItem(storageName);
});
