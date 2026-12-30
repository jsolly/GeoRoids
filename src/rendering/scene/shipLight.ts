/**
 * How a crew hull takes light in play. The hull is a baked picture of its play
 * model (`shipBake.ts`); every frame each renderer lights it with the rules here, so the
 * key, the roll, the pilot's colour, the engines, the guns and a blow all still work on it.
 *
 * The hull is the brightest, highest-contrast thing on screen, and it is lit as one body with a
 * ridge down its spine: at any heading one side is plainly lit and the other plainly dark. The
 * dark side fills with cool light in the pilot's colour, never black, and a thin rim of light runs
 * inside the outline on that side alone; only the recesses between the parts go near black. Roll is made plain in light as well as in shape: the
 * lights turn further than the hull does, the side that rises brightens and the side that drops
 * falls into shade.
 *
 * `HullLight` is the light per texel on numbers, for the Canvas 2D twin; `HULL_LIGHT_GLSL`
 * is the same rules for the WebGL2 tile shader. Change both together.
 */

import type { ShipKitId } from '../../../shared-types';
import { burstLightOn } from './burstLights';
import type { HullRow, SceneFrame } from './sceneFrame';
import { glslFloat, glslVec3, KEY_LIGHT, type Rgb } from './shading';
import {
  FINISH_RANGE,
  GIMBAL,
  GIMBAL_LENGTH,
  gimbalAt,
  HAULER_DECK,
  HULL_DEPTH,
  HULL_HIGH,
  HULL_LOOM,
  HULL_LOW,
  HULL_MAP,
  HULL_REACH,
  HULL_ROLL,
  type ShipBake,
} from './shipPictures';

export const SHIP_LIGHT = {
  key: [1.04, 0.99, 0.92] as Rgb,
  keyGain: 5.4,
  /** The key falls away faster than a matte face's would: lit flanks blaze, decks sit in mid-tone. */
  keyPower: 2,
  /** Sky light on a face turned down and on one turned up. */
  ambientLow: [0.12, 0.15, 0.22] as Rgb,
  ambientHigh: [0.36, 0.41, 0.49] as Rgb,
  /**
   * How far each face leans outward for the light: along the hull by `dome` per unit of its
   * distance from the middle, across it by up to `ridge`, most of it within `ridgeWidth` of the
   * spine. This is what gives a ship its one lit side and one dark side, whatever its plates do.
   */
  dome: 0.18,
  ridge: 0.85,
  ridgeWidth: 0.2,
  /** Light the hull loses, per unit, from the side the key strikes to the far one. */
  crossFade: 0.7,
  /** The pilot's enamel: how far their colour is pushed from grey, and its value. */
  vivid: 1.35,
  enamel: 0.66,
  /** How much deeper than their strongest one the other channels sit, so a lit blue stays blue. */
  enamelDepth: 1.25,
  /** The least grey value of an enamel, of its strongest channel: a blue is pale enough to leave blue ground. */
  enamelPale: 0.6,
  /** Lit paint brightens freely up to the knee, then levels off at the ceiling, in its own hue. */
  paintKnee: 0.42,
  paintCeiling: 0.95,
  /** Shade a taller part casts on the plating beside it: how much of the key it takes. */
  shadow: 0.68,
  /**
   * Cool light from the side away from the key, part of it the pilot's own colour: what it finds
   * on the darkest part, and how much of it reaches a face turned straight up.
   */
  fill: [0.3, 0.5, 1] as Rgb,
  fillCrew: 0.55,
  fillGain: 0.44,
  fillBase: 0.045,
  fillWrap: 0.3,
  /** The clear coat: a broad sheen, and the key's reflection drawn out along the hull as one hot line. */
  sheen: 0.34,
  streak: 0.85,
  streakAlong: 0.5,
  streakAcross: 0.12,
  /** How bright polished metal mirrors its surroundings: a dark floor, the sky, the key's quarter. */
  mirror: 1.15,
  mirrorFloor: 0.03,
  mirrorSky: [0.14, 0.2, 0.32] as Rgb,
  mirrorKey: [2, 1.95, 1.8] as Rgb,
  /** How square on to the key's reflection bare metal must stand to flash: its highlight is tight. */
  mirrorFrom: 0.62,
  /**
   * The canopy is a clear bubble in a dark frame, where its dome turns steep: the lit cabin through
   * it, the sky on its forward half, and on the key's side one hard, pale reflection. Where on the
   * dome that begins and ends, how far it runs either way across, how soft its edge is, and how far
   * a roll slides it.
   */
  glassDeep: [0.02, 0.06, 0.1] as Rgb,
  cabin: [0.06, 0.2, 0.26] as Rgb,
  cabinIdle: 0.6,
  glassSky: [0.16, 0.42, 0.68] as Rgb,
  glassFrame: [0.6, 0.78] as const,
  glassGlint: [0.9, 1.0, 1.04] as Rgb,
  glintFrom: 0.28,
  glintTo: 0.56,
  glintHalf: 0.42,
  glintSoft: 0.07,
  glintRoll: 0.45,
  /**
   * One bar of light over the plates: it comes in from the tip a roll raises and stops part of the
   * way to the spine at the deepest one, so a snap into a turn flashes. Where it starts, how far it
   * runs, its lean along the hull, its half width, and its strength.
   */
  gleamFrom: 0.95,
  gleamRun: 0.62,
  gleamSlant: 0.25,
  gleamWidth: 0.13,
  gleamGain: 0.75,
  /** The one rim, on the side away from the key and nowhere else: daylight, most of it in the pilot's colour. */
  rim: [0.95, 0.98, 1] as Rgb,
  rimCrew: 0.65,
  rimGain: 0.95,
  /** How far the rim reaches in from the outline, and never under `rimPixels` drawn pixels. */
  rimWidth: 0.08,
  rimPixels: 2,
  /** The share of it a flank turned into view by a roll keeps: the rest would wash its paint out. */
  rimFlank: 0.2,
  /** Strength of the light the cabin gives the air over it. */
  lamp: 0.5,
  /** How much further than the hull the lights turn as it rolls. */
  rollTurn: 1.7,
  /** Light the raised side gains and the dropped side loses, per unit of height the roll gives it. */
  rollLift: 5,
  rollFloor: 0.5,
  rollCeiling: 1.6,
  /** The share of its paint the dropped side always keeps: a quarter of what full light makes of it. */
  dropFloor: 0.26,
  /** Open sky on the raised side, whichever way the ship heads, so a roll off the key still shows. */
  rollSheen: 0.35,
  /** The hull's own fire on its plating: the pilot's colour at idle, hot at the bell under thrust. */
  bellHot: [1, 0.6, 0.26] as Rgb,
  bellGain: 2.5,
  /** How much of that is hot even with the thrust cut: an engine at rest still glows amber on its plates. */
  bellIdle: 0.7,
  bellWash: 0.55,
  muzzle: [1, 0.86, 0.6] as Rgb,
  muzzleGain: 2.8,
  muzzleWash: 0.24,
  /**
   * The world's own fires (a furnace, a rock bursting) on the hull: how strongly its paint and any
   * part take them, and how far each face leans outward for it, so only the near side does.
   */
  burstBase: 1.3,
  burstWash: 0.08,
  burstLean: 1.2,
  /**
   * How much of such a light's own hue crew paint refuses: under a furnace's amber it brightens in
   * its pilot's colour, and the bare metal, glass and pale paint beside it show the fire.
   */
  burstCrew: 0.5,
  /** Many fires at once lift crew paint this far and no farther, so none washes its colour out. */
  burstMost: 1.3,
  /**
   * Whatever falls on it, crew paint keeps its hue: past `holdFrom` of full brightness its light is
   * turned back into the pilot's colour, wholly by `holdBy`, with this much white left in it.
   */
  holdFrom: 0.55,
  holdBy: 1.1,
  holdWhite: 0.12,
  /** A blow turns the struck side white-hot, hottest where it landed; the far side keeps its colour. */
  blow: [1, 0.93, 0.82] as Rgb,
  blowGain: 2.6,
  blowWash: 0.5,
  blowSpot: [1, 0.86, 0.62] as Rgb,
  blowSpotGain: 1.9,
  /**
   * The bar of light that crosses a part just fitted, tail to nose, as its pilot takes the ship:
   * how far fore and aft of the middle it runs, its lean, its half width, and its strength.
   */
  bar: [1, 0.98, 0.9] as Rgb,
  barReach: 1.35,
  barSlant: 0.35,
  barWidth: 0.11,
  barWash: 0.4,
  barGain: 2.6,
} as const;

/**
 * The pilot under the glass, model units: the middle of the helmet, how deep it sits under the
 * bubble and its radius, the visor's place ahead of it, and the shoulders of an orange suit behind.
 */
