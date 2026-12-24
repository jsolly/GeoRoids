/**
 * How a crew hull takes light, beyond the shared rig in `shading.ts`. The hull is
 * the richest, highest-contrast thing on screen, so it gets a wide value range of
 * its own: a strong key, a cool fill in the pilot's color that keeps the shaded side
 * readable, and a cold kicker low on the side away from the key that cuts the outline
 * out of the teal floor. Enamel, steel, ceramic and glass each throw the lights back in
 * their own way (`GLEAM`), so the materials part by their highlights and not only by tone.
 *
 * Roll is made plain in light as well as in shape: the lights turn further than
 * the hull does, the side that rises brightens and the side that drops falls into
 * shade. The WebGL2 hero shader is built from these numbers and the Canvas 2D twin
 * reads the same ones.
 */

import { MESH_MATERIAL } from './meshGeometry';
import {
  glslFloat,
  glslVec3,
  HALF_VECTOR,
  KEY_LIGHT,
  type Rgb,
  RIM_DIRECTION,
  SHADING,
} from './shading';

export const SHIP_LIGHT = {
  key: [1, 0.965, 0.95] as Rgb,
  keyGain: 5.4,
  /** The key falls away faster than a matte face's would: lit flanks blaze, decks sit in mid-tone. */
  keyPower: 1.7,
  /** The twin's share of the key: its flat facets carry none of the baked shade that holds the plating down. */
  facetKeyShare: 0.62,
  /**
   * The hull is lit as one swelling body: each face leans outward by this much per unit of its
   * distance from the centre, along the hull and across it. That is what gives a ship a light side,
   * a middle and a near-black side that survive at any size, whatever its plating is doing.
   */
  dome: [0.38, 1] as const,
  /** How hard the painted plates, cuts and vents stand in relief under the lights. */
  relief: 2.6,
  /** The value of the pilot's paint: a deep enamel, so lit edges and glints have somewhere to go. */
  enamelDepth: 0.62,
  /** Light rubbed into the proud edges of every plate, and grime left in the cuts between them. */
  edgeLight: 0.75,
  grime: 0.55,
  /** The coats of `shipLivery.ts` besides the pilot's own; cream carries a little of the pilot's colour. */
  cream: [0.8, 0.77, 0.68] as Rgb,
  creamCrew: 0.12,
  steel: [0.34, 0.36, 0.41] as Rgb,
  amber: [0.95, 0.52, 0.08] as Rgb,
  black: [0.028, 0.032, 0.045] as Rgb,
  /** How strongly the pilot's own marking is painted, in the same cream. */
  livery: 0.85,
  /** How far worn edges chip through to bare steel. */
  wear: 0.62,
  /** Canopy glass, near black, and the sky it mirrors. */
  glass: [0.05, 0.12, 0.22] as Rgb,
  sky: [0.5, 0.78, 0.96] as Rgb,
  /** How far a hull's paint is pushed from grey: enamel, not pastel. */
  vivid: 1.42,
  /** How far the hull's broad form (its blurred height) turns each face, so pods read as volumes. */
  form: 1,
  /** Sky light on a face turned down and on one turned up. */
  ambientLow: [0.03, 0.044, 0.08] as Rgb,
  ambientHigh: [0.21, 0.26, 0.37] as Rgb,
  /**
   * The fill: cool light from the side away from the key, part of it the pilot's own color, that
   * no roll takes away. The shaded half of a hull goes deep and cool, never black. `fillBase` is
   * what it finds to light on even the darkest part, `fillWrap` how much reaches a face turned
   * straight up.
   */
  fill: [0.3, 0.5, 1] as Rgb,
  fillCrew: 0.55,
  fillGain: 0.68,
  fillWrap: 0.26,
  fillBase: 0.055,
  /**
   * Lit paint brightens freely up to the knee, then levels off at the ceiling: a level ship's
   * enamel stays its pilot's colour in mid-tone, and only worn edges, glints and pale parts come near white.
   */
  paintKnee: 0.4,
  paintCeiling: 0.66,
  /** The same ceiling for everything that is not crew paint: steel, ceramic, stripes. */
  bareCeiling: 0.98,
  /** The kicker: cold sky light from low on the side away from the key, which cuts the hull off the floor. */
  kicker: [0.56, 0.82, 1] as Rgb,
  kickerHeight: 0.3,
  kickerGain: 0.35,
  /** The thin bright line of it just inside the outline where the hull turns away from the key. */
  kickerRim: 1.5,
  /** How much further than the hull the lights turn as it rolls. */
  rollTurn: 1.7,
  /** Light the raised side gains and the dropped side loses, per unit of height the roll gives it. */
  rollLift: 4,
  rollFloor: 0.4,
  rollCeiling: 2.1,
  /**
   * Light the raised side catches from open sky, whichever way the ship heads: without it a hull
   * that rolls away from the key goes dark on both sides and stops reading as leaning.
   */
  rollSheen: 0.75,
  /** The hull's own fire on its plating: hot at the bell, the pilot's colour further out. */
  bellHot: [1, 0.6, 0.26] as Rgb,
  bellGain: 1.7,
  bellWash: 0.24,
  muzzle: [1, 0.86, 0.6] as Rgb,
  muzzleGain: 4.2,
  muzzleWash: 0.3,
  /** Light the world's own fires (a furnace, a rock bursting) find on a hull: its paint's share, and any part's. */
  burstBase: 3,
  /** How far each face leans out from the hull's middle for that light, so only the near side takes it. */
  burstLean: 1.2,
  burstWash: 0.24,
  /** A blow flares the struck side in the paint's own color, with a hot spot where it landed. */
  blow: [1, 0.78, 0.5] as Rgb,
  blowGain: 1.9,
  blowWash: 0.06,
  blowSpot: [1, 0.5, 0.16] as Rgb,
  blowSpotGain: 0.7,
} as const;

