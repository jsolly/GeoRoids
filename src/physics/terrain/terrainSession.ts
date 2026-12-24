import { controlHeight, createHeightGrid, type Heightfield } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position } from '../../../shared-types';
import { warmContourSpatialIndex } from '../../rendering/contourSpatialIndex';
import { floorReliefFor } from '../../rendering/scene/floorLook';
import {
  type ContourBounds,
  type ContourLevel,
  marchHeightGrid,
  traceContourRails,
} from './contours';

// Contour drawings derived from the shared room heightfield. They belong to
// the field they were marched from: a new field (applyTerrainSeed on reconnect)
// drops every patch and any pending prefetch.
interface ContourCache {
  field: Heightfield;
  contours: ContourLevel[];
  contourRegion: ContourRegion | null;
  floor: TerrainFloor | null;
}

/**
 * The control heights of the terrain surface under a contour patch, one cell beyond it on
 * every side, so the floor can rebuild that very surface per pixel. Row j, column i sits at
 * (originX + i × cell, originY + j × cell).
 */
export interface TerrainHeights {
  heights: Float32Array;
  dim: number;
  originX: number;
  originY: number;
  cell: number;
}

/**
 * What the floor draws under the lockable contours of one patch: the surface they
 * trace and the hairlines halfway between
 * them, which are drawn but never caught by Contour Lock.
 */
export interface TerrainFloor {
  heights: TerrainHeights;
  hairlines: ContourLevel[];
}

interface ContourRegion extends ContourBounds {
  gridSize: number;
}

interface ContourPatch {
  levels: ContourLevel[];
  floor: TerrainFloor;
  usedAt: number;
}

let cache: ContourCache | null = null;
const contourPatches = new Map<string, ContourPatch>();
let contourPatchAccess = 0;
let prefetchTimer: ReturnType<typeof setTimeout> | undefined;
let prefetchSuspended = false;

// A large world needs a local contour patch. Overlap between adjacent patches
// keeps the camera from seeing a gap when it crosses a patch boundary.
const CONTOUR_REGION_STEP = 1024;
const CONTOUR_REGION_RADIUS = 1536;
/** Cells per side of a 4096-unit patch: three to each cell of the terrain surface. */
const CONTOUR_REGION_GRID_SIZE = 192;
const EAGER_CONTOUR_RADIUS = 8000;
const MAX_CONTOUR_PATCHES = 9;

function regionKey(region: ContourRegion): string {
  return `${region.cx}:${region.cy}:${region.radius}:${region.gridSize}`;
}

export function stopTerrainPrefetch(): void {
  if (prefetchTimer !== undefined) {
    clearTimeout(prefetchTimer);
    prefetchTimer = undefined;
  }
}

/** Keep required local navigation geometry, but retire speculative work during simple Scan. */
export function suspendTerrainPrefetch(suspended: boolean): void {
  prefetchSuspended = suspended;
  if (suspended) {
    stopTerrainPrefetch();
  }
}

function clearContourPatches(): void {
  stopTerrainPrefetch();
  contourPatches.clear();
  contourPatchAccess = 0;
}

/** The contour cache for the current shared field, discarding drawings of a replaced field. */
function syncContourCache(): ContourCache {
  const field = getTerrainField();
  if (cache?.field !== field) {
    clearContourPatches();
    cache = { field, contours: [], contourRegion: null, floor: null };
  }
  return cache;
}

function evictUnusedContourPatches(): void {
  if (contourPatches.size <= MAX_CONTOUR_PATCHES) {
    return;
  }
  const oldest = [...contourPatches.entries()].sort(
    (left, right) => left[1].usedAt - right[1].usedAt
  );
  for (const [key] of oldest.slice(0, contourPatches.size - MAX_CONTOUR_PATCHES)) {
    contourPatches.delete(key);
  }
}

function touchContourPatch(patch: ContourPatch): ContourPatch {
  contourPatchAccess += 1;
  patch.usedAt = contourPatchAccess;
  return patch;
}

function surfaceUnder(field: Heightfield, region: ContourRegion): TerrainHeights {
  const cell = TERRAIN.SURFACE_CELL;
  const column = Math.floor((region.cx - region.radius - field.cx) / cell) - 1;
  const row = Math.floor((region.cy - region.radius - field.cy) / cell) - 1;
  const dim = Math.ceil((2 * region.radius) / cell) + 4;
  const heights = new Float32Array(dim * dim);
  for (let j = 0; j < dim; j++) {
    for (let i = 0; i < dim; i++) {
      heights[j * dim + i] = controlHeight(field, column + i, row + j);
    }
  }
  return { heights, dim, originX: field.cx + column * cell, originY: field.cy + row * cell, cell };
}

