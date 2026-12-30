/**
 * Faceted relief meshes raised from flat outlines. A closed outline becomes a
 * shallow "pillow": the outline sits on the floor (z = 0) and the interior rises
 * with its distance from the outline, capped at the relief height. Faces are
 * flat-shaded, so every triangle carries one normal.
 *
 * Vertex layout (8 floats): x, y, z, edge, nx, ny, nz, material + jitter.
 * `edge` is 1 on the outline and 0 at the deepest interior point; the edge
 * shade and the soft drop shadow read it. `material` is an integer id; the fraction
 * is the facet's tone jitter.
 */

import { facetJitter } from './shading';

export const MESH_FLOATS_PER_VERTEX = 8;

export const MESH_MATERIAL = {
  /** Identity-colored body. */
  body: 0,
  /** Darker inset hardware: panels, bays, solar cells. */
  panel: 1,
  /** Glossy dark glass: lenses. */
  glass: 2,
  /** Unlit identity-colored emissive: lamps and eyes. */
  emissive: 3,
  /** Pale machined steel tinted toward the identity color: worn plate edges, bands, clamps. */
  metal: 4,
  /** Molten: the channels and the bed of Town Square's forge. */
  ember: 5,
  /** The dark gap between two plates, and cold coal. */
  seam: 6,
  /** Town Square's teal dock lamps and the studs on a dark lot's kerb. */
  lamp: 7,
  /** Painted plates of a building, which lie on a body that casts the shadow for them. */
  slate: 8,
  /** Identity-colored light that stays lit at a low glow: the blades of the Ricochet Court. */
  trim: 9,
  /**
   * Identity-colored shell of a small animal, on a body that casts the shadow for it. It has a rim
   * on the side away from the key (`shellRim`), and its tone reaches further than a body's.
   */
  shell: 10,
  /** A settlement's worn iron plates, the steel their edges are rubbed down to, and its hearth stone. */
  iron: 11,
  steel: 12,
  stone: 13,
} as const;
/** Materials from this id on, and slate, show their wear pixel by pixel (GL only; `WORN_GLSL`). */
export const WORN_FROM = MESH_MATERIAL.iron;
type MeshMaterial = (typeof MESH_MATERIAL)[keyof typeof MESH_MATERIAL];

export type Point2 = readonly [number, number];

