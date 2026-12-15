import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BeltSlotState } from '../../shared/asteroidBelt';
import { validCooperativeRecord } from '../../shared/cooperativeWorld';
import { flightReturnWindowOpen } from '../../shared/playerMotion';
import { isShipKitId } from '../../shared/shipKits';
import { parseSectorId, WORLD } from '../../shared/world';
import type {
  AsteroidData,
  CivicModule,
  EquipmentId,
  ExplorationTile,
  Position,
  SavedPointLoot,
  SettlementState,
  ShipKitId,
  Velocity,
} from '../../shared-types';
import type { SavedEntityIds } from '../core/WorldIds';
import { hasCooperativeSchema, readCooperativeWorld } from './cooperativeSchema';
import {
  readSavedEconomy,
  readSavedPilot,
  readSavedSector,
  readSavedWorld,
  validHullFlight,
} from './worldDataValidation';
import type { DiscardedWorld, LoadedWorld, WorldCheckpoint } from './worldPersistence';

/** Browser credential plus the saved score and optional recent flight. */
export interface PersistentPilot {
  silk?: number;
  equipment?: EquipmentId[];
  id: string;
  tokenHash: string;
  name: string;
  score: number;
  cargo?: number;
  purchases?: string[];
  /** Catalog hull color bought at Town Square. */
  hullColor?: string;
  lastSeenAt?: number;
  kitId?: ShipKitId;
  position?: Position;
  velocity?: Velocity;
  angle?: number;
  mass?: number;
  health?: number;
  /** Remaining recovery wait at lastSeenAt, in simulation frames. */
  healthRegenTimer?: number;
  /** Server release that issued the current token digest. */
  credentialReleaseId?: string;
  /** Client release present when the current token digest was issued. */
  credentialClientReleaseId?: string;
  /** Server clock when the current token digest was issued. */
  credentialIssuedAt?: number;
  /** Server release that last wrote `score`. */
  scoreReleaseId?: string;
  /** Client release present for a live score write. Omitted for server-only writes. */
  scoreClientReleaseId?: string;
  /** Server clock when `score` was last written. */
  scoreUpdatedAt?: number;
  /** Client release from the most recent join that reached this row. */
  lastClientReleaseId?: string;
}

/** Flight fields that a brief disconnect may restore. Missing `lastSeenAt` never restores pose. */
export interface RestorableFlight extends PersistentPilot {
  lastSeenAt: number;
  kitId: ShipKitId;
  position: Position;
  angle: number;
  mass: number;
  health: number;
}

export interface SavedEconomy {
  settlement: SettlementState;
  pointLoot: SavedPointLoot[];
  /**
   * The last number the world gave each saved kind of entity (`server/core/WorldIds.ts`).
   * Absent on older rows, whose names are UUID-shaped and cannot meet a counted one.
   */
  entityIds?: SavedEntityIds;
}

/** The world row: its metadata plus the shared exploration atlas, which every row requires. */
export interface SavedWorld {
  asteroidBelt?: BeltSlotState[];
  /** Furnaces a Scout paid for. Absent on older rows. */
  civicModules?: CivicModule[];
  seed: number;
  startedAt: number;
  generation: number;
  writtenReleaseId?: string;
  exploration: ExplorationTile[];
}

export function restorableFlight(
  pilot: PersistentPilot,
  now: number
): RestorableFlight | undefined {
  const lastSeenAt = pilot.lastSeenAt;
  const kitId = pilot.kitId;
  const position = pilot.position;
  const angle = pilot.angle;
  const mass = pilot.mass;
  const health = pilot.health;
  if (
    lastSeenAt === undefined ||
    (!flightReturnWindowOpen(lastSeenAt, now) && (pilot.cargo ?? 0) === 0) ||
    !isShipKitId(kitId) ||
    position === undefined ||
    angle === undefined ||
    mass === undefined ||
    health === undefined ||
    health <= 0
  ) {
    return undefined;
  }
  // The ledger never writes a flight that fails validHullFlight. Reading a
  // saved row applies validHullFlight too, with the world radius, a
  // non-negative health, a known kit and valid last-seen and regen times, and
  // drops a non-finite velocity rather than the row. A bad hull here is
  // therefore a fault upstream: refuse it rather than hand it to a motion
  // session.
  if (!validHullFlight({ position, velocity: pilot.velocity, angle, mass })) {
    throw new Error(`Saved flight for pilot ${pilot.id} is not a finite hull with positive mass`);
  }
  return {
    ...pilot,
    lastSeenAt,
    kitId,
    position,
    angle,
    mass,
    health,
  };
}

