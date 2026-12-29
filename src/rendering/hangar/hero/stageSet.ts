/**
 * The hangar bay round the hero model: a turntable pedestal the ship stands
 * on, carrying the measured grid's fore and port marks, and the bay behind it:
 * sealed floor, a ribbed back wall with its blast door, service arms, gantries
 * and stores. The pedestal turns with the model. The bay never moves, and the
 * camera only ever looks across it toward +y, so it is built as a set.
 */

import type { ShipKitId } from '../../../../shared-types';
import type { HeroShape } from './heroShape';
import { HERO, Solid, type Vec3 } from './solid';
import { stencilLength, stencilText } from './stencil';

const { paint, ceramic, steel, mech, light, rubber, copper, amber, slate, lamp, stencil, faded } =
  HERO;
const FORE: Vec3 = [1, 0, 0];
const UP: Vec3 = [0, 0, 1];

/** The deck's radius and the pedestal's height, in model units. */
export const PEDESTAL = { radius: 1.24, height: 0.24 } as const;

/** Where the bay's lamps hang: the stage gives each a soft halo. */
export const BAY_LAMPS: readonly {
  readonly at: Vec3;
  readonly warm: boolean;
  readonly radius: number;
}[] = [
  { at: [-2.55, 2.5, 1.02], warm: true, radius: 0.42 },
  { at: [2.55, 2.5, 1.02], warm: true, radius: 0.42 },
  { at: [-1.05, 4.05, 0.98], warm: false, radius: 0.6 },
  { at: [1.05, 4.05, 0.98], warm: false, radius: 0.6 },
  { at: [-1.86, 0.55, 0.62], warm: true, radius: 0.2 },
  { at: [1.86, 0.55, 0.62], warm: true, radius: 0.2 },
];

/** The turntable and each axis's name painted on it, in `AXIS_NAMES` order, drawn apart so a name can go out. */
export interface Turntable {
  readonly pedestal: HeroShape;
  readonly names: readonly HeroShape[];
}

/** The deck's axes, each named on one side of its line, a quarter turn apart. */
const AXIS_NAMES = ['FORE', 'PORT', 'AFT', 'STBD'] as const;
const NAME_HEIGHT = 0.068;
/** A name's box in its own axis's frame: in from the deck's lip and beside the line. */
function nameBox(text: string): { x: number; y: number; length: number } {
  const length = stencilLength(text, NAME_HEIGHT);
  return { x: PEDESTAL.radius - 0.43 - NAME_HEIGHT, y: -0.035 - length, length };
}

/** The corners of each axis's name on the deck, before the turntable turns. */
export const AXIS_NAME_CORNERS: readonly (readonly (readonly [x: number, y: number])[])[] =
  AXIS_NAMES.map((text, quarter) => {
    const { x, y, length } = nameBox(text);
    const [c, s] = [[1, 0, -1, 0][quarter] as number, [0, 1, 0, -1][quarter] as number];
    return [x, x + NAME_HEIGHT].flatMap((u) =>
      [y, y + length].map((v) => [c * u - s * v, s * u + c * v] as const)
    );
  });

/** The turntable, its deck at `deck`; `spacing` model units on the grid are `metres` metres. */
function turntable(deck: number, spacing: number, metres: number): Turntable {
  const s = new Solid(41);
  const { radius: r, height: h } = PEDESTAL;
  s.turned(
    [0, 0, deck - h],
    UP,
    [
      [0, r + 0.06],
      [0.03, r + 0.09],
      [0.07, r + 0.09],
      [0.085, r + 0.03],
      [0.15, r + 0.03],
      [0.165, r + 0.075],
      [h - 0.02, r + 0.075],
      [h, r + 0.05],
      [h, r],
    ],
    // A dark plinth: only the thin chamfer round the deck is bare steel, so the ship outshines it.
    (band) => (band === 6 ? steel : band === 3 ? slate : mech),
    { sides: 96, caps: [null, HERO.deck] }
  );
  // Lamps recessed in the waist, and tread plates and bolts on the lip.
  for (let k = 0; k < 24; k++) {
    const angle = ((k + 0.5) / 24) * 360;
    s.within({ turn: [angle, 0, 0] }, () => {
      s.box([r + 0.034, 0, deck - h + 0.118], [0.02, 0.17, 0.034], k % 2 === 0 ? lamp : mech, {
        bevel: 0.006,
      });
      s.bolts([r + 0.026, 0.09, deck], [r + 0.026, 0.09, deck], UP, 1, 0.009, mech);
    });
  }
  // Each axis is named on one side of its line, far enough in that the foot bar and the callouts
  // leave it readable, with an arrowhead closing the line; the fore line's distances run along
  // its other side.
  const mark = 0.0015;
  const names = AXIS_NAMES.map((text, quarter) => {
    const turn = quarter * 90;
    const material = text === 'FORE' ? light : stencil;
    const painted = new Solid(47);
    painted.within({ turn: [turn, 0, 0] }, () => {
      const { x, y } = nameBox(text);
      stencilText(painted, text, [x, y, deck + mark], [0, 1, 0], UP, NAME_HEIGHT, material);
    });
    s.within({ turn: [turn, 0, 0] }, () => {
      s.mesh(
        [
          [r - 0.13, 0.04, deck + mark],
          [r - 0.13, -0.04, deck + mark],
          [r - 0.05, 0, deck + mark],
        ],
        [{ at: [0, 1, 2], material }]
      );
    });
    return painted.finish();
  });
  for (let k = 1; k * spacing < r - 0.2; k++) {
    // From just past the nose gear out.
    if (k * spacing > 0.45) {
      stencilText(
        s,
        `${k * metres}`,
        [k * spacing + 0.012, 0.03, deck + mark],
        [0, 1, 0],
        UP,
        0.045,
        stencil
      );
    }
  }
  return { pedestal: s.finish(), names };
}

