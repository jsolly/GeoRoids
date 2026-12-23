/**
 * The fifteen loadout modules as hardware. Each one is drawn in its own mount
 * frame (the origin on the mounting face, +x forward, +z up) at the Scout's
 * scale, so both hulls and the compare cards show the same machine; the hulls
 * place it. Every choice in a slot has its own silhouette, not a recolor: that
 * outline is what a pilot reads on a card, in the exploded view and in flight.
 */

import type { ShipModuleId } from '../../../../shared/loadout';
import { HERO, type HeroMaterial, type Solid, section, type Vec3 } from './solid';

const {
  paint,
  ceramic,
  steel,
  mech,
  glass,
  hot,
  light,
  rubber,
  copper,
  amber,
  slate,
  foil,
  heat,
  bore,
  carbon,
} = HERO;

const AFT: Vec3 = [-1, 0, 0];
const FORE: Vec3 = [1, 0, 0];
const UP: Vec3 = [0, 0, 1];

/**
 * A thrust bell: a contoured skin stained by heat from its neck to its lip, hoops round it, a
 * rolled lip, and a scorched bore down to an injector plate with its ring of burning ports.
 */
function bell(
  s: Solid,
  x: number,
  throat: number,
  mouth: number,
  length: number,
  options: { sides?: number; wall?: number; ribs?: number; neck?: HeroMaterial } = {}
): void {
  const sides = options.sides ?? 48;
  const wall = options.wall ?? 0.006;
  const steps = 14;
  const flare = (t: number) => throat + (mouth - throat) * t ** 0.62;
  const outer = Array.from({ length: steps + 1 }, (_, k): readonly [number, number] => {
    const t = k / steps;
    return [t * length, flare(t)];
  });
  s.turned([x, 0, 0], AFT, outer, heat, {
    sides,
    caps: [mech, null],
    tone: (band) => (band + 0.5) / steps,
  });
  // The lip is rolled over a bead of bright steel.
  s.ring([x - length, 0, 0], AFT, mouth - wall * 0.5, wall * 0.75, steel, { segments: sides });
  const inner = [...outer].reverse().map(([a, r]) => [a, Math.max(0.004, r - wall)] as const);
  s.turned([x, 0, 0], AFT, inner, bore, {
    sides,
    caps: [null, null],
    tone: (band) => (band + 0.5) / steps,
  });
  const plate = Math.max(0.004, throat - wall);
  const face: Vec3 = [x - length * 0.05, 0, 0];
  s.turned(
    face,
    AFT,
    [
      [0, plate],
      [0.002, plate * 0.94],
    ],
    mech,
    { sides: 24, caps: [null, mech] }
  );
  // A pintle in the middle, and the ports round it, each a small fire of its own.
  s.turned(
    face,
    AFT,
    [
      [0, plate * 0.34],
      [plate * 0.35, plate * 0.3],
      [plate * 0.62, plate * 0.12],
      [plate * 0.68, 0.0015],
    ],
    steel,
    { sides: 20 }
  );
  const ports = 10;
  for (let k = 0; k < ports; k++) {
    const angle = (k / ports) * Math.PI * 2;
    s.turned(
      [face[0] - 0.0015, Math.cos(angle) * plate * 0.66, Math.sin(angle) * plate * 0.66],
      AFT,
      [
        [0, plate * 0.14],
        [plate * 0.05, plate * 0.14],
      ],
      hot,
      { sides: 12 }
    );
  }
  const ribs = options.ribs ?? 0;
  for (let k = 0; k < ribs; k++) {
    const t = 0.2 + (k / Math.max(1, ribs)) * 0.72;
    s.ring([x - t * length, 0, 0], AFT, flare(t) + 0.0012, 0.0034, steel, { segments: sides, sides: 8 });
  }
  // Cooling tubes run down the skin between the hoops.
  const tubes = Math.round(sides / 4);
  for (let k = 0; k < tubes; k++) {
    const angle = ((k + 0.5) / tubes) * Math.PI * 2;
    const at = (t: number): Vec3 => [
      x - t * length,
      Math.cos(angle) * (flare(t) + 0.0006),
      Math.sin(angle) * (flare(t) + 0.0006),
    ];
    s.pipe([at(0.02), at(0.12), at(0.3), at(0.52)], 0.0022, options.neck ?? copper, 6, 3);
  }
}

function mountRing(s: Solid, radius: number): void {
  s.turned(
    [0, 0, 0],
    AFT,
    [
      [0, radius],
      [0.014, radius],
      [0.02, radius * 0.92],
    ],
    steel,
    { sides: 40 }
  );
  s.boltRing([-0.014, 0, 0], AFT, radius * 0.84, 10, radius * 0.07, mech);
  // Guide pins on the mounting face: they slide into the hull's umbilical ports.
  for (const [y, z] of [
    [0.7, 0.6],
    [-0.7, 0.6],
    [0.72, -0.58],
    [-0.72, -0.58],
  ] as const) {
    s.rod([0.05, y * radius, z * radius], [0, y * radius, z * radius], radius * 0.08, copper, 8);
  }
}

