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
  addPlate,
  addSheet,
  addSkirt,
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
/** A place along a side of an outline: a share of its length, and world units past that. */
type Along = readonly [share: number, offset: number];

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

/**
 * The courses of Town Square's plating on half of one side, from the rim in: how many plates share
 * it, and where they lie. The deck is a shallow bowl round its fire, so each course is a step down.
 */
const DECK_COURSES = [
  { plates: 1, near: 0.885, far: 0.985, step: 0.1 },
  { plates: 2, near: 0.675, far: 0.875, step: 0.05 },
  { plates: 1, near: 0.565, far: 0.665, step: 0.02 },
] as const;
/** How steeply every plate faces the fire: enough to catch its light, and the key light, by side. */
const DECK_PITCH = 0.17;
/** How far the well's corners lie from the fire. */
const WELL = 0.486;
/** The coals the hearth stands in, ring by ring: slabs, and where they lie. */
const DECK_COALS = [
  { slabs: 13, near: 0.27, far: 0.355, gap: 0.008 },
  { slabs: 17, near: 0.365, far: WELL, gap: 0.0045 },
] as const;

/** A fixed 0..1 for every `n`, stirred enough that neighbours differ. */
function wearOf(n: number): number {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Town Square's octagonal deck: a bowl of dark plates stepping down to an open well where the hearth
 * sits, so every plate faces the fire and wears its light. Molten channels run in from the middle of
 * each side, where the docking arms meet it, to the glowing lip of the well. Inside the lip lie black
 * coals with fire between them.
 */
function townDeckMesh(builder: MeshBuilder): Point2[] {
  const outer = regular(8, 1);
  const joint = 0.007;
  /** The part of side `i` between two reaches and two places along it (each a share and an offset). */
  const patch = (i: number, near: number, far: number, t0: Along, t1: Along): Point2[] => {
    const a = outer[i] as Point2;
    const b = outer[(i + 1) % 8] as Point2;
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const at = (reach: number, [share, off]: Along): Point2 => {
      const t = share + off / (reach * span);
      return [(a[0] + (b[0] - a[0]) * t) * reach, (a[1] + (b[1] - a[1]) * t) * reach];
    };
    return [at(far, t0), at(far, t1), at(near, t1), at(near, t0)];
  };
  for (let i = 0; i < 8; i++) {
    // The body under the plates, thin at its edge, casts the deck's shadow.
    const skirt = patch(i, 0.8, 1, [0, 0], [1, 0]);
    addSkirt(builder, skirt);
    const facing = (i + 0.5) * (Math.PI / 4);
    const [outX, outY] = [Math.cos(facing), Math.sin(facing)];
    addSheet(builder, patch(i, 0.49, 0.995, [0, 0], [1, 0]), () => 0.03, MESH_MATERIAL.seam);
    // Fire runs in along the middle of the side: broad at the well, a thread at the rim.
    const channel = (reach: number) => 0.022 - 0.013 * ((reach - 0.5) / 0.5);
    const [mouth, tail] = [channel(0.5), channel(0.97)];
    const [inLeft, outLeft] = [
      patch(i, 0.5, 0.97, [0.5, -mouth], [0.5, mouth]),
      patch(i, 0.5, 0.97, [0.5, -tail], [0.5, tail]),
    ];
    addSheet(
      builder,
      [outLeft[0], outLeft[1], inLeft[2], inLeft[3]] as Point2[],
      () => 0.04,
      MESH_MATERIAL.ember
    );
    for (const half of [0, 1]) {
      for (const [c, { plates, near, far, step }] of DECK_COURSES.entries()) {
        const home = i * 31 + half * 7 + c * 3;
        const cut = 0.5 + (wearOf(home) - 0.5) * 0.24;
        const bank = 0.034;
        for (let k = 0; k < plates; k++) {
          const from = plates > 1 && k > 0 ? half * 0.5 + cut * 0.5 : half * 0.5;
          const to = plates > 1 && k === 0 ? half * 0.5 + cut * 0.5 : half * 0.5 + 0.5;
          const outline = patch(
            i,
            near,
            far,
            [from, from === 0.5 ? bank : joint],
            [to, to === 0.5 ? -bank : -joint]
          );
          const settled = (wearOf(home + k * 5 + 1) - 0.5) * 0.12;
          const top = ([x, y]: Point2) =>
            0.05 +
            step +
            (x * outX + y * outY - near * 0.924) * DECK_PITCH +
            settled * (x * outY - y * outX);
          const edge = c === 1 ? MESH_MATERIAL.panel : MESH_MATERIAL.metal;
          addPlate(builder, outline, c === 1 ? 0.014 : 0.01, top, wearOf(home + k * 5 + 2), edge);
        }
      }
    }
    addSheet(builder, patch(i, 0.533, 0.553, [0, 0], [1, 0]), () => 0.1, MESH_MATERIAL.ember);
    addPlate(
      builder,
      patch(i, 0.49, 0.527, [0, 0], [1, 0]),
      0.01,
      () => 0.12,
      0.4,
      MESH_MATERIAL.metal
    );
  }
  addSheet(builder, regular(8, 0.495), () => 0, MESH_MATERIAL.ember);
  for (const [ring, { slabs, near, far, gap }] of DECK_COALS.entries()) {
    for (let k = 0; k < slabs; k++) {
      const n = 400 + ring * 50 + k;
      const at = (share: number, edge: number, way: number): Point2 => {
        const sway = (wearOf(400 + ring * 50 + ((k + edge) % slabs)) - 0.5) * 0.4;
        const angle = ((k + edge + sway) / slabs) * Math.PI * 2 + (way * gap) / share;
        // The outer slabs fill the well out to its eight sides.
        const offSide = angle - (Math.round(angle / (Math.PI / 4) - 0.5) + 0.5) * (Math.PI / 4);
        const reach = share === far ? (WELL * Math.cos(Math.PI / 8)) / Math.cos(offSide) : share;
        return [Math.cos(angle) * reach, Math.sin(angle) * reach];
      };
      const inner = near + wearOf(n + 0.3) * 0.02;
      const rim = ring === 0 ? far - wearOf(n + 0.6) * 0.02 : far;
      const slab = [at(rim, 0, 1), at(rim, 1, -1), at(inner, 1, -1), at(inner, 0, 1)];
      addSheet(builder, slab, () => 0.02, MESH_MATERIAL.seam, wearOf(n));
    }
  }
  return outer;
}

/**
 * One docking-arm module, 2.5 widths long: dark plates in two leaning rows, a molten channel between
 * them that carries the conduits' fire in, steel bands across it and a clamp at its outer end.
 */
function dockArmMesh(builder: MeshBuilder): Point2[] {
  const box = (x0: number, x1: number, y0: number, y1: number): Point2[] => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const body = box(-1.25, 1.25, -0.5, 0.5);
  addSheet(builder, body, () => 0.02, MESH_MATERIAL.body);
  addSheet(builder, box(-1.24, 1.24, -0.48, 0.48), () => 0.06, MESH_MATERIAL.seam);
  addSheet(builder, box(-1.25, 1.18, -0.045, 0.045), () => 0.08, MESH_MATERIAL.ember);
  for (const side of [-1, 1]) {
    const row = (x0: number, x1: number, from: number, to: number) =>
      box(x0, x1, Math.min(side * from, side * to), Math.max(side * from, side * to));
    const lean = ([, y]: Point2) => 0.12 + Math.abs(y) * 0.3;
    const cut = side * 0.16;
    for (const [k, [x0, x1]] of [
      [-1.23, -0.34 + cut],
      [-0.3 + cut, 0.78],
    ].entries()) {
      const tone = wearOf(700 + k * 3 + side);
      addPlate(
        builder,
        row(x0 as number, x1 as number, 0.12, 0.47),
        0.03,
        lean,
        tone,
        MESH_MATERIAL.panel
      );
    }
    addPlate(builder, row(0.83, 1.22, 0.1, 0.49), 0.05, () => 0.34, 0.8, MESH_MATERIAL.metal);
    addSheet(builder, row(0.94, 1.1, 0.24, 0.36), () => 0.36, MESH_MATERIAL.ember);
  }
  for (const x of [-0.85, 0.3]) {
    addPlate(
      builder,
      box(x - 0.05, x + 0.05, -0.3, 0.3),
      0.025,
      () => 0.3,
      0.6,
      MESH_MATERIAL.metal
    );
  }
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