const turntables = new Map<ShipKitId | 'item', Turntable>();

/** The turntable for a subject, built once per grid scale. */
export function stageTurntable(
  key: ShipKitId | 'item',
  deck: number,
  grid: { metres: number; spacing: number }
): Turntable {
  let made = turntables.get(key);
  if (!made) {
    made = turntable(deck, grid.spacing, grid.metres);
    turntables.set(key, made);
  }
  return made;
}

function floor(s: Solid, z: number): void {
  // One dark sealed slab, cut only by expansion joints: the ship is the one busy thing here.
  // It is laid in tiles so no one facet reaches behind the camera.
  for (let i = -6; i < 6; i++) {
    for (let j = -5; j < 6; j++) {
      s.mark([(i + 0.5) * 1.1, 0.4 + j, z], FORE, UP, [1.1, 1], HERO.floor);
    }
  }
  const joint = z + 0.0015;
  for (let i = -6; i < 6; i++) {
    for (const y of [-3.2, -1.7, 1.95, 3.3]) {
      s.mark([(i + 0.5) * 1.1, y, joint], FORE, UP, [1.1, 0.014], rubber);
    }
  }
  for (let j = -5; j < 6; j++) {
    for (const x of [-4.4, -2.2, 2.2, 4.4]) {
      s.mark([x, 0.4 + j, joint], [0, 1, 0], UP, [1, 0.014], rubber);
    }
  }
  // One slim trench drain and one flush service lid: both dark, neither alike.
  const [drain, lid] = STEAM_VENTS;
  s.vent([drain[0], drain[1], z + 0.002], [0, 1, 0], UP, [0.075, 0.8], 14, HERO.floor);
  s.hatch([lid[0], lid[1], z + 0.002], [0.8, 0.6, 0], UP, [0.34, 0.26], HERO.floor);
  // Painted lanes: hazard arcs at the turntable's corners and a taxi line out to the door.
  for (let k = 0; k < 40; k++) {
    if (k % 10 > 3) {
      continue;
    }
    const angle = ((k + 3.5) / 40) * Math.PI * 2;
    const r = PEDESTAL.radius + 0.3;
    s.mark(
      [Math.cos(angle) * r, Math.sin(angle) * r, joint],
      [-Math.sin(angle), Math.cos(angle), 0],
      UP,
      [0.13, 0.034],
      amber
    );
  }
  floorMarks(s, joint + 0.001);
}

