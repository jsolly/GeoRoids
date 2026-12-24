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
  keyGain: 3.8,
  /** The key falls away faster than a matte face's would: lit flanks blaze, decks sit in mid-tone. */
  keyPower: 2.3,
  /** The twin's share of the key: its flat facets carry none of the baked shade that holds the plating down. */
  facetKeyShare: 0.62,
  /**
   * The hull is lit as one body with a ridge down its spine: each face leans outward, along the
   * hull by this much per unit of its distance from the centre, and across it by up to `ridge`,
   * most of which it has reached a `ridgeWidth` off the spine. That is what gives every ship one
   * plainly lit side and one plainly dark one at any size, whatever its plating is doing.
   */
  dome: 0.4,
  ridge: 1.5,
  ridgeWidth: 0.2,
  /** How hard the painted plates, cuts and vents stand in relief under the lights. */
  relief: 0.9,
  /** The value of the pilot's paint: a deep enamel, so lit edges and glints have somewhere to go. */
  enamelDepth: 0.95,
  /** Light rubbed into the proud edges of every plate, and grime left in the cuts between them. */
  edgeLight: 0.22,
  grime: 0.3,
  /** The coats of `shipLivery.ts` besides the pilot's own; cream carries a little of the pilot's colour. */
  cream: [0.8, 0.77, 0.68] as Rgb,
  creamCrew: 0.12,
  steel: [0.27, 0.29, 0.34] as Rgb,
  amber: [0.95, 0.52, 0.08] as Rgb,
  black: [0.028, 0.032, 0.045] as Rgb,
  /** How strongly the pilot's own marking is painted, in the same cream. */
  livery: 0.85,
  /** How far worn edges chip through to bare steel. */
  wear: 0.3,
  /** Canopy glass, near black, and the sky it mirrors. */
  glass: [0.035, 0.08, 0.16] as Rgb,
  sky: [1.15, 1.42, 1.7] as Rgb,
  /** How far a hull's paint is pushed from grey: enamel, not pastel. */
  vivid: 1.42,
  /** How far the hull's broad form (its blurred height) turns each face, so pods read as volumes. */
  form: 1.5,
  /** Sky light on a face turned down and on one turned up. */
  ambientLow: [0.03, 0.044, 0.08] as Rgb,
  ambientHigh: [0.07, 0.095, 0.15] as Rgb,
  /**
   * The fill: cool light from the side away from the key, part of it the pilot's own color, that
   * no roll takes away. The shaded half of a hull goes deep and cool, never black. `fillBase` is
   * what it finds to light on even the darkest part, `fillWrap` how much reaches a face turned
   * straight up.
   */
  fill: [0.3, 0.5, 1] as Rgb,
  fillCrew: 0.55,
  fillGain: 0.24,
  fillWrap: 0.26,
  fillBase: 0.09,
  /** The kicker: cold sky light from low on the side away from the key, which cuts the hull off the floor. */
  kicker: [0.56, 0.82, 1] as Rgb,
  kickerHeight: 0.3,
  kickerGain: 0.35,
  /** The soft band of it just inside the outline where the hull turns away from the key, and the share of the pilot's colour in it. */
  kickerRim: 0.85,
  kickerCrew: 0.35,
  /**
   * How much the light falls away across the ship, from the side the key strikes to the far one,
   * per hull radius: what keeps one tower or wing the bright one whichever way the ship heads.
   */
  crossFade: 0.5,
  /** How much further than the hull the lights turn as it rolls. */
  rollTurn: 1.7,
  /** Light the raised side gains and the dropped side loses, per unit of height the roll gives it. */
  rollLift: 4,
  rollFloor: 0.4,
  rollCeiling: 1.55,
  /**
   * Light the raised side catches from open sky, whichever way the ship heads: without it a hull
   * that rolls away from the key goes dark on both sides and stops reading as leaning.
   */
  rollSheen: 0.4,
  /** The hull's own fire on its plating: hot at the bell, the pilot's colour further out. */
  bellHot: [1, 0.6, 0.26] as Rgb,
  bellGain: 0.95,
  bellWash: 0.16,
  muzzle: [1, 0.86, 0.6] as Rgb,
  muzzleGain: 4.2,
  muzzleWash: 0.3,
  /** Light the world's own fires (a furnace, a rock bursting) find on a hull: its paint's share, and any part's. */
  burstBase: 3,
  /** How far each face leans out from the hull's middle for that light, so only the near side takes it. */
  burstLean: 1.2,
  burstWash: 0.24,
  /** A blow turns the struck side white-hot, hottest where it landed; the far side keeps its colour. */
  blow: [1, 0.93, 0.82] as Rgb,
  blowGain: 2.6,
  blowWash: 0.42,
  blowSpot: [1, 0.86, 0.62] as Rgb,
  blowSpotGain: 1.9,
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
  coatGlint: [260, 0.8],
  /**
   * The key's reflection drawn out along the hull: the hot line down the lit shoulder of every pod
   * and barrel, which slides across them as the ship turns and rolls. How far it spreads along and
   * across the hull, and its strength.
   */
  coatStreak: [0.5, 0.1, 2.6],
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
  { material: MESH_MATERIAL.metal, tint: [0.33, 0.35, 0.4], crew: 0.05, gloss: 1 },
  { material: MESH_MATERIAL.cargo, tint: [0.1, 0.11, 0.14], crew: 0.12, gloss: 0.45 },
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
float brushed(vec3 n, vec3 h, vec2 spread) {
  float up = dot(n, h);
  if (up <= 0.0) { return 0.0; }
  float along = h.x - up * n.x;
  float across2 = max(0.0, 1.0 - up * up - along * along);
  return exp(-(along * along / (spread.x * spread.x) + across2 / (spread.y * spread.y)) / (up * up));
}
// enamel, steel, matte: how much of this place is each; the rest is satin machinery.
vec3 hullGleam(vec3 n, vec3 keyHalf, vec3 fillHalf, float enamel, float steel, float matte, vec3 base, float streak, float shadow) {
  vec3 white = vec3(1.0, 0.95, 0.87);
  float shine = max(dot(n, keyHalf), 0.0);
  vec3 brush = vec3(0.0);
  if (steel > 0.0) {
    float grain = 0.45 + 1.1 * streak;
    vec3 tint = 0.35 + base * 1.3;
    const vec2 spread = vec2(${glslFloat(GLEAM.steelAlong)}, ${glslFloat(GLEAM.steelAcross)});
    brush = (white * brushed(n, keyHalf, spread) * shadow + ${glslVec3(GLEAM.steelCool)} * brushed(n, fillHalf, spread))
      * tint * grain * ${glslFloat(GLEAM.steelGain)};
  }
  float coat = pow(shine, ${glslFloat(GLEAM.coatSheen[0])}) * ${glslFloat(GLEAM.coatSheen[1])} + pow(shine, ${glslFloat(GLEAM.coatGlint[0])}) * ${glslFloat(GLEAM.coatGlint[1])}
    + brushed(n, keyHalf, vec2(${glslFloat(GLEAM.coatStreak[0])}, ${glslFloat(GLEAM.coatStreak[1])})) * ${glslFloat(GLEAM.coatStreak[2])};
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
  from: 0.5,
  full: 0.72,
  depth: 0.6,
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
  gain: 0.36,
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
 * Battle damage is local, so a ship on its last legs still wears its pilot's colour. The last blow
 * leaves one wound on the side it came from, `along` and `across` the hull from its middle; as the
 * hull fails, old wounds open at fixed `seats`, each from its own share of lost health. A wound is a
 * plate torn out, square-edged and `plate` of the wound's radius across, in a halo of char.
 */
const WOUND = {
  along: 0.46,
  across: 0.44,
  radius: 0.17,
  growth: 0.17,
  plate: 0.46,
  seats: [
    [-0.36, 0.14, 0.35],
    [-0.44, -0.6, 0.55],
    [0.22, 0.62, 0.7],
  ],
  seatRadius: 0.2,
  /** How far each torn plate is turned from the hull's axis. */
  turn: 0.5,
} as const;

/** 0..1 char of one wound of `radius` at offset (x, y) from its middle; `woundAt` in GLSL is the same rule. */
function charAt(x: number, y: number, radius: number): number {
  const rag = 0.16 * Math.sin(x * 31 + y * 17) + 0.12 * Math.sin(y * 43 - x * 23);
  return radius > 0 ? 1 - ramp(0.4, 1, Math.hypot(x, y) / radius + rag) : 0;
}

/**
 * How burnt a hull that has lost `damage` (0..1) of its health is at model point (x, y): 0 clean,
 * 1 charred. `wound` is the bearing of the last blow in the hull's own axes.
 */
export function hullScorch(x: number, y: number, damage: number, wound: number): number {
  if (damage <= 0) {
    return 0;
  }
  let char = charAt(
    x - Math.cos(wound) * WOUND.along,
    y - Math.sin(wound) * WOUND.across,
    WOUND.radius + WOUND.growth * damage
  );
  for (const [sx, sy, from] of WOUND.seats) {
    char = Math.max(
      char,
      charAt(x - sx, y - sy, WOUND.seatRadius * ramp(from, from + 0.2, damage))
    );
  }
  return char;
}

/** Share of a charred face's light that is lost. */
export const SCORCH_DEPTH = 0.82;

/** `hullWounds` gives the char in x, and in y the glow along the edges of each torn plate. */
export const SCORCH_GLSL = `
void woundAt(vec2 p, float radius, float turn, inout vec2 found) {
  if (radius <= 0.0) { return; }
  float rag = 0.16 * sin(p.x * 31.0 + p.y * 17.0) + 0.12 * sin(p.y * 43.0 - p.x * 23.0);
  float far = length(p) / radius;
  found.x = max(found.x, 1.0 - smoothstep(0.4, 1.0, far + rag));
  float c = cos(turn), s = sin(turn);
  vec2 q = abs(vec2(c * p.x + s * p.y, c * p.y - s * p.x)) / radius;
  float torn = max(q.x * 0.72, q.y) - ${glslFloat(WOUND.plate)} - rag * 0.3;
  float line = max(fwidth(torn), 0.05);
  float inside = 1.0 - smoothstep(-line, line, torn);
  found.x = max(found.x, inside * 1.1);
  // Fire shows along the torn edge and in the cracks of the frame beneath.
  float crack = 1.0 - smoothstep(0.0, 0.16, abs(sin((p.x * 1.3 + p.y) * 26.0 + rag * 9.0)));
  found.y = max(found.y, exp(-torn * torn * 130.0) * (0.55 + rag * 2.0) + inside * crack * 0.8);
}
vec2 hullWounds(vec2 p, float damage, float wound) {
  vec2 found = vec2(0.0);
  if (damage <= 0.0) { return found; }
  woundAt(p - vec2(cos(wound) * ${glslFloat(WOUND.along)}, sin(wound) * ${glslFloat(WOUND.across)}),
    ${glslFloat(WOUND.radius)} + ${glslFloat(WOUND.growth)} * damage, wound + ${glslFloat(WOUND.turn)}, found);
${WOUND.seats
  .map(
    ([x, y, from], i) =>
      `  woundAt(p - vec2(${glslFloat(x)}, ${glslFloat(y)}), ${glslFloat(WOUND.seatRadius)} * smoothstep(${glslFloat(from)}, ${glslFloat(from + 0.2)}, damage), ${glslFloat(WOUND.turn * (i - 1.4))}, found);`
  )
  .join('\n')}
  return found;
}`;

/** Lean a face's normal outward with its place on the hull (`SHIP_LIGHT.dome`, `ridge`), in model axes. */
export function swellNormal(normal: [number, number, number, number], x: number, y: number): void {
  const nx = normal[0] + SHIP_LIGHT.dome * x;
  const ny = normal[1] + (SHIP_LIGHT.ridge * y) / (SHIP_LIGHT.ridgeWidth + Math.abs(y));
  const length = Math.hypot(nx, ny, normal[2]) || 1;
  normal[0] = nx / length;
  normal[1] = ny / length;
  normal[2] /= length;
}

/**
 * Light on a point `y` model units across a hull banked with sine `sinBank`, that lies at
 * (`outX`, `outY`) hull radii from its middle on the screen: 1 in the middle of a level one.
 */
export function rollExposure(y: number, sinBank: number, outX: number, outY: number): number {
  const lit = 1 + SHIP_LIGHT.rollLift * sinBank * y;
  const across = outX * RIM_DIRECTION[0] + outY * RIM_DIRECTION[1];
  return (
    Math.max(SHIP_LIGHT.rollFloor, Math.min(SHIP_LIGHT.rollCeiling, lit)) *
    (1 - SHIP_LIGHT.crossFade * across)
  );
}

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
  for (const c of CHANNELS) {
    const base = hull.base[c];
    const flame = hull.flame[c] + (SHIP_LIGHT.bellHot[c] - hull.flame[c]) * heat;
    const cast = SHIP_LIGHT.fill[c] + (hull.flame[c] - SHIP_LIGHT.fill[c]) * SHIP_LIGHT.fillCrew;
    out[c] =
      out[c] +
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
