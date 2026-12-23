/**
 * Solid models for the menu stage. Ships come from the play mesh atlas, so the
 * hero on the title is the ship you fly (art canon, "Menu stage"); on the stage
 * a model keeps its facets but gets its full height and a hull wall below its
 * outline, so a perspective camera sees a solid craft rather than a relief.
 * Pedestals, the turntable and the drifting rocks are raised here from the same
 * facet rules: flat-shaded triangles, a material id with its tone jitter, and
 * an edge weight the rim light reads.
 *
 * Vertex layout (8 floats): x, y, z, nx, ny, nz, material + jitter, edge.
 */

import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { type MeshEntry, meshAtlas } from '../scene/meshes';
import { MESH_FLOATS_PER_VERTEX, MESH_MATERIAL } from '../scene/meshGeometry';
import {
  ROCK_FACETS_PER_VERTEX,
  type RockForm,
  rockCorner,
  rockFacetIsEmpty,
} from '../scene/rockGeometry';
import { facetJitter } from '../scene/shading';
import { shipMesh } from '../scene/shipFits';
import {
  type HullFacet,
  plateHull,
  pushPlate,
  type StageTriangle,
  type Vec3,
} from './stagePlating';

export const STAGE_FLOATS_PER_VERTEX = 8;

export interface StageMesh {
  readonly vertices: Float32Array;
  readonly count: number;
}

/** The stage gives a ship this much more height than play's shallow relief allows. */
const STAGE_RELIEF = 1.5;
/**
 * The hull below a stage ship's outline, in model radii: a running-light band, a short
 * armour belt, then a belly drawn in to a keel this share of the outline.
 */
const TRIM_BAND = 0.02;
const HULL_BELT = 0.075;
const HULL_DEPTH = 0.21;
const KEEL_SHARE = 0.7;

class StageMeshBuilder {
  private readonly triangles: StageTriangle[] = [];
  private facets = 0;

  /** `plated` false leaves plates and hulls uncut: a seventh of the facets. */
  constructor(
    private readonly seed: number,
    private readonly plated = true
  ) {}

  /**
   * One flat facet. `up` orients it: +1 faces it toward +z (the default for
   * tops), -1 toward -z (undersides), 0 keeps the winding's own normal.
   */
  facet(a: Vec3, b: Vec3, c: Vec3, material: number, edges: Vec3, up: 1 | 0 | -1 = 1): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-12) {
      return;
    }
    if ((up === 1 && nz < 0) || (up === -1 && nz > 0)) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    this.triangles.push({
      a,
      b,
      c,
      normal: [nx / length, ny / length, nz / length],
      tone: material + Math.min(0.999, facetJitter(this.seed, this.facets)),
      edges,
    });
    this.facets += 1;
  }

  /** A flat machined plate facing up: a dark seam and a lit bevel run round its edge. */
  plate(points: readonly Vec3[], material: number, jitter: number, scale: number): void {
    const corners = points.map((p) => ({ p, edge: 0, seam: this.plated }));
    pushPlate(this.triangles, corners, [0, 0, 1], material, jitter, scale);
  }

  /** Cut every facet so far into hull plates (`stagePlating.ts`). */
  plateHull(): void {
    if (!this.plated) {
      return;
    }
    const facets = this.triangles.map((triangle): HullFacet => {
      const material = Math.floor(triangle.tone + 0.001);
      return {
        corners: [triangle.a, triangle.b, triangle.c],
        normal: triangle.normal,
        material,
        tone: triangle.tone - material,
        edges: triangle.edges,
      };
    });
    this.triangles.length = 0;
    this.triangles.push(...plateHull(facets, this.seed));
  }

  /**
   * A wall quad between two floor points, its normal turned away from `inside`; `foot` draws
   * its lower edge in toward `inside`.
   */
  wall(
    p: readonly [number, number],
    q: readonly [number, number],
    top: number,
    bottom: number,
    inside: readonly [number, number],
    material: number,
    edge: number,
    foot = 1
  ): void {
    const mx = (p[0] + q[0]) / 2 - inside[0];
    const my = (p[1] + q[1]) / 2 - inside[1];
    // Wind so the cross product points outward.
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const outward = dy * mx - dx * my > 0;
    const [a, b] = outward ? [p, q] : [q, p];
    const low = (point: readonly [number, number]): Vec3 => [
      inside[0] + (point[0] - inside[0]) * foot,
      inside[1] + (point[1] - inside[1]) * foot,
      bottom,
    ];
    this.facet([a[0], a[1], top], low(a), [b[0], b[1], top], material, [edge, 0, edge], 0);
    this.facet([b[0], b[1], top], low(a), low(b), material, [edge, 0, 0], 0);
  }

  build(): StageMesh {
    const vertices = new Float32Array(this.triangles.length * 3 * STAGE_FLOATS_PER_VERTEX);
    let at = 0;
    for (const { a, b, c, normal, tone, edges } of this.triangles) {
      for (const [index, corner] of [a, b, c].entries()) {
        vertices.set([...corner, ...normal, tone, edges[index] as number], at);
        at += STAGE_FLOATS_PER_VERTEX;
      }
    }
    return { vertices, count: this.triangles.length * 3 };
  }
}

