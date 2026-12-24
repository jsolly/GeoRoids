/**
 * The Scout as a hero model: the delta play flies (`hullOutlines.ts`), built up
 * from a dark chassis carrying separate armour shells, with a framed cockpit,
 * landing gear and the open sockets each module seats in. The hull mount's
 * three wings live here because their planform is the Scout's own.
 */

import type { ShipModuleId } from '../../../../shared/loadout';
import { HERO, type HeroMaterial, type Solid, section, type Vec2, type Vec3 } from './solid';
import { stencilText } from './stencil';

/** Where each module meets the chassis. */
export const SCOUT_MOUNT = {
  mainEngine: [-0.665, 0, 0.09] as Vec3,
  nacelle: [-0.36, 0.36, 0.115] as Vec3,
  wing: [-0.24, 0.205, 0.045] as Vec3,
  laser: [0.07, 0.19, 0.165] as Vec3,
  scanner: [0.66, 0, 0.055] as Vec3,
} as const;

const { paint, ceramic, steel, mech, glass, light, rubber, copper, amber, slate, lamp, carbon } =
  HERO;

/** The fuselage's half width and crown height at `x`, nose to tail. */
const FUSELAGE: readonly (readonly [x: number, half: number, top: number])[] = [
  [-0.66, 0.132, 0.196],
  [-0.46, 0.166, 0.236],
  [-0.12, 0.176, 0.248],
  [0.12, 0.162, 0.236],
  [0.34, 0.132, 0.186],
  [0.54, 0.094, 0.136],
  [0.68, 0.062, 0.1],
];

function hullAt(x: number): { half: number; top: number } {
  for (let i = 0; i + 1 < FUSELAGE.length; i++) {
    const a = FUSELAGE[i] as readonly [number, number, number];
    const b = FUSELAGE[i + 1] as readonly [number, number, number];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return { half: a[1] + (b[1] - a[1]) * t, top: a[2] + (b[2] - a[2]) * t };
    }
  }
  return { half: 0.06, top: 0.1 };
}

/** One armour shell over the chassis from `x0` to `x1`; neighbours leave a gap between them. */
function shell(
  s: Solid,
  x0: number,
  x1: number,
  material: HeroMaterial,
  crownBand: HeroMaterial
): void {
  const steps = Math.max(1, Math.round((x1 - x0) / 0.12));
  const rings: Vec3[][] = [];
  const push = (x: number, shrink: number) => {
    const { half, top } = hullAt(x);
    rings.push(
      section(x, half - shrink, 0.05 + shrink * 0.4, top - shrink, {
        crown: 0.42,
        keel: 0.94,
        waist: 0.3,
        ridge: 0.03,
      })
    );
  };
  push(x0, 0.012);
  for (let i = 0; i <= steps; i++) {
    push(x0 + 0.008 + ((x1 - x0 - 0.016) * i) / steps, 0);
  }
  push(x1, 0.012);
  // Around the ring: keel, flank, shoulder and the two crown planes.
  s.skin(
    rings,
    (_, side) => (side === 3 || side === 4 ? crownBand : side === 8 ? mech : material),
    {
      caps: [mech, mech],
      round: 0.2,
    }
  );
}

/** A point on the shoulder plane of the port shells, `up` it from the waist (0) to the crown (1), and the way it faces. */
function shoulderAt(x: number, up: number): { at: Vec3; out: Vec3 } {
  const { half, top } = hullAt(x);
  const h = top - 0.05;
  const [y0, z0] = [half, 0.05 + h * 0.594];
  const [y1, z1] = [half * 0.42, top];
  return { at: [x, y0 + (y1 - y0) * up, z0 + (z1 - z0) * up], out: [0, z1 - z0, y0 - y1] };
}

/** Paint shop marks on the shells: what a ground crew reads, down to the smallest line. */
function decals(s: Solid): void {
  const line = (text: string, x: number, up: number, height: number, material?: HeroMaterial) => {
    const { at, out } = shoulderAt(x, up);
    stencilText(s, text, at, [-1, 0, 0], out, height, material);
  };
  line('GR-07', -0.262, 0.5, 0.036);
  line('SURVEY CORPS', -0.014, 0.24, 0.0085);
  line('RESCUE', 0.075, 0.9, 0.0085, amber);
  line('PULL TO OPEN', -0.3, 0.9, 0.0062);
  line('LIFT HERE', -0.43, 0.14, 0.0075, amber);
  // Warning wedges along the gun line, and a crew stripe over the shoulder.
  for (const x of [-0.236, -0.225, -0.214]) {
    const { at, out } = shoulderAt(x, 0.52);
    s.mark(at, [0, out[2], -out[1]], out, [0.05, 0.0052], HERO.stencil);
  }
}

