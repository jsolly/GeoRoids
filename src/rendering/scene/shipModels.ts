/**
 * The crew's hero models: the Scout and the Hauler built as machined
 * assemblies. Every part is a loft (a section swept along a path), a bevelled
 * plate or a dome, laid over the kit outline in `hullOutlines.ts`, so the plan
 * view keeps each kit's silhouette: the Scout's swept delta with its forward
 * dish, a capsule fuselage and twin nacelles beside the main bell; the Hauler's
 * twin armoured towers, trussed to a cargo barge, with two big outboard bells.
 *
 * A loadout (`shared/loadout.ts`) picks the hardware in each mount: the hull mount
 * is the Scout's wings or the Hauler's sponsons, and the engine, laser, scanner
 * and tow rig are assemblies of their own. Every module is cut from the same
 * plates, tubes and collars, reads by its plan shape at flight zoom, and stays
 * inside the stock ship's reach, so one scale draws every fit.
 *
 * Coordinates are hull-local outline units: x is forward (`f`), y is the
 * lateral `p` axis. `meshes.ts` normalizes the finished model so its farthest
 * solid point sits at radius 1. Panel lines, rivets and stencils are not
 * geometry: `shipDetail.ts` paints them in these same units.
 *
 * Materials carry the crew identity: glossy crew paint, enamel panels in the
 * pilot's callsign colour, off-white ceramic, steel frames, dark glass and
 * insets, running-light trims that stay on at idle, and bells whose lining and
 * core heat with thrust.
 */

import type { ShipLoadout, ShipModuleId } from '../../../shared/loadout';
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
import { shipBells, shipGun } from './shipMounts';

const { paint, panel, glass, emissive, metal, trim, beacon, cargo, accent, ceramic, ember } =
  MESH_MATERIAL;
type Material = Parameters<typeof addDome>[7];
const FORWARD: Point2 = [1, 0];
const ACROSS: Point2 = [0, 1];

function station(x: number, y: number, halfWidth: number, height: number, base = 0): LoftStation {
  return { x, y, halfWidth, height, base };
}

/** Add a part and its mirror image across the long axis. */
function pair(
  builder: MeshBuilder,
  stations: readonly LoftStation[],
  options: Parameters<typeof addLoft>[2]
): void {
  addLoft(builder, stations, options);
  addLoft(builder, stations, { ...options, mirror: true });
}

interface Plate {
  /** Aft and fore ends. */
  x: readonly [number, number];
  /** Centre line, and half the width at each end. */
  y: number;
  halfWidth: number | readonly [number, number];
  /** Height of the plate's floor and how far it stands above it. */
  base: number;
  height: number;
  /** Length of the bevel at each end. */
  bevel?: number;
  material: Material;
}

/** A bevelled plate along the hull; `both` adds its mirror image. */
function plate(builder: MeshBuilder, spec: Plate, both = false): void {
  const [aft, fore] = spec.x;
  const [aftHalf, foreHalf] =
    typeof spec.halfWidth === 'number' ? [spec.halfWidth, spec.halfWidth] : spec.halfWidth;
  const bevel = spec.bevel ?? 0.02;
  const stations = [
    station(aft, spec.y, aftHalf, 0, spec.base),
    station(aft + bevel, spec.y, aftHalf, spec.height, spec.base),
    station(fore - bevel, spec.y, foreHalf, spec.height, spec.base),
    station(fore, spec.y, foreHalf, 0, spec.base),
  ];
  const options = {
    profile: LOFT_PROFILE.plate,
    across: ACROSS,
    material: spec.material,
    outlineEdge: 0.3,
  };
  if (both) {
    pair(builder, stations, options);
  } else {
    addLoft(builder, stations, options);
  }
}

/** A round part along the hull, smoothly shaded. */
function tube(
  builder: MeshBuilder,
  stations: readonly LoftStation[],
  material: Parameters<typeof addLoft>[2]['material'],
  both: boolean
): void {
  const options = { profile: LOFT_PROFILE.tube, across: ACROSS, material, smooth: true };
  if (both) {
    pair(builder, stations, options);
  } else {
    addLoft(builder, stations, options);
  }
}

/** A raised band round a tube at `x`: a machined collar with a bevel fore and aft. */
function collar(
  builder: MeshBuilder,
  x: number,
  y: number,
  width: number,
  halfWidth: number,
  height: number,
  base: number,
  material: Material,
  both: boolean
): void {
  const inner = halfWidth * 0.9;
  tube(
    builder,
    [
      station(x - width / 2, y, inner, height * 0.92, base),
      station(x - width / 4, y, halfWidth, height, base),
      station(x + width / 4, y, halfWidth, height, base),
      station(x + width / 2, y, inner, height * 0.92, base),
    ],
    material,
    both
  );
}

interface Bell {
  /** Where the bell opens, and how long its flare is. */
  x: number;
  length: number;
  y: number;
  throat: number;
  mouth: number;
  base: number;
  height: number;
}

/**
 * An engine bell, seen from above: a dark flared nozzle behind a steel throat
 * collar, its mouth cut back on top so the hot lining and the core show.
 */
function bell(builder: MeshBuilder, spec: Bell, both: boolean): void {
  const { x, length, y, throat, mouth, base, height } = spec;
  collar(builder, x + length, y, 0.055, throat * 1.16, height * 1.06, base, metal, both);
  tube(
    builder,
    [
      station(x + length, y, throat, height * 0.92, base),
      station(x + length * 0.55, y, (throat + mouth) / 2, height * 0.96, base),
      station(x + length * 0.36, y, mouth * 0.97, height, base),
    ],
    panel,
    both
  );
  // The lining, lower than the rim it sits in, and a bright steel lip at the mouth.
  tube(
    builder,
    [
      station(x + length * 0.36, y, mouth * 0.86, height * 0.72, base),
      station(x + length * 0.08, y, mouth * 0.9, height * 0.6, base),
    ],
    ember,
    both
  );
  for (const side of [-1, 1]) {
    plate(
      builder,
      {
        x: [x, x + length * 0.42],
        y: y + side * mouth * 0.93,
        halfWidth: mouth * 0.1,
        base,
        height: height * 0.82,
        bevel: length * 0.08,
        material: metal,
      },
      both
    );
  }
  for (const sign of both ? [1, -1] : [1]) {
    addDome(
      builder,
      x + length * 0.2,
      y * sign,
      length * 0.17,
      mouth * 0.56,
      base + height * 0.6,
      height * 0.12,
      emissive,
      10,
      true
    );
  }
}

interface CargoBay {
  aft: number;
  fore: number;
  /** Half the bay's width across the hull, centred on the long axis. */
  halfWidth: number;
  columns: number;
  rows: number;
  /** Deck height under the bay. */
  base: number;
  height: number;
  /** The seam left between neighbouring cells. */
  gap: number;
}

/**
 * The cargo bay: a grid of crate cells, `columns` along the hull and `rows`
 * across it. Each cell's tone fraction is its place in the fill order, aft
 * column first, so the hold lights from the stern as it fills (`fillCargoCell`).
 */
