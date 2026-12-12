/* @vitest-environment node */

import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, test, vi } from 'vitest';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { WorkerWorldPersistence } from '../../../server/world/WorkerWorldPersistence';
import { logger } from '../../../setup/serverLogger';
import { createGuestKey, createPageSessionId } from '../../../shared/pilotResume';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { getTerrainSeed } from '../../../shared/terrainField';
import { WORLD } from '../../../shared/world';
import { RecordingSocket } from '../../support/recordingSocket';

const directories: string[] = [];
const engines: GameEngine[] = [];
const writers: WorkerWorldPersistence[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) {
    engine.stopGameLoop();
  }
  for (const writer of writers.splice(0)) {
    await writer.shutdown();
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

const digest = (key: string) => createHash('sha256').update(key).digest('hex');
const V3_SEED = 4242;

/**
 * The database a snapshot-v3 server left on the volume: generation 1, and rows
 * shaped for that world that today's validators refuse — a deposit without
 * geometry, an economy without a settlement and a cooperative record of a
 * shape that no longer exists. A veteran pilot with progress holds a key.
 */
function v3EraWorld(veteranKey: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-v3-world-'));
  directories.push(directory);
  const path = join(directory, 'world.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE world (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
    CREATE TABLE sectors (id TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE economy (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
    CREATE TABLE pilots (id TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE cooperative_schema (version INTEGER PRIMARY KEY CHECK(version=1), activated INTEGER NOT NULL CHECK(activated IN (0,1)));
    CREATE TABLE cooperative_records (id TEXT PRIMARY KEY, json TEXT NOT NULL);
    INSERT INTO cooperative_schema(version,activated) VALUES(1,1);`);
  db.prepare('INSERT INTO world(id,json) VALUES(1,?)').run(
    JSON.stringify({ seed: V3_SEED, startedAt: 1, generation: 1, exploration: [] })
  );
  db.prepare('INSERT INTO sectors(id,json) VALUES(?,?)').run(
    '0,0',
    JSON.stringify([{ id: 'v3-deposit', position: { x: 10, y: 10 } }])
  );
  db.prepare('INSERT INTO economy(id,json) VALUES(1,?)').run(JSON.stringify({ v3: true }));
  db.prepare('INSERT INTO pilots(id,json) VALUES(?,?)').run(
    'veteran',
    JSON.stringify({ id: 'veteran', tokenHash: digest(veteranKey), name: 'Veteran', score: 900 })
  );
  db.prepare('INSERT INTO cooperative_records(id,json) VALUES(?,?)').run(
    'downed:veteran',
    JSON.stringify({ kind: 'downed', id: 'veteran', snapshotVersion: 3 })
  );
  db.close();
  return path;
}

/** One production boot on the file-backed world: worker writer, engine, wire handler. */
function boot(path: string, seed: number) {
  const persistence = new WorkerWorldPersistence(path);
  writers.push(persistence);
  const engine = new GameEngine(
    seed,
    new ServerClock({ wallNow: () => 100_000, monotonicNow: () => 0 }),
    persistence
  );
  engines.push(engine);
  const handler = new MessageHandler(engine, new GameStateBroadcaster(engine));
  return {
    engine,
    persistence,
    /** The pilot's page opens with its saved guest key and presses Play. */
    play(key: string) {
      const socket = new RecordingSocket();
      const page = createPageSessionId();
      handler.handleMessage(
        {
          type: 'join',
          id: page,
          data: {
            name: 'Veteran',
            snapshotVersion: SNAPSHOT_VERSION,
            asteroidInteractions: 1,
            explorationVersion: 1,
            cooperativeVersion: 1,
            resumeToken: key,
            pageSession: page,
            takeover: true,
          },
        },
        socket
      );
      const joined = socket.lastReceived('joined')?.data as { id: string } | undefined;
      assert(joined, 'the pilot joined the world');
      const actor = engine.getPlayer(joined.id);
      assert(actor, 'the joined pilot flies');
      return actor;
    },
    /** The once-a-second batch reaches the disk, then the server stops. */
    async stop() {
      engine.checkpointer.checkpoint();
      engine.stopGameLoop();
      engines.splice(engines.indexOf(engine), 1);
      await persistence.shutdown();
      writers.splice(writers.indexOf(persistence), 1);
    },
  };
}

function savedRows(path: string) {
  const db = new DatabaseSync(path);
  try {
    const world = db.prepare('SELECT json FROM world WHERE id=1').get();
    return {
      world: world
        ? (JSON.parse(String(world['json'])) as { seed: number; generation: number })
        : undefined,
      sectors: db
        .prepare('SELECT id,json FROM sectors')
        .all()
        .map((row) => String(row['json'])),
      pilots: db
        .prepare('SELECT json FROM pilots')
        .all()
        .map((row) => JSON.parse(String(row['json'])) as { tokenHash: string; score: number }),
      cooperative: db.prepare('SELECT id FROM cooperative_records').all(),
    };
  } finally {
    db.close();
  }
}

test('a server booting on a snapshot-v3 world starts a fresh v4 world, and its second boot keeps it', async () => {
  const veteranKey = createGuestKey();
  const path = v3EraWorld(veteranKey);
  const warnings = vi.spyOn(logger, 'warn');

  const first = boot(path, 77);
  expect(warnings).toHaveBeenCalledWith(
    'WORLD',
    'Saved world generation does not match; reset world',
    { savedGeneration: 1, currentGeneration: WORLD.generation }
  );
  // Nothing of the v3 world survives: not its terrain, not the veteran's score.
  expect(getTerrainSeed()).toBe(77);
  const fresh = first.play(veteranKey);
  expect(fresh.score).toBe(0);
  expect(first.engine.pilotLedger.awardPoints(fresh.id, 30)).toBe(30);
  await first.stop();

  const afterFirst = savedRows(path);
  expect(afterFirst.world).toMatchObject({ seed: 77, generation: WORLD.generation });
  expect(afterFirst.sectors.join()).not.toContain('v3-deposit');
  expect(afterFirst.cooperative).toEqual([]);
  expect(afterFirst.pilots).toEqual([
    expect.objectContaining({ tokenHash: digest(veteranKey), score: 30 }),
  ]);

  warnings.mockClear();
  const second = boot(path, 99);
  expect(warnings).not.toHaveBeenCalledWith(
    'WORLD',
    'Saved world generation does not match; reset world',
    expect.anything()
  );
  // The v4 world the first boot made is the one the second boot restores.
  expect(getTerrainSeed()).toBe(77);
  const returning = second.play(veteranKey);
  expect(returning.id).toBe(fresh.id);
  expect(returning.score).toBe(30);
  await second.stop();
  expect(savedRows(path).world).toMatchObject({ seed: 77, generation: WORLD.generation });
});

test('a saved world row that is not an object is refused rather than wiped', () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-corrupt-world-'));
  directories.push(directory);
  const path = join(directory, 'world.sqlite');
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE world (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);');
  db.prepare('INSERT INTO world(id,json) VALUES(1,?)').run('[1]');
  db.close();
  const persistence = new WorkerWorldPersistence(path);
  expect(() => persistence.load()).toThrow(
    'Saved world is invalid; refusing to replace player progress'
  );
  const kept = new DatabaseSync(path);
  expect(kept.prepare('SELECT json FROM world WHERE id=1').get()?.['json']).toBe('[1]');
  kept.close();
});