/** Kestrel: one clean bell on a gimbal, with its turbopumps and feed lines wrapped round the neck. */
function kestrel(s: Solid): void {
  mountRing(s, 0.108);
  s.turned(
    [-0.02, 0, 0],
    AFT,
    [
      [0, 0.07],
      [0.03, 0.082],
      [0.062, 0.082],
      [0.08, 0.05],
    ],
    slate,
    { sides: 28 }
  );
  s.ring([-0.056, 0, 0], AFT, 0.086, 0.009, amber, { segments: 40 });
  bell(s, -0.095, 0.045, 0.116, 0.17, { ribs: 4, neck: ceramic });
  s.pair(() => {
    s.turned(
      [-0.03, 0.093, 0.028],
      AFT,
      [
        [0, 0.018],
        [0.012, 0.027],
        [0.062, 0.027],
        [0.075, 0.016],
      ],
      steel,
      { sides: 24 }
    );
    s.ring([-0.062, 0.093, 0.028], AFT, 0.0275, 0.0035, mech, { segments: 24 });
    s.pipe(
      [
        [-0.1, 0.093, 0.028],
        [-0.14, 0.102, 0.03],
        [-0.17, 0.086, 0.028],
      ],
      0.009,
      copper
    );
    s.pipe(
      [
        [-0.02, 0.06, -0.07],
        [-0.08, 0.075, -0.078],
        [-0.15, 0.062, -0.06],
      ],
      0.007,
      rubber
    );
    s.rod([-0.022, 0.05, 0.078], [-0.17, 0.052, 0.082], 0.0065, steel);
  });
}

/** Torch: a long magnetic column of stacked coils, two foil tanks and a wide flared skirt. */
function torch(s: Solid): void {
  mountRing(s, 0.108);
  s.turned(
    [-0.02, 0, 0],
    AFT,
    [
      [0, 0.085],
      [0.02, 0.06],
      [0.24, 0.06],
      [0.26, 0.052],
    ],
    mech,
    { sides: 28 }
  );
  for (const [k, x] of [-0.06, -0.125, -0.19].entries()) {
    const r = 0.092 + k * 0.012;
    s.ring([x, 0, 0], AFT, r, 0.014, copper, { segments: 44, sides: 8, depth: 0.017 });
    s.ring([x, 0, 0], AFT, r - 0.012, 0.007, light, { segments: 36, depth: 0.021 });
    for (let j = 0; j < 4; j++) {
      const angle = ((j + 0.5) / 4) * Math.PI * 2;
      const [c, d] = [Math.cos(angle), Math.sin(angle)];
      s.rod([x, c * 0.05, d * 0.05], [x, c * r, d * r], 0.008, steel, 6);
    }
  }
  for (let j = 0; j < 4; j++) {
    const angle = (j / 4) * Math.PI * 2;
    const [c, d] = [Math.cos(angle), Math.sin(angle)];
    s.rod([-0.02, c * 0.095, d * 0.095], [-0.285, c * 0.132, d * 0.132], 0.0075, steel, 8);
  }
  bell(s, -0.265, 0.056, 0.17, 0.15, { wall: 0.01, ribs: 2 });
  s.pair(() => {
    // Propellant tanks, strapped on outboard.
    s.turned(
      [-0.03, 0.142, -0.012],
      AFT,
      [
        [0, 0.02],
        [0.018, 0.04],
        [0.16, 0.04],
        [0.18, 0.02],
      ],
      foil,
      { sides: 28 }
    );
    for (const x of [-0.07, -0.16]) {
      s.ring([x, 0.142, -0.012], AFT, 0.0415, 0.0045, mech, { segments: 28 });
      s.rod([x, 0.1, -0.008], [x, 0.06, 0], 0.009, steel, 6);
    }
    s.pipe(
      [
        [-0.212, 0.142, -0.012],
        [-0.25, 0.13, 0],
        [-0.28, 0.07, 0.01],
      ],
      0.0085,
      copper
    );
  });
}