const PILOT = {
  at: { scout: 0.3, hauler: -0.01 } as Readonly<Record<ShipKitId, number>>,
  depth: 0.07,
  helmet: 0.038,
  visor: 0.034,
  shell: [0.98, 0.95, 0.88] as Rgb,
  glass: [0.2, 0.13, 0.05] as Rgb,
  suit: [0.4, 0.2, 0.09] as Rgb,
} as const;

/** Where the kit's two strobes sit (model x, and y out to each side), their size and strength. */
export const BEACONS = {
  at: { scout: [-0.45, 0.73], hauler: [0.66, 0.6] } as Readonly<
    Record<ShipKitId, readonly [x: number, y: number]>
  >,
  radius: 0.035,
  gain: 3.4,
  /** Amber on every ship, whoever flies it: the one light on a hull that is not its pilot's. */
  color: [1, 0.74, 0.36] as Rgb,
} as const;

/** A loaded cargo container: gold, the loot colour, with a glow that pulses while the hold is full. */
const CRATE = { color: [0.94, 0.62, 0.12] as Rgb, glow: 0.3 } as const;
/**
 * The Hauler's three containers behind the bridge, model units: `x0` to `x1` along the hull and
 * `half` to each side. Each is `along` straps long; the hold fills aft to fore, spine first.
 */
const CARGO = { ...HAULER_DECK, along: 3, across: 3 } as const;

/**
 * Each pilot's own marking on both wings or booms, their colour on a pale block and pale on a block of
 * their colour, so two wingmen are two ships and not one ship twice. Boxes are model units: x along
 * the hull, y out from the spine.
 */
export const PILOT_MARKS = {
  /** Plain, a bar, a half block, a slash, two bars: each one shape big enough to read. */
  count: 5,
  pale: [0.62, 0.6, 0.54] as Rgb,
  box: { scout: [-0.58, 0.47, -0.28, 0.7], hauler: [0.315, 0.47, 0.51, 0.75] } as Readonly<
    Record<ShipKitId, readonly [x0: number, y0: number, x1: number, y1: number]>
  >,
} as const;

/**
 * Battle damage is local, so a ship on its last legs still wears its pilot's colour. The last blow
 * leaves one wound where it met the plating, `depthIn` from the edge and no farther out than
 * `outermost`; as the hull fails, old wounds open at fixed `seats` (x, y, the lost health each opens at). A wound is a
 * plate torn out, `plate` of the wound's radius across, with fire along its edges, in a halo of char.
 */
const WOUND = {
  outermost: 0.86,
  depthIn: 0.1,
  radius: 0.17,
  growth: 0.13,
  plate: 0.42,
  seats: [
    [-0.1, 0.12, 0.4],
    [-0.42, -0.6, 0.6],
    [0.3, 0.6, 0.78],
  ],
  seatRadius: 0.19,
  /** How far each torn plate is turned from the hull's axis. */
  turn: 0.5,
  /** Share of a charred face's light that is lost. */
  depth: 0.86,
  ember: [1, 0.45, 0.11] as Rgb,
} as const;

/** How much of a blow each part of the hull takes: from this far behind its middle to fully on the struck side. */
const BLOW_SIDE = { from: -0.1, full: 0.7, flat: 0.45 } as const;

/** Steps of the walk that finds the cast shade, and of the walk down through a rolled hull. */
const SHADE_STEPS = 9;
/** Reads of the hull's coverage across the rim's width. */
const RIM_TAPS = 4;
const VIEW_STEPS = 24;
const VIEW_HALVINGS = 6;
/**
 * A rolled hull shows the sides of its parts, which the pictures, taken from above, never saw.
 * Points this far (model units) under the edge above them are a side. It carries that edge's paint
 * down, from `inside` the edge, a little darker, and faces out and only so far up. The edge is felt for
 * just `probe` in, so a steep face of a chined block is no side.
 */
const HULL_SIDE = {
  from: 0.04,
  to: 0.07,
  probe: 0.014,
  dark: 0.3,
  up: 0.45,
  inside: 0.03,
} as const;
/**
 * The Hauler's bay tool hangs on a boom that turns about `pivot` (model x, ahead of the bridge) and
 * trails through a turn: `HullRow.sway` is how far across its tip has swung. Beyond `clear` from
 * the spine nothing moves: the prongs begin at `fixed`.
 */
const BOOM = { pivot: 0.36, tip: 0.8, clear: 0.2, fixed: 0.3 } as const;
/** What of a barrel slides back at a shot, in barrel half widths out from its middle, and how far. */
const BARREL = { wide: 1.35, long: 0.2, kick: 0.075 } as const;

/**
 * The barrels of `row` as they stand on the turned hull: where each lies across it, their half width,
 * and where the sliding part of them begins. How far it has slid is `row.recoil`.
 */
export function barrelsOf(
  row: HullRow
): [port: number, starboard: number, half: number, from: number] {
  const [port, starboard] = row.hull.bake.guns;
  if (!(port && starboard)) {
    throw new Error(`The ${row.hull.fit.kitId} hull has no pair of guns`);
  }
  const across = (y: number) => y * Math.cos(row.bank) - port.z * HULL_DEPTH * Math.sin(row.bank);
  return [across(port.y), across(starboard.y), port.radius * BARREL.wide, port.x - BARREL.long];
}

/**
 * The coverage at which a rolled hull ends. The pictures carry every height a little past the
 * outline, so their smooth coverage alone draws it. A sight line within `slack` model units of a
 * part's top or foot has met it.
 */
const HULL_EDGE = { cover: 0.45, slack: 0.004 } as const;

/** The level of the coverage whose filtered texels reach past the farthest a roll moves any part. */
const NEAR_LOD = 6;

/** A roll this small is drawn as level: its parallax is under a tenth of a texel. */
const LEVEL_ROLL = 0.004;

/** The roll (its sine) by which the light on the dropped side is wholly there, and the deepest. */
const ROLL = { shown: Math.sin((9 * Math.PI) / 180), full: Math.sin(HULL_ROLL) } as const;

