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

import { ROCK_BITE_TAG, ROCK_EDGE_GLSL, ROCK_MATRIX_TAG } from './rockForms';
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
 * `BURST_LIGHT_GLSL`. `turns` is (cos, sin) of the rock's angle, then of its grain, `sizePx` its
 * radius in device pixels, `hit` where a blow landed and `struckPlane` the plane it landed on.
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
vec3 rockNormal(vec2 slope, vec2 turn) {
  vec2 n = vec2(-turn.x * slope.x + turn.y * slope.y, -turn.y * slope.x - turn.x * slope.y);
  return normalize(vec3(n, 1.0));
}
// The edges round this pixel, gathered one by one in rockEdge. Only the nearest of each sort
// shows, so the walk keeps distances and rockSeams lights them once.
int g_mineral;
float g_sizePx;
float g_wear;
float g_heat;
float g_along;
float g_near;     // distance to the nearest edge
vec4 g_beyond;    // and the plane past it
float g_joint;    // distance to the next nearest
bool g_dim;       // the nearest edge does not burn
float g_valley;   // distance to the nearest valley, ridge, burning seam and faint one
float g_ridge;
float g_burning;
float g_faint;
float g_cleft;    // darkness of the valleys
vec3 g_seam;      // light of the burning seams
float g_hair;     // light of the faint ones
void rockEdge(float d, float pair, float valley, vec4 beyond) {
  float share = ROCK_VEIN_SHARE[g_mineral] * (valley > 0.5 ? 2.4 : 1.0) + ${f(L.veinDamage)} * g_wear + g_heat;
  bool dim = pair >= share;
  if (valley > 0.5) { g_valley = min(g_valley, d); } else { g_ridge = min(g_ridge, d); }
  if (d < g_near) { g_joint = g_near; g_near = d; g_beyond = beyond; g_dim = dim; }
  else if (d < g_joint) { g_joint = d; }
  if (!dim) { g_burning = min(g_burning, d); }
  else if (pair < ROCK_HAIR_SHARE[g_mineral]) { g_faint = min(g_faint, d); }
}
void rockSeams() {
  int m = g_mineral;
  g_cleft = max(0.85 * exp(-g_valley * g_valley / (0.075 * 0.075)), 0.25 * exp(-g_ridge * g_ridge / (0.02 * 0.02)));
  g_hair = (1.0 - smoothstep(0.2, 1.1, g_faint * g_sizePx)) * ROCK_HAIRLINE[m] * smoothstep(0.3, 0.8, g_along);
  g_seam = vec3(0.0);
  // A loop run once at most: few edges burn, and a software renderer skips only loops.
  for (bool burning = g_burning < 0.35; burning; burning = false) {
    float px = g_burning * g_sizePx;
    float taper = smoothstep(0.26, 0.74, g_along + 0.35 * g_wear + 0.4 * g_heat);
    float widthPx = ROCK_VEIN_WIDTH[m] * (0.25 + 1.0 * taper) * (1.0 + 0.4 * g_wear) * g_sizePx;
    float drawn = max(widthPx, ${f(L.veinMinPixels)});
    float strength = ROCK_VEIN[m] * (1.0 + 0.3 * g_wear + ${f(L.heatVein)} * g_heat) * taper * min(1.0, 0.35 + 0.65 * widthPx / drawn);
    float core = 1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, px);
    float reach = drawn * ${f(L.veinGlow)};
    float bloom = exp(-px / (reach * 0.5)) * 0.4;
    vec3 hot = ROCK_VEIN_COLOR[m];
    g_seam = (mix(hot, vec3(1.0), 0.1 * core) * 1.25 * core + hot * bloom) * strength;
  }
}
${ROCK_EDGE_GLSL}
vec4 rockPixel(int row, vec2 p, vec4 turns, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec2 hit, int struckPlane, float scorch, vec2 struck, vec2 world,
               float size) {
  vec2 turn = turns.xy;
  RockHit at = rockShape(row, p);
  float cover = clamp(at.rim * sizePx + 0.5, 0.0, 1.0);
  if (cover <= 0.0) { return vec4(0.0); }
  bool bite = at.plane.w >= ${f(ROCK_BITE_TAG)};
  bool matrix = !bite && at.plane.w >= ${f(ROCK_MATRIX_TAG)};
  float tone = fract(at.plane.w);
  float r = min(length(p), 1.0);
  vec3 ident = ROCK_IDENTITY[m];
  vec3 hot = ROCK_VEIN_COLOR[m];
  float detail = smoothstep(9.0, 26.0, sizePx);
  float mottle = rockNoise(p * 2.7 + 31.0, seed);
  float along = rockNoise(p * 3.1 + 5.0, seed + 21u);
  float spread = rockFaultSpread(seed, p, damage, struck);
  float wear = damage * spread;
  // The blow runs through the rock: a front that lights the seams and rocks the facets it passes.
  float ripple = 0.0;
  if (scorch > 0.0) {
    float behind = (length(p - hit) - (1.0 - scorch) * 3.4) / 0.2;
    ripple = exp(-behind * behind) * scorch * scorch;
    wearHeat += ripple * (m == ${ROCK_MINERAL.rubble} ? 0.35 : 0.7);
  }
  g_mineral = m;
  g_sizePx = sizePx;
  g_wear = wear;
  g_heat = wearHeat;
  g_along = along;
  g_near = 1e6;
  g_joint = 1e6;
  g_beyond = at.plane;
  g_dim = false;
  g_valley = 1e6;
  g_ridge = 1e6;
  g_burning = 1e6;
  g_faint = 1e6;
  rockEdges(row, p, at);
  rockSeams();
  // The big face breaks into smaller ones: more of them on a bigger rock, so its size shows as
  // detail. Slabs of ice split along one grain, crystal along each prism, gold in square steps.
  vec2 grain = turns.zw;
  if (m == ${ROCK_MINERAL.crystal} && !matrix) { grain = normalize(at.plane.xy + vec2(1e-4, 0.0)); grain = vec2(-grain.y, grain.x); }
  float cells = ROCK_CHIPS[m] * clamp(0.62 + size / 75.0, 0.7, 2.0);
  vec2 cut = vec2(dot(p, vec2(-grain.y, grain.x)) * ROCK_STRETCH[m], dot(p, grain)) * cells;
  RockChip chip = rockChip(cut + tone * 97.0, seed);
  vec2 local = chip.tilt.x * vec2(-grain.y, grain.x) + chip.tilt.y * grain;
  vec2 slope = at.plane.xy * ROCK_RELIEF[m] + local * ROCK_CHIP_TILT[m];
  slope -= normalize(p - hit + 1e-4) * ripple * 0.7;
  // The whole mass turns away toward its outline.
  slope -= p * (0.12 + ROCK_DOME[m] * r * r * r);
  float edgePx = g_near * sizePx;
  float chipPx = chip.edge / cells * sizePx;
  // What lies past the nearest edge, of a face or of a chip on it: its lean and its tones.
  bool face = edgePx < chipPx;
  float nearest = min(edgePx, chipPx);
  vec2 apart = chip.past.xy - chip.tilt;
  apart = face ? (g_beyond.xy - at.plane.xy) * ROCK_RELIEF[m]
    : (apart.x * vec2(-grain.y, grain.x) + apart.y * grain) * ROCK_CHIP_TILT[m];
  float pastTone = face ? fract(g_beyond.w) : tone;
  float pastChip = face ? chip.tone : chip.past.z;
  float fineEdge = 9.0;
  float fineTone = 0.5;
  float pastFine = 0.5;
  for (bool close = sizePx > 24.0; close; close = false) {
    RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);
    float shown = smoothstep(24.0, 48.0, sizePx);
    // Chips crowd round the edges and joints; the middle of a face stays calmer.
    float worn = shown * mix(0.35, 1.0, smoothstep(0.42, 0.62, along));
    slope += chipped.tilt * ROCK_CHIP_TILT[m] * 0.42 * worn;
    fineEdge = mix(9.0, chipped.edge / (cells * 2.7) * sizePx, step(0.35, worn));
    fineTone = mix(0.5, chipped.tone, worn);
    pastFine = fineTone;
    if (fineEdge < nearest) {
      nearest = fineEdge;
      face = false;
      apart = (chipped.past.xy - chipped.tilt) * ROCK_CHIP_TILT[m] * 0.42 * worn;
      pastTone = tone;
      pastChip = chip.tone;
      pastFine = mix(0.5, chipped.past.z, worn);
    }
  }
  float pitShade = 1.0;
  for (bool pitted = ROCK_GRIT[m] > 0.4 && detail > 0.0 && !bite; pitted; pitted = false) {
    // Pits: one dish per cell, lit on its far lip and dark in its near one.
    vec2 pq = p * (2.4 + size * 0.022) + 7.0;
    vec2 cell = floor(pq);
    uint id = uint(int(cell.x) + 64) * 157u + uint(int(cell.y) + 64);
    vec2 centre = 0.32 + 0.36 * vec2(rockHash(seed, 9000u + id), rockHash(seed, 9400u + id));
    float dish = 0.12 + 0.2 * rockHash(seed, 9800u + id);
    vec2 away = pq - cell - centre;
    float inside = 1.0 - smoothstep(dish * 0.72, dish, length(away));
    if (rockHash(seed, 10200u + id) < 0.55) {
      slope += away / dish * inside * 1.1 * detail;
      pitShade = 1.0 - 0.35 * inside * detail;
    }
    float h0 = rockNoise(p * 9.0, seed + 3u);
    slope += vec2(rockNoise(p * 9.0 + vec2(0.4, 0.0), seed + 3u) - h0, rockNoise(p * 9.0 + vec2(0.0, 0.4), seed + 3u) - h0) * 0.9 * detail;
  }
  vec3 n = rockNormal(slope, turn);
  // A pixel an edge crosses shows both sides of it: each is lit by itself, then the two mix. A
  // normal between them would catch light that neither does.
  float beyond = rockAcross(nearest);
  float beyondFace = face ? beyond : 0.0;
  float torn = mix(float(bite), step(${f(ROCK_BITE_TAG)}, g_beyond.w), beyondFace);
  float dark = mix(float(matrix), step(${f(ROCK_MATRIX_TAG)}, g_beyond.w) - step(${f(ROCK_BITE_TAG)}, g_beyond.w), beyondFace);
  vec3 past = rockNormal(slope + apart, turn);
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
  c = mix(c, ROCK_DEEP[m] * (0.4 + 0.5 * chipTone) + c * 0.3, dark);
  lit *= 1.0 - 0.7 * dark;
  // The far side is lit too, softly, by the light the floor throws back: it keeps its color.
  float back = mix(max(dot(n.xy, RIM_DIRECTION), 0.0), max(dot(past.xy, RIM_DIRECTION), 0.0), beyond);
  c += ROCK_FILL[m] * (1.0 - 0.7 * dark) * (0.25 + 1.1 * back) * (0.6 + 0.8 * chipTone) * (1.0 - lit);
  c *= pitShade * (1.0 - ${f(FOOT_SHADE)} + ${f(FOOT_SHADE)} * smoothstep(0.0, 0.45, at.height));

  // One mass, not a plate: bright toward the key, falling away across it to the far side.
  vec2 seen = vec2(turn.x * p.x - turn.y * p.y, turn.y * p.x + turn.x * p.y);
  float across = dot(seen, normalize(KEY_LIGHT.xy));
  c *= 0.86 + 0.42 * across - 0.16 * r * r * (1.0 - smoothstep(-0.2, 0.6, across));

  // What each mineral holds inside it.
  for (bool glass = m == ${ROCK_MINERAL.ice} && !bite; glass; glass = false) {
    // Seen through the top face, set back by its tilt: a web of old fractures and a cold bright core.
    vec2 deep = p * 0.86 + slope * 0.13;
    RockChip web = rockChip(vec2(dot(deep, vec2(-grain.y, grain.x)) * 0.6, dot(deep, grain)) * cells * 1.5 + 23.0, seed + 31u);
    float webPx = web.edge / (cells * 1.5) * sizePx;
    float webTone = mix(web.tone, web.past.z, rockAcross(webPx));
    float thread = (1.0 - smoothstep(0.3, 1.5, webPx)) * step(web.pair, 0.55) * smoothstep(0.35, 0.65, mottle);
    float node = exp(-web.joint * web.joint / 0.02);
    float heart = exp(-dot(deep, deep) / 0.34);
    c += hot * (heart * (0.1 + 0.3 * webTone) + thread * 0.45 + node * 0.4 * heart) * (1.0 - 0.75 * lit) * detail;
    // Frost: a cloudy cap where the light falls, crazed at its edge.
    float frost = smoothstep(0.42, 0.75, mottle * 0.7 + 0.45 * fineTone * along + 0.35 * dot(n.xy, KEY_LIGHT.xy));
    c = mix(c, vec3(0.42, 0.9, 1.06) * (0.35 + 0.65 * lit), frost * 0.4 * detail);
  }
  for (bool gem = m == ${ROCK_MINERAL.crystal} && !matrix && !bite; gem; gem = false) {
    // Light climbs each prism from its root and catches on flaws inside it.
    vec2 deep = p * 0.9 + slope * 0.1;
    float climb = exp(-r * r / 0.3);
    c += hot * climb * (0.18 + 0.4 * chipTone) * (1.0 - 0.6 * lit);
    vec2 dq = deep * 7.0;
    vec2 dc = floor(dq);
    uint did = uint(int(dc.x) + 64) * 181u + uint(int(dc.y) + 64);
    vec2 dp = dq - dc - 0.2 - 0.6 * vec2(rockHash(seed, 12000u + did), rockHash(seed, 12600u + did));
    float spark = step(0.6, rockHash(seed, 13200u + did)) * exp(-dot(dp, dp) / 0.02);
    c += mix(hot, vec3(1.0), 0.4) * spark * (0.5 + 0.9 * climb) * detail;
  }
  for (bool gold = m == ${ROCK_MINERAL.metal} && !bite; gold; gold = false) {
    // Polished faces mirror a banded sky: hard strips of light that slide across as the block turns.
    vec2 bandAt = vec2(dot(reflect(vec3(0.0, 0.0, -1.0), n).xy, normalize(KEY_LIGHT.xy)),
                       dot(reflect(vec3(0.0, 0.0, -1.0), past).xy, normalize(KEY_LIGHT.xy))) * 1.5
      + dot(seen, vec2(0.55, -0.35)) + 0.35 * vec2(chip.tone, pastChip);
    vec2 strips = smoothstep(0.3, 0.38, bandAt) * (1.0 - smoothstep(0.72, 0.9, bandAt))
      + 0.55 * smoothstep(-0.62, -0.57, bandAt) * (1.0 - smoothstep(-0.46, -0.41, bandAt));
    float strip = mix(strips.x, strips.y, beyond);
    c = c * (0.62 + 0.3 * lit) + (ROCK_LIT[m] * 0.75 + vec3(0.16, 0.08, 0.05)) * strip * (0.35 + 0.75 * smoothstep(-0.7, 0.5, across));
    // Brushed and scored along the grain.
    vec2 brush = vec2(dot(p, grain) * 2.0, dot(p, vec2(-grain.y, grain.x)) * clamp(sizePx * 0.6, 8.0, 60.0));
    float score = rockNoise(brush, seed + 61u);
    c *= 1.0 + (score - 0.5) * 0.4 * detail;
    c += ROCK_LIT[m] * smoothstep(0.78, 0.94, score) * 0.22 * detail * (0.25 + lit);
  }
  for (bool gritty = ROCK_GRIT[m] > 0.0; gritty; gritty = false) {
    float dust = clamp(sizePx / ${f(L.gritPixels)}, 4.0, 72.0);
    c *= 1.0 - ROCK_GRIT[m] * (0.6 * rockNoise(p * dust, seed) + 0.4 * mottle - 0.12);
  }

  // Glass is brightest in its shell and darkest where you look down through it.
  if (m == ${ROCK_MINERAL.ice}) {
    c *= mix(0.45, 1.05, smoothstep(0.1, 0.62, length(seen - vec2(0.16, 0.2)) + 0.12 * (along - 0.5)));
  }

  // Chipped edges: a facet turned to the light shows a bright bevel; one turned away, a dark crease.
  float bevel = (1.0 - smoothstep(0.35, 1.3, chipPx)) * smoothstep(12.0, 26.0, sizePx);
  float hairs = (1.0 - smoothstep(0.2, 0.9, fineEdge)) * (ROCK_MIRROR[m] > 0.0 ? 0.15 : 0.4);
  float ridge = max(bevel, hairs);
  c = mix(c, c * 0.6, ridge * (1.0 - lit) * 0.6);
  c += mix(ROCK_LIT[m], ident, 0.6) * ridge * lit * (0.22 + 0.5 * chip.pair) * ROCK_BEVEL[m];

  // A seeded web of those edges burns: hairlines that swell to wide pools where the heat gathers.
  float pool = smoothstep(0.46, 0.76, along + 0.16 * wear + 0.35 * wearHeat);
  float share = ROCK_BURN[m] * (0.3 + 1.4 * pool) * smoothstep(8.0, 34.0, sizePx) + (m == ${ROCK_MINERAL.rubble} ? 0.14 : m == ${ROCK_MINERAL.metal} ? 0.04 : 0.24) * wear + 0.5 * wearHeat;
  for (bool fires = chip.pair < share && !matrix && !bite; fires; fires = false) {
    float widePx = ROCK_VEIN_WIDTH[m] * 3.4 / cells * (0.12 + 1.5 * pool * pool) * sizePx;
    float joint = exp(-chip.joint * chip.joint / 0.035);
    widePx *= 1.0 + 1.3 * joint;
    float drawn = max(widePx, 0.9);
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, chipPx)) * min(1.0, 0.3 + widePx / drawn);
    float spill = exp(-chipPx / (drawn * 1.6 + 0.045 * sizePx));
    float power = ROCK_VEIN[m] * (0.35 + 0.85 * pool) * (1.0 + 0.5 * wear + 0.6 * wearHeat);
    g_seam = max(g_seam, (mix(hot, vec3(1.0, 0.78, 0.36) * max(hot, vec3(0.6)), core * core * (0.35 * pool + 0.5 * joint)) * 1.5 * core + hot * spill * 0.42 * pool) * power);
  }

  c *= 1.0 - ${f(L.damageDim)} * damage * (m == ${ROCK_MINERAL.rubble} ? 1.5 : 1.0);

  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * g_cleft;
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 0.8 * exp(-(g_joint * g_joint + g_near * g_near) / 0.0016);
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (g_dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L.hairFromPixels)}, ${f(L.hairFullPixels)}, sizePx);
  c += (g_seam * bead + hot * g_hair * fine * (0.55 + 0.6 * lit)) * inside * (1.0 - 0.65 * dark);

  for (bool worn = wear > 0.0 || wearHeat > 0.0; worn; worn = false) {
    // Cracks tear across the faces from the struck side, ragged, widest near it. What shows in
    // them is the mineral's own: molten rock, white crazed ice, torn bright metal, leaking light.
    vec2 rag = vec2(rockNoise(p * 7.0, seed + 41u), rockNoise(p * 7.0 + 19.0, seed + 42u)) - 0.5;
    vec2 crack = rockCrack(p + rag * 0.1, seed);
    float gash = clamp(wear * 1.5 + wearHeat, 0.0, 1.0);
    if (m == ${ROCK_MINERAL.ice}) {
      // Ice crazes: a white web spreads through it and the glass behind goes blind with frost.
      float crazed = max(1.0 - smoothstep(0.2, 1.5, chipPx), (1.0 - smoothstep(0.1, 1.0, fineEdge)) * 0.8);
      float blind = gash * smoothstep(0.25, 0.8, 0.5 * mottle + 0.35 * chip.tone + 0.45 * gash);
      c = mix(c, vec3(0.3, 0.58, 0.72) * (0.28 + 0.72 * lit), blind * 0.58);
      c += vec3(0.56, 0.84, 0.95) * crazed * gash * (0.26 + 0.3 * lit);
    }
    if (m == ${ROCK_MINERAL.metal}) {
      // Gold dents: hammered dishes with a bright near lip and a dark far wall.
      vec2 dq = p * 2.3 + 11.0;
      vec2 dc = floor(dq);
      uint did = uint(int(dc.x) + 64) * 211u + uint(int(dc.y) + 64);
      vec2 dd = dq - dc - 0.35 - 0.3 * vec2(rockHash(seed, 14000u + did), rockHash(seed, 14400u + did));
      float bowl = 0.2 + 0.14 * rockHash(seed, 14800u + did);
      float inner = (1.0 - smoothstep(bowl * 0.8, bowl, length(dd))) * step(rockHash(seed, 15200u + did), gash * 1.1);
      float tilt = dot(vec2(turn.x * dd.x - turn.y * dd.y, turn.y * dd.x + turn.x * dd.y) / bowl, normalize(KEY_LIGHT.xy));
      c *= 1.0 - inner * (0.35 + 0.5 * clamp(tilt, -0.4, 1.0));
      c += ROCK_LIT[m] * inner * smoothstep(0.2, 0.9, -tilt) * 0.75;
    }
    if (crack.y > 0.5) {
      float open = gash * smoothstep(0.3, 0.7, along + 0.3 * wear);
      float widthPx = ${f(L.crackWidth)} * (0.25 + 1.5 * open) * (m == ${ROCK_MINERAL.rubble} ? 2.0 : 1.0) * sizePx;
      float drawn = max(widthPx, 1.0);
      float d = crack.x * sizePx;
      float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.6, d)) * min(1.0, widthPx + 0.25);
      float lip = exp(-d * d / (drawn * drawn * 5.0));
      c *= 1.0 - 0.75 * lip * open;
      if (m == ${ROCK_MINERAL.metal}) {
        c = mix(c, ROCK_DEEP[m] * 0.35, core * open);
        c += ROCK_LIT[m] * open * smoothstep(drawn * 0.5, drawn * 0.5 + 0.8, d) * (1.0 - smoothstep(drawn * 0.5 + 0.8, drawn * 0.5 + 2.4, d)) * 0.9;
        c += hot * wearHeat * core;
      } else {
        c += hot * ${f(L.crackGain)} * (1.0 + 0.7 * wearHeat) * open * (core + 0.3 * lip) * inside;
      }
    }
  }
  if (torn > 0.0) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.0, ${f(L.biteDepth)}, at.height);
    float ember = rockNoise(p * 6.0, seed + 51u);
    c = mix(c, ROCK_DEEP[m] * 0.8 + c * 0.3 + hot * ${f(L.biteGlow)} * depth * depth * (0.25 + 0.9 * ember), torn);
  }
  // The crystal's root: light at the heart of the cluster.
  c += hot * glow * exp(-r * r / 0.07) * (0.35 + 0.5 * mottle);

  // The rim: the edge of the mass catches the key, wide and hot there, gone on the far side.
  vec2 o = seen / max(r, 1e-4);
  float toKey = smoothstep(0.05, 0.95, dot(o, normalize(KEY_LIGHT.xy)));
  float fromRim = max(at.rim, 0.0);
  float wide = (0.035 + 0.13 * toKey) * (0.55 + 0.9 * along);
  float line = exp(-fromRim / wide) * (0.35 + 0.65 * smoothstep(0.1, 0.9, facing + 0.35 * chipTone));
  float lip = (1.0 - smoothstep(0.6, 1.7, fromRim * sizePx)) * 0.8;
  vec3 blazing = mix(ident, hot, 0.35) * ROCK_RIM[m] * toKey * (line + lip) * (1.0 - 0.7 * dark);
  c += blazing * 0.8;
  // Opposite it, a breath of the light the floor throws back.
  float toFloor = smoothstep(0.3, 1.0, dot(o, RIM_DIRECTION));
  c += hot * toFloor * exp(-fromRim / 0.05) * 0.22 * (1.0 - 0.6 * dark);

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  // The hot edge and the pooled seams do go past it: they are what glows.
  c += (blazing * line * 0.7 + g_seam * smoothstep(0.7, 1.6, max(g_seam.r, g_seam.b)) * 0.55) * (1.0 - 0.5 * damage);
  c *= 1.0 + 0.4 * (1.0 - smoothstep(13.0, 34.0, sizePx));
  if (scorch > 0.0) {
    vec2 pit = hit;
    float q = dot(p - pit, p - pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-q / ${f(L.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.85) * scorch * scorch * ${f(L.scorchGain)} * exp(-q / ${f(L.scorchSize)});
  }
  vec3 thrown = burstLight(world, between, at.height * size) * mix(ROCK_LIT[m], vec3(1.0), 0.12) * (0.3 + 0.9 * shade) * ${f(L.burstGain)};
  vec3 contact = vec3(0.0);
  if (flash > 0.0) {
    // The struck face jumps, the blow's light rakes the faces turned toward it, the contact burns.
    vec3 blaze = mix(${glslVec3(SHADING.flashColor)}, ROCK_LIT[m], 0.85);
    if (at.index == struckPlane) { thrown += blaze * ${f(L.flashGain)} * flash * (0.3 + 1.1 * shade) * (0.55 + 0.45 * r); }
    vec3 toward = vec3(hit * ${f(L.spillOut)} - p, ${f(L.spillHeight)} - at.height * 0.5);
    float far = length(toward);
    vec3 local = normalize(vec3(-slope, 1.0));
    float spill = max(dot(local, toward / far), 0.0) * exp(-far * far / ${f(L.spillReach * L.spillReach)});
    thrown += blaze * spill * ${f(L.spillGain)} * flash * (1.0 - 0.45 * lit) * (0.35 + 0.8 * shade);
    float wide = max(1.0, size / ${f(L.spotFullSize)});
    float q = dot(p - hit, p - hit) * wide * wide;
    contact = mix(blaze, vec3(1.0, 0.95, 0.86), 0.4) * flash * ${f(L.spotGain)} * (exp(-q / ${f(L.spotCore)}) + 0.35 * exp(-q / ${f(L.spotBloom)}));
  }
  // Thrown light fills a face up to its cap in its own hue; only the contact point burns white.
  vec3 filled = c + thrown;
  float before = max(c.r, max(c.g, c.b));
  float after = max(filled.r, max(filled.g, filled.b));
  float most = min(${f(L.thrownPeak)}, before * ${f(L.thrownLift)} + ${f(L.thrownFloor)});
  c = filled * min(1.0, max(before, most) / max(after, 1e-4)) + contact;
  c *= 1.0 + ${f(L.heatLift)} * wearHeat;
  return vec4(c, cover);
}`;
