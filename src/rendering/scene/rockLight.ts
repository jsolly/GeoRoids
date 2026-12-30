/**
 * How a rock is lit. `rockFaceLight` gives one flat face its color: the
 * mineral's near-black where it turns from the key, its lit color where it
 * faces it, and for gold the sky it mirrors. `ROCK_FACE_GLSL` is the same
 * arithmetic, which the title stage's rocks use too. `ROCK_PIXEL_GLSL` is what
 * the WebGL2 rock shader lights every pixel with: the smaller facets each face of ice
 * and crystal is chipped into (more of them on a bigger rock), the baked skin stone and
 * metal are carved with (`rockRelief.ts`) and the molten seams set into rubble, the rounding of the whole
 * mass from the key to the far side, what each mineral is made of, the seams
 * that burn along real edges and pool where they meet, each mineral's own
 * damage, the hot rim toward the key, a hit's flash and the crack of light it
 * sends through the body, and light from bursts nearby. The Canvas 2D twin
 * paints the main terms with fills and strokes.
 */

import { ROCK_BITE_TAG, ROCK_MATRIX_TAG } from './rockBodies';
import { SEAM_REACH } from './rockCells';
import { ROCK_EDGE_GLSL } from './rockForms';
import { ROCK_LIGHT, ROCK_MINERAL, rockSurface } from './rockMinerals';
import { ROCK_SKIN_GLSL } from './rockRelief';
import { RIFT_WEAR, ROCK_RIFT_GLSL } from './rockRifts';
import {
  glslFloat,
  glslVec3,
  HALF_VECTOR,
  KEY_LIGHT,
  type Rgb,
  RIM_DIRECTION,
  SHADING,
} from './shading';

const L = ROCK_LIGHT;
const f = glslFloat;
const CHANNELS = [0, 1, 2] as const;
/** Faces differ in tone by this much either way, seeded per plane, so neighbours never merge. */
const TONE_RANGE = 0.3;
/**
 * Gold is all mirror: its color climbs a ramp from bronze to pale gold by how near the sky it
 * reflects lies to the key. Two things in that sky are dark, the horizon and something beside the
 * light, so a dent has depth whichever way it faces. Both are soft: a narrow one draws a line in
 * every dent, and gold covered in fine lines is wood.
 */
const GOLD = {
  /** The reflected sky's dot with the key at the foot and the top of the ramp. */
  from: -0.75,
  to: 0.98,
  /** Colors between the mineral's `deep` and `lit`, and where on the ramp each step runs. */
  bronze: [0.76, 0.38, 0.025] as Rgb,
  bronzeTo: 0.46,
  gold: [0.94, 0.53, 0.07] as Rgb,
  goldFrom: 0.42,
  goldTo: 0.78,
  paleFrom: 0.8,
  paleTo: 1.02,
  horizon: { at: 0.1, wide: 0.36, dark: 0.34 },
  beside: { at: 0.7, wide: 0.17, tint: [0.76, 0.64, 0.5] as Rgb },
  /** The hard glint that slips from dent to dent as the rock turns, and the sheen round it. */
  glintColor: [1, 0.86, 0.55] as Rgb,
  glint: 1.3,
  glintExponent: 220,
  sheen: 0.22,
  sheenExponent: 34,
  /** How dark the nugget's far side falls, and the white spark on the dent that faces the light. */
  shadow: 0.42,
  sparkColor: [1, 0.93, 0.76] as Rgb,
  spark: 1.7,
  /** Its thin rim on the side away from the key. */
  skyRim: [0.3, 0.15, 0.03] as Rgb,
} as const;
/** Under the first radius (world units) a rock shows only its big faces; from the second, all its detail. */
const PLAIN = { from: 17, to: 31, chips: 0.4, seams: 0.3 } as const;
/**
 * Stone and metal are split into a few great plates all round the body. Under the first radius (world
 * units) a rock's many small planes would only crumple, so it is lit as those plates instead, `hold` of
 * the way, each in one of three `tiers` of light; from the second it is lit as it is cut.
 */
const PLATE = {
  from: 52,
  to: 84,
  count: 13,
  hold: 0.8,
  lines: 0.75,
  tiers: [0.72, 0.88, 1.06],
  /** How far the skin's own relief and slow noise push the joints between them about, in radii. */
  ragged: 0.34,
  jagged: 0.035,
} as const;
/** How far the carved skin tilts a face, how much its proud edges catch and its cuts lose, and what it wears off the outline (radii). */
const SKIN = {
  tilt: 0.62,
  proud: 0.9,
  cut: 0.85,
  tone: 0.34,
  nick: 0.045,
  bounce: [0.07, 0.15, 0.3] as Rgb,
  /** Gold is softer: beaten rather than split, its cuts bronze and not black. */
  gold: { tilt: 0.46, cut: [0.5, 0.36, 0.16] as Rgb },
} as const;
/**
 * Rubble is molten between its plates. Half the width of a seam (radii) where it is a thread and where it
 * pools, how much wider where three meet, the share of the joints that burn, and how far up its broken
 * walls it glows. The colors run from the heart of it to its crust.
 */
const MELT = {
  thread: 0.007,
  pool: 0.046,
  joint: 1.1,
  share: 0.5,
  wall: 0.045,
  steep: 1.1,
  heart: [2.3, 1.5, 0.62] as Rgb,
  hot: [1.7, 0.55, 0.05] as Rgb,
  crust: [0.55, 0.07, 0.012] as Rgb,
} as const;
/**
 * Seams between the chips of a face: an edge under `threadTo` of its seeded 0..1 is a thread, past
 * `boughFrom` a bough. How wide each is drawn, and the share of the light a thread carries, in a
 * burning seam (`faint`) and in the pale web of ice (`web`).
 */
const SEAM = {
  threadTo: 0.55,
  boughFrom: 0.8,
  thread: 0.28,
  bough: 1.3,
  faint: 0.3,
  web: 0.5,
} as const;
/** Light in the depth of a fissure, and what shows round one (radii). */
const RIVEN = {
  /** The broken lip of a fissure: how far back it is chipped, how raggedly, and how steep. */
  lip: { wide: 0.05, sharp: 0.02, ragged: 0.03, steep: 0.8 },
  /** How far down it the light starts and is full, and how far that spills over the lip. */
  from: 0.07,
  full: 0.4,
  spill: 0.016,
  /** The walls stand in shade that deepens this fast. */
  gloom: 4.2,
  /** Share of its skin's light a rock loses by the end. */
  drain: 0.8,
  /** How deep a wedge one bites out of the outline, for each radius of its half width. */
  notch: 2.4,
  bite: 0.24,
  /** In stone and metal: how black its walls stand, and the share of it the fire fills as it opens and at the last. */
  walls: 0.16,
  core: [0.3, 0.92],
} as const;
/** Ice: how dark its middle falls, and the web of veins inside it, on a body this share of its size. */
const ICE = {
  heart: [0.005, 0.036, 0.125] as Rgb,
  inner: 0.62,
  innerShare: 0.55,
  innerColor: [0.14, 0.56, 0.8] as Rgb,
  /** The thin web over every face, and how much of its light the straight edges of its slabs keep. */
  web: [0.3, 0.72, 0.92] as Rgb,
  webShare: 0.72,
  straight: 0.3,
} as const;
/**
 * Crystal: its faces turned from the light and square to it, its tips, how far the light at a spire's foot
 * spills (radii), the glint: its color and how much a face bows to
 * carry it, and what is left of the light on the cluster's far side.
 */
const CRYSTAL = {
  dark: [0.05, 0.008, 0.15] as Rgb,
  pale: [0.4, 0.13, 0.84] as Rgb,
  tip: [0.95, 0.72, 1.15] as Rgb,
  foot: 0.034,
  glint: [1.05, 0.95, 1.15] as Rgb,
  bow: 0.9,
  shade: 0.3,
} as const;
/** A face low on the rock is this much darker than one at the crown. */
const FOOT_SHADE = 0.42;
/** The thin rim of sky along the edge that faces away from the key, in every mineral. */
const COOL_RIM: Readonly<Rgb> = [0.24, 0.42, 0.72];

function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** `rockFaceLight` of metal; the GLSL `rockGold` is the same expression. */
function goldFaceLight(nx: number, ny: number, nz: number, tone: number, out: Rgb): void {
  const { deep, lit } = rockSurface(ROCK_MINERAL.metal);
  const up = 2 * nz * nz - 1;
  const sky = 2 * nz * (nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1]) + up * KEY_LIGHT[2];
  const glow = smooth(GOLD.from, GOLD.to, sky) * (0.9 + 0.2 * tone);
  const bronze = smooth(0, GOLD.bronzeTo, glow);
  const gold = smooth(GOLD.goldFrom, GOLD.goldTo, glow);
  const pale = smooth(GOLD.paleFrom, GOLD.paleTo, glow);
  const horizon = Math.exp(-(((up - GOLD.horizon.at) / GOLD.horizon.wide) ** 2));
  const dim = 1 - GOLD.horizon.dark * horizon * (1 - smooth(0.6, 0.9, glow));
  const beside = Math.exp(-(((glow - GOLD.beside.at) / GOLD.beside.wide) ** 2));
  const toward = Math.max(nx * HALF_VECTOR[0] + ny * HALF_VECTOR[1] + nz * HALF_VECTOR[2], 0);
  const glint =
    GOLD.glint * toward ** GOLD.glintExponent + GOLD.sheen * toward ** GOLD.sheenExponent;
  for (const c of CHANNELS) {
    let v = deep[c] + (GOLD.bronze[c] - deep[c]) * bronze;
    v += (GOLD.gold[c] - v) * gold;
    v += (lit[c] - v) * pale;
    out[c] = v * dim * (1 + (GOLD.beside.tint[c] - 1) * beside) + GOLD.glintColor[c] * glint;
  }
}

