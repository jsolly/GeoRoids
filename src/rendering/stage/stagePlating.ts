/**
 * Machined plating for the menu stage's hulls. Play draws a ship a few dozen pixels wide, where
 * a facet is the finest detail that reads; the stage draws the same ship hundreds of pixels
 * wide, where a bare facet looks like cut paper. This cuts each large facet of the play mesh
 * into plates on a grid fixed to the hull, sinks a dark seam between them and turns a bevel
 * along every plate edge to catch the light. The silhouette and the facets' own planes never
 * move, so the hero stays visibly the ship you fly. It is plain geometry, so the WebGL2 stage
 * and the Canvas 2D twin draw the same plates.
 */

import { MESH_MATERIAL } from '../scene/meshGeometry';
import { facetHash } from '../scene/shading';

export type Vec3 = readonly [number, number, number];

export interface StageTriangle {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly c: Vec3;
  readonly normal: Vec3;
  /** Material id plus tone jitter, as the stage vertex layout carries it. */
  readonly tone: number;
  /** Outline weight at each corner. */
  readonly edges: Vec3;
}

export interface HullFacet {
  readonly corners: readonly [Vec3, Vec3, Vec3];
  readonly normal: Vec3;
  readonly material: number;
  readonly tone: number;
  readonly edges: Vec3;
}

/** Plating scale, in model radii. */
const PLATE = {
  /** Plate length along the hull and width across it. */
  length: 0.3,
  width: 0.18,
  /** Half the dark gap between two plates, and the bevel inside it. */
  seam: 0.0018,
  bevel: 0.006,
  /** How far a bevel turns away from its plate's face. */
  bevelTurn: 0.75,
  /** Facets smaller than this keep a single face: they are already fine detail. */
  minArea: 0.0035,
  /** Two facets this parallel are one surface: no seam runs along the edge they share. */
  coplanar: 0.996,
  /** Spread of tone between neighbouring plates. */
  toneRange: 0.24,
  /** Of every hundred plates, how many are bare metal, and how many dark access hatches. */
  metalShare: 9,
  hatchShare: 9,
  /** A hatch bigger than this is a louvred vent of this many slats. */
  ventArea: 0.012,
  slats: 5,
  /** Livery bands painted across the hull, aft to fore along its length. */
  livery: [
    [-0.2, -0.08],
    [-0.05, -0.02],
  ],
} as const;

const PLATED: ReadonlySet<number> = new Set([
  MESH_MATERIAL.body,
  MESH_MATERIAL.panel,
  MESH_MATERIAL.metal,
  MESH_MATERIAL.paint,
]);

/** A corner of a plate being cut: position, outline weight, and whether the edge to the next corner is a seam. */
interface Corner {
  readonly p: Vec3;
  readonly edge: number;
  readonly seam: boolean;
}

function mix(a: Corner, b: Corner, t: number, seam: boolean): Corner {
  return {
    p: [
      a.p[0] + (b.p[0] - a.p[0]) * t,
      a.p[1] + (b.p[1] - a.p[1]) * t,
      a.p[2] + (b.p[2] - a.p[2]) * t,
    ],
    edge: a.edge + (b.edge - a.edge) * t,
    seam,
  };
}

/** Keep the part of a convex polygon where `side * (p[axis] - at) >= 0`; the cut is a seam. */
function clip(polygon: readonly Corner[], axis: 0 | 1, at: number, side: 1 | -1): Corner[] {
  const out: Corner[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i] as Corner;
    const b = polygon[(i + 1) % polygon.length] as Corner;
    const da = side * (a.p[axis] - at);
    const db = side * (b.p[axis] - at);
    if (da >= 0) {
      if (db >= 0) {
        out.push(a);
      } else {
        out.push(a, mix(a, b, da / (da - db), true));
      }
    } else if (db > 0) {
      out.push(mix(a, b, da / (da - db), a.seam));
    }
  }
  return out;
}

function area(polygon: readonly Corner[], n: Vec3): number {
  const o = (polygon[0] as Corner).p;
  let sum = 0;
  for (let i = 1; i + 1 < polygon.length; i++) {
    const a = (polygon[i] as Corner).p;
    const b = (polygon[i + 1] as Corner).p;
    const ux = a[0] - o[0];
    const uy = a[1] - o[1];
    const uz = a[2] - o[2];
    const vx = b[0] - o[0];
    const vy = b[1] - o[1];
    const vz = b[2] - o[2];
    sum += (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
  }
  return Math.abs(sum) / 2;
}

/** Unit directions in the plate's plane, one per edge, pointing into the plate. */
function inwards(polygon: readonly Corner[], n: Vec3): Vec3[] {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const corner of polygon) {
    cx += corner.p[0] / polygon.length;
    cy += corner.p[1] / polygon.length;
    cz += corner.p[2] / polygon.length;
  }
  return polygon.map((a, i) => {
    const b = polygon[(i + 1) % polygon.length] as Corner;
    const dx = b.p[0] - a.p[0];
    const dy = b.p[1] - a.p[1];
    const dz = b.p[2] - a.p[2];
    let x = n[1] * dz - n[2] * dy;
    let y = n[2] * dx - n[0] * dz;
    let z = n[0] * dy - n[1] * dx;
    const length = Math.hypot(x, y, z) || 1;
    const sign = x * (cx - a.p[0]) + y * (cy - a.p[1]) + z * (cz - a.p[2]) < 0 ? -1 : 1;
    x *= sign / length;
    y *= sign / length;
    z *= sign / length;
    return [x, y, z] as const;
  });
}