const C = [0, 1, 2] as const;
const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const dot = (a: Readonly<Rgb>, b: Readonly<Rgb>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const greyOf = (color: Readonly<Rgb>) => color[0] * 0.3 + color[1] * 0.5 + color[2] * 0.2;

/** The enamel of a pilot's colour: every pilot's at one value, a dark hue paled until it is as light. */
export function crewPaint(identity: Readonly<Rgb>): Rgb {
  const { vivid, enamelDepth, enamelPale, enamel } = SHIP_LIGHT;
  const grey = greyOf(identity);
  const deep = identity.map((value) => Math.max(0, grey + (value - grey) * vivid) ** enamelDepth);
  const peak = Math.max(...deep);
  const full = deep.map((value) => value / peak) as Rgb;
  const pale = Math.max(0, (enamelPale - greyOf(full)) / (1 - greyOf(full)));
  return full.map((value) => (value + (1 - value) * pale) * enamel) as Rgb;
}

/** Unit direction toward the fill: low, straight across from the key. */
export const FILL_LIGHT: Readonly<Rgb> = (() => {
  const planar = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
  const length = Math.hypot(1, 0.55);
  return [-KEY_LIGHT[0] / planar / length, -KEY_LIGHT[1] / planar / length, 0.55 / length];
})();

/** Which way across a hull turned to `angle` the key stands, in its own axes. */
export function towardKey(angle: number): readonly [x: number, y: number] {
  const [x, y] = hullAxes(KEY_LIGHT, angle, 0);
  const planar = Math.hypot(x, y);
  return [x / planar, y / planar];
}

/** A world direction in the axes of a hull turned to `angle` and rolled by `bank`. */
export function hullAxes(d: Readonly<Rgb>, angle: number, bank: number): Rgb {
  const [ca, sa, cb, sb] = [Math.cos(angle), Math.sin(angle), Math.cos(bank), Math.sin(bank)];
  const y = -sa * d[0] + ca * d[1];
  return [ca * d[0] + sa * d[1], cb * y + sb * d[2], -sb * y + cb * d[2]];
}

/** 0..1 coverage of a pilot's marking at (u, v) in its box; the shader softens the same shapes. */
function pilotMark(u: number, v: number, mark: number): 0 | 1 {
  if (mark < 0 || u < 0 || u > 1 || v < 0 || v > 1) {
    return 0;
  }
  const slant = u - 0.6 * v;
  const lit = [
    false,
    u > 0.36 && u < 0.68,
    v > 0.52,
    slant > 0.02 && slant < 0.34,
    (u > 0.18 && u < 0.4) || (u > 0.62 && u < 0.84),
  ][mark];
  return lit === true ? 1 : 0;
}

/** One wound of `radius` whose middle lies (x, y) from here, into `found`: its char, and the fire along its torn plate. */
function woundAt(x: number, y: number, radius: number, turn: number, found: [number, number]) {
  if (radius <= 0) {
    return;
  }
  const rag = 0.16 * Math.sin(x * 31 + y * 17) + 0.12 * Math.sin(y * 43 - x * 23);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const along = Math.abs(cos * x + sin * y) / radius;
  const across = Math.abs(cos * y - sin * x) / radius;
  const torn = Math.max(along * 0.72, across) - WOUND.plate - rag * 0.3;
  const inside = 1 - smooth(-0.08, 0.08, torn);
  const char = 1 - smooth(0.4, 1, Math.hypot(x, y) / radius + rag);
  found[0] = Math.max(found[0], char, inside);
  found[1] = Math.max(found[1], Math.exp(-torn * torn * 130) * (0.55 + rag * 2));
}

/**
 * Where a blow from `bearing`, in the hull's axes, leaves its wound: on the first plating it meets
 * on its way in, so a blow between a Hauler's prong and its cab still marks one of them.
 */
export function woundOn(bake: ShipBake, bearing: number): readonly [x: number, y: number] {
  const [cos, sin] = [Math.cos(bearing), Math.sin(bearing)];
  for (let far = WOUND.outermost; far > WOUND.depthIn; far -= 0.03) {
    const column = Math.floor(((cos * far) / HULL_REACH / 2 + 0.5) * HULL_MAP);
    const row = Math.floor(((sin * far) / HULL_REACH / 2 + 0.5) * HULL_MAP);
    if ((bake.paint[(row * HULL_MAP + column) * 4 + 3] as number) > 128) {
      return [cos * (far - WOUND.depthIn), sin * (far - WOUND.depthIn)];
    }
  }
  return [0, 0];
}

/** The hull's wounds at a model point once it has lost `damage` (0..1) of its health, into `found`. */
function woundsAt(
  x: number,
  y: number,
  damage: number,
  wound: readonly [x: number, y: number],
  found: [number, number]
) {
  found[0] = 0;
  found[1] = 0;
  if (damage <= 0) {
    return;
  }
  const radius = WOUND.radius + WOUND.growth * damage;
  woundAt(x - wound[0], y - wound[1], radius, WOUND.turn, found);
  for (const [i, [sx, sy, from]] of WOUND.seats.entries()) {
    const open = WOUND.seatRadius * smooth(from, from + 0.2, damage);
    woundAt(x - sx, y - sy, open, WOUND.turn * (i - 1.4), found);
  }
}

/** Which cargo cell holds a model point, as its place in the fill order (0..1); 2 off the deck. */
function cargoOrder(x: number, y: number): number {
  const along = ((x - CARGO.x0) / (CARGO.x1 - CARGO.x0)) * CARGO.along;
  const across = ((y + CARGO.half) / (2 * CARGO.half)) * CARGO.across;
  if (along < 0 || along >= CARGO.along || across < 0 || across >= CARGO.across) {
    return 2;
  }
  return (
    (Math.floor(along) * CARGO.across + ((Math.floor(across) + 2) % CARGO.across)) /
    (CARGO.along * CARGO.across)
  );
}

/** One level of a hull's pictures, halved from the one above it as the GPU's mipmaps are. */
interface Level {
  readonly size: number;
  readonly paint: Uint8Array;
  readonly finish: Uint8Array;
  readonly relief: Uint8Array;
  readonly light: Uint8Array;
}

function halved(level: Level): Level {
  const size = level.size / 2;
  const half = (from: Uint8Array) => {
    const to = new Uint8Array(size * size * 4);
    const row = level.size * 4;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = y * 2 * row + x * 8;
        for (let c = 0; c < 4; c++) {
          to[(y * size + x) * 4 + c] =
            ((from[o + c] as number) +
              (from[o + 4 + c] as number) +
              (from[o + row + c] as number) +
              (from[o + row + 4 + c] as number)) /
            4;
        }
      }
    }
    return to;
  };
  return {
    size,
    paint: half(level.paint),
    finish: half(level.finish),
    relief: half(level.relief),
    light: half(level.light),
  };
}

/** One hull's pictures and the light on them, read texel by texel: the twin of the tile shader. */
export class HullLight {
  private readonly levels: Level[];
  private level: Level;
  private readonly texel: Record<'paint' | 'finish' | 'relief' | 'light', number[]> = {
    paint: [0, 0, 0, 0],
    finish: [0, 0, 0, 0],
    relief: [0, 0, 0, 0],
    light: [0, 0, 0, 0],
  };

  private key: Rgb = [0, 0, 1];
  private fill: Rgb = [0, 0, 1];
  private toKey: readonly [x: number, y: number] = [1, 0];
  private struck: readonly [x: number, y: number] = [1, 0];
  private eye: Rgb = [0, 0, 1];
  private wound: readonly [x: number, y: number] = [0, 0];
  private paint: Rgb = [0, 0, 0];
  private roll = 0;
  private kitId: ShipKitId = 'scout';
  private barrels: ReturnType<typeof barrelsOf> = [0, 0, 0, 0];
  private pixel = 0;
  private row: HullRow | null = null;
  private frame: SceneFrame | null = null;
  private turn: readonly [cos: number, sin: number] = [1, 0];

  constructor(bake: ShipBake) {
    this.levels = [{ size: HULL_MAP, ...bake }];
    this.level = this.levels[0] as Level;
  }

  /** Set the hull up as `row` of `frame` has it; `pixel` is the model units one drawn pixel covers. */
  pose(frame: SceneFrame, row: HullRow, pixel: number): void {
    const wanted = Math.max(0, Math.round(Math.log2((pixel * HULL_MAP) / (2 * HULL_REACH))));
    while (this.levels.length <= wanted) {
      this.levels.push(halved(this.levels[this.levels.length - 1] as Level));
    }
    this.level = this.levels[wanted] as Level;
    this.frame = frame;
    this.pixel = pixel;
    this.row = row;
    const lit = row.bank * SHIP_LIGHT.rollTurn;
    this.key = hullAxes(KEY_LIGHT, row.angle, lit);
    this.fill = hullAxes(FILL_LIGHT, row.angle, lit);
    this.toKey = towardKey(row.angle);
    this.wound = woundOn(row.hull.bake, row.wound);
    this.struck = [Math.cos(row.struck - row.angle), Math.sin(row.struck - row.angle)];
    this.eye = hullAxes([0, 0, 1], row.angle, row.bank);
    this.turn = [Math.cos(row.angle), Math.sin(row.angle)];
    this.roll = Math.sin(row.bank) * SHIP_LIGHT.rollLift;
    this.paint = crewPaint(row.identity);
    this.kitId = row.hull.fit.kitId;
    this.barrels = barrelsOf(row);
  }

  /** What the bursts near the hull throw on model normal `n` at (x, across), into `burst`. */
  private burstAt(x: number, across: number, n: Readonly<Rgb>): void {
    const { burstLights, burstLightCount } = this.frame as SceneFrame;
    const row = this.row as HullRow;
    const [cos, sin] = this.turn;
    const [cb, sb] = [Math.cos(row.bank), Math.sin(row.bank)];
    const lean = SHIP_LIGHT.burstLean;
    const nx = n[0] + x * lean;
    const ny = cb * n[1] - sb * n[2] + across * lean;
    const nz = sb * n[1] + cb * n[2];
    const long = Math.hypot(nx, ny, nz);
    burstLightOn(
      burstLights,
      burstLightCount,
      row.x + (cos * x - sin * across) * row.scale,
      row.y + (sin * x + cos * across) * row.scale,
      (cos * nx - sin * ny) / long,
      (sin * nx + cos * ny) / long,
      nz / long,
      burst
    );
  }

  private read(
    name: keyof typeof this.texel,
    x: number,
    y: number,
    level: Level = this.level
  ): number[] {
    const { size } = level;
    const from = level[name];
    const out = this.texel[name];
    const u = clamp((x / HULL_REACH / 2 + 0.5) * size - 0.5, 0, size - 1.001);
    const v = clamp((y / HULL_REACH / 2 + 0.5) * size - 0.5, 0, size - 1.001);
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [fu, fv] = [u - i, v - j];
    const o = (j * size + i) * 4;
    for (let c = 0; c < 4; c++) {
      const a = from[o + c] as number;
      const b = from[o + 4 + c] as number;
      const p = from[o + size * 4 + c] as number;
      const q = from[o + size * 4 + 4 + c] as number;
      out[c] = ((a + (b - a) * fu) * (1 - fv) + (p + (q - p) * fu) * fv) / 255;
    }
    return out;
  }

