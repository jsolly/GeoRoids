/* @vitest-environment node */
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { TerrainSpiderManager } from '../../../server/core/TerrainSpiderManager';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { furnaceHeading, tickAsteroidBoost } from '../../../shared/asteroidBoost';
import { FURNACE_BUILD, FurnaceField } from '../../../shared/furnaceField';
import {
  civicLot,
  civicModuleName,
  furnaceReward,
  TOWN_HEARTH,
  TOWN_SPAWN_RADIUS,
  validCivicModules,
} from '../../../shared/furnaces';
import { validateSnapshotDto } from '../../../shared/snapshotDto';
import { SPIDER } from '../../../shared/terrainSpider';
import { WORLD } from '../../../shared/world';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import { parkSatellitePickups } from '../../support/satellitePickups';
import { spiderAdvanceFixture } from '../../support/spiderAdvanceFixture';

const eastFurnace = civicLot('street-1-0');
const secondRingFurnace = civicLot('street-2-0');
if (!eastFurnace || !secondRingFurnace) {
  throw new Error('Missing furnace lots');
}
const furnace = eastFurnace;
const child = secondRingFurnace;

function cargo(id: string, position: { x: number; y: number }): AsteroidData {
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size: 25,
    material: 'metal',
    health: 75,
    maxHealth: 75,
    rotation: 0,
    angularVelocity: 0,
    jaggedness: 0.2,
    offsets: [1, 1, 1, 1],
    vertices: 4,
  };
}

function addScout(engine: GameEngine, id = 'scout', socket = new RecordingSocket()) {
  const actor = engine.addPlayer(id, id, socket, { ...furnace.position }, 'scout');
  actor.position = { ...furnace.position };
  const pilot = engine.pilotSessions.register({ actor: actor, socket: socket });
  assert(pilot.ok);
  actor.abilityCooldownFrames = 0;
  return { actor, socket, token: pilot.resumeToken };
}