/** March one region's levels and hairlines from one height grid, and keep the heights. */
function marchRegion(
  field: Heightfield,
  region: ContourRegion
): { levels: ContourLevel[]; floor: TerrainFloor } {
  const grid = createHeightGrid(field, region.gridSize, region);
  const interval = TERRAIN.CONTOUR_INTERVAL;
  const levels = marchHeightGrid(field, grid, region.gridSize, interval, region);
  const hairlines = marchHeightGrid(field, grid, region.gridSize, interval, region, 0.5);
  const lattice = {
    originX: region.cx - region.radius,
    originY: region.cy - region.radius,
    cell: (2 * region.radius) / region.gridSize,
  };
  traceContourRails(field, lattice, levels);
  traceContourRails(field, lattice, hairlines);
  warmContourSpatialIndex(levels);
  warmContourSpatialIndex(hairlines);
  const heights = surfaceUnder(field, region);
  // Bake the floor's relief with the patch (usually in a prefetch), off the crossing frame.
  floorReliefFor(heights);
  return { levels, floor: { heights, hairlines } };
}

function buildContourPatch(field: Heightfield, region: ContourRegion): ContourPatch {
  const { levels, floor } = marchRegion(field, region);
  return touchContourPatch({
    levels,
    floor,
    usedAt: 0,
  });
}

function loadContourPatch(field: Heightfield, region: ContourRegion): ContourPatch {
  const key = regionKey(region);
  const existing = contourPatches.get(key);
  if (existing) {
    return touchContourPatch(existing);
  }
  const patch = buildContourPatch(field, region);
  contourPatches.set(key, patch);
  evictUnusedContourPatches();
  return patch;
}

function contourRegionFor(center: Position, viewRadius: number | undefined): ContourRegion {
  const requestedRadius = Number.isFinite(viewRadius)
    ? Math.max(CONTOUR_REGION_RADIUS, viewRadius ?? CONTOUR_REGION_RADIUS)
    : CONTOUR_REGION_RADIUS;
  return {
    cx: Math.round(center.x / CONTOUR_REGION_STEP) * CONTOUR_REGION_STEP,
    cy: Math.round(center.y / CONTOUR_REGION_STEP) * CONTOUR_REGION_STEP,
    radius:
      Math.ceil((requestedRadius + CONTOUR_REGION_STEP / 2) / CONTOUR_REGION_STEP) *
      CONTOUR_REGION_STEP,
    gridSize: CONTOUR_REGION_GRID_SIZE,
  };
}

function neighborRegions(region: ContourRegion, center: Position): ContourRegion[] {
  const towardX = center.x - region.cx;
  const towardY = center.y - region.cy;
  const neighbors = [
    { ...region, cx: region.cx + CONTOUR_REGION_STEP },
    { ...region, cx: region.cx - CONTOUR_REGION_STEP },
    { ...region, cy: region.cy + CONTOUR_REGION_STEP },
    { ...region, cy: region.cy - CONTOUR_REGION_STEP },
  ];
  return neighbors.sort(
    (left, right) =>
      (right.cx - region.cx) * towardX +
      (right.cy - region.cy) * towardY -
      ((left.cx - region.cx) * towardX + (left.cy - region.cy) * towardY)
  );
}

function scheduleNeighborPrefetch(
  field: Heightfield,
  region: ContourRegion,
  center: Position
): void {
  if (prefetchSuspended || prefetchTimer !== undefined) {
    return;
  }
  prefetchTimer = setTimeout(() => {
    prefetchTimer = undefined;
    if (syncContourCache().field !== field) {
      return;
    }
    const missing = neighborRegions(region, center).find(
      (candidate) => !contourPatches.has(regionKey(candidate))
    );
    if (missing === undefined) {
      return;
    }
    loadContourPatch(field, missing);
    if (
      neighborRegions(region, center).some((candidate) => !contourPatches.has(regionKey(candidate)))
    ) {
      scheduleNeighborPrefetch(field, region, center);
    }
  }, 0);
}

export function getTerrainContours(center?: Position, viewRadius?: number): ContourLevel[] {
  const current = syncContourCache();
  const field = current.field;
  if (fieldRadiusIsSmallEnoughForFullContours(field)) {
    if (!current.contourRegion) {
      const region = {
        cx: field.cx,
        cy: field.cy,
        radius: field.radius,
        gridSize: TERRAIN.GRID_SIZE,
      };
      const marched = marchRegion(field, region);
      current.contours = marched.levels;
      current.floor = marched.floor;
      current.contourRegion = region;
    }
    return current.contours;
  }

  const requestedCenter = center ?? { x: field.cx, y: field.cy };
  const region = contourRegionFor(requestedCenter, viewRadius);
  const previous = current.contourRegion;
  if (
    previous &&
    previous.cx === region.cx &&
    previous.cy === region.cy &&
    previous.radius === region.radius &&
    previous.gridSize === region.gridSize
  ) {
    scheduleNeighborPrefetch(field, region, requestedCenter);
    return current.contours;
  }

  const patch = loadContourPatch(field, region);
  current.contours = patch.levels;
  current.floor = patch.floor;
  current.contourRegion = region;
  scheduleNeighborPrefetch(field, region, requestedCenter);
  return patch.levels;
}

/** The floor under the contours `getTerrainContours` returned last, or null before the first call. */
export function currentTerrainFloor(): TerrainFloor | null {
  return syncContourCache().floor;
}

function fieldRadiusIsSmallEnoughForFullContours(field: Heightfield): boolean {
  return field.radius <= EAGER_CONTOUR_RADIUS;
}