/** Vane: a squat drum in a cross of long steering paddles, each on its own actuator. */
function vane(s: Solid): void {
  mountRing(s, 0.108);
  s.turned(
    [-0.02, 0, 0],
    AFT,
    [
      [0, 0.09],
      [0.012, 0.104],
      [0.085, 0.104],
      [0.1, 0.09],
    ],
    paint,
    { sides: 8, phase: 0 }
  );
  for (let k = 0; k < 8; k++) {
    const angle = ((k + 0.5) / 8) * Math.PI * 2;
    s.within({ at: [-0.068, 0, 0], turn: [0, 0, (angle * 180) / Math.PI] }, () => {
      s.vent([0, 0, 0.0965], FORE, UP, [0.052, 0.05], 4);
    });
  }
  bell(s, -0.115, 0.05, 0.082, 0.07);
  for (let k = 0; k < 4; k++) {
    s.within({ turn: [0, 0, 45 + k * 90] }, () => {
      // Arm, hinge, the paddle itself and the ram that swings it.
      s.box([-0.07, 0, 0.12], [0.05, 0.03, 0.04], mech, { bevel: 0.006 });
      s.rod([-0.092, -0.026, 0.138], [-0.092, 0.026, 0.138], 0.014, steel, 10);
      s.plate(
        [
          [-0.085, 0.126],
          [-0.12, 0.2],
          [-0.25, 0.236],
          [-0.335, 0.2],
          [-0.31, 0.12],
          [-0.17, 0.108],
        ],
        'xz',
        -0.009,
        0.009,
        ceramic,
        { bevel: 0.004, edge: steel }
      );
      s.plate(
        [
          [-0.15, 0.142],
          [-0.165, 0.192],
          [-0.25, 0.214],
          [-0.262, 0.142],
        ],
        'xz',
        -0.0115,
        0.0115,
        paint,
        { bevel: 0.002 }
      );
      s.rod([-0.316, 0, 0.128], [-0.338, 0, 0.196], 0.0105, light, 6);
      s.rod([-0.03, 0.02, 0.105], [-0.15, 0.018, 0.134], 0.008, steel, 8);
    });
  }
}

/** One engine at its mount, thrust along -x. */
export function engine(s: Solid, id: ShipModuleId): void {
  if (id === 'engine-torch') {
    torch(s);
  } else if (id === 'engine-vane') {
    vane(s);
  } else {
    kestrel(s);
  }
}

/** The Scout's wing-root nacelle: a cowling matched to its drive, on a bolted saddle at y = 0. */
export function nacelle(s: Solid, id: ShipModuleId): void {
  s.box([0, -0.062, 0.012], [0.12, 0.03, 0.07], steel, { bevel: 0.006 });
  s.bolts([-0.045, -0.077, 0.036], [0.045, -0.077, 0.036], [0, -1, 0], 4, 0.005, mech);
  if (id === 'engine-torch') {
    // Bare feed: a foil accumulator in an open cage.
    s.turned(
      [0.2, 0, 0],
      AFT,
      [
        [0, 0.012],
        [0.03, 0.042],
        [0.25, 0.048],
        [0.29, 0.034],
      ],
      foil,
      { sides: 28 }
    );
    for (const x of [0.15, 0.06, -0.03]) {
      s.ring([x, 0, 0], AFT, 0.056, 0.0065, mech, { segments: 28 });
    }
    for (let k = 0; k < 4; k++) {
      const angle = ((k + 0.5) / 4) * Math.PI * 2;
      const [c, d] = [Math.cos(angle) * 0.058, Math.sin(angle) * 0.058];
      s.rod([0.17, c * 0.8, d * 0.8], [-0.1, c, d], 0.0055, steel, 6);
    }
  } else if (id === 'engine-vane') {
    // A flat wedge cowl with a slot intake.
    s.skin(
      [
        section(-0.1, 0.05, -0.05, 0.05, { crown: 0.7, keel: 0.7 }),
        section(0.05, 0.056, -0.05, 0.05, { crown: 0.7, keel: 0.7 }),
        section(0.2, 0.05, -0.024, 0.02, { crown: 0.8, keel: 0.8 }),
      ],
      (_, side) => (side === 3 || side === 4 ? ceramic : paint),
      { caps: [mech, rubber] }
    );
    s.vent([0.02, 0, 0.0525], FORE, UP, [0.1, 0.05], 6);
  } else {
    // A round pod with an open intake and a spinner.
    s.turned(
      [0.19, 0, 0],
      AFT,
      [
        [0.03, 0.03],
        [0.004, 0.036],
        [0, 0.041],
        [0.012, 0.05],
        [0.08, 0.058],
        [0.2, 0.058],
        [0.28, 0.046],
      ],
      (band) => (band < 1 ? mech : band < 3 ? steel : band === 4 ? ceramic : paint),
      { sides: 32, caps: [rubber, mech] }
    );
    s.turned(
      [0.158, 0, 0],
      FORE,
      [
        [0, 0.018],
        [0.02, 0.012],
        [0.032, 0.003],
      ],
      steel,
      { sides: 20 }
    );
    s.ring([0.06, 0, 0], AFT, 0.0585, 0.004, amber, { segments: 32 });
    s.hatch([0.03, 0, 0.0565], FORE, UP, [0.07, 0.03], slate);
  }
  s.within({ at: [-0.1, 0, 0], scale: 0.52 }, () => engine(s, id));
}

function gunSaddle(s: Solid): void {
  s.box([0, 0, 0.008], [0.09, 0.05, 0.018], steel, { bevel: 0.004 });
  s.bolts([-0.034, 0.018, 0.017], [0.034, 0.018, 0.017], UP, 3, 0.0045, mech);
  s.bolts([-0.034, -0.018, 0.017], [0.034, -0.018, 0.017], UP, 3, 0.0045, mech);
  s.turned(
    [0, 0, 0.016],
    UP,
    [
      [0, 0.022],
      [0.014, 0.022],
    ],
    mech,
    { sides: 20 }
  );
}

