import { readBeltState } from '../../shared/asteroidBelt';
import { ECONOMY, emptySettlement, validSettlement } from '../../shared/economy';
import { epochField } from '../../shared/epochField';
import { validEquipment } from '../../shared/equipment';
import { validExploration } from '../../shared/exploration';
import { validCivicModules } from '../../shared/furnaces';
import { isShipLoadout } from '../../shared/loadout';
import { finiteMotionVector } from '../../shared/playerMotion';
import { releaseField } from '../../shared/releaseId';
import { isShipKitId } from '../../shared/shipKits';
import { validateAsteroidDto } from '../../shared/snapshotDto';
import { purchasedHullColor } from '../../shared/townStore';
import { parseSectorId, sectorAt, WORLD } from '../../shared/world';
import type {
  AsteroidData,
  CivicModule,
  Position,
  SavedPointLoot,
  SettlementState,
} from '../../shared-types';
import { SAVED_ENTITY_KINDS, type SavedEntityIds } from '../core/WorldIds';
import type { PersistentPilot, SavedEconomy, SavedWorld } from './WorldStore';

const PILOT_TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/u;

function validSectorId(id: string): boolean {
  return parseSectorId(id) !== null;
}

function validWorldPosition(position: Position): boolean {
  return finiteMotionVector(position) && Math.hypot(position.x, position.y) <= WORLD.radius;
}

function readVector(value: unknown): Position | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  const vector = value as Record<string, unknown>;
  const x = vector['x'];
  const y = vector['y'];
  if (typeof x !== 'number' || typeof y !== 'number') {
    return undefined;
  }
  return { x, y };
}

type HullFlight = {
  readonly position: Position;
  readonly velocity?: Position | undefined;
  readonly angle: number;
  readonly mass: number;
};

/**
 * The fields of a flight that no hull can hold: a non-finite pose, velocity
 * or angle, or a mass that is not finite and positive. Each is returned with
 * its bad value; an empty record means the hull is sound.
 */
export function hullFlightFaults(flight: HullFlight): Partial<HullFlight> {
  return {
    ...(finiteMotionVector(flight.position) ? {} : { position: flight.position }),
    ...(flight.velocity === undefined || finiteMotionVector(flight.velocity)
      ? {}
      : { velocity: flight.velocity }),
    ...(Number.isFinite(flight.angle) ? {} : { angle: flight.angle }),
    ...(Number.isFinite(flight.mass) && flight.mass > 0 ? {} : { mass: flight.mass }),
  };
}

/**
 * A hull whose flight may be saved or restored. The ledger refuses to write a
 * flight that fails this, and reading a saved row applies it too.
 */
export function validHullFlight(flight: HullFlight): boolean {
  return Object.keys(hullFlightFaults(flight)).length === 0;
}

function readOptionalFlight(
  pilot: Record<string, unknown>
): Omit<PersistentPilot, 'id' | 'tokenHash' | 'name' | 'score'> | undefined {
  if (!('lastSeenAt' in pilot)) {
    return undefined;
  }
  const lastSeenAt = pilot['lastSeenAt'];
  const position = readVector(pilot['position']);
  const angle = pilot['angle'];
  const mass = pilot['mass'];
  const health = pilot['health'];
  const kitId = pilot['kitId'];
  const healthRegenTimer = pilot['healthRegenTimer'];
  if (
    typeof lastSeenAt !== 'number' ||
    !Number.isFinite(lastSeenAt) ||
    lastSeenAt < 0 ||
    !position ||
    !validWorldPosition(position) ||
    typeof angle !== 'number' ||
    typeof mass !== 'number' ||
    !validHullFlight({ position, angle, mass }) ||
    typeof health !== 'number' ||
    !Number.isFinite(health) ||
    health < 0 ||
    !isShipKitId(kitId) ||
    (healthRegenTimer !== undefined &&
      (typeof healthRegenTimer !== 'number' ||
        !Number.isSafeInteger(healthRegenTimer) ||
        healthRegenTimer < 0))
  ) {
    return undefined;
  }
  const velocity = readVector(pilot['velocity']);
  return {
    lastSeenAt,
    kitId,
    position,
    angle,
    mass,
    health,
    ...(typeof healthRegenTimer === 'number' ? { healthRegenTimer } : {}),
    ...(velocity && finiteMotionVector(velocity) ? { velocity } : {}),
  };
}

function readReleaseProvenance(
  pilot: Record<string, unknown>
): Pick<
  PersistentPilot,
  | 'credentialReleaseId'
  | 'credentialClientReleaseId'
  | 'credentialIssuedAt'
  | 'scoreReleaseId'
  | 'scoreClientReleaseId'
  | 'scoreUpdatedAt'
  | 'lastClientReleaseId'
