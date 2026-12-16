/**
 * The crew's hero models: the Scout and the Hauler built as machined,
 * flat-faceted assemblies rather than one inflated outline. Every part is a
 * loft (a section swept along a path) or a dome, laid over the kit outline in
 * `hullOutlines.ts`, so the plan view keeps each kit's silhouette: the Scout's
 * solid swept delta with its forward dish, twin wing nacelles beside the main
 * bell and wingtip pods, and the Hauler's twin towers, cargo yoke, sponsons and
 * two engine bells.
 *
 * Coordinates are hull-local outline units: x is forward (`f`), y is the
 * lateral `p` axis. `meshes.ts` normalizes the finished model so its farthest
 * solid point sits at radius 1.
 *
 * Materials carry the crew identity: deep glossy paint in the crew colour, pale
 * crew-tinted steel frames, dark glass and insets, saturated running-light
 * trims that stay on at idle, and emissive engine bells that flare with thrust.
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

const { paint, panel, glass, emissive, metal, trim, beacon, cargo } = MESH_MATERIAL;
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

interface CargoBay {
  aft: number;
  fore: number;
  /** Half the bay's width across the hull, centred on the long axis. */
  halfWidth: number;
  columns: number;
  rows: number;
  /** Deck height under the bay's aft and fore ends. */
  base: readonly [number, number];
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
  const deck = (x: number) =>
    bay.base[0] + ((bay.base[1] - bay.base[0]) * (x - bay.aft)) / (bay.fore - bay.aft);
  for (let column = 0; column < bay.columns; column++) {
    const from = bay.aft + column * length + bay.gap / 2;
    const to = from + length - bay.gap;
    for (let row = 0; row < bay.rows; row++) {
      const y = -bay.halfWidth + (row + 0.5) * width;
      const half = width / 2 - bay.gap / 2;
      addLoft(
        builder,
        [
          station(from, y, half, bay.height, deck(from)),
          station(to, y, half, bay.height, deck(to)),
        ],
        {
          profile: LOFT_PROFILE.box,
          across: ACROSS,
          material: cargo,
          outlineEdge: 0.2,
          fraction: (column * bay.rows + row) / cells,
        }
      );
    }
  }
}

/** A wing section, rear to front: a sloped trailing edge, a lit top, a steel shoulder and a lit leading-edge lip. */
const WING_PROFILE: readonly Point2[] = [
  [-1, 0],
  [-0.62, 0.78],
  [0.3, 1],
  [0.72, 0.62],
  [1, 0],
];

