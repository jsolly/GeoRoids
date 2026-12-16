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
 * Torch Drive swaps in a heavier bell, Bastion Plating bolts armour onto the
 * wings. The hangar builds the pilot's own fit from this same function and
 * splits it at the mounts for its exploded view.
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
export type ShipPartSide = -1 | 0 | 1;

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
  // Solid swept delta wings, root to tip: a bevelled trailing edge, a broad painted top, a
  // steel shoulder and a running-light lip along the whole leading edge.
  pair(
    build,
    'core',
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
    'core',
    [
      station(-0.66, 0.72, 0.03, 0.05, 0.02),
      station(-0.6, 0.72, 0.045, 0.08, 0.02),
      station(-0.38, 0.72, 0.045, 0.08, 0.02),
      station(-0.3, 0.72, 0.015, 0.04, 0.02),
    ],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
  domes(build, 'core', -0.34, 0.72, 0.03, 0.03, 0.08, 0.03, trim, 6);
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

/** Wing plating: the Scout's hull mount. */
function scoutHull(build: Build): void {
  const id = build.loadout.hull;
  // Panel seams scored across each wing.
  pair(
    build,
    'hull',
    [station(0.08, 0.2, 0.01, 0.01, 0.1), station(-0.3, 0.6, 0.01, 0.01, 0.065)],
    { profile: LOFT_PROFILE.box, material: panel, outlineEdge: 0.1 }
  );
  if (id === 'frame-gossamer') {
    // Open lattice: slim lit struts instead of armour.
    for (const [x0, y0, x1, y1] of [
      [-0.2, 0.18, -0.44, 0.62],
      [-0.08, 0.16, -0.34, 0.5],
    ] as const) {
      pair(
        build,
        'hull',
        [station(x0, y0, 0.012, 0.018, 0.09), station(x1, y1, 0.01, 0.015, 0.06)],
        { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
      );
    }
    return;
  }
  // Armoured root plates.
  pair(
    build,
    'hull',
    [station(-0.4, 0.22, 0.13, 0.025, 0.095), station(-0.44, 0.4, 0.1, 0.02, 0.075)],
    { profile: LOFT_PROFILE.box, across: FORWARD, material: panel, outlineEdge: 0.35 }
  );
  if (id === 'frame-bastion') {
    // Heavy steel-edged slabs over the wing roots and out along the span.
    pair(
      build,
      'hull',
      [station(-0.3, 0.2, 0.17, 0.05, 0.1), station(-0.36, 0.36, 0.15, 0.045, 0.085)],
      { profile: LOFT_PROFILE.armor, across: FORWARD, material: ARMOUR }
    );
    pair(
      build,
      'hull',
      [station(-0.42, 0.44, 0.11, 0.04, 0.07), station(-0.47, 0.6, 0.08, 0.035, 0.055)],
      { profile: LOFT_PROFILE.armor, across: FORWARD, material: ARMOUR }
    );
  }
}

function scoutEngine(build: Build): void {
  const id = build.loadout.engine;
  const torch = id === 'engine-torch';
  const vane = id === 'engine-vane';
  // Twin wing nacelles with crew running-light stripes, bevelled bells and hot nozzle cores.
  pair(
    build,
    'engine',
    [
      station(-0.84, 0.36, 0.065, 0.12, 0.05),
      station(-0.76, 0.36, 0.095, 0.17, 0.05),
      station(-0.4, 0.36, 0.1, 0.18, 0.05),
      station(-0.08, 0.36, 0.085, 0.15, 0.05),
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
    [station(-0.86, 0.36, 0.08, 0.14, 0.04), station(-0.8, 0.36, 0.09, 0.15, 0.04)],
    { profile: LOFT_PROFILE.tube, material: metal, outlineEdge: 0.6 }
  );
  domes(build, 'engine', -0.84, 0.36, 0.035, 0.07, 0.1, 0.06, emissive, 8);
  if (vane) {
    // Vectoring vanes: two steel fins splayed off each nacelle's bell.
    for (const offset of [-0.07, 0.07]) {
      pair(
        build,
        'engine',
        [
          station(-0.7, 0.36 + offset, 0.012, 0.13, 0.06),
          station(-0.86, 0.36 + offset * 1.6, 0.01, 0.1, 0.05),
        ],
        {
          profile: LOFT_PROFILE.box,
          material: [metal, metal, trim, metal, metal],
          outlineEdge: 0.5,
        }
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
    // One heavy barrel per flank, wrapped in glass focusing coils.
    pair(
      build,
      'laser',
      [station(0, 0.2, 0.03, 0.06, 0.085), station(0.42, 0.2, 0.026, 0.05, 0.085)],
      { profile: LOFT_PROFILE.tube, material: metal }
    );
    for (const x of [0.12, 0.21, 0.3]) {
      pair(
        build,
        'laser',
        [station(x, 0.2, 0.04, 0.075, 0.08), station(x + 0.03, 0.2, 0.04, 0.075, 0.08)],
        { profile: LOFT_PROFILE.tube, material: glass, outlineEdge: 0.4 }
      );
    }
    domes(build, 'laser', 0.42, 0.2, 0.03, 0.03, 0.13, 0.025, trim, 6);
    return;
  }
  if (id === 'laser-stitcher') {
    // Two short light barrels per flank on a shared steel cradle.
    pair(
      build,
      'laser',
      [station(0, 0.2, 0.05, 0.03, 0.085), station(0.1, 0.2, 0.05, 0.03, 0.085)],
      { profile: LOFT_PROFILE.box, material: panel }
    );
    for (const y of [0.17, 0.23]) {
      pair(
        build,
        'laser',
        [station(0.04, y, 0.013, 0.03, 0.1), station(0.28, y, 0.012, 0.028, 0.1)],
        { profile: LOFT_PROFILE.tube, material: metal }
      );
      domes(build, 'laser', 0.28, y, 0.014, 0.014, 0.12, 0.015, trim, 6);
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
  const scale = id === 'scan-deep' ? 1.3 : id === 'scan-quick' ? 0.8 : 1;
  // Forward dish: a steel sensor crescent across the nose with a lit front rim.
  loft(
    build,
    'scanner',
    [
      station(0.66, -0.17 * scale, 0.012, 0.03 * scale, 0.09),
      station(0.71, -0.14 * scale, 0.04, 0.06 * scale, 0.09),
      station(0.76, -0.08 * scale, 0.05, 0.075 * scale, 0.09),
      station(0.775, 0, 0.05, 0.08 * scale, 0.09),
      station(0.76, 0.08 * scale, 0.05, 0.075 * scale, 0.09),
      station(0.71, 0.14 * scale, 0.04, 0.06 * scale, 0.09),
      station(0.66, 0.17 * scale, 0.012, 0.03 * scale, 0.09),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [metal, metal, metal, trim] }
  );
  if (id === 'scan-deep') {
    // A tall receiver mast behind the dish with a lit tip.
    domes(build, 'scanner', 0.66, 0, 0.03, 0.03, 0.12, 0.22, metal, 6);
    domes(build, 'scanner', 0.66, 0, 0.022, 0.022, 0.3, 0.035, trim, 6);
  } else if (id === 'scan-quick') {
    // Three small pinging emitters along the crescent.
    for (const y of [-0.1, 0, 0.1]) {
      at(build, 'scanner', 0);
      addDome(build.builder, 0.72, y, 0.022, 0.022, 0.16, 0.03, trim, 6);
    }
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
  const id = build.loadout.hull;
  const lift = id === 'frame-bastion' ? 1.25 : id === 'frame-gossamer' ? 0.75 : 1;
  pair(
    build,
    'hull',
    [
      station(-0.64, 0.97, 0.06, 0.1 * lift),
      station(-0.55, 0.99, 0.13, 0.15 * lift),
      station(-0.22, 0.99, 0.13, 0.15 * lift),
      station(-0.01, 0.94, 0.06, 0.1 * lift),
    ],
    { profile: LOFT_PROFILE.ridge, material: [metal, paint, paint, panel] }
  );
  pair(
    build,
    'hull',
    [
      station(-0.55, 0.99, 0.016, 0.012, 0.14 * lift),
      station(-0.22, 0.99, 0.016, 0.012, 0.14 * lift),
    ],
    { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
  );
  if (id === 'frame-bastion') {
    // Armour slabs bolted along each sponson's inner face.
    pair(
      build,
      'hull',
      [station(-0.58, 0.86, 0.05, 0.16, 0.02), station(-0.2, 0.86, 0.05, 0.17, 0.02)],
      { profile: LOFT_PROFILE.armor, material: ARMOUR }
    );
  }
}

function haulerEngine(build: Build): void {
  const id = build.loadout.engine;
  const torch = id === 'engine-torch';
  const vane = id === 'engine-vane';
  const grow = torch ? 1.2 : vane ? 0.88 : 1;
  pair(
    build,
    'engine',
    [
      station(-0.895, 0.86, 0.1 * grow, 0.12 * grow),
      station(-0.82, 0.86, 0.14 * grow, 0.17 * grow),
      station(-0.66, 0.86, 0.13 * grow, 0.16 * grow),
      station(-0.61, 0.84, 0.07 * grow, 0.11 * grow),
    ],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
  domes(build, 'engine', -0.84, 0.86, 0.07 * grow, 0.08 * grow, 0.15 * grow, 0.04, emissive, 8);
  if (torch) {
    // Glass coolant collars round each heavy bell.
    pair(
      build,
      'engine',
      [station(-0.76, 0.86, 0.02, 0.21, 0), station(-0.72, 0.86, 0.02, 0.21, 0)],
      { profile: LOFT_PROFILE.tube, across: ACROSS, material: glass, outlineEdge: 0.4 }
    );
  }
  if (vane) {
    for (const offset of [-0.09, 0.09]) {
      pair(
        build,
        'engine',
        [
          station(-0.68, 0.86 + offset, 0.012, 0.15, 0.04),
          station(-0.9, 0.86 + offset * 1.4, 0.01, 0.12, 0.03),
        ],
        {
          profile: LOFT_PROFILE.box,
          material: [metal, metal, trim, metal, metal],
          outlineEdge: 0.5,
        }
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
      [station(-0.3, 0.86, 0.035, 0.065, 0.13), station(0.06, 0.86, 0.03, 0.055, 0.13)],
      { profile: LOFT_PROFILE.tube, material: metal }
    );
    for (const x of [-0.18, -0.08]) {
      pair(
        build,
        'laser',
        [station(x, 0.86, 0.045, 0.08, 0.125), station(x + 0.03, 0.86, 0.045, 0.08, 0.125)],
        { profile: LOFT_PROFILE.tube, material: glass, outlineEdge: 0.4 }
      );
    }
    domes(build, 'laser', 0.06, 0.86, 0.03, 0.03, 0.17, 0.025, trim, 6);
    return;
  }
  if (id === 'laser-stitcher') {
    domes(build, 'laser', -0.22, 0.86, 0.05, 0.05, 0.15, 0.03, panel, 8);
    for (const y of [0.83, 0.89]) {
      pair(
        build,
        'laser',
        [station(-0.24, y, 0.014, 0.03, 0.15), station(0, y, 0.012, 0.028, 0.15)],
        { profile: LOFT_PROFILE.tube, material: metal }
      );
      domes(build, 'laser', 0, y, 0.014, 0.014, 0.17, 0.015, trim, 6);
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
  const heavy = id === 'tow-heavy';
  const long = id === 'tow-longline';
  const drum = heavy ? 0.22 : long ? 0.1 : 0.16;
  const drumHeight = heavy ? 0.1 : 0.07;
  loft(
    build,
    'towRig',
    [station(-0.75, 0, drum, drumHeight, 0.19), station(-0.66, 0, drum, drumHeight, 0.19)],
    {
      profile: LOFT_PROFILE.tube,
      across: ACROSS,
      material: metal,
      outlineEdge: 0.4,
    }
  );
  const band = 0.19 + drumHeight;
  loft(
    build,
    'towRig',
    [station(-0.71, 0, drum * 0.6, 0.012, band), station(-0.69, 0, drum * 0.6, 0.012, band)],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: trim, outlineEdge: 0.1 }
  );
  const boomEnd = long ? -0.95 : -0.88;
  loft(
    build,
    'towRig',
    [
      station(-0.72, 0, heavy ? 0.045 : 0.03, heavy ? 0.07 : 0.05, 0.2),
      station(boomEnd, 0, heavy ? 0.04 : 0.02, heavy ? 0.06 : 0.04, 0.18),
    ],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
  domes(
    build,
    'towRig',
    boomEnd,
    0,
    heavy ? 0.04 : 0.03,
    heavy ? 0.05 : 0.035,
    0.18,
    0.03,
    trim,
    6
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