/** Cutter: a stubby shrouded barrel on a finned breech block. */
function cutter(s: Solid): void {
  gunSaddle(s);
  s.box([-0.02, 0, 0.053], [0.15, 0.056, 0.052], paint, { bevel: 0.01 });
  s.vent([-0.045, 0, 0.0795], FORE, UP, [0.07, 0.036], 6);
  s.turned(
    [0.055, 0, 0.053],
    FORE,
    [
      [0, 0.027],
      [0.012, 0.027],
      [0.02, 0.019],
      [0.1, 0.019],
      [0.106, 0.025],
      [0.135, 0.025],
      [0.14, 0.021],
      [0.14, 0.013],
      [0.12, 0.012],
    ],
    (band) => (band < 3 ? steel : band < 5 ? mech : band < 7 ? steel : rubber),
    { sides: 28, caps: [mech, light] }
  );
  for (const x of [0.092, 0.108, 0.124, 0.14]) {
    s.ring([x, 0, 0.053], FORE, 0.0215, 0.003, steel, { segments: 28 });
  }
  s.pipe(
    [
      [-0.09, 0.02, 0.05],
      [-0.12, 0.018, 0.035],
      [-0.1, 0.01, 0.012],
    ],
    0.007,
    copper
  );
  s.box([0.0, 0, 0.0855], [0.04, 0.012, 0.012], light, { bevel: 0.002 });
}

/** Lance: a rail longer than the cockpit, lensed at every station, with a capacitor bank behind it. */
function lance(s: Solid): void {
  gunSaddle(s);
  s.turned(
    [-0.02, 0, 0.056],
    AFT,
    [
      [0, 0.026],
      [0.012, 0.038],
      [0.13, 0.038],
      [0.145, 0.026],
    ],
    slate,
    { sides: 28 }
  );
  for (const x of [-0.05, -0.085, -0.12, -0.15]) {
    s.ring([x, 0, 0.056], AFT, 0.039, 0.0042, copper, { segments: 32 });
  }
  s.box([0.03, 0, 0.056], [0.1, 0.05, 0.054], ceramic, { bevel: 0.01 });
  // Twin rails with the beam channel lit between them.
  for (const z of [0.074, 0.038]) {
    s.box([0.265, 0, z], [0.39, 0.017, 0.012], steel, { bevel: 0.003 });
  }
  s.rod([0.08, 0, 0.056], [0.44, 0, 0.056], 0.0055, light, 8);
  for (const [k, x] of [0.13, 0.23, 0.33, 0.43].entries()) {
    s.turned(
      [x, 0, 0.056],
      FORE,
      [
        [-0.012, 0.03],
        [-0.008, 0.035 - k * 0.002],
        [0.008, 0.035 - k * 0.002],
        [0.012, 0.03],
        [0.012, 0.018],
        [-0.012, 0.018],
      ],
      (band) => (band < 3 ? mech : glass),
      { sides: 8, phase: 0, caps: [mech, mech] }
    );
  }
  s.turned(
    [0.445, 0, 0.056],
    FORE,
    [
      [0, 0.018],
      [0.024, 0.024],
      [0.03, 0.02],
      [0.03, 0.01],
      [0.012, 0.008],
    ],
    steel,
    { sides: 24, caps: [mech, light] }
  );
  s.rod([0.02, 0, 0.018], [0.2, 0, 0.036], 0.0055, steel, 6);
}

/** Stitcher: six barrels in a rotary cage, fed from a fat side drum. */
function stitcher(s: Solid): void {
  gunSaddle(s);
  s.box([-0.03, 0, 0.056], [0.1, 0.058, 0.058], ceramic, { bevel: 0.012 });
  s.turned(
    [0.02, 0, 0.056],
    FORE,
    [
      [0, 0.034],
      [0.02, 0.037],
      [0.036, 0.037],
      [0.04, 0.03],
    ],
    mech,
    { sides: 24 }
  );
  for (let k = 0; k < 6; k++) {
    const angle = (k / 6) * Math.PI * 2;
    const [y, z] = [Math.cos(angle) * 0.0235, 0.056 + Math.sin(angle) * 0.0235];
    s.rod([0.055, y, z], [0.19, y, z], 0.0078, steel, 8);
    s.turned(
      [0.188, y, z],
      FORE,
      [
        [0, 0.0095],
        [0.018, 0.0095],
      ],
      mech,
      { sides: 8, caps: [mech, light] }
    );
  }
  for (const x of [0.098, 0.158]) {
    s.turned(
      [x, 0, 0.056],
      FORE,
      [
        [0, 0.03],
        [0.004, 0.0355],
        [0.012, 0.0355],
        [0.016, 0.03],
      ],
      amber,
      { sides: 24 }
    );
  }
  // The ammunition drum, its hub and the feed chute.
  s.turned(
    [-0.03, 0.03, 0.072],
    [0, 1, 0],
    [
      [0, 0.04],
      [0.008, 0.049],
      [0.05, 0.049],
      [0.058, 0.04],
    ],
    paint,
    { sides: 32 }
  );
  s.turned(
    [-0.03, 0.088, 0.072],
    [0, 1, 0],
    [
      [0, 0.022],
      [0.007, 0.018],
    ],
    steel,
    { sides: 20 }
  );
  s.boltRing([-0.03, 0.0875, 0.072], [0, 1, 0], 0.032, 6, 0.0042, mech);
  s.pipe(
    [
      [-0.03, 0.05, 0.118],
      [0.0, 0.03, 0.112],
      [0.012, 0.012, 0.086],
    ],
    0.011,
    rubber,
    8
  );
}