  private height(share: number): number {
    return HULL_LOW + share * (HULL_HIGH - HULL_LOW);
  }

  /** How far back the barrel at (x, y) of the turned hull has slid. */
  private slidAt(x: number, y: number): number {
    const [port, starboard, half, from] = this.barrels;
    const over = Math.min(Math.abs(y - port), Math.abs(y - starboard));
    return over < half && x > from && x < from + BARREL.long
      ? BARREL.kick * (this.row as HullRow).recoil
      : 0;
  }

  /**
   * The model point seen at (drawnX, drawn) of the turned but still rolled hull, into `out`, and how
   * far it lies on a part's side rather than its top, 0 to 1; -1 when the sight line misses.
   */
  private seen(drawnX: number, drawn: number, out: Rgb): number {
    const { bank, sway, gimbal } = this.row as HullRow;
    // The point as it would stand had its side come no nearer (`HULL_LOOM`).
    const loom = HULL_LOOM * Math.sin(bank);
    const flat = (2 * drawn) / (1 + Math.sqrt(Math.max(0, 1 + 4 * loom * drawn)));
    const still = drawnX / (1 + loom * flat);
    const x = still + this.slidAt(still, flat);
    const across =
      flat -
      gimbalAt(this.kitId, gimbal, x, flat) -
      sway *
        clamp((x - BOOM.pivot) / (BOOM.tip - BOOM.pivot)) *
        (1 - smooth(BOOM.clear, BOOM.fixed, Math.abs(flat)));
    out[0] = x;
    out[1] = across;
    if (Math.abs(bank) < LEVEL_ROLL) {
      out[2] = this.height(this.read('relief', x, across)[2] as number);
      return 0;
    }
    // The finest relief: a thin boom averages away in a coarser one.
    const fine = this.levels[0] as Level;
    const [cos, sin] = [Math.cos(bank), Math.sin(bank) * HULL_DEPTH];
    const under = (z: number) => (across + sin * z) / cos;
    const reliefAt = (z: number) => this.read('relief', x, under(z), fine);
    // The smooth outline of the pictures says where the hull ends, never their stepping heights.
    const insideAt = (z: number) =>
      (this.read('paint', x, under(z), fine)[3] as number) > HULL_EDGE.cover;
    const metAt = (z: number) => {
      const [, , top, low] = reliefAt(z) as [number, number, number, number];
      return (
        this.height(top) >= z - HULL_EDGE.slack &&
        this.height(low) <= z + HULL_EDGE.slack &&
        insideAt(z)
      );
    };
    // Down the line of sight from above the hull: the first height at which it meets the solid
    // between the hull's underside and its top. Between two steps it may brush past a part's top
    // or foot, and is tried there; else the last step before the solid is halved in on.
    const step = (HULL_HIGH - HULL_LOW) / VIEW_STEPS;
    let wasOver = false;
    for (let i = 0; i <= VIEW_STEPS; i++) {
      const z = HULL_HIGH - i * step;
      const relief = reliefAt(z);
      const top = this.height(relief[2] as number);
      const low = this.height(relief[3] as number);
      const solid = top > low;
      const brushed = top < z ? top : low;
      let met: number | null = null;
      if (solid && top >= z && (wasOver || low <= z) && insideAt(z)) {
        let [above, below] = [z + step, z];
        for (let k = 0; k < VIEW_HALVINGS; k++) {
          const middle = (above + below) / 2;
          if (this.height(reliefAt(middle)[2] as number) >= middle && insideAt(middle)) {
            below = middle;
          } else {
            above = middle;
          }
        }
        met = below;
      } else if (solid && Math.abs(brushed - z) < step && metAt(brushed)) {
        met = brushed;
      }
      if (met !== null) {
        out[1] = under(met);
        out[2] = met;
        // The edge itself is a ramp a texel wide; what stands behind it says whether it is a side.
        const way = Math.sign(sin);
        const edge = this.read('relief', x, out[1] - way * HULL_SIDE.probe, fine)[2] as number;
        const side = smooth(HULL_SIDE.from, HULL_SIDE.to, this.height(edge) - met);
        out[1] -= way * HULL_SIDE.inside * side;
        return side;
      }
      wasOver = solid && top < z;
    }
    return -1;
  }

  private shadeAt(p: Readonly<Rgb>): number {
    let shade = 0;
    let far = 0.018;
    let step = 0.018;
    for (let i = 0; i < SHADE_STEPS; i++) {
      const relief = this.read('relief', p[0] + this.key[0] * far, p[1] + this.key[1] * far);
      const over = this.height(relief[2] as number) - (p[2] + this.key[2] * far);
      shade = Math.max(shade, smooth(0.004, 0.03 + far * 0.2, over));
      far += step;
      step *= 1.22;
    }
    return 1 - shade * SHIP_LIGHT.shadow;
  }

  /** How near a model point lies to the outline that way (dx, dy), 0 to 1. */
  private edgeAt(p: Readonly<Rgb>, dx: number, dy: number): number {
    const width = Math.max(SHIP_LIGHT.rimWidth, SHIP_LIGHT.rimPixels * this.pixel);
    let open = 0;
    for (let i = 1; i <= RIM_TAPS; i++) {
      const far = (width * i) / RIM_TAPS;
      const cover = this.read('paint', p[0] + dx * far, p[1] + dy * far);
      open += (1 - (cover[3] as number)) / RIM_TAPS;
    }
    return open * open;
  }

  /** 0..1: the bar of light over the parts just fitted. */
  private refitAt(p: Readonly<Rgb>): number {
    const { glint, glintOn } = this.row as HullRow;
    if (glint <= 0) {
      return 0;
    }
    const L = SHIP_LIGHT;
    const finest = this.levels[0] as Level;
    const place = (x: number) => Math.floor((x / HULL_REACH / 2 + 0.5) * HULL_MAP);
    const part = finest.light[(place(p[1]) * HULL_MAP + place(p[0])) * 4 + 2] as number;
    if (((glintOn >> part) & 1) === 0) {
      return 0;
    }
    const off = p[0] + L.barSlant * p[1] - L.barReach * (2 * glint - 1);
    return Math.exp(-((off / L.barWidth) ** 2));
  }

  /** The rim at a model point: on the outline that faces away from the key, as broad as it is square on to it. */
  private rimAt(p: Readonly<Rgb>): number {
    return (
      this.edgeAt(p, -this.toKey[0], -this.toKey[1]) * Math.max(0, 1 - (this.row as HullRow).spread)
    );
  }

  /** The key's reflection in the canopy where its dome leans (tx, ty), 0 to 1: one short bar. */
  private glintAt(tx: number, ty: number): number {
    const { glintFrom, glintTo, glintHalf, glintSoft, glintRoll } = SHIP_LIGHT;
    const [kx, ky] = this.toKey;
    const ly = ty - glintRoll * Math.sin((this.row as HullRow).bank);
    const toward = tx * kx + ly * ky;
    return (
      smooth(glintFrom, glintFrom + glintSoft, toward) *
      (1 - smooth(glintTo, glintTo + glintSoft, toward)) *
      (1 - smooth(glintHalf, glintHalf + glintSoft, Math.abs(ty * kx - tx * ky)))
    );
  }

