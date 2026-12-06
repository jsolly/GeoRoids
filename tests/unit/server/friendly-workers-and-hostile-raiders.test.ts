/* @vitest-environment node */
import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { EntityManager } from '../../../server/core/EntityManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { LootManager } from '../../../server/core/LootManager';
import { RNGService } from '../../../server/core/RNGService';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { AI_SHIPS, inBotSanctuary } from '../../../shared/aiShips';
import { checkBoundaryCollision } from '../../../shared/boundary';
import { DAMAGE, GAME, LASER, SHIP } from '../../../shared/constants/gameplay';
import { hullRadiusForKit } from '../../../shared/shipKits';
import { SnapshotDecoder } from '../../../shared/snapshotProtocol';
import { WORLD } from '../../../shared/world';
import type { BotRole } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) {
    close();
  }
});

function world(store?: WorldStore) {
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 10_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(82, clock, store ? new InlineWorldPersistence(store) : undefined);
  cleanup.push(() => engine.stopGameLoop());
  const socket = new RecordingSocket();
  const pilot = engine.addPlayer('pilot', 'Pilot', socket, { x: 0, y: 0 }, 'scout');
  pilot.position = { x: 0, y: 0 };
  pilot.overlayHold = true;
  assert(engine.pilotSessions.register({ actor: pilot, socket: socket }).ok);
  engine.asteroidField.createFixtures(0);
  for (const asteroid of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(asteroid.id);
  }
  engine.spiderField.clear();
  function frame(count = 1) {
    for (let index = 0; index < count; index++) {
      elapsed += 1000 / GAME.FPS;
      pilot.lastUpdate = clock.now();
      engine.advanceOneFrame(clock.now());
    }
  }
  function bot(role: BotRole) {
    const row = engine.snapshots.state().entities.find((entry) => entry.botRole === role);
    assert(row, `Missing ${role}`);
    const actor = engine.getPlayer(row.id);
    assert(actor);
    return actor;
  }
  frame(AI_SHIPS.spawnDelayFrames);
  function elapse(ms: number): void {
    elapsed += ms;
  }
  function restart(epoch = clock.now()): GameEngine {
    assert(store, 'Restart requires the fixture store');
    const restartedClock = new ServerClock({ wallNow: () => epoch, monotonicNow: () => 0 });
    const restored = new GameEngine(82, restartedClock, new InlineWorldPersistence(store));
    cleanup.push(() => restored.stopGameLoop());
    return restored;
  }
  return { engine, pilot, socket, frame, bot, clock, elapse, restart };
}

test('one bot of each role moves without becoming a human, stale socket or saved pilot', () => {
  const { engine, frame, bot } = world();
  const worker = bot('worker');
  const start = { ...worker.position };
  expect(inBotSanctuary(start)).toBe(false);
  expect(inBotSanctuary(bot('raider').position)).toBe(false);
  expect(worker.ws).toBeUndefined();
  expect(worker.playerMotion).toBeUndefined();
  expect(engine.pilotSessions.register({ actor: worker, socket: new RecordingSocket() }).ok).toBe(
    false
  );
  worker.lastUpdate = -100_000;
  frame(120);
  expect(engine.getPlayer(worker.id)).toBe(worker);
  expect(worker.position).not.toEqual(start);
  expect(engine.getPlayerCount()).toBe(1);
  expect(engine.getAllPlayers().map((entry) => entry.id)).toEqual(['pilot']);
  expect(engine.snapshots.state().entities.filter((entry) => entry.botRole)).toHaveLength(2);
  expect(engine.pilotLedger.has(worker.id)).toBe(false);
});

test.each([0, 25])(
  'an idle worker gives pilots room and catches up without crowding, carrying %i points',
  (cargo) => {
    const { pilot, frame, bot } = world();
    pilot.position = { x: 5000, y: 4000 };
    const worker = bot('worker');
    worker.position = { x: 5100, y: 4000 };
    worker.velocity = { x: 0, y: 0 };
    worker.angle = 0;
    worker.cargo = cargo;
    // Isolate loitering from raider attacks and cargo spills.
    bot('raider').position = { x: 5000, y: 4500 };
    bot('raider').respawnTimer = 10_000;
    const separation = () =>
      Math.hypot(worker.position.x - pilot.position.x, worker.position.y - pilot.position.y);
    frame(240);
    expect(separation()).toBeGreaterThanOrEqual(350);
    expect(separation()).toBeLessThanOrEqual(550);
    expect(worker.thrusting).toBe(false);
    const resting = { ...worker.position };
    frame(120);
    expect(worker.position).toEqual(resting);
    pilot.position.x -= 900;
    frame(600);
    expect(separation()).toBeGreaterThanOrEqual(350);
    expect(separation()).toBeLessThanOrEqual(550);
    expect(worker.thrusting).toBe(false);
    expect(worker.cargo).toBe(cargo);
  }
);

