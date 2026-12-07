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

test('owned satellites follow their owner across snapshot interest and reconnect grace, a spare waits for the pilot to return, then all drop on leave or grace expiry', () => {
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
  const [deployed, spare] = engine.satellitePickupManager.getAllPickups();
  assert.ok(deployed && spare);
  engine.updatePlayer(owner.id, {
    position: { x: deployed.position.x + 110, y: deployed.position.y },
  });
  engine.satelliteField.advance();
  engine.updatePlayer(owner.id, { position: { x: spare.position.x + 110, y: spare.position.y } });
  engine.satelliteField.advance();
  // The observer can see this world location, but must not see stored inventory.
  engine.updatePlayer(observer.id, { position: { ...spare.position } });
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
  const row = (id: string) => satellitePickupRow(engine.satellitePickupManager, id);
  try {
    const collected = read();
    expect(collected.owner.satellitePickups.find((item) => item.id === deployed.id)?.state).toBe(
      'orbiting'
    );
    expect(collected.owner.satellitePickups.find((item) => item.id === spare.id)?.state).toBe(
      'stored'
    );
    expect(collected.observer.satellitePickups.some((item) => item.id === spare.id)).toBe(false);
    // Broadcast before a pickup tick: the spare's cached world position is outside the owner's interest.
    engine.updatePlayer(owner.id, { position: { x: 10000, y: 0 } });
    const moved = read();
    expect(moved.owner.satellitePickups.find((item) => item.id === spare.id)).toMatchObject({
      state: 'stored',
    });
    expect(moved.observer.satellitePickups.some((item) => item.id === spare.id)).toBe(false);
    engine.updatePlayer(observer.id, { position: { ...owner.position } });
    engine.satellitePickupManager.damage(deployed.id, 25);
    engine.satelliteField.advance();
    const damaged = row(deployed.id);
    assert.ok(damaged);
    expect(read().owner.satellitePickups.find((item) => item.id === deployed.id)).toMatchObject({
      state: 'orbiting',
      health: damaged.health,
    });

    expect(engine.pilotSessions.transportClosed(socket)).toBe(true);
    // Lost while the pilot is away: the spare stays stored instead of spending its lifetime.
    expect(engine.satellitePickupManager.damage(deployed.id, 1000)?.state).toBe('broken');
    engine.satelliteField.advance();
    expect(row(spare.id)).toMatchObject({ state: 'stored', ownerId: owner.id });
    now += PLAYER_MOTION.reconnectGraceMs - 1;
    const resumedSocket = new RecordingSocket();
    const resumed = engine.pilotSessions.resume({
      token: registration.resumeToken,
      socket: resumedSocket,
    });
    assert.ok(resumed.ok);
    expect(row(spare.id)).toMatchObject({ state: 'stored', ownerId: owner.id });
    engine.satelliteField.advance();
    const returned = row(spare.id);
    assert.ok(returned);
    expect(returned).toMatchObject({ state: 'orbiting', ownerId: owner.id });
    core.handleClientMessage({ type: 'leave' }, resumedSocket);
    expect(row(spare.id)).toMatchObject({
      state: 'loose',
      ownerId: null,
      health: returned.health,
    });

    const again = engine.pilotSessions.resume({
      token: registration.resumeToken,
      socket: resumedSocket,
    });
    assert.ok(again.ok);
    const dropped = row(spare.id);
    assert.ok(dropped);
    engine.updatePlayer(owner.id, { position: { ...dropped.position } });
    engine.satelliteField.advance();
    expect(row(spare.id)).toMatchObject({ state: 'orbiting', ownerId: owner.id });
    const held = row(spare.id);
    assert.ok(held);
    expect(engine.pilotSessions.transportClosed(resumedSocket)).toBe(true);
    now += PLAYER_MOTION.reconnectGraceMs + 1;
    // A deployed satellite takes physical hits; keep rocks out of the final frame.
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    engine.advanceOneFrame();
    expect(engine.getPlayer(owner.id)).toBeUndefined();
    const inherited = row(spare.id);
    assert.ok(inherited);
    expect(inherited).toMatchObject({ state: 'orbiting', ownerId: 'observer' });
    expect(inherited.health).toBe(held.health);
  } finally {
    engine.stopGameLoop();
  }
});
