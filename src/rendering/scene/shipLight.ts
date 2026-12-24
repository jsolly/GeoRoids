/**
 * How a crew hull takes light in play. The hull is a baked picture of the hangar's hero
 * model (`shipBake.ts`); every frame each renderer lights it with the rules here, so the
 * key, the roll, the pilot's colour, the engines, the guns and a blow all still work on it.
 *
 * The hull is the richest, highest-contrast thing on screen: a warm key, little ambient,
 * near-black joints, and one thin cool rim on the side away from the key. Roll is made
 * plain in light as well as in shape: the lights turn further than the hull does, the side
 * that rises brightens and the side that drops falls into shade.
 *
 * `HullLight` is the light per texel on numbers, for the Canvas 2D twin; `HULL_LIGHT_GLSL`
 * is the same rules for the WebGL2 tile shader. Change both together.
 */

import type { ShipKitId } from '../../../shared-types';
import { burstLightOn } from './burstLights';
import type { HullRow, SceneFrame } from './sceneFrame';
import { glslFloat, glslVec3, hexToRgb, KEY_LIGHT, type Rgb, SHADING } from './shading';
import {
  FINISH_RANGE,
  HULL_DEPTH,
  HULL_HIGH,
  HULL_LOW,
  HULL_MAP,
  HULL_REACH,
  type ShipBake,
} from './shipBake';

export const SHIP_LIGHT = {
  key: [1.06, 0.99, 0.88] as Rgb,
  keyGain: 3.4,
  /** The key falls away faster than a matte face's would: lit flanks blaze, decks sit in mid-tone. */
  keyPower: 1.35,
  /** Sky light on a face turned down and on one turned up. */
  ambientLow: [0.05, 0.07, 0.13] as Rgb,
  ambientHigh: [0.28, 0.33, 0.43] as Rgb,
  /**
   * The hull is lit as one swelling body: each face leans outward by this much per unit of its
   * distance from the centre, along the hull and across it, so a ship has a light side, a middle
   * and a dark side at any size.
   */
  dome: [0.15, 0.4] as const,
  /** Enamel: the pilot's colour deepened by this power and laid on this thick. */
  paintPower: 1.7,
  paintDepth: 0.74,
  /** Lit paint brightens freely up to the knee, then levels off at the ceiling, in its own hue. */
  paintKnee: 0.55,
  paintCeiling: 1,
  /** Shade a taller part casts on the plating beside it: how much of the key it takes. */
  shadow: 0.72,
  /** Strength of the sheen and of the tight glint in it. */
  sheen: 0.34,
  glint: 0.5,
  /** How bright polished metal mirrors its surroundings. */
  mirror: 1.15,
  /** What it mirrors: a dark floor, the sky over the hull and the quarter the key stands in. */
  mirrorFloor: 0.03,
  mirrorSky: [0.12, 0.17, 0.27] as Rgb,
  mirrorKey: [0.72, 0.8, 0.9] as Rgb,
  /** Canopy glass: the light deep in it, the sky in its hard-edged reflection, and the glint there. */
  glassDeep: [0.05, 0.15, 0.24] as Rgb,
  glassSky: [0.5, 0.74, 0.92] as Rgb,
  /** The one rim, on the side away from the key: cold light from below the horizon. */
  rim: hexToRgb('#A9DBFF'),
  rimGain: 0.5,
  /** Strength of the hull's own running lights. */
  lamp: 1.5,
  /** How much further than the hull the lights turn as it rolls. */
  rollTurn: 1.7,
  /** Light the raised side gains and the dropped side loses, per unit of height the roll gives it. */
  rollLift: 2.4,
  rollFloor: 0.4,
  rollCeiling: 1.9,
  /** The hull's own fire on its plating: hot at the bell, the pilot's colour further out. */
  bellHot: [1, 0.6, 0.26] as Rgb,
  bellGain: 1.7,
  bellWash: 0.22,
  muzzle: [1, 0.86, 0.6] as Rgb,
  muzzleGain: 3,
  muzzleWash: 0.2,
  /** A blow over the plating. */
  flash: 2.2,
  /** A burst's light on dark plating, which its own colour would lose. */
  burstFloor: 0.12,
} as const;

/** A loaded cargo container: gold, the loot colour, with a glow that pulses while the hold is full. */
const CRATE = { color: [0.94, 0.62, 0.12] as Rgb, glow: 0.3 } as const;
/**
 * The Hauler's three containers behind the bridge, model units: `x0` to `x1` along the hull and
 * `half` to each side. Each is `along` straps long; the hold fills aft to fore, spine first.
 */