test.each([0, Math.PI / 2, Math.PI, -Math.PI / 2])(
  'an idle worker beside a pilot at the world edge stays alive at bearing %f',
  (bearing) => {
    const { pilot, frame, bot } = world();
    const worker = bot('worker');
    const atRadius = (radius: number) => ({
      x: Math.cos(bearing) * radius,
      y: Math.sin(bearing) * radius,
    });
    pilot.position = atRadius(WORLD.radius - 100);
    worker.position = atRadius(WORLD.radius - 50);
    worker.velocity = { x: 0, y: 0 };
    worker.angle = -bearing;
    delete worker.spawnProtectionTimer;
    bot('raider').position = atRadius(WORLD.radius - 500);
    bot('raider').respawnTimer = 10_000;
    for (let tick = 0; tick < 240; tick++) {
      frame();
      expect(worker.health).toBe(worker.maxHealth);
      expect(worker.exploding).toBe(false);
      expect(checkBoundaryCollision(worker.position, hullRadiusForKit(worker.kitId))).toBe(false);
    }
    expect(worker.thrusting).toBe(false);
  }
);

test('a worker banks recovered points in the shared settlement and leaves equipment for humans', () => {
  const store = new WorldStore(':memory:');
  cleanup.push(() => store.close());
  const { engine, pilot, frame, bot, restart } = world(store);
  const worker = bot('worker');
  // A real hazard spill produces recoverable points; the worker must find and offload them.
  pilot.position = { x: worker.position.x + 100, y: worker.position.y };
  pilot.cargo = 30;
  pilot.overlayHold = false;
  delete pilot.spawnProtectionTimer;
  expect(engine.shipDamage.apply(pilot.id, 'asteroid', 30).applied).toBe(true);
  pilot.position = { x: 0, y: 0 };
  pilot.overlayHold = true;
  const gear = engine.lootManager.spawnEquipment(
    worker.position,
    engine.getSimulationClock().gameTime,
    'resource_tap'
  );
  const before = engine.snapshots.state().settlement.points;
  let collected = false;
  for (let index = 0; index < 1000; index++) {
    frame();
    collected ||= worker.cargo > 0;
    if (engine.snapshots.state().settlement.points > before) {
      break;
    }
  }
  expect(collected).toBe(true);
  expect(engine.snapshots.state().settlement.points).toBeGreaterThan(before);
  expect(pilot.score).toBe(0);
  expect(worker.score).toBe(0);
  expect(worker.equipment ?? []).toEqual([]);
  expect(engine.lootManager.getAll().some((drop) => drop.id === gear.id)).toBe(true);
  engine.checkpointer.checkpoint();
  expect(store.loadPilots().map((entry) => entry.id)).toEqual(['pilot']);
  const restored = restart();
  expect(restored.snapshots.state().settlement.points).toBe(
    engine.snapshots.state().settlement.points
  );
  expect(restored.snapshots.state().entities).toEqual([]);
});

test('opposing direct shots damage hulls while crew shots pass through friendlies and sanctuary', () => {
  const { engine, pilot, bot } = world();
  const raider = bot('raider');
  const worker = bot('worker');
  for (const actor of [pilot, raider, worker]) {
    actor.position = { x: 5000, y: 4000 };
    actor.velocity = { x: 0, y: 0 };
    actor.healthRegenTimer = 10_000;
    delete actor.spawnProtectionTimer;
  }
  pilot.overlayHold = false;
  worker.position = { x: 5200, y: 4000 };
  raider.position = { x: 5100, y: 4000 };
  const bolt = engine.laserCombat.spawn(
    pilot.id,
    { x: 5080, y: 4000 },
    { x: LASER.SPEED / GAME.FPS, y: 0 }
  );
  assert(bolt);
  engine.laserCombat.advance();
  expect(raider.health).toBe(raider.maxHealth - DAMAGE.LASER_HIT);
  const health = pilot.health;
  engine.laserCombat.spawn(raider.id, { x: 5020, y: 4000 }, { x: -LASER.SPEED / GAME.FPS, y: 0 });
  engine.laserCombat.advance();
  expect(pilot.health).toBe(health - DAMAGE.LASER_HIT);
  // A friendly bolt crosses a worker without consuming itself or removing hull health.
  const workerHealth = worker.health;
  engine.laserCombat.spawn(pilot.id, { x: 5180, y: 4000 }, { x: LASER.SPEED / GAME.FPS, y: 0 });
  engine.laserCombat.advance();
  expect(worker.health).toBe(workerHealth);
  pilot.position = { x: 0, y: 0 };
  const protectedHealth = pilot.health;
  engine.laserCombat.spawn(raider.id, { x: -20, y: 0 }, { x: LASER.SPEED / GAME.FPS, y: 0 });
  engine.laserCombat.advance();
  expect(pilot.health).toBe(protectedHealth);
});

