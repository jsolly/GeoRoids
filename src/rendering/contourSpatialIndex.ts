import { type ContourLevel, SmoothedLevel } from '../physics/terrain/contours';

type Segment = ContourLevel['segments'][number];
interface View {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  pad: number;
}
interface LevelIndex {
  cells: Map<number, Map<number, number[]>>;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface QueryResult {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  candidates: readonly Segment[];
}

const CELL_SIZE = 256;
// Terrain sessions replace this array when their immutable contour geometry changes.
const cache = new WeakMap<readonly ContourLevel[], LevelIndex[]>();

function indexFor(levels: readonly ContourLevel[], ordinal: number): LevelIndex | undefined {
  let indices = cache.get(levels);
  if (!indices) {
    indices = [];
    cache.set(levels, indices);
  }
  const level = levels[ordinal];
  if (level) {
    indices[ordinal] ??= buildIndex(level);
  }
  return indices[ordinal];
}

/** Build one level's viewport candidate grid off the crossing frame. */
export function warmContourSpatialIndex(levels: readonly ContourLevel[], ordinal: number): void {
  indexFor(levels, ordinal);
}

/** A level's segments one at a time, without making every object a smoothed level can. */
function readerOf(level: ContourLevel): { count: number; segment: (ordinal: number) => Segment } {
  return level instanceof SmoothedLevel
    ? { count: level.count, segment: (ordinal) => level.segment(ordinal) }
    : { count: level.segments.length, segment: (ordinal) => level.segments[ordinal] as Segment };
}

function buildIndex(level: ContourLevel): LevelIndex {
  const index: LevelIndex = {
    cells: new Map(),
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
  };
  const { count, segment } = readerOf(level);
  for (let ordinal = 0; ordinal < count; ordinal++) {
    const { ax, ay, bx, by } = segment(ordinal);
    const minX = Math.floor(Math.min(ax, bx) / CELL_SIZE);
    const maxX = Math.floor(Math.max(ax, bx) / CELL_SIZE);
    const minY = Math.floor(Math.min(ay, by) / CELL_SIZE);
    const maxY = Math.floor(Math.max(ay, by) / CELL_SIZE);
    index.minX = Math.min(index.minX, minX);
    index.maxX = Math.max(index.maxX, maxX);
    index.minY = Math.min(index.minY, minY);
    index.maxY = Math.max(index.maxY, maxY);
    // Index the whole bounding box: endpoint-only buckets would lose crossing lines.
    for (let x = minX; x <= maxX; x++) {
      let column = index.cells.get(x);
      if (!column) {
        column = new Map();
        index.cells.set(x, column);
      }
      for (let y = minY; y <= maxY; y++) {
        let cell = column.get(y);
        if (cell == null) {
          cell = [];
          column.set(y, cell);
        }
        cell.push(ordinal);
      }
    }
  }
  return index;
}

/** Each consumer retains one rectangle per level without competing with other queries. */
export function createContourQuery() {
  const queries = new WeakMap<readonly ContourLevel[], QueryResult[]>();
  return (levels: readonly ContourLevel[], levelOrdinal: number, view: View): readonly Segment[] =>
    contourCandidates(queries, levels, levelOrdinal, view);
}

/** Conservative viewport candidates in source order; Canvas clips the cached path. */
function contourCandidates(
  queries: WeakMap<readonly ContourLevel[], QueryResult[]>,
  levels: readonly ContourLevel[],
  levelOrdinal: number,
  view: View
): readonly Segment[] {
  const level = levels[levelOrdinal];
  if (!level) {
    return [];
  }
  // The normal camera has a finite positive scale. Preserve full-scan behavior otherwise.
  if (
    ![view.x, view.y, view.width, view.height, view.scale, view.pad].every(Number.isFinite) ||
    view.scale <= 0
  ) {
    return level.segments;
  }
  const index = indexFor(levels, levelOrdinal);
  if (!index) {
    return level.segments;
  }
  const halfWidth = (view.width / 2 + view.pad) / view.scale;
  const halfHeight = (view.height / 2 + view.pad) / view.scale;
  // Inverting the screen transform can round across a cell boundary. Expand rather
  // than risk dropping a segment that the original screen-space predicate includes.
  const epsilon =
    Number.EPSILON * 16 * Math.max(1, Math.abs(view.x), Math.abs(view.y), halfWidth, halfHeight);
  const minX = Math.max(index.minX, Math.floor((view.x - halfWidth - epsilon) / CELL_SIZE));
  const maxX = Math.min(index.maxX, Math.floor((view.x + halfWidth + epsilon) / CELL_SIZE));
  const minY = Math.max(index.minY, Math.floor((view.y - halfHeight - epsilon) / CELL_SIZE));
  const maxY = Math.min(index.maxY, Math.floor((view.y + halfHeight + epsilon) / CELL_SIZE));
  // Candidate membership depends only on these cells. Reuse its identity so the
  // renderer can retain a world-space path while the camera moves within them.
  let results = queries.get(levels);
  if (!results) {
    results = [];
    queries.set(levels, results);
  }
  const previous = results[levelOrdinal];
  if (
    previous &&
    previous.minX === minX &&
    previous.maxX === maxX &&
    previous.minY === minY &&
    previous.maxY === maxY
  ) {
    return previous.candidates;
  }
  const ordinals = new Set<number>();
  for (let x = minX; x <= maxX; x++) {
    const column = index.cells.get(x);
    if (!column) {
      continue;
    }
    for (let y = minY; y <= maxY; y++) {
      const cell = column.get(y);
      if (cell) {
        for (const ordinal of cell) {
          ordinals.add(ordinal);
        }
      }
    }
  }
  const candidates: Segment[] = [];
  const { segment } = readerOf(level);
  for (const ordinal of [...ordinals].sort((a, b) => a - b)) {
    candidates.push(segment(ordinal));
  }
  // Retain one result per level, not every camera position. Publish a new array
  // when the cells change so a caller's previous result remains valid.
  results[levelOrdinal] = { minX, maxX, minY, maxY, candidates };
  return candidates;
}