> {
  return {
    ...releaseField('credentialReleaseId', pilot['credentialReleaseId']),
    ...releaseField('credentialClientReleaseId', pilot['credentialClientReleaseId']),
    ...epochField('credentialIssuedAt', pilot['credentialIssuedAt']),
    ...releaseField('scoreReleaseId', pilot['scoreReleaseId']),
    ...releaseField('scoreClientReleaseId', pilot['scoreClientReleaseId']),
    ...epochField('scoreUpdatedAt', pilot['scoreUpdatedAt']),
    ...releaseField('lastClientReleaseId', pilot['lastClientReleaseId']),
  };
}

export function readSavedPilot(value: unknown): PersistentPilot | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  const pilot = value as Record<string, unknown>;
  const id = pilot['id'];
  const name = pilot['name'];
  const tokenHash = pilot['tokenHash'];
  const score = pilot['score'];
  const equipment = pilot['equipment'];
  if (equipment !== undefined && !validEquipment(equipment)) {
    return undefined;
  }
  const cargo = pilot['cargo'];
  const purchases = pilot['purchases'];
  if (
    cargo !== undefined &&
    (typeof cargo !== 'number' || !Number.isSafeInteger(cargo) || cargo < 0)
  ) {
    return undefined;
  }
  if (
    purchases !== undefined &&
    (!Array.isArray(purchases) || !purchases.every((offerId) => typeof offerId === 'string'))
  ) {
    return undefined;
  }
  const silk = pilot['silk'];
  if (silk !== undefined && (typeof silk !== 'number' || !Number.isSafeInteger(silk) || silk < 0)) {
    return undefined;
  }
  const hullColor = pilot['hullColor'];
  if (hullColor !== undefined && typeof hullColor !== 'string') {
    return undefined;
  }
  const loadout = pilot['loadout'];
  if (loadout !== undefined && !isShipLoadout(loadout)) {
    return undefined;
  }
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof tokenHash !== 'string' ||
    !PILOT_TOKEN_HASH_PATTERN.test(tokenHash) ||
    typeof score !== 'number' ||
    !Number.isFinite(score)
  ) {
    return undefined;
  }
  return {
    id,
    tokenHash,
    name,
    score,
    ...(equipment !== undefined ? { equipment: [...equipment] } : {}),
    ...(loadout !== undefined ? { loadout: { ...loadout } } : {}),
    cargo: typeof cargo === 'number' ? cargo : 0,
    purchases: Array.isArray(purchases) ? purchases : [],
    ...(typeof silk === 'number' ? { silk } : {}),
    ...(typeof hullColor === 'string' && purchasedHullColor(hullColor) ? { hullColor } : {}),
    ...readOptionalFlight(pilot),
    ...readReleaseProvenance(pilot),
  };
}

/** Restore pose only when last-seen is present, recent, and the hull is alive. */
export function readSavedSector(id: string, value: unknown): AsteroidData[] {
  if (!validSectorId(id) || !Array.isArray(value)) {
    throw new Error(`Saved sector ${id} is invalid; refusing to regenerate mined deposits`);
  }
  const ids = new Set<string>();
  const rocks: AsteroidData[] = [];
  for (const [index, saved] of value.entries()) {
    // Retired finite burns never stored an owner. Preserve the deposit and
    // momentum, but cancel that uncreditable propulsion at the storage boundary.
    let candidate = saved;
    if (typeof saved === 'object' && saved !== null && 'boost' in saved) {
      const boost = saved.boost;
      if (
        typeof boost === 'object' &&
        boost !== null &&
        'phase' in boost &&
        boost.phase === 'burning' &&
        !('ownerId' in boost) &&
        'remainingFrames' in boost &&
        typeof boost.remainingFrames === 'number' &&
        Number.isInteger(boost.remainingFrames) &&
        boost.remainingFrames > 0 &&
        boost.remainingFrames <= 180 &&
        'angle' in boost &&
        typeof boost.angle === 'number' &&
        Number.isFinite(boost.angle)
      ) {
        candidate = { ...saved, boost: null };
      }
    }
    // Retire the saved cooperative marker without undoing prior migrations.
    if (typeof candidate === 'object' && candidate !== null && 'isCollabTarget' in candidate) {
      const { isCollabTarget: _retiredMarker, ...normalized } = candidate;
      candidate = normalized;
    }
    try {
      validateAsteroidDto(candidate);
    } catch (error) {
      throw new Error(`Saved sector ${id} asteroid ${index} is invalid`, {
        cause: error,
      });
    }
    if (candidate.fragment !== undefined) {
      throw new Error(
        `Saved sector ${id} holds break fragment ${candidate.id}, which is never saved`
      );
    }
    if (
      candidate.id.length === 0 ||
      ids.has(candidate.id) ||
      !validWorldPosition(candidate.position) ||
      sectorAt(candidate.position).id !== id
    ) {
      throw new Error(`Saved sector ${id} contains an invalid or duplicate asteroid identity`);
    }
    ids.add(candidate.id);
    rocks.push(candidate);
  }
  return rocks;
}