/** The bay's few big marks, and the traffic that has worn them: its number, the lane out and the way to the doors. */
function floorMarks(s: Solid, z: number): void {
  const number = 1.25;
  stencilText(s, '07', [-stencilLength('07', number) / 2, 3.35, z], FORE, UP, number, faded);
  for (const side of [-1, 1]) {
    // The lane's edge, broken where the tug turns off it.
    for (const [from, to] of [
      [1.75, 2.5],
      [2.62, 4.1],
    ] as const) {
      s.mark([side * 1.32, (from + to) / 2, z], [0, 1, 0], UP, [to - from, 0.1], faded);
    }
    // Three broad chevrons toward the doors.
    for (let k = 0; k < 3; k++) {
      for (const arm of [-1, 1]) {
        const x = side * 3.05 + arm * 0.24;
        s.mark([x, 2.5 + k * 0.55, z], FORE, UP, [0.17, 0.4], faded, arm * -1.15);
      }
    }
  }
  // Tyre tracks swing off the lane to the stores, taking the paint with them.
  for (const [cx, cy, r, from, to] of [
    [2.5, 3.5, 2.05, 186, 264],
    [2.5, 3.5, 2.3, 184, 262],
    [-2.7, 3.9, 2.2, 276, 350],
    [-2.7, 3.9, 2.45, 278, 352],
  ] as const) {
    const steps = 24;
    const path = Array.from({ length: steps + 1 }, (_, k): Vec3 => {
      const turn = ((from + (k / steps) * (to - from)) * Math.PI) / 180;
      return [cx + Math.cos(turn) * r, cy + Math.sin(turn) * r, z + 0.0015];
    });
    s.streak(path, 0.13, HERO.floor, 0.42);
  }
  // What has been dragged over it.
  for (const [x, y, turn, length, width] of [
    [-0.42, 2.55, 0.5, 0.9, 0.16],
    [-0.2, 2.98, 0.42, 1.2, 0.1],
    [0.5, 2.7, 2.6, 1.0, 0.14],
    [0.7, 3.12, 2.74, 0.8, 0.08],
    [-1.3, 3.2, 1.2, 0.8, 0.12],
    [1.33, 2.2, 1.9, 0.7, 0.14],
    [3.1, 2.8, 0.3, 1.1, 0.13],
    [-3.0, 3.1, 2.9, 1.2, 0.16],
  ] as const) {
    const [dx, dy] = [(Math.cos(turn) * length) / 2, (Math.sin(turn) * length) / 2];
    const at = z + 0.001;
    s.streak(
      [
        [x - dx, y - dy, at],
        [x - dx * 0.3, y - dy * 0.3 + 0.02, at],
        [x + dx * 0.4, y + dy * 0.4 + 0.02, at],
        [x + dx, y + dy, at],
      ],
      width,
      HERO.floor,
      0.72
    );
  }
  // Oil and coolant, soaked in for years.
  for (const [x, y, rx, ry, turn, open] of [
    [-1.75, 1.45, 0.62, 0.34, 24, 0.45],
    [1.55, 1.75, 0.5, 0.26, -30, 0.55],
    [-3.6, 1.2, 0.8, 0.45, 60, 0.5],
    [3.4, 1.35, 0.7, 0.5, 10, 0.55],
  ] as const) {
    s.shade([x, y, z + 0.002], [rx, ry], HERO.floor, turn, open);
  }
}

function backWall(s: Solid, z: number): void {
  const y = 4.5;
  s.box([0, y + 0.2, z + 1.2], [13, 0.3, 2.4], slate, { bevel: 0.02 });
  // The blast door: two leaves in a hazard-striped frame, a lit seam between them.
  for (const side of [-1, 1]) {
    s.box([side * 0.62, y, z + 0.62], [1.2, 0.14, 1.24], mech, { bevel: 0.03 });
    // One big plate between two ribs, half of the bay's number across it.
    s.box([side * 0.62, y - 0.08, z + 0.63], [1.04, 0.05, 0.78], slate, { bevel: 0.03 });
    for (const level of [0.13, 1.13]) {
      s.box([side * 0.62, y - 0.09, z + level], [1.12, 0.09, 0.13], steel, { bevel: 0.025 });
    }
    s.bolts(
      [side * 0.18, y - 0.105, z + 0.95],
      [side * 1.06, y - 0.105, z + 0.95],
      [0, -1, 0],
      6,
      0.014,
      mech
    );
    const digit = side < 0 ? '0' : '7';
    const tall = 0.6;
    stencilText(
      s,
      digit,
      [side * 0.62 - stencilLength(digit, tall) / 2, y - 0.1055, z + 0.6 + tall / 2],
      FORE,
      [0, -1, 0],
      tall,
      faded
    );
    s.box([side * 1.36, y - 0.06, z + 0.72], [0.22, 0.3, 1.5], steel, { bevel: 0.03 });
    s.within({ at: [side * 1.36, y - 0.212, z + 0.7], turn: [0, 90, 0] }, () => {
      s.hazard([0, 0, 0], FORE, [0, -1, 0], [1.2, 0.12], 14);
    });
    s.box([side * 1.05, 4.08, 0.98], [0.5, 0.07, 0.05], light, { bevel: 0.01 });
    s.box([side * 1.05, 4.13, 0.98], [0.58, 0.05, 0.11], mech, { bevel: 0.01 });
  }
  s.box([0, y - 0.09, z + 0.62], [0.025, 0.05, 1.2], lamp, { bevel: 0.006 });
  s.box([0, y - 0.06, z + 1.5], [3.0, 0.34, 0.2], steel, { bevel: 0.03 });
  s.box([0, y - 0.24, z + 1.5], [0.86, 0.04, 0.15], mech, { bevel: 0.012 });
  const name = 0.09;
  stencilText(
    s,
    'BAY 07',
    [-stencilLength('BAY 07', name) / 2, y - 0.261, z + 1.5 - name / 2],
    FORE,
    [0, -1, 0],
    name,
    stencil
  );
  // Ribs, conduits and strip lights along the wall.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const x = side * (2.0 + k * 1.05);
      s.box([x, y - 0.08, z + 1.1], [0.16, 0.34, 2.2], mech, { bevel: 0.03 });
      s.box([x + side * 0.5, y + 0.03, z + 0.5], [0.72, 0.1, 0.7], k % 2 === 0 ? ceramic : paint, {
        bevel: 0.03,
      });
      s.vent([x + side * 0.5, y - 0.021, z + 0.5], FORE, [0, -1, 0], [0.46, 0.3], 9);
      s.box([x + side * 0.5, y - 0.02, z + 1.05], [0.62, 0.05, 0.04], lamp, { bevel: 0.008 });
    }
    s.pipe(
      [
        [side * 1.6, y - 0.18, z + 1.24],
        [side * 3, y - 0.18, z + 1.24],
        [side * 6, y - 0.18, z + 1.24],
      ],
      0.05,
      copper,
      16,
      3
    );
    s.pipe(
      [
        [side * 1.6, y - 0.18, z + 1.38],
        [side * 3, y - 0.18, z + 1.38],
        [side * 6, y - 0.18, z + 1.38],
      ],
      0.035,
      steel,
      14,
      3
    );
  }
}

