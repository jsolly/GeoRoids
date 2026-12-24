/**
 * Every static lit model, raised from the outlines that already define each
 * silhouette, normalized so its farthest solid point sits at radius 1. A model
 * drawn with instance scale `r` therefore covers exactly the circle of radius
 * `r`, which is how drawn bounds match hit sizes.
 */

import { type ShipLoadout, STOCK_LOADOUT } from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import { EO_OUTLINES, type EoOutlineId } from '../../entities/satellite/eoOutlines';
import {
  addDome,
  addPillow,
  addSlab,
  createMeshBuilder,
  MESH_FLOATS_PER_VERTEX,
  MESH_MATERIAL,
  type MeshBuilder,
  meshPlanarExtent,
  normalizeMeshExtent,
  type PillowOptions,
  type Point2,
  pillowHeightAt,
} from './meshGeometry';
import { buildShipModel } from './shipModels';

const MESH_IDS = [
  'scout',
  'hauler',
  'hauler-boost_coupling',
  'hauler-tow_cable',
  'hauler-resource_tap',
  'eo-landsat-7',
  'eo-terra',
  'eo-aqua',
  'eo-goes-16',
  'eo-envisat',
  'eo-worldview-3',
  'loot-gem',
  'loot-gem-dense',
  'loot-canister',
  'loot-silk',
  'loot-crate',
  'furnace-hearth',
  'town-deck',
  'dock-arm',
  'spider-plain',
  'spider-stripe',
  'spider-chevrons',
  'spider-spots',
] as const;
export type MeshId = (typeof MESH_IDS)[number];

/** What a crew hull's mesh was built from. */
export interface ShipFit {
  readonly kitId: ShipKitId;
  readonly utility: HaulerUtilityId | null;
  readonly loadout: ShipLoadout;
}

export interface MeshEntry {
  readonly id: string;
  /** First vertex in the atlas. */
  readonly base: number;
  readonly count: number;
  /** Planar extent after normalization: 1, or a refitted hull's own reach at its stock hull's scale. */
  readonly extent: number;
  /** Body silhouette in the same normalized units, for 2D shadows and rims. */
  readonly silhouette: Float32Array;
  /**
   * Normalized units per source unit: a point given in the outline coordinates the
   * model was built in (a nozzle, a gun) lands on the drawn model after this scale.
   */
  readonly sourceScale: number;
  /** Set on crew hulls. */
  readonly ship?: ShipFit;
  /** A refitted hull's stock hull, whose scale it is drawn at (`bankedReach`). */
  readonly stock?: MeshEntry;
}

interface MeshAtlas {
  readonly vertices: Float32Array;
  readonly entries: Readonly<Record<MeshId, MeshEntry>>;
  /** First vertex of the room kept behind the fixed meshes for refitted hulls (`shipFits.ts`). */
  readonly fitBase: number;
}

/** Vertices of one page: a whole number of rows in the GPU's atlas, so a page uploads alone. */
export const ATLAS_PAGE_VERTICES = 512;

const BODY: PillowOptions = { relief: 0.26, rise: 0.32, material: MESH_MATERIAL.body };

function isClosedLoop(points: readonly Point2[]): boolean {
  if (points.length < 4) {
    return false;
  }
  const first = points[0] as Point2;
  const last = points[points.length - 1] as Point2;
  return Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9;
}

function centroid(points: readonly Point2[]): Point2 {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point[0];
    y += point[1];
  }
  return [x / points.length, y / points.length];
}

/** Closed parts sit on the body surface; small ovals become domes. */
function addMountedPart(
  builder: MeshBuilder,
  body: readonly Point2[],
  part: readonly Point2[],
  material: (typeof MESH_MATERIAL)[keyof typeof MESH_MATERIAL]
): void {
  const base = pillowHeightAt(body, centroid(part), BODY);
  addPillow(builder, part, {
    relief: 0.05,
    rise: 0.06,
    base: base + 0.01,
    material,
    outlineEdge: 0.35,
  });
}

