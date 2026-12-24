/**
 * The menu stage's drifting rocks: solids cut by planes the way play's are, so
 * they tumble under the stage's perspective camera, with play's seams burning
 * along the edges where the faces meet. The ships, their pads and the foundry are hero
 * models (`../hangar/hero/`).
 *
 * Vertex layout (11 floats): x, y, z, nx, ny, nz, facet tone jitter, how far
 * the border it runs along is (0 on it), how strongly that border burns, how
 * faintly it shows otherwise, and the rock's own reach at this corner.
 */

import { rockSeam } from '../scene/rockLight';
import { type DepositMineralId, ROCK_MINERAL } from '../scene/rockMinerals';
import { facetJitter } from '../scene/shading';

export const STAGE_FLOATS_PER_VERTEX = 11;

type Point = readonly [number, number, number];

/** One flat face, as the Canvas 2D twin paints it. */
interface StageFace {
  readonly normal: Point;
  readonly jitter: number;
  readonly corners: readonly Point[];
  readonly middle: Point;
  /** The borders on it that burn: both ends, and how bright. */
  readonly seams: readonly { readonly a: Point; readonly b: Point; readonly burn: number }[];
}

export interface StageMesh {
  readonly vertices: Float32Array;
  readonly count: number;
  readonly faces: readonly StageFace[];
}

interface Cut {
  readonly normal: Point;
  readonly depth: number;
}

/** Deterministic 0..1 sequence for rock cuts (mulberry32). */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Point): Point => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
/** Two axes square to `normal`. */
function axes(normal: Point): readonly [Point, Point] {
  const u = unit(cross(Math.abs(normal[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0], normal));
  return [u, cross(normal, u)];
}

/** A corner of a face, and the cut that made the border leaving it. */
interface Corner {
  readonly at: Point;
  readonly by: number;
}

/** The face `cut` leaves on the solid all the `cuts` enclose, as a polygon. */
function faceOf(cut: Cut, cuts: readonly Cut[]): Corner[] {
  const [u, v] = axes(cut.normal);
  const at = (a: number, b: number): Corner => ({
    at: [
      cut.normal[0] * cut.depth + u[0] * a + v[0] * b,
      cut.normal[1] * cut.depth + u[1] * a + v[1] * b,
      cut.normal[2] * cut.depth + u[2] * a + v[2] * b,
    ],
    by: -1,
  });
  let polygon: Corner[] = [at(-4, -4), at(4, -4), at(4, 4), at(-4, 4)];
  for (const [index, other] of cuts.entries()) {
    if (other === cut || polygon.length === 0) {
      continue;
    }
    const kept: Corner[] = [];
    for (const [i, from] of polygon.entries()) {
      const [p, q] = [from.at, (polygon[(i + 1) % polygon.length] as Corner).at];
      const [a, b] = [dot(p, other.normal) - other.depth, dot(q, other.normal) - other.depth];
      if (a <= 0) {
        kept.push(from);
      }
      if (a > 0 !== b > 0) {
        const t = a / (a - b);
        kept.push({
          at: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t],
          // Leaving the solid the border turns along the new cut; coming back it follows its own.
          by: a <= 0 ? index : from.by,
        });
      }
    }
    polygon = kept;
  }
  return polygon;
}

/** How each mineral breaks: how many planes, how unevenly deep, and how drawn out the lump is. */
const BREAK = {
  [ROCK_MINERAL.plain]: { cuts: 34, rough: 0.34, stretch: [1, 0.86, 0.78] },
  [ROCK_MINERAL.ice]: { cuts: 24, rough: 0.36, stretch: [1, 0.78, 0.62] },
  [ROCK_MINERAL.metal]: { cuts: 32, rough: 0.34, stretch: [1, 0.84, 0.72] },
  [ROCK_MINERAL.rubble]: { cuts: 48, rough: 0.32, stretch: [1, 0.88, 0.8] },
  [ROCK_MINERAL.crystal]: { cuts: 11, rough: 0.16, stretch: [0.72, 0.62, 0.58] },
} as const satisfies Record<DepositMineralId, unknown>;