/** One laser on its saddle, firing along +x. */
export function laser(s: Solid, id: ShipModuleId): void {
  if (id === 'laser-lance') {
    lance(s);
  } else if (id === 'laser-stitcher') {
    stitcher(s);
  } else {
    cutter(s);
  }
}

/** A dish facing +x with its back structure. `depth` is how far the rim stands ahead of the hub. */
function dish(
  s: Solid,
  radius: number,
  depth: number,
  sides: number,
  front: typeof ceramic | typeof foil
): void {
  const curve = [0.12, 0.36, 0.6, 0.82, 1].map((r) => [r * r * depth, r * radius] as const);
  s.turned(
    [0, 0, 0],
    FORE,
    [
      ...curve,
      [depth + 0.004, radius * 1.02],
      [depth + 0.004, radius * 0.98],
      ...[...curve].reverse().map(([x, r]) => [x + 0.006, Math.max(0.004, r - 0.004)] as const),
    ],
    (band) => (band < 4 ? mech : band < 6 ? steel : front),
    { sides, caps: [mech, front] }
  );
  for (let k = 0; k < Math.min(8, sides); k++) {
    const angle = (k / Math.min(8, sides)) * Math.PI * 2;
    const [c, d] = [Math.cos(angle), Math.sin(angle)];
    s.pipe(
      [
        [-0.012, c * radius * 0.12, d * radius * 0.12],
        [depth * 0.3 - 0.006, c * radius * 0.62, d * radius * 0.62],
        [depth - 0.004, c * radius * 0.97, d * radius * 0.97],
      ],
      radius * 0.026,
      steel,
      5,
      3
    );
  }
}

function scannerCollar(s: Solid): void {
  s.turned(
    [0, 0, 0],
    FORE,
    [
      [-0.03, 0.024],
      [0, 0.024],
      [0, 0.048],
      [0.014, 0.048],
      [0.02, 0.04],
    ],
    steel,
    { sides: 28, squash: 0.84 }
  );
  s.boltRing([0.014, 0, 0], FORE, 0.038, 6, 0.0045, mech);
}

/** Survey Array: one white dish on a gimbal yoke, its feed on a tripod. */
function surveyArray(s: Solid): void {
  scannerCollar(s);
  s.box([0.05, 0, 0.012], [0.07, 0.05, 0.036], paint, { bevel: 0.008 });
  s.turned(
    [0.07, 0, 0.03],
    UP,
    [
      [0, 0.028],
      [0.016, 0.028],
      [0.022, 0.02],
    ],
    mech,
    { sides: 24 }
  );
  s.pair(() =>
    s.plate(
      [
        [0.05, 0.04],
        [0.09, 0.04],
        [0.09, 0.105],
        [0.072, 0.12],
        [0.055, 0.105],
      ],
      'xz',
      0.024,
      0.034,
      amber,
      { bevel: 0.003 }
    )
  );
  s.rod([0.074, -0.04, 0.1], [0.074, 0.04, 0.1], 0.01, steel, 10);
  s.within({ at: [0.092, 0, 0.102], turn: [0, -26, 0] }, () => {
    dish(s, 0.108, 0.045, 20, ceramic);
    for (let k = 0; k < 3; k++) {
      const angle = (k / 3) * Math.PI * 2 + Math.PI / 2;
      s.rod(
        [0.028, Math.cos(angle) * 0.076, Math.sin(angle) * 0.076],
        [0.112, 0, 0],
        0.0034,
        steel,
        5
      );
    }
    s.turned(
      [0.1, 0, 0],
      FORE,
      [
        [0, 0.012],
        [0.02, 0.014],
        [0.03, 0.006],
      ],
      light,
      { sides: 20 }
    );
  });
}

