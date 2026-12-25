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
  'dock-sleeve',
  'dock-pod',
  'hearth-kerb',
  'court-panel',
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

/** One side of Town Square's octagon, as a turn. */
const DECK_TURN = Math.PI / 4;
/**
 * The courses of its plating on half of one side, from the rim in: how many plates share it, where
 * they lie, how high, and the worn edge round each. The deck is a shallow bowl round its fire, so
 * each course is a step down.
 */
const DECK_COURSES = [
  { plates: 1, near: 0.885, far: 0.985, step: 0.16, wear: 0.01, edge: MESH_MATERIAL.metal },
  { plates: 2, near: 0.675, far: 0.875, step: 0.11, wear: 0.014, edge: MESH_MATERIAL.panel },
  { plates: 1, near: 0.565, far: 0.665, step: 0.08, wear: 0.01, edge: MESH_MATERIAL.metal },
] as const;
/** The dark gap round every plate. */
const DECK_JOINT = 0.007;
/** How steeply every plate faces the fire: enough to catch its light, and the key light, by side. */
const DECK_PITCH = 0.17;
/** Half the width of a molten channel at the well and at the rim, and how far the plates stand off. */
const DECK_CHANNEL = { mouth: 0.022, tail: 0.0098, bank: 0.034 } as const;
/** How far the well's round mouth lies from the fire. */
const WELL = 0.452;
/** The well's walls, from its mouth down: steep round collars, each lower and darker than the last. */
const WELL_COLLARS = [
  { near: 0.412, far: WELL, top: 0.1, pitch: 0.2, material: MESH_MATERIAL.panel },
  { near: 0.372, far: 0.404, top: 0.045, pitch: 0.5, material: MESH_MATERIAL.slate },
  { near: 0.336, far: 0.364, top: 0.01, pitch: 0.6, material: MESH_MATERIAL.seam },
] as const;
const WELL_SIDES = 24;
/** The coals at the bottom, under the hearth: slabs, where they lie, and half the gap between. */
const DECK_COALS = { slabs: 15, near: 0.27, far: 0.326, gap: 0.007 } as const;

