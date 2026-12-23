/**
 * How a crew hull takes light, beyond the shared rig in `shading.ts`. The hull is
 * the richest, highest-contrast thing on screen, so it gets a wide value range of
 * its own: a strong key, very little ambient, and a warm kicker low on the side
 * away from the key that cuts the outline out of the teal floor.
 *
 * Roll is made plain in light as well as in shape: the lights turn further than
 * the hull does, the side that rises brightens and the side that drops falls into
 * shade. The WebGL2 hero shader is built from these numbers and the Canvas 2D twin
 * reads the same ones.
 */

import { glslFloat, HALF_VECTOR, KEY_LIGHT, type Rgb, RIM_DIRECTION, SHADING } from './shading';

export const SHIP_LIGHT = {
  key: [1, 0.965, 0.95] as Rgb,
  keyGain: 5.6,
  /** The key falls away faster than a matte face's would: lit flanks blaze, decks sit in mid-tone. */
  keyPower: 1.8,
  /** The twin's share of the key: its flat facets carry none of the baked shade that holds the plating down. */
  facetKeyShare: 0.56,
  /**
   * The hull is lit as one swelling body: each face leans outward by this much per unit of its
   * distance from the centre, along the hull and across it. That is what gives a ship a light side,
   * a middle and a near-black side that survive at any size, whatever its plating is doing.
   */
  dome: [0.38, 1] as const,
  /** How much of the painted plating shows: panel lines, vents and wear are texture, not tone. */
  panel: 0.36,
  /** How far white livery and its numbers lift the pilot's colour toward white. */
  livery: 0.18,
  /** How far a hull's paint is pushed from grey: enamel, not pastel. */
  vivid: 1.3,
  /** How far the hull's broad form (its blurred height) turns each face, so pods read as volumes. */
  form: 1,
  /** Sky light on a face turned down and on one turned up. */
  ambientLow: [0.014, 0.02, 0.042] as Rgb,
  ambientHigh: [0.075, 0.1, 0.165] as Rgb,
  /** Lit paint brightens freely up to the knee, then levels off at the ceiling. */
  paintKnee: 0.58,
  paintCeiling: 1.02,
  /** Strength of the tight glint on glossy paint. */
  glint: 0.6,
  /** The kicker: furnace amber, low over the floor. */
  kicker: [1, 0.55, 0.22] as Rgb,
  kickerHeight: 0.3,
  kickerGain: 0.35,
  /** The amber glint just inside the outline where the hull turns furthest from the key; it dies out along the flanks. */
  kickerRim: 0.5,
  /** How much further than the hull the lights turn as it rolls. */
  rollTurn: 1.7,
  /** Light the raised side gains and the dropped side loses, per unit of height the roll gives it. */
  rollLift: 4,
  rollFloor: 0.2,
  rollCeiling: 2.1,
  /**
   * Light the raised side catches from open sky, whichever way the ship heads: without it a hull
   * that rolls away from the key goes dark on both sides and stops reading as leaning.
   */
  rollSheen: 0.75,
  /** The hull's own fire on its plating: hot at the bell, the pilot's colour further out. */
  bellHot: [1, 0.6, 0.26] as Rgb,
  bellGain: 2,
  bellWash: 0.24,
  muzzle: [1, 0.86, 0.6] as Rgb,
  muzzleGain: 3,
  muzzleWash: 0.2,
} as const;

const CHANNELS = [0, 1, 2] as const;

/** Unit direction toward the kicker, in screen axes. */
export const KICKER_LIGHT: Readonly<Rgb> = (() => {
  const length = Math.hypot(1, SHIP_LIGHT.kickerHeight);
  return [
    RIM_DIRECTION[0] / length,
    RIM_DIRECTION[1] / length,
    SHIP_LIGHT.kickerHeight / length,
  ] as const;
})();