/** Deep Array: a wide gold hexagon of mirror segments at the end of a lattice boom. */
function deepArray(s: Solid): void {
  scannerCollar(s);
  s.box([0.045, 0, 0], [0.06, 0.056, 0.05], slate, { bevel: 0.008 });
  s.truss([0.07, 0, 0.0], [0.15, 0, 0.045], 0.02, 3, 0.005, steel);
  s.within({ at: [0.155, 0, 0.055], turn: [0, -24, 0] }, () => {
    const step = 0.074;
    const cells: [number, number][] = [];
    for (let q = -2; q <= 2; q++) {
      for (let r = -2; r <= 2; r++) {
        if (Math.abs(q + r) <= 2 && !(q === 0 && r === 0)) {
          cells.push([(q + r / 2) * step, r * step * 0.866]);
        }
      }
    }
    for (const [y, z] of cells) {
      const out = Math.hypot(y, z) / (step * 2);
      s.within(
        {
          at: [out * out * 0.034, y, z],
          turn: [Math.atan2(y, 0.24) * -30, Math.atan2(z, 0.24) * 30, 0],
        },
        () => {
          const hex = Array.from({ length: 6 }, (_, k) => {
            const angle = ((k + 0.5) / 6) * Math.PI * 2;
            return [Math.cos(angle) * step * 0.545, Math.sin(angle) * step * 0.545] as const;
          });
          s.plate(hex, 'yz', -0.005, 0.005, foil, { bevel: 0.0025, edge: mech });
        }
      );
    }
    for (let k = 0; k < 6; k++) {
      const angle = (k / 6) * Math.PI * 2;
      s.rod(
        [-0.03, 0, 0],
        [0.012, Math.cos(angle) * step * 1.7, Math.sin(angle) * step * 1.7],
        0.0055,
        steel,
        6
      );
    }
    for (let k = 0; k < 3; k++) {
      const angle = (k / 3) * Math.PI * 2 + Math.PI / 2;
      s.rod([0.02, Math.cos(angle) * 0.13, Math.sin(angle) * 0.13], [0.17, 0, 0], 0.0036, steel, 5);
    }
    s.turned(
      [0.155, 0, 0],
      FORE,
      [
        [0, 0.012],
        [0.02, 0.018],
        [0.036, 0.008],
      ],
      light,
      { sides: 20 }
    );
    s.turned(
      [-0.04, 0, 0],
      FORE,
      [
        [0, 0.02],
        [0.034, 0.03],
        [0.05, 0.022],
      ],
      mech,
      { sides: 24 }
    );
  });
}

/** Quick Array: a flat spinning drum of emitters under a glass band, bristling with whips. */
function quickArray(s: Solid): void {
  scannerCollar(s);
  s.box([0.06, 0, -0.002], [0.1, 0.06, 0.036], ceramic, { bevel: 0.008, taper: [0.8, 0.8] });
  s.turned(
    [0.085, 0, 0.016],
    UP,
    [
      [0, 0.06],
      [0.008, 0.072],
      [0.016, 0.072],
      [0.018, 0.064],
      [0.04, 0.064],
      [0.042, 0.074],
      [0.054, 0.07],
      [0.066, 0.034],
      [0.069, 0.008],
    ],
    (band) => (band < 3 ? steel : band === 3 ? glass : band < 6 ? steel : paint),
    { sides: 36 }
  );
  for (let k = 0; k < 9; k++) {
    const angle = ((k + 0.5) / 9) * Math.PI * 2;
    s.rod(
      [0.085 + Math.cos(angle) * 0.0655, Math.sin(angle) * 0.0655, 0.038],
      [0.085 + Math.cos(angle) * 0.0655, Math.sin(angle) * 0.0655, 0.053],
      0.007,
      k % 3 === 0 ? amber : light,
      6
    );
  }
  s.pair(() => {
    s.rod([0.12, 0.035, 0.0], [0.235, 0.12, 0.018], 0.0042, steel, 6);
    s.turned(
      [0.23, 0.1165, 0.017],
      [0.8, 0.6, 0.1],
      [
        [0, 0.008],
        [0.016, 0.004],
      ],
      light,
      { sides: 8 }
    );
    s.rod([0.06, 0.045, 0.02], [0.03, 0.115, 0.15], 0.0036, steel, 6);
    s.turned(
      [0.03, 0.115, 0.148],
      [-0.2, 0.4, 0.8],
      [
        [0, 0.007],
        [0.012, 0.004],
      ],
      amber,
      { sides: 8 }
    );
  });
}

/** One scanner on the Scout's nose collar, looking along +x. */
export function scanner(s: Solid, id: ShipModuleId): void {
  if (id === 'scan-deep') {
    deepArray(s);
  } else if (id === 'scan-quick') {
    quickArray(s);
  } else {
    surveyArray(s);
  }
}