function clearRocks(engine: GameEngine): void {
  for (const rock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
}

test('a fresh flight stands on the town ring even when another pilot is far away', () => {
  const engine = new GameEngine(42);
  engine.addPlayer('far', 'Far', new RecordingSocket(), { x: 20_000, y: 12_000 }, 'hauler');
  const fresh = engine.addPlayer('new', 'New', new RecordingSocket());
  expect(Math.hypot(fresh.position.x, fresh.position.y)).toBeCloseTo(TOWN_SPAWN_RADIUS, 5);
});

test('a furnace delivery pays each contributor', () => {
  const engine = new GameEngine(42);
  const hauler = engine.addPlayer(
    'hauler',
    'Hauler',
    new RecordingSocket(),
    { x: 0, y: 0 },
    'hauler'
  );
  const scout = addScout(engine);
  clearRocks(engine);
  const rock = cargo('shared', { x: 0, y: 0 });
  rock.boost = { phase: 'burning', ownerId: hauler.id, angle: 0 };
  rock.surveyedBy = [scout.actor.id, 'offline'];
  engine.asteroidLifecycle.insert(rock);
  engine.furnaceDeliveries.advance();
  const reward = furnaceReward(rock);
  expect(hauler.score).toBe(reward);
  expect(scout.actor.score).toBe(reward);
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([]);
  engine.furnaceDeliveries.advance();
  expect(engine.furnaceDeliveries.drainDeliveries()).toHaveLength(1);
  expect(hauler.score).toBe(reward);
});

test('a Scout builds only the furnace foundation they are standing in and pays with their own score', () => {
  const engine = new GameEngine(42);
  const scout = addScout(engine);
  const bystander = engine.addPlayer(
    'rich',
    'Rich',
    new RecordingSocket(),
    { x: 10, y: 10 },
    'hauler'
  );
  bystander.score = furnace.cost * 2;
  expect(engine.abilities.use(scout.actor.id)).toBe(false);
  expect(engine.civicTransactions.buildIssue(scout.actor.id)).toBe(
    `You need ${furnace.cost} more points to build this furnace`
  );
  expect(scout.actor.score).toBe(0);
  expect(scout.actor.abilityCooldownFrames).toBe(0);
  scout.actor.score = furnace.cost;
  // Past the 85-unit grate and its 120-unit reach (206 from center): E is an ordinary scan.
  scout.actor.position = { x: furnace.position.x + 206, y: furnace.position.y };
  expect(engine.abilities.use(scout.actor.id)).toBe(true);
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([]);
  expect(engine.civicTransactions.buildIssue(scout.actor.id)).toBe(FURNACE_BUILD.ISSUE.STAND);
  expect(scout.actor.score).toBe(furnace.cost);
  scout.actor.abilityCooldownFrames = 0;
  scout.actor.position = { ...child.position };
  expect(engine.civicTransactions.buildIssue(scout.actor.id)).toBe(`Light ${furnace.name} first`);
  // Off the grate but inside its reach (60 past the 85-unit rim), the Scout still builds.
  scout.actor.position = { x: furnace.position.x + 145, y: furnace.position.y };
  expect(engine.abilities.use(scout.actor.id)).toBe(true);
  const builtName = civicModuleName('scout', furnace.name);
  expect(engine.civicTransactions.buildNotice()).toBe(`${builtName} is burning`);
  expect(scout.actor.score).toBe(0);
  expect(bystander.score).toBe(furnace.cost * 2);
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([
    { id: furnace.id, builderName: 'scout', builderId: 'scout' },
  ]);
  expect(engine.snapshots.wholeWorld().mapAssets).toContainEqual({
    id: `furnace:${furnace.id}`,
    name: builtName,
    kind: 'furnace',
    position: furnace.position,
  });
  expect(scout.actor.abilityCooldownFrames).toBe(0);
  scout.actor.abilityCooldownFrames = 0;
  // Lit lot: E returns to Mineral Scan; Build is no longer offered here.
  expect(engine.civicTransactions.buildIssue(scout.actor.id)).toBe(FURNACE_BUILD.ISSUE.LIT);
  expect(engine.abilities.use(scout.actor.id)).toBe(true);
  expect(scout.actor.abilityActiveFrames).toBeGreaterThan(0);
  expect(scout.actor.score).toBe(0);
  validateSnapshotDto({ ...engine.snapshots.wholeWorld(), playerProjectiles: [] });
});

test('a dead ship and the wrong kit spend neither score nor a furnace', () => {
  const engine = new GameEngine(42);
  const { actor } = addScout(engine);
  actor.score = furnace.cost;
  actor.health = 0;
  expect(engine.abilities.use(actor.id)).toBe(false);
  expect(engine.civicTransactions.buildIssue(actor.id)).toBe(FURNACE_BUILD.ISSUE.READY);
  const hauler = engine.addPlayer('hauler', 'Hauler', new RecordingSocket(), undefined, 'hauler');
  hauler.position = { ...furnace.position };
  hauler.score = furnace.cost;
  hauler.abilityCooldownFrames = 0;
  engine.abilities.use(hauler.id);
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([]);
  expect(hauler.score).toBe(furnace.cost);
  expect(actor.score).toBe(furnace.cost);
  expect(engine.abilities.setScoutUtility(hauler.id, 'mineral_scan')).toBe(false);
});

test('a named furnace and the builder leftover score survive a SQLite restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'town-raise-'));
  const path = join(directory, 'world.sqlite');
  const firstStore = new WorldStore(path);
  try {
    const engine = new GameEngine(42, undefined, new InlineWorldPersistence(firstStore));
    const { actor, token } = addScout(engine);
    const leftover = 40;
    actor.score = furnace.cost + leftover;
    expect(engine.abilities.use(actor.id)).toBe(true);
    const lit = engine.snapshots.wholeWorld().civicModules;
    expect(actor.score).toBe(leftover);
    expect(lit).toEqual([{ id: furnace.id, builderName: 'scout', builderId: 'scout' }]);
    engine.removePlayer(actor.id);
    expect(firstStore.loadWorld()?.civicModules).toEqual(lit);
    firstStore.close();
    const secondStore = new WorldStore(path);
    try {
      const restarted = new GameEngine(99, undefined, new InlineWorldPersistence(secondStore));
      const resumed = restarted.pilotSessions.resume({
        token: token,
        socket: new RecordingSocket(),
        requestedKit: 'scout',
        requestedName: 'New name',
      });
      assert(resumed.ok);
      expect(resumed.actor.score).toBe(leftover);
      expect(restarted.snapshots.wholeWorld().civicModules).toEqual(lit);
      expect(restarted.snapshots.wholeWorld().mapAssets).toContainEqual(
        expect.objectContaining({
          id: `furnace:${furnace.id}`,
          name: civicModuleName('scout', furnace.name),
        })
      );
      resumed.actor.position = { ...furnace.position };
      resumed.actor.abilityCooldownFrames = 0;
      expect(restarted.civicTransactions.buildIssue(resumed.actor.id)).toBe(
        FURNACE_BUILD.ISSUE.LIT
      );
      expect(restarted.abilities.use(resumed.actor.id)).toBe(true);
      expect(resumed.actor.score).toBe(leftover);
    } finally {
      secondStore.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('an obsolete personal-furnace save does not restore hearths, and a broken module list fails startup', () => {
  const directory = mkdtempSync(join(tmpdir(), 'town-legacy-'));
  const path = join(directory, 'world.sqlite');
  const store = new WorldStore(path);
  try {
    const now = Date.now();
    store.checkpoint(
      {
        seed: 42,
        startedAt: now,
        generation: WORLD.generation,
        exploration: [],
      },
      new Map(),
      []
    );
    store.close();
    const db = new DatabaseSync(path);
    const row = db.prepare('SELECT json FROM world WHERE id=1').get() as { json: string };
    const saved = JSON.parse(row.json) as {
      builtFurnaces?: unknown;
      townCredit?: number;
      civicModules?: unknown;
    };
    saved.builtFurnaces = [
      {
        id: 'built:pilot:1',
        ownerId: 'pilot',
        name: 'Yard',
        radius: 85,
        position: { x: 2200, y: 2200 },
      },
    ];
    saved.townCredit = -1;
    db.prepare('UPDATE world SET json=? WHERE id=1').run(JSON.stringify(saved));
    db.close();
    const loaded = new WorldStore(path);
    try {
      expect(loaded.loadWorld()?.civicModules).toEqual([]);
      const engine = new GameEngine(42, undefined, new InlineWorldPersistence(loaded));
      expect(engine.snapshots.wholeWorld().civicModules).toEqual([]);
      expect(engine.civicTransactions.buildNotice()).toBe('');
      engine.checkpointer.checkpoint();
      const rewrittenDb = new DatabaseSync(path);
      const rewritten = rewrittenDb.prepare('SELECT json FROM world WHERE id=1').get() as {
        json: string;
      };
      rewrittenDb.close();
      const next = JSON.parse(rewritten.json) as { townCredit?: unknown; civicModules?: unknown };
      expect(next).not.toHaveProperty('townCredit');
      expect(next.civicModules).toEqual([]);
    } finally {
      loaded.close();
    }
    const childOnly = new DatabaseSync(path);
    saved.civicModules = [{ id: child.id, builderName: 'Ada' }];
    childOnly.prepare('UPDATE world SET json=? WHERE id=1').run(JSON.stringify(saved));
    childOnly.close();
    const orphan = new WorldStore(path);
    expect(() => orphan.loadWorld()).toThrow(/furnaces/iu);
    orphan.close();
    const rudeName = new DatabaseSync(path);
    saved.civicModules = [{ id: furnace.id, builderName: 'Ada!' }];
    rudeName.prepare('UPDATE world SET json=? WHERE id=1').run(JSON.stringify(saved));
    rudeName.close();
    const rejected = new WorldStore(path);
    expect(() => rejected.loadWorld()).toThrow(/furnaces/iu);
    rejected.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('boost guidance prefers a lit furnace over the square, and dark lots are not hearths', () => {
  const field = new FurnaceField();
  expect(field.litModules()).toEqual([]);
  expect(validCivicModules(field.litModules())).toBe(true);
  field.light(furnace.id, 'Ada');
  const first = field.litModules();
  field.replaceLit(first.map((module) => ({ ...module })));
  expect(field.litModules()).toBe(first);
  expect(field.displayName(furnace.id)).toBe(civicModuleName('Ada', furnace.name));
  expect(field.nearby(furnace.position, 1).find((site) => site.id === furnace.id)?.name).toBe(
    civicModuleName('Ada', furnace.name)
  );
  const rock = cargo('guided', { x: furnace.position.x + 100, y: furnace.position.y });
  rock.boost = { phase: 'burning', ownerId: 'pilot', angle: 0 };
  expect(Math.abs(furnaceHeading(rock.position, field))).toBeCloseTo(Math.PI);
  tickAsteroidBoost(rock, rock.size, field);
  expect(rock.velocity.x).toBeLessThan(0);
  expect(new FurnaceField().nearby(furnace.position, furnace.radius)).toEqual([]);
  expect(field.nearby(furnace.position, 1).some((site) => site.id === furnace.id)).toBe(true);
});

test('a Scout beside the grate scans instead of being told a build failed', () => {
  const engine = new GameEngine(42);
  const socket = new RecordingSocket();
  const scout = addScout(engine, 'scout', socket);
  scout.actor.score = furnace.cost;
  scout.actor.position = { x: furnace.position.x + 206, y: furnace.position.y };
  const broadcaster = new GameStateBroadcaster(engine);
  const handler = new MessageHandler(engine, broadcaster);
  handler.handleMessage({ type: 'useAbility', id: scout.actor.id }, socket);
  expect(socket.received('furnaceBuildResult')).toEqual([]);
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([]);
  expect(scout.actor.score).toBe(furnace.cost);
  expect(scout.actor.abilityCooldownFrames).toBeGreaterThan(0);
  broadcaster.stopPeriodicBroadcast();
});

test('a raised furnace toasts the Scout with the lot name', () => {
  const engine = new GameEngine(42);
  const socket = new RecordingSocket();
  const scout = addScout(engine, 'scout', socket);
  scout.actor.score = furnace.cost;
  const broadcaster = new GameStateBroadcaster(engine);
  broadcaster.negotiateSnapshot(socket);
  const handler = new MessageHandler(engine, broadcaster);
  handler.handleMessage({ type: 'useAbility', id: scout.actor.id }, socket);
  expect(socket.lastReceived('furnaceBuildResult')?.data).toBe(
    `${civicModuleName('scout', furnace.name)} is burning`
  );
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([
    { id: furnace.id, builderName: 'scout', builderId: 'scout' },
  ]);
  expect(socket.inbox.map((message) => message.type)).toEqual([
    'furnaceBuildResult',
    'abilityUsed',
    'snapshot',
  ]);
  broadcaster.stopPeriodicBroadcast();
});

test('a lit furnace matches Town Square for spider occupancy', () => {
  const field = new FurnaceField();
  field.light(furnace.id);
  const cases = [
    { manager: new TerrainSpiderManager(() => 0.5), origin: TOWN_HEARTH.position },
    { manager: new TerrainSpiderManager(() => 0.5, field), origin: furnace.position },
  ];
  for (const { manager, origin } of cases) {
    const inside = manager.spawnSpider({ x: origin.x + 80, y: origin.y });
    assert(inside);
    const witness = {
      id: 'witness',
      position: { x: origin.x + 2_000, y: origin.y },
      health: 100,
      exploding: false,
      radius: 0,
    };
    manager.advance(spiderAdvanceFixture({ players: [witness], nowFrame: 1 }));
    const retreating = manager.snapshot().spiders.find((body) => body.id === inside.id);
    expect(retreating?.health).toBe(inside.health);
    expect(retreating?.position.x).toBeGreaterThan(inside.position.x);
    const hunter = manager.spawnSpider({
      x:
        origin.x +
        Math.max(SPIDER.STARTER_SAFE_RADIUS, SPIDER.FURNACE_SAFE_RADIUS) +
        SPIDER.HIT_RADIUS +
        50,
      y: origin.y,
    });
    assert(hunter);
    const sheltered = {
      id: 'sheltered',
      position: { x: origin.x + 40, y: origin.y },
      health: 100,
      exploding: false,
      radius: 0,
    };
    manager.advance(spiderAdvanceFixture({ players: [sheltered], nowFrame: 2 }));
    expect(manager.snapshot().spiders.find((body) => body.id === hunter.id)?.targetId).toBeNull();
  }
});

test('construction keeps nest guards attached to their home', () => {
  const engine = new GameEngine(42);
  const { actor } = addScout(engine);
  engine.prepareDiagnosticWorld('traversal');
  clearRocks(engine);
  parkSatellitePickups(engine.satellitePickupManager);
  actor.position = { x: furnace.position.x + 2000, y: furnace.position.y };
  engine.asteroidLifecycle.insert(cargo('nest-ore', furnace.position));
  engine.advanceCombatFrame();
  const guards = engine.spiderField.snapshot().spiders;
  expect(guards).toHaveLength(10);
  expect(engine.spiderField.snapshot().nests).toHaveLength(1);
  actor.position = { ...furnace.position };
  actor.score = furnace.cost;
  actor.abilityCooldownFrames = 300;
  engine.advanceCombatFrame();
  const health = actor.health;
  expect(engine.civicTransactions.buildIssue(actor.id)).toBeUndefined();
  expect(engine.abilities.use(actor.id)).toBe(true);
  engine.advanceCombatFrame();
  const manager = engine.spiderManager;
  expect(guards.every(({ id }) => manager.getBody(id)?.territory.kind === 'guard')).toBe(true);
  expect(engine.spiderField.snapshot().nests).toHaveLength(1);
  const repelled = engine.spiderField.snapshot().spiders;
  expect(repelled.map(({ id }) => id)).toEqual(guards.map(({ id }) => id));
  expect(repelled.every(({ targetId }) => targetId === null)).toBe(true);
  for (let frame = 0; frame < 60; frame++) {
    engine.advanceCombatFrame();
  }
  actor.position = { x: furnace.position.x + 2000, y: furnace.position.y };
  manager.suspend();
  expect(manager.snapshot().spiders).toEqual([]);
  for (let frame = 0; frame < 60; frame++) {
    engine.advanceCombatFrame();
  }
  const fled = engine.spiderField.snapshot().spiders;
  expect(fled).toHaveLength(10);
  expect(engine.spiderField.snapshot().nests).toHaveLength(1);
  expect(guards.every(({ id }) => manager.getBody(id)?.territory.kind === 'guard')).toBe(true);
  expect(actor.health).toBeGreaterThanOrEqual(health);
  for (const before of guards) {
    const after = fled.find(({ id }) => id === before.id);
    assert(after);
    expect(after.health).toBe(before.health);
    expect(
      Math.hypot(after.position.x - furnace.position.x, after.position.y - furnace.position.y)
    ).toBeGreaterThan(
      Math.hypot(before.position.x - furnace.position.x, before.position.y - furnace.position.y)
    );
  }
});

test('the last successful furnace notice survives a failed build, pauses and world resets', () => {
  const engine = new GameEngine(42);
  const { actor } = addScout(engine);
  actor.score = furnace.cost;
  expect(engine.abilities.use(actor.id)).toBe(true);
  const notice = `${civicModuleName('scout', furnace.name)} is burning`;
  expect(engine.civicTransactions.buildNotice()).toBe(notice);
  actor.position = { ...child.position };
  expect(engine.abilities.use(actor.id)).toBe(false);
  expect(engine.civicTransactions.buildIssue(actor.id)).toBe(
    `You need ${child.cost} more points to build this furnace`
  );
  expect(engine.civicTransactions.buildNotice()).toBe(notice);
  engine.prepareDiagnosticWorld('traversal');
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([]);
  expect(engine.civicTransactions.buildNotice()).toBe(notice);
  engine.removePlayer(actor.id);
  expect(engine.pause.paused()).toBe(true);
  expect(engine.civicTransactions.buildNotice()).toBe(notice);
  engine.resetForTesting();
  expect(engine.snapshots.wholeWorld().civicModules).toEqual([]);
  expect(engine.civicTransactions.buildNotice()).toBe(notice);
  const replacement = addScout(engine, 'replacement');
  replacement.actor.score = furnace.cost;
  expect(engine.abilities.use(replacement.actor.id)).toBe(true);
  expect(engine.civicTransactions.buildNotice()).toBe(
    `${civicModuleName('replacement', furnace.name)} is burning`
  );
});

test.each(['capture', 'light'])(
  'a failed furnace %s preserves the original partial transaction and prior notice',
  (boundary) => {
    const engine = new GameEngine(42);
    const { actor } = addScout(engine);
    actor.score = furnace.cost;
    expect(engine.abilities.use(actor.id)).toBe(true);
    const notice = engine.civicTransactions.buildNotice();
    actor.position = { ...child.position };
    actor.score = child.cost + 37;
    engine.pilotLedger.capture(actor.id);
    const failure = new Error('Furnace boundary failed');
    const inject = () => {
      throw failure;
    };
    const operation =
      boundary === 'capture'
        ? vi.spyOn(engine.pilotLedger, 'capture').mockImplementation(inject)
        : vi.spyOn(engine.furnaces, 'light').mockImplementation(inject);
    try {
      expect(() => engine.abilities.use(actor.id)).toThrow(failure);
      expect(actor.score).toBe(37);
      expect(engine.snapshots.wholeWorld().civicModules).toEqual([
        { id: furnace.id, builderName: 'scout', builderId: actor.id },
      ]);
      expect(engine.pilotLedger.saved(actor.id)?.score).toBe(
        boundary === 'capture' ? child.cost + 37 : 37
      );
      expect(engine.civicTransactions.buildNotice()).toBe(notice);
    } finally {
      operation.mockRestore();
    }
  }
);