/** A jointed service arm on a column, its work lamp turned to the turntable. */
function serviceArm(s: Solid, z: number): void {
  s.box([2.35, 0.72, z + 0.06], [0.42, 0.42, 0.12], mech, { bevel: 0.03 });
  s.hazard([2.35, 0.505, z + 0.07], FORE, [0, -1, 0], [0.38, 0.07], 7);
  s.turned(
    [2.35, 0.72, z + 0.12],
    UP,
    [
      [0, 0.142],
      [0.012, 0.152],
      [0.2, 0.152],
      [0.212, 0.146],
      [0.226, 0.146],
      [0.28, 0.1],
      [0.29, 0.088],
    ],
    (band) => (band === 0 || band === 3 ? amber : band > 4 ? steel : slate),
    { sides: 48 }
  );
  const shoulder: Vec3 = [2.35, 0.72, z + 0.42];
  const elbow: Vec3 = [2.5, 0.68, z + 1.12];
  const wrist: Vec3 = [1.92, 0.57, z + 1.2];
  for (const joint of [shoulder, elbow, wrist]) {
    s.turned(
      [joint[0], joint[1] - 0.09, joint[2]],
      [0, 1, 0],
      [
        [0, 0.058],
        [0.006, 0.078],
        [0.02, 0.09],
        [0.082, 0.09],
        [0.084, 0.084],
        [0.096, 0.084],
        [0.098, 0.09],
        [0.16, 0.09],
        [0.174, 0.078],
        [0.18, 0.058],
      ],
      (band) => (band > 2 && band < 6 ? rubber : steel),
      { sides: 40 }
    );
  }
  s.truss(shoulder, elbow, 0.05, 5, 0.014, paint);
  s.truss(elbow, wrist, 0.042, 4, 0.012, paint);
  s.pipe(
    [
      [2.42, 0.8, z + 0.3],
      [2.66, 0.8, z + 0.76],
      [2.5, 0.78, z + 1.2],
      [2.1, 0.68, z + 1.28],
    ],
    0.018,
    rubber,
    14
  );
  s.turned(
    wrist,
    [-0.35, -0.12, -0.7],
    [
      [0.02, 0.05],
      [0.08, 0.05],
      [0.095, 0.058],
      [0.115, 0.074],
      [0.14, 0.085],
      [0.17, 0.09],
      [0.176, 0.086],
      [0.166, 0.076],
    ],
    (band) => (band < 6 ? steel : mech),
    { sides: 40, caps: [mech, lamp] }
  );
}

/** A pressure tank's domed end, from its tip to where the barrel starts. */
const TANK_END: readonly (readonly [along: number, radius: number])[] = [
  [0, 0.03],
  [0.004, 0.066],
  [0.017, 0.104],
  [0.036, 0.134],
  [0.06, 0.156],
  [0.09, 0.17],
];

