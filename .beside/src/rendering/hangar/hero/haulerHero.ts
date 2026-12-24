/**
 * The Hauler as a hero model: the cargo yoke play flies (`hullOutlines.ts`),
 * with its two armoured prongs, a raised bridge over an open cargo deck, truss
 * outriggers to the sponsons and a stern plate for the tow rig. Drawn in
 * outline units; `HAULER_SCALE` brings it to the stage's size. The hull
 * mount's sponsons and the three tools in the bay between the prongs live here
 * too, because only this hull carries them.
 */

import type { ShipModuleId } from '../../../../shared/loadout';
import type { HaulerUtilityId } from '../../../../shared-types';
import { landingLeg } from './scoutHero';
import { HERO, type HeroMaterial, type Solid, section, type Vec2, type Vec3 } from './solid';
import { stencilText } from './stencil';

export const HAULER_SCALE = 0.84;

/** Where each module meets the chassis, in outline units. */
export const HAULER_MOUNT = {
  engine: [-0.63, 0.85, 0.13] as Vec3,
  sponson: [-0.3, 0.88, 0.12] as Vec3,
  laser: [0.16, 0.69, 0.285] as Vec3,
  towRig: [-0.79, 0, 0.17] as Vec3,
} as const;

const { paint, ceramic, steel, mech, glass, light, rubber, copper, amber, slate, lamp, foil, hot } =
  HERO;
const FORE: Vec3 = [1, 0, 0];
const PORT: Vec3 = [0, 1, 0];
const UP: Vec3 = [0, 0, 1];

/** Armour over a prong from `x0` to `x1`; the next one leaves a dark gap. */
function prongShell(
  s: Solid,
  x0: number,
  x1: number,
  material: HeroMaterial,
  crown: HeroMaterial
): void {
  const at = (x: number, shrink: number) => {
    const t = Math.max(0, (x - 0.5) / 0.4);
    return section(
      x,
      0.155 - 0.05 * t * t - shrink,
      0.03 + shrink * 0.5,
      0.275 - 0.075 * t - shrink,
      {
        y: 0.69 - 0.045 * t,
        crown: 0.62,
        keel: 0.8,
        waist: 0.42,
        ridge: 0.02,
      }
    );
  };
  s.skin(
    [at(x0, 0.014), at(x0 + 0.012, 0), at((x0 + x1) / 2, 0), at(x1 - 0.012, 0), at(x1, 0.014)],
    (_, side) => (side === 3 || side === 4 ? crown : side === 8 ? mech : material),
    { caps: [mech, mech] }
  );
}

function prong(s: Solid): void {
  s.box([0.2, 0.69, 0.14], [1.26, 0.2, 0.17], mech, { bevel: 0.02 });
  s.box([0.1, 0.69, 0.02], [1.0, 0.2, 0.07], slate, { bevel: 0.02 });
  prongShell(s, -0.46, -0.15, slate, slate);
  prongShell(s, -0.13, 0.27, paint, ceramic);
  prongShell(s, 0.29, 0.52, paint, paint);
  prongShell(s, 0.54, 0.74, ceramic, ceramic);
  prongShell(s, 0.755, 0.86, amber, amber);
  // The bumper: a steel nose block with a lamp cluster.
  s.box([0.885, 0.642, 0.11], [0.05, 0.2, 0.12], steel, { bevel: 0.018 });
  s.hazard([0.8, 0.647, 0.2095], PORT, [0.18, 0, 1], [0.12, 0.05], 5);
  for (const y of [0.59, 0.642, 0.694]) {
    s.turned(
      [0.908, y, 0.118],
      FORE,
      [
        [0, 0.018],
        [0.01, 0.018],
        [0.012, 0.012],
      ],
      mech,
      { sides: 10, caps: [mech, lamp] }
    );
  }
  // Inner grab rail with its lit guide strip: cargo docks between the prongs.
  s.box([0.42, 0.527, 0.12], [0.62, 0.02, 0.075], steel, { bevel: 0.006 });
  s.box([0.42, 0.514, 0.122], [0.56, 0.01, 0.014], light, { bevel: 0.003 });
  for (let k = 0; k < 7; k++) {
    s.box([0.16 + k * 0.087, 0.512, 0.12], [0.02, 0.026, 0.1], mech, { bevel: 0.004 });
  }
  // Outer flank: pipework, louvres, a hatch and the hull number.
  s.pipe(
    [
      [-0.1, 0.846, 0.05],
      [0.12, 0.852, 0.046],
      [0.4, 0.85, 0.05],
      [0.62, 0.818, 0.056],
    ],
    0.012,
    copper
  );
  s.pipe(
    [
      [-0.1, 0.84, 0.024],
      [0.2, 0.844, 0.02],
      [0.56, 0.822, 0.028],
    ],
    0.009,
    rubber
  );
  for (const x of [0, 0.18, 0.36, 0.54]) {
    s.box([x, 0.84, 0.036], [0.02, 0.036, 0.058], steel, { bevel: 0.004 });
  }
  s.vent([0.405, 0.846, 0.135], FORE, PORT, [0.13, 0.05], 8);
  stencilText(s, 'GR-24', [0.22, 0.8465, 0.165], [-1, 0, 0], PORT, 0.05);
  // Crown: running light, hatch, tie-down cleats.
  s.box([0.41, 0.755, 0.274], [0.17, 0.014, 0.012], light, { bevel: 0.003 });
  s.hatch([0.41, 0.68, 0.279], FORE, UP, [0.12, 0.07], ceramic);
  s.hatch([-0.3, 0.69, 0.281], FORE, UP, [0.16, 0.09], paint);
  s.vent([0.64, 0.675, 0.262], FORE, [0.18, 0, 1], [0.12, 0.09], 7);
  for (const x of [0.0, 0.31]) {
    s.ring([x, 0.6, 0.272], FORE, 0.02, 0.0055, steel, { segments: 10 });
  }
  // Gun cradle.
  s.box([0.16, 0.69, 0.279], [0.16, 0.13, 0.02], mech, { bevel: 0.006 });
  s.bolts([0.1, 0.742, 0.289], [0.22, 0.742, 0.289], UP, 4, 0.008);
  s.bolts([0.1, 0.638, 0.289], [0.22, 0.638, 0.289], UP, 4, 0.008);
}