/**
 * A play ship, as it is fitted, as a stage model: the atlas facets at full height, plus a
 * hull wall under the outline, all cut into machined plates when `plated`. Radius stays 1,
 * so instance scale is the hull radius.
 */
export function stageShipMesh(kit: ShipKitId, loadout: ShipLoadout, plated: boolean): StageMesh {
  const atlas = meshAtlas();
  const entry = shipMesh(kit, null, loadout);
  const builder = new StageMeshBuilder(atlas.entries[kit].base + 7, plated);
  const source = atlas.vertices;
  const stride = MESH_FLOATS_PER_VERTEX;
  const corner = (index: number): Vec3 => {
    const at = (entry.base + index) * stride;
    return [
      source[at] as number,
      source[at + 1] as number,
      (source[at + 2] as number) * STAGE_RELIEF,
    ];
  };
  for (let i = 0; i < entry.count; i += 3) {
    const at = (entry.base + i) * stride;
    const material = Math.floor(source[at + 7] as number);
    builder.facet(
      corner(i),
      corner(i + 1),
      corner(i + 2),
      material,
      [
        source[at + 3] as number,
        source[at + stride + 3] as number,
        source[at + 2 * stride + 3] as number,
      ],
      1
    );
  }
  const outline = entry.silhouette;
  const points = outline.length / 2;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points; i++) {
    cx += outline[i * 2] as number;
    cy += outline[i * 2 + 1] as number;
  }
  const centre = [cx / points, cy / points] as const;
  for (let i = 0; i < points; i++) {
    const j = (i + 1) % points;
    const p = [outline[i * 2] as number, outline[i * 2 + 1] as number] as const;
    const q = [outline[j * 2] as number, outline[j * 2 + 1] as number] as const;
    builder.wall(p, q, 0, -TRIM_BAND, centre, MESH_MATERIAL.trim, 0.9);
    builder.wall(p, q, -TRIM_BAND, -HULL_BELT, centre, MESH_MATERIAL.metal, 0.9);
    builder.wall(p, q, -HULL_BELT, -HULL_DEPTH, centre, MESH_MATERIAL.panel, 0.5, KEEL_SHARE);
  }
  builder.plateHull();
  return builder.build();
}

/**
 * Where a stage ship's engines are: the centres of its emissive rear bells, in
 * model units. The flames and the launch burn start here.
 */
export function stageEngineMounts(
  kit: ShipKitId,
  loadout: ShipLoadout
): readonly (readonly [number, number, number])[] {
  const atlas = meshAtlas();
  const entry: MeshEntry = shipMesh(kit, null, loadout);
  const stride = MESH_FLOATS_PER_VERTEX;
  const clusters: { x: number; y: number; z: number; n: number }[] = [];
  for (let i = 0; i < entry.count; i += 3) {
    const at = (entry.base + i) * stride;
    if (Math.floor(atlas.vertices[at + 7] as number) !== MESH_MATERIAL.emissive) {
      continue;
    }
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < 3; k++) {
      x += atlas.vertices[at + k * stride] as number;
      y += atlas.vertices[at + k * stride + 1] as number;
      z += atlas.vertices[at + k * stride + 2] as number;
    }
    x /= 3;
    y /= 3;
    z = (z / 3) * STAGE_RELIEF;
    if (x > -0.2) {
      continue;
    }
    const near = clusters.find(
      (cluster) => Math.hypot(cluster.x / cluster.n - x, cluster.y / cluster.n - y) < 0.16
    );
    if (near !== undefined) {
      near.x += x;
      near.y += y;
      near.z += z;
      near.n += 1;
    } else {
      clusters.push({ x, y, z, n: 1 });
    }
  }
  return clusters.map(
    (cluster) => [cluster.x / cluster.n, cluster.y / cluster.n, cluster.z / cluster.n] as const
  );
}

