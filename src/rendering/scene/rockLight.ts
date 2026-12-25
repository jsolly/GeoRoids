/**
 * How a rock is lit. `rockFaceLight` gives one flat face its color: the
 * mineral's near-black where it turns from the key, its lit color where it
 * faces it, and for gold the sky it mirrors. `ROCK_FACE_GLSL` is the same
 * arithmetic, which the title stage's rocks use too. `ROCK_PIXEL_GLSL` is what
 * the WebGL2 rock shader lights every pixel with: the smaller facets each face
 * is chipped into (more of them on a bigger rock), the rounding of the whole
 * mass from the key to the far side, what each mineral is made of, the seams
 * that burn along real edges and pool where they meet, each mineral's own
 * damage, the hot rim toward the key, a hit's flash and the ripple of heat it
 * sends through the body, and light from bursts nearby. The Canvas 2D twin
 * paints the main terms with fills and strokes.
 */

import { ROCK_BITE_TAG, ROCK_MATRIX_TAG } from './rockBodies';
import { SEAM_REACH } from './rockCells';
import { ROCK_EDGE_GLSL } from './rockForms';
import { ROCK_LIGHT, ROCK_MINERAL, rockSurface } from './rockMinerals';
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
  gold: [1.02, 0.58, 0.08] as Rgb,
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
  shadow: 0.3,
  sparkColor: [1, 0.93, 0.76] as Rgb,
  spark: 1.7,
  /** Its thin rim on the side away from the key. */
  skyRim: [0.3, 0.15, 0.03] as Rgb,
} as const;
/**
 * A rock about to go: how wide its gaps stand open (radii), wider or narrower by mineral, and the
 * light in them where it is gold: molten metal, yellow, so it is never taken for burning rubble;
 * `root` is how far a crystal's heart lights it, in radii squared.
 */
