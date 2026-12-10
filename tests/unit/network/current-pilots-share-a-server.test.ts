import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { normalizeFixtureAsteroids } from '../../../benchmarks/fixture-control';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { serverPerformanceMetrics } from '../../../server/performanceMetrics';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { logger } from '../../../setup/serverLogger';
import {
  SNAPSHOT_BACKPRESSURE_BYTES,
  SNAPSHOT_VERSION,
  SnapshotDecoder,
  SnapshotEncoder,
} from '../../../shared/snapshotProtocol';
import { nearbyAsteroidRows } from '../../../shared/world';
import type { ServerGameSnapshot } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';

const RESUME_TOKEN_PATTERN = /^[a-f0-9]{64}$/u;

type SendCallback = (error?: Error) => void;
type SendOptions = {
  mask?: boolean;
  binary?: boolean;
  compress?: boolean;
  fin?: boolean;
};
type SendData = Parameters<RecordingSocket['send']>[0];

class DelayedRecordingSocket extends RecordingSocket {
  defer = false;
  fail = false;
  readonly decoder = new SnapshotDecoder('live');
  readonly appliedStates: ServerGameSnapshot[] = [];
  readIndex = 0;

  override clear(): void {
    super.clear();
    this.readIndex = 0;
  }

  constructor(private readonly pending: Array<(error?: Error) => void>) {
    super();
  }

  override send(data: SendData, callback?: SendCallback): void;
  override send(data: SendData, options: SendOptions, callback?: SendCallback): void;
  override send(
    data: SendData,
    optionsOrCallback?: SendOptions | SendCallback,
    callback?: SendCallback
  ): void {
    if (this.fail) {
      throw new Error('closed during send');
    }
    if (typeof optionsOrCallback === 'object') {
      super.send(data, optionsOrCallback, callback);
      return;
    }
    const done = optionsOrCallback ?? callback;
    super.send(data);
    if (done) {
      if (this.defer) {
        this.pending.push(done);
      } else {
        done();
      }
    }
  }
}

function socket() {
  const pending: Array<(error?: Error) => void> = [];
  const fake = new DelayedRecordingSocket(pending);
  const close = vi.spyOn(fake, 'close');
  return { fake, close, ws: fake, messages: fake.inbox, pending };
}

interface SnapshotEnvelope {
  readonly raw: string;
  readonly data: unknown;
  readonly timestamp: number;
}

function snapshotEnvelopes(pilot: ReturnType<typeof socket>): SnapshotEnvelope[] {
  const result: SnapshotEnvelope[] = [];
  for (const raw of pilot.fake.sent) {
    const value: unknown = JSON.parse(raw);
    if (
      value === null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('type' in value) ||
      value.type !== 'snapshot' ||
      !('data' in value) ||
      !('timestamp' in value) ||
      typeof value.timestamp !== 'number'
    ) {
      continue;
    }
    result.push({ raw, data: value.data, timestamp: value.timestamp });
  }
  return result;
}

interface SnapshotSummary {
  readonly sequence: number;
  readonly kind: 'keyframe' | 'delta';
  readonly baseline?: number;
}

function snapshotSummary(data: unknown): SnapshotSummary {
  if (
    data === null ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    !('sequence' in data) ||
    typeof data.sequence !== 'number' ||
    !('kind' in data)
  ) {
    throw new Error('Malformed snapshot frame in recording');
  }
  if (data.kind === 'keyframe') {
    return { sequence: data.sequence, kind: 'keyframe' };
  }
  if (data.kind === 'delta' && 'baseline' in data && typeof data.baseline === 'number') {
    return { sequence: data.sequence, kind: 'delta', baseline: data.baseline };
  }
  throw new Error('Malformed snapshot frame kind in recording');
}

