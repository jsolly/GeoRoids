#!/usr/bin/env bash
# Make the patched copies beside the checkout: builds.sh NAME...
set -Eeuo pipefail
dir=$(mktemp -d)
cat > $dir/1.patch <<'PATCH_END_1'
diff --git a/src/physics/terrain/terrainSession.ts b/src/physics/terrain/terrainSession.ts
index 26f1f7c..a6bf639 100644
--- a/src/physics/terrain/terrainSession.ts
+++ b/src/physics/terrain/terrainSession.ts
@@ -54,11 +54,15 @@ interface ContourPatch {
   usedAt: number;
 }
 
+type PatchSteps = Generator<undefined, ContourPatch>;
+
 let cache: ContourCache | null = null;
 const contourPatches = new Map<string, ContourPatch>();
 let contourPatchAccess = 0;
 let prefetchTimer: ReturnType<typeof setTimeout> | undefined;
 let prefetchSuspended = false;
+/** The neighbour a prefetch is part-way through building. */
+let pendingPatch: { key: string; steps: PatchSteps } | null = null;
 
 // A large world needs a local contour patch. Overlap between adjacent patches
 // keeps the camera from seeing a gap when it crosses a patch boundary.
@@ -67,6 +71,8 @@ const CONTOUR_REGION_RADIUS = 1536;
 const CONTOUR_REGION_GRID_SIZE = 96;
 const EAGER_CONTOUR_RADIUS = 8000;
 const MAX_CONTOUR_PATCHES = 9;
