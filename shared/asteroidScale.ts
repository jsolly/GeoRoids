import type { AsteroidData, AsteroidMaterial } from '../shared-types';
import { DAMAGE, ROID } from './constants/gameplay';

/** Crew-scale rocks sit well above the ordinary large class. */
export function isColossalAsteroid(size: number): boolean {
  return size >= ROID.COLOSSAL_MIN_SIZE;
}

type RockMake = { size: number; material?: AsteroidMaterial | undefined };

/** Scout laser hits that break a whole rock: a tiny one pops at once, any other first shows an open crack. */
function laserHitsToBreak({ size, material }: RockMake) {
  if (isColossalAsteroid(size)) {
    return ROID.COLOSSAL_LASER_HITS;
  }
  if (material === 'metal') {
    return ROID.METAL_HITS;
  }
  return size >= ROID.STURDY_MIN_SIZE ? ROID.STURDY_HITS : 1;
}

/** Rocks that spend health shot by shot. */
export function takesManyLaserHits(rock: RockMake): boolean {
  return laserHitsToBreak(rock) > 1;
}

/** Health a whole rock starts with. */
export function rockMiningHealth(rock: RockMake): number {
  return DAMAGE.LASER_HIT * laserHitsToBreak(rock);
}

/** Ordinary rocks need one Hauler; a colossal deposit needs a crew. */
export function asteroidCrewNeeded(size: number): 1 | typeof ROID.COLOSSAL_CREW {
  return isColossalAsteroid(size) ? ROID.COLOSSAL_CREW : 1;
}

/** Keep the launch neighborhood free of immovable landmarks. */
export function sectorHostsColossal(x: number, y: number, seed: number): boolean {
  if (Math.max(Math.abs(x), Math.abs(y)) < ROID.COLOSSAL_CORE_EXCLUSION) {
    return false;
  }
  return (
    ((Math.imul(x, 747796405) ^ Math.imul(y, 1597334677) ^ seed) >>> 0) %
      ROID.COLOSSAL_SECTOR_PERIOD ===
    0
  );
}

/** Resize an existing generated slot; do not add a new deposit ID. */
export function applyColossalDeposit(rock: AsteroidData): void {
  rock.size = ROID.COLOSSAL_SIZE;
  rock.health = rockMiningHealth(rock);
  rock.maxHealth = rock.health;
  rock.velocity = { x: 0, y: 0 };
  rock.jaggedness = Math.max(rock.jaggedness, 0.45);
}

export function pointsForRoidSize(
  size: number
):
  | typeof ROID.POINTS_COLOSSAL
  | typeof ROID.POINTS_LARGE
  | typeof ROID.POINTS_MEDIUM
  | typeof ROID.POINTS_SMALL {
  if (isColossalAsteroid(size)) {
    return ROID.POINTS_COLOSSAL;
  }
  if (size >= ROID.LARGE_MIN_SIZE) {
    return ROID.POINTS_LARGE;
  }
  if (size >= 20) {
    return ROID.POINTS_MEDIUM;
  }
  return ROID.POINTS_SMALL;
}