/** Truss outrigger from the centre hull to the prong and sponson shoe. */
function outrigger(s: Solid): void {
  for (const x of [-0.18, -0.42]) {
    s.truss([x, 0.36, 0.13], [x, 0.56, 0.14], 0.045, 3, 0.011, steel);
  }
  s.pipe(
    [
      [-0.3, 0.38, 0.2],
      [-0.3, 0.47, 0.235],
      [-0.3, 0.58, 0.2],
    ],
    0.017,
    rubber,
    8
  );
  s.pipe(
    [
      [-0.35, 0.38, 0.2],
      [-0.35, 0.47, 0.228],
      [-0.35, 0.58, 0.2],
    ],
    0.012,
    copper,
    8
  );
  // Sponson shoe: a bolted rail with two bored sockets.
  s.box([-0.3, 0.845, 0.12], [0.44, 0.05, 0.13], mech, { bevel: 0.014 });
  for (const x of [-0.42, -0.18]) {
    s.turned(
      [x, 0.868, 0.12],
      PORT,
      [
        [0, 0.036],
        [0.012, 0.036],
        [0.012, 0.022],
        [0.001, 0.022],
      ],
      (band) => (band < 2 ? steel : rubber),
      { sides: 14, caps: [steel, rubber] }
    );
  }
  s.bolts([-0.48, 0.87, 0.165], [-0.12, 0.87, 0.165], PORT, 7, 0.008);
  s.bolts([-0.48, 0.87, 0.075], [-0.12, 0.87, 0.075], PORT, 7, 0.008);
  // Engine bulkhead at the back of the prong.
  s.box([-0.53, 0.8, 0.13], [0.16, 0.2, 0.2], slate, { bevel: 0.03 });
  s.turned(
    [-0.605, 0.85, 0.13],
    [-1, 0, 0],
    [
      [0, 0.125],
      [0.016, 0.125],
      [0.022, 0.115],
      [0.022, 0.085],
      [0.002, 0.075],
    ],
    (band) => (band < 3 ? steel : rubber),
    { sides: 20, caps: [mech, rubber] }
  );
  s.boltRing([-0.626, 0.85, 0.13], [-1, 0, 0], 0.1, 12, 0.008, mech);
  s.greeble([-0.53, 0.79, 0.23], FORE, UP, [0.12, 0.14], 6, 51, 0.03);
}