function cockpit(s: Solid): void {
  const canopy = (x: number, half: number, z0: number, z1: number): Vec3[] => {
    const ring: Vec3[] = [];
    for (let k = 0; k <= 8; k++) {
      const angle = Math.PI * (k / 8);
      ring.push([x, -Math.cos(angle) * half, z0 + Math.sin(angle) * (z1 - z0)]);
    }
    return ring;
  };
  const line: readonly (readonly [number, number, number, number])[] = [
    [0.09, 0.07, 0.216, 0.255],
    [0.16, 0.092, 0.2, 0.292],
    [0.26, 0.094, 0.178, 0.285],
    [0.38, 0.08, 0.152, 0.236],
    [0.49, 0.056, 0.13, 0.176],
    [0.54, 0.03, 0.122, 0.142],
  ];
  // The coaming the glass sits in.
  s.skin(
    line.map(([x, half, z0]) =>
      section(x, half + 0.018, z0 - 0.02, z0 + 0.012, { crown: 0.9, keel: 1 })
    ),
    carbon
  );
  s.skin(
    line.map(([x, half, z0, z1]) => canopy(x, half, z0, z1)),
    glass
  );
  // Hoops and the spine frame, standing just proud of the glass.
  for (const [x, half, z0, z1] of [line[1], line[2], line[3], line[4]] as readonly (readonly [
    number,
    number,
    number,
    number,
  ])[]) {
    s.skin(
      [
        canopy(x - 0.007, half + 0.002, z0 - 0.004, z1 + 0.002),
        canopy(x - 0.005, half + 0.007, z0 - 0.004, z1 + 0.007),
        canopy(x + 0.005, half + 0.007, z0 - 0.004, z1 + 0.007),
        canopy(x + 0.007, half + 0.002, z0 - 0.004, z1 + 0.002),
      ],
      steel
    );
  }
  s.pipe(
    line.map(([x, , , z1]) => [x, 0, z1 + 0.003] as Vec3),
    0.006,
    steel
  );
  for (const y of [-1, 1]) {
    s.pipe(
      line
        .slice(0, 5)
        .map(([x, half, z0, z1]) => [x, y * half * 0.72, z0 + (z1 - z0) * 0.7] as Vec3),
      0.004,
      steel
    );
  }
  // The instrument glow at the front of the tub.
  s.box([0.545, 0, 0.13], [0.05, 0.05, 0.016], light, { bevel: 0.004 });
}

function intake(s: Solid): void {
  // A flank scoop: outer cowl, a dark throat and its splitter blades.
  s.within({ at: [-0.08, 0.183, 0.142], turn: [-4, 0, 0] }, () => {
    s.box([0, 0.012, 0], [0.24, 0.07, 0.088], ceramic, { bevel: 0.016, taper: [0.9, 0.66] });
    s.box([0.124, 0.012, -0.002], [0.016, 0.066, 0.082], steel, { bevel: 0.006, taper: [1, 0.72] });
    s.box([0.13, 0.012, -0.003], [0.01, 0.05, 0.064], rubber, { bevel: 0.003, taper: [1, 0.72] });
    for (const z of [-0.02, 0, 0.018]) {
      s.box([0.133, 0.012, z], [0.012, 0.05, 0.004], steel, { bevel: 0.001 });
    }
    s.hazard([0.055, 0.044, 0.008], [1, 0, 0], [0, 1, 0.16], [0.08, 0.018], 5);
    s.vent([-0.06, 0.045, 0.004], [1, 0, 0], [0, 1, 0.16], [0.08, 0.038], 6);
  });
}

/** What a crew opens, plugs into and reads on the bare flank from the cockpit to the nose. */
function noseFlank(s: Solid): void {
  const on = (x: number, up: number, lift: number): { at: Vec3; out: Vec3 } => {
    const { at, out } = shoulderAt(x, up);
    const long = Math.hypot(...out);
    return { at: [at[0], at[1] + (out[1] / long) * lift, at[2] + (out[2] / long) * lift], out };
  };
  // Along the hull the shells taper, so everything here lies back with them.
  const aft: Vec3 = [-1, 0.31, 0.3];
  const bay = on(0.44, 0.36, 0.0012);
  s.hatch(bay.at, aft, bay.out, [0.078, 0.036], ceramic);
  const breather = on(0.52, 0.42, 0.0012);
  s.vent(breather.at, aft, breather.out, [0.05, 0.03], 5);
  // The reaction jets that push the nose round: four throats in a scorched block.
  const jets = on(0.592, 0.42, 0.002);
  s.hatch(jets.at, aft, jets.out, [0.034, 0.03], slate);
  for (const [x, up] of [
    [0.585, 0.3],
    [0.6, 0.3],
    [0.585, 0.56],
    [0.6, 0.56],
  ] as const) {
    const { at, out } = on(x, up, 0.004);
    s.turned(
      at,
      out,
      [
        [0, 0.0062],
        [0.004, 0.0066],
        [0.004, 0.0042],
        [0.001, 0.0036],
      ],
      (band) => (band < 2 ? steel : rubber),
      { caps: [steel, rubber], sides: 10 }
    );
  }
  // Boarding steps let into the shell under the canopy, the fuel door, and their lettering.
  for (const [x, up] of [
    [0.2, 0.14],
    [0.27, 0.3],
  ] as const) {
    const { at, out } = on(x, up, 0.0012);
    s.vent(at, [-1, 0.2, 0.2], out, [0.034, 0.02], 2);
  }
  const door = on(0.325, 0.1, 0.0012);
  s.hatch(door.at, [-1, 0.24, 0.24], door.out, [0.05, 0.03], amber);
  for (const [text, x, up, height] of [
    ['STEP', 0.232, 0.03, 0.0072],
    ['FUEL', 0.352, 0.3, 0.0062],
    ['NO TOUCH', 0.63, 0.1, 0.0058],
  ] as const) {
    const { at, out } = on(x, up, 0.0008);
    stencilText(s, text, at, [-1, 0.26, 0.26], out, height, HERO.stencil);
  }
}