+/** One patch takes 40 to 90 ms, so a prefetch builds it in slices this long, one a frame. */
+const PREFETCH_SLICE_MS = 3;
 
 function regionKey(region: ContourRegion): string {
   return `${region.cx}:${region.cy}:${region.radius}:${region.gridSize}`;
@@ -89,6 +95,7 @@ export function suspendTerrainPrefetch(suspended: boolean): void {
 
 function clearContourPatches(): void {
   stopTerrainPrefetch();
+  pendingPatch = null;
   contourPatches.clear();
   contourPatchAccess = 0;
 }
@@ -121,19 +128,26 @@ function touchContourPatch(patch: ContourPatch): ContourPatch {
   return patch;
 }
 
-/** March one region's levels and hairlines from one height grid, and keep the heights. */
-function marchRegion(
-  field: Heightfield,
-  region: ContourRegion
-): { levels: ContourLevel[]; floor: TerrainFloor } {
+/**
+ * March one region's levels and hairlines from one height grid, and keep the heights.
+ * Yields between steps of a few milliseconds at most, so a prefetch can spread them.
+ */
+function* patchSteps(field: Heightfield, region: ContourRegion): PatchSteps {
   const grid = createHeightGrid(field, region.gridSize, region);
+  yield;
   const interval = TERRAIN.CONTOUR_INTERVAL;
   const levels = marchHeightGrid(field, grid, region.gridSize, interval, region);
+  yield;
   const hairlines = marchHeightGrid(field, grid, region.gridSize, interval, region, 0.5);
-  smoothContourLevels(levels);
-  smoothContourLevels(hairlines);
-  warmContourSpatialIndex(levels);
-  warmContourSpatialIndex(hairlines);
+  yield;
+  for (const set of [levels, hairlines]) {
+    for (const [ordinal, level] of set.entries()) {
+      smoothContourLevels([level]);
+      yield;
+      warmContourSpatialIndex(set, ordinal);
+      yield;
+    }
+  }
   const heights: TerrainHeights = {
     heights: Float32Array.from(grid.heights),
     dim: region.gridSize + 1,
@@ -143,16 +157,23 @@ function marchRegion(
   };
   // Bake the floor's relief with the patch (usually in a prefetch), off the crossing frame.
   floorReliefFor(heights);
-  return { levels, floor: { heights, hairlines } };
+  return { levels, floor: { heights, hairlines }, usedAt: 0 };
 }
 
-function buildContourPatch(field: Heightfield, region: ContourRegion): ContourPatch {
-  const { levels, floor } = marchRegion(field, region);
-  return touchContourPatch({
-    levels,
-    floor,
-    usedAt: 0,
-  });
+function finishPatch(steps: PatchSteps): ContourPatch {
+  for (;;) {
+    const step = steps.next();
+    if (step.done) {
+      return step.value;
+    }
+  }
+}
+
+function keepContourPatch(key: string, patch: ContourPatch): ContourPatch {
+  touchContourPatch(patch);
+  contourPatches.set(key, patch);
+  evictUnusedContourPatches();
+  return patch;
 }
 
 function loadContourPatch(field: Heightfield, region: ContourRegion): ContourPatch {
@@ -161,10 +182,12 @@ function loadContourPatch(field: Heightfield, region: ContourRegion): ContourPat
   if (existing) {
     return touchContourPatch(existing);
   }
-  const patch = buildContourPatch(field, region);
-  contourPatches.set(key, patch);
-  evictUnusedContourPatches();
-  return patch;
+  // A crossing before the prefetch is done needs only the steps still missing.
+  const started = pendingPatch?.key === key ? pendingPatch.steps : null;
+  if (started) {
+    pendingPatch = null;
+  }
+  return keepContourPatch(key, finishPatch(started ?? patchSteps(field, region)));
 }
 
 function contourRegionFor(center: Position, viewRadius: number | undefined): ContourRegion {
@@ -211,17 +234,25 @@ function scheduleNeighborPrefetch(
     if (syncContourCache().field !== field) {
       return;
     }
-    const missing = neighborRegions(region, center).find(
-      (candidate) => !contourPatches.has(regionKey(candidate))
-    );
-    if (missing === undefined) {
-      return;
+    if (pendingPatch === null) {
+      const missing = neighborRegions(region, center).find(
+        (candidate) => !contourPatches.has(regionKey(candidate))
+      );
+      if (missing === undefined) {
+        return;
+      }
+      pendingPatch = { key: regionKey(missing), steps: patchSteps(field, missing) };
+    }
+    // One slice; the next frame's getTerrainContours schedules the next.
+    const { key, steps } = pendingPatch;
+    const end = performance.now() + PREFETCH_SLICE_MS;
+    let step = steps.next();
+    while (!step.done && performance.now() < end) {
+      step = steps.next();
     }
-    loadContourPatch(field, missing);
-    if (
-      neighborRegions(region, center).some((candidate) => !contourPatches.has(regionKey(candidate)))
-    ) {
-      scheduleNeighborPrefetch(field, region, center);
+    if (step.done) {
+      pendingPatch = null;
+      keepContourPatch(key, step.value);
     }
   }, 0);
 }
@@ -237,7 +268,7 @@ export function getTerrainContours(center?: Position, viewRadius?: number): Cont
         radius: field.radius,
         gridSize: TERRAIN.GRID_SIZE,
       };
-      const marched = marchRegion(field, region);
+      const marched = finishPatch(patchSteps(field, region));
       current.contours = marched.levels;
       current.floor = marched.floor;
       current.contourRegion = region;
diff --git a/src/rendering/contourSpatialIndex.ts b/src/rendering/contourSpatialIndex.ts
index 437be44..46f8532 100644
--- a/src/rendering/contourSpatialIndex.ts
+++ b/src/rendering/contourSpatialIndex.ts
@@ -29,19 +29,22 @@ const CELL_SIZE = 256;
 // Terrain sessions replace this array when their immutable contour geometry changes.
 const cache = new WeakMap<readonly ContourLevel[], LevelIndex[]>();
 
-function indexFor(levels: readonly ContourLevel[]): LevelIndex[] {
-  const existing = cache.get(levels);
-  if (existing) {
-    return existing;
+function indexFor(levels: readonly ContourLevel[], ordinal: number): LevelIndex | undefined {
+  let indices = cache.get(levels);
+  if (!indices) {
+    indices = [];
+    cache.set(levels, indices);
   }
-  const indices = levels.map(buildIndex);
-  cache.set(levels, indices);
-  return indices;
+  const level = levels[ordinal];
+  if (level) {
+    indices[ordinal] ??= buildIndex(level);
+  }
+  return indices[ordinal];
 }
 
-/** Build the viewport candidate grid off the crossing frame. */
-export function warmContourSpatialIndex(levels: readonly ContourLevel[]): void {
-  indexFor(levels);
+/** Build one level's viewport candidate grid off the crossing frame. */
+export function warmContourSpatialIndex(levels: readonly ContourLevel[], ordinal: number): void {
+  indexFor(levels, ordinal);
 }
 
 function buildIndex(level: ContourLevel): LevelIndex {
@@ -107,8 +110,7 @@ function contourCandidates(
   ) {
     return level.segments;
   }
-  const indices = indexFor(levels);
-  const index = indices[levelOrdinal];
+  const index = indexFor(levels, levelOrdinal);
   if (!index) {
     return level.segments;
   }
PATCH_END_1
cat > $dir/2.patch <<'PATCH_END_2'
diff --git a/src/physics/terrain/contours.ts b/src/physics/terrain/contours.ts
index 43ce434..1e96981 100644
--- a/src/physics/terrain/contours.ts
+++ b/src/physics/terrain/contours.ts
@@ -15,9 +15,56 @@ interface ContourSegment {
 }
 
 export interface ContourLevel {
-  index: number;
-  height: number;
-  segments: ContourSegment[];
+  readonly index: number;
+  readonly height: number;
+  readonly segments: readonly ContourSegment[];
+}
+
+interface MarchedLevel extends ContourLevel {
+  readonly segments: ContourSegment[];
+}
+
+/** Numbers per segment of a smoothed level: ax, ay, bx, by, rail. */
+const ROW = 5;
+
+/**
+ * A smoothed level keeps its thousands of segments as one number array, so a patch adds a
+ * few dozen objects to the heap instead of half a million, and makes a segment object only
+ * for a line somebody reads.
+ */
+export class SmoothedLevel implements ContourLevel {
+  readonly index: number;
+  readonly height: number;
+  private readonly rows: Float64Array;
+  private made: readonly ContourSegment[] | null = null;
+
+  constructor(index: number, height: number, rows: Float64Array) {
+    this.index = index;
+    this.height = height;
+    this.rows = rows;
+  }
+
+  get count(): number {
+    return this.rows.length / ROW;
+  }
+
+  segment(ordinal: number): ContourSegment {
+    const at = ordinal * ROW;
+    const rows = this.rows;
+    return {
+      ax: rows[at] as number,
+      ay: rows[at + 1] as number,
+      bx: rows[at + 2] as number,
+      by: rows[at + 3] as number,
+      rail: rows[at + 4] as number,
+    };
+  }
+
+  /** Every segment of the level at once, for the rare reader without a viewport. */
+  get segments(): readonly ContourSegment[] {
+    this.made ??= Array.from({ length: this.count }, (_, ordinal) => this.segment(ordinal));
+    return this.made;
+  }
 }
 
 export interface ContourBounds {
@@ -85,7 +132,7 @@ export function marchHeightGrid(
   interval: number,
   bounds: ContourBounds,
   phase = 0
-): ContourLevel[] {
+): MarchedLevel[] {
   const n = gridSize;
   const cell = (2 * bounds.radius) / n;
   const originX = bounds.cx - bounds.radius;
@@ -100,7 +147,7 @@ export function marchHeightGrid(
 
   const first = Math.ceil(minH / interval - phase);
   const last = Math.floor(maxH / interval - phase);
-  const levels: ContourLevel[] = [];
+  const levels: MarchedLevel[] = [];
   for (let li = first; li <= last; li++) {
     levels.push({ index: li + phase, height: (li + phase) * interval, segments: [] });
   }
@@ -127,7 +174,7 @@ export function marchHeightGrid(
       const x1 = x0 + cell;
       const y1 = y0 + cell;
       for (let li = from; li <= to; li++) {
-        const level = levels[li - first] as ContourLevel;
+        const level = levels[li - first] as MarchedLevel;
         const height = level.height;
         let code = 0;
         if (h00 >= height) {
@@ -359,65 +406,76 @@ function turnBetween(chain: readonly number[], a: number, b: number, c: number,
 
 const curvePoint = [0, 0];
 
+/** Where a level's rows are written before they are cut to length; grows to the largest level. */
+let scratch = new Float64Array(4096 * ROW);
+
 /**
- * Smooth every level's lines in place: chain the cell segments into polylines and
+ * Smooth one level's lines: chain the cell segments into polylines and
  * run a centripetal Catmull-Rom spline through their points. The spline passes
  * through every marched point (each lies on the true iso-line), so the drawn rail
  * stays on the level the ship rides while the cell-sized kinks between them vanish.
  */
-export function smoothContourLevels(levels: readonly ContourLevel[]): void {
-  for (const level of levels) {
-    const smoothed: ContourSegment[] = [];
-    const chains = chainSegments(level.segments);
-    for (let rail = 0; rail < chains.length; rail++) {
-      const chain = chains[rail] as number[];
-      const points = chain.length / 2;
-      const closed =
-        points > 3 &&
-        pointKey(chain[0] as number, chain[1] as number) ===
-          pointKey(chain[chain.length - 2] as number, chain[chain.length - 1] as number);
-      // A closed loop repeats its first point last; its neighbours wrap around.
-      const last = closed ? points - 2 : points - 1;
-      const wrap = last + 1;
-      const at = (k: number) =>
-        (closed ? ((k % wrap) + wrap) % wrap : Math.min(last, Math.max(0, k))) * 2;
-      const spans = closed ? wrap : last;
-      for (let k = 0; k < spans; k++) {
-        const i0 = at(k - 1);
-        const i1 = at(k);
-        const i2 = at(k + 1);
-        const i3 = at(k + 2);
-        const ax = chain[i1] as number;
-        const ay = chain[i1 + 1] as number;
-        const bx = chain[i2] as number;
-        const by = chain[i2 + 1] as number;
-        // The line turns across this span by about the bend between its neighbours' chords.
-        const turn = turnBetween(chain, i0, i1, i2, i3);
-        const cuts = Math.min(
-          SMOOTH_MAX_CUTS,
-          Math.max(
-            Math.ceil(Math.hypot(bx - ax, by - ay) / SMOOTH_STEP),
-            Math.ceil(turn / SMOOTH_TURN),
-            1
-          )
-        );
-        let px = ax;
-        let py = ay;
-        for (let c = 1; c <= cuts; c++) {
-          if (c === cuts) {
-            curvePoint[0] = bx;
-            curvePoint[1] = by;
-          } else {
-            catmullRom(chain, i0, i1, i2, i3, c / cuts, curvePoint);
-          }
-          const qx = curvePoint[0] as number;
-          const qy = curvePoint[1] as number;
-          smoothed.push({ ax: px, ay: py, bx: qx, by: qy, rail });
-          px = qx;
-          py = qy;
+export function smoothContourLevel(level: ContourLevel): SmoothedLevel {
+  let rows = 0;
+  const chains = chainSegments(level.segments);
+  for (let rail = 0; rail < chains.length; rail++) {
+    const chain = chains[rail] as number[];
+    const points = chain.length / 2;
+    const closed =
+      points > 3 &&
+      pointKey(chain[0] as number, chain[1] as number) ===
+        pointKey(chain[chain.length - 2] as number, chain[chain.length - 1] as number);
+    // A closed loop repeats its first point last; its neighbours wrap around.
+    const last = closed ? points - 2 : points - 1;
+    const wrap = last + 1;
+    const at = (k: number) =>
+      (closed ? ((k % wrap) + wrap) % wrap : Math.min(last, Math.max(0, k))) * 2;
+    const spans = closed ? wrap : last;
+    for (let k = 0; k < spans; k++) {
+      const i0 = at(k - 1);
+      const i1 = at(k);
+      const i2 = at(k + 1);
+      const i3 = at(k + 2);
+      const ax = chain[i1] as number;
+      const ay = chain[i1 + 1] as number;
+      const bx = chain[i2] as number;
+      const by = chain[i2 + 1] as number;
+      // The line turns across this span by about the bend between its neighbours' chords.
+      const turn = turnBetween(chain, i0, i1, i2, i3);
+      const cuts = Math.min(
+        SMOOTH_MAX_CUTS,
+        Math.max(
+          Math.ceil(Math.hypot(bx - ax, by - ay) / SMOOTH_STEP),
+          Math.ceil(turn / SMOOTH_TURN),
+          1
+        )
+      );
+      let px = ax;
+      let py = ay;
+      for (let c = 1; c <= cuts; c++) {
+        if (c === cuts) {
+          curvePoint[0] = bx;
+          curvePoint[1] = by;
+        } else {
+          catmullRom(chain, i0, i1, i2, i3, c / cuts, curvePoint);
+        }
+        const qx = curvePoint[0] as number;
+        const qy = curvePoint[1] as number;
+        if (rows + ROW > scratch.length) {
+          const larger = new Float64Array(scratch.length * 2);
+          larger.set(scratch);
+          scratch = larger;
         }
+        scratch[rows] = px;
+        scratch[rows + 1] = py;
+        scratch[rows + 2] = qx;
+        scratch[rows + 3] = qy;
+        scratch[rows + 4] = rail;
+        rows += ROW;
+        px = qx;
+        py = qy;
       }
     }
-    level.segments = smoothed;
   }
+  return new SmoothedLevel(level.index, level.height, scratch.slice(0, rows));
 }
diff --git a/src/physics/terrain/terrainSession.ts b/src/physics/terrain/terrainSession.ts
index a6bf639..4f7b05d 100644
--- a/src/physics/terrain/terrainSession.ts
+++ b/src/physics/terrain/terrainSession.ts
@@ -8,7 +8,7 @@ import {
   type ContourBounds,
   type ContourLevel,
   marchHeightGrid,
-  smoothContourLevels,
+  smoothContourLevel,
 } from './contours';
 
 // Contour drawings derived from the shared room heightfield. They belong to
@@ -136,13 +136,20 @@ function* patchSteps(field: Heightfield, region: ContourRegion): PatchSteps {
   const grid = createHeightGrid(field, region.gridSize, region);
   yield;
   const interval = TERRAIN.CONTOUR_INTERVAL;
-  const levels = marchHeightGrid(field, grid, region.gridSize, interval, region);
+  const levels: ContourLevel[] = marchHeightGrid(field, grid, region.gridSize, interval, region);
   yield;
-  const hairlines = marchHeightGrid(field, grid, region.gridSize, interval, region, 0.5);
+  const hairlines: ContourLevel[] = marchHeightGrid(
+    field,
+    grid,
+    region.gridSize,
+    interval,
+    region,
+    0.5
+  );
   yield;
   for (const set of [levels, hairlines]) {
     for (const [ordinal, level] of set.entries()) {
-      smoothContourLevels([level]);
+      set[ordinal] = smoothContourLevel(level);
       yield;
       warmContourSpatialIndex(set, ordinal);
       yield;
diff --git a/src/rendering/contourSpatialIndex.ts b/src/rendering/contourSpatialIndex.ts
index 46f8532..a6bca4f 100644
--- a/src/rendering/contourSpatialIndex.ts
+++ b/src/rendering/contourSpatialIndex.ts
@@ -1,4 +1,4 @@
-import type { ContourLevel } from '../physics/terrain/contours';
+import { type ContourLevel, SmoothedLevel } from '../physics/terrain/contours';
 
 type Segment = ContourLevel['segments'][number];
 interface View {
@@ -47,6 +47,13 @@ export function warmContourSpatialIndex(levels: readonly ContourLevel[], ordinal
   indexFor(levels, ordinal);
 }
 
+/** A level's segments one at a time, without making every object a smoothed level can. */
+function readerOf(level: ContourLevel): { count: number; segment: (ordinal: number) => Segment } {
+  return level instanceof SmoothedLevel
+    ? { count: level.count, segment: (ordinal) => level.segment(ordinal) }
+    : { count: level.segments.length, segment: (ordinal) => level.segments[ordinal] as Segment };
+}
+
 function buildIndex(level: ContourLevel): LevelIndex {
   const index: LevelIndex = {
     cells: new Map(),
@@ -55,8 +62,9 @@ function buildIndex(level: ContourLevel): LevelIndex {
     minY: Infinity,
     maxY: -Infinity,
   };
-  for (const [ordinal, segment] of level.segments.entries()) {
-    const { ax, ay, bx, by } = segment;
+  const { count, segment } = readerOf(level);
+  for (let ordinal = 0; ordinal < count; ordinal++) {
+    const { ax, ay, bx, by } = segment(ordinal);
     const minX = Math.floor(Math.min(ax, bx) / CELL_SIZE);
     const maxX = Math.floor(Math.max(ax, bx) / CELL_SIZE);
     const minY = Math.floor(Math.min(ay, by) / CELL_SIZE);
@@ -157,11 +165,9 @@ function contourCandidates(
     }
   }
   const candidates: Segment[] = [];
+  const { segment } = readerOf(level);
   for (const ordinal of [...ordinals].sort((a, b) => a - b)) {
-    const segment = level.segments[ordinal];
-    if (segment) {
-      candidates.push(segment);
-    }
+    candidates.push(segment(ordinal));
   }
   // Retain one result per level, not every camera position. Publish a new array
   // when the cells change so a caller's previous result remains valid.
PATCH_END_2
cat > $dir/3.patch <<'PATCH_END_3'
diff --git a/src/components/game/ActionControls.svelte b/src/components/game/ActionControls.svelte
index d41c8d2..912ca94 100644
--- a/src/components/game/ActionControls.svelte
+++ b/src/components/game/ActionControls.svelte
@@ -102,10 +102,12 @@
           {view.ability.name.toUpperCase()}
         </span>{/key}<kbd class="dock-kbd">
         E
-      </kbd>{#if view.ability.cooling && !view.ability.active}<span
+      </kbd>{#if view.ability.cooling && !view.ability.active}<svg
           class="recharge-ring"
           aria-hidden="true"
-        ></span>{/if}
+        >
+          <rect pathLength="1" /><rect class="recharged" pathLength="1" />
+        </svg>{/if}
     </Button>
     <Button
       bind:ref={brake}
@@ -451,24 +453,31 @@
     }
   }
   /* A ring around the desktop ability button closes clockwise as the tool recharges. */
+  /* Stroked rects: the conic gradient and mask they replace made the browser compile shaders for
+     about 0.3 s, holding every picture, the first time a tool recharged. */
   .recharge-ring {
     position: absolute;
     inset: -3px;
-    padding: 2px;
-    border-radius: 10px;
+    width: calc(100% + 6px);
+    height: calc(100% + 6px);
+    overflow: visible;
     pointer-events: none;
-    background: conic-gradient(
-      var(--primary) calc(var(--action-energy) * 360deg),
-      color-mix(in srgb, var(--muted-foreground) 30%, transparent) 0
-    );
-    -webkit-mask:
-      linear-gradient(#000 0 0) content-box,
-      linear-gradient(#000 0 0);
-    -webkit-mask-composite: xor;
-    mask:
-      linear-gradient(#000 0 0) content-box,
-      linear-gradient(#000 0 0);
-    mask-composite: exclude;
+    fill: none;
+    stroke: color-mix(in srgb, var(--muted-foreground) 30%, transparent);
+    stroke-width: 2px;
+  }
+  .recharge-ring rect {
+    x: 1px;
+    y: 1px;
+    width: calc(100% - 2px);
+    height: calc(100% - 2px);
+    rx: 9px;
+  }
+  .recharge-ring .recharged {
+    stroke: var(--primary);
+    stroke-dasharray: var(--action-energy) calc(1 - var(--action-energy));
+    /* A rect's outline starts at its top left corner; the fill starts about halfway along the top. */
+    stroke-dashoffset: -0.18;
   }
 
   .is-desktop :global(.is-pressed),
PATCH_END_3
for name in "$@"; do
  case $name in plain) set_=() ;; p1) set_=(1) ;; p12) set_=(1 2) ;; p3) set_=(3) ;; all) set_=(1 2 3) ;; esac
  to=$PWD/../b-$name
  mkdir -p "$to"
  rsync -a --exclude node_modules --exclude .git --exclude .gauntlet --exclude times ./ "$to/"
  ln -s "$PWD/node_modules" "$to/node_modules"
  for n in ${set_[@]+"${set_[@]}"}; do (cd "$to" && patch -p1 < "$dir/$n.patch"); done
done