function bridge(s: Solid): void {
  // A raised cab: armoured cheeks, a wrap of framed panes and a brow with lamps.
  s.skin(
    [
      section(-0.27, 0.2, 0.18, 0.3, { crown: 0.7, keel: 1, ridge: 0 }),
      section(-0.24, 0.22, 0.18, 0.335, { crown: 0.7, keel: 1, ridge: 0 }),
      section(-0.1, 0.215, 0.18, 0.345, { crown: 0.7, keel: 1, ridge: 0 }),
      section(-0.075, 0.2, 0.18, 0.335, { crown: 0.7, keel: 1, ridge: 0 }),
    ],
    (_, side) => (side === 3 || side === 4 ? ceramic : paint),
    { caps: [mech, mech] }
  );
  s.skin(
    [
      section(-0.09, 0.19, 0.19, 0.33, { crown: 0.68, keel: 1, waist: 0.4, ridge: 0 }),
      section(0.03, 0.155, 0.17, 0.265, { crown: 0.66, keel: 1, waist: 0.4, ridge: 0 }),
      section(0.085, 0.115, 0.155, 0.185, { crown: 0.7, keel: 1, waist: 0.4, ridge: 0 }),
    ],
    glass
  );
  const frame = (x: number, half: number, z0: number, z1: number, grow: number) =>
    section(x, half + grow, z0 - grow, z1 + grow, { crown: 0.68, keel: 1, waist: 0.4, ridge: 0 });
  for (const [x, half, z1] of [
    [-0.082, 0.189, 0.3275],
    [0.028, 0.156, 0.267],
  ] as const) {
    s.skin(
      [
        frame(x - 0.01, half, 0.18, z1, 0.002),
        frame(x - 0.007, half, 0.18, z1, 0.008),
        frame(x + 0.007, half, 0.18, z1, 0.008),
        frame(x + 0.01, half, 0.18, z1, 0.002),
      ],
      steel
    );
  }
  for (const y of [-0.62, -0.21, 0.21, 0.62]) {
    s.pipe(
      [
        [-0.082, y * 0.2, 0.331],
        [0.028, y * 0.165, 0.27],
        [0.086, y * 0.125, 0.188],
      ],
      0.006,
      steel,
      6,
      3
    );
  }
  s.box([-0.09, 0, 0.352], [0.03, 0.27, 0.022], mech, { bevel: 0.006 });
  for (const y of [-0.1, -0.035, 0.035, 0.1]) {
    s.turned(
      [-0.074, y, 0.353],
      FORE,
      [
        [0, 0.013],
        [0.008, 0.013],
      ],
      lamp,
      { sides: 10 }
    );
  }
  s.hatch([-0.18, 0, 0.3415], PORT, UP, [0.12, 0.07], amber);
  s.rod([-0.24, 0.12, 0.31], [-0.29, 0.13, 0.52], 0.005, steel, 6);
  s.turned(
    [-0.29, 0.13, 0.515],
    UP,
    [
      [0, 0.009],
      [0.014, 0.007],
    ],
    lamp,
    { sides: 6 }
  );
  s.turned(
    [-0.215, -0.12, 0.31],
    UP,
    [
      [0, 0.045],
      [0.016, 0.05],
      [0.032, 0.036],
      [0.042, 0.01],
    ],
    ceramic,
    { sides: 14 }
  );
  s.pair(() => {
    s.vent([-0.17, 0.2215, 0.255], FORE, PORT, [0.09, 0.05], 6);
    s.box([-0.02, 0.18, 0.165], [0.16, 0.05, 0.04], slate, { bevel: 0.01 });
  });
}

/** The open deck behind the bridge: ribs, tie rails and three strapped containers. */
function cargoDeck(s: Solid): void {
  s.box([-0.5, 0, 0.185], [0.42, 0.56, 0.03], mech, { bevel: 0.006 });
  s.pair(() => {
    s.box([-0.5, 0.29, 0.225], [0.44, 0.03, 0.08], paint, { bevel: 0.008 });
    s.hazard([-0.5, 0.29, 0.2655], FORE, UP, [0.36, 0.022], 14);
    s.bolts([-0.68, 0.3055, 0.24], [-0.32, 0.3055, 0.24], PORT, 8, 0.0065);
  });
  for (const [k, y] of [-0.182, 0, 0.182].entries()) {
    const body = ([slate, ceramic, slate] as const)[k] as HeroMaterial;
    s.box([-0.5, y, 0.262], [0.36, 0.158, 0.125], body, { bevel: 0.012 });
    for (const x of [-0.62, -0.5, -0.38]) {
      s.box([x, y, 0.263], [0.022, 0.164, 0.13], steel, { bevel: 0.004 });
    }
    s.mark([-0.56, y, 0.3255], FORE, UP, [0.07, 0.07], k === 1 ? amber : paint);
    s.box([-0.44, y, 0.326], [0.05, 0.03, 0.008], light, { bevel: 0.002 });
  }
}