/** Push paint away from grey by `SHIP_LIGHT.vivid`, in place; `VIVID_GLSL` is the same rule. */
export function vividPaint(paint: Rgb): void {
  const grey = paint[0] * 0.3 + paint[1] * 0.5 + paint[2] * 0.2;
  for (const c of CHANNELS) {
    paint[c] = Math.max(0, grey + (paint[c] - grey) * SHIP_LIGHT.vivid);
  }
}

export const VIVID_GLSL = `
vec3 vividPaint(vec3 paint) {
  return max(mix(vec3(dot(paint, vec3(0.3, 0.5, 0.2))), paint, ${glslFloat(SHIP_LIGHT.vivid)}), 0.0);
}`;

const SCORCH = { spread: 0.62, soft: 0.2 } as const;

/**
 * How burnt a hull that has lost `damage` (0..1) of its health is at model point (x, y): 0 clean,
 * 1 charred. Fixed blotches that spread as the hull fails, on the same places on every ship.
 * `SCORCH_GLSL` is the same rule.
 */
export function hullScorch(x: number, y: number, damage: number): number {
  const blotch =
    0.5 + 0.3 * Math.sin(x * 8 + 1.3) * Math.sin(y * 9 + 0.7) + 0.2 * Math.sin(x * 19 - y * 15 + 2);
  const from = 1 - SCORCH.spread * damage;
  const t = Math.max(0, Math.min(1, (blotch - from) / SCORCH.soft));
  return damage > 0 ? t * t * (3 - 2 * t) : 0;
}

/** Share of a charred face's light that is lost. */
export const SCORCH_DEPTH = 0.78;

export const SCORCH_GLSL = `
float hullScorch(vec2 p, float damage) {
  float blotch = 0.5 + 0.3 * sin(p.x * 8.0 + 1.3) * sin(p.y * 9.0 + 0.7) + 0.2 * sin(p.x * 19.0 - p.y * 15.0 + 2.0);
  float from = 1.0 - ${glslFloat(SCORCH.spread)} * damage;
  return damage > 0.0 ? smoothstep(from, from + ${glslFloat(SCORCH.soft)}, blotch) : 0.0;
}`;

/** Lean a face's normal outward with its place on the hull (`SHIP_LIGHT.dome`), in model axes. */
export function swellNormal(normal: [number, number, number, number], x: number, y: number): void {
  const nx = normal[0] + SHIP_LIGHT.dome[0] * x;
  const ny = normal[1] + SHIP_LIGHT.dome[1] * y;
  const length = Math.hypot(nx, ny, normal[2]) || 1;
  normal[0] = nx / length;
  normal[1] = ny / length;
  normal[2] /= length;
}

/** Light on a point `y` model units across a hull banked with sine `sinBank`: 1 when level. */
export function rollExposure(y: number, sinBank: number): number {
  const lit = 1 + SHIP_LIGHT.rollLift * sinBank * y;
  return Math.max(SHIP_LIGHT.rollFloor, Math.min(SHIP_LIGHT.rollCeiling, lit));
}

/**
 * How far to scale paint whose strongest channel is lit to `peak`. All three channels scale
 * together, so enamel under the hard key stays the pilot's color instead of clipping to white;
 * only highlights go white. `PAINT_GLSL` is the same rule.
 */
function paintShoulder(peak: number): number {
  const { paintKnee: knee, paintCeiling: ceiling } = SHIP_LIGHT;
  const room = ceiling - knee;
  return peak <= knee ? 1 : (knee + room * (1 - Math.exp(-(peak - knee) / room))) / peak;
}

const PAINT_KNEE = glslFloat(SHIP_LIGHT.paintKnee);
const PAINT_ROOM = glslFloat(SHIP_LIGHT.paintCeiling - SHIP_LIGHT.paintKnee);
export const PAINT_GLSL = `
vec3 paintShoulder(vec3 paint) {
  float peak = max(paint.r, max(paint.g, paint.b));
  if (peak <= ${PAINT_KNEE}) { return paint; }
  return paint * (${PAINT_KNEE} + ${PAINT_ROOM} * (1.0 - exp(-(peak - ${PAINT_KNEE}) / ${PAINT_ROOM}))) / peak;
}`;

