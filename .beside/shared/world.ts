import type { Position } from '../shared-types';

/** World distances use the same units as ship flight and terrain coordinates. */
export const WORLD = {
  radius: 60_000,
  sectorSize: 2_000,
  interestRadius: 2_800,
  minimapRadius: 1_000,
  /**
   * Snapshots carry asteroids only inside this circle: the minimap radar's
   * reach with a wide margin, so rocks are already known as they cross into it. A scanning pilot's zoomed-out camera
   * gets the interestRadius square; sectors always wake at interestRadius.
   */
  asteroidInterestRadius: 1_950,
  /** Awake sectors whose rock set is unchanged persist drift every Nth checkpoint. */
  driftFlushCheckpoints: 5,
  /**
   * Saved worlds with a different generation reset, pilots included, instead
   * of loading stale progress. Saved rocks riding a contour store its height, so
   * a changed `TERRAIN.CONTOUR_INTERVAL` needs a new generation: generation 3 is
   * the 0.064 spacing.
   */
  generation: 3,
  spawnClusterRadius: 150,
  spawnInset: 220,
} as const;

const SECTOR_ID_PATTERN = /^-?\d+,-?\d+$/u;

function sectorId(x: number, y: number): string {
  return `${x},${y}`;
}

export function parseSectorId(id: string): { x: number; y: number } | null {
  if (!SECTOR_ID_PATTERN.test(id)) {
    return null;
  }
  const [rawX, rawY] = id.split(',');
  const x = Number(rawX);
  const y = Number(rawY);
  if (
    rawX === undefined ||
    rawY === undefined ||
    !Number.isSafeInteger(x) ||
    !Number.isSafeInteger(y) ||
    sectorId(x, y) !== id
  ) {
    return null;
  }
  return { x, y };
}

export function sectorAt(position: Position): { x: number; y: number; id: string } {
  const x = Math.floor(position.x / WORLD.sectorSize);
  const y = Math.floor(position.y / WORLD.sectorSize);
  return { x, y, id: sectorId(x, y) };
}

export function isWithinWorldInterest(position: Position, center: Position): boolean {
  return (
    Math.abs(position.x - center.x) <= WORLD.interestRadius &&
    Math.abs(position.y - center.y) <= WORLD.interestRadius
  );
}

export function nearbyWorldRows<T extends { position: Position }>(
  rows: readonly T[],
  center: Position
): T[] {
  return rows.filter((row) => isWithinWorldInterest(row.position, center));
}

/** Half-width of the square that bounds a pilot's asteroid rows. */
export function asteroidReach(scanning: boolean) {
  return scanning ? WORLD.interestRadius : WORLD.asteroidInterestRadius;
}

/**
 * Asteroids a client can draw on its flight view or minimap radar. A running
 * Mineral Scan zooms the camera out past the radar, so a scanning pilot gets
 * the full interest square for the pulse.
 */
export function nearbyAsteroidRows<T extends { position: Position }>(
  rows: readonly T[],
  center: Position,
  scanning = false
): T[] {
  if (scanning) {
    return nearbyWorldRows(rows, center);
  }
  return rows.filter(
    (row) =>
      Math.hypot(row.position.x - center.x, row.position.y - center.y) <=
      WORLD.asteroidInterestRadius
  );
}