function cargoBay(builder: MeshBuilder, bay: CargoBay): void {
  const cells = bay.columns * bay.rows;
  const length = (bay.fore - bay.aft) / bay.columns;
  const width = (2 * bay.halfWidth) / bay.rows;
  for (let column = 0; column < bay.columns; column++) {
    const from = bay.aft + column * length + bay.gap / 2;
    const to = from + length - bay.gap;
    for (let row = 0; row < bay.rows; row++) {
      const y = -bay.halfWidth + (row + 0.5) * width;
      const half = width / 2 - bay.gap / 2;
      addLoft(
        builder,
        [
          station(from, y, half, 0, bay.base),
          station(from + 0.012, y, half, bay.height, bay.base),
          station(to - 0.012, y, half, bay.height, bay.base),
          station(to, y, half, 0, bay.base),
        ],
        {
          profile: LOFT_PROFILE.plate,
          across: ACROSS,
          material: cargo,
          outlineEdge: 0.2,
          fraction: (column * bay.rows + row) / cells,
        }
      );
    }
  }
}

/** A wing section, rear to front: a bevelled trailing edge, a gently cambered top and a rounded leading edge. */
const WING_PROFILE: readonly Point2[] = [
  [-1, 0],
  [-0.93, 0.7],
  [-0.2, 1],
  [0.78, 0.84],
  [1, 0],
];

/** The survey frame: a dark structural layer, a painted root and enamel panels in the pilot's color. */
function surveyWings(builder: MeshBuilder): void {
  // Structural layer, root to tip, along the kit's swept outline.
  pair(
    builder,
    [
      station(-0.2, 0.1, 0.44, 0.075),
      station(-0.34, 0.42, 0.29, 0.065),
      station(-0.47, 0.69, 0.15, 0.05),
      station(-0.49, 0.765, 0.1, 0.04),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [panel, panel, metal, trim] }
  );
  // Painted skin, set in from the structure so its edge casts a step, then the enamel panel.
  pair(
    builder,
    [
      station(-0.2, 0.14, 0.375, 0.055, 0.065),
      station(-0.25, 0.28, 0.305, 0.052, 0.062),
      station(-0.26, 0.3, 0.295, 0.052, 0.061),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: paint, outlineEdge: 0.3 }
  );
  pair(
    builder,
    [
      station(-0.285, 0.345, 0.275, 0.05, 0.06),
      station(-0.445, 0.65, 0.13, 0.045, 0.05),
      station(-0.46, 0.685, 0.11, 0.02, 0.048),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: accent, outlineEdge: 0.3 }
  );
  // Wingtip rails with forward nav lights.
  tube(
    builder,
    [
      station(-0.67, 0.735, 0.012, 0.03, 0.02),
      station(-0.63, 0.735, 0.04, 0.085, 0.015),
      station(-0.36, 0.735, 0.04, 0.085, 0.015),
      station(-0.27, 0.735, 0.012, 0.03, 0.03),
    ],
    metal,
    true
  );
  for (const side of [1, -1]) {
    addDome(builder, -0.33, 0.735 * side, 0.032, 0.03, 0.075, 0.035, beacon, 8, true);
  }
}

/**
 * Bastion plating: square-cut slab wings that run well forward of the nacelles, a rank of
 * bolted armour tiles outboard and a ceramic-capped blast plate along each tip.
 */
function bastionWings(builder: MeshBuilder): void {
  pair(
    builder,
    [
      station(-0.1, 0.1, 0.5, 0.1),
      station(-0.14, 0.42, 0.45, 0.09),
      station(-0.19, 0.69, 0.4, 0.08),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [panel, panel, metal, metal] }
  );
  pair(
    builder,
    [station(-0.11, 0.14, 0.43, 0.05, 0.085), station(-0.18, 0.68, 0.34, 0.045, 0.072)],
    { profile: WING_PROFILE, across: FORWARD, material: paint, outlineEdge: 0.3 }
  );
  // Three tiles in a row outboard of the nacelle, the middle one in the pilot's enamel.
  for (const [aft, fore, skin] of [
    [-0.52, -0.31, paint],
    [-0.28, -0.05, accent],
    [-0.02, 0.17, paint],
  ] as const) {
    plate(
      builder,
      { x: [aft, fore], y: 0.6, halfWidth: 0.085, base: 0.105, height: 0.035, material: metal },
      true
    );
    plate(
      builder,
      {
        x: [aft + 0.022, fore - 0.022],
        y: 0.6,
        halfWidth: 0.066,
        base: 0.138,
        height: 0.024,
        material: skin,
      },
      true
    );
  }
  // Tip blast plates, and a glacis step ahead of the nacelle.
  plate(
    builder,
    {
      x: [-0.6, 0.2],
      y: 0.735,
      halfWidth: 0.042,
      base: 0.01,
      height: 0.17,
      bevel: 0.05,
      material: metal,
    },
    true
  );
  plate(
    builder,
    { x: [-0.5, 0.1], y: 0.735, halfWidth: 0.02, base: 0.178, height: 0.016, material: ceramic },
    true
  );
  plate(
    builder,
    { x: [0.17, 0.27], y: 0.4, halfWidth: 0.13, base: 0.1, height: 0.05, material: metal },
    true
  );
  for (const side of [1, -1]) {
    addDome(builder, 0.14, 0.735 * side, 0.03, 0.028, 0.16, 0.04, beacon, 8, true);
  }
}

/**
 * Gossamer frame: a slim glider blade raked out to the tip, braced by an open strut and ribs,
 * so the floor shows through between them.
 */
function gossamerWings(builder: MeshBuilder): void {
  pair(
    builder,
    [
      station(-0.3, 0.1, 0.17, 0.065),
      station(-0.42, 0.46, 0.105, 0.05),
      station(-0.585, 0.77, 0.035, 0.035),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [panel, panel, ceramic, trim] }
  );
  // A strip of glossy skin, then enamel out to the tip.
  pair(
    builder,
    [station(-0.31, 0.13, 0.11, 0.03, 0.058), station(-0.44, 0.51, 0.06, 0.028, 0.045)],
    { profile: WING_PROFILE, across: FORWARD, material: paint, outlineEdge: 0.3 }
  );
  pair(
    builder,
    [station(-0.455, 0.54, 0.055, 0.028, 0.043), station(-0.565, 0.735, 0.026, 0.024, 0.034)],
    { profile: WING_PROFILE, across: FORWARD, material: accent, outlineEdge: 0.3 }
  );
  // The brace: a round strut from the shoulder to the outer blade, and two ribs back to it.
  const strut = {
    profile: LOFT_PROFILE.tube,
    across: FORWARD,
    material: metal,
    smooth: true,
  } as const;
  pair(
    builder,
    [station(0.2, 0.18, 0.02, 0.04, 0.05), station(-0.42, 0.63, 0.016, 0.03, 0.035)],
    strut
  );
  for (const [fore, aft, y] of [
    [0.06, -0.2, 0.245],
    [-0.27, -0.36, 0.53],
  ] as const) {
    plate(
      builder,
      { x: [aft, fore], y, halfWidth: 0.012, base: 0.05, height: 0.025, material: metal },
      true
    );
  }
  for (const side of [1, -1]) {
    addDome(builder, -0.585, 0.765 * side, 0.032, 0.022, 0.035, 0.03, beacon, 8, true);
  }
}