export function haulerCore(s: Solid): void {
  // Centre hull: chassis, lower tray, armoured flanks round the deck.
  s.skin(
    [
      section(-0.77, 0.26, -0.02, 0.16, { crown: 0.94, keel: 0.8 }),
      section(-0.7, 0.33, -0.05, 0.19, { crown: 0.94, keel: 0.8 }),
      section(-0.16, 0.34, -0.05, 0.19, { crown: 0.94, keel: 0.8 }),
      section(0.0, 0.24, -0.03, 0.17, { crown: 0.94, keel: 0.8 }),
      section(0.08, 0.14, 0.0, 0.13, { crown: 0.94, keel: 0.8 }),
    ],
    mech
  );
  s.skin(
    [
      section(-0.68, 0.2, -0.105, -0.02, { crown: 1, keel: 0.8 }),
      section(-0.6, 0.27, -0.12, -0.02, { crown: 1, keel: 0.8 }),
      section(-0.14, 0.26, -0.12, -0.02, { crown: 1, keel: 0.8 }),
      section(0.02, 0.14, -0.07, -0.01, { crown: 1, keel: 0.8 }),
    ],
    slate
  );
  s.pair(() => {
    for (const [x0, x1, material] of [
      [-0.72, -0.53, paint],
      [-0.515, -0.31, ceramic],
      [-0.295, -0.12, paint],
    ] as const) {
      s.plate(
        [
          [x0, 0.0],
          [x0 + 0.02, 0.17],
          [x1 - 0.02, 0.17],
          [x1, 0.0],
        ],
        'xz',
        0.325,
        0.362,
        material,
        { bevel: 0.012 }
      );
    }
    s.plate(
      [
        [-0.1, 0.33],
        [0.05, 0.175],
        [0.08, 0.16],
        [-0.02, 0.17],
        [-0.1, 0.22],
      ],
      'xy',
      0.02,
      0.165,
      paint,
      { bevel: 0.012 }
    );
    s.vent([-0.63, 0.3625, 0.085], FORE, PORT, [0.11, 0.07], 7);
    s.hatch([-0.21, 0.3625, 0.085], FORE, PORT, [0.09, 0.07], slate);
    prong(s);
    outrigger(s);
    s.greeble([-0.05, 0.4, 0.12], FORE, UP, [0.2, 0.1], 8, 77, 0.04);
    s.box([-0.04, 0.44, 0.1], [0.22, 0.24, 0.06], mech, { bevel: 0.012 });
  });
  stencilText(s, 'GR-24', [-0.31, -0.3625, 0.12], FORE, [0, -1, 0], 0.045, rubber);
  cargoDeck(s);
  bridge(s);
  // Tool bay between the prongs, and the stern plate the tow rig bolts to.
  s.box([0.11, 0, 0.075], [0.06, 0.32, 0.12], steel, { bevel: 0.012 });
  s.bolts([0.14, -0.13, 0.115], [0.14, 0.13, 0.115], FORE, 6, 0.008, mech);
  s.bolts([0.14, -0.13, 0.035], [0.14, 0.13, 0.035], FORE, 6, 0.008, mech);
  s.box([-0.775, 0, 0.16], [0.03, 0.56, 0.17], slate, { bevel: 0.01 });
  s.pair(() => {
    for (const y of [0.1, 0.2]) {
      s.turned(
        [-0.785, y, 0.17],
        [-1, 0, 0],
        [
          [0, 0.026],
          [0.009, 0.026],
          [0.009, 0.016],
          [0.001, 0.016],
        ],
        (band) => (band < 2 ? steel : rubber),
        { sides: 12, caps: [steel, rubber] }
      );
    }
    s.turned(
      [-0.785, 0.25, 0.12],
      [-1, 0, 0],
      [
        [0, 0.015],
        [0.012, 0.015],
      ],
      lamp,
      { sides: 10 }
    );
    s.rod([-0.785, 0.25, 0.2], [-0.8, 0.25, 0.2], 0.012, copper);
  });
}

/** The Hauler's four legs, down on the deck at `floor`. */
export function haulerGear(s: Solid, floor: number): void {
  s.pair(() => {
    landingLeg(s, [0.44, 0.69, -0.02], [0.48, 0.72], floor, 1.35);
    landingLeg(s, [-0.44, 0.6, 0.0], [-0.48, 0.66], floor, 1.35);
  });
}

/** The port sponson with `id` fitted, in outline units about its shoe. */
export function haulerSponson(s: Solid, id: ShipModuleId): void {
  s.box([0, 0.004, 0], [0.4, 0.024, 0.12], steel, { bevel: 0.008 });
  for (const x of [-0.12, 0.12]) {
    s.rod([x, -0.05, 0], [x, 0.0, 0], 0.017, copper);
  }
  if (id === 'frame-bastion') {
    bastionSponson(s);
  } else if (id === 'frame-gossamer') {
    gossamerSponson(s);
  } else {
    surveySponson(s);
  }
}

