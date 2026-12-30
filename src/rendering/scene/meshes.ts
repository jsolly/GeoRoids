/**
 * Every static lit model, raised from the outlines that already define each
 * silhouette, normalized so its farthest solid point sits at radius 1. A model
 * drawn with instance scale `r` therefore covers exactly the circle of radius
 * `r`, which is how drawn bounds match hit sizes.
 */

import { EO_OUTLINES, type EoOutlineId } from '../../entities/satellite/eoOutlines';
import {
  addDome,
  addPillow,
  addPlate,
  addRingPlate,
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
import { ROLY_MESHES, type RolyMeshId, rolyPolyMesh } from './rolyPolyMesh';

const MESH_IDS = [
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
  'conduit-run',
  'conduit-step',
  'court-panel',
  'spider-plain',
  'spider-stripe',
  'spider-chevrons',
  'spider-spots',
  ...ROLY_MESHES,
] as const;
export type MeshId = (typeof MESH_IDS)[number];

export interface MeshEntry {
  /** First vertex in the atlas. */
  readonly base: number;
  readonly count: number;
  /** Body silhouette in the same normalized units, for 2D shadows. */
  readonly silhouette: Float32Array;
  /** Normalized units per source unit: the drawn size of a part measured in the units it was built in. */
  readonly sourceScale: number;
}

interface MeshAtlas {
  readonly vertices: Float32Array;
  readonly entries: Readonly<Record<MeshId, MeshEntry>>;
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

/** The hearth's stones: how many, where their ring lies, the joint after each, and its inner lip. */
const HEARTH_STONES = { count: 12, near: 0.8, far: 1, gap: 0.03, lip: 0.77 } as const;

/** Twelve worn stones round a bed of black ash, so the flames over it keep their shape. */
function hearthMesh(builder: MeshBuilder): Point2[] {
  const { count, near, far, gap, lip } = HEARTH_STONES;
  const turn = (Math.PI * 2) / count;
  // The body under them casts the shadow, and fire shows in the joints.
  addSheet(builder, regular(48, far * 0.985), () => 0.01, MESH_MATERIAL.body);
  addSheet(builder, regular(48, far * 0.98), () => 0.02, MESH_MATERIAL.ember, 0.2);
  for (let k = 0; k < count; k++) {
    const stone = { near, far, from: k * turn + gap, to: (k + 1) * turn - gap };
    // Each has settled a little: none lies quite as the next.
    const lean = (wearOf(310 + k) - 0.5) * 0.16;
    const crown = ([x, y]: Point2) => 0.12 + (Math.hypot(x, y) - near) * (0.06 + lean);
    const { stone: cut } = MESH_MATERIAL;
    addRingPlate(builder, stone, 0.022, crown, wearOf(330 + k), cut, cut);
  }
  const { iron, steel, seam } = MESH_MATERIAL;
  addSheet(builder, regular(48, lip), () => 0.03, seam);
  for (let k = 0; k < 4; k++) {
    const band = {
      near: 0.71,
      far: lip,
      from: (k * Math.PI) / 2 + 0.05,
      to: ((k + 1) * Math.PI) / 2 - 0.05,
    };
    addRingPlate(builder, band, 0.01, () => 0.06, 0.4, steel, iron);
  }
  return regular(48, 1);
}

/** One side of Town Square's octagon, as a turn. */
const DECK_TURN = Math.PI / 4;
/**
 * The courses of its plating on half of one side, from the rim in: how many plates share it, where
 * they lie, how high, and the worn edge round each. The deck is a shallow bowl round its fire, so
 * each course is a step down.
 */
const DECK_COURSES = [
  { plates: 1, near: 0.885, far: 0.985, step: 0.16, wear: 0.0045, edge: MESH_MATERIAL.steel },
  { plates: 2, near: 0.675, far: 0.875, step: 0.11, wear: 0.0055, edge: MESH_MATERIAL.steel },
  { plates: 1, near: 0.565, far: 0.665, step: 0.08, wear: 0.0045, edge: MESH_MATERIAL.steel },
] as const;
/** The dark gap round every plate. */
const DECK_JOINT = 0.005;
/** How steeply every plate faces the fire: enough to catch its light, and the key light, by side. */
const DECK_PITCH = 0.17;
/** Half the width of a molten channel at the well and at the rim, and how far the plates stand off. */
const DECK_CHANNEL = { mouth: 0.022, tail: 0.0098, bank: 0.034 } as const;
/** How far the well's round mouth lies from the fire. */
const WELL = 0.452;
/** The well's walls, from its mouth down: steep round collars, each lower and darker than the last. */
const WELL_COLLARS = [
  { near: 0.412, far: WELL, top: 0.1, pitch: 0.2, material: MESH_MATERIAL.stone },
  { near: 0.372, far: 0.404, top: 0.045, pitch: 0.5, material: MESH_MATERIAL.stone },
  { near: 0.336, far: 0.364, top: 0.01, pitch: 0.6, material: MESH_MATERIAL.seam },
] as const;
const WELL_SIDES = 72;
/** And its mouth is a ring of this many staves. */
const WELL_STAVES = 24;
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
      const face = relaid ? MESH_MATERIAL.slate : MESH_MATERIAL.iron;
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
  const { steel, iron, seam, ember } = MESH_MATERIAL;
  const stave = (Math.PI * 2) / WELL_STAVES;
  for (let k = 0; k < WELL_STAVES; k++) {
    // The mouth: a steel band out to the straight sides of the deck, notched every third stave.
    const far = k % 3 === 0 ? 0.474 : 0.488;
    const band = { near: WELL + 0.002, far, from: k * stave + 0.012, to: (k + 1) * stave - 0.012 };
    addRingPlate(builder, band, 0.004, () => 0.13, wearOf(610 + k), steel, iron);
  }
  const turn = (Math.PI * 2) / WELL_SIDES;
  for (let k = 0; k < WELL_SIDES; k++) {
    const patch = (near: number, far: number) => ringPatch(near, far, k * turn, (k + 1) * turn);
    addSheet(builder, patch(WELL - 0.004, 0.492), () => 0.06, seam);
    for (const [c, { near, far, top, pitch, material }] of WELL_COLLARS.entries()) {
      const fall = ([x, y]: Point2) => top + (Math.hypot(x, y) - far) * pitch;
      const block = Math.floor((k * 4) / WELL_SIDES + c * 0.5);
      addSheet(builder, patch(near, far), fall, material, wearOf(500 + c * 40 + block) * 0.7);
      // Fire shows in the joint under every collar.
      addSheet(builder, patch(near - 0.009, near), () => top - 0.05, ember);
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
  const { steel, iron, body, slate, ember, seam } = MESH_MATERIAL;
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
      const face = wearOf(seed + k * 3 + side) > 0.5 ? slate : iron;
      const plate = across(x + 0.02, x + step - 0.02, 0.2, 0.74, side);
      addPlate(builder, plate, 0.016, fall, wearOf(seed + k * 7 + side), steel, face);
      const skirt = across(x + 0.05, x + step - 0.05, 0.79, 0.99, side);
      addPlate(builder, skirt, 0.011, () => 0.08, wearOf(seed + k * 5 + side), iron, seam);
    }
  }
  for (let k = 0; k < ribs; k += 2) {
    const x = from + step * (k + 1);
    const reach = half(x) + 0.05;
    if (x < to - 0.1) {
      // A clamp: a steel yoke over the sleeve, its two jaws gripping the skirts.
      addPlate(builder, box(x - 0.055, x + 0.055, -reach, reach), 0.016, () => 0.38, 0.7, steel);
      for (const side of [-1, 1]) {
        const [y0, y1] = side < 0 ? [-reach - 0.03, -reach + 0.13] : [reach - 0.13, reach + 0.03];
        addPlate(builder, box(x - 0.1, x + 0.1, y0, y1), 0.016, () => 0.42, 0.35, steel);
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
  const { steel, iron, body, slate, ember, seam, lamp } = MESH_MATERIAL;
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
  addPlate(builder, head, 0.026, () => 0.3, 0.2, iron, seam);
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
    addPlate(builder, mirrored(shoulder, side), 0.022, lean, wearOf(720 + side), steel, slate);
    // The outer cheek, a plate standing off the shoulder.
    const cheek = mirrored(box(dock + 0.2, 0.9, 0.71, 0.93), side);
    addPlate(builder, cheek, 0.016, () => 0.36, 0.55, steel);
    // The lamp in its steel bezel, and a slit of the same light along the cheek.
    addPlate(builder, mirrored(box(0.38, 0.8, 0.25, 0.57), side), 0.02, () => 0.56, 0.8, steel);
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
    addPlate(builder, mirrored(jaw, side), 0.02, () => 0.44, 0.65, steel, slate);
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
  const { steel, iron, body, seam, lamp } = MESH_MATERIAL;
  const frame = box(-0.62, 0.7, -0.62, 0.62);
  addSheet(builder, frame, () => 0.02, body);
  addPlate(builder, frame, 0.05, () => 0.22, 0.3, steel, seam);
  for (const side of [-1, 1]) {
    const [y0, y1] = side < 0 ? [-0.5, -0.22] : [0.22, 0.5];
    addPlate(builder, box(-0.5, 0.58, y0, y1), 0.025, () => 0.3, wearOf(790 + side), iron);
  }
  addSheet(builder, box(-0.42, 0.5, -0.13, 0.13), () => 0.26, lamp);
  return frame;
}

/** The stones of a hearth's kerb, and how much of its ring each leaves to the gap after it. */
const KERB = { stones: 20, gap: 0.016, near: 0.885 } as const;

/**
 * The low kerb round a hearth's intake: worn stones set in a ring, every fifth a steel post with a
 * teal lamp in it. A lot nobody has built on yet is the kerb alone.
 */
function hearthKerbMesh(builder: MeshBuilder): Point2[] {
  const { steel, iron, stone, lamp } = MESH_MATERIAL;
  const turn = (Math.PI * 2) / KERB.stones;
  for (let k = 0; k < KERB.stones; k++) {
    const post = k % 5 === 0;
    const near = post ? KERB.near - 0.03 : KERB.near;
    const part = { near, far: 1, from: k * turn + KERB.gap, to: (k + 1) * turn - KERB.gap };
    const lean = (wearOf(860 + k) - 0.5) * 0.3;
    const top = ([x, y]: Point2) => 0.05 + (Math.hypot(x, y) - 0.95) * (post ? 0 : 0.25 + lean);
    addRingPlate(
      builder,
      part,
      0.009,
      top,
      wearOf(840 + k),
      post ? steel : stone,
      post ? iron : stone
    );
    if (post) {
      const middle = (k + 0.5) * turn;
      const cell = ringPatch(0.9, 0.955, middle - 0.06, middle + 0.06);
      addSheet(builder, cell, () => 0.055, lamp);
    }
  }
  return regular(KERB.stones * 4, 1);
}

/**
 * A length of conduit, in world units: how long a piece is and half its breadth, then the step one
 * takes: how far the ground drops, over how long, and how far the pipe stands off the ground it left.
 */
export const CONDUIT = { length: 30, half: 3.1, drop: 7, bend: 9, stand: 1.6 } as const;
/** Its skin, from the slit its fire shows through out: how far each strip reaches, and its height. */
const CONDUIT_SKIN = [
  { from: 0.75, to: 1.25, high: 2.9, low: 2.9 },
  { from: 1.25, to: 2.2, high: 2.9, low: 2.2 },
  { from: 2.2, to: CONDUIT.half, high: 2.2, low: 0.6 },
] as const;

/**
 * One length of a conduit along x: a worn steel pipe whose fire shows through the slit along its top.
 * The `step` one has a ledge of the ground at its middle, with the high ground on the -x side: a
 * clamp holds it at the lip, it bends over, and its shadow falls off the lip and comes back to it.
 */
function conduitMesh(builder: MeshBuilder, step: boolean): Point2[] {
  const { length, half, drop, bend, stand } = CONDUIT;
  const { steel, iron, ember } = MESH_MATERIAL;
  const end = length / 2;
  const cuts = step ? [-end, 0, bend * 0.33, bend * 0.72, bend, end] : [-end, end];
  // The way down is an S, so its middle leans furthest and takes the light most differently.
  const fallen = (x: number) => {
    const t = Math.min(1, Math.max(0, x / bend));
    return step ? drop * t * t * (3 - 2 * t) : 0;
  };
  for (let n = 0; n + 1 < cuts.length; n++) {
    const [x0, x1] = [cuts[n] as number, cuts[n + 1] as number];
    // Over the lip the ground is `drop` below the pipe at once; the pipe is down again at `bend`.
    const above = (x: number) => stand + (step && n > 0 ? drop - fallen(x) : 0);
    const lies = ([x]: Point2) => -fallen(x);
    for (const side of [-1, 1]) {
      const strip = (from: number, to: number): Point2[] => [
        [x0, side * to],
        [x1, side * to],
        [x1, side * from],
        [x0, side * from],
      ];
      addSkirt(builder, strip(0, half + 0.8), ([x]) => above(x));
      for (const [k, { from, to, high, low }] of CONDUIT_SKIN.entries()) {
        const skin = (p: Point2) =>
          lies(p) + high + ((low - high) * (Math.abs(p[1]) - from)) / (to - from);
        addSheet(builder, strip(from, to), skin, k === 0 ? steel : iron, 0.5);
      }
    }
    addSheet(builder, box(x0, x1, -0.75, 0.75), (p) => lies(p) + 2.7, ember, 0.5);
  }
  if (step) {
    addPlate(builder, box(-3.4, -0.4, -half - 1.3, half + 1.3), 0.5, () => 3.6, 0.7, steel);
  }
  return box(-end, end, -half, half);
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

/** The shadow outline, scaled like the model, never reaching past the solid that casts it. */
function fitSilhouette(body: readonly Point2[], scale: number): Float32Array {
  const silhouette: number[] = [];
  for (const [x, y] of body) {
    const fit = scale / Math.max(1, Math.hypot(x, y) * scale);
    silhouette.push(x * fit, y * fit);
  }
  return Float32Array.from(silhouette);
}

function buildMesh(
  id: MeshId,
  seed: number
): { vertices: number[]; silhouette: Float32Array; sourceScale: number } {
  const builder = createMeshBuilder(seed);
  let body: readonly Point2[];
  if (id.startsWith('eo-')) {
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
  } else if (id === 'conduit-run' || id === 'conduit-step') {
    body = conduitMesh(builder, id === 'conduit-step');
  } else if (id === 'court-panel') {
    body = courtPanelMesh(builder);
  } else if (id.startsWith('roly-')) {
    body = rolyPolyMesh(builder, id as RolyMeshId);
  } else {
    body = spiderBodyMesh(builder, id.slice('spider-'.length) as SpiderMarking);
  }
  const extent = meshPlanarExtent(builder.vertices);
  normalizeMeshExtent(builder.vertices);
  const sourceScale = 1 / extent;
  return { vertices: builder.vertices, silhouette: fitSilhouette(body, sourceScale), sourceScale };
}

function buildAtlas(): MeshAtlas {
  const all: number[] = [];
  const entries = {} as Record<MeshId, MeshEntry>;
  for (const [index, id] of MESH_IDS.entries()) {
    const { vertices, silhouette, sourceScale } = buildMesh(id, index + 1);
    entries[id] = {
      base: all.length / MESH_FLOATS_PER_VERTEX,
      count: vertices.length / MESH_FLOATS_PER_VERTEX,
      silhouette,
      sourceScale,
    };
    for (const value of vertices) {
      all.push(value);
    }
  }
  return { vertices: Float32Array.from(all), entries };
}

let atlas: MeshAtlas | null = null;

/** The one mesh atlas both backends draw from, built on first use. */
export function meshAtlas(): MeshAtlas {
  atlas ??= buildAtlas();
  return atlas;
}

export function eoMeshId(typeId: EoOutlineId): MeshId {
  return `eo-${typeId}`;
}