/**
 * Color of a face with unit normal (nx, ny, nz) in screen axes, `tone` its
 * seeded 0..1 tag. The GLSL `rockFace` is the same expression.
 */
export function rockFaceLight(
  mineral: number,
  nx: number,
  ny: number,
  nz: number,
  tone: number,
  out: Rgb
): Rgb {
  if (mineral === ROCK_MINERAL.metal) {
    goldFaceLight(nx, ny, nz, tone, out);
    return out;
  }
  const surface = rockSurface(mineral);
  const lambert = nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2];
  const band = smooth(surface.litFrom, surface.litTo, lambert) * (1 + TONE_RANGE * (tone - 0.65));
  const toward = Math.max(nx * HALF_VECTOR[0] + ny * HALF_VECTOR[1] + nz * HALF_VECTOR[2], 0);
  const glint = surface.glint * toward ** surface.glintExponent;
  for (const c of CHANNELS) {
    out[c] =
      surface.deep[c] + (surface.lit[c] - surface.deep[c]) * band + glint * surface.identity[c];
  }
  return out;
}

/** How dark a point `height` over the floor sits (rock-local units): the foot is darkest. */
export function rockFootShade(height: number): number {
  return 1 - FOOT_SHADE + FOOT_SHADE * smooth(0, 0.45, height);
}

/** What no pixel shader draws has no joints between plates to melt: this share of its edges burns instead. */
const MOLTEN_EDGES = 0.15;

/** What a seam between two faces does: how strongly it burns and whether it shows at all. */
export function rockSeam(
  mineral: number,
  tagA: number,
  tagB: number,
  valley: boolean,
  wear: number,
  out: { burn: number; hair: number }
): void {
  const surface = rockSurface(mineral);
  const mixed = (tagA + tagB) * 7.31 + tagA * tagB * 53.7;
  const pair = mixed - Math.floor(mixed);
  const molten = mineral === ROCK_MINERAL.rubble || mineral === ROCK_MINERAL.slag;
  const share =
    (molten ? MOLTEN_EDGES : surface.veinShare) * (valley ? 2.4 : 1) + ROCK_LIGHT.veinDamage * wear;
  out.burn = pair < share ? surface.vein * (1 + 0.6 * wear) : 0;
  out.hair = pair < surface.hairShare ? surface.hairline : 0;
}

/** How far the unit direction (ox, oy) from a rock's centre, in screen axes, lies toward the key: -1 to 1. */
export function rockTowardKey(ox: number, oy: number): number {
  return (ox * KEY_LIGHT[0] + oy * KEY_LIGHT[1]) / Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
}

/** Rim strength on the outline in the unit direction (ox, oy): hot toward the key, none on the far side. */
export function rockRim(mineral: number, ox: number, oy: number): number {
  return rockSurface(mineral).rim * smooth(0.05, 0.95, rockTowardKey(ox, oy));
}

/**
 * How wide a solid stage rock's rim lies over its facets, and how much its core lights them. The
 * colors of gold and rubble are dark because their carved skin catches light all over; a stage rock
 * wears no skin, so its bare facets are lifted `bare` times.
 */
const SOLID = { rim: 0.8, rimPower: 2.4, core: 0.16, bare: 1.65 } as const;

/**
 * A stage rock's facet: its face light with a rim where `edge` nears 1 and its
 * core glowing through. The GLSL `rockSolid` is the same expression.
 */
export function rockSolidLight(
  mineral: number,
  normal: readonly [number, number, number],
  tone: number,
  edge: number,
  glow: number,
  out: Rgb
): Rgb {
  rockFaceLight(mineral, normal[0], normal[1], normal[2], tone, out);
  const surface = rockSurface(mineral);
  const bare = mineral === ROCK_MINERAL.metal || mineral === ROCK_MINERAL.rubble ? SOLID.bare : 1;
  const side = smooth(-0.35, 0.75, normal[0] * RIM_DIRECTION[0] + normal[1] * RIM_DIRECTION[1]);
  const rim =
    surface.rim *
    (ROCK_LIGHT.rimFloor + (1 - ROCK_LIGHT.rimFloor) * side) *
    edge ** SOLID.rimPower *
    SOLID.rim;
  for (const c of CHANNELS) {
    out[c] = out[c] * bare + rim * surface.identity[c] + glow * SOLID.core * surface.veinColor[c];
  }
  return out;
}

/** Expects `SHADING_GLSL` (light directions) and `ROCK_MINERAL_GLSL` before inclusion. */
export const ROCK_FACE_GLSL = `
vec3 rockGold(vec3 n, float tone) {
  vec3 sky = vec3(2.0 * n.z * n.xy, 2.0 * n.z * n.z - 1.0);
  float glow = smoothstep(${f(GOLD.from)}, ${f(GOLD.to)}, dot(sky, KEY_LIGHT)) * (0.9 + 0.2 * tone);
  vec3 c = mix(ROCK_DEEP[${ROCK_MINERAL.metal}], ${glslVec3(GOLD.bronze)}, smoothstep(0.0, ${f(GOLD.bronzeTo)}, glow));
  c = mix(c, ${glslVec3(GOLD.gold)}, smoothstep(${f(GOLD.goldFrom)}, ${f(GOLD.goldTo)}, glow));
  c = mix(c, ROCK_LIT[${ROCK_MINERAL.metal}], smoothstep(${f(GOLD.paleFrom)}, ${f(GOLD.paleTo)}, glow));
  float horizon = (sky.z - ${f(GOLD.horizon.at)}) / ${f(GOLD.horizon.wide)};
  c *= 1.0 - ${f(GOLD.horizon.dark)} * exp(-horizon * horizon) * (1.0 - smoothstep(0.6, 0.9, glow));
  float beside = (glow - ${f(GOLD.beside.at)}) / ${f(GOLD.beside.wide)};
  c *= mix(vec3(1.0), ${glslVec3(GOLD.beside.tint)}, exp(-beside * beside));
  float toward = max(dot(n, HALF_VECTOR), 0.0);
  return c + ${glslVec3(GOLD.glintColor)} * (${f(GOLD.glint)} * pow(toward, ${f(GOLD.glintExponent)}) + ${f(GOLD.sheen)} * pow(toward, ${f(GOLD.sheenExponent)}));
}
vec3 rockFace(vec3 n, float tone, int m) {
  if (m == ${ROCK_MINERAL.metal}) { return rockGold(n, tone); }
  float band = smoothstep(ROCK_LIT_FROM[m], ROCK_LIT_TO[m], dot(n, KEY_LIGHT));
  band *= 1.0 + ${glslFloat(TONE_RANGE)} * (tone - 0.65);
  float glint = ROCK_GLINT[m] * pow(max(dot(n, HALF_VECTOR), 0.0), ROCK_GLINT_EXPONENT[m]);
  return mix(ROCK_DEEP[m], ROCK_LIT[m], band) + glint * ROCK_IDENTITY[m];
}
vec3 rockSolid(vec3 n, float tone, float edge, float glow, int m) {
  float side = smoothstep(-0.35, 0.75, dot(n.xy, RIM_DIRECTION));
  float rim = ROCK_RIM[m] * (${f(L.rimFloor)} + ${f(1 - L.rimFloor)} * side) * pow(edge, ${f(SOLID.rimPower)}) * ${f(SOLID.rim)};
  float bare = m == ${ROCK_MINERAL.metal} || m == ${ROCK_MINERAL.rubble} ? ${f(SOLID.bare)} : 1.0;
  return rockFace(n, tone, m) * bare + rim * ROCK_IDENTITY[m] + glow * ${f(SOLID.core)} * ROCK_VEIN_COLOR[m];
}`;

/** The plates' ways out travel to the pixels two to a varying, each laid flat on an octahedron. */
const PLATE_PAIRS = Math.ceil(PLATE.count / 2);

/**
 * The way out of each of a rock's plates: the same for every pixel of it, so the vertex shader works
 * them out once a rock. Expects `ROCK_HASH_GLSL`.
 */
export const ROCK_PLATE_WAYS_GLSL = `
flat out vec4 v_plates[${PLATE_PAIRS}];
void rockPlateWays(uint seed) {
  float turn = 6.2832 * rockHash(seed, 16000u);
  for (int i = 0; i < ${PLATE.count}; i++) {
    uint salt = 16010u + uint(i) * 3u;
    float z = clamp(1.0 - (2.0 * float(i) + 1.0) / ${f(PLATE.count)} + 0.24 * (rockHash(seed, salt) - 0.5), -1.0, 1.0);
    float angle = turn + float(i) * 2.39996 + 0.8 * (rockHash(seed, salt + 1u) - 0.5);
    vec3 way = vec3(sqrt(1.0 - z * z) * vec2(cos(angle), sin(angle)), z);
    way /= abs(way.x) + abs(way.y) + abs(way.z);
    vec2 folded = (1.0 - abs(way.yx)) * vec2(way.x < 0.0 ? -1.0 : 1.0, way.y < 0.0 ? -1.0 : 1.0);
    vec2 laid = way.z < 0.0 ? folded : way.xy;
    if ((i & 1) == 0) { v_plates[i >> 1] = vec4(laid, 0.0, 0.0); } else { v_plates[i >> 1].zw = laid; }
  }
}`;

/**
 * Expects `ROCK_FACE_GLSL`, `ROCK_FORM_GLSL` and `BURST_LIGHT_GLSL`, and `rockPlateWays` in the
 * vertex shader. `p` is a point of
 * the view (unit radius), `sizePx` the
 * rock's radius in device pixels, `hit` where a blow landed (view axes),
 * `struck` the body direction of the first blow. Everything a face is made of is
 * laid out in body axes, so it rolls with the rock.
 */