/** A plated pod with an inspection walkway and a lit gutter. */
function surveySponson(s: Solid): void {
  const ring = (x: number, half: number, z0: number, z1: number) =>
    section(x, half, z0, z1, { y: 0.115, crown: 0.5, keel: 0.6, waist: 0.45, ridge: 0 });
  s.skin(
    [
      ring(-0.3, 0.05, -0.05, 0.05),
      ring(-0.24, 0.088, -0.09, 0.088),
      ring(-0.085, 0.098, -0.1, 0.1),
      ring(-0.072, 0.09, -0.09, 0.09),
    ],
    (_, side) => (side === 3 || side === 4 ? ceramic : paint),
    { caps: [mech, mech] }
  );
  s.skin(
    [
      ring(-0.06, 0.09, -0.09, 0.09),
      ring(-0.047, 0.1, -0.1, 0.102),
      ring(0.14, 0.094, -0.094, 0.094),
      ring(0.153, 0.084, -0.084, 0.084),
    ],
    (_, side) => (side === 3 || side === 4 ? paint : ceramic),
    { caps: [mech, mech] }
  );
  s.skin(
    [
      ring(0.165, 0.084, -0.084, 0.084),
      ring(0.175, 0.09, -0.09, 0.088),
      ring(0.26, 0.066, -0.066, 0.05),
      ring(0.32, 0.025, -0.03, 0.0),
    ],
    paint,
    { caps: [mech, light] }
  );
  s.vent([0.045, 0.115, 0.099], FORE, UP, [0.12, 0.07], 7);
  s.hatch([-0.16, 0.115, 0.0985], FORE, UP, [0.09, 0.06], slate);
  s.hazard([0.05, 0.2125, -0.01], FORE, PORT, [0.13, 0.03], 7);
  s.pipe(
    [
      [-0.24, 0.21, 0.03],
      [-0.1, 0.223, 0.034],
      [0.16, 0.216, 0.03],
    ],
    0.007,
    light,
    6
  );
  s.pipe(
    [
      [-0.24, 0.2, -0.06],
      [0, 0.206, -0.07],
      [0.18, 0.196, -0.06],
    ],
    0.011,
    copper
  );
  s.box([-0.3, 0.115, 0], [0.03, 0.06, 0.06], steel, { bevel: 0.01 });
}

/**
 * An armoured pod: a ribbed chassis with its rams and louvres showing under three stacked slabs,
 * a split side skirt on stand-offs, and a ribbed ram wedge behind a bar on the bow.
 */
function bastionSponson(s: Solid): void {
  s.box([-0.03, 0.09, -0.012], [0.5, 0.12, 0.14], rubber, { bevel: 0.01 });
  for (const z of [-0.105, 0.075]) {
    s.box([-0.02, 0.1, z], [0.56, 0.2, 0.022], slate, { bevel: 0.006 });
    s.rod([-0.3, 0.205, z], [0.25, 0.205, z], 0.009, steel);
  }
  for (const x of [-0.27, -0.15, -0.03, 0.09, 0.21]) {
    s.box([x, 0.1, -0.014], [0.018, 0.208, 0.18], mech, { bevel: 0.004 });
    s.bolts([x, 0.205, 0.045], [x, 0.205, -0.07], PORT, 2, 0.008, steel);
  }
  // Under the skirt's lower edge and at the stern: louvres, jacks and coolant.
  s.vent([-0.09, 0.156, -0.014], FORE, PORT, [0.1, 0.1], 7);
  s.vent([0.15, 0.156, -0.014], FORE, PORT, [0.1, 0.1], 7);
  for (const z of [0.03, -0.05]) {
    s.rod([-0.295, 0.05, z], [-0.35, 0.05, z], 0.017, amber);
    s.rod([-0.345, 0.05, z], [-0.38, 0.05, z], 0.011, steel);
    s.ring([-0.35, 0.05, z], FORE, 0.018, 0.004, mech);
  }
  s.greeble([-0.284, 0.14, -0.014], PORT, [-1, 0, 0], [0.09, 0.14], 9, 57, 0.034);
  for (const [k, x] of [-0.2, -0.02, 0.16].entries()) {
    const top = 0.128 + (k % 2) * 0.012;
    const material = k % 2 === 0 ? ceramic : paint;
    s.box([x, 0.095, 0.096], [0.172, 0.214, 0.024], mech, { bevel: 0.005 });
    s.box([x, 0.095, top - 0.012], [0.156, 0.198, 0.044], material, { bevel: 0.013 });
    s.box([x, 0.095, top + 0.01], [0.09, 0.12, 0.01], material, { bevel: 0.004 });
    for (const [dx, dy] of [
      [-0.058, -0.078],
      [0.058, -0.078],
      [0.058, 0.078],
      [-0.058, 0.078],
    ] as const) {
      const at: Vec3 = [x + dx, 0.095 + dy, top + 0.008];
      s.bolts(at, at, UP, 1, 0.0085, mech);
    }
    s.pipe(
      [
        [x - 0.022, 0.095, top + 0.014],
        [x - 0.018, 0.095, top + 0.03],
        [x + 0.018, 0.095, top + 0.03],
        [x + 0.022, 0.095, top + 0.014],
      ],
      0.0045,
      steel,
      7
    );
  }
  bastionPodSkirt(s);
  bastionPodRam(s);
}

