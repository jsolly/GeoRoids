import { controlBlock, createHeightGrid, type Heightfield } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position } from '../../../shared-types';
import { warmContourSpatialIndex } from '../../rendering/contourSpatialIndex';
import { floorReliefFor } from '../../rendering/scene/floorLook';
import {
  type ContourBounds,
  type ContourLevel,
  type MarchedGround,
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

type PatchSteps = Generator<void, ContourPatch>;

let cache: ContourCache | null = null;
const contourPatches = new Map<string, ContourPatch>();
let contourPatchAccess = 0;
let prefetchTimer: ReturnType<typeof setTimeout> | undefined;
let prefetchSuspended = false;
/** The neighbour a prefetch is part-way through building. */
let pendingPatch: { key: string; steps: PatchSteps } | null = null;

// A large world needs a local contour patch. Overlap between adjacent patches
// keeps the camera from seeing a gap when it crosses a patch boundary.
const CONTOUR_REGION_STEP = 1024;
const CONTOUR_REGION_RADIUS = 1536;
/**
 * Cells per side of a 4096-unit patch: four to each cell of the terrain surface, so an islet of a
 * terrace wide enough to see is found. The tracer follows a narrow tongue by itself (`contours.ts`).
 */
const CONTOUR_REGION_GRID_SIZE = 256;
const EAGER_CONTOUR_RADIUS = 8000;
const MAX_CONTOUR_PATCHES = 9;
/** A prefetch builds a patch in slices this long, one a frame, so no frame waits for all of it. */
const PREFETCH_SLICE_MS = 3;
/** Rest between two slices on the title, which paints its own frames meanwhile. */
const PREPARE_GAP_MS = 24;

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
  pendingPatch = null;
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

/**
 * March one region's levels and hairlines from one height grid, trace them into rails and keep
 * the heights. Yields every fraction of a millisecond or so, so a prefetch can spread the work.
 */
function* patchSteps(field: Heightfield, region: ContourRegion): PatchSteps {
  const controls = controlBlock(field, region);
  yield;
  const { gridSize } = region;
  const grid = createHeightGrid(field, gridSize, region);
  yield;
  const interval = TERRAIN.CONTOUR_INTERVAL;
  const levels = marchHeightGrid(field, grid, gridSize, interval, region);
  yield;
  const hairlines = marchHeightGrid(field, grid, gridSize, interval, region, 0.5);
  yield;
  const ground: MarchedGround = {
    field,
    controls,
    originX: region.cx - region.radius,
    originY: region.cy - region.radius,
    cell: (2 * region.radius) / gridSize,
    gridSize,
    heights: grid.heights,
  };
  for (const set of [levels, hairlines]) {
    yield* traceContourRails(ground, set);
    for (const ordinal of set.keys()) {
      warmContourSpatialIndex(set, ordinal);
      yield;
    }
  }
  const cell = TERRAIN.SURFACE_CELL;
  const heights: TerrainHeights = {
    heights: Float32Array.from(controls.heights),
    dim: controls.dim,
    originX: field.cx + controls.column * cell,
    originY: field.cy + controls.row * cell,
    cell,
  };
  // Bake the floor's relief with the patch (usually in a prefetch), off the crossing frame.
  floorReliefFor(heights);
  return { levels, floor: { heights, hairlines }, usedAt: 0 };
}

function finishPatch(steps: PatchSteps): ContourPatch {
  let step = steps.next();
  while (!step.done) {
    step = steps.next();
  }
  return step.value;
}

function keepContourPatch(key: string, patch: ContourPatch): ContourPatch {
  touchContourPatch(patch);
  contourPatches.set(key, patch);
  evictUnusedContourPatches();
  return patch;
}

function loadContourPatch(field: Heightfield, region: ContourRegion): ContourPatch {
  const key = regionKey(region);
  const existing = contourPatches.get(key);
  if (existing) {
    return touchContourPatch(existing);
  }
  // A crossing before the prefetch is done needs only the steps still missing.
  if (pendingPatch?.key === key) {
    const { steps } = pendingPatch;
    pendingPatch = null;
    return keepContourPatch(key, finishPatch(steps));
  }
  return keepContourPatch(key, finishPatch(patchSteps(field, region)));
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
    if (pendingPatch === null) {
      const missing = neighborRegions(region, center).find(
        (candidate) => !contourPatches.has(regionKey(candidate))
      );
      if (missing === undefined) {
        return;
      }
      pendingPatch = { key: regionKey(missing), steps: patchSteps(field, missing) };
    }
    // The next frame's getTerrainContours schedules the next slice.
    buildSlice(pendingPatch);
  }, 0);
}

/** Work on `pending` for one slice, and keep the patch once it is whole. */
function buildSlice(pending: { key: string; steps: PatchSteps }): void {
  const end = performance.now() + PREFETCH_SLICE_MS;
  let step = pending.steps.next();
  while (!step.done && performance.now() < end) {
    step = pending.steps.next();
  }
  if (step.done) {
    pendingPatch = null;
    keepContourPatch(pending.key, step.value);
  }
}

/**
 * Build the contours round `center` in slices while the title is up, so the launch that lands there
 * never waits for them. A pilot who joins sooner builds only what is missing.
 */
export function prepareTerrain(center: Position): void {
  const { field } = syncContourCache();
  if (fieldRadiusIsSmallEnoughForFullContours(field)) {
    return;
  }
  const region = contourRegionFor(center, undefined);
  const key = regionKey(region);
  if (contourPatches.has(key)) {
    return;
  }
  const pending = { key, steps: patchSteps(field, region) };
  pendingPatch = pending;
  const slice = () => {
    prefetchTimer = undefined;
    // Play may have taken the patch over, or the server's own field replaced this one.
    if (pendingPatch === pending) {
      buildSlice(pending);
      prefetchTimer = setTimeout(slice, PREPARE_GAP_MS);
    }
  };
  stopTerrainPrefetch();
  prefetchTimer = setTimeout(slice, PREPARE_GAP_MS);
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
      const marched = finishPatch(patchSteps(field, region));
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