test('a raider aims and fires through the real authoritative shot path', () => {
  const { engine, pilot, frame, bot } = world();
  const raider = bot('raider');
  pilot.position = { x: 5000, y: 4000 };
  pilot.overlayHold = false;
  delete pilot.spawnProtectionTimer;
  raider.position = { x: 5300, y: 4000 };
  raider.angle = Math.PI;
  delete raider.spawnProtectionTimer;
  // Keep this scenario focused on firing, away from the worker.
  bot('worker').position = { x: 4000, y: 4000 };
  engine.chargedWeapons.request(raider.id, 'start');
  frame(AI_SHIPS.shotIntervalFrames + 20);
  expect(pilot.health).toBe(pilot.maxHealth);
  expect(engine.laserCombat.drainShotSounds()).toEqual([]);
  engine.chargedWeapons.request(raider.id, 'cancel');
  frame(AI_SHIPS.shotIntervalFrames + Math.ceil(300 / (LASER.SPEED / GAME.FPS)) + 20);
  expect(engine.laserCombat.drainShotSounds().map((shot) => shot.ownerId)).toContain(raider.id);
  expect(pilot.health).toBeLessThan(pilot.maxHealth);
});

test('a worker beyond the tether returns cargo and departs before its next-frame replacement', () => {
  const { engine, frame, bot } = world();
  const worker = bot('worker');
  worker.position = { x: 10_000, y: 0 };
  worker.cargo = 37;
  frame();
  expect(engine.getPlayer(worker.id)).toBeUndefined();
  expect(engine.drainDepartedPlayers()).toEqual([worker.id]);
  expect(engine.lootManager.getAll().filter((drop) => drop.points === 37)).toMatchObject([
    { position: { x: 10_000, y: 0 } },
  ]);
  expect(engine.snapshots.state().entities.filter((actor) => actor.botRole === 'worker')).toEqual(
    []
  );
  frame();
  expect(bot('worker').id).not.toBe(worker.id);
  expect(engine.drainDepartedPlayers()).toEqual([]);
});

test('only the fleet can remove an AI ship, so its hold is never silently destroyed', () => {
  const { engine, frame, bot } = world();
  const worker = bot('worker');
  worker.cargo = 37;
  expect(() => engine.removePlayer(worker.id)).toThrow(/only be removed by its fleet/u);
  expect(engine.getPlayer(worker.id)).toBe(worker);
  expect(worker.cargo).toBe(37);
  expect(engine.lootManager.getAll().filter((drop) => drop.points === 37)).toEqual([]);
  frame();
  expect(bot('worker').id).toBe(worker.id);
});

test('bot death respawns outside town, and final human removal spills holds before checkpoint', () => {
  const store = new WorldStore(':memory:');
  cleanup.push(() => store.close());
  const { engine, pilot, bot, frame, restart } = world(store);
  const raider = bot('raider');
  delete raider.spawnProtectionTimer;
  expect(engine.shipDamage.apply(raider.id, 'crew-fire', 1000).isDestroyed).toBe(true);
  frame(SHIP.RESPAWN_DELAY_FRAMES);
  expect(raider.health).toBe(raider.maxHealth);
  expect(raider.respawnTimer).toBeUndefined();
  expect(inBotSanctuary(raider.position)).toBe(false);
  const worker = bot('worker');
  worker.cargo = 42;
  engine.checkpointer.checkpoint();
  const crashRecovery = restart();
  expect(crashRecovery.lootManager.getAll().filter((drop) => drop.points === 42)).toHaveLength(1);
  expect(crashRecovery.snapshots.state().entities).toEqual([]);
  const commits = vi.spyOn(store, 'checkpoint');
  engine.removePlayer(pilot.id);
  expect(engine.pause.paused()).toBe(true);
  // The fleet's nested removals re-enter the pause, which must not checkpoint twice.
  expect(commits).toHaveBeenCalledTimes(1);
  expect(engine.snapshots.state().entities).toEqual([]);
  expect(engine.lootManager.getAll().some((drop) => drop.points === 42)).toBe(true);
  expect(engine.drainDepartedPlayers()).toEqual([worker.id, raider.id]);
  expect(store.loadPilots().some((entry) => entry.id === worker.id)).toBe(false);
  const restored = restart();
  expect(restored.lootManager.getAll().some((drop) => drop.points === 42)).toBe(true);
});