/** Three slabs hung off the pod's flank, with daylight and brackets behind them. */
function bastionPodSkirt(s: Solid): void {
  const leaves: readonly (readonly [readonly Vec2[], HeroMaterial])[] = [
    [
      [
        [-0.325, -0.01],
        [-0.285, 0.125],
        [-0.135, 0.132],
        [-0.135, -0.12],
        [-0.27, -0.12],
      ],
      ceramic,
    ],
    [
      [
        [-0.122, 0.133],
        [0.058, 0.142],
        [0.058, -0.12],
        [-0.122, -0.12],
      ],
      paint,
    ],
    [
      [
        [0.071, 0.143],
        [0.2, 0.148],
        [0.295, 0.05],
        [0.255, -0.112],
        [0.071, -0.118],
      ],
      ceramic,
    ],
  ];
  for (const x of [-0.22, -0.03, 0.15]) {
    for (const z of [0.06, -0.075]) {
      s.box([x, 0.22, z], [0.034, 0.04, 0.026], mech, { bevel: 0.005 });
    }
  }
  for (const [outline, material] of leaves) {
    s.plate(outline, 'xz', 0.236, 0.268, material, { bevel: 0.01 });
    const cx = outline.reduce((sum, p) => sum + p[0], 0) / outline.length;
    const cz = outline.reduce((sum, p) => sum + p[1], 0) / outline.length;
    const near = (share: number) =>
      outline.map(([x, z]): Vec2 => [x + (cx - x) * share, z + (cz - z) * share]);
    s.plate(near(0.36), 'xz', 0.267, 0.276, material, { bevel: 0.004 });
    for (const [x, z] of near(0.2)) {
      s.bolts([x, 0.268, z], [x, 0.268, z], PORT, 1, 0.0075, mech);
    }
  }
  s.mark([-0.032, 0.2768, 0.03], FORE, PORT, [0.1, 0.018], light);
  s.vent([-0.032, 0.2765, -0.03], FORE, PORT, [0.09, 0.05], 7);
  s.hazard([-0.032, 0.2695, -0.1], FORE, PORT, [0.15, 0.022], 7);
}

/** The bow: armour bricks stepping down to a ram bar on struts. */
function bastionPodRam(s: Solid): void {
  s.box([0.265, 0.1, -0.008], [0.03, 0.2, 0.19], steel, { bevel: 0.008 });
  for (const [k, y] of [0.035, 0.1, 0.165].entries()) {
    s.box([0.318, y, 0.0], [0.09, 0.058, 0.15], k === 1 ? paint : ceramic, {
      bevel: 0.012,
      taper: [0.62, 0.9],
      shift: [-0.016, 0],
    });
    s.bolts([0.362, y - 0.014, -0.03], [0.362, y + 0.014, -0.03], FORE, 2, 0.008, mech);
    s.box([0.392, y, -0.02], [0.07, 0.024, 0.03], mech, { bevel: 0.006 });
  }
  s.hazard([0.3, 0.1, 0.0765], PORT, UP, [0.17, 0.03], 6);
  s.rod([0.43, -0.01, -0.02], [0.43, 0.21, -0.02], 0.026, steel);
  for (const y of [0.022, 0.1, 0.178]) {
    s.ring([0.43, y, -0.02], PORT, 0.027, 0.006, amber);
  }
}