function scout(builder: MeshBuilder): void {
  // Fuselage, tail to nose: an armoured spine whose broad top breaks into a lit and a shaded plane.
  addLoft(
    builder,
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
    builder,
    [
      station(-0.22, 0.12, 0.4, 0.11),
      station(-0.36, 0.42, 0.26, 0.085),
      station(-0.47, 0.66, 0.13, 0.06),
      station(-0.5, 0.72, 0.09, 0.05),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [paint, paint, metal, trim] }
  );
  // Armoured root plates and panel seams on each wing.
  pair(builder, [station(-0.4, 0.22, 0.13, 0.025, 0.095), station(-0.44, 0.4, 0.1, 0.02, 0.075)], {
    profile: LOFT_PROFILE.box,
    across: FORWARD,
    material: panel,
    outlineEdge: 0.35,
  });
  pair(builder, [station(0.08, 0.2, 0.01, 0.01, 0.1), station(-0.3, 0.6, 0.01, 0.01, 0.065)], {
    profile: LOFT_PROFILE.box,
    material: panel,
    outlineEdge: 0.1,
  });
  // Chordwise panel lines, a recessed access hatch and a pale squadron chevron on each wing.
  for (const [y, from, to, base] of [
    [0.26, -0.5, -0.1, 0.1],
    [0.5, -0.56, -0.24, 0.08],
  ] as const) {
    pair(builder, [station(from, y, 0.007, 0.008, base), station(to, y, 0.007, 0.008, base)], {
      profile: LOFT_PROFILE.box,
      across: ACROSS,
      material: panel,
      outlineEdge: 0.1,
    });
  }
  pair(builder, [station(-0.46, 0.33, 0.045, 0.012, 0.1), station(-0.3, 0.33, 0.045, 0.012, 0.1)], {
    profile: LOFT_PROFILE.box,
    across: ACROSS,
    material: panel,
    outlineEdge: 0.2,
  });
  pair(
    builder,
    [
      station(-0.36, 0.52, 0.018, 0.01, 0.085),
      station(-0.3, 0.6, 0.018, 0.01, 0.075),
      station(-0.4, 0.66, 0.018, 0.01, 0.065),
    ],
    { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
  );
  // Intake vents on the fuselage flanks and cooling louvres on the engine deck.
  pair(builder, [station(0.02, 0.15, 0.03, 0.02, 0.17), station(-0.24, 0.17, 0.03, 0.02, 0.19)], {
    profile: LOFT_PROFILE.box,
    material: panel,
    outlineEdge: 0.2,
  });
  for (const x of [-0.6, -0.54, -0.48]) {
    addLoft(
      builder,
      [station(x, -0.09, 0.012, 0.012, 0.235), station(x, 0.09, 0.012, 0.012, 0.235)],
      { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
    );
  }
  // Twin wing nacelles with crew running-light stripes, bevelled bells and hot nozzle cores.
  pair(
    builder,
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
    builder,
    [station(-0.66, 0.36, 0.018, 0.014, 0.215), station(-0.14, 0.36, 0.018, 0.014, 0.2)],
    { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
  );
  pair(builder, [station(-0.86, 0.36, 0.08, 0.14, 0.04), station(-0.8, 0.36, 0.09, 0.15, 0.04)], {
    profile: LOFT_PROFILE.tube,
    material: metal,
    outlineEdge: 0.6,
  });
  addDome(builder, -0.84, 0.36, 0.035, 0.07, 0.1, 0.06, emissive, 8);
  addDome(builder, -0.84, -0.36, 0.035, 0.07, 0.1, 0.06, emissive, 8);
  // Wingtip pods with forward nav lights.
  pair(
    builder,
    [
      station(-0.66, 0.72, 0.03, 0.05, 0.02),
      station(-0.6, 0.72, 0.045, 0.08, 0.02),
      station(-0.38, 0.72, 0.045, 0.08, 0.02),
      station(-0.3, 0.72, 0.015, 0.04, 0.02),
    ],
    { profile: LOFT_PROFILE.tube, material: metal }
  );
  addDome(builder, -0.34, 0.72, 0.03, 0.03, 0.08, 0.03, beacon, 6, true);
  addDome(builder, -0.34, -0.72, 0.03, 0.03, 0.08, 0.03, beacon, 6, true);
  // Gun barrels along the nose flanks; the muzzles carry a lit tip.
  pair(builder, [station(0.02, 0.2, 0.022, 0.045, 0.09), station(0.3, 0.2, 0.02, 0.04, 0.09)], {
    profile: LOFT_PROFILE.tube,
    material: metal,
    smooth: true,
  });
  addDome(builder, 0.3, 0.2, 0.022, 0.022, 0.12, 0.02, trim, 6);
  addDome(builder, 0.3, -0.2, 0.022, 0.022, 0.12, 0.02, trim, 6);
  // Forward dish: a steel sensor crescent across the nose with a lit front rim.
  addLoft(
    builder,
    [
      station(0.66, -0.17, 0.012, 0.03, 0.09),
      station(0.71, -0.14, 0.04, 0.06, 0.09),
      station(0.76, -0.08, 0.05, 0.075, 0.09),
      station(0.775, 0, 0.05, 0.08, 0.09),
      station(0.76, 0.08, 0.05, 0.075, 0.09),
      station(0.71, 0.14, 0.04, 0.06, 0.09),
      station(0.66, 0.17, 0.012, 0.03, 0.09),
    ],
    { profile: WING_PROFILE, across: FORWARD, material: [metal, metal, metal, trim] }
  );
  // Canopy: dark glass over a lit cockpit, and the crew stripe down the spine behind it.
  addLoft(
    builder,
    [
      station(0.08, 0, 0.05, 0.025, 0.25),
      station(0.2, 0, 0.085, 0.045, 0.255),
      station(0.4, 0, 0.07, 0.04, 0.235),
      station(0.52, 0, 0.03, 0.02, 0.2),
    ],
    { profile: LOFT_PROFILE.tube, material: glass, outlineEdge: 0.3, smooth: true }
  );
  // Canopy frame: a steel bow across the glass.
  addLoft(
    builder,
    [station(0.235, -0.07, 0.008, 0.012, 0.285), station(0.235, 0.07, 0.008, 0.012, 0.285)],
    { profile: LOFT_PROFILE.box, across: FORWARD, material: metal, outlineEdge: 0.1 }
  );
  addLoft(
    builder,
    [
      station(-0.66, 0, 0.018, 0.016, 0.205),
      station(-0.45, 0, 0.018, 0.016, 0.25),
      station(-0.02, 0, 0.018, 0.016, 0.27),
    ],
    { profile: LOFT_PROFILE.box, material: trim, outlineEdge: 0.1 }
  );
  // Cargo bay: four crate cells on the spine behind the cockpit, either side of the crew stripe.
  cargoBay(builder, {
    aft: -0.42,
    fore: -0.1,
    halfWidth: 0.13,
    columns: 2,
    rows: 2,
    base: [0.245, 0.26],
    height: 0.02,
    gap: 0.04,
  });
  // Tail beacon at the end of the spine.
  addDome(builder, -0.7, 0, 0.025, 0.025, 0.215, 0.025, beacon, 6, true);
  // Main engine block and its bell.
  addLoft(builder, [station(-0.86, 0, 0.11, 0.17, 0.03), station(-0.72, 0, 0.13, 0.2, 0.03)], {
    profile: LOFT_PROFILE.tube,
    material: metal,
    outlineEdge: 0.6,
  });
  addDome(builder, -0.84, 0, 0.04, 0.09, 0.1, 0.07, emissive, 8);
}

/** The Hauler's central bay hardware, between the towers. */
function haulerUtility(builder: MeshBuilder, utility: HaulerUtilityId): void {
  if (utility === 'boost_coupling') {
    // Fuel chamber with steel service rails, then a broad flared thrust nozzle.
    addLoft(builder, [station(0.02, 0, 0.3, 0.16, 0.04), station(0.34, 0, 0.3, 0.16, 0.04)], {
      profile: LOFT_PROFILE.box,
      across: ACROSS,
      material: [metal, metal, panel, metal, metal],
    });
    addLoft(
      builder,
      [
        station(0.34, 0, 0.17, 0.13, 0.04),
        station(0.5, 0, 0.18, 0.12, 0.04),
        station(0.78, 0, 0.29, 0.1, 0.03),
        station(0.86, 0, 0.18, 0.06, 0.03),
      ],
      { profile: LOFT_PROFILE.tube, material: metal, outlineEdge: 0.7 }
    );
    addDome(builder, 0.8, 0, 0.05, 0.2, 0.1, 0.03, emissive, 8);
    return;
  }
  if (utility === 'tow_cable') {
    // Winch cage, its drum and a short arm ending in an open clamp.
    addLoft(builder, [station(0.02, 0, 0.33, 0.13, 0.04), station(0.34, 0, 0.33, 0.13, 0.04)], {
      profile: LOFT_PROFILE.box,
      across: ACROSS,
      material: [metal, metal, panel, metal, metal],
    });
    addLoft(builder, [station(0.07, 0, 0.22, 0.11, 0.15), station(0.33, 0, 0.22, 0.11, 0.15)], {
      profile: LOFT_PROFILE.tube,
      across: ACROSS,
      material: metal,
      outlineEdge: 0.4,
    });
    addLoft(builder, [station(0.34, 0, 0.035, 0.07, 0.08), station(0.62, 0, 0.03, 0.06, 0.08)], {
      profile: LOFT_PROFILE.tube,
      material: metal,
    });
    pair(
      builder,
      [
        station(0.6, 0.03, 0.03, 0.06, 0.06),
        station(0.7, 0.14, 0.035, 0.06, 0.05),
        station(0.82, 0.17, 0.03, 0.05, 0.04),
        station(0.9, 0.1, 0.018, 0.04, 0.03),
      ],
      { profile: LOFT_PROFILE.box, material: metal }
    );
    addDome(builder, 0.88, 0, 0.03, 0.05, 0.05, 0.02, trim, 6);
    return;
  }
  // Resource tap: a reinforced extractor housing and a long stepped auger.
  addLoft(
    builder,
    [
      station(0.02, 0, 0.31, 0.15, 0.04),
      station(0.34, 0, 0.31, 0.15, 0.04),
      station(0.4, 0, 0.22, 0.12, 0.04),
    ],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: [metal, metal, panel, metal, metal] }
  );
  addLoft(
    builder,
    [
      station(0.4, 0, 0.2, 0.11, 0.04),
      station(0.55, 0, 0.16, 0.1, 0.04),
      station(0.86, 0, 0.08, 0.07, 0.04),
      station(0.97, 0, 0.01, 0.03, 0.04),
    ],
    { profile: LOFT_PROFILE.ridge, material: [metal, metal, panel, panel] }
  );
  for (const x of [0.5, 0.62, 0.74, 0.85]) {
    addLoft(
      builder,
      [station(x, -0.16, 0.012, 0.03, 0.1), station(x + 0.05, 0.16, 0.012, 0.03, 0.1)],
      {
        profile: LOFT_PROFILE.box,
        material: trim,
        outlineEdge: 0.2,
      }
    );
  }
}

function hauler(builder: MeshBuilder, utility: HaulerUtilityId | null): void {
  // Central hull, tail to bow: a chamfered box with a broad lit deck.
  addLoft(
    builder,
    [
      station(-0.79, 0, 0.3, 0.13),
      station(-0.7, 0, 0.4, 0.19),
      station(-0.2, 0, 0.42, 0.22),
      station(-0.06, 0, 0.3, 0.2),
      station(0.077, 0, 0.12, 0.12),
    ],
    { profile: LOFT_PROFILE.armor, material: [panel, paint, paint, paint, paint, panel] }
  );
  // Recessed cargo deck with lit hatch seams between the crate columns.
  addLoft(builder, [station(-0.64, 0, 0.32, 0.02, 0.22), station(-0.16, 0, 0.32, 0.02, 0.22)], {
    profile: LOFT_PROFILE.box,
    material: panel,
    outlineEdge: 0.3,
  });
  for (const x of [-0.5, -0.4, -0.3]) {
    addLoft(
      builder,
      [station(x, -0.26, 0.008, 0.012, 0.24), station(x, 0.26, 0.008, 0.012, 0.24)],
      {
        profile: LOFT_PROFILE.box,
        material: trim,
        outlineEdge: 0.1,
      }
    );
  }
  // Bridge: a glass band across the bow of the hull, framed by steel mullions.
  addLoft(builder, [station(-0.13, 0, 0.24, 0.04, 0.2), station(-0.03, 0, 0.2, 0.04, 0.19)], {
    profile: LOFT_PROFILE.tube,
    across: ACROSS,
    material: glass,
    outlineEdge: 0.3,
    smooth: true,
  });
  for (const y of [-0.12, 0, 0.12]) {
    addLoft(
      builder,
      [station(-0.135, y, 0.008, 0.012, 0.232), station(-0.025, y, 0.008, 0.012, 0.222)],
      { profile: LOFT_PROFILE.box, material: metal, outlineEdge: 0.1 }
    );
  }
  // Cargo bay: twelve crate cells racked on the deck between the hatch seams.
  cargoBay(builder, {
    aft: -0.6,
    fore: -0.2,
    halfWidth: 0.27,
    columns: 4,
    rows: 3,
    base: [0.24, 0.24],
    height: 0.035,
    gap: 0.024,
  });
  // Twin towers, rear to front, with a steel inner rail and a running-light strip on top.
  pair(
    builder,
    [
      station(-0.42, 0.69, 0.25, 0.19),
      station(-0.02, 0.685, 0.235, 0.22),
      station(0.64, 0.68, 0.225, 0.22),
      station(0.8, 0.645, 0.19, 0.19),
      station(0.898, 0.625, 0.085, 0.11),
    ],
    { profile: LOFT_PROFILE.armor, material: [panel, paint, paint, paint, metal, metal] }
  );
  pair(builder, [station(0.28, 0.55, 0.05, 0.03, 0.2), station(0.74, 0.55, 0.05, 0.03, 0.2)], {
    profile: LOFT_PROFILE.box,
    material: panel,
    outlineEdge: 0.3,
  });
  pair(builder, [station(0.3, 0.55, 0.014, 0.02, 0.23), station(0.72, 0.55, 0.014, 0.02, 0.23)], {
    profile: LOFT_PROFILE.box,
    material: trim,
    outlineEdge: 0.1,
  });
  // Tower plating: crosswise panel lines, a pale hazard bar and lit cabin windows at the bow.
  for (const x of [-0.2, 0.08, 0.6]) {
    pair(builder, [station(x, 0.47, 0.007, 0.008, 0.225), station(x, 0.91, 0.007, 0.008, 0.225)], {
      profile: LOFT_PROFILE.box,
      material: panel,
      outlineEdge: 0.1,
    });
  }
  pair(
    builder,
    [station(0.14, 0.76, 0.035, 0.012, 0.22), station(0.26, 0.76, 0.035, 0.012, 0.222)],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: metal, outlineEdge: 0.1 }
  );
  pair(builder, [station(0.72, 0.6, 0.02, 0.015, 0.205), station(0.72, 0.82, 0.02, 0.015, 0.205)], {
    profile: LOFT_PROFILE.box,
    material: glass,
    outlineEdge: 0.1,
    smooth: true,
  });
  // Two-tone plating: a dark armour plate over each tower's aft deck, and steel
  // hardware (a hatch and a vent box) forward of the hazard bar.
  pair(
    builder,
    [station(-0.36, 0.69, 0.17, 0.012, 0.205), station(-0.04, 0.69, 0.16, 0.012, 0.215)],
    { profile: LOFT_PROFILE.box, across: ACROSS, material: panel, outlineEdge: 0.15 }
  );
  pair(builder, [station(0.36, 0.76, 0.05, 0.03, 0.22), station(0.46, 0.76, 0.05, 0.03, 0.22)], {
    profile: LOFT_PROFILE.box,
    across: ACROSS,
    material: metal,
    outlineEdge: 0.2,
  });
  pair(builder, [station(0.4, 0.6, 0.03, 0.02, 0.22), station(0.5, 0.6, 0.03, 0.02, 0.22)], {
    profile: LOFT_PROFILE.box,
    across: ACROSS,
    material: panel,
    outlineEdge: 0.2,
  });
  // Coolant pipe along each tower's outer flank.
  pair(builder, [station(-0.36, 0.89, 0.018, 0.03, 0.12), station(0.62, 0.88, 0.018, 0.03, 0.12)], {
    profile: LOFT_PROFILE.tube,
    material: metal,
    outlineEdge: 0.4,
    smooth: true,
  });
  // Sponsons: the yoke's wide steel shoulders.
  pair(
    builder,
    [
      station(-0.64, 0.97, 0.06, 0.1),
      station(-0.55, 0.99, 0.13, 0.15),
      station(-0.22, 0.99, 0.13, 0.15),
      station(-0.01, 0.94, 0.06, 0.1),
    ],
    { profile: LOFT_PROFILE.ridge, material: [metal, paint, paint, panel] }
  );
  pair(
    builder,
    [station(-0.55, 0.99, 0.016, 0.012, 0.14), station(-0.22, 0.99, 0.016, 0.012, 0.14)],
    {
      profile: LOFT_PROFILE.box,
      material: trim,
      outlineEdge: 0.1,
    }
  );
  // Engine nacelles with their bells.
  pair(
    builder,
    [
      station(-0.895, 0.86, 0.1, 0.12),
      station(-0.82, 0.86, 0.14, 0.17),
      station(-0.66, 0.86, 0.13, 0.16),
      station(-0.61, 0.84, 0.07, 0.11),
    ],
    { profile: LOFT_PROFILE.tube, material: metal, smooth: true }
  );
  addDome(builder, -0.84, 0.86, 0.07, 0.08, 0.15, 0.04, emissive, 8);
  addDome(builder, -0.84, -0.86, 0.07, 0.08, 0.15, 0.04, emissive, 8);
  // Shoulder and bow beacons.
  addDome(builder, -0.19, 0.86, 0.04, 0.04, 0.15, 0.025, beacon, 6, true);
  addDome(builder, -0.19, -0.86, 0.04, 0.04, 0.15, 0.025, beacon, 6, true);
  addDome(builder, 0.86, 0.68, 0.025, 0.025, 0.12, 0.02, beacon, 6, true);
  addDome(builder, 0.86, -0.68, 0.025, 0.025, 0.12, 0.02, beacon, 6, true);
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