function signedArea(points: readonly Point2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as Point2;
    const b = points[(i + 1) % points.length] as Point2;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function cross(o: Point2, a: Point2, b: Point2): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function pointInTriangle(p: Point2, a: Point2, b: Point2, c: Point2): boolean {
  const d1 = cross(a, b, p);
  const d2 = cross(b, c, p);
  const d3 = cross(c, a, p);
  return d1 >= 0 && d2 >= 0 && d3 >= 0;
}

/** Drop repeated closing points and collinear runs that would make zero-area ears. */
function cleanOutline(outline: readonly Point2[]): Point2[] {
  const points: Point2[] = [];
  for (const point of outline) {
    const last = points[points.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-9) {
      points.push(point);
    }
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (
    first &&
    last &&
    points.length > 1 &&
    Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-9
  ) {
    points.pop();
  }
  if (points.length < 3) {
    throw new Error('A faceted outline needs at least three distinct points');
  }
  return points;
}

/** Ear clipping for a simple polygon. Returns index triples, counter-clockwise. */
function triangulateOutline(outline: readonly Point2[]): {
  points: Point2[];
  triangles: [number, number, number][];
} {
  let points = cleanOutline(outline);
  if (signedArea(points) < 0) {
    points = points.slice().reverse();
  }
  const remaining = points.map((_, index) => index);
  const triangles: [number, number, number][] = [];
  let guard = 0;
  while (remaining.length > 3) {
    if (guard++ > points.length * points.length) {
      throw new Error('Outline is not a simple polygon; ear clipping found no ear');
    }
    let clipped = false;
    for (let i = 0; i < remaining.length; i++) {
      const ia = remaining[(i + remaining.length - 1) % remaining.length] as number;
      const ib = remaining[i] as number;
      const ic = remaining[(i + 1) % remaining.length] as number;
      const a = points[ia] as Point2;
      const b = points[ib] as Point2;
      const c = points[ic] as Point2;
      const turn = cross(a, b, c);
      if (turn <= 1e-12) {
        if (Math.abs(turn) <= 1e-12) {
          // Collinear vertex: drop it without emitting a sliver.
          remaining.splice(i, 1);
          clipped = true;
          break;
        }
        continue;
      }
      let contains = false;
      for (const other of remaining) {
        if (other !== ia && other !== ib && other !== ic) {
          if (pointInTriangle(points[other] as Point2, a, b, c)) {
            contains = true;
            break;
          }
        }
      }
      if (!contains) {
        triangles.push([ia, ib, ic]);
        remaining.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) {
      throw new Error('Outline is not a simple polygon; ear clipping found no ear');
    }
  }
  if (remaining.length === 3) {
    triangles.push([remaining[0] as number, remaining[1] as number, remaining[2] as number]);
  }
  return { points, triangles };
}

function distanceToSegment(p: Point2, a: Point2, b: Point2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  const t =
    length2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}

function distanceToOutline(p: Point2, points: readonly Point2[]): number {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    best = Math.min(
      best,
      distanceToSegment(p, points[i] as Point2, points[(i + 1) % points.length] as Point2)
    );
  }
  return best;
}

type Vertex3 = [number, number, number, number];

export interface MeshBuilder {
  readonly vertices: number[];
  seed: number;
  facets: number;
}

export function createMeshBuilder(seed: number): MeshBuilder {
  return { vertices: [], seed, facets: 0 };
}

/**
 * Append one flat-shaded face: a planar (or nearly planar) polygon fanned into
 * triangles that share one normal and one tone, so a quad never shows a seam.
 * The normal faces the viewer (+z); coincident corners are dropped.
 */
function addFace(
  builder: MeshBuilder,
  corners: readonly Vertex3[],
  material: MeshMaterial,
  fraction?: number
): void {
  const ring: Vertex3[] = [];
  for (const corner of corners) {
    const last = ring[ring.length - 1];
    if (!last || Math.hypot(corner[0] - last[0], corner[1] - last[1], corner[2] - last[2]) > 1e-9) {
      ring.push(corner);
    }
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (
    first &&
    last &&
    ring.length > 1 &&
    Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) <= 1e-9
  ) {
    ring.pop();
  }
  if (ring.length < 3) {
    return;
  }
  // Newell's method: a robust normal for any simple polygon.
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as Vertex3;
    const b = ring[(i + 1) % ring.length] as Vertex3;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-12) {
    return;
  }
  const sign = nz < 0 ? -1 : 1;
  nx = (nx / length) * sign;
  ny = (ny / length) * sign;
  nz = (nz / length) * sign;
  const tone = material + Math.min(0.999, fraction ?? facetJitter(builder.seed, builder.facets));
  builder.facets += 1;
  const anchor = ring[0] as Vertex3;
  for (let i = 1; i + 1 < ring.length; i++) {
    for (const vertex of [anchor, ring[i] as Vertex3, ring[i + 1] as Vertex3]) {
      builder.vertices.push(vertex[0], vertex[1], vertex[2], vertex[3], nx, ny, nz, tone);
    }
  }
}

/** Append one flat-shaded triangle; its normal faces the viewer (+z). */
function addFacet(
  builder: MeshBuilder,
  a: Vertex3,
  b: Vertex3,
  c: Vertex3,
  material: MeshMaterial
): void {
  addFace(builder, [a, b, c], material);
}

export interface PillowOptions {
  /** Height of the highest interior point, in outline units. */
  relief: number;
  /** Distance from the outline at which the relief reaches its cap. */
  rise: number;
  /** Floor height of the outline ring. */
  base?: number;
  material: MeshMaterial;
  /** Edge weight given to the outline ring (1 for silhouettes, lower for inset parts). */
  outlineEdge?: number;
}

/** Surface height of a pillow at `p`, for parts mounted on top of it. */
export function pillowHeightAt(
  outline: readonly Point2[],
  p: Point2,
  options: PillowOptions
): number {
  const points = cleanOutline(outline);
  return (
    (options.base ?? 0) + options.relief * Math.min(1, distanceToOutline(p, points) / options.rise)
  );
}

/**
 * Raise a closed outline into a faceted pillow. Each ear-clipped triangle is
 * fanned from its raised centroid; interior diagonals get a raised midpoint so
 * no crease drops to the floor inside the body.
 */
export function addPillow(
  builder: MeshBuilder,
  outline: readonly Point2[],
  options: PillowOptions
): void {
  const { points, triangles } = triangulateOutline(outline);
  const base = options.base ?? 0;
  const outlineEdge = options.outlineEdge ?? 1;
  const height = (p: Point2) => {
    const depth = Math.min(1, distanceToOutline(p, points) / options.rise);
    return { z: base + options.relief * depth, edge: outlineEdge * (1 - depth) };
  };
  const lift = (p: Point2): Vertex3 => {
    const h = height(p);
    return [p[0], p[1], h.z, h.edge];
  };
  const ring = (index: number): Vertex3 => {
    const p = points[index] as Point2;
    return [p[0], p[1], base, outlineEdge];
  };
  const isOutlineEdge = (i: number, j: number) => {
    const n = points.length;
    return (i + 1) % n === j || (j + 1) % n === i;
  };
  for (const [ia, ib, ic] of triangles) {
    const a = points[ia] as Point2;
    const b = points[ib] as Point2;
    const c = points[ic] as Point2;
    const centroid = lift([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]);
    const corners: Vertex3[] = [];
    for (const [from, to] of [
      [ia, ib],
      [ib, ic],
      [ic, ia],
    ] as const) {
      corners.push(ring(from));
      if (!isOutlineEdge(from, to)) {
        const p = points[from] as Point2;
        const q = points[to] as Point2;
        corners.push(lift([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]));
      }
    }
    for (let i = 0; i < corners.length; i++) {
      addFacet(
        builder,
        corners[i] as Vertex3,
        corners[(i + 1) % corners.length] as Vertex3,
        centroid,
        options.material
      );
    }
  }
}

/** Corner `index` of a convex outline that turns `turn` (1 or -1), moved `depth` in from both its sides. */
function insetCorner(
  points: readonly Point2[],
  turn: number,
  index: number,
  depth: number
): Point2 {
  const count = points.length;
  const p = points[index] as Point2;
  const before = points[(index + count - 1) % count] as Point2;
  const after = points[(index + 1) % count] as Point2;
  const inLength = Math.hypot(p[0] - before[0], p[1] - before[1]);
  const outLength = Math.hypot(after[0] - p[0], after[1] - p[1]);
  const ax = (-(p[1] - before[1]) / inLength) * turn;
  const ay = ((p[0] - before[0]) / inLength) * turn;
  const bx = (-(after[1] - p[1]) / outLength) * turn;
  const by = ((after[0] - p[0]) / outLength) * turn;
  const share = depth / (1 + ax * bx + ay * by);
  return [p[0] + (ax + bx) * share, p[1] + (ay + by) * share];
}

/** A flat face over a convex outline at the height `top` gives, of tone `tone` (0..1). */
export function addSheet(
  builder: MeshBuilder,
  outline: readonly Point2[],
  top: (p: Point2) => number,
  material: MeshMaterial,
  tone = 0.5
): void {
  const corners = cleanOutline(outline).map((p): Vertex3 => [p[0], p[1], top(p), 0]);
  addFace(builder, corners, material, tone);
}

/**
 * One deck plate over a convex outline: a dark face at the height `top` gives, with an edge of
 * `edge` `wear` wide falling away from it all round. `tone` is where it lies in its material's
 * range, 0..1. Ten triangles for four corners: a deck takes many. `face` is what it is cut from.
 */
export function addPlate(
  builder: MeshBuilder,
  outline: readonly Point2[],
  wear: number,
  top: (p: Point2) => number,
  tone: number,
  edge: MeshMaterial,
  face: MeshMaterial = MESH_MATERIAL.panel
): void {
  const points = cleanOutline(outline);
  const turn = Math.sign(signedArea(points));
  const ring = (depth: number, fall: number) =>
    points.map((_, i): Vertex3 => {
      const q = insetCorner(points, turn, i, depth);
      return [q[0], q[1], top(q) - fall, 0];
    });
  const [foot, brow] = [ring(0, wear * 0.9), ring(wear, 0)];
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    const side = [foot[i], foot[j], brow[j], brow[i]] as Vertex3[];
    addFace(builder, side, edge, tone);
  }
  addFace(builder, brow, face, tone);
}