/** A bare space frame with foil blankets and a long fuel sphere cage. */
function gossamerSponson(s: Solid): void {
  const nodes = [-0.28, -0.14, 0, 0.14, 0.28];
  const chord = (x: number, k: number): Vec3 => {
    const pinch = 1 - 0.75 * (Math.abs(x) / 0.28) ** 3;
    return (
      [
        [x, 0.02 + 0.02 * (1 - pinch), 0.085 * pinch],
        [x, 0.21 * pinch + 0.05 * (1 - pinch), 0.055 * pinch],
        [x, 0.21 * pinch + 0.05 * (1 - pinch), -0.06 * pinch],
        [x, 0.02 + 0.02 * (1 - pinch), -0.085 * pinch],
      ] as const
    )[k] as Vec3;
  };
  for (const [i, x] of nodes.entries()) {
    for (let k = 0; k < 4; k++) {
      s.rod(chord(x, k), chord(x, (k + 1) % 4), 0.0075, i % 2 === 0 ? steel : ceramic, 7);
      const next = nodes[i + 1];
      if (next !== undefined) {
        s.rod(chord(x, k), chord(next, k), 0.0095, ceramic, 8);
        s.rod(chord(x, k), chord(next, (k + 1) % 4), 0.0045, steel, 5);
      }
    }
  }
  for (const [x, r, material] of [
    [-0.15, 0.058, foil],
    [0.0, 0.066, foil],
    [0.15, 0.058, foil],
  ] as const) {
    s.turned(
      [x - r, 0.115, 0],
      FORE,
      [
        [0, r * 0.3],
        [r * 0.3, r * 0.75],
        [r * 0.7, r * 0.96],
        [r, r],
        [r * 1.3, r * 0.96],
        [r * 1.7, r * 0.75],
        [r * 2, r * 0.3],
      ],
      material,
      { sides: 14 }
    );
    s.ring([x, 0.115, 0], FORE, r + 0.003, 0.005, amber, { segments: 16 });
  }
  s.rod([-0.28, 0.05, 0], [0.28, 0.05, 0], 0.009, copper);
  s.rod(chord(-0.14, 1), chord(0.14, 1), 0.012, light, 6);
  s.rod([0.28, 0.05, 0], [0.42, 0.07, 0.03], 0.0055, steel, 6);
  s.turned(
    [0.415, 0.069, 0.029],
    [0.95, 0.14, 0.2],
    [
      [0, 0.011],
      [0.02, 0.005],
    ],
    light,
    { sides: 8 }
  );
}

/** The tool in the bay between the prongs, in outline units. */
export function haulerTool(s: Solid, id: HaulerUtilityId): void {
  s.box([0.16, 0, 0.075], [0.036, 0.34, 0.15], steel, { bevel: 0.01 });
  s.bolts([0.178, -0.14, 0.13], [0.178, 0.14, 0.13], FORE, 5, 0.008, mech);
  if (id === 'boost_coupling') {
    boostCoupling(s);
  } else if (id === 'tow_cable') {
    towCable(s);
  } else {
    resourceTap(s);
  }
}

/** Two foil-wrapped boost tanks yoked to a docking collar. */
function boostCoupling(s: Solid): void {
  s.pair(() => {
    s.turned(
      [0.18, 0.115, 0.085],
      FORE,
      [
        [0, 0.05],
        [0.03, 0.085],
        [0.3, 0.085],
        [0.34, 0.05],
      ],
      foil,
      { sides: 18 }
    );
    for (const x of [0.24, 0.35, 0.46]) {
      s.ring([x, 0.115, 0.085], FORE, 0.088, 0.008, mech, { segments: 18 });
    }
    s.pipe(
      [
        [0.52, 0.115, 0.085],
        [0.58, 0.1, 0.1],
        [0.62, 0.06, 0.09],
      ],
      0.018,
      copper,
      8
    );
    s.rod([0.2, 0.2, 0.05], [0.66, 0.115, 0.05], 0.013, steel);
  });
  s.box([0.36, 0, 0.17], [0.3, 0.07, 0.05], paint, { bevel: 0.012 });
  s.vent([0.36, 0, 0.1955], FORE, UP, [0.2, 0.05], 10);
  s.turned(
    [0.6, 0, 0.085],
    FORE,
    [
      [0, 0.07],
      [0.03, 0.1],
      [0.09, 0.15],
      [0.16, 0.18],
      [0.175, 0.18],
      [0.175, 0.16],
      [0.1, 0.12],
      [0.05, 0.06],
    ],
    (band) => (band < 3 ? paint : band < 5 ? steel : mech),
    { sides: 20, caps: [mech, hot] }
  );
  for (let k = 0; k < 6; k++) {
    const angle = ((k + 0.5) / 6) * Math.PI * 2;
    s.within({ at: [0.755, 0, 0.085], turn: [0, 0, (angle * 180) / Math.PI] }, () => {
      s.box([0.0, 0, 0.185], [0.07, 0.036, 0.022], amber, { bevel: 0.005 });
      s.box([0.045, 0, 0.176], [0.03, 0.026, 0.026], steel, { bevel: 0.004 });
    });
  }
}