function eoMesh(builder: MeshBuilder, id: EoOutlineId): Point2[] {
  const outline = EO_OUTLINES[id];
  let body: Point2[] | null = null;
  for (const [index, line] of outline.lines.entries()) {
    const points: Point2[] = [];
    for (let i = 0; i + 1 < line.length; i += 2) {
      points.push([line[i] as number, line[i + 1] as number]);
    }
    // The first line is the bus: a solid even where its sketch leaves the top open.
    if (index === 0) {
      body = points;
      addPillow(builder, points, { relief: 7, rise: 8, material: MESH_MATERIAL.body });
    } else if (isClosedLoop(points)) {
      // Solar arrays and booms: dark glossy cells.
      addPillow(builder, points, {
        relief: 1.6,
        rise: 3,
        material: MESH_MATERIAL.panel,
        outlineEdge: 0.8,
      });
    }
  }
  for (const [x, y, rx, ry] of outline.ellipses) {
    addDome(builder, x, y, rx, ry, 4, 3, MESH_MATERIAL.glass);
  }
  if (!body) {
    throw new Error(`EO outline ${id} has no bus`);
  }
  return body;
}

function regular(count: number, radius: number, phase = 0, squash = 1): Point2[] {
  const points: Point2[] = [];
  for (let i = 0; i < count; i++) {
    const angle = phase + (i / count) * Math.PI * 2;
    points.push([Math.cos(angle) * radius, Math.sin(angle) * radius * squash]);
  }
  return points;
}

/** A shard; a dense metal shard carries a raised glassy core diamond so its weight reads at a glance. */
function gemMesh(builder: MeshBuilder, dense: boolean): Point2[] {
  const body: Point2[] = [
    [1, 0],
    [0, 0.72],
    [-1, 0],
    [0, -0.72],
  ];
  const shape: PillowOptions = { relief: 0.42, rise: 0.36, material: MESH_MATERIAL.body };
  addPillow(builder, body, shape);
  if (dense) {
    const core = body.map(([x, y]) => [x * 0.5, y * 0.5] as const);
    addPillow(builder, core, {
      relief: 0.08,
      rise: 0.2,
      base: pillowHeightAt(body, [0.5, 0], shape),
      material: MESH_MATERIAL.glass,
      outlineEdge: 0.6,
    });
  }
  return body;
}

function canisterMesh(builder: MeshBuilder): Point2[] {
  const body: Point2[] = [
    [0.78, -0.12],
    [0.78, 0.12],
    [0.35, 0.26],
    [-0.42, 0.42],
    [-0.7, 0],
    [-0.42, -0.42],
    [0.35, -0.26],
  ];
  addPillow(builder, body, { relief: 0.3, rise: 0.3, material: MESH_MATERIAL.body });
  addDome(builder, 0.6, 0, 0.14, 0.12, 0.18, 0.08, MESH_MATERIAL.emissive, 6);
  return body;
}

function silkMesh(builder: MeshBuilder): Point2[] {
  const body = regular(6, 1, Math.PI / 6);
  addPillow(builder, body, { relief: 0.3, rise: 0.5, material: MESH_MATERIAL.body });
  addDome(builder, 0, 0, 0.32, 0.32, 0.28, 0.1, MESH_MATERIAL.glass, 6);
  return body;
}

function crateMesh(builder: MeshBuilder): Point2[] {
  const body: Point2[] = [
    [0.7, -0.5],
    [0.7, 0.5],
    [0.5, 0.7],
    [-0.5, 0.7],
    [-0.7, 0.5],
    [-0.7, -0.5],
    [-0.5, -0.7],
    [0.5, -0.7],
  ];
  addPillow(builder, body, { relief: 0.22, rise: 0.25, material: MESH_MATERIAL.body });
  addMountedPart(builder, body, regular(4, 0.32, Math.PI / 4), MESH_MATERIAL.panel);
  return body;
}