/** The Scout's hull mount: each frame has its own planform, so it reads from above. */
function scoutWings(builder: MeshBuilder, loadout: ShipLoadout): void {
  if (loadout.hull === 'frame-bastion') {
    bastionWings(builder);
  } else if (loadout.hull === 'frame-gossamer') {
    gossamerWings(builder);
  } else {
    surveyWings(builder);
  }
}

/** The Scout under its modules: wing-root fairings, the capsule, its canopy and the cargo bay. */
function scoutCore(builder: MeshBuilder): void {
  // Wing-root fairings: broad shoulders that carry the capsule into the wings.
  pair(
    builder,
    [
      station(-0.66, 0.2, 0.05, 0.12, 0.05),
      station(-0.5, 0.215, 0.075, 0.17, 0.05),
      station(0.02, 0.21, 0.075, 0.17, 0.05),
      station(0.3, 0.17, 0.045, 0.1, 0.05),
      station(0.42, 0.14, 0.012, 0.04, 0.05),
    ],
    {
      profile: LOFT_PROFILE.armor,
      across: ACROSS,
      material: [panel, metal, metal, metal, metal, panel],
    }
  );
  // The capsule fuselage: painted barrel sections between steel collars, under a ceramic nose.
  const flank = [panel, paint, paint, paint, paint, panel] as const;
  tube(
    builder,
    [
      station(-0.74, 0, 0.135, 0.2, 0.04),
      station(-0.64, 0, 0.175, 0.26, 0.04),
      station(-0.44, 0, 0.195, 0.29, 0.04),
      station(-0.05, 0, 0.2, 0.3, 0.04),
      station(0.24, 0, 0.19, 0.285, 0.04),
      station(0.48, 0, 0.16, 0.245, 0.04),
      station(0.66, 0, 0.125, 0.195, 0.04),
    ],
    flank,
    false
  );
  tube(
    builder,
    [
      station(0.66, 0, 0.118, 0.185, 0.04),
      station(0.82, 0, 0.08, 0.13, 0.04),
      station(0.93, 0, 0.042, 0.075, 0.04),
      station(0.985, 0, 0.016, 0.035, 0.04),
      station(1, 0, 0.002, 0.01, 0.045),
    ],
    ceramic,
    false
  );
  collar(builder, -0.62, 0, 0.06, 0.19, 0.285, 0.035, metal, false);
  collar(builder, 0.1, 0, 0.045, 0.21, 0.31, 0.035, metal, false);
  // Bubble canopy in a dark sill, with a steel bow across the glass.
  plate(builder, {
    x: [0.16, 0.6],
    y: 0,
    halfWidth: [0.115, 0.07],
    base: 0.24,
    height: 0.055,
    bevel: 0.05,
    material: panel,
  });
  addLoft(
    builder,
    [
      station(0.17, 0, 0.02, 0.015, 0.29),
      station(0.21, 0, 0.075, 0.065, 0.285),
      station(0.3, 0, 0.095, 0.085, 0.28),
      station(0.42, 0, 0.085, 0.075, 0.27),
      station(0.52, 0, 0.055, 0.05, 0.26),
      station(0.57, 0, 0.015, 0.02, 0.26),
    ],
    { profile: LOFT_PROFILE.tube, material: glass, outlineEdge: 0.3, smooth: true }
  );
  collar(builder, 0.265, 0, 0.022, 0.096, 0.09, 0.28, metal, false);
  // Cargo bay: four crate cells in a sunken tray on the spine behind the cockpit.
  plate(builder, {
    x: [-0.5, 0.04],
    y: 0,
    halfWidth: 0.125,
    base: 0.29,
    height: 0.045,
    material: panel,
  });
  cargoBay(builder, {
    aft: -0.47,
    fore: 0.01,
    halfWidth: 0.105,
    columns: 2,
    rows: 2,
    base: 0.333,
    height: 0.022,
    gap: 0.022,
  });
}

/** How each drive builds the Scout's bells and nacelles; the stock numbers are the Kestrel's. */
interface ScoutDrive {
  main: Pick<Bell, 'length' | 'throat' | 'mouth' | 'height'>;
  side: Pick<Bell, 'length' | 'throat' | 'mouth' | 'height'>;
  /** Nacelle width and height, and where it ends fore and aft. */
  girth: number;
  aft: number;
  fore: number;
}

const KESTREL: ScoutDrive = {
  main: { length: 0.2, throat: 0.115, mouth: 0.15, height: 0.24 },
  side: { length: 0.17, throat: 0.082, mouth: 0.108, height: 0.19 },
  girth: 1,
  aft: -0.72,
  fore: -0.1,
};
/** Broad, long bells behind swollen nacelles. */
const TORCH: ScoutDrive = {
  main: { length: 0.28, throat: 0.15, mouth: 0.2, height: 0.29 },
  side: { length: 0.2, throat: 0.105, mouth: 0.135, height: 0.23 },
  girth: 1.24,
  aft: -0.7,
  fore: -0.06,
};
/** Slim pods with small bells. */
const VANE: ScoutDrive = {
  main: { length: 0.16, throat: 0.09, mouth: 0.115, height: 0.2 },
  side: { length: 0.13, throat: 0.062, mouth: 0.08, height: 0.15 },
  girth: 0.76,
  aft: -0.7,
  fore: -0.22,
};