/**
 * How each material throws the key back, over its diffuse tone.
 * Enamel: a soft sheen under a clear coat that mirrors the key as a crisp patch round one tight
 * glint. Steel: brushed along the hull, so its light draws out into streaks fore and aft, warm on
 * the key's side and cool on the fill's, in the metal's own tint. Satin black: a wide low sheen that shows the shape of dark machinery.
 * Matte ceramic: a broad bloom of light and no glint. Glass has its own branch in the shader.
 */
const GLEAM = {
  /** Share of its diffuse light polished steel gives up to those streaks. */
  steelDark: 0.62,
  coatSheen: [22, 0.17],
  coatGlint: [260, 1.1],
  /** The clear coat mirrors the key's own panel: a patch with a crisp edge, this far round its middle. */
  coatPanel: [0.86, 0.91, 0.24],
  steelAlong: 0.62,
  steelAcross: 0.16,
  steelGain: 1.35,
  steelCool: [0.34, 0.5, 0.78] as Rgb,
  satin: [12, 0.13],
  matte: [7, 0.1],
} as const;

const CHANNELS = [0, 1, 2] as const;

/**
 * What a hull is made of besides crew paint. A ship painted one colour all over reads as a
 * tinted copy, so near half of it is something else: black machinery in the gaps, bare steel
 * engines, struts and barrels, and warm off-white heat tiles. `crew` is the share of the
 * pilot's colour each picks up.
 */
const HULL_PARTS: readonly { material: number; tint: Rgb; crew: number; gloss: number }[] = [
  { material: MESH_MATERIAL.panel, tint: [0.088, 0.098, 0.128], crew: 0.09, gloss: 0.55 },
  { material: MESH_MATERIAL.metal, tint: [0.46, 0.48, 0.53], crew: 0.05, gloss: 1.15 },
  { material: MESH_MATERIAL.cargo, tint: [0.12, 0.13, 0.16], crew: 0.1, gloss: 0.8 },
  { material: MESH_MATERIAL.ceramic, tint: [0.84, 0.8, 0.72], crew: 0.03, gloss: 0.6 },
];