/** One landing leg: a drag brace, an oleo and a pad on the deck at `floor`. */
export function landingLeg(s: Solid, root: Vec3, foot: Vec2, floor: number, scale = 1): void {
  const pad: Vec3 = [foot[0], foot[1], floor + 0.012 * scale];
  const knee: Vec3 = [
    root[0] + (foot[0] - root[0]) * 0.5,
    root[1] + (foot[1] - root[1]) * 0.5,
    root[2] + (pad[2] - root[2]) * 0.5,
  ];
  s.box(root, [0.06 * scale, 0.05 * scale, 0.04 * scale], mech);
  s.rod(root, knee, 0.015 * scale, mech);
  s.rod(knee, pad, 0.009 * scale, steel);
  s.ring(
    knee,
    [pad[0] - knee[0], pad[1] - knee[1], pad[2] - knee[2]],
    0.014 * scale,
    0.004 * scale,
    amber
  );
  s.rod(
    [root[0] + 0.07 * scale, root[1], root[2]],
    [knee[0], knee[1], knee[2] - 0.02 * scale],
    0.006 * scale,
    steel
  );
  s.turned(
    [foot[0], foot[1], floor + 0.001],
    [0, 0, 1],
    [
      [0, 0.036 * scale],
      [0.007 * scale, 0.04 * scale],
      [0.013 * scale, 0.032 * scale],
      [0.024 * scale, 0.014 * scale],
    ],
    mech
  );
}