/**
 * The generation a saved world row names, read without validating anything
 * else in it, so a world from an earlier generation can be discarded before
 * rows shaped for that generation reach today's validators. A row without a
 * generation predates generations and reads as 0. A row that is not a JSON
 * object is corrupt, not old, and is refused.
 */
function savedWorldGeneration(json: string): number {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    throw new Error('Saved world is not valid JSON; refusing to replace player progress', {
      cause: error,
    });
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Saved world is invalid; refusing to replace player progress');
  }
  if (!('generation' in value)) {
    return 0;
  }
  const generation = value.generation;
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation)) {
    throw new Error('Saved world generation is invalid; refusing to replace player progress');
  }
  return generation;
}

/**
 * Single-writer SQLite transactions keep cargo consumption, shared scores and
 * discoveries together.
 *
 * Opening the database first discards a world saved under another
 * `WORLD.generation`, then parses and validates every saved sector once so the
 * write path can refuse duplicate asteroids across sectors. The store itself
 * is synchronous; a `WorldPersistence` adapter decides which thread it runs on.
 */
export class WorldStore {
  private readonly db: DatabaseSync;
  private readonly pilotJson = new Map<string, string>();
  /** Asteroid id → the sector row it is saved in; the duplicate-deposit guard. */
  private readonly persistedAsteroidSectors = new Map<string, string>();
  /** Sector id → the asteroid ids in its saved row, so a rewrite re-indexes only that row. */
  private readonly persistedSectorRocks = new Map<string, string[]>();
  /** Rows parsed while opening, handed over once by `loadSectors` and then released. */
  private openedSectors: Map<string, AsteroidData[]> | undefined;
  private worldJson: string | undefined;
  /** The world this store erased for its generation, reported once by `load`. */
  private discarded: DiscardedWorld | undefined;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true });
    }
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        PRAGMA wal_autocheckpoint=256; PRAGMA journal_size_limit=16777216;
        CREATE TABLE IF NOT EXISTS world (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sectors (id TEXT PRIMARY KEY, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS economy (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS pilots (id TEXT PRIMARY KEY, json TEXT NOT NULL);`);
      this.discardEarlierGeneration();
      this.openedSectors = this.indexPersistedSectors();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  /**
   * Erase a world saved under another generation before any of its rows is
   * validated: its sectors, pilots and economy were shaped for that
   * generation, and the current validators may refuse them.
   */
  private discardEarlierGeneration(): void {
    const row = this.db.prepare('SELECT json FROM world WHERE id=1').get();
    if (!row) {
      return;
    }
    const generation = savedWorldGeneration(String(row['json']));
    if (generation === WORLD.generation) {
      return;
    }
    this.reset();
    this.discarded = { generation };
  }

  /** Record a sector row in the duplicate-deposit index; the caller has checked for conflicts. */
  private indexSector(id: string, rocks: readonly AsteroidData[]): void {
    for (const rockId of this.persistedSectorRocks.get(id) ?? []) {
      if (this.persistedAsteroidSectors.get(rockId) === id) {
        this.persistedAsteroidSectors.delete(rockId);
      }
    }
    this.persistedSectorRocks.set(
      id,
      rocks.map((rock) => rock.id)
    );
    for (const rock of rocks) {
      this.persistedAsteroidSectors.set(rock.id, id);
    }
  }

  /**
   * Refuse a batch that would save one asteroid under two sectors, whether
   * both rows are in the batch or one is already on disk and not being
   * rewritten. Costs the size of the batch, not of the world.
   */
  private assertNoDuplicateDeposits(sectors: ReadonlyArray<[string, AsteroidData[]]>): void {
    const rewritten = new Set(sectors.map(([id]) => id));
    const inBatch = new Map<string, string>();
    for (const [id, rocks] of sectors) {
      for (const rock of rocks) {
        const other = inBatch.get(rock.id) ?? this.persistedAsteroidSectors.get(rock.id);
        if (
          other !== undefined &&
          other !== id &&
          (inBatch.has(rock.id) || !rewritten.has(other))
        ) {
          throw new Error(`Saved asteroid ${rock.id} appears in sectors ${other} and ${id}`);
        }
        inBatch.set(rock.id, id);
      }
    }
  }

  /** Parse, validate and index every saved sector row. */
  private indexPersistedSectors(): Map<string, AsteroidData[]> {
    this.persistedAsteroidSectors.clear();
    this.persistedSectorRocks.clear();
    const opened = new Map<string, AsteroidData[]>();
    for (const row of this.db.prepare('SELECT id,json FROM sectors').all()) {
      const id = row['id'];
      if (typeof id !== 'string') {
        throw new Error('Saved sector has an invalid identity');
      }
      let value: unknown;
      try {
        value = JSON.parse(String(row['json']));
      } catch (error) {
        throw new Error(`Saved sector ${id} is not valid JSON`, {
          cause: error,
        });
      }
      const rocks = readSavedSector(id, value);
      for (const rock of rocks) {
        const other = this.persistedAsteroidSectors.get(rock.id);
        if (other !== undefined && other !== id) {
          throw new Error(`Saved asteroid ${rock.id} appears in sectors ${other} and ${id}`);
        }
      }
      this.indexSector(id, rocks);
      opened.set(id, rocks);
    }
    return opened;
  }

  loadWorld(): SavedWorld | undefined {
    const row = this.db.prepare('SELECT json FROM world WHERE id=1').get();
    if (!row) {
      return undefined;
    }
    this.worldJson = String(row['json']);
    return readSavedWorld(JSON.parse(this.worldJson));
  }

  loadPilots(): PersistentPilot[] {
    return this.db
      .prepare('SELECT json FROM pilots')
      .all()
      .map((row) => {
        const value: unknown = JSON.parse(String(row['json']));
        const pilot = readSavedPilot(value);
        if (!pilot) {
          throw new Error('Saved pilot is invalid; refusing to replace player progress');
        }
        this.pilotJson.set(pilot.id, String(row['json']));
        return pilot;
      });
  }

  /**
   * Every saved sector. The rows parsed while opening are handed over once
   * and the store drops its copy, so the world lives in memory exactly once.
   * After that, or after any `checkpoint` or `reset`, the database is read
   * again, so an in-process restart always sees what is on disk.
   */
  loadSectors(): Map<string, AsteroidData[]> {
    const sectors = this.openedSectors ?? this.indexPersistedSectors();
    this.openedSectors = undefined;
    return sectors;
  }

  load(): LoadedWorld {
    this.discardEarlierGeneration();
    const discarded = this.discarded;
    this.discarded = undefined;
    const row = this.db.prepare('SELECT json FROM economy WHERE id=1').get();
    const saved: unknown = row ? JSON.parse(String(row['json'])) : {};
    const cooperative = readCooperativeWorld(this.db);
    const economy = readSavedEconomy(saved);
    return {
      ...(discarded ? { discarded } : {}),
      ...(cooperative ? { cooperative } : {}),
      economy,
      world: this.loadWorld(),
      pilots: this.loadPilots(),
      sectors: this.loadSectors(),
    };
  }

  /** One saved row, for tests and tooling; the server reads the world once through `load`. */
  loadSector(id: string): AsteroidData[] | undefined {
    if (parseSectorId(id) === null) {
      throw new Error(`Invalid sector identity ${id}`);
    }
    const row = this.db.prepare('SELECT json FROM sectors WHERE id=?').get(id);
    if (!row) {
      return undefined;
    }
    let value: unknown;
    try {
      value = JSON.parse(String(row['json']));
    } catch (error) {
      throw new Error(`Saved sector ${id} is not valid JSON`, { cause: error });
    }
    return readSavedSector(id, value);
  }

  /**
   * Commit one batch of changed rows. `world` is omitted when the world row
   * did not change; unchanged pilot rows are skipped by content.
   */
  checkpoint(
    world: SavedWorld | undefined,
    sectors: ReadonlyMap<string, AsteroidData[]>,
    pilots: readonly PersistentPilot[],
    economy?: SavedEconomy,
    cooperative?: WorldCheckpoint['cooperative']
  ): void {
    const validatedSectors = [...sectors].map(([id, rocks]): [string, AsteroidData[]] => [
      id,
      readSavedSector(id, rocks),
    ]);
    this.assertNoDuplicateDeposits(validatedSectors);
    const worldJson = world === undefined ? undefined : JSON.stringify(world);
    const changedPilots = pilots
      .map((pilot) => ({ id: pilot.id, json: JSON.stringify(pilot) }))
      .filter((pilot) => this.pilotJson.get(pilot.id) !== pilot.json);
    if (cooperative) {
      const marker = this.db.prepare('SELECT version,activated FROM cooperative_schema').get();
      if (marker?.['version'] !== 1 || marker['activated'] !== 1) {
        throw new Error('Cooperative world is not activated');
      }
      for (const row of cooperative.records) {
        if (!validCooperativeRecord(row)) {
          throw new Error('Invalid cooperative checkpoint');
        }
      }
      if (
        new Set(cooperative.records.map((row) => `${row.kind}:${row.id}`)).size !==
          cooperative.records.length ||
        cooperative.removed.some((id) => !id.startsWith('downed:'))
      ) {
        throw new Error('Invalid cooperative identities');
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (cooperative) {
        const write = this.db.prepare(
          'INSERT OR REPLACE INTO cooperative_records(id,json) VALUES(?,?)'
        );
        for (const row of cooperative.records) {
          write.run(`${row.kind}:${row.id}`, JSON.stringify(row));
        }
        const remove = this.db.prepare('DELETE FROM cooperative_records WHERE id=?');
        for (const id of cooperative.removed) {
          remove.run(id);
        }
      }
      if (worldJson !== undefined && this.worldJson !== worldJson) {
        this.db.prepare('INSERT OR REPLACE INTO world(id,json) VALUES(1,?)').run(worldJson);
      }
      if (economy) {
        this.db
          .prepare('INSERT OR REPLACE INTO economy(id,json) VALUES(1,?)')
          .run(JSON.stringify(economy));
      }
      const sectorWrite = this.db.prepare('INSERT OR REPLACE INTO sectors(id,json) VALUES(?,?)');
      for (const [id, rocks] of validatedSectors) {
        sectorWrite.run(id, JSON.stringify(rocks));
      }
      const pilotWrite = this.db.prepare('INSERT OR REPLACE INTO pilots(id,json) VALUES(?,?)');
      for (const pilot of changedPilots) {
        pilotWrite.run(pilot.id, pilot.json);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.rollback();
      throw error;
    }
    if (worldJson !== undefined) {
      this.worldJson = worldJson;
    }
    for (const [id, rocks] of validatedSectors) {
      this.indexSector(id, rocks);
    }
    for (const pilot of changedPilots) {
      this.pilotJson.set(pilot.id, pilot.json);
    }
    // Rows parsed at open time no longer describe the database.
    this.openedSectors = undefined;
  }

  reset(): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Only the schema marker is read: the records belong to the world being erased.
      if (hasCooperativeSchema(this.db)) {
        this.db.exec('DELETE FROM cooperative_records; UPDATE cooperative_schema SET activated=0;');
      }
      this.db.exec(
        'DELETE FROM sectors; DELETE FROM pilots; DELETE FROM world; DELETE FROM economy;'
      );
      this.db.exec('COMMIT');
    } catch (error) {
      this.rollback();
      throw error;
    }
    this.persistedAsteroidSectors.clear();
    this.persistedSectorRocks.clear();
    this.openedSectors = undefined;
    this.pilotJson.clear();
    this.worldJson = undefined;
  }

  /**
   * SQLite rolls a transaction back by itself on a full disk, an I/O error or
   * a busy lock; asking again would throw "no transaction is active" from the
   * catch block and replace the error that explains the failure.
   */
  private rollback(): void {
    if (this.db.isTransaction) {
      this.db.exec('ROLLBACK');
    }
  }

  close(): void {
    this.db.close();
  }
}