/**
 * The polygon with each seam edge moved `by` inward, corner for corner; null when a corner
 * would cross another edge, which is a plate too thin to bevel.
 */
function inset(
  polygon: readonly Corner[],
  inward: readonly Vec3[],
  by: number
): readonly Corner[] | null {
  const count = polygon.length;
  const out: Corner[] = [];
  for (let i = 0; i < count; i++) {
    const corner = polygon[i] as Corner;
    const before = (i + count - 1) % count;
    const a = inward[before] as Vec3;
    const b = inward[i] as Vec3;
    const da = (polygon[before] as Corner).seam ? by : 0;
    const db = corner.seam ? by : 0;
    // Solve for the in-plane move m = s·a + t·b with m·a = da and m·b = db.
    const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const det = 1 - dot * dot;
    if (det < 0.02) {
      // Edges in line with one another (or folded back on one another) have no mitre.
      if (dot < 0) {
        return null;
      }
      const d = Math.max(da, db);
      out.push({
        ...corner,
        p: [corner.p[0] + a[0] * d, corner.p[1] + a[1] * d, corner.p[2] + a[2] * d],
      });
      continue;
    }
    const s = (da - dot * db) / det;
    const t = (db - dot * da) / det;
    out.push({
      ...corner,
      p: [
        corner.p[0] + s * a[0] + t * b[0],
        corner.p[1] + s * a[1] + t * b[1],
        corner.p[2] + s * a[2] + t * b[2],
      ],
    });
  }
  for (let i = 0; i < count; i++) {
    const p = (polygon[i] as Corner).p;
    const q = (polygon[(i + 1) % count] as Corner).p;
    const r = (out[i] as Corner).p;
    const s = (out[(i + 1) % count] as Corner).p;
    const along =
      (q[0] - p[0]) * (s[0] - r[0]) + (q[1] - p[1]) * (s[1] - r[1]) + (q[2] - p[2]) * (s[2] - r[2]);
    if (along <= 0) {
      return null;
    }
  }
  return out;
}

function fan(
  out: StageTriangle[],
  polygon: readonly Corner[],
  normal: Vec3,
  material: number,
  jitter: number
): void {
  const tone = material + Math.min(0.999, jitter);
  const first = polygon[0] as Corner;
  for (let i = 1; i + 1 < polygon.length; i++) {
    const b = polygon[i] as Corner;
    const c = polygon[i + 1] as Corner;
    out.push({
      a: first.p,
      b: b.p,
      c: c.p,
      normal,
      tone,
      edges: [first.edge, b.edge, c.edge],
    });
  }
}

/**
 * One plate from a convex polygon in the plane of `normal`: its face, with a dark seam and a
 * lit bevel along every edge marked as a seam. A plate too thin for them keeps a plain face.
 */
export function pushPlate(
  out: StageTriangle[],
  polygon: readonly Corner[],
  normal: Vec3,
  material: number,
  jitter: number,
  scale = 1
): void {
  const inward = inwards(polygon, normal);
  const gap = inset(polygon, inward, PLATE.seam * scale);
  const face = gap && inset(polygon, inward, (PLATE.seam + PLATE.bevel) * scale);
  if (!gap || !face) {
    fan(out, polygon, normal, material, jitter);
    return;
  }
  fan(out, face, normal, material, jitter);
  for (let i = 0; i < polygon.length; i++) {
    if (!(polygon[i] as Corner).seam) {
      continue;
    }
    const j = (i + 1) % polygon.length;
    const into = inward[i] as Vec3;
    const x = normal[0] - into[0] * PLATE.bevelTurn;
    const y = normal[1] - into[1] * PLATE.bevelTurn;
    const z = normal[2] - into[2] * PLATE.bevelTurn;
    const length = Math.hypot(x, y, z);
    fan(
      out,
      [polygon[i], polygon[j], gap[j], gap[i]] as Corner[],
      normal,
      MESH_MATERIAL.seam,
      jitter
    );
    fan(
      out,
      [gap[i], gap[j], face[j], face[i]] as Corner[],
      [x / length, y / length, z / length],
      material,
      jitter
    );
  }
}

/** A plate cut into slats across the hull: a cooling vent. */
function pushVent(
  out: StageTriangle[],
  plate: readonly Corner[],
  normal: Vec3,
  jitter: number
): void {
  const xs = plate.map((corner) => corner.p[0]);
  const from = Math.min(...xs);
  const step = (Math.max(...xs) - from) / PLATE.slats;
  for (let i = 0; i < PLATE.slats; i++) {
    const slat = clip(clip(plate, 0, from + i * step, 1), 0, from + (i + 1) * step, -1);
    if (slat.length >= 3 && area(slat, normal) > 1e-6) {
      pushPlate(out, slat, normal, MESH_MATERIAL.panel, jitter);
    }
  }
}

