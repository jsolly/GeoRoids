/**
 * How a rock is lit. `rockFaceLight` gives one flat face its color: the
 * mineral's near-black where it turns from the key, its lit color where it
 * faces it, hard mirror bands on metal. `ROCK_FACE_GLSL` is the same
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
/** Metal mirrors: the sky's bright band over the key, and a dimmer one opposite. */
const MIRROR = { from: 0.5, to: 0.62, low: 0.32, lowGain: 0.45, lowTo: 0.05 } as const;
/** A face low on the rock is this much darker than one at the crown. */
const FOOT_SHADE = 0.42;
/** The thin rim of sky along the edge that faces away from the key, in every mineral. */
const COOL_RIM: Readonly<Rgb> = [0.24, 0.42, 0.72];

function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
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
  const surface = rockSurface(mineral);
  const lambert = nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2];
  let band = smooth(surface.litFrom, surface.litTo, lambert);
  if (surface.mirror > 0) {
    const sky = 2 * nz * (nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1]) + (2 * nz * nz - 1) * KEY_LIGHT[2];
    const mirrored =
      smooth(MIRROR.from, MIRROR.to, sky) * 0.85 +
      smooth(MIRROR.low, MIRROR.lowTo, Math.abs(sky)) * MIRROR.lowGain;
    band += (Math.min(1, mirrored) - band) * surface.mirror;
  }
  band *= 1 + TONE_RANGE * (tone - 0.65);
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
vec3 rockFace(vec3 n, float tone, int m) {
  float band = smoothstep(ROCK_LIT_FROM[m], ROCK_LIT_TO[m], dot(n, KEY_LIGHT));
  if (ROCK_MIRROR[m] > 0.0) {
    float sky = dot(vec3(2.0 * n.z * n.xy, 2.0 * n.z * n.z - 1.0), KEY_LIGHT);
    float mirrored = smoothstep(${glslFloat(MIRROR.from)}, ${glslFloat(MIRROR.to)}, sky) * 0.85
      + (1.0 - smoothstep(${glslFloat(MIRROR.lowTo)}, ${glslFloat(MIRROR.low)}, abs(sky))) * ${glslFloat(MIRROR.lowGain)};
    band = mix(band, min(1.0, mirrored), ROCK_MIRROR[m]);
  }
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
 * rock's radius in device pixels, `hit` where a blow landed (view axes) and
 * `struckRow` the plane it landed on, `struck` the body direction of the first
 * blow. Everything a face is made of is laid out in body axes, so it rolls with
 * the rock.
 */
export const ROCK_PIXEL_GLSL = `
float rockNoise(vec2 q, uint seed) {
  vec2 i = floor(q);
  vec2 t = q - i;
  vec2 u = t * t * (3.0 - 2.0 * t);
  uint x = uint(int(i.x) + 4096);
  uint y = uint(int(i.y) + 4096);
  float a = rockHash(seed + x * 131u, y);
  float b = rockHash(seed + (x + 1u) * 131u, y);
  float c = rockHash(seed + x * 131u, y + 1u);
  float d = rockHash(seed + (x + 1u) * 131u, y + 1u);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Which way rockNoise rises at q, each way over a unit.
vec2 rockSlope(vec2 q, uint seed) {
  vec2 i = floor(q);
  vec2 t = q - i;
  vec2 u = t * t * (3.0 - 2.0 * t);
  vec2 rise = 6.0 * t * (1.0 - t);
  uint x = uint(int(i.x) + 4096);
  uint y = uint(int(i.y) + 4096);
  float a = rockHash(seed + x * 131u, y);
  float b = rockHash(seed + (x + 1u) * 131u, y);
  float c = rockHash(seed + x * 131u, y + 1u);
  float d = rockHash(seed + (x + 1u) * 131u, y + 1u);
  return rise * vec2(mix(b - a, d - c, u.y), mix(c - a, d - b, u.x));
}
// Small facets broken into a big face: one cell of a jittered mosaic, its tilt, its edges and joints.
struct RockChip {
  vec2 tilt;   // -1..1 each way
  float edge;  // distance to the nearest neighbour, in cells
  float joint; // distance to where three of them meet
  float tone;
  vec3 past;   // tilt and tone of that neighbour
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
  for (int j = 0; j < 9; j++) {
    vec2 c = cell + vec2(float(j - (j / 3) * 3 - 1), float(j / 3 - 1));
    int id = (int(c.x) + 512) * 1031 + (int(c.y) + 512);
    uint bits = facetHash(seed, uint(id));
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
  chip.pair = float(facetHash(seed + 99u, uint(min(a, b) * 977 + max(a, b))) & 65535u) / 65535.0;
  return chip;
}
// The edges round this pixel, gathered one by one in rockEdge. Only the nearest of each sort
// shows, so the walk keeps distances and rockSeams lights them once.
int g_mineral;
float g_sizePx;
float g_wear;
float g_heat;
float g_along;
float g_near;     // distance to the nearest edge
vec4 g_beyond;    // and the side past it
float g_joint;    // distance to the next nearest
bool g_dim;       // the nearest edge does not burn
float g_valley;   // distance to the nearest valley, ridge, burning seam and faint one
float g_ridge;
float g_burning;
float g_faint;
float g_cleft;    // darkness of the valleys
vec3 g_seam;      // light of the burning seams
float g_hair;     // light of the faint ones
bool g_crossed;   // an edge of any kind crosses the pixel lit last
void rockEdge(float d, float pair, float valley, vec4 beyond) {
  float share = ROCK_VEIN_SHARE[g_mineral] * (valley > 0.5 ? 2.4 : 1.0) + ${f(L.veinDamage)} * g_wear + g_heat;
  bool dim = pair >= share;
  if (valley > 0.5) { g_valley = min(g_valley, d); } else { g_ridge = min(g_ridge, d); }
  if (d < g_near) { g_joint = g_near; g_near = d; g_beyond = beyond; g_dim = dim; }
  else if (d < g_joint) { g_joint = d; }
  if (!dim) { g_burning = min(g_burning, d); }
  else if (pair < ROCK_HAIR_SHARE[g_mineral]) { g_faint = min(g_faint, d); }
}
// Light along an edge is gone by the distance the cells list edges to (SEAM_REACH).
float rockFades(float d) {
  return 1.0 - smoothstep(${f(SEAM_REACH * 0.45)}, ${f(SEAM_REACH)}, d);
}
void rockSeams() {
  int m = g_mineral;
  g_cleft = max(0.85 * exp(-g_valley * g_valley / (0.075 * 0.075)), 0.25 * exp(-g_ridge * g_ridge / (0.02 * 0.02)));
  g_hair = (1.0 - smoothstep(0.2, 1.1, g_faint * g_sizePx)) * ROCK_HAIRLINE[m] * smoothstep(0.3, 0.8, g_along);
  g_seam = vec3(0.0);
  // A loop run once at most: few edges burn, and a software renderer skips only loops.
  for (bool burning = g_burning < ${f(SEAM_REACH)}; burning; burning = false) {
    float px = g_burning * g_sizePx;
    float taper = smoothstep(0.26, 0.74, g_along + 0.35 * g_wear + 0.4 * g_heat);
    float widthPx = ROCK_VEIN_WIDTH[m] * (0.25 + 1.0 * taper) * (1.0 + 0.4 * g_wear) * g_sizePx;
    float drawn = max(widthPx, ${f(L.veinMinPixels)});
    float strength = ROCK_VEIN[m] * (1.0 + 0.3 * g_wear + ${f(L.heatVein)} * g_heat) * taper * min(1.0, 0.35 + 0.65 * widthPx / drawn);
    float core = 1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, px);
    float reach = drawn * ${f(L.veinGlow)};
    float bloom = exp(-px / (reach * 0.5)) * 0.4 * rockFades(g_burning);
    vec3 hot = ROCK_VEIN_COLOR[m];
    g_seam = (mix(hot, vec3(1.0), 0.1 * core) * 1.25 * core + hot * bloom) * strength;
  }
}
${ROCK_EDGE_GLSL}
vec4 rockPixel(int form, vec2 p, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec3 hit, int struckRow, float scorch, vec3 struck, vec2 world,
               float size) {
  RockHit at = rockShape(form, p);
  float cover = clamp(at.rim * sizePx + 0.5, 0.0, 1.0);
  g_crossed = abs(at.rim) * sizePx < 0.9;
  if (cover <= 0.0) { return vec4(0.0); }
  float tag = rockTag(at.side);
  bool bite = tag >= ${f(ROCK_BITE_TAG)};
  bool matrix = !bite && tag >= ${f(ROCK_MATRIX_TAG)};
  float tone = fract(tag);
  float r = min(length(p), 1.0);
  vec3 ident = ROCK_IDENTITY[m];
  vec3 hot = ROCK_VEIN_COLOR[m];
  float detail = smoothstep(9.0, 26.0, sizePx);
  // This point of the rock, in body axes, and its face: the way out, along the grain and across it.
  vec3 eye = vec3(p, at.height);
  vec3 body = eye * g_turn;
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
  float spread = rockFaultSpread(seed, body, damage, struck);
  float wear = damage * spread;
  // The blow runs through the rock: a front that lights the seams and rocks the facets it passes.
  float ripple = 0.0;
  if (scorch > 0.0) {
    float behind = (length(eye - hit) - (1.0 - scorch) * 5.0) / 0.26;
    ripple = exp(-behind * behind) * scorch * scorch;
    wearHeat += ripple * (m == ${ROCK_MINERAL.rubble} ? 0.35 : 0.6);
  }
  g_mineral = m;
  g_sizePx = sizePx;
  g_wear = wear;
  g_heat = wearHeat;
  g_along = along;
  g_near = 1e6;
  g_joint = 1e6;
  g_beyond = at.side;
  g_dim = false;
  g_valley = 1e6;
  g_ridge = 1e6;
  g_burning = 1e6;
  g_faint = 1e6;
  rockEdges(form, p, at);
  rockSeams();
  // The big face breaks into smaller ones: more of them on a bigger rock, so its size shows as
  // detail. They run long along the grain of the block they are part of.
  float cells = ROCK_CHIPS[m] * clamp(0.62 + size / 75.0, 0.7, 2.0);
  vec2 cut = vec2(q.x, q.y * ROCK_STRETCH[m]) * cells;
  RockChip chip = rockChip(cut + tone * 97.0, seed);
  vec3 lean = (chip.tilt.x * viewAcross + chip.tilt.y * viewAlong) * ROCK_CHIP_TILT[m];
  vec3 pastLean = (chip.past.x * viewAcross + chip.past.y * viewAlong) * ROCK_CHIP_TILT[m];
  float edgePx = g_near * sizePx;
  float chipPx = chip.edge / cells * sizePx;
  // What lies past the nearest edge, of a face or of a chip on it: its normal and its tones.
  bool face = edgePx < chipPx;
  float nearest = min(edgePx, chipPx);
  float beyondTag = rockTag(g_beyond);
  float pastTone = face ? fract(beyondTag) : tone;
  float pastChip = face ? chip.tone : chip.past.z;
  float fineEdge = 9.0;
  float fineTone = 0.5;
  float pastFine = 0.5;
  vec3 fineLean = vec3(0.0);
  for (bool close = sizePx > 24.0; close; close = false) {
    RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);
    // Chips crowd round the edges and joints; the middle of a face stays calmer.
    float worn = smoothstep(24.0, 48.0, sizePx) * mix(0.35, 1.0, smoothstep(0.42, 0.62, along));
    float tilt = ROCK_CHIP_TILT[m] * 0.42 * worn;
    fineLean = (chipped.tilt.x * viewAcross + chipped.tilt.y * viewAlong) * tilt;
    fineEdge = mix(9.0, chipped.edge / (cells * 2.7) * sizePx, step(0.35, worn));
    fineTone = mix(0.5, chipped.tone, worn);
    pastFine = fineTone;
    if (fineEdge < nearest) {
      nearest = fineEdge;
      face = false;
      pastLean = lean - fineLean + (chipped.past.x * viewAcross + chipped.past.y * viewAlong) * tilt;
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
    vec2 grain = rockSlope(q * 9.0, seed + 3u);
    pits -= (grain.x * viewAcross + grain.y * viewAlong) * 0.28 * detail;
  }
  pits += normalize(eye - hit + 1e-4) * ripple * 0.5;
  // The whole mass turns away toward its outline.
  pits += vec3(p, 0.0) * (0.1 + 0.35 * ROCK_DOME[m] * r * r);
  vec3 n = normalize(out3 + lean + fineLean + pits);
  // A pixel an edge crosses shows both sides of it: each is lit by itself, then the two mix. A
  // normal between them would catch light that neither does.
  // A face seen nearly edge-on is thinner than a pixel: most of the pixel is what lies past it.
  float sliver = 1.0 - clamp((g_near + g_joint) * sizePx, 0.0, 1.0);
  float beyond = max(rockAcross(nearest), sliver);
  g_crossed = g_crossed || edgePx < 0.65 || nearest < 0.5 || sliver > 0.3;
  // Chips on a face seen nearly edge-on are squeezed under a pixel: their edges would only sparkle.
  float open = smoothstep(0.08, 0.3, out3.z);
  float beyondFace = face ? beyond : 0.0;
  float torn = mix(float(bite), step(${f(ROCK_BITE_TAG)}, beyondTag), beyondFace);
  float dark = mix(float(matrix), step(${f(ROCK_MATRIX_TAG)}, beyondTag) - step(${f(ROCK_BITE_TAG)}, beyondTag), beyondFace);
  float shade = fract(tone + chip.tone * 0.62 + fineTone * 0.25);
  vec3 c = rockFace(n, shade, m);
  vec3 past = n;
  float pastShade = shade;
  // Only a worn edge's width from it does the far side show at all.
  for (bool near = nearest < 1.8 || beyond > 0.0; near; near = false) {
    past = normalize(face ? normalize(g_turn * rockOut(g_beyond)) + pits : out3 + pastLean + (nearest == fineEdge ? vec3(0.0) : fineLean) + pits);
    pastShade = fract(pastTone + pastChip * 0.62 + pastFine * 0.25);
    c = mix(c, rockFace(past, pastShade, m), beyond);
  }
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

  // One mass, not a plate: bright toward the key, falling away across it to the far side.
  float across = dot(p, normalize(KEY_LIGHT.xy));
  c *= 0.9 + 0.36 * across - 0.12 * r * r * (1.0 - smoothstep(-0.2, 0.6, across));

  // What each mineral holds inside it, seen through the face it lies under: it slides against
  // the face as the rock rolls.
  for (bool glass = m == ${ROCK_MINERAL.ice} && !bite; glass; glass = false) {
    // A web of old fractures, sheets of bubbles across the grain, and a cold bright heart.
    vec3 sunk = (eye + vec3(-n.xy * 0.4, -1.0) * 0.3) * g_turn;
    vec2 deep = vec2(dot(sunk, across3), dot(sunk, along3) * 0.45);
    RockChip web = rockChip(deep * cells * 1.4 + 23.0, seed + 31u);
    float webPx = web.edge / (cells * 1.4) * sizePx;
    float webTone = mix(web.tone, web.past.z, rockAcross(webPx));
    float thread = (1.0 - smoothstep(0.3, 1.5, webPx)) * step(web.pair, 0.5) * smoothstep(0.35, 0.65, mottle);
    float node = exp(-web.joint * web.joint / 0.02);
    float heart = exp(-dot(sunk, sunk) / 0.3);
    float sheet = dot(sunk, axis) * 5.0 + mottle * 1.6;
    float band = smoothstep(0.42, 0.5, abs(fract(sheet) - 0.5)) * step(0.45, rockHash(seed, 16000u + uint(int(floor(sheet + 0.5)) + 40)));
    c += hot * (heart * (0.12 + 0.34 * webTone) + band * 0.16 + thread * (0.4 + 1.6 * ripple) + node * 0.4 * heart) * (1.0 - 0.75 * lit) * detail;
    // Frost: a cloudy cap where the light falls, crazed at its edge.
    float frost = smoothstep(0.42, 0.75, mottle * 0.7 + 0.45 * fineTone * along + 0.35 * dot(n.xy, KEY_LIGHT.xy));
    c = mix(c, vec3(0.42, 0.9, 1.06) * (0.35 + 0.65 * lit), frost * 0.34 * detail);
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
    c += hot * (climb * (0.3 + 0.5 * chipTone) + heart * 0.22) * (1.0 - 0.5 * lit) * (1.0 - 0.9 * dark);
    c += bent * bands * (0.14 + 0.36 * climb) * (1.0 - 0.55 * lit) * detail;
    // The points are clear: they take light from every side.
    c += mix(hot, vec3(1.0), 0.12) * smoothstep(0.72, 1.0, up) * (0.14 + 0.16 * lit) * (1.0 - dark);
    vec2 dq = vec2(dot(sunk, across3), dot(sunk, along3)) * 7.0;
    vec2 dc = floor(dq);
    uint did = uint(int(dc.x) + 64) * 181u + uint(int(dc.y) + 64);
    vec2 dp = dq - dc - 0.2 - 0.6 * vec2(rockHash(seed, 12000u + did), rockHash(seed, 12600u + did));
    float spark = step(0.8, rockHash(seed, 13200u + did)) * exp(-dot(dp, dp) / 0.02);
    c += mix(hot, vec3(1.0), 0.4) * spark * (0.4 + 0.9 * climb) * detail * (1.0 - dark);
  }
  for (bool gold = m == ${ROCK_MINERAL.metal} && !bite; gold; gold = false) {
    // Polished faces mirror a banded sky: hard strips of light that slide across as the block turns.
    vec2 bandAt = vec2(dot(reflect(vec3(0.0, 0.0, -1.0), n).xy, normalize(KEY_LIGHT.xy)),
                       dot(reflect(vec3(0.0, 0.0, -1.0), past).xy, normalize(KEY_LIGHT.xy))) * 1.5
      + dot(p, vec2(0.55, -0.35)) + 0.35 * vec2(chip.tone, pastChip);
    vec2 strips = smoothstep(0.3, 0.38, bandAt) * (1.0 - smoothstep(0.72, 0.9, bandAt))
      + 0.55 * smoothstep(-0.62, -0.57, bandAt) * (1.0 - smoothstep(-0.46, -0.41, bandAt));
    float strip = mix(strips.x, strips.y, beyond);
    // Its far side mirrors the cold sky low on the horizon: one crisp steel-white strip, which
    // sweeps over the turned-away faces as they roll and keeps them metal, never brown.
    vec2 low = vec2(dot(n.xy, RIM_DIRECTION), dot(past.xy, RIM_DIRECTION)) + 0.22 * vec2(chip.tone, pastChip) - 0.4 * dot(p, vec2(0.45, 0.4));
    vec2 skies = smoothstep(0.42, 0.5, low) * (1.0 - smoothstep(0.62, 0.78, low));
    c += vec3(0.52, 0.56, 0.64) * mix(skies.x, skies.y, beyond) * (1.0 - lit) * (1.0 - 0.7 * dark) * 0.62;
    c = c * (0.8 + 0.2 * lit) + (ROCK_LIT[m] * 0.75 + vec3(0.16, 0.08, 0.05)) * strip * (0.35 + 0.75 * smoothstep(-0.7, 0.5, across));
    // Brushed and scored along the grain.
    vec2 brush = vec2(q.y * 2.0, q.x * clamp(sizePx * 0.6, 8.0, 60.0));
    float score = rockNoise(brush, seed + 61u);
    c *= 1.0 + (score - 0.5) * 0.4 * detail;
    c += ROCK_LIT[m] * smoothstep(0.78, 0.94, score) * 0.22 * detail * (0.25 + lit);
  }
  for (bool gritty = ROCK_GRIT[m] > 0.0; gritty; gritty = false) {
    float dust = clamp(sizePx / ${f(L.gritPixels)}, 4.0, 72.0);
    c *= 1.0 - ROCK_GRIT[m] * (0.6 * rockNoise(q * dust, seed) + 0.4 * mottle - 0.12);
    // The core the boulders lie on still burns: dull coals, brightest where they part.
    float coals = smoothstep(0.35, 0.8, rockNoise(flat2 * 7.0, seed + 51u) * 0.7 + 0.5 * along);
    c += hot * dark * (0.16 + 0.75 * coals) * (0.6 + 0.8 * wear + wearHeat);
  }

  // Glass is brightest in its shell and darkest where you look down through it.
  if (m == ${ROCK_MINERAL.ice}) {
    c *= mix(0.5, 1.05, smoothstep(0.1, 0.62, length(p - vec2(0.16, 0.2)) + 0.12 * (along - 0.5)));
  }

  // Chipped edges: a facet turned to the light shows a bright bevel; one turned away, a dark crease.
  float bevel = open * (1.0 - smoothstep(0.35, 1.3, chipPx)) * smoothstep(12.0, 26.0, sizePx);
  float hairs = open * (1.0 - smoothstep(0.2, 0.9, fineEdge)) * (ROCK_MIRROR[m] > 0.0 ? 0.15 : 0.4);
  float ridge = max(bevel, hairs);
  c = mix(c, c * 0.6, ridge * (1.0 - lit) * 0.6);
  c += mix(ROCK_LIT[m], ident, 0.6) * ridge * lit * (0.22 + 0.5 * chip.pair) * ROCK_BEVEL[m];
  // The real edges of its blocks are worn bright where either side is lit: the form reads first.
  float arris = (1.0 - smoothstep(0.5, 1.8, g_ridge * sizePx)) * smoothstep(10.0, 22.0, sizePx);
  c += mix(ROCK_LIT[m], ident, 0.7) * arris * (0.1 + 0.6 * max(lits.x, lits.y)) * ROCK_BEVEL[m] * (1.0 - 0.6 * dark);

  // A seeded web of those edges burns: hairlines that swell to wide pools where the heat gathers.
  // Every edge inside a hot patch burns, so the light runs on from edge to edge and thins out at
  // the patch's rim, never a lone stick.
  float pool = smoothstep(0.60 - 0.5 * ROCK_BURN[m], 0.86 - 0.3 * ROCK_BURN[m], along + (m == ${ROCK_MINERAL.metal} ? 0.08 : 0.2) * wear + 0.35 * wearHeat) * smoothstep(8.0, 34.0, sizePx) * open;
  for (bool fires = pool > 0.0 && ROCK_BURN[m] + wear + wearHeat > 0.0 && !matrix && !bite; fires; fires = false) {
    float widePx = ROCK_VEIN_WIDTH[m] * 3.4 / cells * (0.12 + 1.5 * pool * pool) * sizePx;
    float joint = exp(-chip.joint * chip.joint / 0.035);
    widePx *= 1.0 + 1.3 * joint;
    float drawn = max(widePx, 0.9);
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, chipPx)) * min(1.0, 0.3 + widePx / drawn);
    float spill = exp(-chipPx / (drawn * 1.6 + 0.045 * sizePx));
    float power = ROCK_VEIN[m] * smoothstep(0.0, 0.25, pool) * (0.25 + 0.95 * pool) * (0.45 + 0.55 * step(chip.pair, 0.55)) * (1.0 + 0.5 * wear + 0.6 * wearHeat);
    g_seam = max(g_seam, (mix(hot, vec3(1.0, 0.78, 0.36) * max(hot, vec3(0.6)), core * core * (0.35 * pool + 0.5 * joint) * (m == ${ROCK_MINERAL.rubble} ? 0.3 : 1.0)) * 1.5 * core + hot * spill * 0.42 * pool) * power);
  }

  c *= 1.0 - ${f(L.damageDim)} * damage * (m == ${ROCK_MINERAL.rubble} ? 1.5 : m == ${ROCK_MINERAL.metal} ? 0.35 : 1.0);

  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * g_cleft;
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 0.8 * (1.0 - sliver) * exp(-(g_joint * g_joint + g_near * g_near) / 0.0016);
  // On clear glass already full of light a seam only draws; it burns where the ice is dark.
  if (m == ${ROCK_MINERAL.ice}) { bead *= 1.0 - 0.55 * lit; }
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (g_dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L.hairFromPixels)}, ${f(L.hairFullPixels)}, sizePx);
  c += (g_seam * bead + hot * g_hair * fine * (0.55 + 0.6 * lit)) * inside * (1.0 - 0.65 * dark);

  for (bool worn = wear > 0.0 || wearHeat > 0.0; worn; worn = false) {
    // Cracks tear through the rock from the struck side, ragged, widest near it. What shows in
    // them is the mineral's own: molten rock, white crazed ice, torn bright metal, leaking light.
    vec2 rag = vec2(rockNoise(flat2 * 7.0, seed + 41u), rockNoise(flat2 * 7.0 + 19.0, seed + 42u)) - 0.5;
    vec2 crack = rockCrack(flat2 + rag * 0.1, seed);
    float gash = clamp(wear * 1.5 + wearHeat, 0.0, 1.0);
    if (m == ${ROCK_MINERAL.ice}) {
      // Ice crazes: a white web spreads through it and patches of glass go blind with frost; the
      // rest stays dark between them, darker as it fails.
      float crazed = max(1.0 - smoothstep(0.2, 1.5, chipPx), (1.0 - smoothstep(0.1, 1.0, fineEdge)) * 0.6);
      float blind = gash * smoothstep(0.62, 0.8, 0.6 * mottle + 0.5 * chip.tone);
      c = mix(c * (1.0 - 0.45 * gash), vec3(0.3, 0.58, 0.72) * (0.28 + 0.72 * lit), blind * 0.5);
      c += vec3(0.5, 0.84, 0.98) * crazed * gash * (0.14 + 0.3 * lit + 0.25 * blind);
    }
    if (m == ${ROCK_MINERAL.metal}) {
      // Gold dents: hammered dishes with a bright near lip and a dark far wall.
      vec2 dq = q * 2.3 + 11.0 + tone * 17.0;
      vec2 dc = floor(dq);
      uint did = uint(int(dc.x) + 64) * 211u + uint(int(dc.y) + 64);
      vec2 dd = dq - dc - 0.35 - 0.3 * vec2(rockHash(seed, 14000u + did), rockHash(seed, 14400u + did));
      float bowl = 0.2 + 0.14 * rockHash(seed, 14800u + did);
      float inner = (1.0 - smoothstep(bowl * 0.8, bowl, length(dd))) * step(rockHash(seed, 15200u + did), gash * 1.1);
      float tilt = dot((dd.x * viewAcross + dd.y * viewAlong).xy / bowl, normalize(KEY_LIGHT.xy));
      c *= 1.0 - inner * (0.35 + 0.5 * clamp(tilt, -0.4, 1.0));
      c += ROCK_LIT[m] * inner * smoothstep(0.2, 0.9, -tilt) * 0.75;
    }
    if (crack.y > 0.5) {
      float gape = gash * smoothstep(0.3, 0.7, along + 0.3 * wear + 0.4 * wearHeat);
      float widthPx = ${f(L.crackWidth)} * (0.25 + 1.5 * gape) * (m == ${ROCK_MINERAL.rubble} ? 2.0 : 1.0) * sizePx;
      float drawn = max(widthPx, 1.0);
      float d = crack.x * sizePx;
      float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.6, d)) * min(1.0, widthPx + 0.25);
      float lip = exp(-d * d / (drawn * drawn * 5.0));
      c *= 1.0 - 0.75 * lip * gape;
      if (m == ${ROCK_MINERAL.metal}) {
        c = mix(c, ROCK_DEEP[m] * 0.35, core * gape);
        c += ROCK_LIT[m] * gape * smoothstep(drawn * 0.5, drawn * 0.5 + 0.8, d) * (1.0 - smoothstep(drawn * 0.5 + 0.8, drawn * 0.5 + 2.4, d)) * 0.9;
        c += hot * wearHeat * core * 1.4;
      } else {
        c += hot * ${f(L.crackGain)} * (1.0 + 0.9 * wearHeat) * gape * (core + 0.3 * lip) * inside;
      }
    }
  }
  if (torn > 0.0) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.42, 0.86, length(body));
    float ember = rockNoise(flat2 * 6.0, seed + 51u);
    c = mix(c, ROCK_DEEP[m] * 0.8 + c * 0.35 + hot * ${f(L.biteGlow)} * depth * (0.25 + 0.9 * ember), torn);
  }
  // The crystal's root: light at the heart of the cluster.
  c += hot * glow * exp(-r * r / 0.09) * (0.3 + 0.45 * mottle) * (1.0 - 0.8 * dark);

  // The rim: the edge of the mass catches the key, wide and hot there, gone on the far side.
  vec2 o = p / max(r, 1e-4);
  float toKey = smoothstep(0.05, 0.95, dot(o, normalize(KEY_LIGHT.xy)));
  float fromRim = max(at.rim, 0.0);
  float wide = (0.03 + 0.1 * toKey) * (0.55 + 0.9 * along);
  float line = exp(-fromRim / wide) * rockFades(fromRim) * (0.35 + 0.65 * smoothstep(0.1, 0.9, facing + 0.35 * chipTone));
  float lip = (1.0 - smoothstep(0.6, 1.7, fromRim * sizePx)) * 0.8;
  vec3 blazing = mix(ident, hot, 0.35) * ROCK_RIM[m] * toKey * (line + lip) * (1.0 - 0.6 * dark);
  c += blazing * 0.8;
  // A small piece of ice would sink into a blue floor: its whole outline catches the light.
  if (m == ${ROCK_MINERAL.ice}) { c += vec3(0.62, 0.95, 1.0) * lip * (1.0 - 0.6 * toKey) * (1.0 - smoothstep(26.0, 60.0, sizePx)) * 0.8; }
  // Opposite it, a thin cool rim of sky and a breath of the light the floor throws back.
  float toFloor = smoothstep(0.1, 0.9, dot(o, RIM_DIRECTION));
  float edge = 1.0 - smoothstep(0.7, 2.1 + 0.012 * sizePx, fromRim * sizePx);
  c += toFloor * (mix(${glslVec3(COOL_RIM)}, ident, 0.3) * edge * (0.5 + 0.4 * chipTone) + hot * exp(-fromRim / 0.06) * rockFades(fromRim) * 0.2 * (1.0 - 0.6 * dark));

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  // The hot edge and the pooled seams do go past it: they are what glows.
  c += (blazing * line * 0.7 + g_seam * smoothstep(0.7, 1.6, max(g_seam.r, g_seam.b)) * 0.55) * (1.0 - 0.5 * damage);
  c *= 1.0 + 0.4 * (1.0 - smoothstep(13.0, 34.0, sizePx));
  if (scorch > 0.0) {
    vec3 pit = eye - hit;
    float far = dot(pit, pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-far / ${f(L.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.85) * scorch * scorch * ${f(L.scorchGain)} * exp(-far / ${f(L.scorchSize)});
  }
  vec3 thrown = burstLight(world, between, at.height * size) * mix(ROCK_LIT[m], vec3(1.0), 0.12) * (0.3 + 0.9 * shade) * ${f(L.burstGain)};
  vec3 contact = vec3(0.0);
  if (flash > 0.0) {
    // The blow's light rakes the faces turned toward it, and the contact burns.
    vec3 blaze = mix(${glslVec3(SHADING.flashColor)}, ROCK_LIT[m], 0.85);
    vec3 toward = vec3(hit.xy * ${f(L.spillOut)}, hit.z + ${f(L.spillHeight)}) - eye;
    float far = length(toward);
    float spill = max(dot(between, toward / far), 0.0) * exp(-far * far / ${f(L.spillReach * L.spillReach)});
    thrown += blaze * spill * ${f(L.spillGain)} * flash * (1.0 - 0.45 * lit) * (0.35 + 0.8 * shade);
    float wide = max(1.0, size / ${f(L.spotFullSize)});
    float near = dot(eye - hit, eye - hit) * wide * wide;
    contact = mix(blaze, vec3(1.0, 0.95, 0.86), 0.4) * flash * ${f(L.spotGain)} * (exp(-near / ${f(L.spotCore)}) + 0.35 * exp(-near / ${f(L.spotBloom)}));
  }
  // Thrown light fills a face up to its cap in its own hue; only the contact point burns white.
  vec3 filled = c + thrown;
  float before = max(c.r, max(c.g, c.b));
  float after = max(filled.r, max(filled.g, filled.b));
  float most = min(${f(L.thrownPeak)}, before * ${f(L.thrownLift)} + ${f(L.thrownFloor)});
  c = filled * min(1.0, max(before, most) / max(after, 1e-4)) + contact;
  // The whole struck face jumps near white, its chips still showing in it.
  if (flash > 0.0 && at.row == struckRow) {
    // Whitest at the blow and running out to the mineral's own light, so it reads as lit, never cut out.
    float heat = exp(-1.6 * dot(eye.xy - hit.xy, eye.xy - hit.xy));
    c = mix(c, mix(ident, vec3(1.0), 0.3 + 0.5 * heat) * (0.5 + 0.5 * shade + 0.35 * heat) + 0.4 * c, flash * ${f(L.flashGain)});
  }
  c *= 1.0 + ${f(L.heatLift)} * wearHeat;
  return vec4(c, cover);
}`;