export function scoutCore(s: Solid): void {
  // The chassis everything bolts to, and the keel tray under it.
  s.skin(
    [
      section(-0.665, 0.112, -0.03, 0.15, { crown: 0.8, keel: 0.8 }),
      section(-0.3, 0.13, -0.045, 0.17, { crown: 0.8, keel: 0.8 }),
      section(0.2, 0.12, -0.04, 0.15, { crown: 0.8, keel: 0.8 }),
      section(0.56, 0.07, -0.01, 0.1, { crown: 0.8, keel: 0.8 }),
      section(0.67, 0.05, 0.01, 0.09, { crown: 0.8, keel: 0.8 }),
    ],
    mech
  );
  s.skin(
    [
      section(-0.6, 0.08, -0.075, 0.0, { crown: 1, keel: 0.7 }),
      section(-0.5, 0.118, -0.095, 0.012, { crown: 1, keel: 0.7 }),
      section(0.18, 0.112, -0.09, 0.012, { crown: 1, keel: 0.7 }),
      section(0.5, 0.062, -0.045, 0.02, { crown: 1, keel: 0.7 }),
      section(0.62, 0.03, -0.012, 0.03, { crown: 1, keel: 0.7 }),
    ],
    carbon,
    { round: 0.2 }
  );
  // Armour shells with a dark gap at every break.
  shell(s, -0.655, -0.505, slate, slate);
  shell(s, -0.49, -0.2, paint, paint);
  shell(s, -0.186, 0.085, paint, ceramic);
  shell(s, 0.1, 0.36, paint, slate);
  shell(s, 0.374, 0.655, paint, ceramic);
  cockpit(s);
  s.pair(() => {
    // The mechanical trench along the flank, between the shells and the keel.
    s.greeble([-0.36, 0.13, 0.024], [1, 0, 0], [0, 1, 0], [0.4, 0.034], 13, 21, 0.03);
    s.greeble([0.16, 0.122, 0.024], [1, 0, 0], [0, 1, 0.1], [0.3, 0.03], 10, 34, 0.026);
    s.pipe(
      [
        [-0.6, 0.138, 0.034],
        [-0.42, 0.166, 0.028],
        [-0.12, 0.17, 0.034],
        [0.12, 0.158, 0.026],
        [0.36, 0.122, 0.036],
        [0.56, 0.08, 0.044],
      ],
      0.0085,
      copper
    );
    s.pipe(
      [
        [-0.52, 0.14, 0.008],
        [-0.2, 0.16, 0.004],
        [0.2, 0.146, 0.006],
        [0.46, 0.096, 0.02],
      ],
      0.006,
      rubber
    );
    for (const x of [-0.46, -0.3, -0.14, 0.02, 0.18, 0.34]) {
      s.box([x, 0.158 - Math.max(0, x) * 0.12, 0.026], [0.014, 0.03, 0.036], steel, {
        bevel: 0.003,
      });
    }
    // Ceramic chine strake along the shells' lower lip.
    s.skin(
      [
        section(-0.47, 0.012, 0.052, 0.076, { y: 0.166 }),
        section(-0.1, 0.018, 0.05, 0.08, { y: 0.178 }),
        section(0.3, 0.014, 0.05, 0.074, { y: 0.14 }),
        section(0.6, 0.006, 0.05, 0.064, { y: 0.082 }),
      ],
      ceramic
    );
    intake(s);
    // Running light along the shoulder, and the nose lamps.
    s.pipe(
      [
        [-0.47, 0.118, 0.214],
        [-0.34, 0.124, 0.224],
        [-0.21, 0.126, 0.226],
      ],
      0.0052,
      light
    );
    noseFlank(s);
    s.box([0.6, 0.074, 0.076], [0.05, 0.018, 0.02], mech, { bevel: 0.004 });
    s.turned(
      [0.622, 0.076, 0.076],
      [1, 0.1, 0],
      [
        [0, 0.009],
        [0.008, 0.009],
      ],
      lamp
    );
    // Wing root: a bolted shoe, spar stubs and the dark sockets around them.
    s.box([-0.24, 0.178, 0.045], [0.4, 0.05, 0.06], mech, { bevel: 0.01 });
    for (const x of [-0.38, -0.24, -0.1]) {
      s.turned(
        [x, 0.2, 0.045],
        [0, 1, 0],
        [
          [0, 0.028],
          [0.012, 0.028],
          [0.012, 0.018],
          [0.002, 0.018],
        ],
        (band) => (band < 2 ? steel : rubber),
        { caps: [steel, rubber] }
      );
    }
    s.bolts([-0.42, 0.203, 0.064], [-0.06, 0.203, 0.064], [0, 1, 0], 9, 0.006);
    s.bolts([-0.42, 0.203, 0.026], [-0.06, 0.203, 0.026], [0, 1, 0], 9, 0.006);
    // Nacelle pylon: a lattice arm out of the shoulder.
    s.truss([-0.36, 0.15, 0.125], [-0.36, 0.265, 0.128], 0.03, 2, 0.0075, steel);
    s.box([-0.36, 0.272, 0.128], [0.13, 0.014, 0.076], mech, { bevel: 0.005 });
    s.bolts([-0.41, 0.28, 0.152], [-0.31, 0.28, 0.152], [0, 1, 0], 4, 0.006);
    s.bolts([-0.41, 0.28, 0.104], [-0.31, 0.28, 0.104], [0, 1, 0], 4, 0.006);
    // Gun cradle on the shoulder, ahead of the intake.
    s.box([0.13, 0.156, 0.166], [0.12, 0.03, 0.05], mech, { bevel: 0.008 });
    s.bolts([0.085, 0.172, 0.18], [0.175, 0.17, 0.18], [0, 1, 0], 3, 0.006);
    // Shell furniture.
    s.hatch([-0.345, 0.082, 0.2355], [1, 0, 0], [0, 0.17, 1], [0.12, 0.05], ceramic);
    s.vent([-0.58, 0.075, 0.2135], [1, 0, 0], [-0.17, 0.17, 1], [0.09, 0.055], 6);
    decals(s);
  });
  // Dorsal spine: a raised conduit with louvres, a sensor dome and the whip antenna.
  s.skin(
    [
      section(-0.63, 0.026, 0.19, 0.228, { crown: 0.7, keel: 1 }),
      section(-0.44, 0.034, 0.22, 0.268, { crown: 0.7, keel: 1 }),
      section(-0.2, 0.034, 0.235, 0.276, { crown: 0.7, keel: 1 }),
      section(-0.03, 0.022, 0.235, 0.262, { crown: 0.7, keel: 1 }),
    ],
    slate
  );
  s.vent([-0.4, 0, 0.27], [1, 0, 0], [-0.03, 0, 1], [0.13, 0.036], 8);
  s.mark([-0.22, 0, 0.2775], [1, 0, 0], [0, 0, 1], [0.1, 0.012], light);
  s.turned(
    [-0.11, 0, 0.262],
    [0, 0, 1],
    [
      [0, 0.026],
      [0.012, 0.026],
      [0.024, 0.02],
      [0.032, 0.008],
    ],
    steel
  );
  s.rod([-0.53, 0.0, 0.24], [-0.6, 0, 0.375], 0.0042, steel);
  s.turned(
    [-0.6, 0, 0.37],
    [-0.45, 0, 1],
    [
      [0, 0.007],
      [0.012, 0.007],
    ],
    lamp,
    { sides: 6 }
  );
  s.turned(
    [-0.53, 0, 0.23],
    [0, 0, 1],
    [
      [0, 0.016],
      [0.018, 0.013],
    ],
    mech
  );
  s.mark([0.6, 0, 0.1165], [0, 1, 0], [0.25, 0, 1], [0.07, 0.024], amber);
  // Engine bulkhead: thrust ring, bolt circle and the four umbilical ports.
  s.turned(
    [-0.655, 0, 0.09],
    [-1, 0, 0],
    [
      [0, 0.118],
      [0.012, 0.118],
      [0.018, 0.11],
      [0.018, 0.078],
      [0.002, 0.07],
    ],
    (band) => (band < 3 ? steel : rubber),
    { caps: [mech, rubber], squash: 0.86 }
  );
  s.boltRing([-0.672, 0, 0.09], [-1, 0, 0], 0.093, 12, 0.007, mech);
  for (const [y, z] of [
    [0.075, 0.15],
    [-0.075, 0.15],
    [0.08, 0.03],
    [-0.08, 0.03],
  ] as const) {
    s.turned(
      [-0.66, y, z],
      [-1, 0, 0],
      [
        [0, 0.013],
        [0.02, 0.011],
      ],
      copper
    );
  }
  // Scanner socket at the end of the nose.
  s.turned(
    [0.655, 0, 0.052],
    [1, 0, 0],
    [
      [0, 0.052],
      [0.01, 0.052],
      [0.014, 0.046],
      [0.014, 0.03],
      [0.002, 0.026],
    ],
    (band) => (band < 3 ? steel : rubber),
    { caps: [mech, rubber], squash: 0.84 }
  );
}