/** The same corner from two facets, however their floats rounded. */
function cornerKey(p: Vec3): string {
  return `${Math.round(p[0] * 2048)},${Math.round(p[1] * 2048)},${Math.round(p[2] * 2048)}`;
}

function edgeKey(a: Vec3, b: Vec3): string {
  const p = cornerKey(a);
  const q = cornerKey(b);
  return p < q ? `${p}|${q}` : `${q}|${p}`;
}

/** Paint the livery bands across a strip of hull, returning what lies between them. */
function pushLivery(
  out: StageTriangle[],
  strip: readonly Corner[],
  facet: HullFacet
): readonly (readonly Corner[])[] {
  const bare: (readonly Corner[])[] = [];
  let rest = strip;
  for (const [aft, fore] of PLATE.livery) {
    const behind = clip(rest, 0, aft, -1);
    const band = clip(clip(rest, 0, aft, 1), 0, fore, -1);
    if (behind.length >= 3) {
      bare.push(behind);
    }
    if (band.length >= 3 && area(band, facet.normal) > 1e-6) {
      pushPlate(out, band, facet.normal, MESH_MATERIAL.livery, facet.tone);
    }
    rest = clip(rest, 0, fore, 1);
  }
  if (rest.length >= 3) {
    bare.push(rest);
  }
  return bare;
}

/** Cut a hull's facets into plates. */
export function plateHull(facets: readonly HullFacet[], seed: number): StageTriangle[] {
  const neighbours = new Map<string, HullFacet[]>();
  for (const facet of facets) {
    for (let k = 0; k < 3; k++) {
      const key = edgeKey(facet.corners[k] as Vec3, facet.corners[(k + 1) % 3] as Vec3);
      const list = neighbours.get(key);
      if (list) {
        list.push(facet);
      } else {
        neighbours.set(key, [facet]);
      }
    }
  }
  /** Whether the hull carries on in the same plane and material across this edge. */
  const continues = (facet: HullFacet, k: number): boolean =>
    (
      neighbours.get(edgeKey(facet.corners[k] as Vec3, facet.corners[(k + 1) % 3] as Vec3)) ?? []
    ).some(
      (other) =>
        other !== facet &&
        other.material === facet.material &&
        other.normal[0] * facet.normal[0] +
          other.normal[1] * facet.normal[1] +
          other.normal[2] * facet.normal[2] >
          PLATE.coplanar
    );
  const out: StageTriangle[] = [];
  for (const facet of facets) {
    const whole: Corner[] = facet.corners.map((p, k) => ({
      p,
      edge: facet.edges[k] as number,
      seam: !continues(facet, k),
    }));
    if (!PLATED.has(facet.material) || area(whole, facet.normal) < PLATE.minArea) {
      fan(out, whole, facet.normal, facet.material, facet.tone);
      continue;
    }
    const ys = whole.map((corner) => corner.p[1]);
    const from = Math.round(Math.min(...ys) / PLATE.width);
    const to = Math.round(Math.max(...ys) / PLATE.width);
    for (let row = from; row <= to; row++) {
      // Rows count from the keel, so port and starboard carry mirrored plates.
      const mirrored = Math.abs(row);
      const strip = clip(
        clip(whole, 1, (row - 0.5) * PLATE.width, 1),
        1,
        (row + 0.5) * PLATE.width,
        -1
      );
      if (strip.length < 3) {
        continue;
      }
      const painted =
        facet.material === MESH_MATERIAL.paint || facet.material === MESH_MATERIAL.body;
      for (const bare of painted ? pushLivery(out, strip, facet) : [strip]) {
        const shift = (facetHash(seed, mirrored) / 4294967296) * PLATE.length;
        const xs = bare.map((corner) => corner.p[0] - shift);
        const first = Math.floor(Math.min(...xs) / PLATE.length);
        const last = Math.floor(Math.max(...xs) / PLATE.length);
        for (let column = first; column <= last; column++) {
          const plate = clip(
            clip(bare, 0, column * PLATE.length + shift, 1),
            0,
            (column + 1) * PLATE.length + shift,
            -1
          );
          if (plate.length < 3 || area(plate, facet.normal) < 1e-5) {
            continue;
          }
          const dice = facetHash(seed + 977 * (mirrored + 1), column);
          const jitter = ((dice >>> 8) / 16777216) * PLATE.toneRange;
          const roll = dice % 100;
          let material = facet.material;
          if (painted && roll < PLATE.metalShare) {
            material = MESH_MATERIAL.metal;
          } else if (painted && roll < PLATE.metalShare + PLATE.hatchShare) {
            material = MESH_MATERIAL.panel;
          }
          if (
            material === MESH_MATERIAL.panel &&
            painted &&
            area(plate, facet.normal) > PLATE.ventArea
          ) {
            pushVent(out, plate, facet.normal, jitter);
          } else {
            pushPlate(out, plate, facet.normal, material, jitter);
          }
        }
      }
    }
  }
  return out;
}
