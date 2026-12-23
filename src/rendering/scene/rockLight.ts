/**
 * How a rock is lit. `rockFaceLight` gives one flat face its color: the
 * mineral's near-black where it turns from the key, its lit color where it
 * faces it, hard mirror bands on metal. `ROCK_FACE_GLSL` is the same
 * arithmetic, which the title stage's rocks use too. `ROCK_PIXEL_GLSL` is what
 * the WebGL2 rock shader adds at every pixel: hammered and pitted normals,
 * veils and grit, dark clefts, the seams that burn along real face edges and
 * pool where they meet, the cracks and bites of damage, the rim, a hit's
 * flash with its light spilling across the faces, and light from bursts
 * nearby. The Canvas 2D twin paints the main terms with fills and strokes.
 */

import { ROCK_BITE_TAG, ROCK_EDGE_GLSL, ROCK_MATRIX_TAG } from './rockForms';
import { ROCK_LIGHT, rockSurface } from './rockMinerals';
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

/** Rim strength on the outline in the unit direction (ox, oy) from the centre, in screen axes. */
export function rockRim(mineral: number, ox: number, oy: number): number {
  const side = smooth(-0.35, 0.75, ox * RIM_DIRECTION[0] + oy * RIM_DIRECTION[1]);
  return rockSurface(mineral).rim * (ROCK_LIGHT.rimFloor + (1 - ROCK_LIGHT.rimFloor) * side);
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
 * `BURST_LIGHT_GLSL`. `turn` is (cos, sin) of the rock's angle, `sizePx` its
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
vec3 rockNormal(vec2 slope, vec2 turn) {
  vec2 n = vec2(-turn.x * slope.x + turn.y * slope.y, -turn.y * slope.x - turn.x * slope.y);
  return normalize(vec3(n, 1.0));
}
// What the seams round this pixel add up to, gathered edge by edge in rockEdge.
int g_mineral;
float g_sizePx;
float g_wear;
float g_heat;
float g_along;
float g_near = 0.0; // distance to the nearest edge
vec2 g_across;    // and the slope beyond it
float g_cleft;    // darkness of the valleys
vec3 g_seam;      // light of the burning seams
float g_hair;     // light of the faint ones
float g_joint;    // distance to the next nearest
bool g_dim;       // the nearest edge does not burn
void rockEdge(float d, float pair, float valley, vec2 across) {
  int m = g_mineral;
  float width = valley > 0.5 ? 0.075 : 0.02;
  g_cleft = max(g_cleft, (valley > 0.5 ? 0.85 : 0.25) * exp(-d * d / (width * width)));
  float share = ROCK_VEIN_SHARE[m] * (valley > 0.5 ? 2.4 : 1.0) + ${f(L.veinDamage)} * g_wear + g_heat;
  if (d < g_near) { g_joint = g_near; g_near = d; g_across = across; g_dim = pair >= share; }
  else if (d < g_joint) { g_joint = d; }
  float px = d * g_sizePx;
  if (pair >= share) {
    if (pair < ROCK_HAIR_SHARE[m]) {
      g_hair = max(g_hair, (1.0 - smoothstep(0.2, 1.1, px)) * ROCK_HAIRLINE[m] * smoothstep(0.3, 0.8, g_along));
    }
  }
  // A loop run once at most: few edges burn, and a software renderer skips only loops.
  for (bool burning = pair < share && d < 0.35; burning; burning = false) {
    float taper = smoothstep(0.26, 0.74, g_along + 0.35 * g_wear + 0.4 * g_heat);
    float widthPx = ROCK_VEIN_WIDTH[m] * (0.25 + 1.0 * taper) * (1.0 + 0.4 * g_wear) * g_sizePx;
    float drawn = max(widthPx, ${f(L.veinMinPixels)});
    float strength = ROCK_VEIN[m] * (1.0 + 0.3 * g_wear + ${f(L.heatVein)} * g_heat) * taper * min(1.0, 0.35 + 0.65 * widthPx / drawn);
    float core = 1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, px);
    float reach = drawn * ${f(L.veinGlow)};
    float bloom = exp(-px / (reach * 0.5)) * 0.4;
    vec3 hot = ROCK_VEIN_COLOR[m];
    g_seam = max(g_seam, (mix(hot, vec3(1.0), 0.1 * core) * 1.25 * core + hot * bloom) * strength);
  }
}
${ROCK_EDGE_GLSL}
vec4 rockPixel(int row, vec2 p, vec2 turn, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec2 hit, int struckPlane, float scorch, vec2 struck, vec2 world,
               float size) {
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
  g_mineral = m;
  g_sizePx = sizePx;
  g_wear = wear;
  g_heat = wearHeat;
  g_along = along;
  g_near = 1e6;
  g_joint = 1e6;
  g_across = vec2(0.0);
  g_cleft = 0.0;
  g_seam = vec3(0.0);
  g_hair = 0.0;
  g_dim = false;
  rockEdges(row, p, at);

  // Hammered plates, frosted glass, pitted stone: smooth noise tilts the face.
  vec2 slope = at.plane.xy;
  float pitShade = 1.0;
  // Loops run once stand in for branches: a software renderer runs both sides of an if, but
  // skips a loop, and most rocks need only a few of these.
  for (bool rough = ROCK_BUMP[m] > 0.0 && detail > 0.0 && !bite; rough; rough = false) {
    vec2 q = p * ROCK_BUMP_SCALE[m];
    float h0 = rockNoise(q, seed + 3u);
    slope += vec2(rockNoise(q + vec2(0.35, 0.0), seed + 3u) - h0, rockNoise(q + vec2(0.0, 0.35), seed + 3u) - h0)
      * ROCK_BUMP[m] * 2.4 * detail;
    for (bool pitted = ROCK_GRIT[m] > 0.4; pitted; pitted = false) {
      // Pits: one dish per cell, lit on its far lip and dark in its near one.
      vec2 pq = p * 3.3 + 7.0;
      vec2 cell = floor(pq);
      uint id = uint(int(cell.x) + 64) * 157u + uint(int(cell.y) + 64);
      vec2 centre = 0.32 + 0.36 * vec2(rockHash(seed, 9000u + id), rockHash(seed, 9400u + id));
      float dish = 0.12 + 0.2 * rockHash(seed, 9800u + id);
      vec2 away = pq - cell - centre;
      float inside = 1.0 - smoothstep(dish * 0.72, dish, length(away));
      if (rockHash(seed, 10200u + id) < 0.62) {
        slope += away / dish * inside * 1.15 * detail;
        pitShade = 1.0 - 0.3 * inside * detail;
      }
    }
  }
  vec3 n = rockNormal(slope, turn);
  vec3 c = rockFace(n, tone, m);
  float edgePx = g_near * sizePx;
  if (edgePx < 1.0) {
    // Two faces blend over one pixel, so their edge is as smooth as the outline.
    c = mix(rockFace(rockNormal(g_across, turn), tone, m), c, 0.5 + 0.5 * edgePx);
  }
  if (matrix) { c = ROCK_DEEP[m] * (0.7 + 0.8 * tone) + c * 0.12; }
  float lit = matrix ? 0.0 : smoothstep(ROCK_LIT_FROM[m], ROCK_LIT_TO[m], dot(n, KEY_LIGHT));
  c *= pitShade * (1.0 - ${f(FOOT_SHADE)} + ${f(FOOT_SHADE)} * smoothstep(0.0, 0.45, at.height));
  for (bool glass = ROCK_VEIL[m] > 0.0; glass; glass = false) {
    // Milky veils and cleavage streaks hang inside the glass.
    float a = rockHash(seed, 151u) * 3.14159265;
    vec2 g = vec2(dot(p, vec2(cos(a), sin(a))) * 1.7, dot(p, vec2(-sin(a), cos(a))) * 5.2);
    float veil = rockNoise(g + 2.5 * rockNoise(p * 2.1, seed + 11u), seed + 12u);
    veil = pow(1.0 - abs(2.0 * veil - 1.0), 3.0);
    c = c * (1.0 - 0.38 * ROCK_VEIL[m] * (1.0 - mottle)) + ident * veil * ROCK_VEIL[m] * (0.05 + 0.34 * lit) * detail;
  }
  for (bool gritty = ROCK_GRIT[m] > 0.0; gritty; gritty = false) {
    float cells = clamp(sizePx / ${f(L.gritPixels)}, 4.0, 72.0);
    float grain = 0.55 * rockNoise(p * cells, seed) + 0.45 * mottle;
    c *= 1.0 - ROCK_GRIT[m] * grain;
  }
  // Light held inside the body shows through its dark faces, patchy, nearest the heart.
  c += hot * ROCK_INNER[m] * (1.0 - lit) * pow(1.0 - r, 1.3) * mottle * 0.8;

  c *= 1.0 - ${f(L.damageDim)} * damage;

  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * g_cleft;
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 1.1 * exp(-(g_joint * g_joint + g_near * g_near) / 0.0016);
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (g_dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L.hairFromPixels)}, ${f(L.hairFullPixels)}, sizePx);
  c += (g_seam * bead + hot * g_hair * fine * (0.55 + 0.6 * lit)) * inside * (matrix ? 0.35 : 1.0);

  for (bool worn = wear > 0.0 || wearHeat > 0.0; worn; worn = false) {
    // Cracks tear across the faces from the struck side, ragged, widest near it.
    vec2 rag = vec2(rockNoise(p * 7.0, seed + 41u), rockNoise(p * 7.0 + 19.0, seed + 42u)) - 0.5;
    vec2 crack = rockCrack(p + rag * 0.1, seed);
    if (crack.y > 0.5) {
      float open = clamp(wear * 1.1 + wearHeat, 0.0, 1.0) * smoothstep(0.3, 0.7, along + 0.25 * wear);
      float widthPx = ${f(L.crackWidth)} * (0.25 + 1.3 * open) * sizePx;
      float drawn = max(widthPx, 1.0);
      float d = crack.x * sizePx;
      float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.6, d)) * min(1.0, widthPx + 0.25);
      float lip = exp(-d * d / (drawn * drawn * 5.0));
      c *= 1.0 - 0.75 * lip * open;
      c += hot * ${f(L.crackGain)} * (1.0 + 0.7 * wearHeat) * open * (core + 0.12 * lip) * inside;
    }
  }
  if (bite) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.0, ${f(L.biteDepth)}, at.height);
    float ember = rockNoise(p * 6.0, seed + 51u);
    c = ROCK_DEEP[m] * 0.8 + c * 0.3 + hot * ${f(L.biteGlow)} * depth * depth * (0.25 + 0.9 * ember);
  }
  // The crystal's root: light at the heart of the cluster.
  c += hot * glow * exp(-r * r / 0.07) * (0.35 + 0.5 * mottle);

  // The rim: one thin line of the mineral's own color along the shadow side, a little frayed.
  vec2 o = vec2(turn.x * p.x - turn.y * p.y, turn.y * p.x + turn.x * p.y) / max(r, 1e-4);
  float side = smoothstep(-0.35, 0.75, dot(o, RIM_DIRECTION));
  float rimPx = clamp(sizePx * ${f(L.rimWidth)}, ${f(L.rimWidthMin)}, ${f(L.rimWidthMax)});
  float fromRim = max(at.rim * sizePx, 0.0);
  float line = (1.0 - smoothstep(rimPx * 0.35, rimPx * 0.35 + 1.0, fromRim)) * 0.75 + exp(-fromRim / (rimPx * 1.5)) * 0.4;
  c += mix(ident, hot, 0.45) * ROCK_RIM[m] * (${f(L.rimFloor)} + ${f(1 - L.rimFloor)} * side) * line * (0.72 + 0.5 * along);

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  if (scorch > 0.0) {
    vec2 pit = hit;
    float q = dot(p - pit, p - pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-q / ${f(L.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.35) * scorch * scorch * ${f(L.scorchGain)} * exp(-q / ${f(L.scorchSize)});
  }
  vec3 thrown = burstLight(world, n, at.height * size) * mix(ROCK_LIT[m], vec3(1.0), 0.12) * ${f(L.burstGain)};
  vec3 contact = vec3(0.0);
  if (flash > 0.0) {
    // The struck face jumps, the blow's light rakes the faces turned toward it, the contact burns.
    vec3 blaze = mix(${glslVec3(SHADING.flashColor)}, ROCK_LIT[m], 0.85);
    if (at.index == struckPlane) { thrown += blaze * ${f(L.flashGain)} * flash * (0.55 + 0.45 * r); }
    vec3 toward = vec3(hit * ${f(L.spillOut)} - p, ${f(L.spillHeight)} - at.height * 0.5);
    float far = length(toward);
    vec3 local = normalize(vec3(-slope, 1.0));
    float spill = max(dot(local, toward / far), 0.0) * exp(-far * far / ${f(L.spillReach * L.spillReach)});
    thrown += blaze * spill * ${f(L.spillGain)} * flash * (1.0 - 0.45 * lit);
    float wide = max(1.0, size / ${f(L.spotFullSize)});
    float q = dot(p - hit, p - hit) * wide * wide;
    contact = mix(blaze, vec3(1.0, 0.95, 0.86), 0.4) * flash * ${f(L.spotGain)} * (exp(-q / ${f(L.spotCore)}) + 0.35 * exp(-q / ${f(L.spotBloom)}));
  }
  // Thrown light fills a face up to its cap in its own hue; only the contact point burns white.
  vec3 filled = c + thrown;
  float before = max(c.r, max(c.g, c.b));
  float after = max(filled.r, max(filled.g, filled.b));
  c = filled * min(1.0, max(before, ${f(L.thrownPeak)}) / max(after, 1e-4)) + contact;
  c *= 1.0 + ${f(L.heatLift)} * wearHeat;
  return vec4(c, cover);
}`;