/** A cable drum across the hull: flanges, spokes and `turns` of wound line. */
function drum(
  s: Solid,
  centre: Vec3,
  half: number,
  core: number,
  flange: number,
  turns: number,
  line: typeof copper | typeof rubber | typeof steel
): void {
  const [x, y, z] = centre;
  const wound: (readonly [number, number])[] = [];
  for (let k = 0; k < turns; k++) {
    const w = (half * 2) / turns;
    wound.push(
      [k * w, core],
      [k * w + w * 0.3, core + w * 0.42],
      [k * w + w * 0.7, core + w * 0.42]
    );
  }
  wound.push([half * 2, core]);
  s.turned([x, y - half, z], [0, 1, 0], wound, line, { sides: 36 });
  for (const side of [-1, 1] as const) {
    s.turned(
      [x, y + side * half, z],
      [0, side, 0],
      [
        [0, flange],
        [0.012, flange],
        [0.016, flange * 0.94],
      ],
      steel,
      { sides: 40 }
    );
    s.turned(
      [x, y + side * (half + 0.014), z],
      [0, side, 0],
      [
        [0, flange * 0.4],
        [0.014, flange * 0.34],
      ],
      mech,
      { sides: 24 }
    );
    s.boltRing(
      [x, y + side * (half + 0.015), z],
      [0, side, 0],
      flange * 0.68,
      8,
      flange * 0.075,
      amber
    );
  }
}

function towShoe(s: Solid, half: number): void {
  s.box([-0.012, 0, 0], [0.03, half * 2, 0.1], steel, { bevel: 0.006 });
  s.bolts([-0.02, -half * 0.86, 0.034], [-0.02, half * 0.86, 0.034], AFT, 7, 0.0075, mech);
  s.bolts([-0.02, -half * 0.86, -0.034], [-0.02, half * 0.86, -0.034], AFT, 7, 0.0075, mech);
}

/** Standard Winch: one drum in an A-frame and a hook on a short jib. */
function standardWinch(s: Solid): void {
  towShoe(s, 0.17);
  drum(s, [-0.11, 0, 0.055], 0.085, 0.044, 0.078, 9, copper);
  s.pair(() => {
    s.plate(
      [
        [-0.02, -0.04],
        [-0.02, 0.05],
        [-0.095, 0.105],
        [-0.125, 0.105],
        [-0.155, 0.04],
        [-0.1, -0.04],
      ],
      'xz',
      0.118,
      0.134,
      paint,
      { bevel: 0.005 }
    );
    s.bolts([-0.108, 0.134, 0.078], [-0.108, 0.134, 0.078], [0, 1, 0], 1, 0.013);
    s.rod([-0.12, 0.112, 0.09], [-0.29, 0.03, 0.12], 0.011, steel, 8);
  });
  s.box([-0.295, 0, 0.12], [0.04, 0.08, 0.036], amber, { bevel: 0.006 });
  s.turned(
    [-0.3, -0.022, 0.1],
    [0, 1, 0],
    [
      [0, 0.03],
      [0.012, 0.024],
      [0.032, 0.024],
      [0.044, 0.03],
    ],
    steel,
    { sides: 28 }
  );
  s.rod([-0.14, 0, 0.115], [-0.295, 0, 0.132], 0.0055, copper, 6);
  s.rod([-0.328, 0, 0.1], [-0.328, 0, 0.022], 0.0055, copper, 6);
  hook(s, [-0.328, 0, 0.02], 1);
}

/** A crane hook hanging at `top`. */
function hook(s: Solid, top: Vec3, scale: number): void {
  s.within({ at: top, scale }, () => {
    s.turned(
      [0, 0, 0],
      [0, 0, -1],
      [
        [0, 0.01],
        [0.008, 0.016],
        [0.03, 0.016],
        [0.036, 0.01],
      ],
      amber,
      { sides: 20 }
    );
    s.pipe(
      [
        [0, 0, -0.03],
        [0, 0, -0.056],
        [-0.03, 0, -0.082],
        [-0.056, 0, -0.056],
        [-0.05, 0, -0.036],
      ],
      0.0095,
      steel,
      8
    );
  });
}