test('world reset discards bot holds and restarts the full inhabited spawn delay', () => {
  const { engine, frame, bot } = world();
  const oldIds = [bot('worker').id, bot('raider').id];
  bot('worker').cargo = 42;
  engine.resetForTesting();
  expect(engine.snapshots.state().entities).toEqual([]);
  expect(engine.lootManager.getAll()).toEqual([]);
  expect(engine.drainDepartedPlayers()).toEqual([]);
  const socket = new RecordingSocket();
  const pilot = engine.addPlayer('new-pilot', 'New pilot', socket, { x: 0, y: 0 });
  assert(engine.pilotSessions.register({ actor: pilot, socket: socket }).ok);
  engine.asteroidField.createFixtures(0);
  frame(AI_SHIPS.spawnDelayFrames - 1);
  expect(engine.snapshots.state().entities.filter((actor) => actor.botRole)).toEqual([]);
  frame();
  const newIds = [bot('worker').id, bot('raider').id];
  expect(newIds.some((id) => oldIds.includes(id))).toBe(false);
});

test('worker hold checkpoints refresh only recovery deadlines on the engine clock and retain them through restart', () => {
  const wall = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
  cleanup.push(() => wall.mockRestore());
  const store = new WorldStore(':memory:');
  cleanup.push(() => store.close());
  const { engine, pilot, bot, clock, elapse, restart } = world(store);
  const worker = bot('worker');
  worker.cargo = 42;
  const checkpointNow = clock.now();
  engine.checkpointer.checkpoint();
  const first = store
    .load()
    .economy?.pointLoot.find((drop) => drop.id === `bot-cargo-${worker.id}`);
  assert(first);
  expect(first).toMatchObject({ points: 42, expiresAt: checkpointNow + 120_000 });

  // Live held cargo has no TTL; a later checkpoint starts a fresh recovery window.
  elapse(120_001);
  wall.mockReturnValue(50_000_000);
  pilot.lastUpdate = clock.now();
  engine.advanceOneFrame(clock.now());
  expect(worker.cargo).toBe(42);
  engine.checkpointer.checkpoint();
  const refreshed = store.load().economy?.pointLoot.find((drop) => drop.id === first.id);
  assert(refreshed);
  expect(refreshed.expiresAt).toBe(first.expiresAt + 120_001);
  expect(refreshed.points).toBe(42);
  wall.mockReturnValue(1);
  elapse(1);
  engine.checkpointer.checkpoint();
  const final = store.load().economy?.pointLoot.find((drop) => drop.id === first.id);
  assert(final);
  expect(final.expiresAt).toBe(refreshed.expiresAt + 1);

  const beforeExpiry = restart(final.expiresAt - 1);
  expect(beforeExpiry.lootManager.getAll().find((drop) => drop.id === final.id)).toMatchObject({
    points: 42,
  });
  expect(beforeExpiry.snapshots.state().entities).toEqual([]);
  const atExpiry = restart(final.expiresAt);
  expect(atExpiry.lootManager.getAll().some((drop) => drop.id === final.id)).toBe(false);
  // Loading does not rebase or rewrite the persisted absolute deadline.
  expect(store.load().economy?.pointLoot.find((drop) => drop.id === final.id)?.expiresAt).toBe(
    final.expiresAt
  );
});

test('decoded snapshots retain distant humans while bot geometry enters and leaves local interest', () => {
  const { engine, socket, bot } = world();
  const worker = bot('worker');
  const farSocket = new RecordingSocket();
  engine.addPlayer('far-human', 'Far human', farSocket, { x: 12_000, y: 0 });
  const broadcaster = new GameStateBroadcaster(engine);
  broadcaster.negotiateSnapshot(socket);
  broadcaster.negotiateSnapshot(farSocket);
  const decoder = new SnapshotDecoder('live');
  function state() {
    broadcaster.broadcastGameState();
    const raw = socket.sent.at(-1);
    assert(raw);
    const result = decoder.readMessage(raw, { acceptSnapshots: true });
    assert(result.kind === 'snapshot', JSON.stringify(result));
    assert(broadcaster.acknowledgeSnapshot(socket, result.metadata.sequence));
    return result.state;
  }
  broadcaster.broadcastPlayerDamaged(worker.id, 'asteroid', 25, 100, false);
  expect(socket.received('playerDamaged')).toEqual([]);
  expect(state().entities.find((entry) => entry.id === worker.id)?.botRole).toBe('worker');
  broadcaster.broadcastPlayerDamaged(worker.id, 'asteroid', 25, 100, false);
  expect(socket.received('playerDamaged')).toHaveLength(1);
  expect(farSocket.received('playerDamaged')).toEqual([]);
  worker.position = { x: 12_000, y: 0 };
  const far = state();
  expect(far.entities.some((entry) => entry.id === worker.id)).toBe(false);
  expect(far.entities.some((entry) => entry.id === 'far-human')).toBe(true);
  broadcaster.broadcastPlayerDamaged(worker.id, 'asteroid', 25, 75, false);
  expect(socket.received('playerDamaged')).toHaveLength(1);
  expect(farSocket.received('playerDamaged')).toHaveLength(1);
  worker.position = { x: 100, y: 100 };
  expect(state().entities.find((entry) => entry.id === worker.id)?.botRole).toBe('worker');
});