/** The main bell on the spine and a nacelle on each wing. */
function scoutEngine(builder: MeshBuilder, loadout: ShipLoadout): void {
  const torch = loadout.engine === 'engine-torch';
  const vane = loadout.engine === 'engine-vane';
  const { main, side, girth, aft, fore } = torch ? TORCH : vane ? VANE : KESTREL;
  const [spine, flank] = shipBells('scout', loadout) as [Mount, Mount];
  const y = flank.p;
  if (torch) {
    // A heat shield round the throat of the broad bell.
    collar(builder, -0.715, 0, 0.09, 0.205, 0.31, 0.02, ceramic, false);
  }
  bell(builder, { x: spine.f - 0.03, y: 0, base: 0.02, ...main }, false);
  addDome(builder, -0.56, 0, 0.026, 0.026, 0.325, 0.03, beacon, 8, true);
  if (vane) {
    // Paddles either side of the main bell steer its exhaust.
    plate(
      builder,
      { x: [-0.965, -0.79], y: 0.16, halfWidth: 0.02, base: 0.04, height: 0.2, material: ceramic },
      true
    );
  }
  // Nacelles: an enamel barrel under a steel intake cone, on a pylon off the wing root.
  plate(
    builder,
    { x: [-0.56, -0.12], y: 0.29, halfWidth: 0.05, base: 0.1, height: 0.07, material: panel },
    true
  );
  if (vane) {
    // Steering blades splayed off each pod, edged in light.
    for (const [root, tipX, tipY, tip] of [
      [y + 0.05, -0.73, 0.6, 0.05],
      [y - 0.05, -0.8, 0.19, 0.055],
    ] as const) {
      pair(builder, [station(-0.6, root, 0.11, 0.06, 0.1), station(tipX, tipY, tip, 0.04, 0.11)], {
        profile: WING_PROFILE,
        across: FORWARD,
        material: [metal, accent, metal, trim],
      });
    }
  }
  const drum = [
    [aft, 0.1, 0.2],
    [aft + 0.1, 0.115, 0.225],
    [-0.3, 0.118, 0.23],
    [fore, 0.105, 0.21],
  ] as const;
  tube(
    builder,
    drum.map(([x, halfWidth, height]) => station(x, y, halfWidth * girth, height * girth, 0.045)),
    [panel, accent, accent, accent, accent, panel],
    true
  );
  collar(builder, fore, y, 0.05, 0.116 * girth, 0.225 * girth, 0.04, metal, true);
  tube(
    builder,
    [
      station(fore + 0.01, y, 0.085 * girth, 0.18 * girth, 0.05),
      station(fore + 0.12, y, 0.058 * girth, 0.13 * girth, 0.055),
      station(fore + 0.2, y, 0.02 * girth, 0.05, 0.075),
      station(fore + 0.215, y, 0.004, 0.02, 0.09),
    ],
    ceramic,
    true
  );
  if (torch) {
    // Coolant coils that heat with the drive, between steel bands.
    for (const x of [-0.56, -0.46, -0.36]) {
      collar(builder, x, y, 0.05, 0.128 * girth, 0.245 * girth, 0.04, ember, true);
    }
    collar(builder, -0.2, y, 0.08, 0.124 * girth, 0.24 * girth, 0.042, accent, true);
  } else {
    collar(builder, vane ? -0.42 : -0.34, y, 0.1, 0.124 * girth, 0.24 * girth, 0.042, paint, true);
  }
  bell(builder, { x: flank.f - 0.02, y, base: 0.03, ...side }, true);
}

type Mount = ReturnType<typeof shipGun>;

/** Barrels in the wing roots, ahead of the leading edge. */
function scoutLaser(builder: MeshBuilder, loadout: ShipLoadout): void {
  const muzzle = shipGun('scout', loadout);
  const y = muzzle.p;
  if (loadout.laser === 'laser-lance') {
    // One long barrel per flank, reaching up beside the nose through ceramic focusing coils.
    tube(
      builder,
      [
        station(-0.04, y, 0.05, 0.1, 0.08),
        station(0.14, y, 0.05, 0.1, 0.08),
        station(0.17, y, 0.026, 0.06, 0.095),
        station(muzzle.f - 0.02, y, 0.022, 0.05, 0.095),
      ],
      metal,
      true
    );
    for (const x of [0.24, 0.35, 0.46, 0.57]) {
      collar(builder, x, y, 0.055, 0.044, 0.09, 0.08, ceramic, true);
    }
    collar(builder, muzzle.f - 0.045, y, 0.06, 0.038, 0.08, 0.085, trim, true);
    return;
  }
  if (loadout.laser === 'laser-stitcher') {
    // An ammunition drum per flank feeding three short barrels through one yoke.
    for (const side of [1, -1]) {
      addDome(builder, 0.07, y * side, 0.1, 0.095, 0.1, 0.1, metal, 12, true);
      addDome(builder, 0.07, y * side, 0.055, 0.052, 0.165, 0.05, accent, 10, true);
    }
    for (const offset of [-0.052, 0, 0.052]) {
      tube(
        builder,
        [
          station(0.13, y + offset, 0.019, 0.05, 0.09),
          station(muzzle.f - 0.01, y + offset, 0.017, 0.045, 0.09),
        ],
        metal,
        true
      );
      collar(builder, muzzle.f - 0.03, y + offset, 0.04, 0.023, 0.06, 0.085, trim, true);
    }
    plate(
      builder,
      { x: [0.26, 0.31], y, halfWidth: 0.082, base: 0.08, height: 0.07, material: panel },
      true
    );
    return;
  }
  // The cutter: twin barrels.
  tube(
    builder,
    [
      station(0, y, 0.034, 0.075, 0.08),
      station(0.14, y, 0.034, 0.075, 0.08),
      station(0.15, y, 0.02, 0.05, 0.09),
      station(muzzle.f - 0.01, y, 0.018, 0.045, 0.09),
    ],
    metal,
    true
  );
  collar(builder, muzzle.f - 0.015, y, 0.045, 0.028, 0.06, 0.085, panel, true);
}

/** The forward sensors, round the nose. */
function scoutScanner(builder: MeshBuilder, loadout: ShipLoadout): void {
  if (loadout.scanner === 'scan-quick') {
    // A small spinning dish on a boom either side of the nose, and whip antennas raked forward.
    pair(builder, [station(0.6, 0.06, 0.02, 0.05, 0.06), station(0.6, 0.2, 0.018, 0.045, 0.06)], {
      profile: LOFT_PROFILE.tube,
      across: FORWARD,
      material: metal,
      smooth: true,
    });
    for (const [x, y] of [
      [0.86, 0.29],
      [0.7, 0.36],
    ] as const) {
      pair(builder, [station(0.62, 0.2, 0.012, 0.03, 0.07), station(x, y, 0.008, 0.02, 0.09)], {
        profile: LOFT_PROFILE.box,
        material: metal,
        outlineEdge: 0.1,
      });
      for (const side of [1, -1]) {
        addDome(builder, x, y * side, 0.02, 0.02, 0.09, 0.03, beacon, 6, true);
      }
    }
    for (const side of [1, -1]) {
      addDome(builder, 0.6, 0.225 * side, 0.085, 0.085, 0.07, 0.055, metal, 14, true);
      addDome(builder, 0.6, 0.225 * side, 0.058, 0.058, 0.108, 0.02, glass, 12, true);
      addDome(builder, 0.6, 0.225 * side, 0.022, 0.022, 0.12, 0.03, trim, 8, true);
    }
    return;
  }
  if (loadout.scanner === 'scan-deep') {
    // A great swept array, nearly twice the stock dish, with a glass aperture behind its lit rim
    // and a receiver on each horn.
    addLoft(
      builder,
      [
        station(0.42, -0.42, 0.016, 0.03, 0.07),
        station(0.53, -0.36, 0.055, 0.075, 0.065),
        station(0.66, -0.21, 0.075, 0.1, 0.06),
        station(0.71, 0, 0.08, 0.1, 0.06),
        station(0.66, 0.21, 0.075, 0.1, 0.06),
        station(0.53, 0.36, 0.055, 0.075, 0.065),
        station(0.42, 0.42, 0.016, 0.03, 0.07),
      ],
      { profile: WING_PROFILE, across: FORWARD, material: [panel, glass, metal, trim] }
    );
    // Struts back to the shoulders carry the span.
    pair(builder, [station(0.5, 0.33, 0.014, 0.03, 0.06), station(0.3, 0.17, 0.014, 0.03, 0.06)], {
      profile: LOFT_PROFILE.box,
      material: metal,
      outlineEdge: 0.1,
    });
    for (const side of [1, -1]) {
      addDome(builder, 0.43, 0.415 * side, 0.034, 0.034, 0.07, 0.05, beacon, 8, true);
    }
    return;
  }
  // The survey array: a steel crescent with a lit front rim.
  addLoft(
    builder,
    [
      station(0.6, -0.215, 0.012, 0.02, 0.07),
      station(0.655, -0.185, 0.045, 0.06, 0.07),
      station(0.71, -0.11, 0.055, 0.08, 0.07),
      station(0.73, 0, 0.055, 0.08, 0.07),
      station(0.71, 0.11, 0.055, 0.08, 0.07),
      station(0.655, 0.185, 0.045, 0.06, 0.07),
      station(0.6, 0.215, 0.012, 0.02, 0.07),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [panel, metal, metal, trim] }
  );
}