function readSettlement(value: object): SettlementState {
  if (!('settlement' in value)) {
    return emptySettlement();
  }
  if (!validSettlement(value.settlement)) {
    throw new Error('Invalid saved settlement');
  }
  return value.settlement;
}
function readPointLoot(value: object): SavedPointLoot[] {
  if (!('pointLoot' in value)) {
    return [];
  }
  if (!Array.isArray(value.pointLoot)) {
    throw new Error('Invalid saved point loot');
  }
  const drops: SavedPointLoot[] = [];
  for (const row of value.pointLoot) {
    if (
      !row ||
      typeof row !== 'object' ||
      typeof row.id !== 'string' ||
      !finiteMotionVector(row.position) ||
      !Number.isSafeInteger(row.points) ||
      row.points < 0 ||
      typeof row.expiresAt !== 'number' ||
      !Number.isFinite(row.expiresAt) ||
      (row.velocity !== undefined && !finiteMotionVector(row.velocity)) ||
      (row.ejectFramesLeft !== undefined &&
        (!Number.isSafeInteger(row.ejectFramesLeft) ||
          row.ejectFramesLeft < 0 ||
          row.ejectFramesLeft > ECONOMY.cargoSpillEjectFrames))
    ) {
      throw new Error('Invalid saved point loot');
    }
    drops.push({
      id: row.id,
      position: { ...row.position },
      points: row.points,
      expiresAt: row.expiresAt,
      ...(row.velocity !== undefined ? { velocity: { ...row.velocity } } : {}),
      ...(row.ejectFramesLeft !== undefined ? { ejectFramesLeft: row.ejectFramesLeft } : {}),
    });
  }
  return drops;
}

export function readSavedEconomy(saved: unknown): SavedEconomy {
  if (saved === null || typeof saved !== 'object') {
    throw new Error('Invalid saved economy');
  }
  const entityIds = readEntityIds(saved);
  return {
    settlement: readSettlement(saved),
    pointLoot: readPointLoot(saved),
    ...(entityIds ? { entityIds } : {}),
  };
}

/** The saved entity counters; a row from before they were saved has none. */
function readEntityIds(value: object): SavedEntityIds | undefined {
  if (!('entityIds' in value)) {
    return undefined;
  }
  const saved = value.entityIds;
  if (saved === null || typeof saved !== 'object') {
    throw new Error('Invalid saved entity counters');
  }
  const entityIds: SavedEntityIds = {};
  for (const kind of SAVED_ENTITY_KINDS) {
    const last: unknown = Reflect.get(saved, kind);
    if (last === undefined) {
      continue;
    }
    if (typeof last !== 'number' || !Number.isSafeInteger(last) || last < 0) {
      throw new Error('Invalid saved entity counters');
    }
    entityIds[kind] = last;
  }
  return entityIds;
}

/**
 * Parse the world row, refusing one without a valid shared exploration atlas.
 * Fields it does not know are left out of the result.
 */
export function readSavedWorld(value: unknown): SavedWorld {
  if (
    value === null ||
    typeof value !== 'object' ||
    !('seed' in value) ||
    !('startedAt' in value) ||
    typeof value.seed !== 'number' ||
    !Number.isFinite(value.seed) ||
    typeof value.startedAt !== 'number' ||
    !Number.isFinite(value.startedAt)
  ) {
    throw new Error('Saved world is invalid; refusing to replace player progress');
  }
  const asteroidBelt = readBeltState('asteroidBelt' in value ? value.asteroidBelt : undefined);
  const civicModules = readCivicModules(value);
  if (!('exploration' in value) || !validExploration(value.exploration)) {
    throw new Error('Saved world is invalid; refusing to replace player progress');
  }
  return {
    seed: value.seed,
    ...(asteroidBelt ? { asteroidBelt } : {}),
    civicModules,
    startedAt: value.startedAt,
    generation: currentGeneration(value),
    ...releaseField(
      'writtenReleaseId',
      'writtenReleaseId' in value ? value.writtenReleaseId : undefined
    ),
    exploration: value.exploration,
  };
}

/**
 * `WorldStore` discards a world from another generation when it opens, before
 * reading it; a row that still names one here got past that, so refuse it.
 */
function currentGeneration(value: object): number {
  const generation = 'generation' in value ? value.generation : undefined;
  if (generation !== WORLD.generation) {
    throw new Error(
      `Saved world is generation ${String(generation)}, not ${WORLD.generation}; refusing to read it`
    );
  }
  return generation;
}

function readCivicModules(value: object): CivicModule[] {
  if ('civicModules' in value) {
    if (!validCivicModules(value.civicModules)) {
      throw new Error('Saved furnaces are invalid; refusing to replace player progress');
    }
    return value.civicModules;
  }
  return [];
}