const CARGO = { x0: -0.571, x1: -0.269, half: 0.219, along: 3, across: 3 } as const;

/**
 * Each pilot's own marking on both wings or towers, so two wingmen are two ships and not one
 * ship twice: pale over the pilot's colour, the pilot's colour over cream. Boxes are model
 * units: x along the hull, y out from the spine.
 */
export const PILOT_MARKS = {
  /** A stripe fore and aft, two bars, a slash, a half panel, a checkerboard. */
  count: 5,
  box: { scout: [-0.56, 0.44, -0.2, 0.62], hauler: [-0.12, 0.5, 0.42, 0.67] } as Readonly<
    Record<ShipKitId, readonly [x0: number, y0: number, x1: number, y1: number]>
  >,
  paint: [0.9, 0.9, 0.86] as Rgb,
} as const;

const SCORCH = { spread: 0.62, soft: 0.2, depth: 0.8, ember: [1, 0.36, 0.08] as Rgb } as const;

/** Steps of the walk that finds the cast shade, and of the walk down through a rolled hull. */
const SHADE_STEPS = 9;
const VIEW_STEPS = 24;
const VIEW_HALVINGS = 4;
/**
 * A rolled hull shows the sides of its parts, which the pictures, taken from above, never saw.
 * Points this far (model units) under the edge above them are a side. It carries that edge's paint
 * down, a little darker, and faces out and only so far up.
 */
const HULL_SIDE = { from: 0.015, to: 0.05, dark: 0.3, up: 0.45, inside: 0.016 } as const;
/** A roll this small is drawn as level: its parallax is under a tenth of a texel. */
const LEVEL_ROLL = 0.004;