function ring(count: number, radius: number, phase = 0): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const angle = phase + (i / count) * Math.PI * 2;
    points.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }
  return points;
}

const PEDESTAL_SIDES = 24;
/** Pedestal top height, in pedestal radii. */
export const PEDESTAL_HEIGHT = 0.16;
/** The polished deck inside the light ring, in pedestal radii: it mirrors the hull above it. */
export const PEDESTAL_DECK = 0.8;
/** The deck's plate rings: inner and outer radius, plates round it, and its material. */
const DECK_RINGS = [
  { inner: 0.2, outer: 0.44, plates: 8, material: MESH_MATERIAL.panel },
  { inner: 0.44, outer: 0.66, plates: 12, material: MESH_MATERIAL.metal },
  { inner: 0.66, outer: PEDESTAL_DECK, plates: 24, material: MESH_MATERIAL.panel },
] as const;
/** The landing marks: a chevron at each quarter of the deck pointing at its middle. */
const DECK_MARKS = 4;

/**
 * A landing pad of radius 1: a deck of machined plates with landing marks, a lit bevel, and a
 * skirt with a lamp recessed between its buttresses. Its light ring is separate.
 */
export function stagePedestalMesh(plated: boolean): StageMesh {
  const builder = new StageMeshBuilder(401, plated);
  const h = PEDESTAL_HEIGHT;
  const at = (radius: number, angle: number, z: number): Vec3 => [
    Math.cos(angle) * radius,
    Math.sin(angle) * radius,
    z,
  ];
  // Plates are dark on the pad: their tone varies little, so the bevels carry the pattern.
  const plateTone = (row: number, plate: number) => facetJitter(601 + row, plate);
  const hub: Vec3[] = [];
  for (let i = 0; i < DECK_RINGS[0].plates; i++) {
    hub.push(at(DECK_RINGS[0].inner, (i / DECK_RINGS[0].plates) * Math.PI * 2, h));
  }
  builder.plate(hub, MESH_MATERIAL.panel, 0.05, 1.4);
  for (const [row, deck] of DECK_RINGS.entries()) {
    const step = (Math.PI * 2) / deck.plates;
    for (let i = 0; i < deck.plates; i++) {
      const a0 = i * step;
      // The outer arc is cut in two so wide plates still follow the round deck.
      builder.plate(
        [
          at(deck.inner, a0, h),
          at(deck.outer, a0, h),
          at(deck.outer, a0 + step / 2, h),
          at(deck.outer, a0 + step, h),
          at(deck.inner, a0 + step, h),
          at(deck.inner, a0 + step / 2, h),
        ],
        // Every third middle plate is a pale metal one, the rest are dark.
        deck.material === MESH_MATERIAL.metal && i % 3 !== 0 ? MESH_MATERIAL.panel : deck.material,
        plateTone(row, i),
        1.4
      );
    }
  }
  for (let i = 0; i < DECK_MARKS; i++) {
    const a = ((i + 0.5) / DECK_MARKS) * Math.PI * 2;
    const z = h + 0.004;
    const [tip, back, thick, spread] = [0.5, 0.58, 0.035, 0.13] as const;
    for (const side of [-1, 1]) {
      const wing = a + side * spread;
      builder.facet(
        at(tip, a, z),
        at(back, wing, z),
        at(back + thick, wing, z),
        MESH_MATERIAL.trim,
        [0, 0, 0]
      );
      builder.facet(
        at(tip, a, z),
        at(back + thick, wing, z),
        at(tip + thick, a, z),
        MESH_MATERIAL.trim,
        [0, 0, 0]
      );
    }
  }
  const quad = (
    r0: number,
    z0: number,
    r1: number,
    z1: number,
    a0: number,
    a1: number,
    material: number,
    edge0: number,
    edge1: number,
    up: 1 | 0
  ) => {
    const p0 = at(r0, a0, z0);
    const p1 = at(r1, a0, z1);
    const p2 = at(r1, a1, z1);
    const p3 = at(r0, a1, z0);
    builder.facet(p0, p1, p2, material, [edge0, edge1, edge1], up);
    builder.facet(p0, p2, p3, material, [edge0, edge1, edge0], up);
  };
  const step = (Math.PI * 2) / PEDESTAL_SIDES;
  for (let i = 0; i < PEDESTAL_SIDES; i++) {
    const a0 = i * step;
    const a1 = a0 + step;
    // The channel the light ring sits in, the collar round it, and the bevel under the key.
    quad(PEDESTAL_DECK, h, 0.9, h, a0, a1, MESH_MATERIAL.seam, 0, 0, 1);
    quad(0.9, h, 0.94, h, a0, a1, MESH_MATERIAL.metal, 0.4, 0.6, 1);
    quad(0.94, h, 1, h * 0.8, a0, a1, MESH_MATERIAL.metal, 0.6, 1, 1);
    // The skirt: a buttress at each corner with a lamp set back between them.
    const lip = step * 0.16;
    quad(1, h * 0.8, 1.05, 0, a0, a0 + lip, MESH_MATERIAL.metal, 1, 0.5, 0);
    quad(1, h * 0.8, 1.05, 0, a1 - lip, a1, MESH_MATERIAL.metal, 1, 0.5, 0);
    quad(1, h * 0.8, 1.012, h * 0.58, a0 + lip, a1 - lip, MESH_MATERIAL.panel, 1, 0.6, 0);
    quad(1.004, h * 0.58, 1.01, h * 0.44, a0 + lip, a1 - lip, MESH_MATERIAL.trim, 0, 0, 0);
    quad(1.018, h * 0.44, 1.045, 0, a0 + lip, a1 - lip, MESH_MATERIAL.panel, 0.6, 0.4, 0);
  }
  return builder.build();
}