/** The Scout's three legs, down on the deck at `floor`. */
export function scoutGear(s: Solid, floor: number): void {
  landingLeg(s, [0.42, 0, -0.045], [0.46, 0], floor, 0.9);
  s.pair(() => landingLeg(s, [-0.34, 0.1, -0.07], [-0.38, 0.2], floor));
}

/** Guide rods a module slides out on: hidden in its socket until the refit opens. */
function guideRods(
  s: Solid,
  at: readonly Vec3[],
  axis: Vec3,
  length: number,
  radius: number
): void {
  for (const point of at) {
    const inner: Vec3 = [
      point[0] - axis[0] * length,
      point[1] - axis[1] * length,
      point[2] - axis[2] * length,
    ];
    s.rod(inner, point, radius, steel);
    s.ring(inner, axis, radius * 1.25, radius * 0.4, copper);
  }
}

/** The port wing with `id` fitted. */
export function scoutWing(s: Solid, id: ShipModuleId): void {
  const roots = [-0.38, -0.24, -0.1].map((x): Vec3 => [x, 0.215, 0.045]);
  guideRods(s, roots, [0, 1, 0], 0.09, 0.0125);
  if (id === 'frame-gossamer') {
    gossamerWing(s);
  } else if (id === 'frame-bastion') {
    bastionWing(s);
  } else {
    surveyWing(s);
  }
}

function wingShoe(s: Solid): void {
  s.box([-0.24, 0.222, 0.045], [0.38, 0.028, 0.066], steel, { bevel: 0.008 });
  s.bolts([-0.4, 0.23, 0.079], [-0.08, 0.23, 0.079], [0, 0, 1], 8, 0.006, mech);
}

/** A two-tone delta: skin panels over a spar, a hinged flap, a lit leading edge and a tip pod. */
function surveyWing(s: Solid): void {
  wingShoe(s);
  s.plate(
    [
      [0.03, 0.225],
      [-0.33, 0.7],
      [-0.47, 0.7],
      [-0.4, 0.225],
    ],
    'xy',
    0.022,
    0.062,
    slate,
    { bevel: 0.01 }
  );
  // Leading edge: steel lip with the running light under it.
  s.rod([0.045, 0.225, 0.042], [-0.325, 0.71, 0.042], 0.014, steel);
  s.rod([0.058, 0.232, 0.042], [-0.318, 0.722, 0.042], 0.0062, light);
  // Skin panels, each a separate plate.
  s.plate(
    [
      [-0.0, 0.245],
      [-0.145, 0.435],
      [-0.215, 0.435],
      [-0.17, 0.245],
    ],
    'xy',
    0.06,
    0.078,
    paint,
    { bevel: 0.005 }
  );
  s.plate(
    [
      [-0.158, 0.45],
      [-0.335, 0.685],
      [-0.38, 0.685],
      [-0.225, 0.45],
    ],
    'xy',
    0.06,
    0.076,
    ceramic,
    { bevel: 0.005 }
  );
  s.plate(
    [
      [-0.185, 0.245],
      [-0.23, 0.435],
      [-0.385, 0.435],
      [-0.38, 0.245],
    ],
    'xy',
    0.06,
    0.074,
    ceramic,
    { bevel: 0.005 }
  );
  s.plate(
    [
      [-0.24, 0.45],
      [-0.395, 0.685],
      [-0.455, 0.685],
      [-0.4, 0.45],
    ],
    'xy',
    0.06,
    0.074,
    paint,
    { bevel: 0.005 }
  );
  // The flap, on its own hinge line.
  s.rod([-0.412, 0.24, 0.045], [-0.482, 0.68, 0.045], 0.011, mech);
  s.plate(
    [
      [-0.43, 0.25],
      [-0.492, 0.655],
      [-0.6, 0.655],
      [-0.55, 0.25],
    ],
    'xy',
    0.03,
    0.056,
    paint,
    { bevel: 0.008 }
  );
  s.mark([-0.55, 0.45, 0.0565], [-0.13, 1, 0], [0, 0, 1], [0.34, 0.016], amber);
  for (const y of [0.31, 0.45, 0.59]) {
    s.box([-0.418 - (y - 0.24) * 0.16, y, 0.06], [0.07, 0.016, 0.022], steel, { bevel: 0.004 });
  }
  s.vent([-0.29, 0.335, 0.075], [0, 1, 0], [0, 0, 1], [0.1, 0.05], 7);
  s.hatch([-0.325, 0.565, 0.0755], [0.6, -0.8, 0], [0, 0, 1], [0.075, 0.04], slate);
  stencilText(s, '07', [-0.118, 0.283, 0.0785], [-0.61, 0.79, 0], [0, 0, 1], 0.05);
  s.bolts([-0.03, 0.26, 0.078], [-0.14, 0.41, 0.078], [0, 0, 1], 6, 0.0042);
  s.bolts([-0.19, 0.47, 0.076], [-0.32, 0.67, 0.076], [0, 0, 1], 6, 0.0042);
  // Underside ribs and actuator fairings.
  for (const y of [0.3, 0.42, 0.54, 0.64]) {
    s.box([-0.28 - (y - 0.3) * 0.36, y, 0.014], [0.3 - (y - 0.3) * 0.36, 0.012, 0.02], mech, {
      bevel: 0.003,
    });
  }
  tipPod(s, ceramic);
  // Swept winglet.
  s.plate(
    [
      [-0.4, 0.07],
      [-0.62, 0.235],
      [-0.68, 0.235],
      [-0.62, 0.07],
    ],
    'xz',
    0.706,
    0.724,
    paint,
    { bevel: 0.005 }
  );
  s.rod([-0.398, 0.715, 0.075], [-0.618, 0.715, 0.236], 0.006, steel);
  s.mark([-0.6, 0.7242, 0.19], [1, 0, 0.0], [0, 1, 0], [0.07, 0.016], amber);
}

