/* @vitest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, test } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import {
  legacyWorldDigest,
  migrateCooperativeWorld,
} from '../../../server/world/cooperativeSchema';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { AI_SHIPS } from '../../../shared/aiShips';
import { DAMAGE } from '../../../shared/constants/gameplay';
import { COOPERATIVE } from '../../../shared/cooperativeRules';
import { explorationCellAt, isCellExplored } from '../../../shared/exploration';
import { frontierSite } from '../../../shared/frontier';
import { FurnaceField } from '../../../shared/furnaceField';
import { CIVIC_LOTS, TOWN_HEARTH } from '../../../shared/furnaces';
import { litTravelDestinations } from '../../../shared/furnaceTravel';
import { SnapshotDecoder } from '../../../shared/snapshotProtocol';
import { isWithinWorldInterest, WORLD } from '../../../shared/world';
import type { AsteroidData, CooperativeRecord } from '../../../shared-types';
import { decodeSnapshotMessage } from '../../support/decodeSnapshotMessage';
import { RecordingSocket } from '../../support/recordingSocket';
import { parkSatellitePickups } from '../../support/satellitePickups';
import { resolveToolFlights } from '../../support/tool-flight';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0).reverse()) {
    c();
  }
});
function scenario(records: CooperativeRecord[] = [], { activated = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'physical-supply-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'world.sqlite');
  new WorldStore(path).close();
  const db = new DatabaseSync(path);
  migrateCooperativeWorld(db, legacyWorldDigest(db));
  db.exec('UPDATE cooperative_schema SET activated=1');
  db.close();
  const store = new WorldStore(path);
  cleanups.push(() => store.close());
  store.checkpoint(undefined, new Map(), [], undefined, { records, removed: [] });
  if (!activated) {
    // No supported operation saves stock with the campaign off, but the loader accepts
    // that state, and it is the only one where the activation guard decides anything.
    const switchOff = new DatabaseSync(path);
    switchOff.exec('UPDATE cooperative_schema SET activated=0');
    switchOff.close();
  }
  const engine = new GameEngine(
    82,
    new ServerClock({ wallNow: () => 500_000, monotonicNow: () => 0 }),
    new InlineWorldPersistence(store)
  );
  cleanups.push(() => engine.stopGameLoop());
  const socket = new RecordingSocket();
  const pilot = engine.addPlayer('hauler', 'Hauler', socket, { x: 0, y: 0 }, 'hauler');
  const registration = engine.pilotSessions.register({ actor: pilot, socket: socket });
  if (!registration.ok) {
    throw new Error(registration.error);
  }
  pilot.haulerUtility = 'tow_cable';
  return { engine, pilot, store, socket, token: registration.resumeToken };
}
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
    jaggedness: 0,
    rotation: 0,
    angularVelocity: 0,
    vertices: 4,
    offsets: [1, 1, 1, 1],
  };
}

function clearedHive(id: string): Extract<CooperativeRecord, { kind: 'hive' }> {
  const site = frontierSite(id);
  if (!site) {
    throw new Error('Site missing');
  }
  return {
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
}

test('physical ore delivered to Town Square stocks its supply once per consumed rock and preserves payouts', () => {
  const { engine, pilot, store } = scenario();
  const original = pilot.score;
  for (let i = 0; i < 34; i++) {
    const rock = ore(`ore-${i}`);
    engine.asteroidLifecycle.insert(rock);
    pilot.harpoonTargetId = rock.id;
    engine.furnaceDeliveries.advance();
    engine.furnaceDeliveries.advance();
  }
  expect(pilot.score - original).toBe(10_200);
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records).toEqual([
    { kind: 'supply', id: TOWN_HEARTH.id, availableValue: 10_200, nextShipment: 0 },
  ]);
  pilot.position = { x: 0, y: 0 };
  expect(engine.supplyRestoration.withdraw(pilot.id)).toBe(true);
  const supply = engine.asteroidManager.getAsteroid(pilot.harpoonTargetId ?? '');
  expect(supply?.supply?.value).toBe(1_000);
  engine.checkpointer.checkpoint();
  expect(
    [...store.load().sectors.values()].flat().find((rock) => rock.id === supply?.id)?.supply
  ).toEqual({ sourceId: TOWN_HEARTH.id, value: 1_000 });
  pilot.position.x = -100;
  engine.abilities.advance();
  expect(supply?.velocity.x).toBeLessThan(0);

  expect(engine.supplyRestoration.withdraw(pilot.id)).toBe(false);
  if (!supply) {
    throw new Error('Supply missing');
  }
  supply.position = { x: 0, y: 0 };
  engine.furnaceDeliveries.advance();
  expect(engine.asteroidManager.getAsteroid(supply.id)).toBeDefined();
  expect(pilot.score - original).toBe(10_200);
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records).toEqual([
    { kind: 'supply', id: TOWN_HEARTH.id, availableValue: 9_200, nextShipment: 1 },
  ]);
});

test('inward physical supply commissions once, accounts overflow and restores every furnace service without replacing civic IDs', () => {
  const site = frontierSite('frontier:2,0');
  if (!site) {
    throw new Error('Site missing');
  }
  const hive: CooperativeRecord = {
    ...clearedHive(site.id),
    restoredValue: 9500,
    contributors: ['prior-builder'],
  };
  const { engine, pilot, store } = scenario([
    hive,
    { kind: 'supply', id: TOWN_HEARTH.id, availableValue: 500, nextShipment: 0 },
  ]);
  pilot.position = { x: 0, y: 0 };
  expect(engine.supplyRestoration.withdraw(pilot.id)).toBe(true);
  const id = pilot.harpoonTargetId ?? '';
  const rock = engine.asteroidManager.getAsteroid(id);
  if (!rock) {
    throw new Error('Supply missing');
  }
  expect(id).toBe(`supply:${TOWN_HEARTH.id}:0`);
  rock.surveyedBy = ['surveyor', pilot.id, 'prior-builder'];
  pilot.position = { ...site.position };
  engine.advanceOneFrame();
  const atlasCell = explorationCellAt({ x: site.position.x + 900, y: site.position.y });
  if (atlasCell === null) {
    throw new Error('Commissioning atlas cell is outside the world');
  }
  expect(isCellExplored(engine.snapshots.wholeWorld().exploration ?? [], atlasCell)).toBe(false);
  rock.position = { ...site.position };
  rock.velocity = { x: 0, y: 0 };
  pilot.harpoonTargetId = id;
  engine.advanceOneFrame();
  expect(engine.asteroidManager.getAsteroid(id)).toBeUndefined();
  engine.furnaceDeliveries.advance();
  expect(engine.asteroidManager.getAsteroid(id)).toBeUndefined();
  const state = engine.snapshots.wholeWorld();
  expect(state.campaign?.commissioned).toEqual([site.id]);
  expect(isCellExplored(state.exploration ?? [], explorationCellAt(site.position) ?? -1)).toBe(
    true
  );
  expect(isCellExplored(state.exploration ?? [], atlasCell)).toBe(true);
  engine.checkpointer.checkpoint();
  const rows = store.load().cooperative?.records;
  expect(rows).toContainEqual(
    expect.objectContaining({
      kind: 'hive',
      restoredValue: COOPERATIVE.restoreValue,
      contributors: ['prior-builder', pilot.id, 'surveyor'],
      commissionedAt: 500_000,
    })
  );
  expect(rows).toContainEqual({
    kind: 'supply',
    id: site.id,
    availableValue: 400,
    nextShipment: 0,
  });
  expect(rows).toContainEqual({
    kind: 'supply',
    id: TOWN_HEARTH.id,
    availableValue: 0,
    nextShipment: 1,
  });
  const field = new FurnaceField();
  field.replaceFrontier(state.campaign?.commissioned ?? []);
  field.replaceLit(CIVIC_LOTS.map((lot) => ({ id: lot.id, builderName: 'Crew' })));
  expect(field.litModules()).toHaveLength(42);
  expect(field.intakeAt(site.position)?.id).toBe(site.id);
  expect(field.nearest(site.position).id).toBe(site.id);
  const localOre = ore('local-frontier-ore');
  localOre.position = { ...site.position };
  engine.asteroidLifecycle.insert(localOre);
  pilot.harpoonTargetId = localOre.id;
  const beforeLocalReward = pilot.score;
  engine.furnaceDeliveries.advance();
  expect(engine.asteroidManager.getAsteroid(localOre.id)).toBeUndefined();
  expect(pilot.score).toBe(beforeLocalReward + 300);
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records).toContainEqual({
    kind: 'supply',
    id: site.id,
    availableValue: 700,
    nextShipment: 0,
  });
  pilot.position = { ...site.position };
  expect(engine.furnaceTravel.start(pilot.id, TOWN_HEARTH.id)).toBeUndefined();
  expect(pilot.furnaceTransit).toMatchObject({ sourceId: site.id, destinationId: TOWN_HEARTH.id });
  expect(litTravelDestinations(TOWN_HEARTH.id, field).some((f) => f.id === site.id)).toBe(true);

  engine.stopGameLoop();
  const restarted = new GameEngine(
    82,
    new ServerClock({ wallNow: () => 500_001, monotonicNow: () => 0 }),
    new InlineWorldPersistence(store)
  );
  cleanups.push(() => restarted.stopGameLoop());
  expect(restarted.snapshots.wholeWorld().campaign?.commissioned).toEqual([site.id]);
  expect(restarted.snapshots.wholeWorld().mapAssets).toContainEqual({
    id: site.id,
    kind: 'furnace',
    name: site.name,
    position: site.position,
  });
  const returning = restarted.addPlayer(
    'returning',
    'Returning',
    new RecordingSocket(),
    { ...site.position },
    'hauler'
  );
  returning.haulerUtility = 'tow_cable';
  const resumedOre = ore('restarted-frontier-ore');
  resumedOre.position = { ...site.position };
  restarted.asteroidLifecycle.insert(resumedOre);
  returning.harpoonTargetId = resumedOre.id;
  restarted.furnaceDeliveries.advance();
  expect(restarted.asteroidManager.getAsteroid(resumedOre.id)).toBeUndefined();
  expect(returning.score).toBe(300);
  restarted.prepareDiagnosticWorld('traversal');
  expect(restarted.snapshots.wholeWorld().campaign?.commissioned).toEqual([site.id]);
  expect(restarted.snapshots.wholeWorld().mapAssets.some((asset) => asset.id === site.id)).toBe(
    true
  );
  restarted.resetForTesting();
  expect(restarted.snapshots.wholeWorld().campaign).toBeUndefined();
  expect(restarted.snapshots.wholeWorld().mapAssets.some((asset) => asset.id === site.id)).toBe(
    false
  );
  const freshPilot = restarted.addPlayer(
    'fresh',
    'Fresh',
    new RecordingSocket(),
    { ...site.position },
    'hauler'
  );
  freshPilot.haulerUtility = 'tow_cable';
  const resetOre = ore('reset-frontier-ore');
  resetOre.position = { ...site.position };
  restarted.asteroidLifecycle.insert(resetOre);
  freshPilot.harpoonTargetId = resetOre.id;
  restarted.furnaceDeliveries.advance();
  expect(restarted.asteroidManager.getAsteroid(resetOre.id)).toBeDefined();
  expect(freshPilot.score).toBe(0);
});

test('physical supply rejects dark, equal-radius, inward and same-site sources without consuming cargo', () => {
  const destination = clearedHive('frontier:3,0');
  const commissioned = ['frontier:0,3', 'frontier:3,1'].map((id) => ({
    ...clearedHive(id),
    restoredValue: COOPERATIVE.restoreValue,
    commissionedAt: 1,
  }));
  const { engine, pilot, store } = scenario([destination, ...commissioned]);
  pilot.position = { ...destination.position };
  engine.advanceOneFrame();
  const beforeScore = pilot.score;
  for (const [index, sourceId] of [
    destination.id,
    'frontier:0,3',
    'frontier:3,1',
    'frontier:2,0',
  ].entries()) {
    const rock = ore(`refused-supply-${index}`);
    rock.position = { ...destination.position };
    rock.ore = null;
    rock.supply = { sourceId, value: 100 };
    engine.asteroidLifecycle.insert(rock);
    pilot.harpoonTargetId = rock.id;
    engine.furnaceDeliveries.advance();
    expect(engine.asteroidManager.getAsteroid(rock.id)?.supply).toEqual({ sourceId, value: 100 });
    expect(pilot.harpoonTargetId).toBe(rock.id);
    expect(engine.furnaceDeliveries.drainDeliveries()).toEqual([]);
  }
  expect(pilot.score).toBe(beforeScore);
  expect(engine.snapshots.wholeWorld().campaign?.commissioned).toEqual(
    commissioned.map((h) => h.id)
  );
  const valid = ore('outward-town-supply');
  valid.position = { ...destination.position };
  valid.ore = null;
  valid.supply = { sourceId: TOWN_HEARTH.id, value: 100 };
  engine.asteroidLifecycle.insert(valid);
  pilot.harpoonTargetId = valid.id;
  engine.furnaceDeliveries.advance();
  expect(engine.asteroidManager.getAsteroid(valid.id)).toBeUndefined();
  expect(pilot.score).toBe(beforeScore);
  engine.checkpointer.checkpoint();
  expect(store.load().cooperative?.records).toContainEqual({
    ...destination,
    restoredValue: 100,
    contributors: [pilot.id],
  });
});

test('only the pilot’s own socket draws a supply shipment, and never mid-ride', () => {
  const { engine, pilot, socket } = scenario([
    { kind: 'supply', id: TOWN_HEARTH.id, availableValue: 500, nextShipment: 0 },
  ]);
  const impostorSocket = new RecordingSocket();
  const impostor = engine.addPlayer(
    'impostor',
    'Impostor',
    impostorSocket,
    { x: 0, y: 0 },
    'hauler'
  );
  engine.pilotSessions.register({ actor: impostor, socket: impostorSocket });
  impostor.haulerUtility = 'tow_cable';
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  const withdraw = { type: 'crewAction', id: pilot.id, data: { kind: 'withdraw-supply' } };
  const shipment = `supply:${TOWN_HEARTH.id}:0`;
  handler.handleMessage(withdraw, impostorSocket);
  expect(engine.asteroidManager.getAsteroid(shipment)).toBeUndefined();
  expect(pilot.harpoonTargetId).toBeNull();
  expect(impostor.harpoonTargetId).toBeNull();

  // A real ride also holds the hull, which refuses on its own; arrange the ride alone.
  pilot.furnaceTransit = {
    sourceId: TOWN_HEARTH.id,
    destinationId: 'street-1-0',
    startedAt: engine.getServerTime(),
    durationMs: 3_000,
  };
  handler.handleMessage(withdraw, socket);
  expect(engine.asteroidManager.getAsteroid(shipment)).toBeUndefined();
  expect(pilot.harpoonTargetId).toBeNull();
  pilot.furnaceTransit = null;
  handler.handleMessage(withdraw, socket);
  expect(pilot.harpoonTargetId).toBe(shipment);
  expect(engine.asteroidManager.getAsteroid(shipment)?.supply?.sourceId).toBe(TOWN_HEARTH.id);
});

test('a switched-off campaign sends no supply shipment', () => {
  const stock = {
    kind: 'supply',
    id: TOWN_HEARTH.id,
    availableValue: 500,
    nextShipment: 0,
  } as const;
  const { engine, pilot, socket } = scenario([stock], { activated: false });
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  handler.handleMessage(
    { type: 'crewAction', id: pilot.id, data: { kind: 'withdraw-supply' } },
    socket
  );
  expect(engine.asteroidManager.getAsteroid(`supply:${TOWN_HEARTH.id}:0`)).toBeUndefined();
  expect(pilot.harpoonTargetId).toBeNull();
});

test('a pilot in reconnect grace draws no supply until the session resumes', () => {
  const { engine, pilot, socket, token } = scenario([
    { kind: 'supply', id: TOWN_HEARTH.id, availableValue: 500, nextShipment: 0 },
  ]);
  const shipment = `supply:${TOWN_HEARTH.id}:0`;
  engine.pilotSessions.transportClosed(socket);
  expect(engine.getPlayer(pilot.id)).toBe(pilot);
  expect(engine.supplyRestoration.withdraw(pilot.id)).toBe(false);
  expect(engine.asteroidManager.getAsteroid(shipment)).toBeUndefined();
  const resumed = engine.pilotSessions.resume({ token, socket: new RecordingSocket() });
  expect(resumed.ok).toBe(true);
  expect(engine.supplyRestoration.withdraw(pilot.id)).toBe(true);
  expect(pilot.harpoonTargetId).toBe(shipment);
});

test('a launched Tow Cable pins the queen and real swept laser contact damages her shielded body', () => {
  const { engine, pilot } = scenario();
  const site = frontierSite('frontier:2,0');
  if (!site) {
    throw new Error('Site missing');
  }
  pilot.position = { x: site.position.x + 150, y: site.position.y };
  pilot.angle = Math.PI;
  engine.advanceOneFrame();
  for (const rock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
  parkSatellitePickups(engine.satellitePickupManager);
  const before = engine.snapshots.wholeWorld().campaign?.hives.find((h) => h.id === site.id);
  expect(before?.queenHealth).toBe(500);
  const shot = engine.laserCombat.spawn(
    pilot.id,
    { x: site.position.x + 60, y: site.position.y },
    { x: -5, y: 0 }
  );
  if (!shot) {
    throw new Error('Shot missing');
  }
  engine.laserCombat.resolveSpawned(shot.id);
  expect(
    engine.snapshots.wholeWorld().campaign?.hives.find((h) => h.id === site.id)?.queenHealth
  ).toBe(500);
  expect(engine.abilities.use(pilot.id)).toBe(true);
  resolveToolFlights(engine);
  expect(pilot.harpoonTargetId).toBe(site.id);
  engine.advanceOneFrame();
  expect(
    engine.snapshots.wholeWorld().campaign?.hives.find((h) => h.id === site.id)?.shieldOpen
  ).toBe(true);
  const exposed = engine.laserCombat.spawn(
    pilot.id,
    { x: site.position.x + 60, y: site.position.y },
    { x: -5, y: 0 }
  );
  if (!exposed) {
    throw new Error('Shot missing');
  }
  engine.laserCombat.resolveSpawned(exposed.id);
  expect(
    engine.snapshots.wholeWorld().campaign?.hives.find((h) => h.id === site.id)?.queenHealth
  ).toBe(500 - DAMAGE.LASER_HIT);
});

test('a supply depot reaches a pilot’s chart through a human pilot’s own radar circle, never an AI worker’s', () => {
  const { engine, pilot, socket } = scenario([
    { kind: 'supply', id: TOWN_HEARTH.id, availableValue: 500, nextShipment: 0 },
  ]);
  for (let frame = 0; frame < AI_SHIPS.spawnDelayFrames; frame++) {
    engine.advanceOneFrame();
  }
  const workerRow = engine.snapshots.state().entities.find((entry) => entry.botRole === 'worker');
  const worker = workerRow ? engine.getPlayer(workerRow.id) : undefined;
  if (!worker) {
    throw new Error('Missing AI worker');
  }
  // Each look is a fresh join's keyframe, so it shows the pilot's whole chart.
  const chartedSupplies = () => {
    const broadcaster = new GameStateBroadcaster(engine);
    broadcaster.negotiateSnapshot(socket);
    const sent = socket.sent.length;
    broadcaster.broadcastGameState();
    const text = socket.sent.slice(sent).find((raw) => JSON.parse(raw).type === 'snapshot');
    if (!text) {
      throw new Error('Missing broadcast snapshot');
    }
    return decodeSnapshotMessage(new SnapshotDecoder('live'), text).campaign?.supplies;
  };
  // The AI worker idles on Town Square. The depot sits in a corner of the
  // pilot's interest square, which the broadcaster would pass, but outside the
  // pilot's own radar circle.
  worker.position = { x: 40, y: 0 };
  pilot.position = { x: 2_500, y: 2_500 };
  expect(isWithinWorldInterest(TOWN_HEARTH.position, pilot.position)).toBe(true);
  expect(Math.hypot(pilot.position.x, pilot.position.y)).toBeGreaterThan(WORLD.interestRadius);
  expect(chartedSupplies()).toEqual([]);
  // Once the pilot's own circle reaches the depot, it is charted with its stock.
  pilot.position = { x: 1_900, y: 1_900 };
  expect(Math.hypot(pilot.position.x, pilot.position.y)).toBeLessThan(WORLD.interestRadius);
  expect(chartedSupplies()).toEqual([{ id: TOWN_HEARTH.id, value: 500 }]);
});

test('actual hive state reaches only nearby snapshot recipients and carries shield and damage changes', () => {
  const { engine, pilot, socket } = scenario();
  const near = frontierSite('frontier:2,0'),
    far = frontierSite('frontier:-3,0');
  if (!near || !far) {
    throw new Error('Missing frontier sites');
  }
  pilot.position = { x: near.position.x + 150, y: near.position.y };
  pilot.angle = Math.PI;
  const remoteSocket = new RecordingSocket();
  const remote = engine.addPlayer(
    'remote',
    'Remote',
    remoteSocket,
    { x: far.position.x + 150, y: far.position.y },
    'scout'
  );
  engine.pilotSessions.register({ actor: remote, socket: remoteSocket });
  remote.position = { x: far.position.x + 150, y: far.position.y };
  engine.advanceOneFrame();
  for (const rock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
  parkSatellitePickups(engine.satellitePickupManager);
  expect(engine.snapshots.state().campaign?.hives.map((hive) => hive.id)).toEqual(
    expect.arrayContaining([near.id, far.id])
  );
  const broadcaster = new GameStateBroadcaster(engine);
  broadcaster.negotiateSnapshot(socket);
  broadcaster.negotiateSnapshot(remoteSocket);
  const nearDecoder = new SnapshotDecoder('live'),
    farDecoder = new SnapshotDecoder('live');
  const hives = (recipient: RecordingSocket, decoder: SnapshotDecoder) => {
    const text = recipient.sent.filter((raw) => JSON.parse(raw).type === 'snapshot').at(-1);
    if (!text) {
      throw new Error('Missing broadcast snapshot');
    }
    return decodeSnapshotMessage(decoder, text).campaign?.hives;
  };
  broadcaster.broadcastGameState();
  expect(hives(socket, nearDecoder)).toEqual([
    expect.objectContaining({ id: near.id, queenHealth: 500, shieldOpen: false }),
  ]);
  expect(hives(remoteSocket, farDecoder)).toEqual([
    expect.objectContaining({ id: far.id, queenHealth: 500, shieldOpen: false }),
  ]);
  expect(engine.abilities.use(pilot.id)).toBe(true);
  resolveToolFlights(engine);
  expect(pilot.harpoonTargetId).toBe(near.id);
  engine.advanceOneFrame();
  const shot = engine.laserCombat.spawn(
    pilot.id,
    { x: near.position.x + 60, y: near.position.y },
    { x: -5, y: 0 }
  );
  if (!shot) {
    throw new Error('Missing shot');
  }
  engine.laserCombat.resolveSpawned(shot.id);
  broadcaster.broadcastGameState();
  expect(hives(socket, nearDecoder)).toEqual([
    expect.objectContaining({ id: near.id, queenHealth: 500 - DAMAGE.LASER_HIT, shieldOpen: true }),
  ]);
  expect(hives(remoteSocket, farDecoder)).toEqual([
    expect.objectContaining({ id: far.id, queenHealth: 500, shieldOpen: false }),
  ]);
});
