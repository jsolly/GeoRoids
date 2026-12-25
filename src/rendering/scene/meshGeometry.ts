/**
 * Faceted relief meshes raised from flat outlines. A closed outline becomes a
 * shallow "pillow": the outline sits on the floor (z = 0) and the interior rises
 * with its distance from the outline, capped at the relief height. Faces are
 * flat-shaded, so every triangle carries one normal.
 *
 * Vertex layout (8 floats): x, y, z, edge, nx, ny, nz, material + jitter.
 * `edge` is 1 on the outline and 0 at the deepest interior point; the rim term
 * and the soft drop shadow read it. `material` is an integer id; the fraction
 * is the facet's tone jitter.
 */

import { facetJitter } from './shading';

export const MESH_FLOATS_PER_VERTEX = 8;

export const MESH_MATERIAL = {
  /** Identity-colored body. */
  body: 0,
  /** Darker inset hardware: panels, bays, solar cells. */
  panel: 1,
  /** Glossy dark glass: canopies and lenses. */
  glass: 2,
  /** Unlit identity-colored emissive: engine bells, lamps. */
  emissive: 3,
  /** Pale machined steel tinted toward the identity color: frames, nacelles, mounts. */
  metal: 4,
  /** Saturated identity-colored running lights that stay lit while the engines idle. */
  trim: 5,
  /** Deep, glossy crew paint: the identity color saturated under a clear coat. */
  paint: 6,
  /** Navigation beacons: crew-colored lamps that strobe (`beaconStrobe`) while the hull flies. */
  beacon: 7,
  /**
   * One cargo-bay cell: a steel hatch while empty, a lit gold crate once the hold
   * fills past it (`fillCargoCell`). Its tone fraction is the cell's place in the
   * fill order, aft to fore, rather than a jitter.
   */
  cargo: 8,
  /** Enamel panels in the pilot's callsign color (`accentPaint`). */
  accent: 9,
  /** Off-white ceramic: heat tiles, hazard bars and stripes. */
  ceramic: 10,
  /** The heat-soaked lining of an engine bell. */
  ember: 11,
  /** The dark gap between two hull plates on the menu stage. */
  seam: 12,
  /** The gold livery bands painted round a menu-stage hull. */
  livery: 13,
  /** Town Square's teal dock lamps and the studs on a dark lot's kerb. */
  lamp: 14,
  /** `paint` on a building's plates, which lie on a body that casts the shadow for them. */
  slate: 15,
} as const;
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