/** A fixed 0..1 for every `n`, stirred enough that neighbours differ. */
function wearOf(n: number): number {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

/** A place along a side of the deck: a share of its length, and an offset past that in deck radii. */
type Along = readonly [share: number, offset: number];

/** The part of side `side` of the deck between two reaches from its middle and two places along it. */
function deckPatch(side: number, near: number, far: number, t0: Along, t1: Along): Point2[] {
  const corner = (i: number): Point2 => [Math.cos(i * DECK_TURN), Math.sin(i * DECK_TURN)];
  const [a, b] = [corner(side), corner(side + 1)];
  const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const at = (reach: number, [share, offset]: Along): Point2 => {
    const t = share + offset / (reach * span);
    return [(a[0] + (b[0] - a[0]) * t) * reach, (a[1] + (b[1] - a[1]) * t) * reach];
  };
  return [at(far, t0), at(far, t1), at(near, t1), at(near, t0)];
}

/** The plates on half `half` (0 or 1) of side `side`, each settled a little askew in the bowl. */
function addDeckPlates(builder: MeshBuilder, side: number, half: number): void {
  const facing = (side + 0.5) * DECK_TURN;
  const [outX, outY] = [Math.cos(facing), Math.sin(facing)];
  const start = half / 2;
  for (const [c, { plates, near, far, step, wear, edge }] of DECK_COURSES.entries()) {
    const home = side * 31 + half * 7 + c * 3;
    const cut = start + 0.25 + (wearOf(home) - 0.5) * 0.12;
    const cuts = plates === 1 ? [start, start + 0.5] : [start, cut, start + 0.5];
    for (let k = 0; k < plates; k++) {
      // Next to the channel a plate stands back from it; elsewhere there is only a joint.
      const [from, to] = [cuts[k] as number, cuts[k + 1] as number];
      const outline = deckPatch(
        side,
        near,
        far,
        [from, from === 0.5 ? DECK_CHANNEL.bank : DECK_JOINT],
        [to, to === 0.5 ? -DECK_CHANNEL.bank : -DECK_JOINT]
      );
      const askew = (wearOf(home + k * 5 + 1) - 0.5) * 0.12;
      const top = ([x, y]: Point2) =>
        step + (x * outX + y * outY - near) * DECK_PITCH + askew * (x * outY - y * outX);
      // Relaid over the years: every third plate or so was cut from another, bluer sheet.
      const relaid = wearOf(home + k * 11 + 4) > 0.64;
      const face = relaid ? MESH_MATERIAL.slate : MESH_MATERIAL.panel;
      addPlate(builder, outline, wear, top, wearOf(home + k * 5 + 2), edge, face);
    }
  }
}

/** The part of a ring between two distances from the fire, from turn `a0` to turn `a1`. */
function ringPatch(near: number, far: number, a0: number, a1: number): Point2[] {
  const at = (reach: number, angle: number): Point2 => [
    Math.cos(angle) * reach,
    Math.sin(angle) * reach,
  ];
  return [at(far, a0), at(far, a1), at(near, a1), at(near, a0)];
}

/** The round well in the deck: a steel mouth, its stepping walls, and black coals over fire at the bottom. */
function addWell(builder: MeshBuilder): void {
  const turn = (Math.PI * 2) / WELL_SIDES;
  for (let k = 0; k < WELL_SIDES; k++) {
    const patch = (near: number, far: number, gap = 0) =>
      ringPatch(near, far, k * turn + gap, (k + 1) * turn - gap);
    // The mouth: a steel band out to the straight sides of the deck, notched every third stave.
    const notched = k % 3 === 0;
    addSheet(builder, patch(WELL - 0.004, 0.492), () => 0.06, MESH_MATERIAL.seam);
    addPlate(
      builder,
      patch(WELL + 0.002, notched ? 0.474 : 0.488, 0.006),
      0.008,
      () => 0.13,
      wearOf(610 + k),
      MESH_MATERIAL.metal
    );
    for (const [c, { near, far, top, pitch, material }] of WELL_COLLARS.entries()) {
      const fall = ([x, y]: Point2) => top + (Math.hypot(x, y) - far) * pitch;
      addSheet(builder, patch(near, far), fall, material, wearOf(500 + c * 40 + k) * 0.7);
      // Fire shows in the joint under every collar.
      addSheet(builder, patch(near - 0.009, near), () => top - 0.05, MESH_MATERIAL.ember);
    }
  }
  addCoals(builder);
}

function addCoals(builder: MeshBuilder): void {
  const { slabs, near, far, gap } = DECK_COALS;
  addSheet(builder, regular(WELL_SIDES, 0.33), () => -0.05, MESH_MATERIAL.ember);
  for (let k = 0; k < slabs; k++) {
    const edge = (n: number) =>
      ((n + (wearOf(400 + (n % slabs)) - 0.5) * 0.4) / slabs) * Math.PI * 2;
    const inner = near + wearOf(400 + k + 0.3) * 0.02;
    const slab = ringPatch(inner, far, edge(k) + gap / near, edge(k + 1) - gap / near);
    addSheet(builder, slab, () => -0.03, MESH_MATERIAL.seam, wearOf(400 + k));
  }
}

/**
 * Town Square's octagonal deck: a bowl of dark plates stepping down to an open well where the hearth
 * sits, so every plate faces the fire and wears its light. Molten channels run in from the middle of
 * each side, where the docking arms meet it, to the glowing lip of the well, whose round walls step
 * down into the dark round the coals.
 */
function townDeckMesh(builder: MeshBuilder): Point2[] {
  const { mouth, tail } = DECK_CHANNEL;
  for (let side = 0; side < 8; side++) {
    const across = (near: number, far: number) => deckPatch(side, near, far, [0, 0], [1, 0]);
    // The body under the plates, thin at its edge, casts the deck's shadow.
    addSkirt(builder, across(0.8, 1));
    addSheet(builder, across(0.49, 0.995), () => 0.03, MESH_MATERIAL.seam);
    const [rimLeft, rimRight] = deckPatch(side, 0.5, 0.97, [0.5, -tail], [0.5, tail]);
    const [, , wellRight, wellLeft] = deckPatch(side, 0.5, 0.97, [0.5, -mouth], [0.5, mouth]);
    const channel = [rimLeft, rimRight, wellRight, wellLeft] as Point2[];
    addSheet(builder, channel, () => 0.04, MESH_MATERIAL.ember);
    addDeckPlates(builder, side, 0);
    addDeckPlates(builder, side, 1);
    addSheet(builder, across(0.533, 0.553), () => 0.1, MESH_MATERIAL.ember);
  }
  addWell(builder);
  return regular(8, 1);
}

/** Half the width of a docking arm's sleeve at the deck and where its dock begins, in arm widths. */
const SLEEVE = { root: 0.86, neck: 0.56, from: -1.25, to: 1.25, dock: 0.2 } as const;

const box = (x0: number, x1: number, y0: number, y1: number): Point2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

/**
 * A docking arm's sleeve from `from` to `to` along it, tapering from the deck out: dark ribbed armour
 * in two leaning rows round a molten channel that carries the conduits' fire in, with clamps over it.
 */
function addSleeve(builder: MeshBuilder, to: number, ribs: number, seed: number): void {
  const { metal, panel, body, slate, ember, seam } = MESH_MATERIAL;
  const { root, neck, from } = SLEEVE;
  const half = (x: number) => root + ((neck - root) * (x - from)) / (to - from);
  const across = (x0: number, x1: number, inner: number, outer: number, side: number): Point2[] => [
    [x0, side * inner * half(x0)],
    [x1, side * inner * half(x1)],
    [x1, side * outer * half(x1)],
    [x0, side * outer * half(x0)],
  ];
  const step = (to - from) / ribs;
  // Under everything, the one body that casts the sleeve's shadow.
  const outline = [
    [from, -half(from)],
    [to, -half(to)],
    [to, half(to)],
    [from, half(from)],
  ] as const;
  addSheet(builder, outline, () => 0.01, body);
  addSheet(builder, box(from, to, -0.07, 0.07), () => 0.08, ember);
  for (const side of [-1, 1]) {
    addSheet(builder, across(from, to, 0.08, 1, side), () => 0.03, seam);
    // Armour that falls away from the channel on both sides, so one row is lit and the other dark.
    const fall = ([, y]: Point2) => 0.36 - Math.abs(y) * 0.34;
    for (let k = 0; k < ribs; k++) {
      const x = from + step * k;
      const face = wearOf(seed + k * 3 + side) > 0.5 ? slate : panel;
      const plate = across(x + 0.02, x + step - 0.02, 0.2, 0.74, side);
      addPlate(builder, plate, 0.035, fall, wearOf(seed + k * 7 + side), metal, face);
      const skirt = across(x + 0.05, x + step - 0.05, 0.79, 0.99, side);
      addPlate(builder, skirt, 0.02, () => 0.08, wearOf(seed + k * 5 + side), panel, seam);
    }
  }
  for (let k = 0; k < ribs; k += 2) {
    const x = from + step * (k + 1);
    const reach = half(x) + 0.05;
    if (x < to - 0.1) {
      // A clamp: a steel yoke over the sleeve, its two jaws gripping the skirts.
      addPlate(builder, box(x - 0.055, x + 0.055, -reach, reach), 0.03, () => 0.38, 0.7, metal);
      for (const side of [-1, 1]) {
        const [y0, y1] = side < 0 ? [-reach - 0.03, -reach + 0.13] : [reach - 0.13, reach + 0.03];
        addPlate(builder, box(x - 0.1, x + 0.1, y0, y1), 0.03, () => 0.42, 0.35, metal);
      }
    }
  }
}

/** A docking arm of a grown settlement, short of its dock: 2.5 widths of sleeve. */
function dockSleeveMesh(builder: MeshBuilder): Point2[] {
  const { root, neck, from, to } = SLEEVE;
  addSleeve(builder, to, 4, 760);
  return [
    [from, -root],
    [to, -neck],
    [to, neck],
    [from, root],
  ];
}

/**
 * The last module of a docking arm, 2.5 widths long: the tapering sleeve, then the dock, an armoured
 * head with teal lamps set in its shoulders and two jaws that hold a berth open at its tip.
 */
function dockArmMesh(builder: MeshBuilder): Point2[] {
  const { metal, panel, body, slate, ember, seam, lamp } = MESH_MATERIAL;
  const { root, neck, from, dock } = SLEEVE;
  addSleeve(builder, dock, 3, 700);
  const mirrored = (points: readonly Point2[], side: number): Point2[] =>
    side > 0 ? [...points] : points.map(([x, y]): Point2 => [x, -y]).reverse();
  const head: Point2[] = [
    [dock - 0.06, -0.7],
    [dock + 0.12, -0.96],
    [0.94, -0.96],
    [1.08, -0.76],
    [1.08, 0.76],
    [0.94, 0.96],
    [dock + 0.12, 0.96],
    [dock - 0.06, 0.7],
  ];
  addSheet(builder, head, () => 0.02, body);
  addPlate(builder, head, 0.06, () => 0.3, 0.2, panel, seam);
  addSheet(builder, box(dock - 0.06, 1.08, -0.08, 0.08), () => 0.33, ember);
  for (const side of [-1, 1]) {
    const shoulder: Point2[] = [
      [dock, 0.17],
      [0.94, 0.17],
      [0.94, 0.66],
      [dock + 0.14, 0.66],
      [dock, 0.5],
    ];
    const lean = ([, y]: Point2) => 0.52 - Math.abs(y) * 0.22;
    addPlate(builder, mirrored(shoulder, side), 0.05, lean, wearOf(720 + side), metal, slate);
    // The outer cheek, a plate standing off the shoulder.
    const cheek = mirrored(box(dock + 0.2, 0.9, 0.71, 0.93), side);
    addPlate(builder, cheek, 0.035, () => 0.36, 0.55, metal);
    // The lamp in its steel bezel, and a slit of the same light along the cheek.
    addPlate(builder, mirrored(box(0.38, 0.8, 0.25, 0.57), side), 0.045, () => 0.56, 0.8, metal);
    addSheet(builder, mirrored(box(0.44, 0.74, 0.31, 0.51), side), () => 0.57, lamp);
    addSheet(builder, mirrored(box(0.5, 0.84, 0.8, 0.85), side), () => 0.38, lamp);
    // The jaw, and the guide lamp at its tip.
    const jaw: Point2[] = [
      [0.98, 0.3],
      [1.16, 0.3],
      [1.25, 0.42],
      [1.25, 0.56],
      [1.1, 0.78],
      [0.98, 0.78],
    ];
    addPlate(builder, mirrored(jaw, side), 0.045, () => 0.44, 0.65, metal, slate);
    addSheet(builder, mirrored(box(1.13, 1.2, 0.42, 0.55), side), () => 0.45, lamp);
  }
  return [
    [from, -root],
    [dock, -neck],
    [dock + 0.12, -0.96],
    [0.94, -0.96],
    [1.25, -0.5],
    [1.25, 0.5],
    [0.94, 0.96],
    [dock + 0.12, 0.96],
    [dock, neck],
    [from, root],
  ];
}

/** A tender moored between two arms: a dark frame round one teal cell. */
function dockPodMesh(builder: MeshBuilder): Point2[] {
  const { metal, panel, body, seam, lamp } = MESH_MATERIAL;
  const frame = box(-0.62, 0.7, -0.62, 0.62);
  addSheet(builder, frame, () => 0.02, body);
  addPlate(builder, frame, 0.1, () => 0.22, 0.3, metal, seam);
  for (const side of [-1, 1]) {
    const [y0, y1] = side < 0 ? [-0.5, -0.22] : [0.22, 0.5];
    addPlate(builder, box(-0.5, 0.58, y0, y1), 0.05, () => 0.3, wearOf(790 + side), panel);
  }
  addSheet(builder, box(-0.42, 0.5, -0.13, 0.13), () => 0.26, lamp);
  return frame;
}

/** The stones of a hearth's kerb, and how much of its ring each leaves to the gap after it. */
const KERB = { stones: 20, gap: 0.018, near: 0.88 } as const;

/**
 * The low kerb round a hearth's intake: worn stones set in a ring, every fifth a steel post with a
 * teal lamp in it. A lot nobody has built on yet is the kerb alone.
 */
function hearthKerbMesh(builder: MeshBuilder): Point2[] {
  const turn = (Math.PI * 2) / KERB.stones;
  for (let k = 0; k < KERB.stones; k++) {
    const post = k % 5 === 0;
    const near = post ? KERB.near - 0.03 : KERB.near;
    const from = k * turn + KERB.gap;
    const stone = ringPatch(near, 1, from, (k + 1) * turn - KERB.gap);
    const material = post ? MESH_MATERIAL.metal : MESH_MATERIAL.panel;
    const face = post ? MESH_MATERIAL.panel : MESH_MATERIAL.body;
    addPlate(builder, stone, 0.02, () => 0.05, wearOf(840 + k), material, face);
    if (post) {
      const middle = (k + 0.5) * turn;
      const cell = ringPatch(0.9, 0.955, middle - 0.06, middle + 0.06);
      addSheet(builder, cell, () => 0.055, MESH_MATERIAL.lamp);
    }
  }
  return regular(KERB.stones * 2, 1);
}

/** Half the thickness of a Ricochet Court panel, in half lengths of it. */
const PANEL = { half: 0.05, bays: 7 } as const;

/** One mirror wall of the Ricochet Court: a lit glass blade between steel rails, held by two pylons. */
function courtPanelMesh(builder: MeshBuilder): Point2[] {
  const { metal, panel, seam, trim } = MESH_MATERIAL;
  const { half, bays } = PANEL;
  addSheet(builder, box(-0.96, 0.96, -half * 0.8, half * 0.8), () => 0.02, MESH_MATERIAL.body);
  addSheet(builder, box(-0.95, 0.95, -half * 0.34, half * 0.34), () => 0.03, seam);
  addSheet(builder, box(-0.95, 0.95, -half * 0.2, half * 0.2), () => 0.05, trim);
  const step = 1.86 / bays;
  for (let k = 0; k < bays; k++) {
    const x = -0.93 + step * k;
    for (const side of [-1, 1]) {
      const [y0, y1] = side < 0 ? [-half * 0.82, -half * 0.34] : [half * 0.34, half * 0.82];
      const lean = ([, y]: Point2) => 0.06 - Math.abs(y) * 0.5;
      const rail = box(x + 0.008, x + step - 0.008, y0, y1);
      addPlate(builder, rail, 0.006, lean, wearOf(880 + k * 3 + side), metal, panel);
    }
  }
  for (const end of [-1, 1]) {
    const pylon = regular(6, 0.062).map(([x, y]): Point2 => [x * 0.75 + end * 0.953, y]);
    addPlate(builder, pylon, 0.014, () => 0.1, 0.6, metal, panel);
    addSheet(
      builder,
      regular(6, 0.024).map(([x, y]): Point2 => [x + end * 0.953, y]),
      () => 0.105,
      trim
    );
  }
  return box(-1, 1, -half, half);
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
  } else if (id === 'dock-sleeve') {
    body = dockSleeveMesh(builder);
  } else if (id === 'dock-pod') {
    body = dockPodMesh(builder);
  } else if (id === 'hearth-kerb') {
    body = hearthKerbMesh(builder);
  } else if (id === 'court-panel') {
    body = courtPanelMesh(builder);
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
