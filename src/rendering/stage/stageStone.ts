/**
 * What a drifting rock is made of, close to: play's own minerals (`rockMinerals.ts`) laid over the
 * faces of a solid that tumbles in depth. Each big face is broken into smaller ones that tilt and
 * catch the light apart, their edges worn bright; a seeded web of them has cracked, and the
 * mineral's own light burns in the cracks and wells up where they meet. Play's rock shader draws
 * the same things on its flat map of a rock, which a tumbling solid has none of.
 *
 * Only the WebGL2 renderer draws it: the Canvas 2D twin paints a rock's faces and seams.
 */

import { ROCK_MINERAL } from '../scene/rockMinerals';
import { FACET_HASH_GLSL } from '../scene/shading';

/** Radii, in device pixels, over which a rock's own surface comes in: under it there is no room for it. */
const SEEN = { from: 12, to: 54 } as const;

/** Expects `SHADING_GLSL`, `ROCK_MINERAL_GLSL` and `ROCK_FACE_GLSL`. */
export const STONE_GLSL = `${FACET_HASH_GLSL}
vec2 stoneTag(ivec2 cell, uint seed) {
  uint bits = facetHash(seed + uint(cell.x + 4096) * 131u, uint(cell.y + 4096));
  return vec2(float(bits & 1023u), float((bits >> 10) & 1023u)) / 1023.0;
}
float stoneNoise(vec2 q, uint seed) {
  ivec2 c = ivec2(floor(q));
  vec2 t = fract(q);
  t = t * t * (3.0 - 2.0 * t);
  vec2 low = mix(vec2(stoneTag(c, seed).x, stoneTag(c + ivec2(0, 1), seed).x),
                 vec2(stoneTag(c + ivec2(1, 0), seed).x, stoneTag(c + ivec2(1, 1), seed).x), t.x);
  return mix(low.x, low.y, t.y);
}
/** One small face: how far it tilts each way, its tone, the way to its edge, in cells, and that edge's tag. */
struct StoneChip { vec2 tilt; float tone; float edge; float joint; float pair; };
StoneChip stoneChip(vec2 q, uint seed) {
  ivec2 cell = ivec2(floor(q));
  vec3 near = vec3(1e9);
  ivec2 a = cell;
  ivec2 b = cell;
  vec2 pa = q;
  vec2 pb = q + 1.0;
  for (int j = 0; j < 9; j++) {
    ivec2 c = cell + ivec2(j % 3 - 1, j / 3 - 1);
    vec2 s = vec2(c) + 0.1 + 0.8 * stoneTag(c, seed);
    vec2 d = q - s;
    float far = dot(d, d);
    if (far < near.x) { near = vec3(far, near.xy); b = a; pb = pa; a = c; pa = s; }
    else if (far < near.y) { near = vec3(near.x, far, near.y); b = c; pb = s; }
    else if (far < near.z) { near.z = far; }
  }
  StoneChip chip;
  chip.tilt = stoneTag(a, seed + 77u) * 2.0 - 1.0;
  chip.tone = stoneTag(a, seed + 78u).x;
  chip.edge = abs(dot(q - (pa + pb) * 0.5, normalize(pb - pa)));
  chip.joint = max(chip.edge, sqrt(near.z) - sqrt(near.y));
  chip.pair = fract(dot(vec2(a + b), vec2(0.7548, 0.5698)));
  return chip;
}
/**
 * The light of a point \`p\` of a rock, both it and its face's normal \`body\` in the rock's own axes,
 * whose radius is \`sizePx\`. \`lie\` takes those axes to the light's; \`outward\` is the way out from the
 * rock's middle there, \`round\` how much of it the faces take, and \`core\` whether this is the dark
 * mass its blocks stand in.
 */
vec3 stoneLight(vec3 p, vec3 body, mat3 lie, vec3 normal, vec3 outward, float round_, float tone,
                float edge, float glow, float sizePx, bool core, int m) {
  float seen = smoothstep(${SEEN.from}.0, ${SEEN.to}.0, sizePx);
  vec3 side = normalize(abs(body.z) < 0.8 ? cross(body, vec3(0.0, 0.0, 1.0)) : cross(body, vec3(1.0, 0.0, 0.0)));
  vec3 up = cross(body, side);
  vec2 q = vec2(dot(p, side), dot(p, up));
  uint seed = uint(tone * 8191.0) + uint(m) * 977u;
  float cells = ROCK_CHIPS[m] * 1.15;
  vec2 cut = vec2(q.x, q.y * ROCK_STRETCH[m]) * cells + tone * 37.0;
  StoneChip big = stoneChip(cut, seed);
  StoneChip small = stoneChip(cut * 2.8 + big.tone * 61.0, seed + 5u);
  float patchy = stoneNoise(q * 2.6 + 9.0, seed + 21u);
  float worn = mix(0.3, 1.0, smoothstep(0.35, 0.65, patchy));
  vec2 tilt = (big.tilt + small.tilt * 0.45 * worn) * ROCK_CHIP_TILT[m] * seen;
  vec3 n = normalize(normal + lie * (side * tilt.x + up * tilt.y) + outward * round_);
  vec3 lit = rockSolid(n, fract(tone + (big.tone * 0.6 + small.tone * 0.2) * seen), edge, glow, m);
  float facing = smoothstep(ROCK_LIT_FROM[m], ROCK_LIT_TO[m], dot(n, KEY_LIGHT));
  // The floor throws a little of its light back up at the far side, so that keeps the rock's color.
  lit += ROCK_FILL[m] * (0.4 + 0.9 * max(dot(n.xy, RIM_DIRECTION), 0.0)) * (0.6 + 0.8 * big.tone) * (1.0 - facing) * seen;
  lit *= 1.0 - (0.18 + 0.5 * ROCK_GRIT[m]) * seen * (0.55 * stoneNoise(q * 34.0, seed) + 0.45 * stoneNoise(q * 11.0, seed + 3u) - 0.1);
  float bigPx = big.edge / cells * sizePx;
  float smallPx = small.edge / (cells * 2.8) * sizePx;
  float ridge = max(1.0 - smoothstep(0.4, 1.7, bigPx), 0.45 * worn * (1.0 - smoothstep(0.2, 1.1, smallPx)));
  lit = mix(lit, lit * 0.55, ridge * (1.0 - facing) * seen);
  lit += mix(ROCK_LIT[m], ROCK_IDENTITY[m], 0.6) * ridge * facing * (0.2 + 0.5 * big.pair) * ROCK_BEVEL[m] * seen;
  // The web that burns: hairlines that widen where the heat gathers, and pool where they meet.
  float heat = smoothstep(0.52 - 0.3 * ROCK_BURN[m], 0.86 - 0.2 * ROCK_BURN[m], patchy);
  float gape = max((0.006 + 0.022 * heat) * (1.0 + 1.4 * exp(-big.joint * big.joint / 0.03)) * sizePx, 1.0);
  float open = heat * step(big.pair, 0.62) * seen;
  float hot = 1.0 - smoothstep(gape * 0.35, gape * 0.35 + 0.9, bigPx);
  lit *= 1.0 - 0.55 * open * exp(-bigPx / (gape * 1.6));
  lit += ROCK_VEIN_COLOR[m] * open * (1.5 * hot + 0.4 * exp(-bigPx / (gape * 1.8 + 0.02 * sizePx)));
  if (core) {
    float coals = smoothstep(0.35, 0.8, stoneNoise(q * 7.0, seed + 51u) * 0.7 + 0.4 * patchy);
    lit += ROCK_VEIN_COLOR[m] * (0.1 + 0.6 * coals) * seen;
  }
  // Clear stone is lit from within, most where it is deepest.
  float clear = m == ${ROCK_MINERAL.ice} || m == ${ROCK_MINERAL.crystal} ? 1.0 : 0.25;
  lit += ROCK_VEIN_COLOR[m] * clear * exp(-dot(p, p) / 0.5) * (0.12 + 0.3 * big.tone) * (1.0 - 0.6 * facing) * seen;
  return lit;
}
`;