/** Lowest parts first: the Canvas 2D twin paints facets in build order. */
function scout(builder: MeshBuilder, loadout: ShipLoadout): void {
  scoutScanner(builder, loadout);
  scoutWings(builder, loadout);
  scoutCore(builder);
  scoutEngine(builder, loadout);
  scoutLaser(builder, loadout);
}

/** The Hauler's central bay hardware, between the towers. */
function haulerUtility(builder: MeshBuilder, utility: HaulerUtilityId): void {
  if (utility === 'boost_coupling') {
    // Fuel chamber between service rails, then a broad flared thrust nozzle.
    plate(builder, {
      x: [0.04, 0.34],
      y: 0,
      halfWidth: 0.31,
      base: 0.03,
      height: 0.13,
      material: metal,
    });
    addLoft(builder, [station(0.08, 0, 0.27, 0.12, 0.13), station(0.3, 0, 0.27, 0.12, 0.13)], {
      profile: LOFT_PROFILE.box,
      across: ACROSS,
      material: [panel, paint, ceramic, paint, panel],
    });
    tube(
      builder,
      [
        station(0.34, 0, 0.17, 0.15, 0.04),
        station(0.5, 0, 0.18, 0.16, 0.04),
        station(0.74, 0, 0.28, 0.17, 0.03),
      ],
      panel,
      false
    );
    collar(builder, 0.37, 0, 0.06, 0.19, 0.18, 0.04, metal, false);
    collar(builder, 0.75, 0, 0.06, 0.29, 0.18, 0.03, metal, false);
    tube(
      builder,
      [station(0.77, 0, 0.25, 0.12, 0.03), station(0.86, 0, 0.2, 0.08, 0.03)],
      ember,
      false
    );
    return;
  }
  if (utility === 'tow_cable') {
    // Winch cage and its drum, then a short arm ending in an open clamp.
    plate(builder, {
      x: [0.04, 0.38],
      y: 0,
      halfWidth: 0.33,
      base: 0.03,
      height: 0.11,
      material: panel,
    });
    for (const y of [-0.28, 0.28]) {
      plate(builder, {
        x: [0.05, 0.37],
        y,
        halfWidth: 0.045,
        base: 0.1,
        height: 0.14,
        material: metal,
      });
    }
    addLoft(
      builder,
      [station(0.21, -0.24, 0.12, 0.17, 0.11), station(0.21, 0.24, 0.12, 0.17, 0.11)],
      { profile: LOFT_PROFILE.tube, across: FORWARD, material: metal, smooth: true }
    );
    tube(
      builder,
      [station(0.36, 0, 0.045, 0.09, 0.07), station(0.64, 0, 0.038, 0.08, 0.07)],
      metal,
      false
    );
    pair(
      builder,
      [
        station(0.6, 0.02, 0.045, 0.1, 0.05),
        station(0.7, 0.14, 0.045, 0.1, 0.04),
        station(0.82, 0.175, 0.038, 0.08, 0.04),
        station(0.91, 0.1, 0.016, 0.05, 0.04),
      ],
      { profile: LOFT_PROFILE.armor, material: [panel, metal, metal, ceramic, metal, panel] }
    );
    addDome(builder, 0.62, 0, 0.055, 0.055, 0.14, 0.03, trim, 8, true);
    return;
  }
  // Resource tap: a reinforced extractor housing and a long stepped auger.
  plate(builder, {
    x: [0.04, 0.38],
    y: 0,
    halfWidth: 0.31,
    base: 0.03,
    height: 0.17,
    material: metal,
  });
  plate(builder, {
    x: [0.09, 0.32],
    y: 0,
    halfWidth: 0.22,
    base: 0.2,
    height: 0.03,
    material: panel,
  });
  for (const [x, halfWidth] of [
    [0.38, 0.2],
    [0.52, 0.165],
    [0.66, 0.125],
    [0.8, 0.085],
  ] as const) {
    tube(
      builder,
      [
        station(x, 0, halfWidth, halfWidth * 0.9, 0.04),
        station(x + 0.1, 0, halfWidth * 0.86, halfWidth * 0.8, 0.04),
        station(x + 0.14, 0, halfWidth * 0.55, halfWidth * 0.5, 0.04),
      ],
      metal,
      false
    );
    collar(builder, x + 0.02, 0, 0.03, halfWidth * 1.1, halfWidth, 0.04, trim, false);
  }
}

/**
 * The barge and its towers. A dark chassis plate runs under the whole yoke, and
 * open trusses join each tower to the barge over it, so the hull reads as one
 * machine with depth between its parts.
 */