const C = [0, 1, 2] as const;
const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const dot = (a: Readonly<Rgb>, b: Readonly<Rgb>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The enamel of a pilot's colour. */
export function crewPaint(identity: Readonly<Rgb>): Rgb {
  return identity.map((value) => value ** SHIP_LIGHT.paintPower * SHIP_LIGHT.paintDepth) as Rgb;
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
  const lit = [
    v > 0.36 && v < 0.72,
    (u > 0.16 && u < 0.36) || (u > 0.56 && u < 0.76),
    u - 0.45 * v > 0.12 && u - 0.45 * v < 0.42,
    u < 0.42,
    (u * 1.5) % 1 > 0.5 !== v > 0.5,
  ][mark];
  return lit === true ? 1 : 0;
}

/** 0 clean to 1 charred at a model point: fixed blotches that spread as the hull fails. */
function scorchAt(x: number, y: number, damage: number): number {
  const blotch =
    0.5 + 0.3 * Math.sin(x * 8 + 1.3) * Math.sin(y * 9 + 0.7) + 0.2 * Math.sin(x * 19 - y * 15 + 2);
  const from = 1 - SCORCH.spread * damage;
  return damage > 0 ? smooth(from, from + SCORCH.soft, blotch) : 0;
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
  private eye: Rgb = [0, 0, 1];
  private paint: Rgb = [0, 0, 0];
  private roll = 0;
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
    this.row = row;
    const lit = row.bank * SHIP_LIGHT.rollTurn;
    this.key = hullAxes(KEY_LIGHT, row.angle, lit);
    this.eye = hullAxes([0, 0, 1], row.angle, row.bank);
    this.turn = [Math.cos(row.angle), Math.sin(row.angle)];
    this.roll = Math.sin(row.bank) * SHIP_LIGHT.rollLift;
    this.paint = crewPaint(row.identity);
  }

  /** What the bursts near the hull throw on model normal `n` at (x, across), into `burst`. */
  private burstAt(x: number, across: number, n: Readonly<Rgb>): void {
    const { burstLights, burstLightCount } = this.frame as SceneFrame;
    const row = this.row as HullRow;
    const [cos, sin] = this.turn;
    const [cb, sb] = [Math.cos(row.bank), Math.sin(row.bank)];
    const ny = cb * n[1] - sb * n[2];
    burstLightOn(
      burstLights,
      burstLightCount,
      row.x + (cos * x - sin * across) * row.scale,
      row.y + (sin * x + cos * across) * row.scale,
      cos * n[0] - sin * ny,
      sin * n[0] + cos * ny,
      sb * n[1] + cb * n[2],
      burst
    );
  }

  private read(name: keyof typeof this.texel, x: number, y: number): number[] {
    const { size } = this.level;
    const from = this.level[name];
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

  /**
   * The model point seen at (x, across) of the turned but still rolled hull, into `out`, and how
   * far it lies on a part's side rather than its top, 0 to 1; -1 when the sight line misses.
   */
  private seen(x: number, across: number, out: Rgb): number {
    const { bank } = this.row as HullRow;
    out[0] = x;
    out[1] = across;
    if (Math.abs(bank) < LEVEL_ROLL) {
      out[2] = this.height(this.read('relief', x, across)[2] as number);
      return 0;
    }
    // Down the line of sight from above the hull: the first height at which it meets the solid
    // between the hull's underside and its top, then halved in on between the last two steps.
    const [cos, sin] = [Math.cos(bank), Math.sin(bank) * HULL_DEPTH];
    const step = (HULL_HIGH - HULL_LOW) / VIEW_STEPS;
    let wasOver = false;
    for (let i = 0; i <= VIEW_STEPS; i++) {
      const z = HULL_HIGH - i * step;
      const relief = this.read('relief', x, (across + sin * z) / cos);
      const top = this.height(relief[2] as number);
      const low = this.height(relief[3] as number);
      const solid = top > low;
      if (solid && top >= z && (wasOver || low <= z)) {
        let [above, below] = [z + step, z];
        for (let k = 0; k < VIEW_HALVINGS; k++) {
          const middle = (above + below) / 2;
          const met = this.height(
            this.read('relief', x, (across + sin * middle) / cos)[2] as number
          );
          if (met >= middle) {
            below = middle;
          } else {
            above = middle;
          }
        }
        out[1] = (across + sin * below) / cos;
        out[2] = below;
        // The edge itself is a ramp a texel wide; what stands behind it says whether it is a side.
        const inside = out[1] - Math.sign(sin) * HULL_SIDE.inside;
        const crown = this.height(this.read('relief', x, inside)[2] as number);
        const side = smooth(HULL_SIDE.from, HULL_SIDE.to, crown - below);
        out[1] += (inside - out[1]) * side;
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
    // A sight line that met the rolled hull's side met all of it.
    const cover = side > 0 ? 1 : (paint[3] as number);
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
    let lamp = (light[2] as number) * L.lamp * row.glow * (1 - side);
    const open = light[3] as number;
    const nx = (relief[0] as number) * 2 - 1 + L.dome[0] * p[0];
    const ny = (relief[1] as number) * 2 - 1 + L.dome[1] * p[1];
    const n: Rgb = [nx, ny, Math.sqrt(Math.max(0.06, 1 - nx * nx - ny * ny))];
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
      smooth(0.25, 0.5, crew + (paint[0] as number)) *
      (1 - metal);
    const crate =
      row.hull.fit.kitId === 'hauler' && cargoOrder(p[0], p[1]) < row.cargo && metal < 0.5 ? 1 : 0;
    const burn = scorchAt(p[0], p[1], row.damage);
    gloss *= 1 - burn;
    lamp *= 1 - burn;
    const base = look;
    for (const c of C) {
      const own = (paint[c] as number) + (this.paint[c] as number) * crew;
      const marked = crew > 0.5 ? PILOT_MARKS.paint[c] : (this.paint[c] as number);
      const laid = own + (marked - own) * mark;
      base[c] =
        (laid + (CRATE.color[c] - laid) * crate) *
        (1 - SCORCH.depth * burn) *
        (1 - HULL_SIDE.dark * side);
    }
    const key = this.key;
    const shadow = this.shadeAt(p);
    gloss *= 1 - side;
    const lambert = Math.max(0, dot(n, key)) * shadow;
    const facing = clamp(dot(n, this.eye));
    const exposure = clamp(1 + this.roll * p[1], L.rollFloor, L.rollCeiling);
    const lit = L.keyGain * lambert ** L.keyPower * (0.45 + 0.55 * open);
    const half: Rgb = [key[0] + this.eye[0], key[1] + this.eye[1], key[2] + this.eye[2]];
    const shine = Math.max(0, dot(n, half)) / Math.hypot(...half);
    const sheen =
      (shine ** (10 + 30 * gloss) * gloss * L.sheen + shine ** 160 * gloss * L.glint) * shadow;
    // What a polished face mirrors: how far its reflection turns to the key and to the sky.
    const twice = 2 * dot(n, this.eye);
    const mirrored = twice * dot(n, key) - dot(this.eye, key);
    const upward = twice * facing - 1;
    const bells = (light[0] as number) ** 1.4 * row.engine;
    const guns = (light[1] as number) * row.muzzle;
    const heat = clamp((light[0] as number) * 1.3);
    this.burstAt(x, across, n);
    let peak = 0;
    for (const c of C) {
      const sky = L.ambientLow[c] + (L.ambientHigh[c] - L.ambientLow[c]) * facing;
      out[c] = base[c] * (sky * open + L.key[c] * lit) * exposure * (1 - 0.35 * metal);
      peak = Math.max(peak, out[c]);
    }
    const shoulder = paintShoulder(peak);
    const grey = base[0] * 0.3 + base[1] * 0.5 + base[2] * 0.2;
    for (const c of C) {
      const around =
        L.mirrorFloor +
        L.mirrorSky[c] * smooth(-0.3, 0.7, upward) +
        L.mirrorKey[c] * smooth(0.45, 0.8, mirrored);
      let color = out[c] * shoulder + L.key[c] * sheen;
      color += around * base[c] * metal * L.mirror * open * exposure;
      if (glass > 0) {
        const pane =
          L.glassDeep[c] * (0.5 + 0.9 * smooth(0.6, -0.4, dot(n, key))) +
          L.glassSky[c] *
            smooth(0.02, 0.08, mirrored) *
            (0.35 + 0.75 * smooth(0.4, 0.95, mirrored)) *
            exposure +
          1.3 * smooth(0.93, 0.97, mirrored);
        color += (pane - color) * glass;
      }
      const flame = row.identity[c] + (L.bellHot[c] - row.identity[c]) * heat;
      const warmed = base[c] + (grey - base[c]) * 0.75;
      color += flame * bells * (L.bellWash + L.bellGain * warmed);
      color += L.muzzle[c] * guns * (L.muzzleWash + L.muzzleGain * base[c]);
      color += (base[c] / Math.max(0.35, peakOf(base))) * lamp;
      color += CRATE.color[c] * CRATE.glow * row.cargoLamp * crate;
      color += SCORCH.ember[c] * burn * (1 - burn) * 2 * row.damage;
      color += burst[c] * (base[c] + L.burstFloor);
      color += row.flash * row.flash * SHADING.flashColor[c] * (L.flash * (0.6 + lambert));
      out[c] = color;
    }
    return cover;
  }
}

const point: Rgb = [0, 0, 0];
const look: Rgb = [0, 0, 0];
const burst: Rgb = [0, 0, 0];

function peakOf(color: Readonly<Rgb>): number {
  return Math.max(color[0], color[1], color[2]);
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
uniform sampler2D u_light;  // bells, guns, own light, open sky
uniform float u_lod;
uniform vec4 u_place;    // world x, y, scale, angle
uniform vec4 u_bank;     // cos, sin, sin counted for the hull's depth, exposure per unit across
uniform vec3 u_key;      // model axes, further turned
uniform vec3 u_eye;
uniform vec3 u_identity;
uniform vec3 u_crew;     // its enamel
uniform vec4 u_events;   // engine, muzzle, flash, damage
uniform vec4 u_livery;   // cargo fill, crate glow, running lights, wing marking
uniform vec4 u_markBox;
uniform float u_hauler;
uniform float u_pixel;   // model units one drawn pixel covers
vec2 mapUv(vec2 p) { return p * ${g(0.5 / HULL_REACH)} + 0.5; }
float heightOf(float share) { return ${g(HULL_LOW)} + share * ${g(HULL_HIGH - HULL_LOW)}; }
vec4 reliefAt(vec2 p) { return textureLod(u_relief, mapUv(p), u_lod); }
/** The model point seen at q of the turned, still rolled hull, and how far it lies on a side; w -1 misses. */
vec4 seenAt(vec2 q) {
  if (abs(u_bank.y) < ${g(LEVEL_ROLL)}) { return vec4(q, heightOf(reliefAt(q).z), 0.0); }
  const float step = ${g((HULL_HIGH - HULL_LOW) / VIEW_STEPS)};
  bool wasOver = false;
  for (int i = 0; i <= ${VIEW_STEPS}; i++) {
    float z = ${g(HULL_HIGH)} - float(i) * step;
    vec4 relief = reliefAt(vec2(q.x, (q.y + u_bank.z * z) / u_bank.x));
    float top = heightOf(relief.z);
    float low = heightOf(relief.w);
    bool solid = top > low;
    if (solid && top >= z && (wasOver || low <= z)) {
      float above = z + step;
      float below = z;
      for (int k = 0; k < ${VIEW_HALVINGS}; k++) {
        float middle = (above + below) * 0.5;
        if (heightOf(reliefAt(vec2(q.x, (q.y + u_bank.z * middle) / u_bank.x)).z) >= middle) { below = middle; } else { above = middle; }
      }
      vec2 p = vec2(q.x, (q.y + u_bank.z * below) / u_bank.x);
      vec2 inside = p - vec2(0.0, sign(u_bank.z) * ${g(HULL_SIDE.inside)});
      float side = smoothstep(${g(HULL_SIDE.from)}, ${g(HULL_SIDE.to)}, heightOf(reliefAt(inside).z) - below);
      return vec4(mix(p, inside, side), below, side);
    }
    wasOver = solid && top < z;
  }
  return vec4(0.0, 0.0, 0.0, -1.0);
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
float band(float x, float from, float to) {
  float soft = u_pixel * 4.0;
  return smoothstep(from - soft, from + soft, x) * (1.0 - smoothstep(to - soft, to + soft, x));
}
float pilotMark(vec2 p, float mark) {
  if (mark < -0.5) { return 0.0; }
  float inside = band(p.x, 0.0, 1.0) * band(p.y, 0.0, 1.0);
  float shape = band(p.y, 0.36, 0.72);
  if (mark > 3.5) {
    shape = abs(band(fract(p.x * 1.5), 0.5, 1.0) - band(p.y, 0.5, 1.1));
  } else if (mark > 2.5) {
    shape = band(p.x, -0.1, 0.42);
  } else if (mark > 1.5) {
    shape = band(p.x - 0.45 * p.y, 0.12, 0.42);
  } else if (mark > 0.5) {
    shape = max(band(p.x, 0.16, 0.36), band(p.x, 0.56, 0.76));
  }
  return shape * inside;
}
float scorchAt(vec2 p, float damage) {
  float blotch = 0.5 + 0.3 * sin(p.x * 8.0 + 1.3) * sin(p.y * 9.0 + 0.7) + 0.2 * sin(p.x * 19.0 - p.y * 15.0 + 2.0);
  float from = 1.0 - ${g(SCORCH.spread)} * damage;
  return damage > 0.0 ? smoothstep(from, from + ${g(SCORCH.soft)}, blotch) : 0.0;
}
float cargoOrder(vec2 p) {
  vec2 cell = vec2((p.x - ${g(CARGO.x0)}) * ${g(CARGO.along / (CARGO.x1 - CARGO.x0))}, (p.y + ${g(CARGO.half)}) * ${g(CARGO.across / (2 * CARGO.half))});
  if (cell.x < 0.0 || cell.x >= ${g(CARGO.along)} || cell.y < 0.0 || cell.y >= ${g(CARGO.across)}) { return 2.0; }
  return (floor(cell.x) * ${g(CARGO.across)} + mod(floor(cell.y) + 2.0, ${g(CARGO.across)})) * ${g(1 / (CARGO.along * CARGO.across))};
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
  float cover = side > 0.0 ? 1.0 : paint.a;
  if (cover < 0.004) { return vec4(0.0); }
  vec4 finish = textureLod(u_finish, uv, u_lod);
  vec4 light = textureLod(u_light, uv, u_lod);
  vec4 relief = textureLod(u_relief, uv, u_lod);
  float crew = finish.r * ${g(FINISH_RANGE)};
  float burn = scorchAt(p.xy, u_events.w);
  float gloss = finish.g * ${g(FINISH_RANGE)} * (1.0 - burn) * (1.0 - side);
  float metal = finish.b;
  float glass = finish.a * (1.0 - side);
  float lamp = light.b * ${g(L.lamp)} * u_livery.z * (1.0 - side) * (1.0 - burn);
  float open = light.a;
  vec3 n = vec3(relief.xy * 2.0 - 1.0 + p.xy * vec2(${L.dome.map(g).join(', ')}), 0.0);
  n.z = sqrt(max(0.06, 1.0 - dot(n.xy, n.xy)));
  n.yz = mix(n.yz, vec2(sign(u_eye.y), ${g(HULL_SIDE.up)}), side);
  n = normalize(n);
  float mark = pilotMark((vec2(p.x, abs(p.y)) - u_markBox.xy) / (u_markBox.zw - u_markBox.xy), u_livery.w)
    * smoothstep(0.25, 0.5, crew + paint.r) * (1.0 - metal);
  float crate = u_hauler > 0.5 && cargoOrder(p.xy) < u_livery.x && metal < 0.5 ? 1.0 : 0.0;
  vec3 base = paint.rgb + u_crew * crew;
  base = mix(base, crew > 0.5 ? ${glslVec3(PILOT_MARKS.paint)} : u_crew, mark);
  base = mix(base, ${glslVec3(CRATE.color)}, crate);
  base *= (1.0 - ${g(SCORCH.depth)} * burn) * (1.0 - ${g(HULL_SIDE.dark)} * side);
  float shadow = shadeAt(p);
  float lambert = max(dot(n, u_key), 0.0) * shadow;
  float facing = clamp(dot(n, u_eye), 0.0, 1.0);
  float exposure = clamp(1.0 + u_bank.w * p.y, ${g(L.rollFloor)}, ${g(L.rollCeiling)});
  float lit = ${g(L.keyGain)} * pow(lambert, ${g(L.keyPower)}) * (0.45 + 0.55 * open);
  float shine = max(dot(n, normalize(u_key + u_eye)), 0.0);
  float sheen = (pow(shine, 10.0 + 30.0 * gloss) * ${g(L.sheen)} + pow(shine, 160.0) * ${g(L.glint)}) * gloss * shadow;
  vec3 away = reflect(-u_eye, n);
  float mirrored = dot(away, u_key);
  float upward = dot(away, u_eye);
  vec3 sky = mix(${glslVec3(L.ambientLow)}, ${glslVec3(L.ambientHigh)}, facing);
  vec3 color = paintShoulder(base * (sky * open + ${glslVec3(L.key)} * lit) * exposure * (1.0 - 0.35 * metal));
  color += ${glslVec3(L.key)} * sheen;
  vec3 around = ${g(L.mirrorFloor)} + ${glslVec3(L.mirrorSky)} * smoothstep(-0.3, 0.7, upward) + ${glslVec3(L.mirrorKey)} * smoothstep(0.45, 0.8, mirrored);
  color += around * base * metal * ${g(L.mirror)} * open * exposure;
  vec3 pane = ${glslVec3(L.glassDeep)} * (0.5 + 0.9 * smoothstep(0.6, -0.4, dot(n, u_key)))
    + ${glslVec3(L.glassSky)} * smoothstep(0.02, 0.08, mirrored) * (0.35 + 0.75 * smoothstep(0.4, 0.95, mirrored)) * exposure
    + 1.3 * smoothstep(0.93, 0.97, mirrored);
  color = mix(color, pane, glass);
  float bells = pow(light.r, 1.4) * u_events.x;
  vec3 flame = mix(u_identity, ${glslVec3(L.bellHot)}, clamp(light.r * 1.3, 0.0, 1.0));
  // Firelight is strong enough to show its own colour on any paint: teal glows amber, not green.
  vec3 warmed = mix(base, vec3(dot(base, vec3(0.3, 0.5, 0.2))), 0.75);
  color += flame * bells * (${g(L.bellWash)} + ${g(L.bellGain)} * warmed);
  color += ${glslVec3(L.muzzle)} * light.g * u_events.y * (${g(L.muzzleWash)} + ${g(L.muzzleGain)} * base);
  color += base / max(0.35, max(base.r, max(base.g, base.b))) * lamp;
  color += ${glslVec3(CRATE.color)} * ${g(CRATE.glow)} * u_livery.y * crate;
  color += ${glslVec3(SCORCH.ember)} * burn * (1.0 - burn) * 2.0 * u_events.w;
  vec2 turn = vec2(cos(u_place.w), sin(u_place.w));
  vec3 rolled = vec3(n.x, u_bank.x * n.y - u_bank.y * n.z, u_bank.y * n.y + u_bank.x * n.z);
  color += burstLight(u_place.xy + vec2(turn.x * q.x - turn.y * q.y, turn.y * q.x + turn.x * q.y) * u_place.z,
    vec3(turn.x * rolled.x - turn.y * rolled.y, turn.y * rolled.x + turn.x * rolled.y, rolled.z), 0.0) * (base + ${g(L.burstFloor)});
  color += u_events.z * u_events.z * ${glslVec3(SHADING.flashColor)} * ${g(L.flash)} * (0.6 + lambert);
  return vec4(color, cover);
}`;