/** Heavy Winch: twin drums geared together under a slab housing, with a three-jaw grab. */
function heavyWinch(s: Solid): void {
  towShoe(s, 0.25);
  drum(s, [-0.1, 0, -0.005], 0.17, 0.052, 0.088, 13, steel);
  drum(s, [-0.215, 0, 0.075], 0.17, 0.052, 0.088, 13, steel);
  s.pair(() => {
    s.plate(
      [
        [-0.02, -0.085],
        [-0.02, 0.09],
        [-0.12, 0.165],
        [-0.3, 0.165],
        [-0.33, 0.06],
        [-0.2, -0.085],
      ],
      'xz',
      0.202,
      0.234,
      ceramic,
      { bevel: 0.01, edge: steel }
    );
    for (const [x, z] of [
      [-0.1, -0.005],
      [-0.215, 0.075],
    ] as const) {
      s.turned(
        [x, 0.234, z],
        [0, 1, 0],
        [
          [0, 0.05],
          [0.014, 0.05],
          [0.02, 0.03],
        ],
        mech,
        { sides: 36 }
      );
      s.boltRing([x, 0.25, z], [0, 1, 0], 0.037, 7, 0.0055);
    }
    s.hazard([-0.25, 0.2345, 0.135], FORE, [0, 1, 0], [0.09, 0.024], 5);
    // Hydraulic ram down to the grab.
    s.rod([-0.28, 0.15, 0.17], [-0.4, 0.075, 0.12], 0.018, mech, 10);
    s.rod([-0.37, 0.094, 0.132], [-0.45, 0.044, 0.098], 0.011, steel, 10);
  });
  s.box([-0.17, 0, 0.176], [0.18, 0.4, 0.026], paint, { bevel: 0.008 });
  s.vent([-0.17, 0, 0.1895], [0, 1, 0], UP, [0.2, 0.09], 9);
  s.turned(
    [-0.44, 0, 0.115],
    [0, 0, -1],
    [
      [0, 0.04],
      [0.012, 0.06],
      [0.045, 0.06],
      [0.06, 0.036],
    ],
    amber,
    { sides: 24 }
  );
  for (let k = 0; k < 3; k++) {
    s.within({ at: [-0.44, 0, 0.07], turn: [k * 120 + 60, 0, 0] }, () => {
      s.pipe(
        [
          [0.045, 0, 0],
          [0.098, 0, -0.035],
          [0.096, 0, -0.1],
          [0.04, 0, -0.142],
        ],
        0.0155,
        steel,
        8
      );
      s.turned(
        [0.046, 0, -0.137],
        [-0.8, 0, -0.55],
        [
          [0, 0.016],
          [0.034, 0.003],
        ],
        mech,
        { sides: 8 }
      );
    });
  }
}

/** Longline Reel: one tall spoked wheel on edge and a long fishing boom with a dart. */
function longlineReel(s: Solid): void {
  towShoe(s, 0.12);
  s.pair(() =>
    s.plate(
      [
        [-0.02, -0.03],
        [-0.02, 0.04],
        [-0.1, 0.19],
        [-0.135, 0.19],
        [-0.11, -0.03],
      ],
      'xz',
      0.045,
      0.057,
      ceramic,
      { bevel: 0.004 }
    )
  );
  const hub: Vec3 = [-0.118, 0, 0.17];
  s.ring(hub, [0, 1, 0], 0.158, 0.012, steel, { segments: 30, sides: 6, depth: 0.03 });
  s.ring(hub, [0, 1, 0], 0.14, 0.02, copper, { segments: 30, sides: 8, depth: 0.022 });
  for (let k = 0; k < 9; k++) {
    const angle = (k / 9) * Math.PI * 2;
    s.rod(
      [hub[0] + Math.cos(angle) * 0.02, 0, hub[2] + Math.sin(angle) * 0.02],
      [hub[0] + Math.cos(angle) * 0.126, 0, hub[2] + Math.sin(angle) * 0.126],
      0.0062,
      amber,
      6
    );
  }
  s.turned(
    [hub[0], -0.066, hub[2]],
    [0, 1, 0],
    [
      [0, 0.02],
      [0.01, 0.03],
      [0.122, 0.03],
      [0.132, 0.02],
    ],
    mech,
    { sides: 24 }
  );
  s.truss([-0.1, 0, 0.02], [-0.56, 0, 0.21], 0.023, 8, 0.0056, steel);
  s.turned(
    [-0.565, -0.014, 0.216],
    [0, 1, 0],
    [
      [0, 0.03],
      [0.01, 0.022],
      [0.018, 0.022],
      [0.028, 0.03],
    ],
    amber,
    { sides: 28 }
  );
  s.rod([hub[0] - 0.04, 0, hub[2] + 0.155], [-0.57, 0, 0.243], 0.0036, copper, 6);
  s.rod([-0.594, 0, 0.214], [-0.594, 0, 0.115], 0.0036, copper, 6);
  // The dart, hanging nose down.
  s.turned(
    [-0.594, 0, 0.12],
    [0, 0, -1],
    [
      [0, 0.007],
      [0.012, 0.015],
      [0.08, 0.015],
      [0.086, 0.021],
      [0.13, 0.002],
    ],
    (band) => (band < 2 ? paint : steel),
    { sides: 20 }
  );
  for (let k = 0; k < 3; k++) {
    s.within({ at: [-0.594, 0, 0.1], turn: [k * 120, 0, 0] }, () => {
      s.plate(
        [
          [0.012, 0.01],
          [0.036, 0.026],
          [0.036, 0.002],
          [0.012, -0.03],
        ],
        'xz',
        -0.002,
        0.002,
        light,
        { bevel: 0.0008 }
      );
    });
  }
}

/** One tow rig on the Hauler's stern plate, paying out along -x. */
export function towRig(s: Solid, id: ShipModuleId): void {
  if (id === 'tow-heavy') {
    heavyWinch(s);
  } else if (id === 'tow-longline') {
    longlineReel(s);
  } else {
    standardWinch(s);
  }
}