/** Twelve lit stone blocks round a bed of black ash, so the flames over it keep their shape. */
function hearthMesh(builder: MeshBuilder): Point2[] {
  const blocks = 12;
  const gap = 0.035;
  for (let i = 0; i < blocks; i++) {
    const a0 = (i / blocks) * Math.PI * 2 + gap;
    const a1 = ((i + 1) / blocks) * Math.PI * 2 - gap;
    const block: Point2[] = [
      [Math.cos(a0) * 0.8, Math.sin(a0) * 0.8],
      [Math.cos(a0), Math.sin(a0)],
      [Math.cos(a1), Math.sin(a1)],
      [Math.cos(a1) * 0.8, Math.sin(a1) * 0.8],
    ];
    addPillow(builder, block, { relief: 0.09, rise: 0.08, material: MESH_MATERIAL.body });
  }
  addPillow(builder, regular(12, 0.76), {
    relief: 0.02,
    rise: 0.4,
    material: MESH_MATERIAL.seam,
    outlineEdge: 0.2,
  });
  return regular(24, 1);
}

/** The courses of Town Square's paving, from the rim in: stones to a side, and where they lie. */
const DECK_COURSES = [
  { stones: 3, near: 0.86, far: 0.99 },
  { stones: 2, near: 0.73, far: 0.86 },
  { stones: 2, near: 0.61, far: 0.73 },
] as const;

/**
 * Town Square's octagonal deck: courses of worn stone round an open well where the hearth sits. Each
 * stone is a hair of bright, worn edge round a darker face of its own tone. It has settled a little
 * askew, so the light finds each one differently, with a dark joint to its neighbours. The lip of
 * the well glows from the fire inside it.
 */
function townDeckMesh(builder: MeshBuilder): Point2[] {
  const outer = regular(8, 1);
  const joint = 0.006;
  /** The part of side `i` between two shares of its length and two reaches from the middle, `gap` in. */
  const stone = (i: number, near: number, far: number, t0: number, t1: number, gap: number) => {
    const a = outer[i] as Point2;
    const b = outer[(i + 1) % 8] as Point2;
    const at = (reach: number, t: number, way: number): Point2 => {
      const s = t + (way * gap) / (reach * Math.hypot(b[0] - a[0], b[1] - a[1]));
      return [(a[0] + (b[0] - a[0]) * s) * reach, (a[1] + (b[1] - a[1]) * s) * reach];
    };
    return [
      at(far - gap, t0, 1),
      at(far - gap, t1, -1),
      at(near + gap, t1, -1),
      at(near + gap, t0, 1),
    ];
  };
  const climb = (p: Point2) => 0.06 + (1 - Math.hypot(p[0], p[1])) * 0.16;
  for (let i = 0; i < 8; i++) {
    addSlab(builder, stone(i, 0.49, 1, 0, 1, 0), 0.012, 0, () => 0.03, MESH_MATERIAL.seam);
    for (const { stones, near, far } of DECK_COURSES) {
      /** A fixed 0..1 for the k-th stone or cut of this course, a different one for each `salt`. */
      const wear = (k: number, salt: number) =>
        (((i * 5 + k * 3 + near * 100 + salt) * 7) % 11) / 11;
      /** Where cut `k` lies along the side: the inner ones a little off their even places. */
      const cutAt = (k: number) =>
        (k + (k > 0 && k < stones ? (wear(k, 1) - 0.5) * 0.3 : 0)) / stones;
      for (let k = 0; k < stones; k++) {
        const tone = wear(k, 4);
        const edge = stone(i, near, far, cutAt(k), cutAt(k + 1), joint);
        const [tiltX, tiltY] = [(wear(k, 2) - 0.5) * 0.16, (wear(k, 6) - 0.5) * 0.16];
        const [homeX, homeY] = edge[0] as Point2;
        const top = (p: Point2) => climb(p) + (p[0] - homeX) * tiltX + (p[1] - homeY) * tiltY;
        addSlab(builder, edge, 0.004, 0.02, top, MESH_MATERIAL.metal, 0, tone);
        const face = stone(i, near, far, cutAt(k), cutAt(k + 1), joint + 0.0045);
        addSlab(builder, face, 0.006, 0.05, (p) => top(p) + 0.003, MESH_MATERIAL.panel, 0, tone);
      }
    }
    addSlab(builder, stone(i, 0.51, 0.605, 0, 1, joint), 0.01, 0.02, climb, MESH_MATERIAL.panel, 0);
    addSlab(
      builder,
      stone(i, 0.5, 0.545, 0, 1, 0),
      0.014,
      0.05,
      () => 0.15,
      MESH_MATERIAL.ember,
      0
    );
  }
  return outer;
}