  /**
   * The light at (x, across), in the hull's own turned axes, into `out` as display colour, not
   * tone-mapped, and what the hull covers there.
   */
  at(x: number, across: number, out: Rgb): number {
    const L = SHIP_LIGHT;
    const row = this.row as HullRow;
    const p = point;
    const side = this.seen(x, across, p);
    if (side < 0) {
      return 0;
    }
    const paint = this.read('paint', p[0], p[1]);
    // A sight line that met the rolled hull met all of it.
    const cover = Math.abs(row.bank) < LEVEL_ROLL ? (paint[3] as number) : 1;
    if (cover < 0.004) {
      return 0;
    }
    const finish = this.read('finish', p[0], p[1]);
    const light = this.read('light', p[0], p[1]);
    const relief = this.read('relief', p[0], p[1]);
    const crew = (finish[0] as number) * FINISH_RANGE;
    let gloss = (finish[1] as number) * FINISH_RANGE;
    const metal = finish[2] as number;
    const glass = (finish[3] as number) * (1 - side);
    const open = light[3] as number;
    const tx = (relief[0] as number) * 2 - 1;
    const ty = (relief[1] as number) * 2 - 1;
    const n: Rgb = [
      tx + L.dome * p[0],
      ty + (L.ridge * p[1]) / (L.ridgeWidth + Math.abs(p[1])),
      Math.sqrt(Math.max(0.06, 1 - tx * tx - ty * ty)),
    ];
    if (side > 0) {
      n[1] += (Math.sign(this.eye[1]) - n[1]) * side;
      n[2] += (HULL_SIDE.up - n[2]) * side;
    }
    const long = Math.hypot(...n);
    for (const c of C) {
      n[c] /= long;
    }
    const [x0, y0, x1, y1] = PILOT_MARKS.box[row.hull.fit.kitId];
    const mark =
      pilotMark((p[0] - x0) / (x1 - x0), (Math.abs(p[1]) - y0) / (y1 - y0), row.mark) *
      Math.max(smooth(0.24, 0.32, paint[2] as number), smooth(0.5, 0.8, crew)) *
      (1 - metal) *
      (1 - glass);
    const crate =
      row.hull.fit.kitId === 'hauler' && cargoOrder(p[0], p[1]) < row.cargo && metal < 0.5 ? 1 : 0;
    woundsAt(p[0], p[1], row.damage, this.wound, torn);
    const [burn, ember] = torn;
    gloss *= 1 - burn;
    const base = look;
    for (const c of C) {
      const own = (paint[c] as number) + (this.paint[c] as number) * crew;
      const plain = this.paint[c] as number;
      const marking = plain + (PILOT_MARKS.pale[c] - plain) * smooth(0.5, 0.8, crew);
      const laid = own + (marking - own) * mark;
      base[c] =
        (laid + (CRATE.color[c] - laid) * crate) *
        (1 - WOUND.depth * burn) *
        (1 - HULL_SIDE.dark * side);
    }
    const key = this.key;
    const shadow = this.shadeAt(p);
    gloss *= 1 - side;
    const lambert = Math.max(0, dot(n, key)) * shadow;
    const facing = clamp(dot(n, this.eye));
    const rolled = clamp(1 + this.roll * p[1], L.rollFloor, L.rollCeiling);
    const exposure = rolled * (1 + L.crossFade * (p[0] * this.toKey[0] + p[1] * this.toKey[1]));
    const lit = L.keyGain * lambert ** L.keyPower * (0.45 + 0.55 * open);
    const raised = L.rollSheen * Math.max(0, rolled - 1) * facing;
    const half = halfway(key, this.eye);
    const shine = Math.max(0, dot(n, half));
    const hot = streakAt(n, half) * L.streak;
    const sheen = (shine ** 22 * L.sheen + hot) * gloss * (1 - metal) * (1 - glass) * shadow;
    const fill =
      L.fillGain *
      (L.fillWrap + (1 - L.fillWrap) * Math.max(0, dot(n, this.fill))) *
      (0.4 + 0.6 * exposure) *
      (0.3 + 0.7 * open);
    // What a polished face mirrors: how far its reflection turns to the key and to the sky.
    const twice = 2 * dot(n, this.eye);
    const mirrored = twice * dot(n, key) - dot(this.eye, key);
    const upward = twice * facing - 1;
    const bells = (light[0] as number) ** 1.4 * row.engine;
    const guns = (light[1] as number) * row.muzzle;
    const cabin = L.cabinIdle + (1 - L.cabinIdle) * row.glow;
    const glint = glass > 0 ? this.glintAt(tx, ty) : 0;
    const steep = Math.hypot(tx, ty);
    const frame = 1 - smooth(L.glassFrame[0], L.glassFrame[1], steep);
    const ahead = 0.25 + 0.75 * smooth(-0.35, 0.55, tx);
    // The sight line goes on through the glass to the pilot's depth.
    const [shell, visor, suit] =
      glass > 0
        ? pilotAt(
            (p[0] - (PILOT.depth * this.eye[0]) / this.eye[2] - PILOT.at[this.kitId]) /
              PILOT.helmet,
            (p[1] - (PILOT.depth * this.eye[1]) / this.eye[2]) / PILOT.helmet
          )
        : NO_PILOT;
    const heat = clamp((light[0] as number) * 1.3) * Math.max(row.heat, L.bellIdle);
    this.burstAt(x, across, n);
    const brightest = Math.max(...burst);
    const loyal = clamp(crew) * (1 - mark) * (1 - crate) * L.burstCrew;
    const [bx, by] = this.struck;
    const blow =
      row.flash *
      row.flash *
      smooth(BLOW_SIDE.from, BLOW_SIDE.full, x * bx + across * by) *
      (BLOW_SIDE.flat + (1 - BLOW_SIDE.flat) * Math.max(0, n[0] * bx + n[1] * by));
    const spot =
      row.flash *
      row.flash *
      Math.exp(-9 * ((x - bx * 0.8) ** 2 + (across - by * 0.8) ** 2)) *
      L.blowSpotGain;
    let peak = 0;
    for (const c of C) {
      const sky = L.ambientLow[c] + (L.ambientHigh[c] - L.ambientLow[c]) * facing;
      out[c] =
        base[c] *
        ((sky * open + L.key[c] * lit) * exposure + L.key[c] * raised) *
        (1 - 0.5 * metal);
      peak = Math.max(peak, out[c]);
    }
    const shoulder = paintShoulder(peak);
    const sunk = Math.min(1, rolled);
    const flank = 1 - (1 - L.rimFlank) * side;
    const rim = this.rimAt(p) * flank;
    const grey = greyOf(base);
    const kept = L.dropFloor * clamp((1 - rolled) * 4) * (0.4 + 0.6 * open);
    const lean = Math.sin(row.bank) / ROLL.full;
    const across0 = Math.sign(lean) * (L.gleamFrom - L.gleamRun * Math.abs(lean));
    const gleam =
      L.gleamGain *
      smooth(0.15, 0.6, Math.abs(lean)) *
      Math.exp(-(((p[1] + L.gleamSlant * p[0] - across0) / L.gleamWidth) ** 2)) *
      Math.min(1, gloss) *
      shadow;
    const [tipX, tipY] = BEACONS.at[row.hull.fit.kitId];
    const bar = this.refitAt(p);
    const strobe =
      row.beacon *
      BEACONS.gain *
      Math.exp(-((p[0] - tipX) ** 2 + (Math.abs(p[1]) - tipY) ** 2) / BEACONS.radius ** 2);
    for (const c of C) {
      const around =
        L.mirrorFloor +
        L.mirrorSky[c] * smooth(-0.3, 0.7, upward) +
        L.mirrorKey[c] * smooth(L.mirrorFrom, 1, mirrored) * shadow;
      let color =
        Math.hypot(out[c] * shoulder * sunk, base[c] * kept) + L.key[c] * sheen * exposure;
      const cast = L.fill[c] + (row.identity[c] - L.fill[c]) * L.fillCrew;
      color += (base[c] + L.fillBase) * cast * fill;
      color += around * base[c] * metal * L.mirror * open * exposure;
      color += L.key[c] * gleam * (0.2 + base[c]);
      if (glass > 0) {
        const inside = L.glassDeep[c] + L.cabin[c] * cabin;
        const shown =
          (inside + (PILOT.suit[c] - inside) * suit) * (1 - shell) +
          PILOT.shell[c] * (shell - visor) +
          PILOT.glass[c] * visor;
        const pane =
          (shown + L.glassSky[c] * ahead * (1 - 0.7 * shell)) * frame + L.glassGlint[c] * glint;
        color += (pane * (1 - WOUND.depth * burn) - color) * glass;
      }
      const flame = row.identity[c] + (L.bellHot[c] - row.identity[c]) * heat;
      const warmed = base[c] + (grey - base[c]) * 0.75;
      color += flame * bells * (L.bellWash + L.bellGain * warmed) * (0.3 + 0.7 * open);
      color += L.muzzle[c] * guns * (L.muzzleWash + L.muzzleGain * base[c]);
      color += BEACONS.color[c] * strobe;
      color += CRATE.color[c] * CRATE.glow * row.cargoLamp * crate;
      color += WOUND.ember[c] * ember * (0.9 + 0.8 * row.damage);
      color += (L.rim[c] + (row.identity[c] - L.rim[c]) * L.rimCrew) * L.rimGain * rim;
      out[c] = color;
    }
    const strongest = Math.max(...out);
    const painted = clamp(crew) * (1 - mark) * (1 - crate) * (1 - glass);
    const held = smooth(L.holdFrom, L.holdBy, strongest) * painted;
    const deepest = Math.max(...this.paint);
    for (const c of C) {
      const own = (this.paint[c] as number) / deepest;
      const kept0 = strongest * (own + (1 - own) * L.holdWhite);
      const color = out[c] + (kept0 - out[c]) * held;
      const taken = burst[c] + (brightest - burst[c]) * loyal;
      const washed = burst[c] + (brightest * row.identity[c] - burst[c]) * loyal;
      out[c] = color + taken * base[c] * L.burstBase + washed * L.burstWash;
    }
    const over = Math.max(1, Math.max(...out) / L.burstMost);
    for (const c of C) {
      let color = out[c] * (1 + (1 / over - 1) * painted);
      color += L.blow[c] * blow * (L.blowWash + L.blowGain * base[c]) + L.blowSpot[c] * spot;
      color += L.bar[c] * bar * (L.barWash + L.barGain * base[c]);
      out[c] = color;
    }
    return cover;
  }
}

