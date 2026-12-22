/**
 * Every static lit model, raised from the outlines that already define each
 * silhouette, normalized so its farthest solid point sits at radius 1. A model
 * drawn with instance scale `r` therefore covers exactly the circle of radius
 * `r`, which is how drawn bounds match hit sizes.
 */

import {
  kitSlots,
  type LoadoutSlot,
  modulesForSlot,
  type ShipLoadout,
  STOCK_LOADOUT,
  withModule,
} from '../../../shared/loadout';
import { HAULER_UTILITY_IDS } from '../../../shared/shipUtilities';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import { EO_OUTLINES, type EoOutlineId } from '../../entities/satellite/eoOutlines';
import {
  addDome,
  addPillow,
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
import { buildShipModel, type ShipPartSlot } from './shipModels';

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

export interface MeshEntry {
  readonly id: string;
  /** First vertex in the atlas. */
  readonly base: number;
  readonly count: number;
  /** Planar extent after normalization: 1 for every whole mesh, a refitted ship's part its own reach. */
  readonly extent: number;
  /** Body silhouette in the same normalized units, for 2D shadows and rims. */
  readonly silhouette: Float32Array;
  /**
   * Normalized units per source unit: a point given in the outline coordinates the
   * model was built in (a nozzle, a gun) lands on the drawn model after this scale.
   */
  readonly sourceScale: number;
}

interface MeshAtlas {
  readonly vertices: Float32Array;
  readonly entries: Readonly<Record<MeshId, MeshEntry>>;
  /** The pieces of a refitted ship: each kit's bare hull, bay tools and every module, by `partKey`. */
  readonly parts: ReadonlyMap<string, MeshEntry>;
  /** Vertex count of the largest mesh; vertex-pulled draws process this many per instance. */
  readonly maxCount: number;
}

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

/** Twelve lit stone blocks around a dark fire bed; flames are emissive particles. */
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
    material: MESH_MATERIAL.panel,
    outlineEdge: 0.2,
  });
  return regular(24, 1);
}

/** Town Square's octagonal deck: eight lit plates around an open well where the hearth sits. */
function townDeckMesh(builder: MeshBuilder): Point2[] {
  const outer = regular(8, 1);
  const inner = regular(8, 0.5);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    addPillow(
      builder,
      [outer[i] as Point2, outer[j] as Point2, inner[j] as Point2, inner[i] as Point2],
      {
        relief: 0.035,
        rise: 0.12,
        material: i % 2 === 0 ? MESH_MATERIAL.body : MESH_MATERIAL.panel,
      }
    );
  }
  return outer;
}