/** A ring's part between two distances from the middle, from turn `from` to turn `to`. */
export interface RingPart {
  near: number;
  far: number;
  from: number;
  to: number;
}

/** No piece of a ring turns more than this (radians), so its edges read as round. */
const RING_CUT = Math.PI / 48;

/**
 * A plate bent round a ring: a face at the height `top` gives and a worn edge `wear` wide falling
 * away from it all round, both cut fine enough that the ring is smooth.
 */
export function addRingPlate(
  builder: MeshBuilder,
  { near, far, from, to }: Readonly<RingPart>,
  wear: number,
  top: (p: Point2) => number,
  tone: number,
  edge: MeshMaterial,
  face: MeshMaterial
): void {
  const at = (reach: number, angle: number, drop: number): Vertex3 => {
    const p: Point2 = [Math.cos(angle) * reach, Math.sin(angle) * reach];
    return [p[0], p[1], top(p) - drop, 0];
  };
  const fall = wear * 0.9;
  const cuts = Math.max(1, Math.ceil((to - from) / RING_CUT));
  // Its ends are as worn as its rims.
  const turns = Array.from({ length: cuts + 1 }, (_, n) => {
    const angle = from + ((to - from) * n) / cuts;
    const inner = Math.min(to - wear / near, Math.max(from + wear / near, angle));
    const outer = Math.min(to - wear / far, Math.max(from + wear / far, angle));
    return { angle, inner, outer };
  });
  for (let n = 0; n < cuts; n++) {
    const a = turns[n] as (typeof turns)[number];
    const b = turns[n + 1] as (typeof turns)[number];
    const rows = [
      [at(near, a.angle, fall), at(near, b.angle, fall)],
      [at(near + wear, a.inner, 0), at(near + wear, b.inner, 0)],
      [at(far - wear, a.outer, 0), at(far - wear, b.outer, 0)],
      [at(far, a.angle, fall), at(far, b.angle, fall)],
    ] as const;
    for (let r = 0; r < 3; r++) {
      const [low, high] = [rows[r], rows[r + 1]] as [readonly Vertex3[], readonly Vertex3[]];
      const side = [low[0], low[1], high[1], high[0]] as Vertex3[];
      addFace(builder, side, r === 1 ? face : edge, tone);
    }
  }
  for (const end of [turns[0], turns[cuts]] as (typeof turns)[number][]) {
    const side = [
      at(near, end.angle, fall),
      at(near + wear, end.inner, 0),
      at(far - wear, end.outer, 0),
      at(far, end.angle, fall),
    ];
    addFace(builder, side, edge, tone);
  }
}