const point: Rgb = [0, 0, 0];
const look: Rgb = [0, 0, 0];
const burst: Rgb = [0, 0, 0];
const torn: [char: number, fire: number] = [0, 0];
const NO_PILOT = [0, 0, 0] as const;

/**
 * How much of the sight line through the canopy at `along` and `across` the pilot's middle, in helmet
 * radii, ends on the shell of the helmet, its visor and the shoulders behind it.
 */
function pilotAt(along: number, across: number): [shell: number, visor: number, suit: number] {
  const round = Math.hypot(along, across);
  const shell = 1 - smooth(0.8, 1.15, round);
  const visor =
    1 - smooth(0.45, 0.7, Math.hypot((along - PILOT.visor / PILOT.helmet) * 1.2, across * 0.7));
  const suit = 1 - smooth(0.85, 1.15, Math.hypot((along + 0.7) / 0.8, across / 2));
  return [shell, shell * visor, suit * (1 - shell)];
}

/** Half way between two directions. */
function halfway(a: Readonly<Rgb>, b: Readonly<Rgb>): Rgb {
  const sum: Rgb = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const long = Math.hypot(...sum);
  return [sum[0] / long, sum[1] / long, sum[2] / long];
}

/** The key's reflection in clear coat, drawn out along the hull: 1 where normal `n` mirrors it. */
function streakAt(n: Readonly<Rgb>, half: Readonly<Rgb>): number {
  const up = dot(n, half);
  if (up <= 0) {
    return 0;
  }
  const along = half[0] - up * n[0];
  const across2 = Math.max(0, 1 - up * up - along * along);
  const { streakAlong, streakAcross } = SHIP_LIGHT;
  return Math.exp(
    -((along / streakAlong) ** 2 + across2 / (streakAcross * streakAcross)) / (up * up)
  );
}

/** How far to scale paint whose strongest channel is lit to `peak`, so it brightens in its own hue. */
function paintShoulder(peak: number): number {
  const knee = SHIP_LIGHT.paintKnee;
  const room = SHIP_LIGHT.paintCeiling - knee;
  return peak <= knee ? 1 : (knee + room * (1 - Math.exp(-(peak - knee) / room))) / peak;
}

const g = glslFloat;
const L = SHIP_LIGHT;

