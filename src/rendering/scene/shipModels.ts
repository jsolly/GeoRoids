/**
 * The crew's hero models: the Scout and the Hauler built as machined,
 * flat-faceted assemblies rather than one inflated outline. Every part is a
 * loft (a section swept along a path) or a dome, laid over the kit outline in
 * `hullOutlines.ts`, so the plan view keeps each kit's silhouette: the Scout's
 * solid swept delta with its forward dish, twin wing nacelles beside the main
 * bell and wingtip pods, and the Hauler's twin towers, cargo yoke, sponsons and
 * two engine bells.
 *
 * Every part belongs to the core hull or to one loadout mount
 * (`shared/loadout.ts`), and each mounted module builds its own hardware: a
 * Torch Drive swaps in heavier bells wrapped in coils, a Bastion frame has square
 * slab wings. Each shows in the plan view, so a refit reads on the flying ship.
 * `meshes.ts` splits the model at its mounts and draws the fitted pieces.
 *
 * Coordinates are hull-local outline units: x is forward (`f`), y is the
 * lateral `p` axis. `meshes.ts` normalizes the finished model so its farthest
 * solid point sits at radius 1; no module reaches past the stock model's
 * extent, so every fit shares one scale.
 *
 * Materials carry the crew identity: deep glossy paint in the crew colour, pale
 * crew-tinted steel frames, dark glass and insets, saturated running-light
 * trims that stay on at idle, and emissive engine bells that flare with thrust.
 */

import { type LoadoutSlot, type ShipLoadout, STOCK_LOADOUT } from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import { getKitHullOutline } from '../../entities/ship/hullOutlines';
import {
  addDome,
  addLoft,
  LOFT_PROFILE,
  type LoftStation,
  MESH_MATERIAL,
  type MeshBuilder,
  type Point2,
} from './meshGeometry';

const { paint, panel, glass, emissive, metal, trim } = MESH_MATERIAL;
type Material = (typeof MESH_MATERIAL)[keyof typeof MESH_MATERIAL];
const FORWARD: Point2 = [1, 0];
const ACROSS: Point2 = [0, 1];

/** Which assembly a part belongs to: the fixed hull, the Hauler's bay tool or one loadout mount. */
export type ShipPartSlot = LoadoutSlot | 'core' | 'utility';
/** Port (+1, +y), starboard (-1) or on the centreline (0). */
type ShipPartSide = -1 | 0 | 1;

/** Told where each part's vertices begin, so a caller can split the model at its mounts. */
export interface ShipPartSink {
  part(slot: ShipPartSlot, side: ShipPartSide, firstFloat: number): void;
}

interface Build {
  readonly builder: MeshBuilder;
  readonly loadout: ShipLoadout;
  readonly sink: ShipPartSink | null;
}

function station(x: number, y: number, halfWidth: number, height: number, base = 0): LoftStation {
  return { x, y, halfWidth, height, base };
}

function at(build: Build, slot: ShipPartSlot, side: ShipPartSide): void {
  build.sink?.part(slot, side, build.builder.vertices.length);
}

type LoftOptions = Parameters<typeof addLoft>[2];

/** One loft on the centreline. */
function loft(
  build: Build,
  slot: ShipPartSlot,
  stations: readonly LoftStation[],
  options: LoftOptions
): void {
  at(build, slot, 0);
  addLoft(build.builder, stations, options);
}

/** A part on the port side and its mirror image to starboard. */
function pair(
  build: Build,
  slot: ShipPartSlot,
  stations: readonly LoftStation[],
  options: LoftOptions
): void {
  at(build, slot, 1);
  addLoft(build.builder, stations, options);
  at(build, slot, -1);
  addLoft(build.builder, stations, { ...options, mirror: true });
}

/** A dome on port and its mirror to starboard, or one on the centreline when `y` is 0. */
function domes(
  build: Build,
  slot: ShipPartSlot,
  x: number,
  y: number,
  rx: number,
  ry: number,
  base: number,
  relief: number,
  material: Material,
  steps: number
): void {
  if (y === 0) {
    at(build, slot, 0);
    addDome(build.builder, x, 0, rx, ry, base, relief, material, steps);
    return;
  }
  at(build, slot, 1);
  addDome(build.builder, x, y, rx, ry, base, relief, material, steps);
  at(build, slot, -1);
  addDome(build.builder, x, -y, rx, ry, base, relief, material, steps);
}

/** A wing section, rear to front: a sloped trailing edge, a lit top, a steel shoulder and a lit leading-edge lip. */
const WING_PROFILE: readonly Point2[] = [
  [-1, 0],
  [-0.62, 0.78],
  [0.3, 1],
  [0.72, 0.62],
  [1, 0],
];

