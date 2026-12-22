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

import { type MeshId, meshAtlas } from '../scene/meshes';
import { MESH_FLOATS_PER_VERTEX, MESH_MATERIAL } from '../scene/meshGeometry';
import {
  ROCK_FACETS_PER_VERTEX,
  type RockForm,
  rockCorner,
  rockFacetIsEmpty,
} from '../scene/rockGeometry';
import { facetJitter } from '../scene/shading';

export const STAGE_FLOATS_PER_VERTEX = 8;

export interface StageMesh {
  readonly vertices: Float32Array;
  readonly count: number;
}

/** The stage gives a ship this much more height than play's shallow relief allows. */
const STAGE_RELIEF = 1.5;
/** Depth of the hull wall below a stage ship's outline, in model radii. */
const HULL_WALL = 0.2;

type Vec3 = readonly [number, number, number];

class StageMeshBuilder {
  private readonly data: number[] = [];
  private facets = 0;

  constructor(private readonly seed: number) {}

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
    const tone = material + Math.min(0.999, facetJitter(this.seed, this.facets));
    this.facets += 1;
    const corners = [a, b, c] as const;
    for (const [index, corner] of corners.entries()) {
      this.data.push(
        corner[0],
        corner[1],
        corner[2],
        nx / length,
        ny / length,
        nz / length,
        tone,
        edges[index] as number
      );
    }
  }

  /** A wall quad between two floor points, its normal turned away from `inside`. */
  wall(
    p: readonly [number, number],
    q: readonly [number, number],
    top: number,
    bottom: number,
    inside: readonly [number, number],
    material: number,
    edge: number
  ): void {
    const mx = (p[0] + q[0]) / 2 - inside[0];
    const my = (p[1] + q[1]) / 2 - inside[1];
    // Wind so the cross product points outward.
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const outward = dy * mx - dx * my > 0;
    const [a, b] = outward ? [p, q] : [q, p];
    this.facet(
      [a[0], a[1], top],
      [a[0], a[1], bottom],
      [b[0], b[1], top],
      material,
      [edge, 0, edge],
      0
    );
    this.facet(
      [b[0], b[1], top],
      [a[0], a[1], bottom],
      [b[0], b[1], bottom],
      material,
      [edge, 0, 0],
      0
    );
  }

  build(): StageMesh {
    return {
      vertices: Float32Array.from(this.data),
      count: this.data.length / STAGE_FLOATS_PER_VERTEX,
    };
  }
}

/**
 * A play ship as a stage model: the atlas facets at full height, plus a hull
 * wall under the outline. Radius stays 1, so instance scale is the hull radius.
 */
export function stageShipMesh(id: MeshId): StageMesh {
  const atlas = meshAtlas();
  const entry = atlas.entries[id];
  const builder = new StageMeshBuilder(entry.base + 7);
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
    builder.wall(
      [outline[i * 2] as number, outline[i * 2 + 1] as number],
      [outline[j * 2] as number, outline[j * 2 + 1] as number],
      0,
      -HULL_WALL,
      centre,
      MESH_MATERIAL.panel,
      0.9
    );
  }
  return builder.build();
}

/**
 * Where a stage ship's engines are: the centres of its emissive rear bells, in
 * model units. The flames and the launch burn start here.
 */
export function stageEngineMounts(id: MeshId): readonly (readonly [number, number, number])[] {
  const atlas = meshAtlas();
  const entry = atlas.entries[id];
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

const PEDESTAL_SIDES = 20;
/** Pedestal top height, in pedestal radii. */
export const PEDESTAL_HEIGHT = 0.16;

/** A faceted pedestal of radius 1: lit bevel, dark deck, sloped skirt. Its light ring is separate. */
export function stagePedestalMesh(): StageMesh {
  const builder = new StageMeshBuilder(401);
  const h = PEDESTAL_HEIGHT;
  const deck = ring(PEDESTAL_SIDES, 0.8, Math.PI / PEDESTAL_SIDES);
  const lip = ring(PEDESTAL_SIDES, 0.92, Math.PI / PEDESTAL_SIDES);
  const rim = ring(PEDESTAL_SIDES, 1, Math.PI / PEDESTAL_SIDES);
  const foot = ring(PEDESTAL_SIDES, 1.06, Math.PI / PEDESTAL_SIDES);
  for (let i = 0; i < PEDESTAL_SIDES; i++) {
    const j = (i + 1) % PEDESTAL_SIDES;
    const d0 = deck[i] as [number, number];
    const d1 = deck[j] as [number, number];
    const l0 = lip[i] as [number, number];
    const l1 = lip[j] as [number, number];
    const r0 = rim[i] as [number, number];
    const r1 = rim[j] as [number, number];
    const f0 = foot[i] as [number, number];
    const f1 = foot[j] as [number, number];
    builder.facet(
      [0, 0, h - 0.01],
      [d0[0], d0[1], h],
      [d1[0], d1[1], h],
      MESH_MATERIAL.panel,
      [0, 0.2, 0.2]
    );
    builder.facet(
      [d0[0], d0[1], h],
      [l0[0], l0[1], h],
      [l1[0], l1[1], h],
      MESH_MATERIAL.panel,
      [0.3, 0.5, 0.5]
    );
    builder.facet(
      [d0[0], d0[1], h],
      [l1[0], l1[1], h],
      [d1[0], d1[1], h],
      MESH_MATERIAL.panel,
      [0.3, 0.5, 0.3]
    );
    // The bevel catches the key light.
    builder.facet(
      [l0[0], l0[1], h],
      [r0[0], r0[1], h * 0.78],
      [r1[0], r1[1], h * 0.78],
      MESH_MATERIAL.body,
      [0.6, 1, 1]
    );
    builder.facet(
      [l0[0], l0[1], h],
      [r1[0], r1[1], h * 0.78],
      [l1[0], l1[1], h],
      MESH_MATERIAL.body,
      [0.6, 1, 0.6]
    );
    builder.facet(
      [r0[0], r0[1], h * 0.78],
      [f0[0], f0[1], 0],
      [f1[0], f1[1], 0],
      MESH_MATERIAL.panel,
      [1, 0.6, 0.6],
      0
    );
    builder.facet(
      [r0[0], r0[1], h * 0.78],
      [f1[0], f1[1], 0],
      [r1[0], r1[1], h * 0.78],
      MESH_MATERIAL.panel,
      [1, 0.6, 1],
      0
    );
  }
  return builder.build();
}

/** The pedestal's light ring: emissive segments on the deck edge, lit in the ship's crew color. */
export function stagePedestalRingMesh(): StageMesh {
  const builder = new StageMeshBuilder(409);
  const h = PEDESTAL_HEIGHT + 0.012;
  const segments = 40;
  for (let i = 0; i < segments; i++) {
    if (i % 5 === 4) {
      continue;
    }
    const a0 = (i / segments) * Math.PI * 2 + 0.02;
    const a1 = ((i + 1) / segments) * Math.PI * 2 - 0.02;
    const inner = 0.83;
    const outer = 0.875;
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
