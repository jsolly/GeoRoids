import type {
  AsteroidData,
  AsteroidDestroyEvent,
  AsteroidHitEvent,
  ImpactEvent,
} from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';

interface AsteroidFieldSyncResult {
  created: AsteroidData[];
  updated: AsteroidData[];
  removed: string[];
}

interface AsteroidFieldSyncScratch extends AsteroidFieldSyncResult {
  snapshotIds: Set<string>;
  localIds: Set<string>;
}

export function createAsteroidFieldSyncScratch(): AsteroidFieldSyncScratch {
  return {
    created: [],
    updated: [],
    removed: [],
    snapshotIds: new Set<string>(),
    localIds: new Set<string>(),
  };
}

/** Classify complete DTO rows against current belt membership, reusing per-session scratch. */
export function partitionAsteroidSnapshot(
  asteroids: readonly AsteroidData[],
  belt: readonly { id: string }[],
  scratch = createAsteroidFieldSyncScratch(),
  complete = false
): AsteroidFieldSyncResult {
  scratch.created.length = 0;
  scratch.updated.length = 0;
  scratch.removed.length = 0;
  scratch.snapshotIds.clear();
  scratch.localIds.clear();
  for (const rock of belt) {
    scratch.localIds.add(rock.id);
  }
  for (const asteroid of asteroids) {
    scratch.snapshotIds.add(asteroid.id);
    if (scratch.localIds.has(asteroid.id)) {
      scratch.updated.push(asteroid);
    } else {
      scratch.localIds.add(asteroid.id);
      scratch.created.push(asteroid);
    }
  }
  if (complete) {
    for (const id of scratch.localIds) {
      if (!scratch.snapshotIds.has(id)) {
        scratch.removed.push(id);
      }
    }
  }
  return scratch;
}

/**
 * Write a row's shape, health and server metadata onto a local roid. Pose is
 * not written here: `RockMotion` (`src/network/prediction/rockMotion.ts`)
 * draws every rock from its tick-stamped samples, predicting the ones near
 * the local hull.
 */
export function applyAsteroidRow(roid: Roid, row: AsteroidData): void {
  roid.applySnapshotMetadata(row);
  roid.offsets = [...row.offsets];
  roid.vertices = row.vertices;
  roid.jaggedness = row.jaggedness;
  roid.r = row.size;
  roid.health = row.health;
  roid.maxHealth = row.maxHealth;
}

type AsteroidFieldApplyHandlers = {
  readBelt: () => readonly { id: string }[];
  /** `tick` is the server tick the row was captured at. */
  onCreated: (asteroid: AsteroidData, tick: number) => void;
  onUpdated: (asteroidId: string, updates: AsteroidData, tick: number) => void;
  onDestroyed: (event: AsteroidDestroyEvent) => void;
  /** Snapshot reconciliation removes stale local rows without destruction VFX. */
  onReconciled: (asteroidId: string) => void;
};

/** How the client shows blows on rocks it holds. */
type RockStrikeHandlers = {
  /** A laser chipped a durable rock that survived. */
  onHit: (event: AsteroidHitEvent) => void;
  /** Physical contacts near this pilot since the last broadcast. */
  onImpacts: (impacts: readonly ImpactEvent[]) => void;
};

let strikeHandlers: RockStrikeHandlers | null = null;

export function bindRockStrikes(handlers: RockStrikeHandlers): void {
  strikeHandlers = handlers;
}

export function unbindRockStrikes(): void {
  strikeHandlers = null;
}

let applyHandlers: AsteroidFieldApplyHandlers | null = null;
const EMPTY_BELT: readonly { id: string }[] = [];

export function readAsteroidBelt(): readonly { id: string }[] {
  return applyHandlers?.readBelt() ?? EMPTY_BELT;
}

export function bindAsteroidFieldApply(handlers: AsteroidFieldApplyHandlers): void {
  applyHandlers = handlers;
}

export function unbindAsteroidFieldApply(): void {
  applyHandlers = null;
}

export function notifyAsteroidDestroyed(event: string | AsteroidDestroyEvent): void {
  applyHandlers?.onDestroyed(typeof event === 'string' ? { asteroidId: event } : event);
}

export function notifyAsteroidHit(event: AsteroidHitEvent): void {
  strikeHandlers?.onHit(event);
}

export function notifyRockImpacts(impacts: readonly ImpactEvent[]): void {
  strikeHandlers?.onImpacts(impacts);
}

function notifyAsteroidReconciled(asteroidId: string): void {
  applyHandlers?.onReconciled(asteroidId);
}

/** Fan a partition out to the bound belt handlers. Snapshot removals are reconciliation, not destroys. */
export function applyAsteroidFieldPartition(result: AsteroidFieldSyncResult, tick: number): void {
  for (const asteroid of result.created) {
    applyHandlers?.onCreated(asteroid, tick);
  }
  for (const asteroid of result.updated) {
    applyHandlers?.onUpdated(asteroid.id, asteroid, tick);
  }
  for (const id of result.removed) {
    notifyAsteroidReconciled(id);
  }
}