/** A steel-edged armour slab: a broad lit top between steel bevels. */
const ARMOUR: readonly Material[] = [metal, panel, panel, panel, panel, metal];

function scoutCore(build: Build): void {
  // Fuselage, tail to nose: an armoured spine whose broad top breaks into a lit and a shaded plane.
  loft(
    build,
    'core',
    [
      station(-0.8, 0, 0.1, 0.14),
      station(-0.7, 0, 0.15, 0.21),
      station(-0.45, 0, 0.18, 0.26),
      station(-0.1, 0, 0.19, 0.28),
      station(0.25, 0, 0.16, 0.26),
      station(0.5, 0, 0.12, 0.21),
      station(0.72, 0, 0.075, 0.14),
      station(0.9, 0, 0.035, 0.07),
      station(1, 0, 0.006, 0.025),
    ],
    { profile: LOFT_PROFILE.armor, material: [panel, paint, paint, paint, paint, panel] }
  );
  // Canopy: dark glass over a lit cockpit, and the crew stripe down the spine behind it.
  loft(
    build,
    'core',
    [
      station(0.08, 0, 0.05, 0.025, 0.25),
      station(0.2, 0, 0.085, 0.045, 0.255),
      station(0.4, 0, 0.07, 0.04, 0.235),
      station(0.52, 0, 0.03, 0.02, 0.2),
    ],
    { profile: LOFT_PROFILE.tube, material: glass, outlineEdge: 0.3 }
  );
  domes(build, 'core', 0.3, 0, 0.05, 0.03, 0.265, 0.025, trim, 6);
  loft(
    build,
    'core',
    [
      station(-0.66, 0, 0.018, 0.016, 0.205),
      station(-0.45, 0, 0.018, 0.016, 0.25),
      station(-0.02, 0, 0.018, 0.016, 0.27),
    ],
    { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
  );
}

/** The wings: the Scout's hull mount. Each frame has its own planform, so it reads from above. */
function scoutHull(build: Build): void {
  switch (build.loadout.hull) {
    case 'frame-bastion':
      bastionWing(build);
      return;
    case 'frame-gossamer':
      gossamerWing(build);
      return;
    default:
      standardWing(build);
  }
}

/** The swept delta: a bevelled trailing edge, a painted top, a lit leading edge and tip pods. */
function standardWing(build: Build): void {
  pair(
    build,
    'hull',
    [
      station(-0.22, 0.12, 0.4, 0.11),
      station(-0.36, 0.42, 0.26, 0.085),
      station(-0.47, 0.66, 0.13, 0.06),
      station(-0.5, 0.72, 0.09, 0.05),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [paint, paint, metal, trim] }
  );
  // Wingtip pods with forward nav lights.
  pair(
    build,
    'hull',
    [
      station(-0.66, 0.72, 0.03, 0.05, 0.02),
      station(-0.6, 0.72, 0.045, 0.08, 0.02),
      station(-0.38, 0.72, 0.045, 0.08, 0.02),
      station(-0.3, 0.72, 0.015, 0.04, 0.02),
    ],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
  domes(build, 'hull', -0.34, 0.72, 0.03, 0.03, 0.08, 0.03, trim, 6);
  // Panel seams scored across each wing, and the armoured root plates.
  pair(
    build,
    'hull',
    [station(0.08, 0.2, 0.01, 0.01, 0.1), station(-0.3, 0.6, 0.01, 0.01, 0.065)],
    { profile: LOFT_PROFILE.box, material: panel, outlineEdge: 0.1 }
  );
  pair(
    build,
    'hull',
    [station(-0.4, 0.22, 0.13, 0.025, 0.095), station(-0.44, 0.4, 0.1, 0.02, 0.075)],
    { profile: LOFT_PROFILE.box, across: FORWARD, material: panel, outlineEdge: 0.35 }
  );
}

/** Square-cut slab wings that run well forward, under two rows of armour and a blast plate at each tip. */
function bastionWing(build: Build): void {
  pair(
    build,
    'hull',
    [
      station(-0.12, 0.12, 0.5, 0.13),
      station(-0.15, 0.44, 0.45, 0.12),
      station(-0.2, 0.68, 0.36, 0.1),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [panel, paint, panel, trim] }
  );
  for (const [x, half] of [
    [-0.36, 0.13],
    [-0.03, 0.14],
  ] as const) {
    pair(
      build,
      'hull',
      [station(x, 0.47, half, 0.05, 0.1), station(x - 0.02, 0.64, half * 0.9, 0.045, 0.085)],
      { profile: LOFT_PROFILE.armor, across: FORWARD, material: ARMOUR }
    );
  }
  pair(
    build,
    'hull',
    [station(-0.6, 0.71, 0.05, 0.17, 0.01), station(0.12, 0.71, 0.05, 0.17, 0.01)],
    { profile: LOFT_PROFILE.armor, material: [metal, metal, panel, panel, metal, metal] }
  );
}

/** Long glider wings: a slim lit blade out to a raked tip, braced by an open strut. */
function gossamerWing(build: Build): void {
  pair(
    build,
    'hull',
    [
      station(-0.3, 0.1, 0.15, 0.08),
      station(-0.41, 0.46, 0.095, 0.06),
      station(-0.6, 0.77, 0.025, 0.04),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [metal, glass, metal, trim] }
  );
  pair(
    build,
    'hull',
    [station(0.14, 0.12, 0.016, 0.03, 0.08), station(-0.3, 0.52, 0.014, 0.025, 0.05)],
    { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
  );
  for (const [x, y, rear] of [
    [-0.02, 0.265, -0.2],
    [-0.16, 0.39, -0.28],
  ] as const) {
    pair(
      build,
      'hull',
      [station(x, y, 0.01, 0.02, 0.07), station(rear, y + 0.02, 0.01, 0.02, 0.07)],
      { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
    );
  }
  domes(build, 'hull', -0.6, 0.77, 0.03, 0.02, 0.04, 0.025, trim, 6);
}

function scoutEngine(build: Build): void {
  const id = build.loadout.engine;
  const torch = id === 'engine-torch';
  const vane = id === 'engine-vane';
  // The Torch's nacelles swell, the Vane's are slim.
  const girth = torch ? 1.3 : vane ? 0.78 : 1;
  // Twin wing nacelles with crew running-light stripes, bevelled bells and hot nozzle cores.
  pair(
    build,
    'engine',
    [
      station(-0.84, 0.36, 0.065 * girth, 0.12, 0.05),
      station(-0.76, 0.36, 0.095 * girth, 0.17, 0.05),
      station(-0.4, 0.36, 0.1 * girth, 0.18, 0.05),
      station(-0.08, 0.36, 0.085 * girth, 0.15, 0.05),
      station(0.06, 0.36, 0.03, 0.07, 0.05),
    ],
    { profile: LOFT_PROFILE.armor, material: [panel, metal, metal, metal, metal, panel] }
  );
  pair(
    build,
    'engine',
    [station(-0.66, 0.36, 0.018, 0.014, 0.215), station(-0.14, 0.36, 0.018, 0.014, 0.2)],
    { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
  );
  pair(
    build,
    'engine',
    [station(-0.86, 0.36, 0.08 * girth, 0.14, 0.04), station(-0.8, 0.36, 0.09 * girth, 0.15, 0.04)],
    { profile: LOFT_PROFILE.tube, material: metal, outlineEdge: 0.6 }
  );
  domes(build, 'engine', -0.84, 0.36, 0.035, 0.07 * girth, 0.1, 0.06, emissive, 8);
  if (torch) {
    // Coolant coils banded round each heavy nacelle.
    for (const x of [-0.62, -0.5, -0.38]) {
      pair(
        build,
        'engine',
        [
          station(x, 0.36 - 0.155, 0.022, 0.2, 0.04),
          station(x, 0.36, 0.022, 0.21, 0.04),
          station(x, 0.36 + 0.155, 0.022, 0.2, 0.04),
        ],
        { profile: LOFT_PROFILE.box, across: FORWARD, material: trim, outlineEdge: 0.2 }
      );
    }
  }
  if (vane) {
    // Vectoring vanes: two broad blades splayed off each bell, lit along their leading edge.
    for (const [x, y] of [
      [-0.77, 0.55],
      [-0.86, 0.17],
    ] as const) {
      const root = 0.36 + Math.sign(y - 0.36) * 0.06;
      pair(
        build,
        'engine',
        [station(-0.64, root, 0.12, 0.09, 0.1), station(x, y, 0.045, 0.05, 0.1)],
        { profile: WING_PROFILE, across: FORWARD, material: [metal, metal, panel, trim] }
      );
    }
  }
  // Main engine block and its bell: the Torch's is half again as broad and runs hotter.
  const block = torch
    ? [
        station(-0.93, 0, 0.15, 0.22, 0.03),
        station(-0.82, 0, 0.17, 0.25, 0.03),
        station(-0.66, 0, 0.15, 0.22, 0.03),
      ]
    : vane
      ? [station(-0.84, 0, 0.09, 0.14, 0.03), station(-0.72, 0, 0.11, 0.17, 0.03)]
      : [station(-0.86, 0, 0.11, 0.17, 0.03), station(-0.72, 0, 0.13, 0.2, 0.03)];
  loft(build, 'engine', block, { profile: LOFT_PROFILE.tube, material: metal, outlineEdge: 0.6 });
  if (torch) {
    // A glass coolant collar round the throat, then the broad hot core.
    loft(
      build,
      'engine',
      [station(-0.8, 0, 0.02, 0.27, 0.02), station(-0.76, 0, 0.02, 0.27, 0.02)],
      { profile: LOFT_PROFILE.tube, across: ACROSS, material: glass, outlineEdge: 0.4 }
    );
    domes(build, 'engine', -0.9, 0, 0.06, 0.13, 0.1, 0.1, emissive, 10);
    return;
  }
  domes(build, 'engine', vane ? -0.82 : -0.84, 0, 0.04, vane ? 0.07 : 0.09, 0.1, 0.07, emissive, 8);
}

function scoutLaser(build: Build): void {
  const id = build.loadout.laser;
  if (id === 'laser-lance') {
    // One long barrel per flank, reaching up beside the nose and banded with glass focusing coils.
    pair(
      build,
      'laser',
      [station(-0.02, 0.215, 0.036, 0.07, 0.1), station(0.76, 0.215, 0.026, 0.05, 0.1)],
      { profile: LOFT_PROFILE.tube, material: metal }
    );
    for (const x of [0.16, 0.3, 0.44, 0.58]) {
      pair(
        build,
        'laser',
        [station(x, 0.215, 0.052, 0.09, 0.09), station(x + 0.045, 0.215, 0.052, 0.09, 0.09)],
        { profile: LOFT_PROFILE.tube, material: glass, outlineEdge: 0.4 }
      );
    }
    domes(build, 'laser', 0.76, 0.215, 0.032, 0.032, 0.14, 0.03, trim, 6);
    return;
  }
  if (id === 'laser-stitcher') {
    // A fat ammunition drum per flank feeding three short barrels side by side.
    domes(build, 'laser', 0.06, 0.255, 0.1, 0.1, 0.1, 0.09, panel, 8);
    domes(build, 'laser', 0.06, 0.255, 0.035, 0.035, 0.18, 0.025, trim, 6);
    for (const y of [0.195, 0.255, 0.315]) {
      pair(
        build,
        'laser',
        [station(0.12, y, 0.02, 0.04, 0.1), station(0.42, y, 0.018, 0.036, 0.1)],
        { profile: LOFT_PROFILE.tube, material: metal }
      );
      domes(build, 'laser', 0.42, y, 0.02, 0.02, 0.12, 0.02, trim, 6);
    }
    return;
  }
  // Cutter: gun barrels along the nose flanks; the muzzles carry a lit tip.
  pair(
    build,
    'laser',
    [station(0.02, 0.2, 0.022, 0.045, 0.09), station(0.3, 0.2, 0.02, 0.04, 0.09)],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
  domes(build, 'laser', 0.3, 0.2, 0.022, 0.022, 0.12, 0.02, trim, 6);
}

function scoutScanner(build: Build): void {
  const id = build.loadout.scanner;
  if (id === 'scan-quick') {
    // A small spinning disc behind the nose with whip antennas raked out to either side.
    domes(build, 'scanner', 0.68, 0, 0.1, 0.1, 0.12, 0.06, metal, 10);
    domes(build, 'scanner', 0.68, 0, 0.045, 0.045, 0.17, 0.03, trim, 6);
    for (const [x, y] of [
      [0.84, 0.24],
      [0.54, 0.33],
    ] as const) {
      pair(
        build,
        'scanner',
        [station(0.7, 0.07, 0.014, 0.03, 0.12), station(x, y, 0.01, 0.022, 0.12)],
        { profile: LOFT_PROFILE.box, across: FORWARD, material: metal, outlineEdge: 0.1 }
      );
      domes(build, 'scanner', x, y, 0.025, 0.025, 0.12, 0.03, trim, 6);
    }
    return;
  }
  // Forward dish: a steel sensor crescent across the nose with a lit front rim. The deep
  // scanner's is nearly twice as wide, and its focus stands ahead of it on a mast.
  const deep = id === 'scan-deep';
  const span = deep ? 1.85 : 1;
  const chord = deep ? 1.45 : 1;
  loft(
    build,
    'scanner',
    [
      station(0.66, -0.17 * span, 0.012 * chord, 0.03 * chord, 0.09),
      station(0.71, -0.14 * span, 0.04 * chord, 0.06 * chord, 0.09),
      station(0.76, -0.08 * span, 0.05 * chord, 0.075 * chord, 0.09),
      station(0.775, 0, 0.05 * chord, 0.08 * chord, 0.09),
      station(0.76, 0.08 * span, 0.05 * chord, 0.075 * chord, 0.09),
      station(0.71, 0.14 * span, 0.04 * chord, 0.06 * chord, 0.09),
      station(0.66, 0.17 * span, 0.012 * chord, 0.03 * chord, 0.09),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [metal, deep ? glass : metal, metal, trim] }
  );
  if (deep) {
    // Two struts from the rim to a lit receiver ahead of the dish.
    pair(
      build,
      'scanner',
      [station(0.72, 0.22, 0.012, 0.025, 0.13), station(0.93, 0.02, 0.012, 0.025, 0.13)],
      { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
    );
    domes(build, 'scanner', 0.93, 0, 0.045, 0.045, 0.12, 0.05, trim, 8);
  }
}

function scout(build: Build): void {
  scoutCore(build);
  scoutHull(build);
  scoutEngine(build);
  scoutLaser(build);
  scoutScanner(build);
}

/** The Hauler's central bay hardware, between the towers. */
function haulerUtility(build: Build, utility: HaulerUtilityId): void {
  if (utility === 'boost_coupling') {
    // Fuel chamber with steel service rails, then a broad flared thrust nozzle.
    loft(build, 'utility', [station(0.02, 0, 0.3, 0.16, 0.04), station(0.34, 0, 0.3, 0.16, 0.04)], {
      profile: LOFT_PROFILE.box,
      across: ACROSS,
      material: [metal, metal, panel, metal, metal],
    });
    loft(
      build,
      'utility',
      [
        station(0.34, 0, 0.17, 0.13, 0.04),
        station(0.5, 0, 0.18, 0.12, 0.04),
        station(0.78, 0, 0.29, 0.1, 0.03),
        station(0.86, 0, 0.18, 0.06, 0.03),
      ],
      { profile: LOFT_PROFILE.tube, material: metal, outlineEdge: 0.7 }
    );
    domes(build, 'utility', 0.8, 0, 0.05, 0.2, 0.1, 0.03, emissive, 8);
    return;
  }
  if (utility === 'tow_cable') {
    // Winch cage, its drum and a short arm ending in an open clamp.
    loft(
      build,
      'utility',
      [station(0.02, 0, 0.33, 0.13, 0.04), station(0.34, 0, 0.33, 0.13, 0.04)],
      {
        profile: LOFT_PROFILE.box,
        across: ACROSS,
        material: [metal, metal, panel, metal, metal],
      }
    );
    loft(
      build,
      'utility',
      [station(0.07, 0, 0.22, 0.11, 0.15), station(0.33, 0, 0.22, 0.11, 0.15)],
      {
        profile: LOFT_PROFILE.tube,
        across: ACROSS,
        material: metal,
        outlineEdge: 0.4,
      }
    );
    loft(
      build,
      'utility',
      [station(0.34, 0, 0.035, 0.07, 0.08), station(0.62, 0, 0.03, 0.06, 0.08)],
      {
        profile: LOFT_PROFILE.tube,
        material: metal,
      }
    );
    pair(
      build,
      'utility',
      [
        station(0.6, 0.03, 0.03, 0.06, 0.06),
        station(0.7, 0.14, 0.035, 0.06, 0.05),
        station(0.82, 0.17, 0.03, 0.05, 0.04),
        station(0.9, 0.1, 0.018, 0.04, 0.03),
      ],
      { profile: LOFT_PROFILE.box, material: metal }
    );
    domes(build, 'utility', 0.88, 0, 0.03, 0.05, 0.05, 0.02, trim, 6);
    return;
  }
  // Resource tap: a reinforced extractor housing and a long stepped auger.
  loft(
    build,
    'utility',
    [
      station(0.02, 0, 0.31, 0.15, 0.04),
      station(0.34, 0, 0.31, 0.15, 0.04),
      station(0.4, 0, 0.22, 0.12, 0.04),
    ],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: [metal, metal, panel, metal, metal] }
  );
  loft(
    build,
    'utility',
    [
      station(0.4, 0, 0.2, 0.11, 0.04),
      station(0.55, 0, 0.16, 0.1, 0.04),
      station(0.86, 0, 0.08, 0.07, 0.04),
      station(0.97, 0, 0.01, 0.03, 0.04),
    ],
    { profile: LOFT_PROFILE.ridge, material: [metal, metal, panel, panel] }
  );
  for (const x of [0.5, 0.62, 0.74, 0.85]) {
    loft(
      build,
      'utility',
      [station(x, -0.16, 0.012, 0.03, 0.1), station(x + 0.05, 0.16, 0.012, 0.03, 0.1)],
      {
        profile: LOFT_PROFILE.box,
        material: trim,
        outlineEdge: 0.2,
      }
    );
  }
}

function haulerCore(build: Build, utility: HaulerUtilityId | null): void {
  // Central hull, tail to bow: a chamfered box with a broad lit deck.
  loft(
    build,
    'core',
    [
      station(-0.79, 0, 0.3, 0.13),
      station(-0.7, 0, 0.4, 0.19),
      station(-0.2, 0, 0.42, 0.22),
      station(-0.06, 0, 0.3, 0.2),
      station(0.077, 0, 0.12, 0.12),
    ],
    { profile: LOFT_PROFILE.armor, material: [panel, paint, paint, paint, paint, panel] }
  );
  // Recessed cargo deck with lit hatch seams.
  loft(build, 'core', [station(-0.64, 0, 0.32, 0.02, 0.22), station(-0.16, 0, 0.32, 0.02, 0.22)], {
    profile: LOFT_PROFILE.box,
    material: panel,
    outlineEdge: 0.3,
  });
  for (const x of [-0.52, -0.4, -0.28]) {
    loft(
      build,
      'core',
      [station(x, -0.26, 0.01, 0.012, 0.24), station(x, 0.26, 0.01, 0.012, 0.24)],
      {
        profile: LOFT_PROFILE.box,
        material: trim,
        outlineEdge: 0.1,
      }
    );
  }
  // Bridge: a glass band across the bow of the hull.
  loft(build, 'core', [station(-0.13, 0, 0.24, 0.04, 0.2), station(-0.03, 0, 0.2, 0.04, 0.19)], {
    profile: LOFT_PROFILE.tube,
    across: ACROSS,
    material: glass,
    outlineEdge: 0.3,
  });
  // Twin towers, rear to front, with a steel inner rail and a running-light strip on top.
  pair(
    build,
    'core',
    [
      station(-0.42, 0.69, 0.25, 0.19),
      station(-0.02, 0.685, 0.235, 0.22),
      station(0.64, 0.68, 0.225, 0.22),
      station(0.8, 0.645, 0.19, 0.19),
      station(0.898, 0.625, 0.085, 0.11),
    ],
    { profile: LOFT_PROFILE.armor, material: [panel, paint, paint, paint, metal, metal] }
  );
  pair(
    build,
    'core',
    [station(0.28, 0.55, 0.05, 0.03, 0.2), station(0.74, 0.55, 0.05, 0.03, 0.2)],
    {
      profile: LOFT_PROFILE.box,
      material: panel,
      outlineEdge: 0.3,
    }
  );
  pair(
    build,
    'core',
    [station(0.3, 0.55, 0.014, 0.02, 0.23), station(0.72, 0.55, 0.014, 0.02, 0.23)],
    { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
  );
  if (utility) {
    haulerUtility(build, utility);
  }
}

/** Sponsons: the yoke's wide steel shoulders, the Hauler's hull mount. */
function haulerHull(build: Build): void {
  switch (build.loadout.hull) {
    case 'frame-bastion':
      // Square armour blocks the length of each tower, in three bolted slabs.
      pair(build, 'hull', [station(-0.6, 0.99, 0.15, 0.2), station(0.44, 0.985, 0.15, 0.2)], {
        profile: LOFT_PROFILE.armor,
        material: [panel, metal, panel, panel, metal, panel],
      });
      for (const x of [-0.56, -0.21, 0.14]) {
        pair(
          build,
          'hull',
          [station(x, 0.99, 0.125, 0.05, 0.19), station(x + 0.27, 0.99, 0.125, 0.05, 0.19)],
          { profile: LOFT_PROFILE.armor, material: [metal, paint, paint, paint, paint, metal] }
        );
      }
      return;
    case 'frame-gossamer':
      // An open truss: two thin longerons and lit cross braces round a bare tank.
      for (const y of [0.945, 1.08]) {
        pair(
          build,
          'hull',
          [station(-0.6, y, 0.014, 0.1, 0.02), station(0.2, y - 0.03, 0.012, 0.08, 0.02)],
          { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
        );
      }
      for (const [x0, x1] of [
        [-0.58, -0.42],
        [-0.26, -0.1],
        [0.02, 0.18],
      ] as const) {
        pair(
          build,
          'hull',
          [station(x0, 0.95, 0.012, 0.025, 0.11), station(x1, 1.07, 0.012, 0.025, 0.11)],
          { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
        );
      }
      domes(build, 'hull', -0.34, 1.01, 0.075, 0.05, 0.02, 0.08, glass, 8);
      return;
    default:
      pair(
        build,
        'hull',
        [
          station(-0.64, 0.97, 0.06, 0.1),
          station(-0.55, 0.99, 0.13, 0.15),
          station(-0.22, 0.99, 0.13, 0.15),
          station(-0.01, 0.94, 0.06, 0.1),
        ],
        { profile: LOFT_PROFILE.ridge, material: [metal, paint, paint, panel] }
      );
      pair(
        build,
        'hull',
        [station(-0.55, 0.99, 0.016, 0.012, 0.14), station(-0.22, 0.99, 0.016, 0.012, 0.14)],
        { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
      );
  }
}

function haulerEngine(build: Build): void {
  const id = build.loadout.engine;
  const torch = id === 'engine-torch';
  const vane = id === 'engine-vane';
  const grow = torch ? 1.42 : vane ? 0.8 : 1;
  // The heavy bell sits inboard, so it keeps inside the stock ship's reach.
  const y = torch ? 0.8 : 0.86;
  pair(
    build,
    'engine',
    [
      station(-0.895, y, 0.1 * grow, 0.12 * grow),
      station(-0.82, y, 0.14 * grow, 0.17 * grow),
      station(-0.66, y, 0.13 * grow, 0.16 * grow),
      station(-0.61, y - 0.02, 0.07 * grow, 0.11 * grow),
    ],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
  domes(build, 'engine', -0.84, y, 0.07 * grow, 0.08 * grow, 0.15 * grow, 0.04, emissive, 8);
  if (torch) {
    // Lit coolant coils banded round each heavy bell.
    for (const x of [-0.78, -0.69]) {
      pair(
        build,
        'engine',
        [
          station(x, y - 0.215, 0.022, 0.2, 0.03),
          station(x, y, 0.022, 0.225, 0.03),
          station(x, y + 0.215, 0.022, 0.2, 0.03),
        ],
        { profile: LOFT_PROFILE.box, across: FORWARD, material: trim, outlineEdge: 0.2 }
      );
    }
  }
  if (vane) {
    // Broad steering blades splayed either side of each bell, lit along their leading edge.
    for (const [tipX, tipY] of [
      [-0.71, 1.05],
      [-0.92, 0.62],
    ] as const) {
      const root = y + Math.sign(tipY - y) * 0.06;
      pair(
        build,
        'engine',
        [station(-0.7, root, 0.13, 0.1, 0.1), station(tipX, tipY, 0.055, 0.06, 0.1)],
        { profile: WING_PROFILE, across: FORWARD, material: [metal, metal, panel, trim] }
      );
    }
  }
}

/** Twin laser emitters riding the sponsons, behind the shoulder lamps. */
function haulerLaser(build: Build): void {
  const id = build.loadout.laser;
  if (id === 'laser-lance') {
    pair(
      build,
      'laser',
      [station(-0.34, 0.91, 0.045, 0.08, 0.2), station(0.74, 0.91, 0.034, 0.06, 0.2)],
      { profile: LOFT_PROFILE.tube, material: metal }
    );
    for (const x of [-0.14, 0.06, 0.26, 0.46]) {
      pair(
        build,
        'laser',
        [station(x, 0.91, 0.062, 0.1, 0.19), station(x + 0.06, 0.91, 0.062, 0.1, 0.19)],
        { profile: LOFT_PROFILE.tube, material: glass, outlineEdge: 0.4 }
      );
    }
    domes(build, 'laser', 0.74, 0.91, 0.04, 0.04, 0.24, 0.03, trim, 6);
    return;
  }
  if (id === 'laser-stitcher') {
    // A fat drum on each shoulder feeding three short barrels over the tower.
    domes(build, 'laser', -0.24, 0.88, 0.13, 0.13, 0.17, 0.1, panel, 8);
    domes(build, 'laser', -0.24, 0.88, 0.045, 0.045, 0.26, 0.025, trim, 6);
    for (const y of [0.8, 0.88, 0.96]) {
      pair(
        build,
        'laser',
        [station(-0.16, y, 0.026, 0.05, 0.2), station(0.2, y, 0.023, 0.046, 0.2)],
        { profile: LOFT_PROFILE.tube, material: metal }
      );
      domes(build, 'laser', 0.2, y, 0.026, 0.026, 0.23, 0.025, trim, 6);
    }
    return;
  }
  // Cutter: the shoulder lamp and a short steel barrel ahead of it.
  domes(build, 'laser', -0.19, 0.86, 0.04, 0.04, 0.15, 0.02, trim, 6);
  pair(
    build,
    'laser',
    [station(-0.19, 0.86, 0.022, 0.04, 0.15), station(-0.02, 0.86, 0.02, 0.036, 0.15)],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
}

/** The stern winch the tow line pays out from. */
function haulerTowRig(build: Build): void {
  const id = build.loadout.towRig;
  if (id === 'tow-heavy') {
    // A broad twin-drum winch and a wide open clamp.
    winch(build, -0.72, 0.36, 0.09);
    winch(build, -0.58, 0.36, 0.09);
    pair(
      build,
      'towRig',
      [
        station(-0.8, 0.1, 0.035, 0.07, 0.16),
        station(-0.92, 0.24, 0.04, 0.07, 0.14),
        station(-1.06, 0.22, 0.035, 0.06, 0.12),
        station(-1.14, 0.1, 0.02, 0.05, 0.1),
      ],
      { profile: LOFT_PROFILE.box, material: metal }
    );
    domes(build, 'towRig', -0.86, 0, 0.09, 0.12, 0.16, 0.08, panel, 8);
    domes(build, 'towRig', -1.12, 0.1, 0.03, 0.03, 0.12, 0.03, trim, 6);
    return;
  }
  if (id === 'tow-longline') {
    // One big flat reel on the deck and a slim boom far out astern.
    domes(build, 'towRig', -0.56, 0, 0.24, 0.24, 0.2, 0.05, metal, 12);
    domes(build, 'towRig', -0.56, 0, 0.17, 0.17, 0.245, 0.02, trim, 12);
    domes(build, 'towRig', -0.56, 0, 0.09, 0.09, 0.26, 0.03, metal, 8);
    pair(
      build,
      'towRig',
      [station(-0.7, 0.1, 0.018, 0.04, 0.2), station(-1.18, 0.02, 0.014, 0.03, 0.16)],
      { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
    );
    domes(build, 'towRig', -1.18, 0, 0.045, 0.045, 0.16, 0.04, trim, 8);
    return;
  }
  // The stock winch: one drum, a lit cable band and a stubby boom.
  winch(build, -0.705, 0.16, 0.07);
  loft(build, 'towRig', [station(-0.72, 0, 0.03, 0.05, 0.2), station(-0.88, 0, 0.02, 0.04, 0.18)], {
    profile: LOFT_PROFILE.tube,
    material: metal,
  });
  domes(build, 'towRig', -0.88, 0, 0.03, 0.035, 0.18, 0.03, trim, 6);
}

/** A cable drum lying across the stern with a lit band of cable on it. */
function winch(build: Build, x: number, halfSpan: number, height: number): void {
  loft(
    build,
    'towRig',
    [station(x - 0.045, 0, halfSpan, height, 0.19), station(x + 0.045, 0, halfSpan, height, 0.19)],
    { profile: LOFT_PROFILE.tube, across: ACROSS, material: metal, outlineEdge: 0.4 }
  );
  const band = 0.19 + height;
  loft(
    build,
    'towRig',
    [
      station(x - 0.01, 0, halfSpan * 0.6, 0.012, band),
      station(x + 0.01, 0, halfSpan * 0.6, 0.012, band),
    ],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: trim, outlineEdge: 0.1 }
  );
}

function hauler(build: Build, utility: HaulerUtilityId | null): void {
  haulerCore(build, utility);
  haulerHull(build);
  haulerEngine(build);
  haulerLaser(build);
  haulerTowRig(build);
}

/**
 * Build a kit's hero model with `loadout` mounted into `builder` and return
 * its plan silhouette (the kit outline), which the Canvas 2D twin uses for the
 * drop shadow. `sink` hears where each part's vertices start.
 */
export function buildShipModel(
  builder: MeshBuilder,
  kitId: ShipKitId,
  utility: HaulerUtilityId | null,
  loadout: ShipLoadout = STOCK_LOADOUT,
  sink: ShipPartSink | null = null
): Point2[] {
  const build: Build = { builder, loadout, sink };
  if (kitId === 'scout') {
    scout(build);
  } else {
    hauler(build, utility);
  }
  return getKitHullOutline(kitId).hull.points.map((point) => [point.f, point.p] as const);
}