test('a dropped human transport stops both bots during reconnect grace and recovers the worker hold', () => {
  const { engine, socket, bot, frame } = world();
  const oldIds = [bot('worker').id, bot('raider').id];
  // A connected actor without an admitted pose session cannot keep a fleet inhabited.
  const pending = engine.addPlayer('pending', 'Pending', new RecordingSocket());
  expect(pending.playerMotion).toBeUndefined();
  bot('worker').cargo = 25;
  expect(engine.pilotSessions.transportClosed(socket)).toBe(true);
  frame();
  expect(engine.snapshots.state().entities.filter((entry) => entry.botRole)).toEqual([]);
  expect(engine.lootManager.getAll().some((drop) => drop.points === 25)).toBe(true);
  expect(engine.drainDepartedPlayers()).toEqual(oldIds);
  frame(AI_SHIPS.spawnDelayFrames);
  expect(engine.snapshots.state().entities.filter((entry) => entry.botRole)).toEqual([]);
});

test('workers leave silk and equipment untouched and raiders collect no cargo', () => {
  const rng = new RNGService(82);
  const entities = new EntityManager(rng);
  const loot = new LootManager(rng, () => Date.now());
  const worker = entities.addBot('worker', 'worker', { x: 800, y: 0 });
  const raider = entities.addBot('raider', 'raider', { x: 800, y: 0 });
  const silk = loot.spawnSilk(worker.position, 0, { x: 0, y: 0 });
  const gear = loot.spawnEquipment(worker.position, 0, 'resource_tap');
  loot.spawnPoints(worker.position, 50);
  expect(loot.collectOverlaps([raider])).toEqual([]);
  expect(raider.cargo).toBe(0);
  const collected = loot.collectOverlaps([worker]);
  expect(collected.map((entry) => entry.loot.kind)).toEqual(['points']);
  expect(worker.cargo).toBe(50);
  expect(loot.get(silk.id)).toBeDefined();
  expect(loot.get(gear.id)).toBeDefined();
});

test('a queued bot-removal snapshot cannot be followed by damage for its old baseline hull', () => {
  const { engine, socket, bot } = world();
  const worker = bot('worker');
  const broadcaster = new GameStateBroadcaster(engine);
  broadcaster.negotiateSnapshot(socket);
  broadcaster.broadcastGameState();
  const decoder = new SnapshotDecoder('live');
  const initial = socket.sent.at(-1);
  assert(initial);
  const applied = decoder.readMessage(initial, { acceptSnapshots: true });
  assert(applied.kind === 'snapshot');
  assert(broadcaster.acknowledgeSnapshot(socket, applied.metadata.sequence));
  const original = socket.send.bind(socket);
  const pending: Array<(error?: Error) => void> = [];
  const delayed = vi.spyOn(socket, 'send').mockImplementation((data, options, callback) => {
    if (typeof options === 'object') {
      throw new Error('No send options expected');
    }
    original(data);
    const done = options ?? callback;
    if (done) {
      pending.push(done);
    }
  });
  try {
    worker.position = { x: 12_000, y: 0 };
    broadcaster.broadcastGameState();
    expect(pending).toHaveLength(1);
    const raw = socket.sent.at(-1);
    assert(raw);
    const removed = decoder.readMessage(raw, { acceptSnapshots: true });
    assert(removed.kind === 'snapshot');
    expect(removed.state.entities.some((row) => row.id === worker.id)).toBe(false);
    broadcaster.broadcastPlayerDamaged(worker.id, 'asteroid', 25, 100, false);
    expect(socket.received('playerDamaged')).toEqual([]);
    for (const done of pending) {
      done();
    }
  } finally {
    delayed.mockRestore();
  }
});