/** One docking-arm module, 2.5 widths long: three worn paving stones, with a lamp at its outer end. */
function dockArmMesh(builder: MeshBuilder): Point2[] {
  const box = (x0: number, x1: number, half: number): Point2[] => [
    [x0, -half],
    [x1, -half],
    [x1, half],
    [x0, half],
  ];
  const body = box(-1.25, 1.25, 0.5);
  addSlab(builder, body, 0.03, 0, () => 0.1, MESH_MATERIAL.seam);
  for (const [i, from] of [-1.23, -0.52, 0.19].entries()) {
    const to = from + 0.68;
    const top = 0.17 - 0.012 * (i % 2);
    addSlab(builder, box(from, to, 0.46), 0.015, 0.08, () => top, MESH_MATERIAL.metal, 0);
    const face = box(from + 0.02, to - 0.02, 0.44);
    addSlab(builder, face, 0.02, 0.12, () => top + 0.012, MESH_MATERIAL.panel, 0, (i * 0.37) % 1);
  }
  addSlab(builder, box(0.92, 1.2, 0.46), 0.04, 0.08, () => 0.2, MESH_MATERIAL.metal, 0);
  addSlab(builder, box(1.0, 1.12, 0.32), 0.03, 0.2, () => 0.24, MESH_MATERIAL.ember, 0);
  return body;
}

/** Abdomen markings vary the guards' silhouettes; the red always matches the infested isolines. */
export const SPIDER_MARKINGS = ['plain', 'stripe', 'chevrons', 'spots'] as const;
type SpiderMarking = (typeof SPIDER_MARKINGS)[number];

function spiderBodyMesh(builder: MeshBuilder, marking: SpiderMarking): Point2[] {
  const abdomen = regular(10, 0.62, 0, 0.78).map(([x, y]) => [x - 0.36, y] as const);
  const abdomenShape: PillowOptions = { relief: 0.28, rise: 0.4, material: MESH_MATERIAL.body };
  addPillow(builder, abdomen, abdomenShape);
  const head = regular(8, 0.4, 0, 0.82).map(([x, y]) => [x + 0.58, y] as const);
  addPillow(builder, head, { relief: 0.2, rise: 0.3, material: MESH_MATERIAL.panel });
  addDome(builder, 0.86, -0.12, 0.07, 0.07, 0.16, 0.04, MESH_MATERIAL.emissive, 6);
  addDome(builder, 0.86, 0.12, 0.07, 0.07, 0.16, 0.04, MESH_MATERIAL.emissive, 6);
  const top = (x: number, y: number) => pillowHeightAt(abdomen, [x, y], abdomenShape);
  if (marking === 'stripe') {
    const stripe: Point2[] = [
      [-0.86, -0.06],
      [0.1, -0.06],
      [0.1, 0.06],
      [-0.86, 0.06],
    ];
    addPillow(builder, stripe, {
      relief: 0.02,
      rise: 0.05,
      base: top(-0.36, 0),
      material: MESH_MATERIAL.emissive,
      outlineEdge: 0.4,
    });
  } else if (marking === 'chevrons') {
    for (const x of [-0.7, -0.42, -0.14]) {
      const chevron: Point2[] = [
        [x, 0],
        [x - 0.12, -0.2],
        [x - 0.04, -0.2],
        [x + 0.08, 0],
        [x - 0.04, 0.2],
        [x - 0.12, 0.2],
      ];
      addPillow(builder, chevron, {
        relief: 0.02,
        rise: 0.04,
        base: top(x, 0),
        material: MESH_MATERIAL.emissive,
        outlineEdge: 0.4,
      });
    }
  } else if (marking === 'spots') {
    for (const [x, y] of [
      [-0.62, -0.16],
      [-0.62, 0.16],
      [-0.3, 0],
      [-0.06, -0.14],
      [-0.06, 0.14],
    ] as const) {
      addDome(builder, x, y, 0.06, 0.06, top(x, y), 0.03, MESH_MATERIAL.emissive, 6);
    }
  }
  return [...abdomen, ...head];
}