export const ROCK_PIXEL_GLSL = `
flat in vec4 v_plates[${PLATE_PAIRS}]; // rockPlateWays
float rockNoise(vec2 q, uint seed) {
  vec2 i = floor(q);
  vec2 t = q - i;
  vec2 u = t * t * (3.0 - 2.0 * t);
  uint x = uint(int(i.x) + 4096);
  uint y = uint(int(i.y) + 4096);
  uint h = (seed + x * 131u) * FACET_A + y * FACET_B;
  const uint ACROSS = 131u * FACET_A;
  vec4 four = vec4(uvec4(facetStir(h), facetStir(h + ACROSS), facetStir(h + FACET_B), facetStir(h + ACROSS + FACET_B))) / 4294967296.0;
  vec2 row = mix(four.xz, four.yw, u.x);
  return mix(row.x, row.y, u.y);
}
${ROCK_RIFT_GLSL}
// A body point laid out flat, askew to every axis: what is scattered over a rock is scattered here.
vec2 rockFlat(vec3 at) {
  return vec2(dot(at, vec3(0.6, 0.8, 0.0)), dot(at, vec3(-0.64, 0.48, 0.6)));
}
// A pixel an edge crosses shows both its sides: how much of the far one, 'px' pixels from the edge.
float rockAcross(float px) {
  return clamp(0.5 - px, 0.0, 0.5);
}
// The plates a rock is split into: a few cut all round it, by the way out of each.
struct RockPlates {
  vec3 out_;   // of the plate at this point, softened over the pixel it ends in
  vec3 toward; // body direction to the plate past the nearest joint
  float edge;  // radii to that joint
  float joint; // radii to where a third plate comes in
  float pair;  // a 0..1 id of the joint
};
vec3 plateWay(vec2 laid) {
  vec3 way = vec3(laid, 1.0 - abs(laid.x) - abs(laid.y));
  float under = max(-way.z, 0.0);
  way.xy += vec2(way.x < 0.0 ? under : -under, way.y < 0.0 ? under : -under);
  return normalize(way);
}
RockPlates rockPlates(vec3 at, uint seed, float sizePx) {
  vec3 near = vec3(-9.0);
  mat3 ways = mat3(1.0);
  ivec2 ids = ivec2(0);
  for (int i = 0; i < ${PLATE.count}; i++) {
    vec4 pair = v_plates[i >> 1];
    vec3 way = plateWay((i & 1) == 0 ? pair.xy : pair.zw);
    float d = dot(at, way);
    if (d > near.x) { near = vec3(d, near.xy); ways = mat3(way, ways[0], ways[1]); ids = ivec2(i, ids.x); }
    else if (d > near.y) { near = vec3(near.x, d, near.y); ways = mat3(ways[0], way, ways[1]); ids.y = i; }
    else if (d > near.z) { near.z = d; ways[2] = way; }
  }
  RockPlates plates;
  vec3 across = ways[1] - ways[0];
  plates.edge = (near.x - near.y) / max(length(across), 0.1);
  plates.joint = (near.x - near.z) / max(length(ways[2] - ways[0]), 0.1);
  plates.toward = across / max(length(across), 0.1);
  plates.out_ = normalize(mix(ways[0], ways[1], rockAcross(plates.edge * sizePx)));
  plates.pair = rockHash(seed, 17000u + uint(min(ids.x, ids.y) * ${PLATE.count} + max(ids.x, ids.y)));
  return plates;
}
// Small facets broken into a big face: one cell of a jittered mosaic, its tilt, its edges and joints.
struct RockChip {
  vec2 tilt;   // -1..1 each way
  float edge;  // distance to the nearest neighbour, in cells
  float joint; // distance to where three of them meet
  float tone;
  vec3 past;   // tilt and tone of that neighbour
  vec4 away;   // from its own middle, and from the neighbour's
  float pair;  // a 0..1 id of that edge
};
vec3 rockFacet(uint seed, int id) {
  uint bits = facetHash(seed + 77u, uint(id));
  return vec3(vec2(float(bits & 1023u), float((bits >> 10) & 1023u)) / 511.5 - 1.0, float((bits >> 20) & 1023u) / 1023.0);
}
RockChip rockChip(vec2 q, uint seed) {
  vec2 cell = floor(q);
  vec3 near = vec3(1e9);
  int a = 0;
  int b = 0;
  vec2 pa = vec2(0.0);
  vec2 pb = vec2(0.0);
  int middle = (int(cell.x) + 512) * 1031 + (int(cell.y) + 512);
  uint base = seed * FACET_A + uint(middle) * FACET_B;
  for (int j = 0; j < 9; j++) {
    int dx = j - (j / 3) * 3 - 1;
    int dy = j / 3 - 1;
    vec2 c = cell + vec2(float(dx), float(dy));
    int id = middle + dx * 1031 + dy;
    uint bits = facetStir(base + uint(dx * 1031 + dy) * FACET_B);
    vec2 s = c + 0.08 + 0.84 * vec2(float(bits & 1023u), float((bits >> 10) & 1023u)) / 1023.0;
    vec2 d = q - s;
    float far = dot(d, d);
    if (far < near.x) { near = vec3(far, near.xy); b = a; pb = pa; a = id; pa = s; }
    else if (far < near.y) { near = vec3(near.x, far, near.y); b = id; pb = s; }
    else if (far < near.z) { near.z = far; }
  }
  RockChip chip;
  vec2 axis = pb - pa;
  chip.edge = abs(dot(q - (pa + pb) * 0.5, axis / max(length(axis), 1e-5)));
  chip.joint = max(chip.edge, sqrt(near.z) - sqrt(near.y));
  vec3 own = rockFacet(seed, a);
  chip.tilt = own.xy;
  chip.tone = own.z;
  chip.past = rockFacet(seed, b);
  chip.away = vec4(q - pa, q - pb);
  chip.pair = float(facetHash(seed + 99u, uint(min(a, b) * 977 + max(a, b))) & 65535u) / 65535.0;
  return chip;
}
// Light along an edge is gone by the distance the cells list edges to (SEAM_REACH).
float rockFades(float d) {
  return 1.0 - smoothstep(${f(SEAM_REACH * 0.45)}, ${f(SEAM_REACH)}, d);
}
${ROCK_EDGE_GLSL}
${ROCK_SKIN_GLSL}
// The light and the dark those edges carry: how dark the valleys are, the light of the faint seams and of the burning ones.
void rockSeams(RockSeams near, int m, float sizePx, float along, float wear, float heat,
               out float cleft, out float hair, out vec3 seam) {
  cleft = max(0.85 * exp(-near.valley * near.valley / (0.075 * 0.075)), 0.25 * exp(-near.ridge * near.ridge / (0.02 * 0.02)));
  hair = (1.0 - smoothstep(0.2, 1.1, near.faint * sizePx)) * ROCK_HAIRLINE[m] * smoothstep(0.3, 0.8, along);
  seam = vec3(0.0);
  // A loop run once at most: few edges burn, and a software renderer skips only loops.
  for (bool burning = near.burning < ${f(SEAM_REACH)}; burning; burning = false) {
    float px = near.burning * sizePx;
    float taper = smoothstep(0.26, 0.74, along + 0.35 * wear + 0.4 * heat);
    float widthPx = ROCK_VEIN_WIDTH[m] * (0.25 + 1.0 * taper) * (1.0 + 0.4 * wear) * sizePx;
    float drawn = max(widthPx, ${f(L.veinMinPixels)});
    float strength = ROCK_VEIN[m] * (1.0 + 0.3 * wear + ${f(L.heatVein)} * heat) * taper * min(1.0, 0.35 + 0.65 * widthPx / drawn);
    float core = 1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, px);
    float reach = drawn * ${f(L.veinGlow)};
    float bloom = exp(-px / (reach * 0.5)) * 0.4 * rockFades(near.burning);
    vec3 hot = ROCK_VEIN_COLOR[m];
    seam = (mix(hot, vec3(1.0), 0.1 * core) * 1.25 * core + hot * bloom) * strength;
  }
}
/**
 * The light of a blow on its way through the body, \`front\` radii from where it struck. In ice one jagged
 * crack runs across and throws its light into the glass on one side; over gold a ripple of facets
 * glints; in rubble the seams it passes glow and die down; up a crystal's spires climbs a pulse.
 */
vec3 rockCrack(int m, vec2 eye, vec2 hit, float front, float sizePx, uint seed, float shade, float tone, float chipPx, float r, vec3 hot) {
  vec2 from = eye - hit;
  float far = length(from);
  float late = exp(-max(front - 2.2, 0.0) / 1.5);
  float head = exp(-pow((far - front) / 0.24, 2.0));
  float tail = step(far, front) * exp(-(front - far) / 1.1) * late;
  if (m == ${ROCK_MINERAL.metal}) {
    return vec3(1.0, 0.72, 0.2) * (head * smoothstep(0.4, 0.8, tone) * 1.15 + tail * smoothstep(0.86, 0.95, tone) * 0.35);
  }
  if (m == ${ROCK_MINERAL.crystal}) {
    float climb = exp(-pow((r + 0.35 * (shade - 0.5) - front * 0.55) / 0.13, 2.0));
    return hot * climb * (0.25 + 0.8 * shade) * step(front, 2.4);
  }
  if (m == ${ROCK_MINERAL.rubble} || m == ${ROCK_MINERAL.slag}) {
    float seam = exp(-chipPx * chipPx / (2.0 + 0.0004 * sizePx * sizePx));
    return mix(hot, vec3(1.0, 0.8, 0.4), 0.5 * head) * (head * 1.5 + tail * 0.9) * (seam + 0.08);
  }
  // From the blow through the middle and out, never straight.
  vec2 way = normalize(-hit + 0.35 * (vec2(rockHash(seed, 77u), rockHash(seed, 78u)) - 0.5) + 1e-4);
  float along = dot(from, way);
  float aside = dot(from, vec2(-way.y, way.x));
  vec3 light = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float side = float(i - 1);
    float leaves = 0.45 + 0.3 * rockHash(seed, 80u + uint(i));
    float run = i == 1 ? along : along - leaves;
    float knee = run * 5.0;
    float turn = floor(knee);
    float kink = mix(rockHash(seed, 90u + uint(int(turn) + 40 * i + 8)), rockHash(seed, 91u + uint(int(turn) + 40 * i + 8)), fract(knee)) - 0.5;
    float off = aside - kink * 0.17 * smoothstep(0.0, 0.2, run) - side * 0.62 * run;
    float there = step(0.0, run) * step(along, front) * step(run, i == 1 ? 2.2 : 0.75);
    float thin = 1.0 + 0.009 * sizePx * (1.0 - 0.6 * smoothstep(0.0, 2.0, along));
    float px = off * sizePx / thin;
    float sheet = off > 0.0 ? exp(-off / 0.2) * (0.2 + 0.8 * shade) : 0.0;
    float glow = exp(-max(front - along, 0.0) / 1.0) * late;
    light += there * glow * (vec3(1.0, 1.05, 1.1) * 2.2 * exp(-px * px) + hot * 0.7 * sheet) * (i == 1 ? 1.0 : 0.7);
  }
  return light;
}

vec4 rockPixel(int form, vec2 p, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec3 hit, float scorch, vec3 struck, vec2 world,
               float size) {
  // A third of the quad lies clear of the rock: there the map alone says so.
  if (rockDepth(form, p) * sizePx < -1.0) { return vec4(0.0); }
  RockHit at = rockShape(form, p);
  if (at.rim * sizePx <= -0.5) { return vec4(0.0); }
  // This point of the rock, in body axes. The edges round it are found before anything else is
  // worked out: a walk over many planes that holds little else runs far faster on a GPU.
  vec3 eye = vec3(p, at.height);
  vec3 body = eye * g_turn;
  vec2 flat2 = rockFlat(body);
  // Every mineral but the clear ones wears a carved skin, which is chipped along the outline as well.
  bool skinned = m != ${ROCK_MINERAL.ice} && m != ${ROCK_MINERAL.crystal};
  for (bool nicked = skinned && at.rim < ${f(SKIN.nick * 2)}; nicked; nicked = false) {
    // By the way out alone, so a chip is as deep across its whole mouth.
    vec2 way = rockFlat(vec3(normalize(p), 0.0) * g_turn);
    at.rim -= ${f(SKIN.nick)} * smoothstep(0.5, 0.85, rockNoise(way * 9.0 + 3.0, seed + 401u)) * smoothstep(12.0, 40.0, sizePx);
  }
  float cover = clamp(at.rim * sizePx + 0.5, 0.0, 1.0);
  if (cover <= 0.0) { return vec4(0.0); }
  float failing = smoothstep(${f(L.failFrom)}, ${f(L.failFull)}, damage);
  // Damage lies along the fissures and round the first blow: the rest of every face stays whole.
  RockRift rift = RockRift(-1e3, 0.0, 0.0, 0.0, vec3(0.0, 0.0, 1.0), vec3(0.0), 0.0, 0);
  for (bool parted = damage > 0.0; parted; parted = false) { rift = rockRift(body, seed, damage, failing * (1.0 + 0.4 * wearHeat), struck); }
  // Where a fissure runs over the outline it bites a wedge out of it.
  // It is found on the outline itself: a face seen edge-on squeezes a fissure into specks.
  for (bool bitten = damage > 0.0 && at.rim < ${f(RIVEN.bite)}; bitten; bitten = false) {
    vec2 out_ = normalize(p);
    RockRift lip = rockRift(vec3(out_ * (length(p) + at.rim), 0.0) * g_turn, seed, damage, failing, struck);
    at.rim -= max(lip.gap, 0.0) * ${f(RIVEN.notch)};
  }
  cover = min(cover, clamp(at.rim * sizePx + 0.5, 0.0, 1.0));
  if (cover <= 0.0) { return vec4(0.0); }
  float riven = rift.open * exp(min(rift.gap, 0.0) / ${f(RIFT_WEAR.reach)});
  float wound = exp(-rift.along * rift.along / ${f(RIFT_WEAR.wound ** 2)});
  float wear = damage * (${f(RIFT_WEAR.least)} + ${f(1 - RIFT_WEAR.least)} * max(riven, wound));
  // The blow runs through the rock and out the far side: a front that lights what it passes.
  float ripple = 0.0;
  float front = (1.0 - scorch) * ${f(L.crackSpeed)};
  if (scorch > 0.0) {
    float behind = (length(eye - hit) - front) / 0.2;
    ripple = exp(-behind * behind) * step(front, 2.6) * (1.0 - 0.6 * damage);
    wearHeat += ripple * (m == ${ROCK_MINERAL.rubble} ? 0.35 : 0.6);
  }
  // Hot gold glows through and through; every other mineral in its seams.
  float heat = wearHeat * (m == ${ROCK_MINERAL.metal} ? 0.15 : 1.0 - 0.8 * failing);
  // How many seams burn: of all, of the valleys, and how many more show a faint line.
  float kindled = ${f(L.veinDamage)} * wear + heat;
  RockSeams near = rockEdges(form, p, at, vec3(ROCK_VEIN_SHARE[m] * vec2(1.0, 2.4) + kindled, ROCK_HAIR_SHARE[m]));
  float tag = rockTag(at.side);
  bool bite = tag >= ${f(ROCK_BITE_TAG)};
  bool matrix = !bite && tag >= ${f(ROCK_MATRIX_TAG)};
  float tone = fract(tag);
  float r = min(length(p), 1.0);
  vec3 ident = ROCK_IDENTITY[m];
  vec3 hot = ROCK_VEIN_COLOR[m];
  float detail = smoothstep(9.0, 26.0, sizePx);
  // A small rock is a few plain faces and a rim: lines and chips inside it would only be noise.
  float calm = smoothstep(${f(PLAIN.from)}, ${f(PLAIN.to)}, size);
  // Its face, in body axes: the way out, along the grain and across it.
  vec3 outward = normalize(rockOut(at.side));
  vec3 out3 = g_turn * outward;
  float broad = skinned ? 1.0 - smoothstep(${f(PLATE.from)}, ${f(PLATE.to)}, size) : 0.0;
  float lines = 1.0 - ${f(PLATE.lines)} * broad;
  vec3 axis = rockRow(form, at.block).xyz;
  vec3 along3 = axis - outward * dot(axis, outward);
  if (dot(along3, along3) < 0.02) { along3 = cross(outward, vec3(outward.y, outward.z, outward.x) + 0.1); }
  along3 = normalize(along3);
  vec3 across3 = cross(outward, along3);
  vec2 q = vec2(dot(body, across3), dot(body, along3));
  // Chips on a face seen nearly edge-on are squeezed under a pixel: they would only sparkle.
  float open = smoothstep(0.08, 0.3, out3.z);
  vec3 viewAlong = g_turn * along3;
  vec3 viewAcross = g_turn * across3;
  float mottle = rockNoise(flat2 * 2.7 + 31.0, seed);
  float along = rockNoise(flat2 * 3.1 + 5.0, seed + 21u);
  RockSkin skin = RockSkin(vec2(0.0), 0.0, 0.5);
  RockPlates plates = RockPlates(outward, vec3(0.0), 9.0, 9.0, 1.0);
  vec3 plane = vec3(0.0);
  vec3 carved = vec3(0.0);
  float melt = 0.0;
  float walls = 0.0;
  for (bool worn = skinned; worn; worn = false) {
    float span = rockSkinSpan(size);
    skin = rockSkin(m, q + span * fract(tone * vec2(7.3, 13.7)), span, sizePx, out3.z);
    // Two faces are carved apart: over the last pixel to the edge between them both lie flat, or it would show steps.
    float whole = clamp(near.near * sizePx - 0.2, 0.0, 1.0);
    skin = RockSkin(skin.slope * whole, skin.deep * whole, mix(0.5, skin.tone, whole));
    vec3 pushed = body + ${f(PLATE.ragged)} * vec3(mottle - 0.5, along - 0.5, mottle - along) + ${f(PLATE.jagged)} * vec3(skin.deep, skin.tone - 0.5, 0.0);
    // Only a small rock is lit as its plates, and only a molten one shows the joints between them.
    if (broad > 0.0 || m == ${ROCK_MINERAL.rubble} || m == ${ROCK_MINERAL.slag}) { plates = rockPlates(pushed, seed, sizePx); }
    plane = g_turn * plates.out_ * broad * ${f(PLATE.hold)};
    out3 = normalize(out3 * (1.0 - ${f(PLATE.hold)} * broad) + plane);
    carved = -(skin.slope.x * viewAcross + skin.slope.y * viewAlong) * (m == ${ROCK_MINERAL.metal} ? ${f(SKIN.gold.tilt)} : ${f(SKIN.tilt)}) * (1.0 + 0.4 * wear);
  }
  // Half the width of the molten seam between two plates: a thread, a pool, or shut.
  for (bool molten = (m == ${ROCK_MINERAL.rubble} || m == ${ROCK_MINERAL.slag}) && !bite; molten; molten = false) {
    float runs = 1.0 - smoothstep(${f(MELT.share)}, ${f(MELT.share + 0.12)}, plates.pair - 0.6 * wear - 0.4 * heat);
    float knot = exp(-plates.joint * plates.joint / 0.006);
    float pools = smoothstep(0.36, 0.74, along);
    melt = mix(${f(MELT.thread)}, ${f(MELT.pool)}, pools) * max(runs, 0.7 * knot) * (1.0 + ${f(MELT.joint)} * knot) * (1.0 + 0.5 * wear + 0.4 * heat);
    melt = max(melt, 0.7 / sizePx * smoothstep(0.1, 0.5, max(runs, knot)));
    walls = smoothstep(0.0, 0.01, melt) * exp(-max(plates.edge - melt, 0.0) / ${f(MELT.wall)}) * open;
    carved += g_turn * plates.toward * walls * ${f(MELT.steep)};
  }
  float cleft;
  float hair;
  vec3 seam;
  rockSeams(near, m, sizePx, along, wear, heat, cleft, hair, seam);
  // The big face breaks into smaller ones: more of them on a bigger rock, so its size shows as
  // detail. They run long along the grain of the block they are part of.
  float cells = ROCK_CHIPS[m] * clamp(0.62 + size / 75.0, 0.7, 2.0);
  vec2 cut = vec2(q.x, q.y * ROCK_STRETCH[m]) * cells;
  RockChip chip = RockChip(vec2(0.0), 9.0, 9.0, skin.tone, vec3(0.0, 0.0, skin.tone), vec4(0.0), 0.5);
  for (bool chipped = !skinned; chipped; chipped = false) { chip = rockChip(cut + tone * 97.0, seed); }
  vec4 dent = vec4(chip.tilt, chip.past.xy) * ROCK_CHIP_TILT[m] * mix(${f(PLAIN.chips)}, 1.0, calm);
  vec3 lean = dent.x * viewAcross + dent.y * viewAlong;
  vec3 pastLean = dent.z * viewAcross + dent.w * viewAlong;
  // One edge in a few carries the light, and the rest are threads off it: a branching seam, not a net.
  float bough = smoothstep(${f(SEAM.threadTo)}, ${f(SEAM.boughFrom)}, chip.pair);
  float edgePx = near.near * sizePx;
  float chipPx = chip.edge / cells * sizePx;
  // What lies past the nearest edge, of a face or of a chip on it: its normal and its tones.
  bool face = edgePx < chipPx;
  float nearest = min(edgePx, chipPx);
  float beyondTag = rockTag(near.beyond);
  float pastTone = face ? fract(beyondTag) : tone;
  float pastChip = face ? chip.tone : chip.past.z;
  float fineEdge = 9.0;
  float fineTone = 0.5;
  float pastFine = 0.5;
  vec3 fineLean = vec3(0.0);
  for (bool close = !skinned && sizePx > 24.0 && calm > 0.0; close; close = false) {
    RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);
    // Chips crowd round the edges and joints; the middle of a face stays calmer.
    float worn = calm * smoothstep(24.0, 48.0, sizePx) * mix(0.35, 1.0, smoothstep(0.42, 0.62, along));
    worn *= open;
    float tilt = ROCK_CHIP_TILT[m] * 0.42 * worn;
    vec4 nick = vec4(chipped.tilt, chipped.past.xy) * tilt;
    fineLean = nick.x * viewAcross + nick.y * viewAlong;
    fineEdge = mix(9.0, chipped.edge / (cells * 2.7) * sizePx, step(0.35, worn));
    fineTone = mix(0.5, chipped.tone, worn);
    pastFine = fineTone;
    if (fineEdge < nearest) {
      nearest = fineEdge;
      face = false;
      pastLean = lean + nick.z * viewAcross + nick.w * viewAlong;
      pastTone = tone;
      pastChip = chip.tone;
      pastFine = mix(0.5, chipped.past.z, worn);
    }
  }
  vec3 pits = carved;
  // It rocks the facets it passes, and leaves the ones it struck dented.
  vec3 fromHit = eye - hit;
  pits += normalize(fromHit + 1e-4) * (ripple * 0.35 + step(0.001, scorch) * 0.8 * min(1.0, scorch * 1.5) * exp(-dot(fromHit, fromHit) / 0.05));
  // The lip of a fissure is broken down into it, and the slabs it parts lean their own ways.
  if (rift.open > 0.0) {
    float broken = rift.open * smoothstep(-${f(RIVEN.lip.wide)}, -${f(RIVEN.lip.sharp)}, rift.gap - ${f(RIVEN.lip.ragged)} * chip.tone) * step(1.5, rift.thick * sizePx);
    pits += g_turn * rift.lip * broken * ${f(RIVEN.lip.steep)};
  }
  pits += rockSlabLean(seed, rift.slab, damage) * (1.0 + 0.5 * wearHeat);
  // The whole mass turns away toward its outline.
  pits += vec3(p, 0.0) * (0.1 + 0.35 * ROCK_DOME[m] * r * r);
  vec3 n = normalize(out3 + lean + fineLean + pits);
  // A pixel an edge crosses shows both sides of it: each is lit by itself, then the two mix. A
  // normal between them would catch light that neither does.
  // A face seen nearly edge-on is thinner than a pixel: most of the pixel is what lies past it.
  float sliver = 1.0 - clamp((near.near + near.joint) * sizePx, 0.0, 1.0);
  float beyond = max(rockAcross(nearest), sliver);
  float beyondFace = face ? beyond : 0.0;
  float torn = mix(float(bite), step(${f(ROCK_BITE_TAG)}, beyondTag), beyondFace);
  float dark = mix(float(matrix), step(${f(ROCK_MATRIX_TAG)}, beyondTag) - step(${f(ROCK_BITE_TAG)}, beyondTag), beyondFace);
  vec3 past = normalize(face ? normalize(g_turn * rockOut(near.beyond)) * (1.0 - ${f(PLATE.hold)} * broad) + plane + pits : out3 + pastLean + (nearest == fineEdge ? vec3(0.0) : fineLean) + pits);
  float shade = mix(fract(tone + chip.tone * 0.62 * calm + fineTone * 0.25), 0.6, broad);
  float pastShade = mix(fract(pastTone + pastChip * 0.62 * calm + pastFine * 0.25), 0.6, broad);
  vec3 c = mix(rockFace(n, shade, m), rockFace(past, pastShade, m), beyond);
  shade = mix(shade, pastShade, beyond);
  float chipTone = mix(chip.tone, pastChip, beyond);
  vec3 between = normalize(mix(n, past, beyond));
  vec2 facings = vec2(dot(n, KEY_LIGHT), dot(past, KEY_LIGHT));
  vec2 lits = smoothstep(vec2(ROCK_LIT_FROM[m]), vec2(ROCK_LIT_TO[m]), facings);
  float facing = mix(facings.x, facings.y, beyond);
  float lit = mix(lits.x, lits.y, beyond);
  c = mix(c, ROCK_DEEP[m] * (0.5 + 0.6 * chipTone) + c * 0.35, dark);
  lit *= 1.0 - 0.6 * dark;
  // The far side is lit too, softly, by the light the floor throws back: it keeps its color.
  float back = mix(max(dot(n.xy, RIM_DIRECTION), 0.0), max(dot(past.xy, RIM_DIRECTION), 0.0), beyond);
  c += ROCK_FILL[m] * (1.0 - 0.5 * dark) * (0.35 + 1.1 * back) * (0.6 + 0.8 * chipTone) * (1.0 - lit);
  c *= (1.0 - ${f(FOOT_SHADE)} + ${f(FOOT_SHADE)} * smoothstep(-0.05, 0.42, at.height));

  // What light a broad plane stands in is plain at any size: full, half or none.
  if (broad > 0.0) {
    float turned = dot(normalize(plane + vec3(0.0, 0.0, 1e-4)), KEY_LIGHT);
    float tier = mix(${f(PLATE.tiers[0])}, mix(${f(PLATE.tiers[1])}, ${f(PLATE.tiers[2])}, smoothstep(0.7, 0.8, turned)), smoothstep(0.2, 0.32, turned));
    c *= mix(1.0, tier, broad);
  }

  // Gold mirrors: left alone it is bright all over, like foil. The mass has a dark side of its own,
  // deepest on a small nugget, and the one hard glint sits where the light does.
  for (bool nugget = m == ${ROCK_MINERAL.metal}; nugget; nugget = false) {
    float mass = dot(vec3(p, sqrt(max(1.0 - r * r, 0.0))), KEY_LIGHT);
    float small = 1.0 - smoothstep(40.0, 130.0, sizePx);
    c *= mix(${f(GOLD.shadow)} * (1.0 - 0.55 * small), 1.0 + 0.12 * small, smoothstep(-0.25, 0.72 + 0.14 * small, mass));
    vec2 off = p - HALF_VECTOR.xy * 1.15;
    c += ${glslVec3(GOLD.sparkColor)} * ${f(GOLD.spark)} * smoothstep(0.93, 0.995, dot(normalize(out3 + carved * 0.7), HALF_VECTOR)) * exp(-dot(off, off) / 0.045) * open;
  }

  // The floor throws cool light up the far side of stone and metal: its flakes keep their steps there.
  if (skinned) { c += ${glslVec3(SKIN.bounce)} * back * back * (0.25 + 1.1 * chipTone) * (1.0 - lit) * (1.0 - smoothstep(0.03, 0.6, skin.deep)); }

  // One mass, not a plate: bright toward the key, falling away across it to the far side.
  float across = dot(p, normalize(KEY_LIGHT.xy));
  c *= 0.9 + 0.36 * across - 0.12 * r * r * (1.0 - smoothstep(-0.2, 0.6, across));

  // What each mineral holds inside it, seen through the face it lies under: it slides against
  // the face as the rock rolls.
  for (bool glass = m == ${ROCK_MINERAL.ice} && !bite; glass; glass = false) {
    // Clear ice is dark where you look down through its middle, darker than any floor; its faces
    // are thin skins of light over that, clouded with frost, brightest where they catch the key.
    float heart = 1.0 - smoothstep(0.2, 0.95, length(p - vec2(0.08, 0.1)) + 0.4 * (mottle - 0.5));
    float fog = rockNoise(q * 5.0, seed + 61u);
    c *= 0.45 + 0.8 * fog + 0.25 * lit;
    c = mix(c, ${glslVec3(ICE.heart)} + c * (0.3 + 0.4 * lit), heart * 0.8);
    // One or two facets at a time flash hard, from the corner they hang from; the flash jumps on as
    // the block turns.
    float faces = smoothstep(0.962, 0.99, dot(normalize(out3 + lean), HALF_VECTOR));
    c += vec3(0.75, 0.98, 1.05) * faces * (0.1 + 1.5 * exp(-chip.joint * 14.0)) * open;
    // A few veins deeper in, on a smaller body inside this one: it turns slower under the eye, so
    // they slide against the ones on the skin.
    float rr = dot(p, p);
    for (bool deepIn = rr < ${f(ICE.inner ** 2)} && detail > 0.0; deepIn; deepIn = false) {
      vec3 within = vec3(p, min(sqrt(${f(ICE.inner ** 2)} - rr), at.height - 0.12)) * g_turn;
      vec2 wq = rockFlat(within);
      float bend = rockNoise(wq * 3.0 + 13.0, seed + 31u) - 0.5;
      RockChip vein = rockChip(wq * 2.1 + bend * 0.5, seed + 11u);
      float px = vein.edge / 2.1 * sizePx;
      float wide = max(0.012 * sizePx, 1.0);
      float strong = step(vein.pair, ${f(ICE.innerShare)} + 0.5 * wear) * smoothstep(1.0, 0.7, sqrt(rr) / ${f(ICE.inner)}) * smoothstep(-0.2, 0.2, bend + 0.2 + 0.4 * wear);
      c += ${glslVec3(ICE.innerColor)} * (exp(-px * px / (wide * wide)) + 0.3 * exp(-px / (wide * 4.0))) * strong * detail;
    }
  }
  for (bool gem = m == ${ROCK_MINERAL.crystal} && !bite; gem; gem = false) {
    // Dark clear spires in a ring of light. Each stands on it: it burns in the gaps they part at, climbs
    // a little way up them and leaves their middles deep; their tips go pale.
    float alive = 1.0 - 0.5 * smoothstep(0.2, 0.9, wear);
    float up = abs(dot(body, axis));
    float foot = exp(-near.valley / ${f(CRYSTAL.foot)}) * rockFades(near.valley);
    float climb = 1.0 - smoothstep(0.12, 0.66, up);
    float tip = smoothstep(0.62, 1.0, up);
    // The cluster is one body too: its far side stands in its own shade.
    float mass = smoothstep(-0.1, 0.85, dot(vec3(p, sqrt(max(1.0 - r * r, 0.0))), KEY_LIGHT));
    c = mix(${glslVec3(CRYSTAL.dark)}, ${glslVec3(CRYSTAL.pale)}, lit * lit * mix(${f(CRYSTAL.shade)}, 1.0, mass)) * (0.5 + 0.7 * shade) + c * 0.12 * lit;
    c += hot * alive * (foot * (0.3 + 0.7 * mottle) + climb * climb * (0.04 + 0.14 * shade)) * (1.0 - dark);
    c += ${glslVec3(CRYSTAL.tip)} * tip * tip * (0.1 + 0.42 * lit);
    // One white glint rides up or down the length of a face as it turns through the light.
    vec3 bowed = normalize(out3 + viewAlong * (dot(body, along3) - 0.3) * ${f(CRYSTAL.bow)});
    float glance = dot(bowed, HALF_VECTOR);
    c += ${glslVec3(CRYSTAL.glint)} * (smoothstep(0.978, 0.996, glance) + 0.18 * smoothstep(0.86, 0.98, glance)) * open * (1.0 - dark);
    // The stone they grow out of is all but black, veined with the same light.
    float ember = smoothstep(0.5, 0.85, along) * exp(-chip.edge * 9.0);
    c = mix(c, ROCK_DEEP[m] * (0.25 + 0.6 * chipTone + 0.9 * lit) + hot * alive * (ember * 0.7 + foot * 0.8), dark);
  }
  // The core the boulders lie on still burns: dull coals, brightest where they part.
  for (bool burns = skinned && dark > 0.0 && m != ${ROCK_MINERAL.metal}; burns; burns = false) {
    float coals = smoothstep(0.35, 0.8, rockNoise(flat2 * 7.0, seed + 51u) * 0.7 + 0.5 * along);
    c += hot * dark * (0.06 + 0.75 * coals) * (m == ${ROCK_MINERAL.rubble} ? 0.1 + 0.9 * wear : 0.6 + 0.8 * wear + wearHeat);
  }
  // The skin: proud edges worn bright where the light reaches them, cuts filled with shade, and every
  // flake a little lighter or darker than the next.
  for (bool worn = skinned; worn; worn = false) {
    float proud = smoothstep(0.04, 0.5, -skin.deep) * open;
    c *= mix(vec3(1.0), m == ${ROCK_MINERAL.metal} ? ${glslVec3(SKIN.gold.cut)} : vec3(${f(1 - SKIN.cut)}), smoothstep(0.03, 0.7, skin.deep)) * (1.0 + ${f(SKIN.tone)} * (skin.tone - 0.5)) * (1.0 - 0.4 * proud * (1.0 - lit));
    c += mix(ROCK_LIT[m], ident, 0.5) * proud * lit * lit * ${f(SKIN.proud)} * ROCK_BEVEL[m];
  }

  // Chipped edges: a facet turned to the light shows a bright bevel; one turned away, a dark crease.
  float bevel = calm * open * (1.0 - smoothstep(0.35, 1.3, chipPx)) * smoothstep(12.0, 26.0, sizePx);
  float hairs = open * (1.0 - smoothstep(0.2, 0.9, fineEdge)) * 0.4;
  float ridge = max(bevel, hairs) * (m == ${ROCK_MINERAL.ice} ? 0.65 : 1.0) * (m == ${ROCK_MINERAL.crystal} ? 1.0 - 0.7 * wear : 1.0);
  c = mix(c, c * 0.6, ridge * (1.0 - lit) * 0.6);
  c += mix(ROCK_LIT[m], ident, 0.6) * ridge * lit * (0.22 + 0.5 * chip.pair) * ROCK_BEVEL[m];
  // The real edges of its blocks are worn bright where either side is lit: the form reads first.
  float arris = (1.0 - smoothstep(0.5, 1.8, near.ridge * sizePx)) * smoothstep(10.0, 22.0, sizePx) * (1.0 - 0.7 * torn) * mix(0.35, 1.0, calm) * lines;
  // Ice shows its web before its slabs: their long straight edges come and go, and one squeezed
  // thinner than a pixel stays dark, or it would break into dots.
  if (m == ${ROCK_MINERAL.ice}) {
    float broken = mix(${f(ICE.straight)}, 1.0, smoothstep(0.45, 0.7, rockNoise(flat2 * 6.5 + 23.0, seed + 85u))) * (1.0 - sliver);
    arris *= broken;
    seam *= broken;
    hair *= broken;
    float bold = rockNoise(flat2 * 4.3 + 57.0, seed + 86u);
    float webbed = calm * (1.0 - smoothstep(0.25, 0.7 + 1.1 * bold + 0.05 * bold * bold * bold * sizePx, chipPx)) + 0.22 * exp(-chipPx / (0.03 * sizePx));
    c += ${glslVec3(ICE.web)} * webbed * step(${f(1 - ICE.webShare)}, chip.pair) * (0.12 + 0.75 * bold * bold + 0.3 * exp(-chip.joint * 9.0)) * mix(${f(SEAM.web)}, 1.15, bough) * open * detail;
  }
  c += mix(ROCK_LIT[m], ident, 0.7) * arris * (0.1 + 0.6 * max(lits.x, lits.y)) * ROCK_BEVEL[m] * (1.0 - 0.6 * dark) * (m == ${ROCK_MINERAL.crystal} ? 1.0 - 0.7 * wear : 1.0);

  // A seeded web of those edges burns: hairlines that swell to wide pools where the heat gathers.
  // Every edge inside a hot patch burns, so the light runs on from edge to edge and thins out at
  // the patch's rim, never a lone stick.
  float pool = smoothstep(0.60 - 0.5 * ROCK_BURN[m], 0.86 - 0.3 * ROCK_BURN[m], along + (m == ${ROCK_MINERAL.ice} ? 0.34 : 0.2) * wear + 0.35 * heat) * smoothstep(8.0, 34.0, sizePx) * open;
  for (bool fires = pool > 0.0 && !skinned && !matrix && !bite; fires; fires = false) {
    float widePx = ROCK_VEIN_WIDTH[m] * 3.4 / cells * (0.12 + 1.5 * pool * pool) * sizePx;
    float joint = exp(-chip.joint * chip.joint / 0.035) * (0.25 + 0.75 * bough);
    widePx *= mix(${f(SEAM.thread)}, ${f(SEAM.bough)}, bough) * (1.0 + 1.3 * joint);
    float drawn = max(widePx, 0.9);
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, chipPx)) * min(1.0, 0.3 + widePx / drawn);
    float spill = exp(-chipPx / (drawn * 1.6 + 0.045 * sizePx));
    float power = ROCK_VEIN[m] * smoothstep(0.0, 0.25, pool) * (0.25 + 0.95 * pool) * mix(${f(SEAM.faint)}, 1.0, bough) * (1.0 + 0.5 * wear + 0.6 * wearHeat);
    seam = max(seam, (mix(hot, m == ${ROCK_MINERAL.ice} ? vec3(0.9, 1.0, 1.06) : vec3(1.0, 0.78, 0.36) * max(hot, vec3(0.6)), core * core * (0.35 * pool + 0.5 * joint)) * 1.5 * core + hot * spill * 0.42 * pool) * power);
  }

  c *= 1.0 - ${f(L.damageDim)} * damage * (m == ${ROCK_MINERAL.rubble} ? 0.35 : m == ${ROCK_MINERAL.metal} ? 0.1 : m == ${ROCK_MINERAL.ice} ? 0.0 : m == ${ROCK_MINERAL.crystal} ? 0.7 : 1.0);

  // A rock's light sinks into its fissures as they open: its skin goes out, so its faces still read.
  hair *= calm * lines;
  seam *= mix(${f(PLAIN.seams)}, 1.0, calm);
  seam *= 1.0 - ${f(RIVEN.drain)} * smoothstep(0.3, 0.85, damage) * (1.0 - 0.6 * riven);
  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * cleft * lines * (m == ${ROCK_MINERAL.crystal} ? 0.5 * damage : 1.0);
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 0.8 * (1.0 - sliver) * exp(-(near.joint * near.joint + near.near * near.near) / 0.0016);
  // A crystal goes out as it breaks up, and gold shows its tears, not its edges.
  if (m == ${ROCK_MINERAL.crystal} || m == ${ROCK_MINERAL.metal}) { seam *= 1.0 - max(0.9 * wear, torn); }
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (near.dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L.hairFromPixels)}, ${f(L.hairFullPixels)}, sizePx);
  // What is molten between the plates lies in the bottom of a split: a white-hot heart, a red skin where
  // it meets the stone, crust adrift on it, and its light up the broken walls.
  for (bool molten = melt > 0.0; molten; molten = false) {
    float px = (melt - plates.edge) * sizePx * max(open, 0.2);
    float into = clamp(1.0 - plates.edge / melt, 0.0, 1.0);
    float pools = smoothstep(${f(MELT.thread)}, ${f(MELT.pool)}, melt);
    float crusted = smoothstep(0.1, 0.55, skin.deep + 0.9 * (mottle - 0.5) + 0.25 * (0.5 - into)) * pools;
    vec3 fire = mix(${glslVec3(MELT.crust)}, ${glslVec3(MELT.hot)}, smoothstep(0.0, 0.4, into + 0.25 * pools));
    fire = mix(fire, ${glslVec3(MELT.heart)}, into * into * (0.35 + 0.65 * pools));
    fire *= mix(1.0, 0.16, crusted) * (0.8 + 0.5 * heat);
    c *= 1.0 - 0.72 * walls;
    c += ${glslVec3(MELT.hot)} * walls * walls * (0.16 + 0.62 * pools) * (0.5 + 0.9 * skin.tone);
    c = mix(c, fire, clamp(px + 0.5, 0.0, 1.0) * inside * open * smoothstep(0.3, 0.9, melt * sizePx * out3.z));
  }
  c += (seam * bead + hot * hair * fine * (0.55 + 0.6 * lit)) * inside * (1.0 - 0.65 * dark);

  // Beaten gold is bruised in patches, to a deep bronze, and all of it dulls toward the end: its fire then tells.
  if (m == ${ROCK_MINERAL.metal}) { c *= mix(vec3(1.0), vec3(0.84, 0.72, 0.4), min(1.0, wear * 1.2) * (0.12 + 0.88 * step(0.66, chipTone))) * (1.0 - 0.5 * smoothstep(0.4, 0.85, damage)); }

  // Off the fissures the skin is crazed: hairlines between its chips, thinning out from the wound.
  float crazed = min(1.0, 1.6 * wear + heat) * max(1.0 - smoothstep(0.3, 1.3, chipPx), 0.6 - 0.6 * smoothstep(0.1, 0.9, fineEdge)) * open * detail;
  if (m == ${ROCK_MINERAL.ice}) {
    // Ice frosts white beside a break, where it is full of air.
    float frost = min(1.0, 1.4 * wear) * clamp(0.6 * exp(-chip.edge * 6.0) + smoothstep(0.5, 0.8, 0.6 * mottle + 0.5 * chip.tone), 0.0, 1.0);
    c = mix(c, vec3(0.4, 0.78, 0.98) * (0.16 + 0.76 * lit + 0.3 * chip.tone * chip.tone), frost * 0.55);
    c += vec3(0.6, 0.95, 1.08) * crazed * mix(0.35, 1.0, bough) * (0.12 + 0.4 * lit);
  } else {
    c *= 1.0 - 0.6 * crazed;
    c += hot * crazed * (m == ${ROCK_MINERAL.rubble} ? 0.2 : 0.06) * (1.0 + wearHeat);
  }
  if (torn > 0.0) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.42, 0.86, length(body));
    float ember = rockNoise(flat2 * 6.0, seed + 51u);
    vec3 wall = c;
    if (skinned) {
      // Raw stone, or metal torn dark: its own broken skin, with fire in the cuts of it toward the bottom.
      float veins = smoothstep(0.0, 0.5, skin.deep + 0.7 * (ember - 0.5) + 0.3 * damage - 0.15) * depth * smoothstep(0.15, 0.7, damage);
      wall = c * (m == ${ROCK_MINERAL.metal} ? 0.6 : 0.75) + mix(${glslVec3(MELT.crust)}, ${glslVec3(MELT.hot)}, veins) * veins * ${f(L.biteGlow)} + ${glslVec3(MELT.heart)} * veins * veins * veins * 0.5;
    } else if (m == ${ROCK_MINERAL.ice}) {
      // Ice breaks like glass: ribs run out across the fresh face in arcs from one side of it.
      float ribs = 0.5 + 0.5 * sin(length(q - vec2(0.7, 0.5)) * 34.0 + 5.0 * rockNoise(q * 3.0, seed + 71u));
      wall = c * (0.55 + 0.4 * ribs) + ROCK_DEEP[m] * 0.4 + hot * depth * (0.1 + 0.3 * ember) + hot * ribs * ribs * 0.12 * lit;
    } else if (m == ${ROCK_MINERAL.crystal}) {
      // The stubs of snapped prisms, some catching light, with black gaps between them.
      float stub = smoothstep(0.3, 0.95, chipTone);
      wall = (ROCK_DEEP[m] * (0.2 + 0.9 * stub) + c * (0.08 + 0.5 * stub * stub)) * mix(0.3, 1.0, smoothstep(0.4, 2.2, chipPx)) + hot * depth * ember * 0.22;
    }
    c = mix(c, wall, torn);
  }
  if (m == ${ROCK_MINERAL.metal}) { c += vec3(1.1, 0.52, 0.05) * wearHeat * (1.0 - 0.96 * failing) * (0.35 + 0.65 * mottle) * (0.5 + 0.5 * chipTone); }
  // The crystal's root: light at the heart of the cluster.
  c += hot * glow * exp(-r * r / 0.09) * (0.3 + 0.45 * mottle) * (1.0 - 0.8 * dark) * (1.0 - 0.85 * damage);

  // The rim: the edge of the mass catches the key, wide and hot there, gone on the far side.
  vec2 o = p / max(r, 1e-4);
  float toKey = smoothstep(0.05, 0.95, dot(o, normalize(KEY_LIGHT.xy)));
  float fromRim = max(at.rim, 0.0);
  float wide = (0.03 + 0.1 * toKey) * (0.55 + 0.9 * along);
  float line = exp(-fromRim / wide) * rockFades(fromRim) * (0.35 + 0.65 * smoothstep(0.1, 0.9, facing + 0.35 * chipTone));
  float lip = (1.0 - smoothstep(0.6, 1.7, fromRim * sizePx)) * 0.8;
  // Ice breaks its rim up: bright runs, ragged, with gaps between them.
  if (m == ${ROCK_MINERAL.ice}) {
    float ragged = mix(0.7, smoothstep(0.34, 0.62, rockNoise(flat2 * 5.0 + 41.0, seed + 81u)), smoothstep(16.0, 40.0, sizePx));
    line *= 0.35 + 0.75 * ragged;
    lip *= 0.3 + 0.9 * ragged;
  }
  vec3 blazing = mix(ident, hot, 0.35) * ROCK_RIM[m] * toKey * (line + lip) * (1.0 - 0.6 * dark);
  if (m == ${ROCK_MINERAL.ice}) { blazing += vec3(0.62, 0.72, 0.7) * toKey * lip; }
  c += blazing * 0.8;
  // A small piece of ice would sink into a blue floor: its whole outline catches the light.
  if (m == ${ROCK_MINERAL.ice}) { c += vec3(0.62, 0.95, 1.0) * lip * (1.0 - 0.6 * toKey) * mix(1.15, 0.6, smoothstep(26.0, 60.0, sizePx)); }
  // Opposite it, a thin cool rim of sky and a breath of the light the floor throws back.
  float toFloor = smoothstep(0.1, 0.9, dot(o, RIM_DIRECTION));
  float edge = 1.0 - smoothstep(0.7, 2.1 + 0.012 * sizePx, fromRim * sizePx);
  // Gold gives back its own bronze there: a pale line round it reads as a sticker's border.
  vec3 sky = m == ${ROCK_MINERAL.metal} ? ${glslVec3(GOLD.skyRim)} : mix(${glslVec3(COOL_RIM)}, ident, 0.3);
  c += toFloor * (sky * edge * (0.5 + 0.4 * chipTone) + hot * exp(-fromRim / 0.06) * rockFades(fromRim) * (m == ${ROCK_MINERAL.rubble} ? mix(0.6, 0.3, smoothstep(40.0, 110.0, sizePx)) : 0.2) * (1.0 - 0.6 * dark));

  // A hot piece burns along its outline, most where its rim already does.
  c += mix(hot, vec3(1.0), 0.15) * wearHeat * (1.0 - failing) * (0.12 + 0.7 * toKey) * exp(-fromRim * sizePx / (1.2 + 0.03 * sizePx)) * rockFades(fromRim);

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  // The hot edge and the pooled seams do go past it: they are what glows.
  c += (blazing * line * 0.7 + seam * smoothstep(0.7, 1.6, max(seam.r, seam.b)) * 0.55) * (1.0 - 0.5 * damage);
  c *= 1.0 + (m == ${ROCK_MINERAL.crystal} ? 0.0 : 0.4) * (1.0 - smoothstep(13.0, 34.0, sizePx));
  if (rift.open > 0.0) {
    // A fissure: two raw walls going down into shade, and the light at the heart of the rock past
    // them. A breath of it comes up over the lip; the faces beside it keep their own light and dark.
    vec3 light = ROCK_DEPTH[m];
    float ember = rockNoise(flat2 * 8.0, seed + 311u);
    float power = (0.6 + 0.4 * damage) * (1.0 + 0.9 * max(wearHeat, 0.0)) * (m == ${ROCK_MINERAL.crystal} ? 1.5 : 1.0);
    // On a face seen nearly edge-on it is squeezed thin, and goes before it would break into dots.
    float broad = sizePx * max(out3.z, 0.04);
    float ajar = min(1.0, 0.2 * open + rift.thick * broad);
    float down = rift.deep;
    vec3 raw = normalize(g_turn * rift.wall + 0.5 * vec3(ember - 0.5, mottle - 0.5, 0.35));
    vec3 cut = (rockFace(raw, chip.tone, m) * 0.7 + ROCK_DEEP[m] * 0.4) * exp(-down * ${f(RIVEN.gloom)}) * (skinned ? ${f(RIVEN.walls)} : 1.0);
    float under = smoothstep(${f(RIVEN.from)}, ${f(RIVEN.full)}, down);
    if (skinned) {
      // Black broken walls down to fire: a white-hot heart that fills more of it at each stage.
      float into = clamp(rift.gap / max(rift.thick, 1e-3), 0.0, 1.0) + 0.45 * (ember - 0.5);
      float filled = mix(${f(RIVEN.core[0])}, ${f(RIVEN.core[1])}, smoothstep(0.2, 0.8, damage)) * (0.35 + 1.1 * rockNoise(vec2(rift.along * 3.4, float(rift.slab) + 0.5), seed + 317u));
      float fire = smoothstep(1.0 - filled, 1.35 - 0.4 * filled, into);
      cut += (mix(${glslVec3(MELT.crust)}, ${glslVec3(MELT.hot)}, smoothstep(0.05, 0.4, fire)) + ${glslVec3(MELT.heart)} * fire * fire * 0.9) * smoothstep(0.0, 0.25, fire) * min(power, 1.3) * smoothstep(0.25, 0.9, rift.thick * broad);
    } else {
      cut += mix(hot * 0.5, light * (1.0 + 0.7 * ember), under) * power * under;
    }
    // A crack in clear crystal is a sheet of light, white along its middle.
    if (m == ${ROCK_MINERAL.crystal}) {
      float sheet = smoothstep(0.0, 0.5, rift.gap / max(rift.thick, 1e-3));
      cut = mix(cut, mix(hot * 0.55, ${glslVec3(CRYSTAL.glint)}, sheet * sheet * (0.5 + 0.8 * ember)), 0.25 + 0.75 * sheet);
    }
    c += light * power * 0.5 * rift.open * ajar * exp(min(rift.gap, 0.0) / ${f(RIVEN.spill)}) * (0.3 + 0.7 * chip.tone);
    float parted = clamp(rift.gap * broad + 0.5, 0.0, 1.0) * ajar;
    c = mix(c, cut, parted);
  }
  if (scorch > 0.0) { c += rockCrack(m, eye.xy, hit.xy, front, sizePx, seed, shade, chipTone, chipPx, r, hot) * (1.0 - 0.5 * damage) * (1.0 - torn); }
  if (scorch < 0.0) {
    // The dent of a knock: its bottom crushed to pale powder in a dark ragged ring, hot only at first.
    vec3 pit = eye - hit;
    float far = length(pit) * (0.45 + 1.1 * rockNoise(flat2 * 7.0, seed + 91u) + 0.35 * chip.tone) / ${f(L.scarReach)};
    float powder = rockNoise(flat2 * 26.0, seed + 92u);
    vec3 crushed = mix(ident, ROCK_LIT[m], 0.6) * (0.55 + 0.5 * lit) * (0.45 + 0.6 * smoothstep(0.25, 0.75, powder));
    c *= 1.0 + scorch * 0.55 * (1.0 - smoothstep(0.5, 1.0, far));
    c = mix(c, crushed, min(0.8, -scorch) * (1.0 - smoothstep(0.3, 0.7, far)) * smoothstep(0.3, 0.55, powder + 0.25 * exp(-chip.edge * 8.0)));
    c += mix(hot, vec3(1.0, 0.9, 0.7), 0.3 * pow(-scorch, 12.0)) * pow(-scorch, 5.0) * ${f(L.scorchGain * 1.7)} * exp(-far * far * 1.6) * (0.45 + 0.55 * smoothstep(0.35, 0.65, 1.0 - powder));
  }
  if (scorch > 0.0) {
    vec3 pit = eye - hit;
    float far = dot(pit, pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-far / ${f(L.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.85) * scorch * scorch * ${f(L.scorchGain)} * exp(-far / ${f(L.scorchSize)});
  }
  vec3 thrown = rockBurstLight(burstLight(world, between, at.height * size), ROCK_LIT[m]) * (0.4 + 0.8 * shade) * ${f(L.burstGain)};
  vec3 contact = vec3(0.0);
  if (flash > 0.0) {
    // The blow's light rakes the faces turned toward it, and the contact burns.
    vec3 blaze = mix(${glslVec3(SHADING.flashColor)}, ROCK_LIT[m], 0.85);
    vec3 toward = vec3(hit.xy * ${f(L.spillOut)}, hit.z + ${f(L.spillHeight)}) - eye;
    float far = length(toward);
    float spill = max(dot(between, toward / far), 0.0) * exp(-far * far / ${f(L.spillReach * L.spillReach)});
    thrown += blaze * spill * ${f(L.spillGain)} * flash * (1.0 - 0.45 * damage) * (1.0 - 0.45 * lit) * (0.35 + 0.8 * shade);
    float wide = max(1.0, size / ${f(L.spotFullSize)});
    float near = dot(eye - hit, eye - hit) * wide * wide;
    contact = mix(blaze, vec3(1.0, 0.95, 0.86), 0.4) * flash * ${f(L.spotGain)} * (exp(-near / ${f(L.spotCore)}) + 0.35 * exp(-near / ${f(L.spotBloom)}));
  }
  // Thrown light fills a face up to its cap in its own hue; only the contact point burns white.
  // Dark stone, cracks and wounds take little of it, so a lit rock keeps its shape and its damage.
  float before = max(c.r, max(c.g, c.b));
  vec3 filled = c + thrown * (0.12 + 0.88 * smoothstep(0.0, 0.7, before)) * (1.0 - 0.7 * torn);
  float after = max(filled.r, max(filled.g, filled.b));
  float most = min(${f(L.thrownPeak)}, before * ${f(L.thrownLift)} + ${f(L.thrownFloor)});
  c = filled * min(1.0, max(before, most) / max(after, 1e-4)) + contact;
  // A hot spot round the blow: brightest where it landed, gone across the face, in the mineral's own
  // light. It lifts what is there, so every chip, crack and dent still shows in it.
  if (flash > 0.0) {
    float off = dot(eye - hit, eye - hit);
    float hotspot = exp(-off * ${f(1 / L.flashReach ** 2)}) * flash * (1.0 - 0.35 * damage);
    vec3 tint = mix(mix(ident, ROCK_LIT[m], 0.5), vec3(1.0), 0.25 + 0.5 * exp(-off * 14.0));
    c = c * (1.0 + 1.6 * hotspot) + tint * hotspot * ${f(L.flashGain)} * (0.25 + 0.95 * shade) * (0.4 + 0.6 * max(dot(between, normalize(hit + vec3(0.0, 0.0, 0.5))), 0.0));
  }
  c *= 1.0 + ${f(L.heatLift)} * wearHeat;
  // About to break, ice glows through and through: its facets keep their steps under that glow.
  if (m == ${ROCK_MINERAL.ice}) {
    float full = clamp(1.6 * damage - 0.5, 0.0, 0.85) * step(0.03, at.rim);
    float value = max(c.r, max(c.g, c.b));
    float step_ = 0.3 + 0.35 * lit + 0.85 * shade * shade;
    c = mix(c, c * min(1.0, step_ * 1.05 / max(value, 1e-3)) + 0.18 * c * smoothstep(0.9, 1.6, value), full * (1.0 - 0.8 * flash));
  }
  return vec4(c, cover);
}`;