/** Repaint a face that is not crew paint in its hull material; `HULL_PART_GLSL` is the same rule. */
export function hullPart(
  material: number,
  jitter: number,
  identity: Readonly<Rgb>,
  out: { base: Rgb; gloss: number }
): void {
  const part = HULL_PARTS.find((entry) => entry.material === material);
  if (!part) {
    return;
  }
  // A cargo cell's fraction is its place in the fill order, not a tone.
  const tone = material === MESH_MATERIAL.cargo ? 1 : SHADING.facetJitterFloor + jitter;
  for (const c of CHANNELS) {
    out.base[c] = (part.tint[c] + (identity[c] - part.tint[c]) * part.crew) * tone;
  }
  out.gloss = part.gloss;
}

export const HULL_PART_GLSL = `
void hullPart(float m, float jitter, vec3 identity, inout vec3 base, inout float gloss) {
  float tone = m == ${MESH_MATERIAL.cargo}.0 ? 1.0 : ${glslFloat(SHADING.facetJitterFloor)} + jitter;
${HULL_PARTS.map(
  ({ material, tint, crew, gloss }) => `  if (m == ${material}.0) {
    base = mix(${glslVec3(tint)}, identity, ${glslFloat(crew)}) * tone;
    gloss = ${glslFloat(gloss)};
  }`
).join('\n')}
}`;

/** Whether a face wears the pilot's own paint, whose light is capped lower than anything else's. */
export function isCrewPaint(material: number): boolean {
  return (
    material === MESH_MATERIAL.body ||
    material === MESH_MATERIAL.paint ||
    material === MESH_MATERIAL.accent
  );
}

/**
 * Each pilot's own marking, painted pale over their colour on both wings or towers, so two
 * wingmen are two ships and not one ship twice. Boxes are in outline units: x along the hull,
 * y out from the spine.
 */
export const PILOT_MARKS = {
  /** A stripe fore and aft, two bars, a slash, a half panel, a checkerboard. */
  count: 5,
  /** Model units, before the mesh is normalized. */
  box: { scout: [-0.6, 0.53, -0.16, 0.7], hauler: [0.355, 0.575, 0.555, 0.825] } as Readonly<
    Record<'scout' | 'hauler', readonly [x0: number, y0: number, x1: number, y1: number]>
  >,
} as const;

export const CREW_PAINT_GLSL = `
bool isCrewPaint(float m) {
  return m == ${MESH_MATERIAL.body}.0 || m == ${MESH_MATERIAL.paint}.0 || m == ${MESH_MATERIAL.accent}.0;
}`;

/** 0..1 coverage of a pilot's marking at (u, v) in its box; `m` is the pilot's mark, -1 for none. */
export const PILOT_MARK_GLSL = `
float band(float x, float from, float to) {
  float w = max(fwidth(x), 1e-4);
  return smoothstep(from - w, from + w, x) * (1.0 - smoothstep(to - w, to + w, x));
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
}`;

/** Unit direction toward the kicker, in screen axes. */
export const KICKER_LIGHT: Readonly<Rgb> = (() => {
  const length = Math.hypot(1, SHIP_LIGHT.kickerHeight);
  return [
    RIM_DIRECTION[0] / length,
    RIM_DIRECTION[1] / length,
    SHIP_LIGHT.kickerHeight / length,
  ] as const;
})();

/** Unit direction toward the fill, in screen axes: low, straight across from the key. */
export const FILL_LIGHT: Readonly<Rgb> = (() => {
  const planar = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
  const length = Math.hypot(1, 0.55);
  return [-KEY_LIGHT[0] / planar / length, -KEY_LIGHT[1] / planar / length, 0.55 / length] as const;
})();

