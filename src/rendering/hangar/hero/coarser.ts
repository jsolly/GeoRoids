/**
 * A hero shape with its small detail folded away, for a ship seen from afar:
 * the title draws both hulls several times a frame at a third of the size the
 * hangar does, where a bolt or a fillet is thinner than a pixel. Corners that
 * share a cell of `cell` model units become one point, so no seam can open,
 * and a triangle with nothing left between its corners is gone. A point keeps
 * one corner for each plate, each material and each way the surface faced there,
 * so hard edges stay hard, panels stay cut where they were and the baked shadow
 * and lamp light carry over. Lettering
 * stays as it was laid, or it would sink into the skin under it.
 */

import { HERO_FLOATS, type HeroShape, PLATE_FLOATS } from './heroShape';

/** Cells a shape may span along one axis; three of these numbers still fit one key. */
const SPAN = 4096;
/** Ways a surface may face within one point: up, down or neither along each axis. */
const WAYS = 27;
/** Room for this many plates of different sizes in one key. */
const PLATES = 1024;

/** -1, 0 or 1: how the surface faces along one axis. */
function way(n: number): -1 | 0 | 1 {
  return n > 0.5 ? 1 : n < -0.5 ? -1 : 0;
}

/** Whether a triangle's corners run clockwise seen from the side its normals stand on. */
function turnedOver(v: Float32Array, ga: number, gb: number, gc: number): boolean {
  const [a, b, c] = [ga * HERO_FLOATS, gb * HERO_FLOATS, gc * HERO_FLOATS];
  const side = (from: number, to: number, k: number) =>
    (v[to + k] as number) - (v[from + k] as number);
  const normal = (k: number) =>
    (v[a + 3 + k] as number) + (v[b + 3 + k] as number) + (v[c + 3 + k] as number);
  return (
    (side(a, b, 1) * side(a, c, 2) - side(a, b, 2) * side(a, c, 1)) * normal(0) +
      (side(a, b, 2) * side(a, c, 0) - side(a, b, 0) * side(a, c, 2)) * normal(1) +
      (side(a, b, 0) * side(a, c, 1) - side(a, b, 1) * side(a, c, 0)) * normal(2) <
    0
  );
}