function tipPod(s: Solid, material: HeroMaterial): void {
  s.turned(
    [-0.68, 0.715, 0.045],
    [1, 0, 0],
    [
      [0, 0.02],
      [0.02, 0.03],
      [0.1, 0.034],
      [0.105, 0.029],
      [0.12, 0.029],
      [0.125, 0.036],
      [0.27, 0.036],
      [0.275, 0.03],
      [0.29, 0.03],
      [0.295, 0.034],
      [0.36, 0.022],
      [0.39, 0.01],
    ],
    (band) =>
      band === 2 || band === 3 || band === 7 || band === 8 ? steel : band > 9 ? light : material,
    { caps: [mech, light] }
  );
}

/** The Bastion wing's edges, root (0) to tip (1). */
const bastionLead = (t: number): Vec2 => [0.02 - 0.32 * t, 0.225 + 0.435 * t];
const bastionTail = (t: number): Vec2 => [-0.56 - 0.04 * t, 0.225 + 0.435 * t];

/**
 * An armoured box wing: two skins over ribs, open at the back so its rams, louvres and pipework
 * show, stacked slabs on top, wedge bricks and a ram bar along the front, a split skirt at the tip.
 */
function bastionWing(s: Solid): void {
  wingShoe(s);
  bastionFrame(s);
  bastionBays(s);
  bastionFront(s);
  bastionArmour(s);
  bastionSkirt(s);
}

function bastionFrame(s: Solid): void {
  const inset = (at: Vec2, x: number): Vec2 => [at[0] + x, at[1]];
  const skin = (from: number, to: number, x: number) =>
    s.plate(
      [
        inset(bastionLead(0), -0.03),
        inset(bastionLead(1), -0.03),
        inset(bastionTail(1), x),
        inset(bastionTail(0), x),
      ],
      'xy',
      from,
      to,
      slate,
      { bevel: 0.005 }
    );
  skin(-0.02, -0.004, 0.012);
  skin(0.055, 0.072, -0.012);
  for (const t of [0.03, 0.265, 0.5, 0.735, 0.97]) {
    const [front, y] = bastionLead(t);
    const [back] = bastionTail(t);
    s.box([(front + back) / 2, y, 0.026], [front - back - 0.05, 0.012, 0.066], mech, {
      bevel: 0.002,
    });
    // Each rib ends in a bolted flange across the trailing edge, and a stiffener under the wing.
    s.box([back + 0.008, y, 0.026], [0.014, 0.034, 0.058], steel, { bevel: 0.004 });
    s.bolts([back, y, 0.044], [back, y, 0.008], [-1, 0, 0], 2, 0.0062, mech);
    s.box([(front + back) / 2 - 0.04, y, -0.027], [0.36 - t * 0.1, 0.02, 0.016], steel, {
      bevel: 0.004,
    });
  }
  for (const z of [0.0635, -0.012]) {
    const [root, tip] = [bastionTail(0), bastionTail(1)];
    s.rod([root[0] - 0.006, root[1], z], [tip[0] - 0.006, tip[1], z], 0.0075, steel);
  }
}

/** What stands between the ribs, seen from behind: a different trade in every bay. */
function bastionBays(s: Solid): void {
  const aft: Vec3 = [-1, 0, 0];
  const span: Vec3 = [0, 1, 0];
  const bays = [0.1475, 0.3825, 0.6175, 0.8525].map((t) => bastionTail(t));
  for (const [x, y] of bays) {
    s.box([x + 0.075, y, 0.026], [0.02, 0.1, 0.06], rubber, { bevel: 0.002 });
  }
  const [ram, louvre, relays, pipes] = bays as [Vec2, Vec2, Vec2, Vec2];
  // Twin jacks that take a ram's shock.
  for (const z of [0.042, 0.012]) {
    s.rod([ram[0] + 0.06, ram[1] - 0.034, z], [ram[0] + 0.012, ram[1] - 0.034, z], 0.011, amber);
    s.rod([ram[0] + 0.012, ram[1] - 0.03, z], [ram[0] + 0.012, ram[1] + 0.034, z], 0.0085, steel);
    s.rod([ram[0] + 0.02, ram[1] - 0.012, z], [ram[0] + 0.02, ram[1] + 0.034, z], 0.0115, mech);
  }
  s.vent([louvre[0] + 0.03, louvre[1], 0.026], span, aft, [0.076, 0.044], 7);
  s.greeble([relays[0] + 0.056, relays[1], 0.026], span, aft, [0.08, 0.052], 10, 91, 0.04);
  for (const [k, z] of [0.044, 0.028, 0.012].entries()) {
    s.pipe(
      [
        [pipes[0] + 0.06, pipes[1] - 0.03 + k * 0.006, z],
        [pipes[0] + 0.022, pipes[1] - 0.022 + k * 0.006, z],
        [pipes[0] + 0.022, pipes[1] + 0.02 - k * 0.006, z],
        [pipes[0] + 0.06, pipes[1] + 0.03 - k * 0.006, z],
      ],
      0.006,
      k === 1 ? rubber : copper,
      8
    );
  }
}