const FAIL = {
  gap: 0.034,
  metal: 0.8,
  crystal: 0.5,
  root: 0.2,
  molten: [1.5, 0.86, 0.16] as Rgb,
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
  const share = surface.veinShare * (valley ? 2.4 : 1) + ROCK_LIGHT.veinDamage * wear;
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

/** How wide a solid stage rock's rim lies over its facets, and how much its core lights them. */
const SOLID = { rim: 0.8, rimPower: 2.4, core: 0.16 } as const;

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
  const side = smooth(-0.35, 0.75, normal[0] * RIM_DIRECTION[0] + normal[1] * RIM_DIRECTION[1]);
  const rim =
    surface.rim *
    (ROCK_LIGHT.rimFloor + (1 - ROCK_LIGHT.rimFloor) * side) *
    edge ** SOLID.rimPower *
    SOLID.rim;
  for (const c of CHANNELS) {
    out[c] += rim * surface.identity[c] + glow * SOLID.core * surface.veinColor[c];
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
  return rockFace(n, tone, m) + rim * ROCK_IDENTITY[m] + glow * ${f(SOLID.core)} * ROCK_VEIN_COLOR[m];
}`;

/**
 * Expects `ROCK_FACE_GLSL`, `ROCK_FORM_GLSL`, `ROCK_CRACK_GLSL` and
 * `BURST_LIGHT_GLSL`. `p` is a point of the view (unit radius), `sizePx` the
 * rock's radius in device pixels, `hit` where a blow landed (view axes),
 * `struck` the body direction of the first blow. Everything a face is made of is
 * laid out in body axes, so it rolls with the rock.
 */
export const ROCK_PIXEL_GLSL = `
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
// A pixel an edge crosses shows both its sides: how much of the far one, 'px' pixels from the edge.
float rockAcross(float px) {
  return clamp(0.5 - px, 0.0, 0.5);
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
vec4 rockPixel(int form, vec2 p, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec3 hit, float scorch, vec3 struck, vec2 world,
               float size) {
  // A third of the quad lies clear of the rock: there the map alone says so.
  if (rockDepth(form, p) * sizePx < -1.0) { return vec4(0.0); }
  RockHit at = rockShape(form, p);
  float cover = clamp(at.rim * sizePx + 0.5, 0.0, 1.0);
  if (cover <= 0.0) { return vec4(0.0); }
  // This point of the rock, in body axes. The edges round it are found before anything else is
  // worked out: a walk over many planes that holds little else runs far faster on a GPU.
  vec3 eye = vec3(p, at.height);
  vec3 body = eye * g_turn;
  float spread = rockFaultSpread(seed, body, damage, struck);
  float wear = damage * spread;
  float failing = smoothstep(${f(L.failFrom)}, ${f(L.failFull)}, damage);
  // The blow runs through the rock: a front that lights the seams and rocks the facets it passes.
  float ripple = 0.0;
  if (scorch > 0.0) {
    float behind = (length(eye - hit) - (1.0 - scorch) * 5.0) / 0.26;
    ripple = exp(-behind * behind) * scorch * scorch * (1.0 - 0.6 * damage);
    wearHeat += ripple * (m == ${ROCK_MINERAL.rubble} ? 0.35 : 0.6);
  }
  // Hot gold glows through and through; every other mineral in its seams.
  float heat = wearHeat * (m == ${ROCK_MINERAL.metal} ? 0.15 : 1.0 - 0.6 * failing);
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
  // Its face, in body axes: the way out, along the grain and across it.
  vec3 outward = normalize(rockOut(at.side));
  vec3 out3 = g_turn * outward;
  vec3 axis = rockRow(form, at.block).xyz;
  vec3 along3 = axis - outward * dot(axis, outward);
  if (dot(along3, along3) < 0.02) { along3 = cross(outward, vec3(outward.y, outward.z, outward.x) + 0.1); }
  along3 = normalize(along3);
  vec3 across3 = cross(outward, along3);
  vec2 q = vec2(dot(body, across3), dot(body, along3));
  vec3 viewAlong = g_turn * along3;
  vec3 viewAcross = g_turn * across3;
  vec2 flat2 = rockFlat(body);
  float mottle = rockNoise(flat2 * 2.7 + 31.0, seed);
  float along = rockNoise(flat2 * 3.1 + 5.0, seed + 21u);
  float cleft;
  float hair;
  vec3 seam;
  rockSeams(near, m, sizePx, along, wear, heat, cleft, hair, seam);
  // The big face breaks into smaller ones: more of them on a bigger rock, so its size shows as
  // detail. They run long along the grain of the block they are part of.
  float cells = ROCK_CHIPS[m] * clamp(0.62 + size / 75.0, 0.7, 2.0);
  vec2 cut = vec2(q.x, q.y * ROCK_STRETCH[m]) * cells;
  RockChip chip = rockChip(cut + tone * 97.0, seed);
  // On hammered metal each is a dent, its floor curving up to a worn ridge on every side.
  vec4 dent = vec4(chip.tilt, chip.past.xy) * ROCK_CHIP_TILT[m] - chip.away * ROCK_DENT[m];
  vec3 lean = dent.x * viewAcross + dent.y * viewAlong;
  vec3 pastLean = dent.z * viewAcross + dent.w * viewAlong;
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
  // Chips on a face seen nearly edge-on are squeezed under a pixel: they would only sparkle.
  float open = smoothstep(0.08, 0.3, out3.z);
  for (bool close = sizePx > 24.0; close; close = false) {
    RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);
    // Chips crowd round the edges and joints; the middle of a face stays calmer.
    float worn = smoothstep(24.0, 48.0, sizePx) * mix(0.35, 1.0, smoothstep(0.42, 0.62, along));
    worn *= open;
    float tilt = ROCK_CHIP_TILT[m] * 0.42 * worn;
    vec4 nick = vec4(chipped.tilt, chipped.past.xy) * tilt - chipped.away * ROCK_DENT[m] * 0.6 * worn;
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
  float pitShade = 1.0;
  vec3 pits = vec3(0.0);
  for (bool pitted = ROCK_GRIT[m] > 0.4 && detail > 0.0 && !bite; pitted; pitted = false) {
    // Pits: one dish per cell, lit on its far lip and dark in its near one.
    vec2 pq = q * (2.4 + size * 0.022) + 7.0 + tone * 31.0;
    vec2 cell = floor(pq);
    uint id = uint(int(cell.x) + 64) * 157u + uint(int(cell.y) + 64);
    vec2 centre = 0.32 + 0.36 * vec2(rockHash(seed, 9000u + id), rockHash(seed, 9400u + id));
    float dish = 0.12 + 0.2 * rockHash(seed, 9800u + id);
    vec2 away = pq - cell - centre;
    float inside = 1.0 - smoothstep(dish * 0.72, dish, length(away));
    if (rockHash(seed, 10200u + id) < 0.55) {
      pits -= (away.x * viewAcross + away.y * viewAlong) / dish * inside * 0.8 * detail;
      pitShade = 1.0 - 0.35 * inside * detail;
    }
    float h0 = rockNoise(q * 9.0, seed + 3u);
    pits -= ((rockNoise(q * 9.0 + vec2(0.4, 0.0), seed + 3u) - h0) * viewAcross + (rockNoise(q * 9.0 + vec2(0.0, 0.4), seed + 3u) - h0) * viewAlong) * 0.7 * detail;
  }
  // Blows leave gold beaten: round dents of every size, more of them the worse it is hurt.
  for (bool beaten = m == ${ROCK_MINERAL.metal} && wear > 0.0 && !bite; beaten; beaten = false) {
    vec2 dq = q * 2.1 + 11.0 + tone * 17.0;
    vec2 dc = floor(dq);
    uint did = uint(int(dc.x) + 64) * 211u + uint(int(dc.y) + 64);
    float bowl = 0.2 + 0.2 * rockHash(seed, 14800u + did);
    vec2 dd = dq - dc - 0.5 - (0.5 - bowl) * (2.0 * vec2(rockHash(seed, 14000u + did), rockHash(seed, 14400u + did)) - 1.0);
    float sunk = length(dd) / bowl;
    float inner = (1.0 - smoothstep(0.86, 1.0, sunk)) * step(rockHash(seed, 15200u + did), 0.35 + wear);
    pits -= (dd.x * viewAcross + dd.y * viewAlong) / bowl * inner * 1.15 * detail;
    pitShade *= 1.0 - inner * (0.12 + 0.3 * sunk * sunk) * detail;
  }
  pits += normalize(eye - hit + 1e-4) * ripple * 0.5;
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
  vec3 past = normalize(face ? normalize(g_turn * rockOut(near.beyond)) + pits : out3 + pastLean + (nearest == fineEdge ? vec3(0.0) : fineLean) + pits);
  float shade = fract(tone + chip.tone * 0.62 + fineTone * 0.25);
  float pastShade = fract(pastTone + pastChip * 0.62 + pastFine * 0.25);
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
  c *= pitShade * (1.0 - ${f(FOOT_SHADE)} + ${f(FOOT_SHADE)} * smoothstep(-0.05, 0.42, at.height));

  // Gold mirrors: left alone it is bright all over, like foil. The mass has a dark side of its own,
  // deepest on a small nugget, and the one hard glint sits where the light does.
  for (bool nugget = m == ${ROCK_MINERAL.metal}; nugget; nugget = false) {
    float mass = dot(vec3(p, sqrt(max(1.0 - r * r, 0.0))), KEY_LIGHT);
    float small = 1.0 - smoothstep(40.0, 130.0, sizePx);
    c *= mix(${f(GOLD.shadow)} * (1.0 - 0.55 * small), 1.0 + 0.12 * small, smoothstep(-0.25, 0.72 + 0.14 * small, mass));
    vec2 off = p - HALF_VECTOR.xy * 1.15;
    c += ${glslVec3(GOLD.sparkColor)} * ${f(GOLD.spark)} * smoothstep(0.93, 0.995, dot(normalize(out3 + lean * 0.7), HALF_VECTOR)) * exp(-dot(off, off) / 0.045) * open;
  }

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
    c = mix(c, ${glslVec3(ICE.heart)} + c * (0.12 + 0.4 * lit), heart);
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
    // Light climbs each prism from the root; bands of it bend at the faces and slide as they turn.
    vec3 sunk = (eye + vec3(-n.xy * 0.7, -1.0) * 0.22) * g_turn;
    float up = dot(body, axis);
    float climb = exp(-dot(body, body) / 0.34);
    float heart = exp(-r * r / 0.26);
    float fold = dot(sunk, along3) * 4.2 + dot(sunk, across3) * (2.0 + 3.0 * tone) + chipTone * 1.7;
    float bands = smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(fold * 3.1416)) * (1.0 - dark);
    float cool = 0.5 + 0.5 * sin(fold * 1.7 + 1.3);
    vec3 bent = mix(vec3(0.95, 0.42, 1.0), vec3(0.42, 0.52, 1.2), cool);
    float alive = 1.0 - 0.85 * smoothstep(0.1, 0.9, wear);
    c += hot * (climb * (0.16 + 0.42 * chipTone) + heart * 0.16) * (1.0 - 0.6 * lit) * (1.0 - 0.9 * dark) * alive;
    c += bent * bands * (0.14 + 0.36 * climb) * (1.0 - 0.55 * lit) * detail * alive;
    // The points are clear: they take light from every side.
    c += mix(hot, vec3(1.0), 0.12) * smoothstep(0.72, 1.0, up) * (0.14 + 0.16 * lit) * (1.0 - dark);
    vec2 dq = vec2(dot(sunk, across3), dot(sunk, along3)) * 7.0;
    vec2 dc = floor(dq);
    uint did = uint(int(dc.x) + 64) * 181u + uint(int(dc.y) + 64);
    vec2 dp = dq - dc - 0.2 - 0.6 * vec2(rockHash(seed, 12000u + did), rockHash(seed, 12600u + did));
    float spark = step(0.8, rockHash(seed, 13200u + did)) * exp(-dot(dp, dp) / 0.02);
    c += mix(hot, vec3(1.0), 0.4) * spark * (0.4 + 0.9 * climb) * detail * open * (1.0 - dark) * alive;
    // The root is crusted with small points: each stands in the light or in its neighbour's shade.
    float point = fract(fineTone * 3.7 + chipTone * 2.3);
    vec3 druse = ROCK_LIT[m] * (0.1 + 0.42 * chipTone) * (0.45 + 0.75 * lit) + mix(hot, vec3(1.0), 0.3) * smoothstep(0.7, 1.0, point) * (0.25 + 0.6 * lit);
    c = mix(c, (c * 0.6 + druse) * (0.45 + 0.75 * point), dark * detail * (0.35 + 0.65 * alive));
  }
  for (bool gritty = ROCK_GRIT[m] > 0.0; gritty; gritty = false) {
    float dust = clamp(sizePx / ${f(L.gritPixels)}, 4.0, 72.0);
    c *= 1.0 - ROCK_GRIT[m] * (0.6 * rockNoise(q * dust, seed) + 0.4 * mottle - 0.12);
    // The core the boulders lie on still burns: dull coals, brightest where they part.
    float coals = smoothstep(0.35, 0.8, rockNoise(flat2 * 7.0, seed + 51u) * 0.7 + 0.5 * along);
    c += hot * dark * (0.06 + 0.75 * coals) * (m == ${ROCK_MINERAL.rubble} ? 0.16 + 1.5 * wear : 0.6 + 0.8 * wear + wearHeat);
  }

  // Chipped edges: a facet turned to the light shows a bright bevel; one turned away, a dark crease.
  float bevel = open * (1.0 - smoothstep(0.35, 1.3, chipPx)) * smoothstep(12.0, 26.0, sizePx);
  float hairs = open * (1.0 - smoothstep(0.2, 0.9, fineEdge)) * (ROCK_DENT[m] > 0.0 ? 0.15 : 0.4);
  float ridge = max(bevel, hairs) * (m == ${ROCK_MINERAL.metal} ? smoothstep(24.0, 90.0, sizePx) : m == ${ROCK_MINERAL.ice} ? 0.65 : 1.0) * (m == ${ROCK_MINERAL.crystal} ? 1.0 - 0.7 * wear : 1.0);
  c = mix(c, c * 0.6, ridge * (1.0 - lit) * 0.6);
  c += mix(ROCK_LIT[m], ident, 0.6) * ridge * lit * (0.22 + 0.5 * chip.pair) * ROCK_BEVEL[m];
  // The real edges of its blocks are worn bright where either side is lit: the form reads first.
  float arris = (1.0 - smoothstep(0.5, 1.8, near.ridge * sizePx)) * smoothstep(10.0, 22.0, sizePx) * (1.0 - 0.7 * torn);
  // Ice shows its web before its slabs: their long straight edges come and go, and one squeezed
  // thinner than a pixel stays dark, or it would break into dots.
  if (m == ${ROCK_MINERAL.ice}) {
    float broken = mix(${f(ICE.straight)}, 1.0, smoothstep(0.45, 0.7, rockNoise(flat2 * 6.5 + 23.0, seed + 85u))) * (1.0 - sliver);
    arris *= broken;
    seam *= broken;
    hair *= broken;
    float bold = rockNoise(flat2 * 4.3 + 57.0, seed + 86u);
    float webbed = (1.0 - smoothstep(0.25, 0.7 + 1.1 * bold, chipPx)) + 0.22 * exp(-chipPx / (0.03 * sizePx));
    c += ${glslVec3(ICE.web)} * webbed * step(chip.pair, ${f(ICE.webShare)}) * (0.12 + 0.75 * bold * bold + 0.3 * exp(-chip.joint * 9.0)) * open * detail;
  }
  c += mix(ROCK_LIT[m], ident, 0.7) * arris * (0.1 + 0.6 * max(lits.x, lits.y)) * ROCK_BEVEL[m] * (1.0 - 0.6 * dark) * (m == ${ROCK_MINERAL.crystal} ? 1.0 - 0.7 * wear : 1.0);

  // A seeded web of those edges burns: hairlines that swell to wide pools where the heat gathers.
  // Every edge inside a hot patch burns, so the light runs on from edge to edge and thins out at
  // the patch's rim, never a lone stick.
  float pool = smoothstep(0.60 - 0.5 * ROCK_BURN[m], 0.86 - 0.3 * ROCK_BURN[m], along + (m == ${ROCK_MINERAL.metal} ? 0.08 : m == ${ROCK_MINERAL.ice} ? 0.34 : m == ${ROCK_MINERAL.rubble} ? 0.66 : 0.2) * wear + 0.35 * heat) * smoothstep(8.0, 34.0, sizePx) * open;
  for (bool fires = pool > 0.0 && ROCK_BURN[m] + wear + wearHeat > 0.0 && !matrix && !bite; fires; fires = false) {
    float widePx = ROCK_VEIN_WIDTH[m] * 3.4 / cells * (0.12 + 1.5 * pool * pool) * sizePx;
    float joint = exp(-chip.joint * chip.joint / 0.035);
    widePx *= 1.0 + 1.3 * joint;
    float drawn = max(widePx, 0.9);
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, chipPx)) * min(1.0, 0.3 + widePx / drawn);
    float spill = exp(-chipPx / (drawn * 1.6 + 0.045 * sizePx));
    float power = ROCK_VEIN[m] * smoothstep(0.0, 0.25, pool) * (0.25 + 0.95 * pool) * (0.45 + 0.55 * step(chip.pair, 0.55)) * (1.0 + 0.5 * wear + 0.6 * wearHeat);
    seam = max(seam, (mix(hot, m == ${ROCK_MINERAL.ice} ? vec3(0.9, 1.0, 1.06) : vec3(1.0, 0.78, 0.36) * max(hot, vec3(0.6)), core * core * (0.35 * pool + 0.5 * joint) * (m == ${ROCK_MINERAL.rubble} ? 0.3 : 1.0)) * 1.5 * core + hot * spill * 0.42 * pool) * power);
  }

  c *= 1.0 - ${f(L.damageDim)} * damage * (m == ${ROCK_MINERAL.rubble} ? 1.5 : m == ${ROCK_MINERAL.metal} ? 0.1 : m == ${ROCK_MINERAL.ice} ? 0.0 : m == ${ROCK_MINERAL.crystal} ? 1.7 : 1.0);

  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * cleft;
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 0.8 * (1.0 - sliver) * exp(-(near.joint * near.joint + near.near * near.near) / 0.0016);
  // A crystal goes out as it breaks up, and gold shows its tears, not its edges.
  if (m == ${ROCK_MINERAL.crystal} || m == ${ROCK_MINERAL.metal}) { seam *= 1.0 - max(0.9 * wear, torn); }
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (near.dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L.hairFromPixels)}, ${f(L.hairFullPixels)}, sizePx);
  c += (seam * bead + hot * hair * fine * (0.55 + 0.6 * lit)) * inside * (1.0 - 0.65 * dark);

  // Beaten gold is bruised in patches, to a deep bronze: the rest keeps its shine, so it stays gold.
  if (m == ${ROCK_MINERAL.metal}) { c *= mix(vec3(1.0), vec3(0.84, 0.72, 0.4), min(1.0, wear * 1.2) * (0.12 + 0.88 * step(0.66, chipTone))); }

  for (bool worn = wear > 0.0 || wearHeat > 0.0; worn; worn = false) {
    // Cracks tear through the rock from the struck side, ragged, widest near it. What shows in
    // them is the mineral's own: molten rock, white crazed ice, dark rents in torn metal, black gaps.
    vec2 rag = vec2(rockNoise(flat2 * 7.0, seed + 41u), rockNoise(flat2 * 7.0 + 19.0, seed + 42u)) - 0.5;
    vec2 crack = rockCrack(flat2 + rag * 0.1, seed);
    float gash = clamp(wear * (m == ${ROCK_MINERAL.metal} ? 2.1 : 1.5) + heat, 0.0, 1.0);
    if (m == ${ROCK_MINERAL.ice}) {
      // Ice goes white as it fails: a fine web crazes it, frost spreads off every crack, and light
      // leaks up out of its heart. The worse it is hurt, the brighter it stands off the floor.
      float crazed = max(1.0 - smoothstep(0.2, 1.4, chipPx), (1.0 - smoothstep(0.1, 1.0, fineEdge)) * 0.7);
      float frost = gash * clamp(0.75 * exp(-chip.edge * 6.0) + smoothstep(0.6, 0.85, 0.6 * mottle + 0.5 * chip.tone), 0.0, 1.0);
      c += vec3(0.05, 0.3, 0.46) * gash * gash * exp(-r * r / 0.4) * (0.5 + 0.9 * chip.tone);
      c = mix(c, vec3(0.4, 0.78, 0.98) * (0.2 + 0.72 * lit + 0.4 * chip.tone * chip.tone), frost * 0.6);
      c += vec3(0.6, 0.95, 1.08) * crazed * gash * (0.24 + 0.36 * lit + 0.3 * frost);
    }
    if (crack.y < ROCK_CRACK_SHARE[m]) {
      // On a face that runs along the fractures they would only draw stripes.
      bool rent = m == ${ROCK_MINERAL.metal};
      float square = abs(dot(outward, ROCK_THROUGH));
      float gape = gash * smoothstep(0.3, 0.7, along + (rent ? 0.6 : 0.3) * wear + 0.4 * heat) * (rent ? smoothstep(0.34, 0.56, square) : smoothstep(0.14, 0.42, square));
      bool gap = m == ${ROCK_MINERAL.crystal};
      float widthPx = ROCK_CRACK_WIDTH[m] * (0.15 + 0.85 * gape) * (1.0 + 0.5 * failing) * sizePx;
      float drawn = max(widthPx, 1.0);
      float d = crack.x * sizePx;
      float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.6, d)) * min(1.0, widthPx + 0.25);
      float lip = exp(-d * d / (drawn * drawn * 5.0));
      // Just outside the crack: the edge it was torn along.
      float torn = smoothstep(drawn * 0.5, drawn * 0.5 + 0.8, d) * (1.0 - smoothstep(drawn * 0.5 + 0.8, drawn * 0.7 + 2.2, d));
      if (rent) {
        // Metal tears: a black rent, white-hot in patches along its lips. Nothing burns inside it:
        // lines within lines read as wood grain. The heat of a dying nugget is in its wound.
        float patches = smoothstep(0.38, 0.6, wear) * smoothstep(0.5, 0.62, rockNoise(flat2 * 4.4, seed + 43u)) * smoothstep(0.5, 0.7, square);
        c *= 1.0 - 0.6 * lip * gape;
        c = mix(c, vec3(0.03, 0.012, 0.002), core * min(1.0, gape * 1.8));
        c += (ROCK_LIT[m] * 0.3 * lit + vec3(1.7, 1.15, 0.5) * patches) * torn * gape;
      } else if (gap) {
        // Crystal goes dark where it parts: a black gap with one thin cold edge.
        c *= 1.0 - 0.6 * lip * gape;
        c = mix(c, ROCK_DEEP[m] * 0.12, core * min(1.0, gape * 1.7));
        c += hot * torn * gape * (0.16 + 0.3 * lit + 1.2 * wearHeat);
      } else {
        c *= 1.0 - 0.75 * lip * gape;
        c += hot * ${f(L.crackGain)} * (1.0 + 0.9 * wearHeat) * gape * (core + 0.3 * lip) * inside;
      }
    }
  }
  if (torn > 0.0) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.42, 0.86, length(body));
    float ember = rockNoise(flat2 * 6.0, seed + 51u);
    vec3 wall = ROCK_DEEP[m] * 0.8 + c * 0.35 + hot * ${f(L.biteGlow)} * depth * (0.25 + 0.9 * ember);
    if (m == ${ROCK_MINERAL.metal}) {
      // Fresh-torn gold, then a wound with the heart of the rock molten in it.
      float molten = smoothstep(0.35, 0.72, damage) * (1.0 - smoothstep(0.44, 0.8, length(body) - 0.3 * (ember - 0.5))) * (0.35 + 0.8 * exp(-chip.edge * 9.0) + 0.3 * step(0.6, ember));
      wall = min(c, vec3(1.0)) * mix(0.5, 0.2, smoothstep(0.3, 0.8, damage)) + ROCK_DEEP[m] * 0.5 * ember + mix(vec3(0.8, 0.24, 0.0), vec3(1.7, 1.05, 0.34), molten * molten * smoothstep(0.3, 0.7, ember)) * molten * 1.3;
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
  if (m == ${ROCK_MINERAL.metal}) { c += vec3(1.1, 0.52, 0.05) * wearHeat * (0.35 + 0.65 * mottle) * (0.5 + 0.5 * chipTone); }
  // About to go: it comes apart along its facets. The skin goes dull, wide gaps open all over it on
  // the light inside, and that light beats.
  if (failing > 0.0) {
    float away = chipPx / sizePx / (m == ${ROCK_MINERAL.metal} ? ${f(FAIL.metal)} : m == ${ROCK_MINERAL.crystal} ? ${f(FAIL.crystal)} : 1.0);
    float gapes = (1.0 - smoothstep(${f(FAIL.gap * 0.45)}, ${f(FAIL.gap)}, away - 0.012 * (mottle - 0.5))) * open;
    float through = 0.4 * exp(-away / ${f(FAIL.gap * 1.6)}) + 0.35 * exp(-r * r / 0.3) * chipTone * chipTone;
    vec3 within = m == ${ROCK_MINERAL.metal} ? ${glslVec3(FAIL.molten)} : mix(hot, vec3(1.0, 0.95, 0.85), m == ${ROCK_MINERAL.ice} ? 0.35 : 0.1);
    float dull = m == ${ROCK_MINERAL.metal} ? 0.42 : m == ${ROCK_MINERAL.ice} ? 0.0 : 0.3;
    c *= 1.0 - dull * failing;
    // Gold and crystal part along some of their edges only: they keep their plates and points.
    if (m == ${ROCK_MINERAL.metal} || m == ${ROCK_MINERAL.crystal}) { gapes *= step(chip.pair, 0.6); }
    c = mix(c, within * ((m == ${ROCK_MINERAL.ice} ? 0.9 : 0.3) + 1.7 * min(wearHeat, 0.7)), gapes * failing * inside * (1.0 - 0.6 * torn));
    c += within * failing * wearHeat * through * inside;
    // A cluster burns from its root: the stubs left standing are lit through, white at the heart.
    if (m == ${ROCK_MINERAL.crystal}) {
      float root = exp(-r * r / ${f(FAIL.root)});
      c += mix(hot, vec3(1.0, 0.9, 1.05), 0.6 * root) * failing * wearHeat * root * (0.25 + 1.5 * chipTone) * inside;
    }
  }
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
    lip *= 0.1 + 1.1 * ragged;
  }
  vec3 blazing = mix(ident, hot, 0.35) * ROCK_RIM[m] * toKey * (line + lip) * (1.0 - 0.6 * dark);
  c += blazing * 0.8;
  // A small piece of ice would sink into a blue floor: its whole outline catches the light.
  if (m == ${ROCK_MINERAL.ice}) { c += vec3(0.62, 0.95, 1.0) * lip * (1.0 - 0.6 * toKey) * mix(0.8, 0.4, smoothstep(26.0, 60.0, sizePx)); }
  // Opposite it, a thin cool rim of sky and a breath of the light the floor throws back.
  float toFloor = smoothstep(0.1, 0.9, dot(o, RIM_DIRECTION));
  float edge = 1.0 - smoothstep(0.7, 2.1 + 0.012 * sizePx, fromRim * sizePx);
  // Gold gives back its own bronze there: a pale line round it reads as a sticker's border.
  vec3 sky = m == ${ROCK_MINERAL.metal} ? ${glslVec3(GOLD.skyRim)} : mix(${glslVec3(COOL_RIM)}, ident, 0.3);
  c += toFloor * (sky * edge * (0.5 + 0.4 * chipTone) + hot * exp(-fromRim / 0.06) * rockFades(fromRim) * 0.2 * (1.0 - 0.6 * dark));

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  // The hot edge and the pooled seams do go past it: they are what glows.
  c += (blazing * line * 0.7 + seam * smoothstep(0.7, 1.6, max(seam.r, seam.b)) * 0.55) * (1.0 - 0.5 * damage);
  c *= 1.0 + 0.4 * (1.0 - smoothstep(13.0, 34.0, sizePx));
  if (scorch < 0.0) {
    // The dent of a knock: its bottom crushed to pale powder in a dark ragged ring, hot only at first.
    vec3 pit = eye - hit;
    float far = length(pit) * (0.45 + 1.1 * rockNoise(flat2 * 7.0, seed + 91u) + 0.35 * chip.tone) / ${f(L.scarReach)};
    float powder = rockNoise(flat2 * 26.0, seed + 92u);
    vec3 crushed = mix(ident, ROCK_LIT[m], 0.6) * (0.55 + 0.5 * lit) * (0.45 + 0.6 * smoothstep(0.25, 0.75, powder));
    c *= 1.0 + scorch * 0.55 * (1.0 - smoothstep(0.5, 1.0, far));
    c = mix(c, crushed, min(0.8, -scorch) * (1.0 - smoothstep(0.3, 0.7, far)) * smoothstep(0.3, 0.55, powder + 0.25 * exp(-chip.edge * 8.0)));
    c += hot * pow(-scorch, 9.0) * ${f(L.scorchGain)} * exp(-far * far * 2.0);
  }
  if (scorch > 0.0) {
    vec3 pit = eye - hit;
    float far = dot(pit, pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-far / ${f(L.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.85) * scorch * scorch * ${f(L.scorchGain)} * exp(-far / ${f(L.scorchSize)});
  }
  vec3 thrown = rockBurstLight(burstLight(world, between, at.height * size)) * mix(ROCK_LIT[m], vec3(1.0), 0.12) * (0.3 + 0.9 * shade) * ${f(L.burstGain)};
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
  return vec4(c, cover);
}`;
