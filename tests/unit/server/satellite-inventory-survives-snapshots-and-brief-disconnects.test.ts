/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, test } from 'vitest';
import { WebSocketCore } from '../../../server/communication/WebSocketCore';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { SnapshotDecoder } from '../../../shared/snapshotProtocol';
import { RecordingSocket } from '../../support/recordingSocket';
import { satellitePickupRow } from '../../support/satellitePickups';

test('inventory follows its owner across snapshot interest and reconnect grace, then drops on leave or grace expiry', () => {
  let now = 0;
  const clock = new ServerClock({ wallNow: () => Date.now(), monotonicNow: () => now });
  const engine = new GameEngine(82, clock);
  const core = new WebSocketCore(engine);
  const broadcaster = core.getBroadcaster();
  const socket = new RecordingSocket();
  const observerSocket = new RecordingSocket();
  const owner = engine.addPlayer('owner', 'Owner', socket, { x: 0, y: 0 }, 'hauler');
  const observer = engine.addPlayer(
    'observer',
    'Observer',
    observerSocket,
    { x: 10000, y: 0 },
    'scout'
  );
  const registration = engine.pilotSessions.register({ actor: owner, socket: socket });
  assert.ok(registration.ok);
  const pickup = engine.satellitePickupManager.getAllPickups()[0];
  assert.ok(pickup);
  engine.updatePlayer(owner.id, { position: { x: pickup.position.x + 110, y: pickup.position.y } });
  engine.satelliteField.advance();
  // The observer can see this world location, but must not see stored inventory.
  engine.updatePlayer(observer.id, { position: { ...pickup.position } });
  broadcaster.negotiateSnapshot(socket);
  broadcaster.negotiateSnapshot(observerSocket);
  const decoder = new SnapshotDecoder('live');
  const observerDecoder = new SnapshotDecoder('live');
  const apply = (target: RecordingSocket, packetDecoder: SnapshotDecoder, raw: string) => {
    const result = packetDecoder.readMessage(raw, { acceptSnapshots: true });
    assert.ok(result.kind === 'snapshot');
    core.handleClientMessage(
      { type: 'snapshotAck', data: { sequence: result.metadata.sequence } },
      target
    );
    return result.state;
  };
  const read = () => {
    socket.sent.length = 0;
    observerSocket.sent.length = 0;
    broadcaster.broadcastGameState();
    const raw = socket.sent.find((message) => JSON.parse(message).type === 'snapshot');
    assert.ok(raw);
    const observerRaw = observerSocket.sent.find(
      (message) => JSON.parse(message).type === 'snapshot'
    );
    assert.ok(observerRaw);
    return {
      owner: apply(socket, decoder, raw),
      observer: apply(observerSocket, observerDecoder, observerRaw),
    };
  };
  try {
    const collected = read();
    expect(collected.owner.satellitePickups.find((row) => row.id === pickup.id)?.state).toBe(
      'stored'
    );
    expect(collected.observer.satellitePickups.some((row) => row.id === pickup.id)).toBe(false);
    // Broadcast before a pickup tick: its cached world position is outside the owner's interest.
    engine.updatePlayer(owner.id, { position: { x: 10000, y: 0 } });
    const moved = read();
    expect(moved.owner.satellitePickups.find((row) => row.id === pickup.id)).toMatchObject({
      state: 'stored',
    });
    expect(moved.observer.satellitePickups.some((row) => row.id === pickup.id)).toBe(false);
    engine.updatePlayer(observer.id, { position: { ...owner.position } });
    expect(engine.satelliteField.equip(owner.id, pickup.id)).toBe(true);
    engine.satellitePickupManager.damage(pickup.id, 25);
    engine.satelliteField.advance();
    const equipped = satellitePickupRow(engine.satellitePickupManager, pickup.id);
    assert.ok(equipped);
    expect(read().owner.satellitePickups.find((row) => row.id === pickup.id)).toMatchObject({
      state: 'orbiting',
      health: equipped.health,
    });

    expect(engine.pilotSessions.transportClosed(socket)).toBe(true);
    now += PLAYER_MOTION.reconnectGraceMs - 1;
    const resumedSocket = new RecordingSocket();
    const resumed = engine.pilotSessions.resume({
      token: registration.resumeToken,
      socket: resumedSocket,
    });
    assert.ok(resumed.ok);
    expect(satellitePickupRow(engine.satellitePickupManager, pickup.id)).toMatchObject({
      ownerId: owner.id,
      health: equipped.health,
    });
    core.handleClientMessage({ type: 'leave' }, resumedSocket);
    expect(satellitePickupRow(engine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'loose',
      ownerId: null,
      health: equipped.health,
    });

    const again = engine.pilotSessions.resume({
      token: registration.resumeToken,
      socket: resumedSocket,
    });
    assert.ok(again.ok);
    const dropped = satellitePickupRow(engine.satellitePickupManager, pickup.id);
    assert.ok(dropped);
    engine.updatePlayer(owner.id, { position: { ...dropped.position } });
    engine.satelliteField.advance();
    expect(satellitePickupRow(engine.satellitePickupManager, pickup.id)?.state).toBe('stored');
    expect(engine.pilotSessions.transportClosed(resumedSocket)).toBe(true);
    now += PLAYER_MOTION.reconnectGraceMs + 1;
    engine.advanceOneFrame();
    expect(engine.getPlayer(owner.id)).toBeUndefined();
    expect(satellitePickupRow(engine.satellitePickupManager, pickup.id)).toMatchObject({
      state: 'stored',
      ownerId: 'observer',
      health: equipped.health,
    });
  } finally {
    engine.stopGameLoop();
  }
});