function haulerCore(builder: MeshBuilder): void {
  // Chassis: the dark plate the trusses cross.
  plate(builder, {
    x: [-0.66, 0.06],
    y: 0,
    halfWidth: 0.72,
    base: 0,
    height: 0.05,
    bevel: 0.04,
    material: panel,
  });
  // Trusses: two pairs of round struts in clamped sockets, and a diagonal brace between them.
  for (const x of [-0.52, -0.1]) {
    pair(builder, [station(x, 0.33, 0.032, 0.07, 0.07), station(x, 0.52, 0.032, 0.07, 0.07)], {
      profile: LOFT_PROFILE.tube,
      across: FORWARD,
      material: metal,
      smooth: true,
    });
    for (const y of [0.385, 0.475]) {
      plate(
        builder,
        { x: [x - 0.05, x + 0.05], y, halfWidth: 0.022, base: 0.06, height: 0.1, material: metal },
        true
      );
    }
  }
  pair(builder, [station(-0.46, 0.4, 0.018, 0.04, 0.06), station(-0.16, 0.47, 0.018, 0.04, 0.06)], {
    profile: LOFT_PROFILE.plate,
    material: metal,
    outlineEdge: 0.2,
  });

  // The barge: an armoured box, stern to cab.
  addLoft(
    builder,
    [
      station(-0.79, 0, 0.27, 0.06, 0.02),
      station(-0.75, 0, 0.31, 0.2, 0.02),
      station(-0.6, 0, 0.36, 0.25, 0.02),
      station(-0.14, 0, 0.36, 0.25, 0.02),
      station(-0.06, 0, 0.3, 0.22, 0.02),
    ],
    {
      profile: LOFT_PROFILE.armor,
      across: ACROSS,
      material: [panel, paint, paint, paint, paint, panel],
    }
  );
  // Cab: a raised bridge with a wide windscreen, a steel brow and headlamps.
  addLoft(
    builder,
    [
      station(-0.16, 0, 0.24, 0.02, 0.24),
      station(-0.13, 0, 0.26, 0.13, 0.2),
      station(0, 0, 0.24, 0.13, 0.17),
      station(0.077, 0, 0.17, 0.05, 0.08),
    ],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: [panel, paint, paint, paint, panel] }
  );
  addLoft(
    builder,
    [
      station(-0.1, 0, 0.17, 0.02, 0.33),
      station(-0.075, 0, 0.19, 0.045, 0.32),
      station(0.015, 0, 0.18, 0.04, 0.29),
      station(0.045, 0, 0.15, 0.02, 0.24),
    ],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: glass, outlineEdge: 0.2, smooth: true }
  );
  for (const y of [-0.065, 0.065]) {
    plate(builder, {
      x: [-0.09, 0.03],
      y,
      halfWidth: 0.008,
      base: 0.31,
      height: 0.055,
      material: metal,
    });
  }
  // Cargo deck: a sunken tray between steel rails, twelve crate cells racked in it.
  plate(builder, {
    x: [-0.66, -0.18],
    y: 0,
    halfWidth: 0.28,
    base: 0.25,
    height: 0.03,
    material: panel,
  });
  plate(
    builder,
    { x: [-0.68, -0.17], y: 0.29, halfWidth: 0.022, base: 0.24, height: 0.07, material: metal },
    true
  );
  cargoBay(builder, {
    aft: -0.645,
    fore: -0.195,
    halfWidth: 0.255,
    columns: 4,
    rows: 3,
    base: 0.278,
    height: 0.032,
    gap: 0.022,
  });

  // Towers: thick armour with a steel toe, an enamel deck and a painted command panel.
  pair(
    builder,
    [
      station(-0.44, 0.69, 0.18, 0.05, 0.02),
      station(-0.38, 0.69, 0.235, 0.21, 0.02),
      station(0.6, 0.685, 0.225, 0.23, 0.02),
      station(0.72, 0.67, 0.2, 0.2, 0.02),
    ],
    {
      profile: LOFT_PROFILE.armor,
      across: ACROSS,
      material: [panel, accent, accent, accent, accent, panel],
    }
  );
  pair(
    builder,
    [
      station(0.7, 0.665, 0.215, 0.215, 0.015),
      station(0.8, 0.645, 0.19, 0.18, 0.015),
      station(0.898, 0.625, 0.09, 0.09, 0.015),
    ],
    {
      profile: LOFT_PROFILE.armor,
      across: ACROSS,
      material: [panel, metal, ceramic, ceramic, metal, panel],
    }
  );
  plate(
    builder,
    { x: [0.12, 0.56], y: 0.7, halfWidth: 0.13, base: 0.235, height: 0.035, material: paint },
    true
  );
  // A sunken machinery bay aft, with a turbine housing and cooling fins in it.
  plate(
    builder,
    { x: [-0.34, 0.04], y: 0.685, halfWidth: 0.145, base: 0.225, height: 0.02, material: panel },
    true
  );
  tube(
    builder,
    [
      station(-0.3, 0.63, 0.012, 0.02, 0.24),
      station(-0.27, 0.63, 0.052, 0.07, 0.235),
      station(-0.02, 0.63, 0.052, 0.07, 0.235),
      station(0.01, 0.63, 0.012, 0.02, 0.24),
    ],
    metal,
    true
  );
  for (const x of [-0.27, -0.2, -0.13, -0.06]) {
    plate(
      builder,
      {
        x: [x, x + 0.036],
        y: 0.755,
        halfWidth: 0.05,
        base: 0.24,
        height: 0.045,
        bevel: 0.01,
        material: metal,
      },
      true
    );
  }
  // Inner running-light rail along each tower's wall of the utility bay.
  plate(
    builder,
    { x: [0.16, 0.7], y: 0.52, halfWidth: 0.012, base: 0.2, height: 0.02, material: trim },
    true
  );
  for (const side of [1, -1]) {
    addDome(builder, 0.85, 0.62 * side, 0.028, 0.04, 0.09, 0.03, beacon, 8, true);
  }
}

/**
 * A tall swept fin on each tower's outer shoulder. Everything else on the yoke stands about as
 * high as its neighbour, so rolling it moves nothing sideways; the fins are edge-on lines while
 * the hull is level and show their pale flanks, both leaning one way, the moment it banks.
 */
function haulerFins(builder: MeshBuilder): void {
  pair(
    builder,
    [
      station(-0.7, 0.85, 0.014, 0.28, 0.2),
      station(-0.62, 0.85, 0.026, 0.31, 0.19),
      station(-0.34, 0.85, 0.028, 0.31, 0.18),
      station(0.06, 0.85, 0.026, 0.1, 0.17),
      station(0.2, 0.85, 0.012, 0.03, 0.17),
    ],
    {
      profile: LOFT_PROFILE.box,
      across: ACROSS,
      material: [ceramic, ceramic, trim, ceramic, ceramic],
    }
  );
}