/** The rules above for the tile shader: `hullLight` is `HullLight.at`. Needs `BURST_LIGHT_GLSL`. */
export const HULL_LIGHT_GLSL = `
uniform sampler2D u_paint;  // own colour, coverage
uniform sampler2D u_finish; // crew share, gloss, metal, glass
uniform sampler2D u_relief; // normal x, y, top, underside
uniform sampler2D u_light;  // bells, guns, which part, open sky
uniform float u_lod;
uniform vec4 u_place;    // world x, y, scale, angle
uniform vec4 u_bank;     // cos, sin, sin counted for the hull's depth, exposure per unit across
uniform vec3 u_key;      // model axes, further turned
uniform vec3 u_fill;
uniform vec4 u_toward;   // in the hull's turned axes: to the key, to the last blow
uniform vec4 u_burnt;    // the wound's place in model axes, heat of the bells, share of the rim
uniform vec3 u_eye;
uniform vec3 u_identity;
uniform vec3 u_crew;     // its enamel
uniform vec4 u_events;   // engine, muzzle, flash, damage
uniform vec4 u_livery;   // cargo fill, crate glow, running lights, wing marking
uniform vec4 u_markBox;
uniform float u_hauler;
uniform vec3 u_beacon;   // where the strobes sit, how bright they burn
uniform float u_pixel;   // model units one drawn pixel covers
uniform vec2 u_joints;   // how far across the tip of the boom and the nozzles have swung
uniform vec4 u_barrels;  // where the two barrels lie across the turned hull, their half width, where they begin
uniform float u_recoil;  // how far they have slid back
uniform vec2 u_glint;    // where the bar of light over new parts is, which parts are new; none is 0
vec2 mapUv(vec2 p) { return p * ${g(0.5 / HULL_REACH)} + 0.5; }
float heightOf(float share) { return ${g(HULL_LOW)} + share * ${g(HULL_HIGH - HULL_LOW)}; }
vec4 reliefAt(vec2 p) { return textureLod(u_relief, mapUv(p), u_lod); }
vec2 under(vec2 q, float z) { return vec2(q.x, (q.y + u_bank.z * z) / u_bank.x); }
bool insideAt(vec2 p) { return textureLod(u_paint, mapUv(p), u_lod).a > ${g(HULL_EDGE.cover)}; }
bool metAt(vec2 q, float z) {
  vec2 p = under(q, z);
  vec4 relief = reliefAt(p);
  return heightOf(relief.z) >= z - ${g(HULL_EDGE.slack)} && heightOf(relief.w) <= z + ${g(HULL_EDGE.slack)} && insideAt(p);
}
/** The model point seen at q of the turned, still rolled hull, and how far it lies on a side; w -1 misses. */
vec4 seenAt(vec2 q) {
  float loom = u_bank.y * ${g(HULL_LOOM)};
  q.y = 2.0 * q.y / (1.0 + sqrt(max(0.0, 1.0 + 4.0 * loom * q.y)));
  q.x /= 1.0 + loom * q.y;
  if (min(abs(q.y - u_barrels.x), abs(q.y - u_barrels.y)) < u_barrels.z && q.x > u_barrels.w && q.x < u_barrels.w + ${g(BARREL.long)}) { q.x += ${g(BARREL.kick)} * u_recoil; }
  vec3 joint = mix(${glslVec3(GIMBAL.scout)}, ${glslVec3(GIMBAL.hauler)}, u_hauler);
  float swung = step(joint.y, abs(q.y)) * step(abs(q.y), joint.z) * u_joints.y * clamp((joint.x - q.x) * ${g(1 / GIMBAL_LENGTH)}, 0.0, 1.0);
  q.y -= swung + u_joints.x * clamp((q.x - ${g(BOOM.pivot)}) * ${g(1 / (BOOM.tip - BOOM.pivot))}, 0.0, 1.0) * (1.0 - smoothstep(${g(BOOM.clear)}, ${g(BOOM.fixed)}, abs(q.y)));
  const vec4 missed = vec4(0.0, 0.0, 0.0, -1.0);
  // Most of the square over a hull has no part of it near: those sight lines are not walked.
  if (textureLod(u_paint, mapUv(under(q, ${g((HULL_HIGH + HULL_LOW) / 2)})), ${g(NEAR_LOD)}).a <= 0.0) { return missed; }
  if (abs(u_bank.y) < ${g(LEVEL_ROLL)}) { return vec4(q, heightOf(reliefAt(q).z), 0.0); }
  const float step = ${g((HULL_HIGH - HULL_LOW) / VIEW_STEPS)};
  bool wasOver = false;
  for (int i = 0; i <= ${VIEW_STEPS}; i++) {
    float z = ${g(HULL_HIGH)} - float(i) * step;
    vec2 at = under(q, z);
    vec4 relief = reliefAt(at);
    float top = heightOf(relief.z);
    float low = heightOf(relief.w);
    bool solid = top > low;
    float brushed = top < z ? top : low;
    bool found = false;
    if (solid && top >= z && (wasOver || low <= z) && insideAt(at)) {
      float above = z + step;
      for (int k = 0; k < ${VIEW_HALVINGS}; k++) {
        float middle = (above + z) * 0.5;
        at = under(q, middle);
        if (heightOf(reliefAt(at).z) >= middle && insideAt(at)) { z = middle; } else { above = middle; }
      }
      found = true;
    } else if (solid && abs(brushed - z) < step && metAt(q, brushed)) {
      z = brushed;
      found = true;
    }
    if (found) {
      vec2 p = under(q, z);
      vec2 inward = vec2(0.0, -sign(u_bank.z));
      float side = smoothstep(${g(HULL_SIDE.from)}, ${g(HULL_SIDE.to)}, heightOf(reliefAt(p + inward * ${g(HULL_SIDE.probe)}).z) - z);
      return vec4(p + inward * ${g(HULL_SIDE.inside)} * side, z, side);
    }
    wasOver = solid && top < z;
  }
  return missed;
}
float shadeAt(vec3 p) {
  float shade = 0.0;
  float far = 0.018;
  float step = 0.018;
  for (int i = 0; i < ${SHADE_STEPS}; i++) {
    float over = heightOf(reliefAt(p.xy + u_key.xy * far).z) - (p.z + u_key.z * far);
    shade = max(shade, smoothstep(0.004, 0.03 + far * 0.2, over));
    far += step;
    step *= 1.22;
  }
  return 1.0 - shade * ${g(L.shadow)};
}
float edgeAt(vec2 p, vec2 way) {
  float width = max(${g(L.rimWidth)}, ${g(L.rimPixels)} * u_pixel * 2.0);
  float open = 0.0;
  for (int i = 1; i <= ${RIM_TAPS}; i++) {
    open += 1.0 - textureLod(u_paint, mapUv(p + way * width * float(i) * ${g(1 / RIM_TAPS)}), u_lod + 1.0).a;
  }
  open *= ${g(1 / RIM_TAPS)};
  return open * open;
}
float rimAt(vec2 p) {
  return edgeAt(p, -u_toward.xy) * u_burnt.w;
}
float band(float x, float from, float to) {
  float soft = u_pixel * 4.0;
  return smoothstep(from - soft, from + soft, x) * (1.0 - smoothstep(to - soft, to + soft, x));
}
float pilotMark(vec2 p, float mark) {
  if (mark < -0.5) { return 0.0; }
  float inside = band(p.x, 0.0, 1.0) * band(p.y, 0.0, 1.0);
  float shape = 0.0;
  if (mark > 3.5) {
    shape = max(band(p.x, 0.18, 0.4), band(p.x, 0.62, 0.84));
  } else if (mark > 2.5) {
    shape = band(p.x - 0.6 * p.y, 0.02, 0.34);
  } else if (mark > 1.5) {
    shape = band(p.y, 0.52, 1.1);
  } else if (mark > 0.5) {
    shape = band(p.x, 0.36, 0.68);
  }
  return shape * inside;
}
void woundAt(vec2 p, float radius, float turn, inout vec2 found) {
  if (radius <= 0.0) { return; }
  float rag = 0.16 * sin(p.x * 31.0 + p.y * 17.0) + 0.12 * sin(p.y * 43.0 - p.x * 23.0);
  float c = cos(turn), s = sin(turn);
  vec2 q = abs(vec2(c * p.x + s * p.y, c * p.y - s * p.x)) / radius;
  float torn = max(q.x * 0.72, q.y) - ${g(WOUND.plate)} - rag * 0.3;
  float inside = 1.0 - smoothstep(-0.08, 0.08, torn);
  found.x = max(found.x, max(inside, 1.0 - smoothstep(0.4, 1.0, length(p) / radius + rag)));
  found.y = max(found.y, exp(-torn * torn * 130.0) * (0.55 + rag * 2.0));
}
vec2 woundsAt(vec2 p, float damage, vec2 wound) {
  vec2 found = vec2(0.0);
  if (damage <= 0.0) { return found; }
  woundAt(p - wound, ${g(WOUND.radius)} + ${g(WOUND.growth)} * damage, ${g(WOUND.turn)}, found);
${WOUND.seats
  .map(
    ([x, y, from], i) =>
      `  woundAt(p - vec2(${g(x)}, ${g(y)}), ${g(WOUND.seatRadius)} * smoothstep(${g(from)}, ${g(from + 0.2)}, damage), ${g(WOUND.turn * (i - 1.4))}, found);`
  )
  .join('\n')}
  return found;
}
float streakAt(vec3 n, vec3 halfway) {
  float up = dot(n, halfway);
  if (up <= 0.0) { return 0.0; }
  float along = halfway.x - up * n.x;
  float across2 = max(0.0, 1.0 - up * up - along * along);
  return exp(-(along * along * ${g(1 / L.streakAlong ** 2)} + across2 * ${g(1 / L.streakAcross ** 2)}) / (up * up));
}
float cargoOrder(vec2 p) {
  vec2 cell = vec2((p.x - ${g(CARGO.x0)}) * ${g(CARGO.along / (CARGO.x1 - CARGO.x0))}, (p.y + ${g(CARGO.half)}) * ${g(CARGO.across / (2 * CARGO.half))});
  if (cell.x < 0.0 || cell.x >= ${g(CARGO.along)} || cell.y < 0.0 || cell.y >= ${g(CARGO.across)}) { return 2.0; }
  return (floor(cell.x) * ${g(CARGO.across)} + mod(floor(cell.y) + 2.0, ${g(CARGO.across)})) * ${g(1 / (CARGO.along * CARGO.across))};
}
float gleamAt(vec2 p) {
  float lean = u_bank.y * ${g(1 / ROLL.full)};
  float off = (p.y + ${g(L.gleamSlant)} * p.x - sign(lean) * (${g(L.gleamFrom)} - ${g(L.gleamRun)} * abs(lean))) * ${g(1 / L.gleamWidth)};
  return ${g(L.gleamGain)} * smoothstep(0.15, 0.6, abs(lean)) * exp(-off * off);
}
float glintAt(vec2 level) {
  vec2 lean = level;
  lean.y -= ${g(L.glintRoll)} * u_bank.y;
  float toward = dot(lean, u_toward.xy);
  return smoothstep(${g(L.glintFrom)}, ${g(L.glintFrom + L.glintSoft)}, toward)
    * (1.0 - smoothstep(${g(L.glintTo)}, ${g(L.glintTo + L.glintSoft)}, toward))
    * (1.0 - smoothstep(${g(L.glintHalf)}, ${g(L.glintHalf + L.glintSoft)}, abs(level.y * u_toward.x - level.x * u_toward.y)));
}
/** The pilot at p, in helmet radii: the shell of the helmet, its visor, the shoulders. */
vec3 pilotAt(vec2 p) {
  float shell = 1.0 - smoothstep(0.8, 1.15, length(p));
  float visor = 1.0 - smoothstep(0.45, 0.7, length(vec2((p.x - ${g(PILOT.visor / PILOT.helmet)}) * 1.2, p.y * 0.7)));
  float suit = 1.0 - smoothstep(0.85, 1.15, length(vec2((p.x + 0.7) / 0.8, p.y / 2.0)));
  return vec3(shell, shell * visor, suit * (1.0 - shell));
}
vec3 paintShoulder(vec3 paint) {
  float peak = max(paint.r, max(paint.g, paint.b));
  if (peak <= ${g(L.paintKnee)}) { return paint; }
  const float room = ${g(L.paintCeiling - L.paintKnee)};
  return paint * (${g(L.paintKnee)} + room * (1.0 - exp(-(peak - ${g(L.paintKnee)}) / room))) / peak;
}
vec4 hullLight(vec2 q) {
  vec4 seen = seenAt(q);
  if (seen.w < 0.0) { return vec4(0.0); }
  vec3 p = seen.xyz;
  float side = seen.w;
  vec2 uv = mapUv(p.xy);
  vec4 paint = textureLod(u_paint, uv, u_lod);
  float cover = abs(u_bank.y) < ${g(LEVEL_ROLL)} ? paint.a : 1.0;
  if (cover < 0.004) { return vec4(0.0); }
  vec4 finish = textureLod(u_finish, uv, u_lod);
  vec4 light = textureLod(u_light, uv, u_lod);
  vec4 relief = textureLod(u_relief, uv, u_lod);
  float crew = finish.r * ${g(FINISH_RANGE)};
  vec2 torn = woundsAt(p.xy, u_events.w, u_burnt.xy);
  float burn = torn.x;
  float gloss = finish.g * ${g(FINISH_RANGE)} * (1.0 - burn) * (1.0 - side);
  float metal = finish.b;
  float glass = finish.a * (1.0 - side);
  float open = light.a;
  vec3 n = vec3(relief.xy * 2.0 - 1.0, 0.0);
  n.z = sqrt(max(0.06, 1.0 - dot(n.xy, n.xy)));
  n.xy += vec2(${g(L.dome)} * p.x, ${g(L.ridge)} * p.y / (${g(L.ridgeWidth)} + abs(p.y)));
  n.yz = mix(n.yz, vec2(sign(u_eye.y), ${g(HULL_SIDE.up)}), side);
  n = normalize(n);
  float mark = pilotMark((vec2(p.x, abs(p.y)) - u_markBox.xy) / (u_markBox.zw - u_markBox.xy), u_livery.w)
    * max(smoothstep(0.24, 0.32, paint.b), smoothstep(0.5, 0.8, crew)) * (1.0 - metal) * (1.0 - glass);
  float crate = u_hauler > 0.5 && cargoOrder(p.xy) < u_livery.x && metal < 0.5 ? 1.0 : 0.0;
  vec3 base = paint.rgb + u_crew * crew;
  base = mix(base, mix(u_crew, ${glslVec3(PILOT_MARKS.pale)}, smoothstep(0.5, 0.8, crew)), mark);
  base = mix(base, ${glslVec3(CRATE.color)}, crate);
  base *= (1.0 - ${g(WOUND.depth)} * burn) * (1.0 - ${g(HULL_SIDE.dark)} * side);
  float shadow = shadeAt(p);
  float lambert = max(dot(n, u_key), 0.0) * shadow;
  float facing = clamp(dot(n, u_eye), 0.0, 1.0);
  float rolled = clamp(1.0 + u_bank.w * p.y, ${g(L.rollFloor)}, ${g(L.rollCeiling)});
  float exposure = rolled * (1.0 + ${g(L.crossFade)} * dot(p.xy, u_toward.xy));
  float lit = ${g(L.keyGain)} * pow(lambert, ${g(L.keyPower)}) * (0.45 + 0.55 * open);
  float raised = ${g(L.rollSheen)} * max(rolled - 1.0, 0.0) * facing;
  vec3 halfway = normalize(u_key + u_eye);
  float shine = max(dot(n, halfway), 0.0);
  float sheen = (pow(shine, 22.0) * ${g(L.sheen)} + streakAt(n, halfway) * ${g(L.streak)}) * gloss * (1.0 - metal) * (1.0 - glass) * shadow;
  float fill = ${g(L.fillGain)} * mix(${g(L.fillWrap)}, 1.0, max(dot(n, u_fill), 0.0)) * (0.4 + 0.6 * exposure) * (0.3 + 0.7 * open);
  vec3 away = reflect(-u_eye, n);
  float mirrored = dot(away, u_key);
  float upward = dot(away, u_eye);
  vec3 sky = mix(${glslVec3(L.ambientLow)}, ${glslVec3(L.ambientHigh)}, facing);
  vec3 color = paintShoulder(base * ((sky * open + ${glslVec3(L.key)} * lit) * exposure + ${glslVec3(L.key)} * raised) * (1.0 - 0.5 * metal));
  color *= min(rolled, 1.0);
  vec3 kept = base * ${g(L.dropFloor)} * clamp((1.0 - rolled) * 4.0, 0.0, 1.0) * (0.4 + 0.6 * open);
  color = sqrt(color * color + kept * kept);
  color += ${glslVec3(L.key)} * sheen * exposure;
  color += (base + ${g(L.fillBase)}) * mix(${glslVec3(L.fill)}, u_identity, ${g(L.fillCrew)}) * fill;
  vec3 around = ${g(L.mirrorFloor)} + ${glslVec3(L.mirrorSky)} * smoothstep(-0.3, 0.7, upward) + ${glslVec3(L.mirrorKey)} * smoothstep(${g(L.mirrorFrom)}, 1.0, mirrored) * shadow;
  color += around * base * metal * ${g(L.mirror)} * open * exposure;
  color += ${glslVec3(L.key)} * gleamAt(p.xy) * min(gloss, 1.0) * shadow * (0.2 + base);
  vec3 pilot = pilotAt((p.xy - ${g(PILOT.depth)} * u_eye.xy / u_eye.z - vec2(mix(${g(PILOT.at.scout)}, ${g(PILOT.at.hauler)}, u_hauler), 0.0)) * ${g(1 / PILOT.helmet)});
  vec2 dome = relief.xy * 2.0 - 1.0;
  vec3 pane = mix(${glslVec3(L.glassDeep)} + ${glslVec3(L.cabin)} * mix(${g(L.cabinIdle)}, 1.0, u_livery.z), ${glslVec3(PILOT.suit)}, pilot.z) * (1.0 - pilot.x)
    + ${glslVec3(PILOT.shell)} * (pilot.x - pilot.y) + ${glslVec3(PILOT.glass)} * pilot.y;
  pane += ${glslVec3(L.glassSky)} * (0.25 + 0.75 * smoothstep(-0.35, 0.55, dome.x)) * (1.0 - 0.7 * pilot.x);
  pane = pane * (1.0 - smoothstep(${g(L.glassFrame[0])}, ${g(L.glassFrame[1])}, length(dome))) + ${glslVec3(L.glassGlint)} * glintAt(dome);
  color = mix(color, pane * (1.0 - ${g(WOUND.depth)} * burn), glass);
  float bells = pow(light.r, 1.4) * u_events.x;
  vec3 flame = mix(u_identity, ${glslVec3(L.bellHot)}, clamp(light.r * 1.3, 0.0, 1.0) * max(u_burnt.z, ${g(L.bellIdle)}));
  // Firelight is strong enough to show its own colour on any paint: teal glows amber, not green.
  vec3 warmed = mix(base, vec3(dot(base, vec3(0.3, 0.5, 0.2))), 0.75);
  color += flame * bells * (${g(L.bellWash)} + ${g(L.bellGain)} * warmed) * (0.3 + 0.7 * open);
  color += ${glslVec3(L.muzzle)} * light.g * u_events.y * (${g(L.muzzleWash)} + ${g(L.muzzleGain)} * base);
  vec2 strobe = (vec2(p.x, abs(p.y)) - u_beacon.xy) * ${g(1 / BEACONS.radius)};
  color += ${glslVec3(BEACONS.color)} * u_beacon.z * ${g(BEACONS.gain)} * exp(-dot(strobe, strobe));
  color += ${glslVec3(CRATE.color)} * ${g(CRATE.glow)} * u_livery.y * crate;
  color += ${glslVec3(WOUND.ember)} * torn.y * (0.9 + 0.8 * u_events.w);
  vec2 turn = vec2(cos(u_place.w), sin(u_place.w));
  vec3 lean = normalize(vec3(n.x, u_bank.x * n.y - u_bank.y * n.z, u_bank.y * n.y + u_bank.x * n.z) + vec3(q * ${g(L.burstLean)}, 0.0));
  vec3 burst = burstLight(u_place.xy + vec2(turn.x * q.x - turn.y * q.y, turn.y * q.x + turn.x * q.y) * u_place.z,
    vec3(turn.x * lean.x - turn.y * lean.y, turn.y * lean.x + turn.x * lean.y, lean.z), 0.0);
  vec3 brightest = vec3(max(burst.r, max(burst.g, burst.b)));
  float loyal = clamp(crew, 0.0, 1.0) * (1.0 - mark) * (1.0 - crate) * ${g(L.burstCrew)};
  float flank = 1.0 - ${g(1 - L.rimFlank)} * side;
  color += mix(${glslVec3(L.rim)}, u_identity, ${g(L.rimCrew)}) * ${g(L.rimGain)} * rimAt(p.xy) * flank;
  float strongest = max(color.r, max(color.g, color.b));
  vec3 own = u_crew / max(u_crew.r, max(u_crew.g, u_crew.b));
  float painted = clamp(crew, 0.0, 1.0) * (1.0 - mark) * (1.0 - crate) * (1.0 - glass);
  color = mix(color, strongest * mix(own, vec3(1.0), ${g(L.holdWhite)}),
    smoothstep(${g(L.holdFrom)}, ${g(L.holdBy)}, strongest) * painted);
  color += mix(burst, brightest, loyal) * base * ${g(L.burstBase)} + mix(burst, brightest * u_identity, loyal) * ${g(L.burstWash)};
  color *= mix(1.0, 1.0 / max(1.0, max(color.r, max(color.g, color.b)) * ${g(1 / L.burstMost)}), painted);
  float blow = u_events.z * u_events.z;
  float struck = smoothstep(${g(BLOW_SIDE.from)}, ${g(BLOW_SIDE.full)}, dot(q, u_toward.zw)) * mix(${g(BLOW_SIDE.flat)}, 1.0, max(dot(n.xy, u_toward.zw), 0.0));
  vec2 spot = q - u_toward.zw * 0.8;
  color += blow * (${glslVec3(L.blow)} * struck * (${g(L.blowWash)} + ${g(L.blowGain)} * base) + ${glslVec3(L.blowSpot)} * ${g(L.blowSpotGain)} * exp(-9.0 * dot(spot, spot)));
  if (u_glint.y > 0.0) {
    int part = int(texelFetch(u_light, ivec2(uv * ${g(HULL_MAP)}), 0).b * 255.0 + 0.5);
    float off = (p.x + ${g(L.barSlant)} * p.y - ${g(L.barReach)} * (2.0 * u_glint.x - 1.0)) * ${g(1 / L.barWidth)};
    float bar = (int(u_glint.y) >> part & 1) == 1 ? exp(-off * off) : 0.0;
    color += ${glslVec3(L.bar)} * bar * (${g(L.barWash)} + ${g(L.barGain)} * base);
  }
  return vec4(color, cover);
}`;