/** The pedestal's light ring: emissive segments in the deck's channel, lit in the ship's crew color. */
export function stagePedestalRingMesh(): StageMesh {
  const builder = new StageMeshBuilder(409);
  const h = PEDESTAL_HEIGHT + 0.006;
  const segments = 72;
  for (let i = 0; i < segments; i++) {
    if (i % 12 === 11) {
      continue;
    }
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2 - (i % 12 === 10 ? 0 : 0.012);
    const inner = 0.835;
    const outer = 0.868;
    const p0: Vec3 = [Math.cos(a0) * inner, Math.sin(a0) * inner, h];
    const p1: Vec3 = [Math.cos(a0) * outer, Math.sin(a0) * outer, h];
    const p2: Vec3 = [Math.cos(a1) * outer, Math.sin(a1) * outer, h];
    const p3: Vec3 = [Math.cos(a1) * inner, Math.sin(a1) * inner, h];
    builder.facet(p0, p1, p2, MESH_MATERIAL.emissive, [0, 0, 0]);
    builder.facet(p0, p2, p3, MESH_MATERIAL.emissive, [0, 0, 0]);
  }
  return builder.build();
}

const TURNTABLE_PLATES = 16;
/** Turntable deck height, in turntable radii. */
export const TURNTABLE_HEIGHT = 0.045;

/**
 * The hangar turntable both pedestals stand on: alternating lit plates like
 * Town Square's deck, a bright bevel and a dark skirt. Radius 1.
 */