/** The lump itself: planes spread evenly over a sphere, pushed about and set at uneven depths. */
function lumpCuts(mineral: DepositMineralId, next: () => number): Cut[] {
  const { cuts, rough, stretch } = BREAK[mineral];
  return Array.from({ length: cuts }, (_, i) => {
    const z = 1 - (2 * (i + 0.5)) / cuts;
    const angle = i * 2.399963 + (next() - 0.5) * 0.9;
    const flat = Math.sqrt(1 - z * z);
    const way = unit([
      Math.cos(angle) * flat + (next() - 0.5) * 0.35,
      Math.sin(angle) * flat + (next() - 0.5) * 0.35,
      z + (next() - 0.5) * 0.35,
    ]);
    const reach = Math.hypot(way[0] * stretch[0], way[1] * stretch[1], way[2] * stretch[2]);
    return { normal: way, depth: reach * (0.92 - rough * next() ** 1.4) };
  });
}

/** A crystal growing out of the lump: a six-sided shard with a bevelled point. */
function shardCuts(way: Point, length: number, width: number, next: () => number): Cut[] {
  const [u, v] = axes(way);
  const start = next() * Math.PI;
  const side = (k: number, lean: number): Point => {
    const angle = start + (k / 6) * Math.PI * 2;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    return unit([
      u[0] * c + v[0] * s + way[0] * lean,
      u[1] * c + v[1] * s + way[1] * lean,
      u[2] * c + v[2] * s + way[2] * lean,
    ]);
  };
  const cuts: Cut[] = [{ normal: [-way[0], -way[1], -way[2]], depth: 0 }];
  for (let k = 0; k < 6; k++) {
    cuts.push({ normal: side(k, 0.06), depth: width * (0.85 + next() * 0.3) });
    const point = side(k, 1.1);
    cuts.push({ normal: point, depth: dot(point, way) * length * (0.86 + next() * 0.16) });
  }
  return cuts;
}

/** A drifting stage rock of `mineral`, of radius about 1. */
export function stageRockMesh(seed: number, mineral: DepositMineralId): StageMesh {
  const next = sequence(seed);
  const solids: Cut[][] = [lumpCuts(mineral, next)];
  if (mineral === ROCK_MINERAL.crystal) {
    for (let i = 0; i < 6; i++) {
      const z = 1 - (2 * (i + 0.5)) / 6;
      const angle = i * 2.4 + next();
      const flat = Math.sqrt(1 - z * z);
      const way = unit([Math.cos(angle) * flat, Math.sin(angle) * flat, z]);
      solids.push(shardCuts(way, 0.82 + next() * 0.34, 0.12 + next() * 0.14, next));
    }
  }
  const faces: StageFace[] = [];
  const data: number[] = [];
  const seam = { burn: 0, hair: 0 };
  for (const [solid, cuts] of solids.entries()) {
    const tag = (cut: number) => Math.min(0.999, facetJitter(seed, solid * 64 + cut));
    for (const [index, cut] of cuts.entries()) {
      const corners = faceOf(cut, cuts);
      if (corners.length < 3) {
        continue;
      }
      const middle = corners.reduce<[number, number, number]>(
        (sum, { at }) => [
          sum[0] + at[0] / corners.length,
          sum[1] + at[1] / corners.length,
          sum[2] + at[2] / corners.length,
        ],
        [0, 0, 0]
      );
      const jitter = tag(index);
      const seams: { a: Point; b: Point; burn: number }[] = [];
      for (const [i, { at: p, by }] of corners.entries()) {
        const q = (corners[(i + 1) % corners.length] as Corner).at;
        rockSeam(mineral, jitter, tag(by), false, 0, seam);
        if (seam.burn > 0) {
          seams.push({ a: p, b: q, burn: seam.burn });
        }
        const along = unit([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
        const to: Point = [middle[0] - p[0], middle[1] - p[1], middle[2] - p[2]];
        const away = Math.hypot(...cross(along, to));
        data.push(
          ...middle,
          ...cut.normal,
          jitter,
          away,
          seam.burn,
          seam.hair,
          Math.hypot(...middle)
        );
        data.push(...p, ...cut.normal, jitter, 0, seam.burn, seam.hair, Math.hypot(...p));
        data.push(...q, ...cut.normal, jitter, 0, seam.burn, seam.hair, Math.hypot(...q));
      }
      faces.push({
        normal: cut.normal,
        jitter,
        corners: corners.map(({ at }) => at),
        middle,
        seams,
      });
    }
  }
  return {
    vertices: Float32Array.from(data),
    count: data.length / STAGE_FLOATS_PER_VERTEX,
    faces,
  };
}