function stores(s: Solid, z: number): void {
  // Port side: a fuel rack; starboard: crates and a tool cart.
  for (const [k, y] of [1.75, 2.15].entries()) {
    s.turned(
      [-2.95, y, z + 0.3],
      FORE,
      [
        ...TANK_END,
        [0.3, 0.17],
        [0.4, 0.17],
        ...TANK_END.map(([along, radius]) => [0.7 - along, radius] as const).reverse(),
      ],
      // Dark, so the ship outshines them, with one amber band.
      (band) => (band === TANK_END.length - 1 && k === 0 ? amber : slate),
      { sides: 48 }
    );
    for (const x of [-2.8, -2.4]) {
      s.ring([x, y, z + 0.3], FORE, 0.175, 0.012, mech);
      s.box([x, y, z + 0.07], [0.06, 0.34, 0.14], steel, { bevel: 0.012 });
    }
  }
  s.pipe(
    [
      [-2.25, 1.75, z + 0.3],
      [-1.95, 1.6, z + 0.1],
      [-1.75, 1.2, z + 0.03],
      [-1.45, 0.8, z + 0.03],
    ],
    0.03,
    rubber,
    18
  );
  for (const [x, y, size, material, level] of [
    [2.6, 1.95, 0.44, paint, 0],
    [3.1, 2.05, 0.4, slate, 0],
    [2.7, 1.98, 0.34, amber, 0.44],
    [3.0, 2.6, 0.5, ceramic, 0],
  ] as const) {
    s.box([x, y, z + level + size / 2], [size, size, size], material, { bevel: 0.03 });
    for (const offset of [-0.3, 0.3]) {
      s.box([x + size * offset, y, z + level + size / 2], [0.04, size + 0.02, size + 0.02], mech, {
        bevel: 0.008,
      });
    }
  }
  // Gantry columns with warm lamp heads.
  for (const side of [-1, 1]) {
    s.box([side * 2.55, 2.7, z + 0.05], [0.4, 0.4, 0.1], mech, { bevel: 0.02 });
    s.truss([side * 2.55, 2.7, z + 0.1], [side * 2.55, 2.7, z + 1.6], 0.09, 8, 0.02, steel);
    s.box([side * 2.55, 2.56, 1.02], [0.36, 0.1, 0.16], mech, { bevel: 0.02 });
    s.box([side * 2.55, 2.505, 1.02], [0.3, 0.02, 0.1], lamp, { bevel: 0.006 });
  }
}

/** Floor vents that let off steam, and the bench where something is always being welded. */
export const STEAM_VENTS: readonly [Vec3, Vec3] = [
  [-1.42, 1.5, 0],
  [1.5, 1.72, 0],
];
export const WELD: Vec3 = [2.02, 2.3, 0.02];

/** The ground crew at work: where each stands, which way they face, degrees, and what they are at. */
const CREW: readonly { part: string; at: readonly [x: number, y: number]; turn: number }[] = [
  { part: 'bay-welder', at: [WELD[0] - 0.05, WELD[1] - 0.03], turn: 28 },
  { part: 'bay-crew', at: [-1.62, 1.42], turn: -42 },
];
const CREW_SIZE = 1.25;

let bay: HeroShape | null = null;

/** Build the bay a piece at a step, for a page with a picture to keep moving meanwhile. */
export function* raiseBay(deck: number): Generator<void, HeroShape> {
  if (!bay) {
    const s = new Solid(43);
    const z = deck - PEDESTAL.height;
    floor(s, z);
    yield;
    backWall(s, z);
    yield;
    serviceArm(s, z);
    yield;
    s.within({ scale: [-1, 1, 1] }, () => serviceArm(s, z));
    yield;
    stores(s, z);
    yield;
    for (const { part, at, turn } of CREW) {
      // The key stands up and to the left: a figure's shadow leaves its boots and lies away from it,
      // toward the viewer's right, softer and thinner as it goes.
      s.shade([at[0] + 0.13, at[1] - 0.085, z + 0.002], [0.16, 0.042], HERO.floor, -33, 0.42);
      s.shade([at[0] + 0.012, at[1] - 0.008, z + 0.003], [0.058, 0.04], HERO.floor, -33);
      s.within({ at: [at[0], at[1], z], turn: [turn, 0, 0], scale: CREW_SIZE }, () => s.cast(part));
    }
    bay = s.finish();
  }
  return bay;
}

/** The bay with its floor under a pedestal whose deck is at `deck`. */
export function stageBay(deck: number): HeroShape {
  const raising = raiseBay(deck);
  let step = raising.next();
  while (!step.done) {
    step = raising.next();
  }
  return step.value;
}