export function stageTurntableMesh(): StageMesh {
  const builder = new StageMeshBuilder(431);
  const h = TURNTABLE_HEIGHT;
  const n = TURNTABLE_PLATES * 3;
  const hub = ring(n, 0.24);
  const deck = ring(n, 0.9);
  const rim = ring(n, 1);
  const foot = ring(n, 1.03);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const plate = Math.floor(i / 3);
    const material = plate % 2 === 0 ? MESH_MATERIAL.body : MESH_MATERIAL.panel;
    const c0 = hub[i] as [number, number];
    const c1 = hub[j] as [number, number];
    const d0 = deck[i] as [number, number];
    const d1 = deck[j] as [number, number];
    const r0 = rim[i] as [number, number];
    const r1 = rim[j] as [number, number];
    const f0 = foot[i] as [number, number];
    const f1 = foot[j] as [number, number];
    builder.facet(
      [0, 0, h + 0.01],
      [c0[0], c0[1], h + 0.006],
      [c1[0], c1[1], h + 0.006],
      MESH_MATERIAL.panel,
      [0, 0.1, 0.1]
    );
    builder.facet(
      [c0[0], c0[1], h],
      [d0[0], d0[1], h],
      [d1[0], d1[1], h],
      material,
      [0.1, 0.4, 0.4]
    );
    builder.facet(
      [c0[0], c0[1], h],
      [d1[0], d1[1], h],
      [c1[0], c1[1], h],
      material,
      [0.1, 0.4, 0.1]
    );
    builder.facet(
      [d0[0], d0[1], h],
      [r0[0], r0[1], h * 0.6],
      [r1[0], r1[1], h * 0.6],
      MESH_MATERIAL.body,
      [0.5, 1, 1]
    );
    builder.facet(
      [d0[0], d0[1], h],
      [r1[0], r1[1], h * 0.6],
      [d1[0], d1[1], h],
      MESH_MATERIAL.body,
      [0.5, 1, 0.5]
    );
    builder.facet(
      [r0[0], r0[1], h * 0.6],
      [f0[0], f0[1], 0],
      [f1[0], f1[1], 0],
      MESH_MATERIAL.panel,
      [1, 0.5, 0.5],
      0
    );
    builder.facet(
      [r0[0], r0[1], h * 0.6],
      [f1[0], f1[1], 0],
      [r1[0], r1[1], h * 0.6],
      MESH_MATERIAL.panel,
      [1, 0.5, 1],
      0
    );
  }
  return builder.build();
}

/** Running lights around the turntable's rim: small emissive studs in Town Square gold. */
export function stageTurntableLightsMesh(): StageMesh {
  const builder = new StageMeshBuilder(437);
  const h = TURNTABLE_HEIGHT + 0.004;
  const lights = 64;
  for (let i = 0; i < lights; i++) {
    const a = (i / lights) * Math.PI * 2;
    const half = (Math.PI * 2) / lights / 5;
    const inner = i % 4 === 0 ? 0.912 : 0.918;
    const outer = 0.93;
    builder.facet(
      [Math.cos(a - half) * inner, Math.sin(a - half) * inner, h],
      [Math.cos(a + half) * inner, Math.sin(a + half) * inner, h],
      [Math.cos(a) * outer, Math.sin(a) * outer, h],
      MESH_MATERIAL.emissive,
      [0, 0, 0]
    );
  }
  return builder.build();
}

/** Deterministic 0..1 sequence for rock outlines (mulberry32). */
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

/**
 * A drifting stage rock: play's faceted rock crown, raised in `mineral`'s
 * relief by `rockCorner`, on top and its mirror below, so it can tumble in 3D
 * and still read as the rocks you mine. Radius 1.
 */
export function stageRockMesh(seed: number, mineral: number): StageMesh {
  const next = sequence(seed);
  const count = 7 + Math.floor(next() * 4);
  const offsets: number[] = [];
  for (let i = 0; i < count; i++) {
    offsets.push(0.74 + next() * 0.26);
  }
  const form: RockForm = { count, mineral, seed, squash: 0, dirX: 1, dirY: 0, chip: 0 };
  const builder = new StageMeshBuilder(seed);
  const corner: [number, number, number, number] = [0, 0, 0, 0];
  const facets = count * ROCK_FACETS_PER_VERTEX;
  for (const side of [1, -1] as const) {
    for (let facet = 0; facet < facets; facet++) {
      if (rockFacetIsEmpty(count, facet)) {
        continue;
      }
      const points: Vec3[] = [];
      const edges: number[] = [];
      for (let k = 0; k < 3; k++) {
        rockCorner(offsets, 0, form, facet, k, corner);
        points.push([corner[0], corner[1], corner[2] * side]);
        edges.push(corner[3]);
      }
      builder.facet(
        points[0] as Vec3,
        points[1] as Vec3,
        points[2] as Vec3,
        MESH_MATERIAL.body,
        edges as unknown as Vec3,
        side
      );
    }
  }
  return builder.build();
}