/** The stock fit a ship mesh stands for, or null for every other mesh. */
function stockFit(id: MeshId): ShipFit | null {
  if (id === 'scout' || id === 'hauler') {
    return { kitId: id, utility: null, loadout: STOCK_LOADOUT };
  }
  if (id.startsWith('hauler-')) {
    const utility = id.slice('hauler-'.length) as HaulerUtilityId;
    return { kitId: 'hauler', utility, loadout: STOCK_LOADOUT };
  }
  return null;
}

/** The shadow outline in model units, never reaching past the solid model that casts it. */
export function fitSilhouette(body: readonly Point2[], scale: number, reach: number): Float32Array {
  const silhouette: number[] = [];
  for (const [x, y] of body) {
    const distance = Math.hypot(x, y) * scale;
    const fit = distance > reach ? reach / distance : 1;
    silhouette.push(x * scale * fit, y * scale * fit);
  }
  return Float32Array.from(silhouette);
}

function buildMesh(
  id: MeshId,
  seed: number
): { vertices: number[]; silhouette: Float32Array; sourceScale: number } {
  const builder = createMeshBuilder(seed);
  let body: readonly Point2[];
  const fit = stockFit(id);
  if (fit) {
    body = buildShipModel(builder, fit.kitId, fit.utility, fit.loadout);
  } else if (id.startsWith('eo-')) {
    body = eoMesh(builder, id.slice('eo-'.length) as EoOutlineId);
  } else if (id === 'loot-gem' || id === 'loot-gem-dense') {
    body = gemMesh(builder, id === 'loot-gem-dense');
  } else if (id === 'loot-canister') {
    body = canisterMesh(builder);
  } else if (id === 'loot-silk') {
    body = silkMesh(builder);
  } else if (id === 'loot-crate') {
    body = crateMesh(builder);
  } else if (id === 'furnace-hearth') {
    body = hearthMesh(builder);
  } else if (id === 'town-deck') {
    body = townDeckMesh(builder);
  } else if (id === 'dock-arm') {
    body = dockArmMesh(builder);
  } else {
    body = spiderBodyMesh(builder, id.slice('spider-'.length) as SpiderMarking);
  }
  const extent = meshPlanarExtent(builder.vertices);
  normalizeMeshExtent(builder.vertices);
  return {
    vertices: builder.vertices,
    silhouette: fitSilhouette(body, 1 / extent, 1),
    sourceScale: 1 / extent,
  };
}

function buildAtlas(fitVertices: number): MeshAtlas {
  const all: number[] = [];
  const entries = {} as Record<MeshId, MeshEntry>;
  for (const [index, id] of MESH_IDS.entries()) {
    const { vertices, silhouette, sourceScale } = buildMesh(id, index + 1);
    const count = vertices.length / MESH_FLOATS_PER_VERTEX;
    const ship = stockFit(id);
    entries[id] = {
      id,
      base: all.length / MESH_FLOATS_PER_VERTEX,
      count,
      extent: meshPlanarExtent(vertices),
      silhouette,
      sourceScale,
      ...(ship ? { ship } : {}),
    };
    for (const value of vertices) {
      all.push(value);
    }
  }
  const fitBase =
    Math.ceil(all.length / MESH_FLOATS_PER_VERTEX / ATLAS_PAGE_VERTICES) * ATLAS_PAGE_VERTICES;
  const vertices = new Float32Array((fitBase + fitVertices) * MESH_FLOATS_PER_VERTEX);
  vertices.set(all);
  return { vertices, entries, fitBase };
}

/** Refitted hulls held at once: more distinct refits than ever share a screen. */
export const FIT_SLOTS = 16;
/** Vertices each has room for, in whole pages. */
export const FIT_VERTICES = 20 * ATLAS_PAGE_VERTICES;

let atlas: MeshAtlas | null = null;

/** The one mesh atlas both backends draw from, built on first use. */
export function meshAtlas(): MeshAtlas {
  atlas ??= buildAtlas(FIT_SLOTS * FIT_VERTICES);
  return atlas;
}

export function shipMeshId(kitId: ShipKitId, utility: HaulerUtilityId | null): MeshId {
  if (kitId === 'hauler' && utility) {
    return `hauler-${utility}`;
  }
  return kitId;
}

export function eoMeshId(typeId: EoOutlineId): MeshId {
  return `eo-${typeId}`;
}