function folded({ vertices, index, marks = 0 }: HeroShape, cell: number): HeroShape {
  const corners = vertices.length / HERO_FLOATS;
  const points = new Map<number, number>();
  const groups = new Map<number, number>();
  /** Each corner's point, and the corner of the new shape it became. */
  const pointOf = new Uint32Array(corners);
  const groupOf = new Uint32Array(corners);
  const pointSum: number[] = [];
  const sums: number[] = [];
  const owner: number[] = [];
  const plates = new Map<number, number>();
  for (let i = 0; i < corners; i++) {
    const o = i * HERO_FLOATS;
    const x = vertices[o] as number;
    const y = vertices[o + 1] as number;
    const z = vertices[o + 2] as number;
    const place =
      i < marks
        ? -1 - i
        : (Math.round(x / cell) + SPAN / 2) * SPAN * SPAN +
          (Math.round(y / cell) + SPAN / 2) * SPAN +
          Math.round(z / cell) +
          SPAN / 2;
    let point = points.get(place);
    if (point === undefined) {
      point = points.size;
      points.set(place, point);
      pointSum.push(0, 0, 0, 0);
    }
    pointOf[i] = point;
    pointSum[point * 4] = (pointSum[point * 4] as number) + x;
    pointSum[point * 4 + 1] = (pointSum[point * 4 + 1] as number) + y;
    pointSum[point * 4 + 2] = (pointSum[point * 4 + 2] as number) + z;
    pointSum[point * 4 + 3] = (pointSum[point * 4 + 3] as number) + 1;
    const facing =
      way(vertices[o + 3] as number) * 9 +
      way(vertices[o + 4] as number) * 3 +
      way(vertices[o + 5] as number) +
      (WAYS - 1) / 2;
    const material = Math.floor((vertices[o + 6] as number) + 0.001);
    const size =
      Math.round((vertices[o + PLATE_FLOATS + 2] as number) * 2000) * SPAN +
      Math.round((vertices[o + PLATE_FLOATS + 3] as number) * 2000);
    let plate = plates.get(size);
    if (plate === undefined) {
      plate = plates.size;
      plates.set(size, plate);
    }
    const key = ((point * 32 + material) * WAYS + facing) * PLATES + (plate % PLATES);
    let group = groups.get(key);
    if (group === undefined) {
      group = groups.size;
      groups.set(key, group);
      owner.push(point);
      for (let k = 0; k <= HERO_FLOATS; k++) {
        sums.push(0);
      }
    }
    groupOf[i] = group;
    const s = group * (HERO_FLOATS + 1);
    for (let k = 3; k < HERO_FLOATS; k++) {
      sums[s + k] = (sums[s + k] as number) + (vertices[o + k] as number);
    }
    sums[s + HERO_FLOATS] = (sums[s + HERO_FLOATS] as number) + 1;
  }
  const out = new Float32Array(groups.size * HERO_FLOATS);
  for (let group = 0; group < groups.size; group++) {
    const o = group * HERO_FLOATS;
    const s = group * (HERO_FLOATS + 1);
    const point = (owner[group] as number) * 4;
    const share = pointSum[point + 3] as number;
    for (let k = 0; k < 3; k++) {
      out[o + k] = (pointSum[point + k] as number) / share;
    }
    const nx = sums[s + 3] as number;
    const ny = sums[s + 4] as number;
    const nz = sums[s + 5] as number;
    const length = Math.hypot(nx, ny, nz) || 1;
    out[o + 3] = nx / length;
    out[o + 4] = ny / length;
    out[o + 5] = nz / length;
    for (let k = 6; k < HERO_FLOATS; k++) {
      out[o + k] = (sums[s + k] as number) / (sums[s + HERO_FLOATS] as number);
    }
  }
  const kept: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] as number;
    const b = index[i + 1] as number;
    const c = index[i + 2] as number;
    const [pa, pb, pc] = [pointOf[a], pointOf[b], pointOf[c]];
    if (pa !== pb && pb !== pc && pc !== pa) {
      const [ga, gb, gc] = [groupOf[a] as number, groupOf[b] as number, groupOf[c] as number];
      // Folding may turn a sliver over: it still runs counterclockwise round its normals.
      kept.push(...(turnedOver(out, ga, gb, gc) ? [ga, gc, gb] : [ga, gb, gc]));
    }
  }
  return { vertices: out, index: Uint32Array.from(kept) };
}

/** Cell sizes in model units: what is fitted to the title's chosen hull, and a ship across the stage or lying in a polished deck. */
const COARSER = { near: 0.004, far: 0.014 } as const;
export type Coarser = keyof typeof COARSER;

const known = {
  near: new WeakMap<Uint32Array, HeroShape>(),
  far: new WeakMap<Uint32Array, HeroShape>(),
};

/** `shape` as it looks from that far, worked out once. */
export function coarser(shape: HeroShape, from: Coarser): HeroShape {
  let made = known[from].get(shape.index);
  if (!made) {
    made = folded(shape, COARSER[from]);
    known[from].set(shape.index, made);
  }
  return made;
}

/** What `coarser` has worked out for one shape. */
export type Folds = Readonly<Partial<Record<Coarser, HeroShape>>>;

/** What `shape` has been folded to so far, for a worker to hand to the page. */
export function foldsOf(shape: HeroShape): Folds {
  const folds: Partial<Record<Coarser, HeroShape>> = {};
  for (const from of ['near', 'far'] as const) {
    const made = known[from].get(shape.index);
    if (made) {
      folds[from] = made;
    }
  }
  return folds;
}

/** Take a worker's folds of `shape` as this thread's own. */
export function keepFolds(shape: HeroShape, folds: Folds): void {
  for (const from of ['near', 'far'] as const) {
    const made = folds[from];
    if (made) {
      known[from].set(shape.index, made);
    }
  }
}