/** Half vectors between straight up, where the eye is, and the key and the fill. */
const FILL_HALF: Readonly<Rgb> = (() => {
  const length = Math.hypot(FILL_LIGHT[0], FILL_LIGHT[1], FILL_LIGHT[2] + 1);
  return [FILL_LIGHT[0] / length, FILL_LIGHT[1] / length, (FILL_LIGHT[2] + 1) / length] as const;
})();

/**
 * Which way a material throws light back: 0 satin machinery, 1 enamel, 2 brushed steel, 3 matte
 * ceramic. `GLEAM_GLSL` maps the same materials.
 */
function gleamKind(material: number): 0 | 1 | 2 | 3 {
  return isCrewPaint(material)
    ? 1
    : material === MESH_MATERIAL.metal
      ? 2
      : material === MESH_MATERIAL.ceramic
        ? 3
        : 0;
}

/** Brushed steel's streak for half vector `h` on normal `n`, the brush running along `axis`. */
function brushed(
  n: readonly [number, number, number],
  h: Readonly<Rgb>,
  axis: readonly [number, number]
): number {
  const up = n[0] * h[0] + n[1] * h[1] + n[2] * h[2];
  if (up <= 0) {
    return 0;
  }
  const along = h[0] * axis[0] + h[1] * axis[1] - up * (n[0] * axis[0] + n[1] * axis[1]);
  const across2 = Math.max(0, 1 - up * up - along * along);
  return Math.exp(
    -((along / GLEAM.steelAlong) ** 2 + across2 / GLEAM.steelAcross ** 2) / (up * up)
  );
}

/** The shader's half of `GLEAM`: `streak` 0..1 is the grain of the brush at this pixel. */
export const GLEAM_GLSL = `
const float STEEL_DARK = ${glslFloat(GLEAM.steelDark)};
float brushed(vec3 n, vec3 h) {
  float up = dot(n, h);
  if (up <= 0.0) { return 0.0; }
  float along = h.x - up * n.x;
  float across2 = max(0.0, 1.0 - up * up - along * along);
  return exp(-(along * along / ${glslFloat(GLEAM.steelAlong ** 2)} + across2 / ${glslFloat(GLEAM.steelAcross ** 2)}) / (up * up));
}
// enamel, steel, matte: how much of this place is each; the rest is satin machinery.
vec3 hullGleam(vec3 n, vec3 key, vec3 keyHalf, vec3 fillHalf, vec3 eye, float enamel, float steel, float matte, vec3 base, float streak, float shadow) {
  vec3 white = vec3(1.0, 0.95, 0.87);
  float shine = max(dot(n, keyHalf), 0.0);
  vec3 brush = vec3(0.0);
  if (steel > 0.0) {
    float grain = 0.45 + 1.1 * streak;
    vec3 tint = 0.35 + base * 1.3;
    brush = (white * brushed(n, keyHalf) * shadow + ${glslVec3(GLEAM.steelCool)} * brushed(n, fillHalf))
      * tint * grain * ${glslFloat(GLEAM.steelGain)};
  }
  float coat = pow(shine, ${glslFloat(GLEAM.coatSheen[0])}) * ${glslFloat(GLEAM.coatSheen[1])} + pow(shine, ${glslFloat(GLEAM.coatGlint[0])}) * ${glslFloat(GLEAM.coatGlint[1])}
    + smoothstep(${glslFloat(GLEAM.coatPanel[0])}, ${glslFloat(GLEAM.coatPanel[1])}, dot(reflect(-eye, n), key)) * ${glslFloat(GLEAM.coatPanel[2])};
  float satin = pow(shine, ${glslFloat(GLEAM.satin[0])}) * ${glslFloat(GLEAM.satin[1])};
  float chalk = pow(shine, ${glslFloat(GLEAM.matte[0])}) * ${glslFloat(GLEAM.matte[1])};
  return mix(white * shadow * mix(mix(satin, coat, enamel), chalk, matte), brush, steel);
}`;