function bastionFront(s: Solid): void {
  // Wedge bricks shoulder to shoulder behind the bar, each bolted through its face.
  const angle = (Math.atan2(0.435, -0.32) * 180) / Math.PI;
  for (let k = 0; k < 5; k++) {
    const [x, y] = bastionLead(0.1 + k * 0.2);
    s.within({ at: [x - 0.012, y, 0.026], turn: [angle, 0, 0] }, () => {
      s.box([0, -0.012, 0], [0.1, 0.05, 0.094], k % 2 === 0 ? ceramic : paint, {
        bevel: 0.009,
        taper: [0.96, 0.6],
        shift: [0, 0.012],
      });
      s.box([0, -0.012, 0.047], [0.05, 0.02, 0.006], steel, { bevel: 0.002 });
      s.bolts([-0.034, -0.03, 0.006], [0.034, -0.03, 0.006], [0, -1, 0.3], 2, 0.0068, mech);
    });
  }
  // The ram bar on its stand-offs.
  s.rod([0.085, 0.225, 0.026], [-0.265, 0.7, 0.026], 0.026, steel);
  for (const t of [0.1, 0.36, 0.62, 0.88]) {
    const x = 0.085 - 0.35 * t;
    const y = 0.225 + 0.475 * t;
    s.ring([x, y, 0.026], [-0.35, 0.475, 0], 0.0275, 0.0062, amber);
    s.box([x - 0.028, y - 0.02, 0.026], [0.05, 0.03, 0.03], mech, { bevel: 0.006 });
  }
}

const BASTION_SLABS: readonly (readonly [readonly Vec2[], HeroMaterial, number])[] = [
  [
    [
      [-0.045, 0.24],
      [-0.15, 0.395],
      [-0.29, 0.395],
      [-0.265, 0.24],
    ],
    ceramic,
    0.132,
  ],
  [
    [
      [-0.165, 0.41],
      [-0.265, 0.55],
      [-0.4, 0.55],
      [-0.32, 0.41],
    ],
    paint,
    0.124,
  ],
  [
    [
      [-0.278, 0.565],
      [-0.33, 0.645],
      [-0.47, 0.645],
      [-0.42, 0.565],
    ],
    ceramic,
    0.116,
  ],
  [
    [
      [-0.285, 0.24],
      [-0.31, 0.395],
      [-0.42, 0.395],
      [-0.42, 0.24],
    ],
    paint,
    0.12,
  ],
  [
    [
      [-0.335, 0.41],
      [-0.415, 0.55],
      [-0.55, 0.55],
      [-0.51, 0.41],
    ],
    ceramic,
    0.112,
  ],
  [
    [
      [-0.44, 0.24],
      [-0.44, 0.395],
      [-0.56, 0.395],
      [-0.55, 0.24],
    ],
    slate,
    0.108,
  ],
];

/** Slabs in two courses, a dark backing plate and the armour proper, with a raised face and lifting lugs. */
function bastionArmour(s: Solid): void {
  for (const [index, [outline, material, top]] of BASTION_SLABS.entries()) {
    const cx = outline.reduce((sum, p) => sum + p[0], 0) / 4;
    const cy = outline.reduce((sum, p) => sum + p[1], 0) / 4;
    const drawn = (share: number) =>
      outline.map(([x, y]): Vec2 => [x + (cx - x) * share, y + (cy - y) * share]);
    s.plate(outline, 'xy', 0.068, 0.088, mech, { bevel: 0.004 });
    s.plate(drawn(0.05), 'xy', 0.086, top, material, { bevel: 0.011 });
    s.plate(drawn(0.42), 'xy', top - 0.001, top + 0.0065, material, { bevel: 0.003 });
    for (const [x, y] of drawn(0.24)) {
      s.bolts([x, y, top], [x, y, top], [0, 0, 1], 1, 0.0072, mech);
    }
    if (index % 2 === 0) {
      s.within({ at: [cx, cy, top + 0.006], turn: [index * 40, 0, 0] }, () => {
        s.pipe(
          [
            [-0.018, 0, 0],
            [-0.015, 0, 0.011],
            [0.015, 0, 0.011],
            [0.018, 0, 0],
          ],
          0.0035,
          steel,
          7
        );
      });
    }
  }
  s.hazard([-0.5, 0.318, 0.1155], [0, 1, 0], [0, 0, 1], [0.075, 0.034], 4);
  stencilText(s, '07', [-0.13, 0.285, 0.1392], [-0.3, 0.95, 0], [0, 0, 1], 0.045, rubber);
}