/** One of the hull's own lights: model x, y and reach. */
type HullLamp = readonly [x: number, y: number, reach: number];

/** Light a set of bells or guns throws on model point (x, y); the hero lamp map holds the same falloff. */
export function lampLight(lamps: readonly HullLamp[], x: number, y: number): number {
  let lit = 0;
  for (const [lx, ly, reach] of lamps) {
    lit += Math.exp(-((lx - x) ** 2 + (ly - y) ** 2) / (reach * reach));
  }
  return Math.min(1, lit);
}

/**
 * Light one hull facet for the Canvas 2D twin: the hero shader's rig on a flat
 * face. `normal` is in screen axes with the lights' extra roll already in it.
 */
export function shadeHullFacet(
  hull: {
    normal: readonly [number, number, number];
    base: Readonly<Rgb>;
    emissive: Readonly<Rgb>;
    gloss: number;
    /** 1 on a face on the outline. */
    edge: number;
    exposure: number;
    /** Light from the bells (with the engine's level in it) and from the guns' flash. */
    bells: number;
    guns: number;
    flame: Readonly<Rgb>;
    flash: number;
  },
  out: Rgb
): Rgb {
  const [nx, ny, nz] = hull.normal;
  const at = (light: Readonly<Rgb>): number =>
    Math.max(0, nx * light[0] + ny * light[1] + nz * light[2]);
  const lambert = at(KEY_LIGHT);
  const key = SHIP_LIGHT.keyGain * SHIP_LIGHT.facetKeyShare * lambert ** SHIP_LIGHT.keyPower;
  const kick = SHIP_LIGHT.kickerGain * at(KICKER_LIGHT) ** 3 * (1 - lambert);
  const sheen =
    SHIP_LIGHT.rollSheen * Math.max(0, Math.min(1, hull.exposure - 1)) * Math.max(0, nz);
  const planar = Math.hypot(nx, ny);
  const away =
    planar > 1e-4 ? Math.max(0, (nx * RIM_DIRECTION[0] + ny * RIM_DIRECTION[1]) / planar) : 0;
  const rim = SHIP_LIGHT.kickerRim * hull.edge ** 3 * away * away * (1 - nz);
  const spot = at(HALF_VECTOR) ** (14 + 46 * hull.gloss) * (0.1 + 0.5 * hull.gloss);
  const bells = hull.bells * hull.bells;
  const heat = Math.min(1, hull.bells * 1.3);
  for (const c of CHANNELS) {
    const sky =
      SHIP_LIGHT.ambientLow[c] +
      (SHIP_LIGHT.ambientHigh[c] - SHIP_LIGHT.ambientLow[c]) * Math.max(0, nz);
    const base = hull.base[c];
    out[c] =
      base *
      ((sky + SHIP_LIGHT.key[c] * key) * hull.exposure +
        SHIP_LIGHT.key[c] * sheen +
        SHIP_LIGHT.kicker[c] * kick);
  }
  const shoulder = paintShoulder(Math.max(...out));
  for (const c of CHANNELS) {
    const base = hull.base[c];
    const flame = hull.flame[c] + (SHIP_LIGHT.bellHot[c] - hull.flame[c]) * heat;
    out[c] =
      out[c] * shoulder +
      spot * hull.exposure +
      SHIP_LIGHT.kicker[c] * rim +
      flame * bells * (SHIP_LIGHT.bellWash + SHIP_LIGHT.bellGain * base) +
      SHIP_LIGHT.muzzle[c] * hull.guns * (SHIP_LIGHT.muzzleWash + SHIP_LIGHT.muzzleGain * base) +
      hull.emissive[c] +
      hull.flash * hull.flash * SHADING.flashColor[c] * (2.4 + lambert);
  }
  return out;
}