function applySnapshots(pilot: ReturnType<typeof socket>, handler: MessageHandler) {
  assert.equal(pilot.pending.length, 0, 'Only completed writes reach the applying client');
  for (; pilot.fake.readIndex < pilot.fake.sent.length; pilot.fake.readIndex++) {
    const raw = pilot.fake.sent[pilot.fake.readIndex];
    assert.ok(raw, 'recorded client message');
    const result = pilot.fake.decoder.readMessage(raw, { acceptSnapshots: true });
    if (result.kind === 'snapshot-rejected') {
      throw result.error;
    }
    if (result.kind === 'snapshot') {
      pilot.fake.appliedStates.push(result.state);
      handler.handleMessage(
        { type: 'snapshotAck', data: { sequence: result.metadata.sequence } },
        pilot.ws
      );
    } else if (
      result.message &&
      typeof result.message === 'object' &&
      'type' in result.message &&
      result.message.type === 'joined'
    ) {
      pilot.fake.decoder.reset();
    }
  }
  return pilot.fake.appliedStates;
}

describe('current pilots share the production handler and broadcaster', () => {
  let engine: GameEngine;
  let broadcaster: GameStateBroadcaster;
  let handler: MessageHandler;
  beforeEach(() => {
    engine = new GameEngine(72);
    broadcaster = new GameStateBroadcaster(engine);
    handler = new MessageHandler(engine, broadcaster);
  });
  afterEach(() => {
    engine.stopGameLoop();
    broadcaster.stopPeriodicBroadcast();
  });
  const joinPilot = (
    messageHandler: MessageHandler,
    ws: WebSocket,
    id: string,
    resumeToken?: string
  ) =>
    messageHandler.handleMessage(
      {
        type: 'join',
        data: {
          id,
          name: id,
          position: { x: 100, y: 100 },
          snapshotVersion: SNAPSHOT_VERSION,
          asteroidInteractions: 1,
          explorationVersion: 1,
          ...(resumeToken != null && resumeToken !== '' ? { resumeToken } : {}),
        },
      },
      ws
    );

  test('current offers receive a joined acknowledgment before snapshot-v3 frames', () => {
    const pilot = socket();
    joinPilot(handler, pilot.ws, 'pilot');
    const [baseline] = applySnapshots(pilot, handler);
    assert.ok(baseline, 'join baseline snapshot');
    broadcaster.broadcastGameState();
    const joined = pilot.messages.find((m) => m.type === 'joined');
    assert.ok(joined, 'joined message');
    expect(joined).toMatchObject({
      type: 'joined',
      data: {
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
        // The client refuses an ack without the seed of the world it is about to apply.
        terrainSeed: baseline.terrainSeed,
        resumeToken: expect.stringMatching(RESUME_TOKEN_PATTERN),
        serverReleaseId: expect.any(String),
        // A new pilot is not saved yet, so no release has saved its key or score.
        unsaved: true,
      },
    });
    expect(joined.data).not.toHaveProperty('credentialReleaseId');
    expect(joined.data).not.toHaveProperty('scoreReleaseId');
    expect(pilot.messages[0]?.type).toBe('joined');
    const snapshot = applySnapshots(pilot, handler)[0];
    assert.ok(snapshot, 'snapshot-v3 state');
    expect(snapshot).toMatchObject({
      entities: expect.any(Array),
      playerProjectiles: expect.any(Array),
    });
  });

  test('late joins, exclusions, backpressure, rejoin and reconnect have independent baselines', () => {
    // Hold snapshot time steady while comparing independently reconstructed world baselines.
    vi.spyOn(engine, 'getServerTime').mockReturnValue(engine.getServerTime());
    const expectedWorld = (id = 'a') => {
      const viewer = engine.getPlayer(id);
      assert(viewer);
      const state = engine.snapshots.wholeWorld();
      const nearby = <T extends { position: { x: number; y: number } }>(rows: T[]) =>
        rows.filter(
          (row) =>
            Math.abs(row.position.x - viewer.position.x) <= 2800 &&
            Math.abs(row.position.y - viewer.position.y) <= 2800
        );
      const asteroids = nearbyAsteroidRows(state.asteroids, viewer.position);
      return new SnapshotEncoder({
        ...state,
        asteroids,
        loot: nearby(state.loot),
        satellitePickups: nearby(state.satellitePickups),
        playerProjectiles: nearby(engine.laserCombat.projectiles()),
      }).state;
    };
    const a = socket();
    joinPilot(handler, a.ws, 'a');
    applySnapshots(a, handler);
    const joinedA = a.messages.find((message) => message.type === 'joined');
    assert.ok(joinedA?.data && typeof joinedA.data === 'object' && !Array.isArray(joinedA.data));
    const resumeTokenA = (joinedA.data as Record<string, unknown>)['resumeToken'];
    assert.equal(typeof resumeTokenA, 'string');
    const b = socket();
    joinPilot(handler, b.ws, 'b');
    applySnapshots(b, handler);
    const pilotBSnapshot = b.messages.find((m) => m.type === 'snapshot');
    assert.ok(pilotBSnapshot, 'pilot b snapshot');
    expect(pilotBSnapshot).toMatchObject({ data: { kind: 'keyframe' } });
    const reconstruct = (pilot: ReturnType<typeof socket>) => {
      return applySnapshots(pilot, handler).at(-1);
    };
    expect(reconstruct(a)).toEqual(expectedWorld());
    expect(reconstruct(b)).toEqual(expectedWorld('b'));
    const count = a.messages.length;
    broadcaster.broadcastGameState('a');
    applySnapshots(b, handler);
    expect(a.messages).toHaveLength(count);
    a.fake.bufferedAmount = SNAPSHOT_BACKPRESSURE_BYTES + 1;
    broadcaster.broadcastGameState();
    applySnapshots(b, handler);
    expect(a.messages).toHaveLength(count);
    a.fake.bufferedAmount = 0;
    const playerB = engine.getPlayer('b');
    assert.ok(playerB, 'player b');
    playerB.position.x = 720;
    broadcaster.broadcastGameState();
    const pilotADelta = a.messages.at(-1);
    assert.ok(pilotADelta, 'pilot a delta after transport pressure');
    expect(pilotADelta).toMatchObject({ data: { kind: 'delta' } });
    expect(reconstruct(a)).toEqual(expectedWorld());
    expect(reconstruct(b)).toEqual(expectedWorld('b'));
    const acceptedFrontier = snapshotSummary(snapshotEnvelopes(a).at(-1)?.data).sequence;
    joinPilot(handler, a.ws, 'a', resumeTokenA as string);
    const rejoinedKeyframe = a.messages.at(-1);
    assert.ok(rejoinedKeyframe, 'rejoined pilot a keyframe');
    expect(rejoinedKeyframe.data).toMatchObject({
      sequence: acceptedFrontier + 1,
      kind: 'keyframe',
    });
    applySnapshots(a, handler);
    applySnapshots(b, handler);
    // Nothing saved pilot a: its unwritten row brings it back within the holder window.
    expect(engine.pilotLedger.unsaved('a')).toBe(true);
    engine.removePlayer('a');
    const reconnected = socket();
    joinPilot(handler, reconnected.ws, 'a', resumeTokenA as string);
    const reconnectedKeyframe = reconnected.messages.at(-1);
    assert.ok(reconnectedKeyframe, 'reconnected keyframe');
    expect(reconnectedKeyframe.data).toMatchObject({
      sequence: 1,
      kind: 'keyframe',
    });
    expect(reconstruct(reconnected)).toEqual(expectedWorld());
  });

  test('a reflective asteroid shard stays collectible while current pilots decode keyframes and deltas', () => {
    const recovery = socket();
    const peer = socket();
    joinPilot(handler, recovery.ws, 'recovery');
    applySnapshots(recovery, handler);
    joinPilot(handler, peer.ws, 'peer');
    applySnapshots(recovery, handler);
    applySnapshots(peer, handler);
    engine.asteroidLifecycle.insert({
      id: 'reflector-rock',
      position: { x: 500, y: 500 },
      velocity: { x: 0, y: 0 },
      size: 32,
      vertices: 4,
      offsets: [1, 1, 1, 1],
      jaggedness: 0,
      rotation: 0,
      angularVelocity: 0,
      health: 75,
      maxHealth: 75,
      material: 'metal',
      phenomenon: { kind: 'reflective', clusterId: 'test', energy: 0, maxEnergy: 6 },
    });
    for (let hit = 0; hit < 3; hit++) {
      engine.asteroidMining.hit('reflector-rock', 'peer');
    }
    const shard = engine.lootManager.getAll().find((loot) => loot.kind === 'shard');
    assert.ok(shard, 'laser shard loot');
    broadcaster.broadcastGameState();
    applySnapshots(recovery, handler);
    applySnapshots(peer, handler);
    broadcaster.requestSnapshotKeyframe(recovery.ws);
    broadcaster.broadcastGameState();
    const decodeAll = (pilot: ReturnType<typeof socket>) => {
      return applySnapshots(pilot, handler);
    };
    expect(
      decodeAll(recovery)
        .at(-1)
        ?.loot.find((loot) => loot.id === shard.id)?.kind
    ).toBe('shard');
    expect(
      decodeAll(peer)
        .at(-1)
        ?.loot.find((loot) => loot.id === shard.id)?.kind
    ).toBe('shard');
    const collector = engine.getPlayer('recovery');
    assert.ok(collector, 'recovery player');
    collector.position = { ...shard.position };
    const score = collector.cargo;
    engine.lootCollection.collect();
    expect(collector.cargo).toBeGreaterThanOrEqual(score + 5);
    const collectedScore = collector.cargo;
    engine.lootCollection.collect();
    expect(collector.cargo).toBe(collectedScore);
    broadcaster.broadcastGameState();
    expect(
      decodeAll(recovery)
        .at(-1)
        ?.loot.some((loot) => loot.id === shard.id)
    ).toBe(false);
    expect(
      decodeAll(peer)
        .at(-1)
        ?.loot.some((loot) => loot.id === shard.id)
    ).toBe(false);
  });

  test('a callback send records one terminal outbound outcome', () => {
    const pilot = socket();
    joinPilot(handler, pilot.ws, 'callback-pilot');
    applySnapshots(pilot, handler);
    pilot.fake.clear();
    pilot.fake.defer = true;
    const enabled = vi.spyOn(serverPerformanceMetrics, 'enabled', 'get').mockReturnValue(true);
    const outbound = vi
      .spyOn(serverPerformanceMetrics, 'recordOutbound')
      .mockImplementation(() => undefined);

    broadcaster.broadcastGameState();
    const beforeCompletion = outbound.mock.calls.length;
    expect(pilot.pending).toHaveLength(1);

    pilot.pending.shift()?.(new Error('write failed'));

    const completionCalls = outbound.mock.calls.slice(beforeCompletion);
    expect(completionCalls).toHaveLength(1);
    expect(completionCalls[0]?.[0]).toMatchObject({
      kind: 'snapshot',
      outcome: 'failed',
    });
    enabled.mockRestore();
  });

  test('current snapshots skip a pressured socket and continue the accepted delta baseline', () => {
    const pilot = socket();
    joinPilot(handler, pilot.ws, 'pressured-snapshot');
    applySnapshots(pilot, handler);
    pilot.fake.clear();
    pilot.fake.bufferedAmount = SNAPSHOT_BACKPRESSURE_BYTES + 1;

    broadcaster.broadcastGameState();
    expect(pilot.messages).toHaveLength(0);

    pilot.fake.bufferedAmount = 0;
    broadcaster.broadcastGameState();
    expect(pilot.messages.at(-1)).toMatchObject({
      type: 'snapshot',
      data: { kind: 'delta', sequence: 2, baseline: 1 },
    });
    applySnapshots(pilot, handler);
  });

  test('pressured event recipients reconnect for state recovery instead of growing queues', () => {
    const pressured = socket();
    const peer = socket();
    joinPilot(handler, pressured.ws, 'pressured');
    applySnapshots(pressured, handler);
    joinPilot(handler, peer.ws, 'peer');
    applySnapshots(pressured, handler);
    applySnapshots(peer, handler);
    pressured.fake.clear();
    peer.fake.clear();
    pressured.fake.bufferedAmount = SNAPSHOT_BACKPRESSURE_BYTES + 1;

    broadcaster.broadcastAsteroidDestruction('rock-1');

    expect(pressured.close).toHaveBeenCalledWith(
      1013,
      'Backpressure; reconnect for state recovery'
    );
    expect(pressured.messages.some((message) => message.type === 'asteroidDestroy')).toBe(false);
    const pressuredPlayer = engine.getPlayer('pressured');
    assert.ok(pressuredPlayer, 'pressured pilot retained for recovery');
    expect(pressuredPlayer.ws).toBeUndefined();
    expect(peer.messages.some((message) => message.type === 'playerLeft')).toBe(false);
  });

  test('projected outbound pressure bounds snapshot, event, and control classes', () => {
    const snapshot = socket();
    const event = socket();
    const control = socket();
    joinPilot(handler, snapshot.ws, 'projected-snapshot');
    applySnapshots(snapshot, handler);
    joinPilot(handler, event.ws, 'projected-event');
    applySnapshots(snapshot, handler);
    applySnapshots(event, handler);
    joinPilot(handler, control.ws, 'projected-control');
    applySnapshots(snapshot, handler);
    applySnapshots(event, handler);
    applySnapshots(control, handler);
    snapshot.fake.clear();
    event.fake.clear();
    control.fake.clear();

    snapshot.fake.bufferedAmount = SNAPSHOT_BACKPRESSURE_BYTES - 1;
    broadcaster.sendToWebSocket(snapshot.ws, { type: 'snapshot', data: 'too-large-for-queue' });
    expect(snapshot.fake.sent).toHaveLength(0);
    expect(snapshot.close).not.toHaveBeenCalled();

    event.fake.bufferedAmount = SNAPSHOT_BACKPRESSURE_BYTES - 1;
    broadcaster.sendToWebSocket(event.ws, {
      type: 'asteroidDestroy',
      data: { asteroidId: 'rock-1' },
    });
    expect(event.close).toHaveBeenCalledWith(1013, 'Backpressure; reconnect for state recovery');
    const pressuredEventPlayer = engine.getPlayer('projected-event');
    assert.ok(pressuredEventPlayer, 'event pilot retained for recovery');
    expect(pressuredEventPlayer.ws).toBeUndefined();

    control.fake.bufferedAmount = SNAPSHOT_BACKPRESSURE_BYTES - 1;
    broadcaster.sendToWebSocket(control.ws, { type: 'error', data: 'control' });
    expect(control.close).toHaveBeenCalledWith(1013, 'Backpressure; reconnect for state recovery');
    const pressuredControlPlayer = engine.getPlayer('projected-control');
    assert.ok(pressuredControlPlayer, 'control pilot retained for recovery');
    expect(pressuredControlPlayer.ws).toBeUndefined();
  });

  test('an oversized snapshot closes explicitly instead of retrying forever', () => {
    const pilot = socket();
    joinPilot(handler, pilot.ws, 'oversized-snapshot');
    applySnapshots(pilot, handler);
    pilot.fake.clear();

    broadcaster.sendToWebSocket(pilot.ws, {
      type: 'snapshot',
      data: { kind: 'keyframe', state: 'x'.repeat(SNAPSHOT_BACKPRESSURE_BYTES) },
    });

    expect(pilot.close).toHaveBeenCalledWith(1013, 'Backpressure; reconnect for state recovery');
    const oversizedPlayer = engine.getPlayer('oversized-snapshot');
    assert.ok(oversizedPlayer, 'oversized pilot retained for recovery');
    expect(oversizedPlayer.ws).toBeUndefined();
  });

  test('serialization and socket-close failures stay contained to recipients', () => {
    const first = socket();
    const second = socket();
    joinPilot(handler, first.ws, 'first');
    applySnapshots(first, handler);
    joinPilot(handler, second.ws, 'second');
    applySnapshots(first, handler);
    applySnapshots(second, handler);
    const broken = engine.snapshots.common();
    Object.assign(broken, { badField: broken });
    vi.spyOn(engine.snapshots, 'common').mockReturnValue(broken);
    first.close.mockImplementation(() => {
      throw new Error('close failure');
    });
    expect(() => broadcaster.broadcastGameState()).not.toThrow();
    expect(first.fake.close).toHaveBeenCalled();
    expect(second.fake.close).toHaveBeenCalledWith(1011, 'Snapshot encoding failed');
  });

  test.each(['direct', 'broadcast'] as const)(
    '%s serialization failures are logged once without sending or escaping',
    (path) => {
      const pilot = socket();
      joinPilot(handler, pilot.ws, 'serialization-pilot');
      applySnapshots(pilot, handler);
      pilot.fake.clear();
      const target = broadcaster;
      const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
      const enabled = vi.spyOn(serverPerformanceMetrics, 'enabled', 'get').mockReturnValue(true);
      const outbound = vi
        .spyOn(serverPerformanceMetrics, 'recordOutbound')
        .mockImplementation(() => undefined);
      const circular: { self?: unknown } = {};
      circular.self = circular;
      const fallback =
        path === 'direct' ? 'Unserializable direct message' : 'Unserializable broadcast';
      const failures = [
        { message: { type: 'error', data: circular }, expected: { name: 'TypeError' } },
        ...[
          { value: new Error('serializer refused'), expected: { message: 'serializer refused' } },
          { value: 'rejected by serializer', expected: { message: 'rejected by serializer' } },
          { value: 1n, expected: { message: fallback } },
          { value: circular, expected: { message: fallback } },
        ].map(({ value, expected }) => ({
          message: {
            type: 'error',
            toJSON() {
              throw value;
            },
          },
          expected,
        })),
      ];
      try {
        for (const { message, expected } of failures) {
          log.mockClear();
          outbound.mockClear();
          expect(() => {
            if (path === 'direct') {
              target.sendToWebSocket(pilot.ws, message);
            } else {
              target.broadcastToAll(message);
            }
          }).not.toThrow();
          expect(pilot.fake.sent).toHaveLength(0);
          expect(pilot.close).not.toHaveBeenCalled();
          expect(log).toHaveBeenCalledExactlyOnceWith(
            path === 'direct'
              ? 'Failed to serialize direct message'
              : 'Failed to serialize broadcast',
            { type: 'error', error: expect.any(Error) }
          );
          expect(log.mock.calls[0]?.[1]).toMatchObject({ error: expected });
          expect(outbound.mock.calls).toEqual(
            path === 'direct'
              ? [[{ kind: 'control', outcome: 'failed', payloadBytes: 0, bufferedBytes: 0 }]]
              : []
          );
        }
      } finally {
        log.mockRestore();
        enabled.mockRestore();
        outbound.mockRestore();
      }
    }
  );

  test('heartbeat replies echo probe identity while legacy pings remain bare and invalid probes are rejected', () => {
    const pilot = socket();
    handler.handleMessage({ type: 'ping', probeId: 7 }, pilot.ws);
    expect(JSON.parse(pilot.fake.sent.at(-1) ?? 'null')).toEqual({
      type: 'pong',
      timestamp: expect.any(Number),
      probeId: 7,
    });
    handler.handleMessage({ type: 'ping' }, pilot.ws);
    expect(JSON.parse(pilot.fake.sent.at(-1) ?? 'null')).toEqual({
      type: 'pong',
      timestamp: expect.any(Number),
    });
    handler.handleMessage({ type: 'ping', probeId: -1 }, pilot.ws);
    expect(pilot.messages.filter((message) => message.type === 'pong')).toHaveLength(2);
  });

  test('fixture preparation preserves a pilot session while replacing the ambient world', () => {
    const pilot = socket();
    joinPilot(handler, pilot.ws, 'pilot');
    applySnapshots(pilot, handler);
    const actor = engine.getPlayer('pilot');
    assert.ok(actor);
    const oldEpoch = actor.playerMotion?.epoch;
    assert.ok(oldEpoch);
    engine.prepareDiagnosticWorld('combat');
    expect(engine.getPlayer('pilot')).toBe(actor);
    expect(actor.ws).toBe(pilot.ws);
    expect(
      engine.playerMotion.placeActorForTesting('pilot', { x: 100, y: 0 }, engine.getServerTime())
    ).toBe(true);
    expect(actor.playerMotion?.epoch).toBe(oldEpoch + 1);
    expect(engine.getDiagnostics()).toMatchObject({
      players: 1,
      asteroids: 80,
      satellitePickups: 6,
    });
    expect(engine.laserCombat.projectiles()).toHaveLength(0);
    const firstRocks = normalizeFixtureAsteroids(engine.asteroidManager.getAllAsteroids());
    engine.prepareDiagnosticWorld('combat');
    expect(normalizeFixtureAsteroids(engine.asteroidManager.getAllAsteroids())).toEqual(firstRocks);
    expect(pilot.close).not.toHaveBeenCalled();
  });

  test('a resumed motion session keeps its epoch monotonic', () => {
    const original = socket();
    joinPilot(handler, original.ws, 'pilot');
    applySnapshots(original, handler);
    const joined = original.messages.find((message) => message.type === 'joined');
    assert.ok(joined?.data && typeof joined.data === 'object' && !Array.isArray(joined.data));
    const resumeToken = (joined.data as Record<string, unknown>)['resumeToken'];
    assert(typeof resumeToken === 'string', 'resume token');
    const actor = engine.getPlayer('pilot');
    assert.ok(actor?.playerMotion, 'registered actor motion');
    expect(
      engine.playerMotion.placeActorForTesting('pilot', { x: 320, y: -40 }, engine.getServerTime())
    ).toBe(true);
    const preparedEpoch = actor.playerMotion?.epoch;
    assert.ok(preparedEpoch, 'prepared epoch');

    const replacement = socket();
    joinPilot(handler, replacement.ws, 'ignored-id', resumeToken);
    applySnapshots(replacement, handler);
    expect(engine.getPlayer('pilot')).toBe(actor);
    expect(engine.getPlayer('pilot')?.playerMotion?.epoch).toBe(preparedEpoch);
  });

  test('fixture readiness accepts an immediate requested keyframe lower bound', () => {
    const pilot = socket();
    joinPilot(handler, pilot.ws, 'pilot');
    applySnapshots(pilot, handler);
    const sequence = broadcaster.requestSnapshotKeyframe(pilot.ws);
    expect(sequence).toBe(2);
    broadcaster.broadcastGameState();
    const frame = snapshotEnvelopes(pilot).at(-1);
    assert.ok(frame, 'requested keyframe');
    expect(snapshotSummary(frame.data)).toEqual({ kind: 'keyframe', sequence: 2 });
    applySnapshots(pilot, handler);
  });

  test('a Scout sees scan-edge rocks in snapshots only while the Mineral Scan zooms the camera out', () => {
    const scout = socket();
    joinPilot(handler, scout.ws, 'scout');
    applySnapshots(scout, handler);
    const actor = engine.getPlayer('scout');
    assert.ok(actor);
    actor.kitId = 'scout';
    const edge = {
      id: 'scan-edge-ice',
      position: { x: actor.position.x + 2_450, y: actor.position.y },
      velocity: { x: 0, y: 0 },
      size: 31,
      jaggedness: 0.25,
      rotation: 0,
      angularVelocity: 0,
      health: 25,
      maxHealth: 25,
      vertices: 6,
      offsets: [1, 0.76, 1.08, 0.84, 1, 0.72],
      material: 'ice' as const,
    };
    engine.asteroidLifecycle.insert(edge);
    const latestRockIds = () =>
      applySnapshots(scout, handler)
        .at(-1)
        ?.asteroids.map(({ id }) => id) ?? [];

    broadcaster.broadcastGameState();
    expect(latestRockIds()).not.toContain(edge.id);

    actor.abilityActiveFrames = 30;
    broadcaster.broadcastGameState();
    expect(latestRockIds()).toContain(edge.id);

    actor.abilityActiveFrames = 0;
    broadcaster.broadcastGameState();
    expect(latestRockIds()).not.toContain(edge.id);
  });
});