/** Sponsons: the yoke's shoulders outboard of each tower, the Hauler's hull mount. */
function haulerSponsons(builder: MeshBuilder, loadout: ShipLoadout): void {
  if (loadout.hull === 'frame-bastion') {
    // A square armour wall the length of each tower, under three bolted slabs.
    pair(builder, [station(-0.6, 0.995, 0.14, 0.19, 0.01), station(0.48, 0.99, 0.14, 0.19, 0.01)], {
      profile: LOFT_PROFILE.armor,
      across: ACROSS,
      material: [panel, metal, panel, panel, metal, panel],
    });
    for (const [aft, fore, skin] of [
      [-0.57, -0.24, paint],
      [-0.21, 0.12, ceramic],
      [0.15, 0.45, paint],
    ] as const) {
      plate(
        builder,
        { x: [aft, fore], y: 0.99, halfWidth: 0.118, base: 0.175, height: 0.05, material: metal },
        true
      );
      plate(
        builder,
        {
          x: [aft + 0.03, fore - 0.03],
          y: 0.99,
          halfWidth: 0.09,
          base: 0.222,
          height: 0.026,
          material: skin,
        },
        true
      );
    }
    for (const side of [1, -1]) {
      addDome(builder, 0.42, 1.07 * side, 0.032, 0.032, 0.21, 0.04, beacon, 8, true);
    }
    return;
  }
  if (loadout.hull === 'frame-gossamer') {
    // An open truss: two longerons and cross braces round a bare tank, the floor showing through.
    for (const y of [0.945, 1.085]) {
      tube(
        builder,
        [station(-0.6, y, 0.018, 0.05, 0.07), station(0.2, y - 0.02, 0.016, 0.045, 0.07)],
        metal,
        true
      );
    }
    for (const [from, to] of [
      [-0.59, -0.42],
      [-0.12, 0.04],
      [0.04, 0.18],
    ] as const) {
      pair(
        builder,
        [station(from, 0.945, 0.013, 0.03, 0.08), station(to, 1.075, 0.013, 0.03, 0.08)],
        { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
      );
    }
    tube(
      builder,
      [
        station(-0.4, 1.012, 0.02, 0.05, 0.07),
        station(-0.35, 1.012, 0.052, 0.11, 0.045),
        station(-0.2, 1.012, 0.052, 0.11, 0.045),
        station(-0.15, 1.012, 0.02, 0.05, 0.07),
      ],
      ceramic,
      true
    );
    collar(builder, -0.275, 1.012, 0.04, 0.058, 0.12, 0.042, accent, true);
    for (const side of [1, -1]) {
      addDome(builder, 0.2, 1.06 * side, 0.028, 0.028, 0.09, 0.035, beacon, 8, true);
    }
    return;
  }
  // The survey frame's painted shoulders, each capped with ceramic.
  pair(
    builder,
    [
      station(-0.6, 0.98, 0.07, 0.03, 0.02),
      station(-0.55, 0.99, 0.125, 0.16, 0.02),
      station(-0.22, 0.99, 0.125, 0.16, 0.02),
      station(-0.05, 0.93, 0.06, 0.08, 0.02),
      station(-0.02, 0.92, 0.04, 0.02, 0.02),
    ],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: [panel, metal, accent, metal, panel] }
  );
  plate(
    builder,
    { x: [-0.49, -0.29], y: 0.99, halfWidth: 0.06, base: 0.175, height: 0.018, material: ceramic },
    true
  );
  for (const side of [1, -1]) {
    addDome(builder, -0.2, 0.99 * side, 0.032, 0.032, 0.165, 0.035, beacon, 8, true);
  }
}

/** Outboard engines: a painted drum and a big recessed bell under each sponson. */
function haulerEngine(builder: MeshBuilder, loadout: ShipLoadout): void {
  const torch = loadout.engine === 'engine-torch';
  const vane = loadout.engine === 'engine-vane';
  const { f, p: y } = shipBells('hauler', loadout)[0] as Mount;
  // The Torch's drums swell and run forward along the barge; the Vane's are slim pods.
  const girth = torch ? 1.22 : vane ? 0.7 : 1;
  const fore = torch ? 0.1 : 0;
  if (vane) {
    // Broad steering blades splayed either side of each pod, edged in light.
    for (const [root, tipX, tipY, tip] of [
      [y + 0.06, -0.72, 1.07, 0.06],
      [y - 0.06, -0.86, 0.53, 0.07],
    ] as const) {
      pair(
        builder,
        [station(-0.66, root, 0.13, 0.08, 0.07), station(tipX, tipY, tip, 0.05, 0.08)],
        { profile: WING_PROFILE, across: FORWARD, material: [metal, accent, metal, trim] }
      );
    }
  }
  tube(
    builder,
    [
      station(-0.72, y, 0.13 * girth, 0.2 * girth, 0.03),
      station(-0.66, y, 0.15 * girth, 0.23 * girth, 0.03),
      station(-0.44 + fore, y, 0.145 * girth, 0.22 * girth, 0.03),
      station(-0.36 + fore, y - 0.01, 0.1 * girth, 0.14 * girth, 0.03),
    ],
    [panel, metal, paint, paint, metal, panel],
    true
  );
  if (torch) {
    for (const x of [-0.6, -0.5]) {
      collar(builder, x, y, 0.055, 0.16 * girth, 0.245 * girth, 0.028, ember, true);
    }
    collar(builder, -0.39, y, 0.07, 0.158 * girth, 0.24 * girth, 0.028, accent, true);
  } else {
    collar(builder, -0.55, y, 0.07, 0.158 * girth, 0.24 * girth, 0.028, accent, true);
  }
  const size = torch
    ? { length: 0.23, throat: 0.155, mouth: 0.196, height: 0.245 }
    : vane
      ? { length: 0.17, throat: 0.088, mouth: 0.11, height: 0.16 }
      : { length: 0.21, throat: 0.125, mouth: 0.16, height: 0.21 };
  bell(builder, { x: f - 0.03, y, base: 0.01, ...size }, true);
}

/** Heavy barrels in and over each tower's toe. */
function haulerLaser(builder: MeshBuilder, loadout: ShipLoadout): void {
  const muzzle = shipGun('hauler', loadout);
  const y = muzzle.p;
  if (loadout.laser === 'laser-lance') {
    // One long barrel along each tower's outer edge, ceramic coils stepping down it.
    tube(
      builder,
      [
        station(-0.06, y, 0.068, 0.12, 0.19),
        station(0.2, y, 0.068, 0.12, 0.19),
        station(0.24, y, 0.036, 0.08, 0.19),
        station(muzzle.f - 0.02, y, 0.03, 0.065, 0.17),
      ],
      metal,
      true
    );
    for (const x of [0.32, 0.45, 0.58, 0.71]) {
      collar(builder, x, y, 0.07, 0.06, 0.115, 0.165, ceramic, true);
    }
    collar(builder, 0.07, y, 0.07, 0.075, 0.13, 0.185, accent, true);
    collar(builder, muzzle.f - 0.05, y, 0.07, 0.05, 0.1, 0.15, trim, true);
    return;
  }
  if (loadout.laser === 'laser-stitcher') {
    // An ammunition drum on each tower's bow feeding three barrels past the toe.
    for (const side of [1, -1]) {
      addDome(builder, 0.66, y * side, 0.125, 0.12, 0.19, 0.13, metal, 14, true);
      addDome(builder, 0.66, y * side, 0.07, 0.068, 0.275, 0.06, accent, 10, true);
    }
    for (const offset of [-0.075, 0, 0.075]) {
      tube(
        builder,
        [
          station(0.72, y + offset, 0.028, 0.07, 0.15),
          station(muzzle.f - 0.01, y + offset, 0.024, 0.06, 0.14),
        ],
        metal,
        true
      );
      collar(builder, muzzle.f - 0.035, y + offset, 0.045, 0.033, 0.08, 0.13, trim, true);
    }
    plate(
      builder,
      { x: [0.815, 0.865], y, halfWidth: 0.115, base: 0.12, height: 0.1, material: panel },
      true
    );
    return;
  }
  // The cutter: a heavy barrel in each toe.
  tube(
    builder,
    [
      station(0.62, 0.8, 0.035, 0.07, 0.17),
      station(0.74, 0.79, 0.035, 0.07, 0.15),
      station(0.75, 0.79, 0.022, 0.05, 0.15),
      station(muzzle.f - 0.01, y, 0.02, 0.045, 0.12),
    ],
    metal,
    true
  );
}