/**
 * Heat stain on bare metal round a bell, by how much of the bell's light reaches it (0..1):
 * straw, then bronze, violet and steel blue, and sooted at the lip. `HEAT_STAIN_GLSL` is the
 * same ramp.
 */
const HEAT_STAIN = {
  from: 0.34,
  full: 0.6,
  depth: 0.66,
  /** Bell light over which the stain turns from straw to violet, blue and last soot. */
  toViolet: [0.52, 0.68],
  toBlue: [0.68, 0.82],
  toSoot: [0.84, 0.98],
  straw: [0.7, 0.54, 0.3] as Rgb,
  violet: [0.42, 0.29, 0.46] as Rgb,
  blue: [0.25, 0.36, 0.6] as Rgb,
  soot: [0.17, 0.16, 0.17] as Rgb,
} as const;

function ramp(from: number, to: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Stain bare metal in place; `near` is the bell light that reaches it, 0..1. */
export function heatStain(base: Rgb, near: number): void {
  const amount = HEAT_STAIN.depth * ramp(HEAT_STAIN.from, HEAT_STAIN.full, near);
  const toViolet = ramp(...HEAT_STAIN.toViolet, near);
  const toBlue = ramp(...HEAT_STAIN.toBlue, near);
  const toSoot = ramp(...HEAT_STAIN.toSoot, near);
  for (const c of CHANNELS) {
    let stain = HEAT_STAIN.straw[c];
    stain += (HEAT_STAIN.violet[c] - stain) * toViolet;
    stain += (HEAT_STAIN.blue[c] - stain) * toBlue;
    stain += (HEAT_STAIN.soot[c] - stain) * toSoot;
    base[c] += (stain - base[c]) * amount;
  }
}

export const HEAT_STAIN_GLSL = `
vec3 heatStain(vec3 base, float near) {
  vec3 stain = mix(${glslVec3(HEAT_STAIN.straw)}, ${glslVec3(HEAT_STAIN.violet)}, smoothstep(${HEAT_STAIN.toViolet.map(glslFloat).join(', ')}, near));
  stain = mix(stain, ${glslVec3(HEAT_STAIN.blue)}, smoothstep(${HEAT_STAIN.toBlue.map(glslFloat).join(', ')}, near));
  stain = mix(stain, ${glslVec3(HEAT_STAIN.soot)}, smoothstep(${HEAT_STAIN.toSoot.map(glslFloat).join(', ')}, near));
  return mix(base, stain, ${glslFloat(HEAT_STAIN.depth)} * smoothstep(${glslFloat(HEAT_STAIN.from)}, ${glslFloat(HEAT_STAIN.full)}, near));
}`;

/**
 * The lit cockpit under the glass: instrument light round the seat on the center line, in the kit's
 * outline units, with the pilot's pale helmet in the middle of it.
 */
export const CABIN = {
  /** x, y, and reach of the lamp. */
  seat: { scout: [0.33, 0, 0.17], hauler: [-0.03, 0, 0.17] } as Readonly<
    Record<'scout' | 'hauler', readonly [x: number, y: number, reach: number]>
  >,
  lamp: [0.1, 0.42, 0.46] as Rgb,
  gain: 0.6,
  helmet: [0.66, 0.7, 0.74] as Rgb,
  /** The helmet's radius as a share of the lamp's reach. */
  helmetSize: 0.21,
} as const;

/** 0..1 share of a blow from world direction (dx, dy) taken at (x, y) from the hull's centre, on a face leaning (nx, ny). */
export function blowShare(
  x: number,
  y: number,
  dx: number,
  dy: number,
  nx: number,
  ny: number
): number {
  return (
    ramp(BLOW_SIDE.from, BLOW_SIDE.full, x * dx + y * dy) *
    (BLOW_SIDE.flat + (1 - BLOW_SIDE.flat) * Math.max(0, nx * dx + ny * dy))
  );
}
const BLOW_SIDE = { from: -0.1, full: 0.7, flat: 0.45 } as const;

export const BLOW_GLSL = `
float blowShare(vec2 at, vec2 toward, vec2 lean) {
  return smoothstep(${glslFloat(BLOW_SIDE.from)}, ${glslFloat(BLOW_SIDE.full)}, dot(at, toward))
    * mix(${glslFloat(BLOW_SIDE.flat)}, 1.0, max(dot(lean, toward), 0.0));
}`;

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

/**
 * Blotches that spread as the hull fails, and the scar of the last blow: how far out from the
 * hull's middle it sits, its radius at the first scratch and how that grows with lost health.
 */
const SCORCH = { spread: 0.55, soft: 0.2, out: 0.58, scar: 0.2, scarGrowth: 0.55 } as const;

/**
 * How burnt a hull that has lost `damage` (0..1) of its health is at model point (x, y): 0 clean,
 * 1 charred. A ragged scar on the side the last blow came from (`wound`, its bearing in the hull's
 * own axes) and fixed blotches that spread as the hull fails, on the same places on every ship.
 * `SCORCH_GLSL` is the same rule.
 */
export function hullScorch(x: number, y: number, damage: number, wound: number): number {
  if (damage <= 0) {
    return 0;
  }
  const blotch =
    0.5 + 0.3 * Math.sin(x * 8 + 1.3) * Math.sin(y * 9 + 0.7) + 0.2 * Math.sin(x * 19 - y * 15 + 2);
  const from = 1 - SCORCH.spread * damage;
  const t = Math.max(0, Math.min(1, (blotch - from) / SCORCH.soft));
  const reach = SCORCH.scar + SCORCH.scarGrowth * damage;
  const away = Math.hypot(x - Math.cos(wound) * SCORCH.out, y - Math.sin(wound) * SCORCH.out);
  const scar = 1 - ramp(0.45, 1, away / reach + (0.5 - blotch) * 0.9);
  return Math.max(t * t * (3 - 2 * t), scar);
}

/** Share of a charred face's light that is lost. */
export const SCORCH_DEPTH = 0.78;

export const SCORCH_GLSL = `
float hullScorch(vec2 p, float damage, float wound) {
  if (damage <= 0.0) { return 0.0; }
  float blotch = 0.5 + 0.3 * sin(p.x * 8.0 + 1.3) * sin(p.y * 9.0 + 0.7) + 0.2 * sin(p.x * 19.0 - p.y * 15.0 + 2.0);
  float from = 1.0 - ${glslFloat(SCORCH.spread)} * damage;
  float reach = ${glslFloat(SCORCH.scar)} + ${glslFloat(SCORCH.scarGrowth)} * damage;
  float away = length(p - vec2(cos(wound), sin(wound)) * ${glslFloat(SCORCH.out)});
  float scar = 1.0 - smoothstep(0.45, 1.0, away / reach + (0.5 - blotch) * 0.9);
  return max(smoothstep(from, from + ${glslFloat(SCORCH.soft)}, blotch), scar);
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
function paintShoulder(peak: number, ceiling: number): number {
  const knee = SHIP_LIGHT.paintKnee;
  const room = ceiling - knee;
  return peak <= knee ? 1 : (knee + room * (1 - Math.exp(-(peak - knee) / room))) / peak;
}

const PAINT_KNEE = glslFloat(SHIP_LIGHT.paintKnee);
export const PAINT_GLSL = `
vec3 paintShoulder(vec3 paint, float ceiling) {
  float peak = max(paint.r, max(paint.g, paint.b));
  if (peak <= ${PAINT_KNEE}) { return paint; }
  float room = ceiling - ${PAINT_KNEE};
  return paint * (${PAINT_KNEE} + room * (1.0 - exp(-(peak - ${PAINT_KNEE}) / room))) / peak;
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
    /** 1 on a face on the outline. */
    edge: number;
    exposure: number;
    /** `MESH_MATERIAL` of the face, and the hull's long axis in screen axes: the way its steel is brushed. */
    material: number;
    axis: readonly [number, number];
    /** 0..1 share of the blow behind `flash` that this face takes. */
    blow: number;
    /** Light from the bells (with the engine's level in it) and from the guns' flash. */
    bells: number;
    /** 0..1 how hot the bells are: an idling engine lights its plating in the pilot's colour. */
    heat: number;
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
  const fill =
    SHIP_LIGHT.fillGain *
    (SHIP_LIGHT.fillWrap + (1 - SHIP_LIGHT.fillWrap) * at(FILL_LIGHT)) *
    (0.4 + 0.6 * hull.exposure);
  const planar = Math.hypot(nx, ny);
  const away =
    planar > 1e-4 ? Math.max(0, (nx * RIM_DIRECTION[0] + ny * RIM_DIRECTION[1]) / planar) : 0;
  const rim = SHIP_LIGHT.kickerRim * hull.edge ** 3 * away * away * (1 - nz);
  const kind = gleamKind(hull.material);
  const [power, share] = kind === 1 ? GLEAM.coatSheen : kind === 3 ? GLEAM.matte : GLEAM.satin;
  const diffuse = kind === 2 ? 1 - GLEAM.steelDark : 1;
  const spot = kind === 2 ? 0 : at(HALF_VECTOR) ** power * share;
  const warm = kind === 2 ? brushed(hull.normal, HALF_VECTOR, hull.axis) * GLEAM.steelGain : 0;
  const cool = kind === 2 ? brushed(hull.normal, FILL_HALF, hull.axis) * GLEAM.steelGain : 0;
  const bells = hull.bells * hull.bells;
  const heat = Math.min(1, hull.bells * 1.3) * hull.heat;
  const blow = hull.flash * hull.flash * hull.blow;
  for (const c of CHANNELS) {
    const sky =
      SHIP_LIGHT.ambientLow[c] +
      (SHIP_LIGHT.ambientHigh[c] - SHIP_LIGHT.ambientLow[c]) * Math.max(0, nz);
    const base = hull.base[c];
    out[c] =
      base *
      diffuse *
      ((sky + SHIP_LIGHT.key[c] * key) * hull.exposure +
        SHIP_LIGHT.key[c] * sheen +
        SHIP_LIGHT.kicker[c] * kick);
  }
  const shoulder = paintShoulder(
    Math.max(...out),
    kind === 1 ? SHIP_LIGHT.paintCeiling : SHIP_LIGHT.bareCeiling
  );
  for (const c of CHANNELS) {
    const base = hull.base[c];
    const flame = hull.flame[c] + (SHIP_LIGHT.bellHot[c] - hull.flame[c]) * heat;
    const cast = SHIP_LIGHT.fill[c] + (hull.flame[c] - SHIP_LIGHT.fill[c]) * SHIP_LIGHT.fillCrew;
    out[c] =
      out[c] * shoulder +
      (base + SHIP_LIGHT.fillBase) * cast * fill +
      spot * hull.exposure +
      (warm * hull.exposure + GLEAM.steelCool[c] * cool) * (0.35 + 1.3 * base) +
      SHIP_LIGHT.kicker[c] * rim +
      flame * bells * (SHIP_LIGHT.bellWash + SHIP_LIGHT.bellGain * base) +
      SHIP_LIGHT.muzzle[c] * hull.guns * (SHIP_LIGHT.muzzleWash + SHIP_LIGHT.muzzleGain * base) +
      hull.emissive[c] +
      SHIP_LIGHT.blow[c] * blow * (SHIP_LIGHT.blowWash + SHIP_LIGHT.blowGain * base);
  }
  return out;
}
