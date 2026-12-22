/**
 * The crew's hero models: the Scout and the Hauler built as machined
 * assemblies. Every part is a loft (a section swept along a path), a bevelled
 * plate or a dome, laid over the kit outline in `hullOutlines.ts`, so the plan
 * view keeps each kit's silhouette: the Scout's swept delta with its forward
 * dish, a capsule fuselage and twin nacelles beside the main bell; the Hauler's
 * twin armoured towers, trussed to a cargo barge, with two big outboard bells.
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

/** The Scout's wings: a dark structural layer, a painted skin on it and an enamel outer panel. */
function scoutHull(builder: MeshBuilder): void {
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
      station(-0.33, 0.42, 0.235, 0.05, 0.058),
      station(-0.345, 0.45, 0.225, 0.05, 0.057),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: paint, outlineEdge: 0.3 }
  );
  pair(
    builder,
    [
      station(-0.375, 0.5, 0.2, 0.05, 0.055),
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

/** The main bell on the spine and a nacelle on each wing. */
function scoutEngine(builder: MeshBuilder): void {
  bell(
    builder,
    { x: -0.89, length: 0.2, y: 0, throat: 0.115, mouth: 0.15, base: 0.02, height: 0.24 },
    false
  );
  addDome(builder, -0.56, 0, 0.026, 0.026, 0.325, 0.03, beacon, 8, true);
  // Nacelles: a painted barrel under a steel intake cone, on a pylon off the wing root.
  plate(
    builder,
    { x: [-0.56, -0.12], y: 0.29, halfWidth: 0.05, base: 0.1, height: 0.07, material: panel },
    true
  );
  tube(
    builder,
    [
      station(-0.72, 0.38, 0.1, 0.2, 0.045),
      station(-0.62, 0.38, 0.115, 0.225, 0.045),
      station(-0.3, 0.38, 0.118, 0.23, 0.045),
      station(-0.1, 0.38, 0.105, 0.21, 0.045),
    ],
    [panel, paint, paint, paint, paint, panel],
    true
  );
  collar(builder, -0.1, 0.38, 0.05, 0.116, 0.225, 0.04, metal, true);
  tube(
    builder,
    [
      station(-0.09, 0.38, 0.085, 0.18, 0.05),
      station(0.02, 0.38, 0.058, 0.13, 0.055),
      station(0.1, 0.38, 0.02, 0.05, 0.075),
      station(0.115, 0.38, 0.004, 0.02, 0.09),
    ],
    ceramic,
    true
  );
  collar(builder, -0.34, 0.38, 0.1, 0.124, 0.24, 0.042, accent, true);
  bell(
    builder,
    { x: -0.88, length: 0.17, y: 0.38, throat: 0.082, mouth: 0.108, base: 0.03, height: 0.19 },
    true
  );
}

/** Twin barrels in the wing roots, ahead of the leading edge. */
function scoutLaser(builder: MeshBuilder): void {
  tube(
    builder,
    [
      station(0, 0.265, 0.034, 0.075, 0.08),
      station(0.14, 0.265, 0.034, 0.075, 0.08),
      station(0.15, 0.265, 0.02, 0.05, 0.09),
      station(0.36, 0.265, 0.018, 0.045, 0.09),
    ],
    metal,
    true
  );
  collar(builder, 0.355, 0.265, 0.045, 0.028, 0.06, 0.085, panel, true);
}

/** The forward sensor dish: a steel crescent round the nose with a lit front rim. */
function scoutScanner(builder: MeshBuilder): void {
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
function scout(builder: MeshBuilder): void {
  scoutScanner(builder);
  scoutHull(builder);
  scoutEngine(builder);
  scoutLaser(builder);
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
function haulerHull(builder: MeshBuilder): void {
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

  // Towers: thick armour with a steel toe, a painted deck and an enamel command panel.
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
      material: [panel, paint, paint, paint, paint, panel],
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
    { x: [0.12, 0.56], y: 0.7, halfWidth: 0.13, base: 0.235, height: 0.035, material: accent },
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
  // Sponsons: the yoke's painted shoulders, each capped with ceramic.
  pair(
    builder,
    [
      station(-0.6, 0.98, 0.07, 0.03, 0.02),
      station(-0.55, 0.99, 0.125, 0.16, 0.02),
      station(-0.22, 0.99, 0.125, 0.16, 0.02),
      station(-0.05, 0.93, 0.06, 0.08, 0.02),
      station(-0.02, 0.92, 0.04, 0.02, 0.02),
    ],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: [panel, metal, paint, metal, panel] }
  );
  plate(
    builder,
    { x: [-0.49, -0.29], y: 0.99, halfWidth: 0.06, base: 0.175, height: 0.018, material: ceramic },
    true
  );
  for (const side of [1, -1]) {
    addDome(builder, -0.2, 0.99 * side, 0.032, 0.032, 0.165, 0.035, beacon, 8, true);
    addDome(builder, 0.85, 0.62 * side, 0.028, 0.04, 0.09, 0.03, beacon, 8, true);
  }
}

/** Outboard engines: a painted drum and a big recessed bell under each sponson. */
function haulerEngine(builder: MeshBuilder): void {
  tube(
    builder,
    [
      station(-0.72, 0.83, 0.13, 0.2, 0.03),
      station(-0.66, 0.83, 0.15, 0.23, 0.03),
      station(-0.44, 0.83, 0.145, 0.22, 0.03),
      station(-0.36, 0.82, 0.1, 0.14, 0.03),
    ],
    [panel, metal, paint, paint, metal, panel],
    true
  );
  collar(builder, -0.55, 0.83, 0.07, 0.158, 0.24, 0.028, accent, true);
  bell(
    builder,
    { x: -0.89, length: 0.21, y: 0.83, throat: 0.125, mouth: 0.16, base: 0.01, height: 0.21 },
    true
  );
}

/** A heavy barrel in each tower's toe. */
function haulerLaser(builder: MeshBuilder): void {
  tube(
    builder,
    [
      station(0.62, 0.8, 0.035, 0.07, 0.17),
      station(0.74, 0.79, 0.035, 0.07, 0.15),
      station(0.75, 0.79, 0.022, 0.05, 0.15),
      station(0.87, 0.775, 0.02, 0.045, 0.12),
    ],
    metal,
    true
  );
}

function hauler(builder: MeshBuilder, utility: HaulerUtilityId | null): void {
  haulerHull(builder);
  haulerEngine(builder);
  haulerLaser(builder);
  if (utility) {
    haulerUtility(builder, utility);
  }
}

/**
 * Build a kit's hero model into `builder` and return its plan silhouette (the
 * kit outline), which the Canvas 2D twin uses for the drop shadow.
 */
export function buildShipModel(
  builder: MeshBuilder,
  kitId: ShipKitId,
  utility: HaulerUtilityId | null
): Point2[] {
  if (kitId === 'scout') {
    scout(builder);
  } else {
    hauler(builder, utility);
  }
  return getKitHullOutline(kitId).hull.points.map((point) => [point.f, point.p] as const);
}