/** A cable drum lying across the stern between steel flanges, a band of bright line on it. */
function winch(builder: MeshBuilder, x: number, span: number, radius: number, base: number): void {
  const across = { profile: LOFT_PROFILE.tube, across: FORWARD, smooth: true } as const;
  const reel = (half: number, width: number, material: Material): void =>
    addLoft(
      builder,
      [station(x, -half, width, width * 1.7, base), station(x, half, width, width * 1.7, base)],
      { ...across, material }
    );
  reel(span, radius, panel);
  reel(span * 0.62, radius * 1.14, ceramic);
  for (const side of [-1, 1]) {
    plate(builder, {
      x: [x - radius * 1.3, x + radius * 1.3],
      y: side * span,
      halfWidth: 0.018,
      base,
      height: radius * 2,
      material: metal,
    });
  }
}

/** The stern winch the tow line pays out from, clear of the cargo deck. */
function haulerTowRig(builder: MeshBuilder, loadout: ShipLoadout): void {
  if (loadout.towRig === 'tow-heavy') {
    // A broad twin-drum winch on a stern deck, and two claws astern of it.
    plate(builder, {
      x: [-0.98, -0.72],
      y: 0,
      halfWidth: 0.37,
      base: 0.03,
      height: 0.13,
      material: panel,
    });
    winch(builder, -0.79, 0.31, 0.055, 0.15);
    winch(builder, -0.92, 0.31, 0.055, 0.15);
    pair(
      builder,
      [
        station(-0.96, 0.14, 0.045, 0.1, 0.06),
        station(-1.06, 0.24, 0.045, 0.1, 0.05),
        station(-1.16, 0.22, 0.036, 0.08, 0.05),
        station(-1.23, 0.12, 0.016, 0.05, 0.05),
      ],
      { profile: LOFT_PROFILE.armor, material: [panel, metal, ceramic, ceramic, metal, panel] }
    );
    addDome(builder, -1.0, 0, 0.045, 0.06, 0.12, 0.04, trim, 8, true);
    return;
  }
  if (loadout.towRig === 'tow-longline') {
    // One great flat reel behind the barge and a slim boom out astern.
    const reel = (radius: number, base: number, height: number, material: Material): void =>
      addDome(builder, -0.93, 0, radius, radius, base, height, material, 20, true);
    plate(builder, {
      x: [-1.02, -0.74],
      y: 0,
      halfWidth: 0.12,
      base: 0.03,
      height: 0.09,
      material: panel,
    });
    reel(0.24, 0.12, 0.05, metal);
    reel(0.2, 0.145, 0.035, ceramic);
    reel(0.12, 0.17, 0.03, panel);
    reel(0.06, 0.19, 0.04, accent);
    pair(
      builder,
      [station(-1.1, 0.1, 0.02, 0.05, 0.08), station(-1.27, 0.015, 0.014, 0.04, 0.08)],
      { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
    );
    addDome(builder, -1.27, 0, 0.035, 0.035, 0.08, 0.05, trim, 8, true);
    return;
  }
  // The standard winch: one drum on the stern and a stubby boom.
  winch(builder, -0.725, 0.13, 0.034, 0.215);
  tube(
    builder,
    [station(-0.89, 0, 0.022, 0.05, 0.12), station(-0.76, 0, 0.026, 0.06, 0.12)],
    metal,
    false
  );
  addDome(builder, -0.9, 0, 0.03, 0.035, 0.13, 0.04, trim, 8, true);
}

function hauler(builder: MeshBuilder, utility: HaulerUtilityId | null, loadout: ShipLoadout): void {
  haulerCore(builder);
  haulerFins(builder);
  haulerSponsons(builder, loadout);
  haulerEngine(builder, loadout);
  haulerLaser(builder, loadout);
  haulerTowRig(builder, loadout);
  if (utility) {
    haulerUtility(builder, utility);
  }
}

/** The outline points of the stock hull mount, by kit: the Scout's wing, the Hauler's sponson. */
const MOUNT_PLAN: Readonly<Record<ShipKitId, (f: number, p: number) => boolean>> = {
  scout: (f, p) => f > -0.67 && f < 0 && Math.abs(p) > 0.4,
  hauler: (f, p) => f > -0.65 && f < 0.11 && Math.abs(p) > 0.88,
};
/** The plan a hull module puts there instead: the port side's points, fore to aft. */
const MODULE_PLAN: Readonly<Record<ShipKitId, Partial<Record<ShipModuleId, readonly Point2[]>>>> = {
  scout: {
    'frame-bastion': [
      [0.36, 0.22],
      [0.2, 0.69],
      [0.18, 0.77],
      [-0.58, 0.77],
      [-0.6, 0.49],
    ],
    'frame-gossamer': [
      [0.1, 0.3],
      [0.08, 0.47],
      [-0.34, 0.47],
      [-0.55, 0.79],
      [-0.61, 0.79],
      [-0.52, 0.49],
    ],
  },
  hauler: {
    'frame-bastion': [
      [0.48, 0.92],
      [0.46, 1.13],
      [-0.58, 1.13],
      [-0.62, 1.01],
    ],
    'frame-gossamer': [
      [0.2, 0.9],
      [0.2, 1.08],
      [-0.58, 1.1],
      [-0.62, 1.01],
    ],
  },
};

/** The ship's plan silhouette: the kit outline with the fitted hull mount's plan in it. */
function shipPlan(kitId: ShipKitId, loadout: ShipLoadout): Point2[] {
  const outline = getKitHullOutline(kitId).hull.points.map((point): Point2 => [point.f, point.p]);
  const module = MODULE_PLAN[kitId][loadout.hull];
  if (!module) {
    return outline;
  }
  const mounted = MOUNT_PLAN[kitId];
  const plan: Point2[] = [];
  for (let i = 0; i < outline.length; i++) {
    const [f, p] = outline[i] as Point2;
    if (!mounted(f, p)) {
      plan.push([f, p]);
      continue;
    }
    // One run of stock points gives way to the module's, in the direction the outline runs.
    const first = f;
    while (i + 1 < outline.length && mounted(...(outline[i + 1] as Point2))) {
      i += 1;
    }
    const aftward = (outline[i] as Point2)[0] < first;
    const side = Math.sign(p);
    const points = module.map(([x, y]): Point2 => [x, y * side]);
    plan.push(...(aftward ? points : points.reverse()));
  }
  return plan;
}

/**
 * Build a kit's hero model with `loadout` mounted into `builder` and return its plan
 * silhouette, which the Canvas 2D twin uses for the drop shadow.
 */
export function buildShipModel(
  builder: MeshBuilder,
  kitId: ShipKitId,
  utility: HaulerUtilityId | null,
  loadout: ShipLoadout
): Point2[] {
  if (kitId === 'scout') {
    scout(builder, loadout);
  } else {
    hauler(builder, utility, loadout);
  }
  return shipPlan(kitId, loadout);
}
