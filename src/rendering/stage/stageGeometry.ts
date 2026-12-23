/**
 * The menu stage's drifting rocks: solids cut by planes the way play's are, so
 * they tumble under the stage's perspective camera, with play's own veins
 * running over every face. The ships, their pads and the foundry are hero
 * models (`../hangar/hero/`).
 *
 * Vertex layout (8 floats): x, y, z, nx, ny, nz, facet tone jitter, border (1
 * on a face's border, 0 at its middle).
 */

import { ROCK_MINERAL, type RockMineralId, rockSurface } from '../scene/rockMinerals';
import { rockVeinSegments } from '../scene/rockVeins';
import { facetJitter } from '../scene/shading';

export const STAGE_FLOATS_PER_VERTEX = 8;

type Point = readonly [number, number, number];

/** One flat face, as the Canvas 2D twin paints it. */
export interface StageFace {
  readonly normal: Point;
  readonly jitter: number;
  readonly corners: readonly Point[];
  readonly middle: Point;
  /** The veins on it: both ends, and how bright each burns. */
  readonly veins: readonly { readonly a: Point; readonly b: Point; readonly share: number }[];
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

/** The face `cut` leaves on the solid all the `cuts` enclose, as a polygon. */
function faceOf(cut: Cut, cuts: readonly Cut[]): Point[] {
  const [u, v] = axes(cut.normal);
  const at = (a: number, b: number): Point => [
    cut.normal[0] * cut.depth + u[0] * a + v[0] * b,
    cut.normal[1] * cut.depth + u[1] * a + v[1] * b,
    cut.normal[2] * cut.depth + u[2] * a + v[2] * b,
  ];
  let polygon: Point[] = [at(-4, -4), at(4, -4), at(4, 4), at(-4, 4)];
  for (const other of cuts) {
    if (other === cut || polygon.length === 0) {
      continue;
    }
    const kept: Point[] = [];
    for (const [i, p] of polygon.entries()) {
      const q = polygon[(i + 1) % polygon.length] as Point;
      const [a, b] = [dot(p, other.normal) - other.depth, dot(q, other.normal) - other.depth];
      if (a <= 0) {
        kept.push(p);
      }
      if (a > 0 !== b > 0) {
        const t = a / (a - b);
        kept.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
      }
    }
    polygon = kept;
  }
  return polygon;
}

/** How each mineral breaks: how many planes, how unevenly deep, and how drawn out the lump is. */
const BREAK = {
  [ROCK_MINERAL.plain]: { cuts: 20, rough: 0.24, stretch: [1, 0.86, 0.78] },
  [ROCK_MINERAL.ice]: { cuts: 15, rough: 0.3, stretch: [1, 0.78, 0.62] },
  [ROCK_MINERAL.metal]: { cuts: 17, rough: 0.22, stretch: [1, 0.84, 0.72] },
  [ROCK_MINERAL.rubble]: { cuts: 30, rough: 0.2, stretch: [1, 0.88, 0.8] },
  [ROCK_MINERAL.crystal]: { cuts: 11, rough: 0.16, stretch: [0.72, 0.62, 0.58] },
} as const satisfies Record<RockMineralId, unknown>;

/** The lump itself: planes spread evenly over a sphere, pushed about and set at uneven depths. */
function lumpCuts(mineral: RockMineralId, next: () => number): Cut[] {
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

/** The veins that cross a face: play's network, laid on the rock's flattest view of it. */
function faceVeins(seed: number, mineral: number, corners: readonly Point[], normal: Point) {
  const [i, j, k] = veinAxes(normal);
  const segments = rockVeinSegments(seed, rockSurface(mineral).veinSites);
  const lift = (x: number, y: number, on: Point): Point => {
    const p: [number, number, number] = [0, 0, 0];
    p[i] = x;
    p[j] = y;
    p[k] = (dot(on, normal) - normal[i] * x - normal[j] * y) / normal[k];
    return p;
  };
  const out: { a: Point; b: Point; share: number }[] = [];
  const turning = corners.reduce((sum, p, n) => {
    const q = corners[(n + 1) % corners.length] as Point;
    return sum + (p[i] * q[j] - q[i] * p[j]);
  }, 0);
  for (let s = 0; s < segments.length; s += 5) {
    const [ax, ay, bx, by, share] = segments.subarray(s, s + 5) as unknown as number[] as [
      number,
      number,
      number,
      number,
      number,
    ];
    let [from, to] = [0, 1];
    for (const [n, p] of corners.entries()) {
      const q = corners[(n + 1) % corners.length] as Point;
      const inside = (x: number, y: number) =>
        ((q[i] - p[i]) * (y - p[j]) - (q[j] - p[j]) * (x - p[i])) * Math.sign(turning);
      const [a, b] = [inside(ax, ay), inside(bx, by)];
      if (a < 0 && b < 0) {
        to = -1;
      } else if (a < 0) {
        from = Math.max(from, a / (a - b));
      } else if (b < 0) {
        to = Math.min(to, a / (a - b));
      }
    }
    if (to - from > 0.01) {
      const at = (t: number) => lift(ax + (bx - ax) * t, ay + (by - ay) * t, corners[0] as Point);
      out.push({ a: at(from), b: at(to), share });
    }
  }
  return out;
}

/** The two axes a face's veins are laid along, then the one it faces most. */
function veinAxes(normal: Point): readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] {
  const [x, y, z] = [Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2])];
  return z >= x && z >= y ? [0, 1, 2] : y >= x ? [2, 0, 1] : [1, 2, 0];
}

/** GLSL twin of `veinAxes`: where on play's vein network a point of the rock lies. */
export const STAGE_VEIN_GLSL = `
vec2 stageVeinPoint(vec3 p, vec3 n) {
  vec3 a = abs(n);
  return a.z >= a.x && a.z >= a.y ? p.xy : a.y >= a.x ? p.zx : p.yz;
}`;

/** A drifting stage rock of `mineral`, of radius about 1. */
export function stageRockMesh(seed: number, mineral: RockMineralId): StageMesh {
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
  for (const cuts of solids) {
    for (const cut of cuts) {
      const corners = faceOf(cut, cuts);
      if (corners.length < 3) {
        continue;
      }
      const middle = corners.reduce<[number, number, number]>(
        (sum, p) => [
          sum[0] + p[0] / corners.length,
          sum[1] + p[1] / corners.length,
          sum[2] + p[2] / corners.length,
        ],
        [0, 0, 0]
      );
      const jitter = Math.min(0.999, facetJitter(seed, faces.length));
      faces.push({
        normal: cut.normal,
        jitter,
        corners,
        middle,
        veins: faceVeins(seed, mineral, corners, cut.normal),
      });
      for (const [i, p] of corners.entries()) {
        const q = corners[(i + 1) % corners.length] as Point;
        data.push(...middle, ...cut.normal, jitter, 0);
        data.push(...p, ...cut.normal, jitter, 1);
        data.push(...q, ...cut.normal, jitter, 1);
      }
    }
  }
  return {
    vertices: Float32Array.from(data),
    count: data.length / STAGE_FLOATS_PER_VERTEX,
    faces,
  };
}