/** A winch drum in a cage, a braced arm and a two-finger clamp. */
function towCable(s: Solid): void {
  s.pair(() => {
    s.plate(
      [
        [0.18, 0.0],
        [0.18, 0.15],
        [0.26, 0.2],
        [0.38, 0.2],
        [0.44, 0.1],
        [0.4, 0.0],
      ],
      'xz',
      0.17,
      0.19,
      paint,
      { bevel: 0.006, edge: steel }
    );
    s.bolts([0.31, 0.19, 0.1], [0.31, 0.19, 0.1], PORT, 1, 0.03);
    s.boltRing([0.31, 0.19, 0.1], PORT, 0.05, 6, 0.008, amber);
  });
  s.turned(
    [0.31, -0.165, 0.1],
    PORT,
    [
      [0, 0.085],
      [0.015, 0.085],
      [0.016, 0.05],
      ...Array.from(
        { length: 11 },
        (_, k) =>
          [
            [0.02 + k * 0.026, 0.05],
            [0.033 + k * 0.026, 0.064],
          ] as Vec2[]
      ).flat(),
      [0.314, 0.05],
      [0.315, 0.085],
      [0.33, 0.085],
    ],
    (band) => (band < 3 || band > 23 ? steel : copper),
    { sides: 18 }
  );
  s.box([0.32, 0, 0.206], [0.1, 0.36, 0.02], ceramic, { bevel: 0.006 });
  s.truss([0.4, 0, 0.08], [0.66, 0, 0.08], 0.034, 4, 0.0085, steel);
  s.turned(
    [0.65, 0, 0.08],
    FORE,
    [
      [0, 0.05],
      [0.03, 0.062],
      [0.06, 0.05],
    ],
    amber,
    { sides: 12 }
  );
  s.pair(() => {
    s.plate(
      [
        [0.67, 0.025],
        [0.72, 0.14],
        [0.83, 0.18],
        [0.94, 0.12],
        [0.93, 0.085],
        [0.84, 0.13],
        [0.76, 0.1],
        [0.72, 0.01],
      ],
      'xy',
      0.06,
      0.1,
      steel,
      { bevel: 0.008 }
    );
    s.rod([0.655, 0.085, 0.08], [0.78, 0.145, 0.08], 0.013, mech);
    s.box([0.925, 0.1, 0.08], [0.05, 0.03, 0.056], light, { bevel: 0.008 });
  });
}

/** A drill head: a geared motor, a stepped auger with carbide flights and a coolant jacket. */
function resourceTap(s: Solid): void {
  s.box([0.27, 0, 0.09], [0.19, 0.3, 0.17], ceramic, { bevel: 0.024 });
  s.vent([0.27, 0, 0.1755], PORT, UP, [0.2, 0.11], 9);
  s.pair(() => {
    s.turned(
      [0.2, 0.185, 0.08],
      FORE,
      [
        [0, 0.03],
        [0.02, 0.045],
        [0.18, 0.045],
        [0.2, 0.03],
      ],
      paint,
      { sides: 14 }
    );
    s.pipe(
      [
        [0.4, 0.185, 0.08],
        [0.46, 0.17, 0.1],
        [0.47, 0.1, 0.1],
      ],
      0.013,
      rubber,
      8
    );
  });
  s.turned(
    [0.36, 0, 0.09],
    FORE,
    [
      [0, 0.115],
      [0.02, 0.125],
      [0.06, 0.125],
      [0.09, 0.1],
    ],
    amber,
    { sides: 18 }
  );
  s.boltRing([0.45, 0, 0.09], FORE, 0.085, 8, 0.01, mech);
  s.turned(
    [0.44, 0, 0.09],
    FORE,
    [
      [0, 0.07],
      [0.12, 0.066],
      [0.3, 0.046],
      [0.44, 0.026],
      [0.52, 0.003],
    ],
    steel,
    { sides: 14 }
  );
  // The flights: a helix of cutting plates winding down to the tip.
  const flights = 34;
  for (let k = 0; k < flights; k++) {
    const t = k / flights;
    const reach = 0.125 * (1 - t) + 0.02;
    s.within({ at: [0.47 + t * 0.44, 0, 0.09], turn: [0, 0, k * 38] }, () => {
      s.box(
        [0, 0, reach * 0.62],
        [0.018, reach * 0.62, reach * 0.7],
        k % 3 === 0 ? copper : steel,
        { bevel: 0.004 }
      );
    });
  }
}