/** The low edge of a body: a flat quad whose first two corners lie on the outline, so its shadow is soft there. */
export function addSkirt(builder: MeshBuilder, [a, b, c, d]: readonly Point2[]): void {
  const at = (p: Point2 | undefined, edge: number): Vertex3 => [...(p as Point2), 0.01, edge];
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
  steps = 8,
  smooth = false
): void {
  const from = builder.vertices.length;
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
  if (smooth) {
    smoothNormals(builder, from);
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

/** One cross-section of a loft, in the floor plane. */
export interface LoftStation {
  x: number;
  y: number;
  /** Half the section's width along the loft's across direction. */
  halfWidth: number;
  /** Height of the section's crown above its base. */
  height: number;
  /** Floor height of the section; 0 unless the part sits on another. */
  base?: number;
}

interface LoftOptions {
  /**
   * The section, from one side to the other, as [across fraction -1..1, height
   * fraction 0..1]. Each pair of neighbouring points is one band of flat faces.
   */
  profile: readonly Point2[];
  /** One material for every band, or one per band (profile length - 1). */
  material: MeshMaterial | readonly MeshMaterial[];
  /**
   * Unit direction the profile spans in the floor plane. Defaults to the left
   * normal of the path, so a profile runs from the path's right to its left.
   */
  across?: Point2;
  /** Edge weight of the floor points (1 for silhouettes, lower for parts on top). */
  outlineEdge?: number;
  /** Build the part's mirror image across the long axis (y → −y), section and all. */
  mirror?: boolean;
  /**
   * Round the part's shading: each corner takes the mean normal of the faces
   * meeting there, so a canopy or a tube carries a highlight that slides across
   * it as the hull turns and banks, instead of one facet flashing at a time.
   */
  smooth?: boolean;
  /** The tone fraction every face carries instead of a jitter: a cargo cell's fill order. */
  fraction?: number;
}

/**
 * Give every vertex appended since `from` the mean normal of the faces that
 * share its position, turning flat faces into one smoothly shaded surface.
 */
function smoothNormals(builder: MeshBuilder, from: number): void {
  const v = builder.vertices;
  const sums = new Map<string, [number, number, number]>();
  const key = (i: number) =>
    `${Math.round((v[i] as number) * 1e5)},${Math.round((v[i + 1] as number) * 1e5)},${Math.round((v[i + 2] as number) * 1e5)}`;
  for (let i = from; i < v.length; i += MESH_FLOATS_PER_VERTEX) {
    const k = key(i);
    const sum = sums.get(k) ?? [0, 0, 0];
    sum[0] += v[i + 4] as number;
    sum[1] += v[i + 5] as number;
    sum[2] += v[i + 6] as number;
    sums.set(k, sum);
  }
  for (let i = from; i < v.length; i += MESH_FLOATS_PER_VERTEX) {
    const sum = sums.get(key(i)) as [number, number, number];
    const length = Math.hypot(sum[0], sum[1], sum[2]);
    if (length > 1e-9) {
      v[i + 4] = sum[0] / length;
      v[i + 5] = sum[1] / length;
      v[i + 6] = sum[2] / length;
    }
  }
}

/** Chamfered box: steep sides, bevels and a broad flat top that catches one highlight. */
export const LOFT_PROFILE = {
  box: [
    [-1, 0],
    [-0.86, 0.62],
    [-0.5, 1],
    [0.5, 1],
    [0.86, 0.62],
    [1, 0],
  ],
  /**
   * Armoured box: steep sides and bevels under a shallow centre crease, so a
   * broad top reads as two planes, one catching the key light and one turned away.
   */
  armor: [
    [-1, 0],
    [-0.88, 0.58],
    [-0.56, 0.9],
    [0, 1],
    [0.56, 0.9],
    [0.88, 0.58],
    [1, 0],
  ],
  /** Armour plate: a broad flat top between narrow bevels. */
  plate: [
    [-1, 0],
    [-0.88, 1],
    [0.88, 1],
    [1, 0],
  ],
  /** Gabled: a centre crease splits the part into a lit half and a shaded half. */
  ridge: [
    [-1, 0],
    [-0.62, 0.72],
    [0, 1],
    [0.62, 0.72],
    [1, 0],
  ],
  /** Round tube: nacelles, pods and drums. */
  tube: [
    [-1, 0],
    [-0.87, 0.5],
    [-0.5, 0.87],
    [0, 1],
    [0.5, 0.87],
    [0.87, 0.5],
    [1, 0],
  ],
} as const satisfies Record<string, readonly Point2[]>;

function stationAcross(stations: readonly LoftStation[], index: number): Point2 {
  const before = stations[Math.max(0, index - 1)] as LoftStation;
  const after = stations[Math.min(stations.length - 1, index + 1)] as LoftStation;
  const dx = after.x - before.x;
  const dy = after.y - before.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) {
    throw new Error('A loft path needs distinct stations');
  }
  return [-dy / length, dx / length];
}

/**
 * Sweep a section profile through stations: the machined, flat-faceted parts
 * hulls are assembled from. A station of zero width closes the loft to a point.
 */
export function addLoft(
  builder: MeshBuilder,
  stations: readonly LoftStation[],
  options: LoftOptions
): void {
  if (stations.length < 2) {
    throw new Error('A loft needs at least two stations');
  }
  const profile = options.profile;
  const bands = profile.length - 1;
  const materials =
    typeof options.material === 'number' ? null : (options.material as readonly MeshMaterial[]);
  if (materials && materials.length !== bands) {
    throw new Error(`A loft with ${bands} bands needs ${bands} materials`);
  }
  const outlineEdge = options.outlineEdge ?? 1;
  const flip = options.mirror === true ? -1 : 1;
  const from = builder.vertices.length;
  const rings: Vertex3[][] = stations.map((station, index) => {
    const [ax, ay] = options.across ?? stationAcross(stations, index);
    const base = station.base ?? 0;
    return profile.map(([u, v]) => [
      station.x + ax * station.halfWidth * u,
      (station.y + ay * station.halfWidth * u) * flip,
      base + station.height * v,
      outlineEdge * (1 - v),
    ]);
  });
  for (let i = 0; i + 1 < rings.length; i++) {
    const near = rings[i] as Vertex3[];
    const far = rings[i + 1] as Vertex3[];
    for (let k = 0; k < bands; k++) {
      addFace(
        builder,
        [near[k] as Vertex3, near[k + 1] as Vertex3, far[k + 1] as Vertex3, far[k] as Vertex3],
        materials ? (materials[k] as MeshMaterial) : (options.material as MeshMaterial),
        options.fraction
      );
    }
  }
  if (options.smooth === true) {
    smoothNormals(builder, from);
  }
}