/** The skirt: three slabs hung edge-on from a frame past the tip, braced back to the wing. */
function bastionSkirt(s: Solid): void {
  const leaves: readonly (readonly [readonly Vec2[], HeroMaterial])[] = [
    [
      [
        [-0.262, 0],
        [-0.322, 0.142],
        [-0.386, 0.147],
        [-0.386, -0.062],
        [-0.336, -0.062],
      ],
      ceramic,
    ],
    [
      [
        [-0.397, 0.148],
        [-0.527, 0.158],
        [-0.527, -0.07],
        [-0.397, -0.07],
      ],
      paint,
    ],
    [
      [
        [-0.538, 0.159],
        [-0.606, 0.164],
        [-0.668, 0],
        [-0.606, -0.062],
        [-0.538, -0.062],
      ],
      ceramic,
    ],
  ];
  for (const z of [-0.03, 0.11]) {
    s.box([-0.47, 0.686, z], [0.34, 0.016, 0.022], steel, { bevel: 0.004 });
  }
  for (const x of [-0.34, -0.46, -0.58]) {
    s.box([x, 0.668, 0.03], [0.026, 0.04, 0.05], mech, { bevel: 0.005 });
    s.rod([x, 0.64, 0.066], [x, 0.688, 0.112], 0.007, steel);
    s.rod([x, 0.64, -0.012], [x, 0.688, -0.03], 0.007, steel);
  }
  for (const [outline, material] of leaves) {
    s.plate(outline, 'xz', 0.692, 0.73, material, { bevel: 0.01 });
    const cx = outline.reduce((sum, p) => sum + p[0], 0) / outline.length;
    const cz = outline.reduce((sum, p) => sum + p[1], 0) / outline.length;
    const near = (share: number) =>
      outline.map(([x, z]): Vec2 => [x + (cx - x) * share, z + (cz - z) * share]);
    s.plate(near(0.34), 'xz', 0.729, 0.739, material, { bevel: 0.004 });
    for (const [x, z] of near(0.2)) {
      s.bolts([x, 0.73, z], [x, 0.73, z], [0, 1, 0], 1, 0.0062, mech);
    }
  }
  s.vent([-0.462, 0.7395, 0.002], [1, 0, 0], [0, 1, 0], [0.062, 0.05], 6);
  s.mark([-0.462, 0.7396, 0.082], [1, 0, 0], [0, 1, 0], [0.076, 0.012], light);
  s.hazard([-0.462, 0.7315, -0.052], [1, 0, 0], [0, 1, 0], [0.1, 0.016], 6);
}

/** An open lattice: spars and ribs with gold film stretched between them. */
function gossamerWing(s: Solid): void {
  wingShoe(s);
  const lead = (t: number): Vec3 => [0.03 - 0.39 * t, 0.23 + 0.47 * t, 0.045];
  const mid = (t: number): Vec3 => [-0.24 - 0.21 * t, 0.23 + 0.47 * t, 0.05];
  const tail = (t: number): Vec3 => [-0.42 - 0.17 * t, 0.23 + 0.47 * t, 0.045];
  s.truss(lead(0), lead(1), 0.016, 9, 0.0052, steel);
  s.rod(tail(0), tail(1), 0.008, ceramic);
  s.rod(mid(0), mid(1), 0.0095, ceramic);
  s.rod([0.052, 0.236, 0.047], [-0.342, 0.71, 0.047], 0.0055, light);
  const stations = [0.06, 0.3, 0.54, 0.78, 1];
  for (const [index, t] of stations.entries()) {
    s.rod(lead(t), tail(t), 0.0065, index % 2 === 0 ? steel : ceramic);
    s.ring(mid(t), [0, 1, 0], 0.011, 0.004, amber);
    const next = stations[index + 1];
    if (next !== undefined) {
      const film = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, material: HeroMaterial) => {
        const cx = (a[0] + b[0] + c[0] + d[0]) / 4;
        const cy = (a[1] + b[1] + c[1] + d[1]) / 4;
        s.plate(
          [a, b, c, d].map((p) => [cx + (p[0] - cx) * 0.88, cy + (p[1] - cy) * 0.86] as const),
          'xy',
          0.043,
          0.049,
          material,
          { bevel: 0.0015 }
        );
      };
      film(lead(t), lead(next), mid(next), mid(t), index % 2 === 0 ? HERO.foil : paint);
      film(mid(t), mid(next), tail(next), tail(t), index % 2 === 0 ? paint : HERO.foil);
      s.rod(mid(t), lead(next), 0.0032, steel);
      s.rod(mid(next), tail(t), 0.0032, steel);
    }
  }
  // A tall whisker fin and a needle tip.
  s.rod([-0.36, 0.71, 0.045], [-0.66, 0.725, 0.33], 0.0062, steel);
  s.rod([-0.58, 0.71, 0.045], [-0.66, 0.725, 0.33], 0.005, steel);
  s.plate(
    [
      [-0.42, 0.075],
      [-0.628, 0.272],
      [-0.652, 0.272],
      [-0.575, 0.075],
    ],
    'xz',
    0.712,
    0.717,
    paint,
    { bevel: 0.0015 }
  );
  s.turned(
    [-0.66, 0.714, 0.045],
    [1, 0, 0],
    [
      [0, 0.008],
      [0.05, 0.014],
      [0.25, 0.014],
      [0.36, 0.004],
    ],
    ceramic,
    {
      caps: [light, light],
    }
  );
}