/** The low edge of a body: a flat quad whose first two corners lie on the outline, so its shadow is soft there. */
export function addSkirt(
  builder: MeshBuilder,
  [a, b, c, d]: readonly Point2[],
  top: (p: Point2) => number = () => 0.01
): void {
  const at = (p: Point2 | undefined, edge: number): Vertex3 => {
    const [x, y] = p as Point2;
    return [x, y, top([x, y]), edge];
  };
  addFace(builder, [at(a, 1), at(b, 1), at(c, 0), at(d, 0)], MESH_MATERIAL.body);
}

/** A faceted dome over an ellipse, sitting at `base`. */
export function addDome(
  builder: MeshBuilder,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  base: number,
  relief: number,
  material: MeshMaterial,
  steps = 8
): void {
  const ring: Point2[] = [];
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
  }
  const apex: Vertex3 = [cx, cy, base + relief, 0];
  for (let i = 0; i < steps; i++) {
    const p = ring[i] as Point2;
    const q = ring[(i + 1) % steps] as Point2;
    addFacet(builder, [p[0], p[1], base, 0.6], [q[0], q[1], base, 0.6], apex, material);
  }
}

/** Largest planar distance of any vertex from the mesh origin. */
export function meshPlanarExtent(vertices: ArrayLike<number>): number {
  let extent = 0;
  for (let i = 0; i < vertices.length; i += MESH_FLOATS_PER_VERTEX) {
    extent = Math.max(extent, Math.hypot(vertices[i] as number, vertices[i + 1] as number));
  }
  return extent;
}

/** Rescale a mesh so its farthest planar point sits exactly at radius 1. */
export function normalizeMeshExtent(vertices: number[]): void {
  const extent = meshPlanarExtent(vertices);
  if (!(extent > 0)) {
    throw new Error('A mesh needs a positive extent');
  }
  for (let i = 0; i < vertices.length; i += MESH_FLOATS_PER_VERTEX) {
    vertices[i] = (vertices[i] as number) / extent;
    vertices[i + 1] = (vertices[i + 1] as number) / extent;
    vertices[i + 2] = (vertices[i + 2] as number) / extent;
  }
}