/** One docking-arm module, 2.5 widths long, with a lamp at its outer end. */
function dockArmMesh(builder: MeshBuilder): Point2[] {
  const body: Point2[] = [
    [-1.25, -0.5],
    [1.25, -0.5],
    [1.25, 0.5],
    [-1.25, 0.5],
  ];
  addPillow(builder, body, { relief: 0.18, rise: 0.3, material: MESH_MATERIAL.body });
  addMountedPart(
    builder,
    body,
    [
      [-0.9, -0.22],
      [0.7, -0.22],
      [0.7, 0.22],
      [-0.9, 0.22],
    ],
    MESH_MATERIAL.panel
  );
  const lampBase = pillowHeightAt(body, [1.05, 0], {
    relief: 0.18,
    rise: 0.3,
    material: MESH_MATERIAL.body,
  });
  addDome(builder, 1.05, 0, 0.12, 0.3, lampBase, 0.05, MESH_MATERIAL.emissive, 6);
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

function buildMesh(
  id: MeshId,
  seed: number
): { vertices: number[]; silhouette: number[]; sourceScale: number } {
  const builder = createMeshBuilder(seed);
  let body: readonly Point2[];
  if (id === 'scout' || id === 'hauler') {
    body = buildShipModel(builder, id, null);
  } else if (id.startsWith('hauler-')) {
    body = buildShipModel(builder, 'hauler', id.slice('hauler-'.length) as HaulerUtilityId);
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
  // The shadow outline never reaches past the solid model that casts it.
  const silhouette: number[] = [];
  for (const point of body) {
    const reach = Math.hypot(point[0], point[1]) / extent;
    const fit = reach > 1 ? 1 / reach : 1;
    silhouette.push((point[0] / extent) * fit, (point[1] / extent) * fit);
  }
  return { vertices: builder.vertices, silhouette, sourceScale: 1 / extent };
}

function partKey(kitId: ShipKitId, slot: ShipPartSlot, id: string): string {
  return `${kitId}/${slot}/${id}`;
}

/** Every ship piece as built on the whole ship, one per slot, in the kit outline's units. */
function shipPieces(
  kitId: ShipKitId,
  utility: HaulerUtilityId | null,
  loadout: ShipLoadout
): { pieces: Map<ShipPartSlot, number[]>; extent: number } {
  const builder = createMeshBuilder(MESH_IDS.indexOf(kitId) + 1);
  const runs: { slot: ShipPartSlot; from: number }[] = [];
  buildShipModel(builder, kitId, utility, loadout, {
    part: (slot, _side, from) => runs.push({ slot, from }),
  });
  const pieces = new Map<ShipPartSlot, number[]>();
  for (const [index, { slot, from }] of runs.entries()) {
    const run = builder.vertices.slice(from, runs[index + 1]?.from ?? builder.vertices.length);
    pieces.set(slot, [...(pieces.get(slot) ?? []), ...run]);
  }
  return { pieces, extent: meshPlanarExtent(builder.vertices) };
}

function buildAtlas(): MeshAtlas {
  const all: number[] = [];
  const entries = {} as Record<MeshId, MeshEntry>;
  let maxCount = 0;
  for (const [index, id] of MESH_IDS.entries()) {
    const { vertices, silhouette, sourceScale } = buildMesh(id, index + 1);
    const count = vertices.length / MESH_FLOATS_PER_VERTEX;
    entries[id] = {
      id,
      base: all.length / MESH_FLOATS_PER_VERTEX,
      count,
      extent: meshPlanarExtent(vertices),
      silhouette: Float32Array.from(silhouette),
      sourceScale,
    };
    maxCount = Math.max(maxCount, count);
    for (const value of vertices) {
      all.push(value);
    }
  }
  const parts = new Map<string, MeshEntry>();
  const addPart = (key: string, kitId: ShipKitId, source: number[]): void => {
    if (parts.has(key)) {
      return;
    }
    // A module is drawn at its stock ship's scale, so it lands on the hull it was modelled on.
    const { sourceScale, silhouette } = entries[kitId];
    const vertices = source.map((value, index) =>
      index % MESH_FLOATS_PER_VERTEX < 3 ? value * sourceScale : value
    );
    const count = vertices.length / MESH_FLOATS_PER_VERTEX;
    parts.set(key, {
      id: key,
      base: all.length / MESH_FLOATS_PER_VERTEX,
      count,
      extent: meshPlanarExtent(vertices),
      silhouette: key === partKey(kitId, 'core', '') ? silhouette : new Float32Array(0),
      sourceScale,
    });
    maxCount = Math.max(maxCount, count);
    for (const value of vertices) {
      all.push(value);
    }
  };
  for (const kitId of ['scout', 'hauler'] as const) {
    const bare = shipPieces(kitId, null, STOCK_LOADOUT).pieces;
    addPart(partKey(kitId, 'core', ''), kitId, bare.get('core') ?? []);
    for (const slot of kitSlots(kitId)) {
      for (const module of modulesForSlot(slot)) {
        const fitted = shipPieces(kitId, null, withModule(STOCK_LOADOUT, module.id)).pieces;
        addPart(partKey(kitId, slot, module.id), kitId, fitted.get(slot) ?? []);
      }
    }
  }
  for (const utility of HAULER_UTILITY_IDS) {
    const fitted = shipPieces('hauler', utility, STOCK_LOADOUT).pieces;
    addPart(partKey('hauler', 'utility', utility), 'hauler', fitted.get('utility') ?? []);
  }
  return { vertices: Float32Array.from(all), entries, parts, maxCount };
}

let atlas: MeshAtlas | null = null;

/** The one mesh atlas both backends draw from, built on first use. */
export function meshAtlas(): MeshAtlas {
  atlas ??= buildAtlas();
  return atlas;
}

export function shipMeshId(kitId: ShipKitId, utility: HaulerUtilityId | null): MeshId {
  if (kitId === 'hauler' && utility) {
    return `hauler-${utility}`;
  }
  return kitId;
}

const refits = new Map<string, readonly MeshEntry[]>();

/**
 * The meshes a flying ship is drawn from: one for the stock fit, else the bare
 * hull and each fitted module, so a refit shows on the hull in flight.
 */
export function shipMeshes(
  kitId: ShipKitId,
  utility: HaulerUtilityId | null,
  loadout: ShipLoadout
): readonly MeshEntry[] {
  const { entries, parts } = meshAtlas();
  const slots: readonly LoadoutSlot[] = kitSlots(kitId);
  if (slots.every((slot) => loadout[slot] === STOCK_LOADOUT[slot])) {
    return [entries[shipMeshId(kitId, utility)]];
  }
  const key = [kitId, utility, ...slots.map((slot) => loadout[slot])].join('/');
  let meshes = refits.get(key);
  if (!meshes) {
    const keys = [
      partKey(kitId, 'core', ''),
      ...(utility ? [partKey(kitId, 'utility', utility)] : []),
      ...slots.map((slot) => partKey(kitId, slot, loadout[slot])),
    ];
    meshes = keys.map((part) => {
      const mesh = parts.get(part);
      if (!mesh) {
        throw new Error(`No ship part ${part} in the mesh atlas`);
      }
      return mesh;
    });
    refits.set(key, meshes);
  }
  return meshes;
}

export function eoMeshId(typeId: EoOutlineId): MeshId {
  return `eo-${typeId}`;
}
