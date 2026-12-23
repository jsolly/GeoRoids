/**
 * How one rock facet is lit, on top of the shared shading model: its mineral
 * surface, the core light inside the crown, the dimming of damage, the glow a
 * hit leaves on the facets nearest the blow, creases and the rim line.
 * `shadeRockFacet` is what the Canvas 2D twin calls; `ROCK_LIGHT_GLSL` is the same arithmetic for the WebGL2 rock shader.
 * `ROCK_PIXEL_GLSL` adds what changes across a facet: the fissure network,
 * the translucent heart, the glassy edge, the sharp or brushed glint, grit,
 * the burning spot a bolt leaves; `rockHeatColor` is the white heat of a rock
 * about to shatter. The twin paints the same terms as gradients and strokes.
 */

import { rockHash } from './rockGeometry';
import { ROCK_LIGHT, rockSurface } from './rockMinerals';
import {
  glslFloat,
  glslVec3,
  HALF_VECTOR,
  type Rgb,
  RIM_DIRECTION,
  SHADING,
  shadeFacet,
} from './shading';

interface RockFacetInput {
  /** Unit face normal in screen axes (turned with the rock). */
  nx: number;
  ny: number;
  nz: number;
  /** Facet centroid in rock-local units, before the turn: where it faces. */
  cx: number;
  cy: number;
  /** Mean rim weight of the corners: 1 on the silhouette, 0 at the apex. */
  edge: number;
  /** Shared per-facet tone jitter (`facetJitter`). */
  jitter: number;
  mineral: number;
  identity: Readonly<Rgb>;
  gloss: number;
  albedo: number;
  /** 0..1 lost health. */
  damage: number;
  /** Core light this frame: the mineral's breathing core plus any surge glow. */
  glow: number;
  /** 0..1 hit flash and the rock-local unit direction it came from. */
  flash: number;
  hitX: number;
  hitY: number;
}

const surfaceBase: Rgb = [0, 0, 0];
const surfaceEmissive: Rgb = [0, 0, 0];
const CHANNELS = [0, 1, 2] as const;
const CREASE_SALT = 96;
const MID_TONE = SHADING.facetJitterFloor + SHADING.facetJitterRange * 0.5;

/** Share of a hit's flash one facet takes: the whole rock a little, the facing side most. */
function rockFlashShare(cx: number, cy: number, hitX: number, hitY: number): number {
  const reach = Math.hypot(cx, cy);
  const facing = reach > 1e-4 ? Math.max((cx * hitX + cy * hitY) / reach, 0) : 0;
  return (
    ROCK_LIGHT.flashFloor +
    (1 - ROCK_LIGHT.flashFloor) * facing ** ROCK_LIGHT.flashFocus * Math.min(1, reach / 0.45)
  );
}

/** Light one rock facet. The GLSL `shadeRockFacet` in `ROCK_LIGHT_GLSL` is the same expression. */
export function shadeRockFacet(input: RockFacetInput, out: Rgb): Rgb {
  const surface = rockSurface(input.mineral);
  const tone = MID_TONE + (input.jitter - SHADING.facetJitterRange * 0.5) * surface.grain;
  const dim = 1 - ROCK_LIGHT.damageDim * input.damage;
  const inside = (1 - input.edge) * (1 - input.edge);
  for (const c of CHANNELS) {
    surfaceBase[c] = input.identity[c] * surface.body[c] * input.albedo * tone * dim;
    surfaceEmissive[c] = input.identity[c] * input.glow * inside;
  }
  shadeFacet(
    {
      nx: input.nx,
      ny: input.ny,
      nz: input.nz,
      base: surfaceBase,
      gloss: input.gloss,
      edge: input.edge,
      identity: input.identity,
      rimStrength: 1,
      flash: 0,
      emissive: surfaceEmissive,
      metal: surface.metal,
    },
    out
  );
  const toward = Math.max(
    input.nx * HALF_VECTOR[0] + input.ny * HALF_VECTOR[1] + input.nz * HALF_VECTOR[2],
    0
  );
  const sheen = surface.sheen * toward ** ROCK_LIGHT.sheenExponent * dim;
  const flash =
    input.flash > 0
      ? input.flash *
        rockFlashShare(input.cx, input.cy, input.hitX, input.hitY) *
        ROCK_LIGHT.flashGain
      : 0;
  for (const c of CHANNELS) {
    const hot = SHADING.flashColor[c];
    out[c] =
      (out[c] as number) +
      input.identity[c] * surface.body[c] * sheen +
      (hot + (input.identity[c] - hot) * ROCK_LIGHT.flashTint) * flash;
  }
  return out;
}

/**
 * How dark the crease along the edge between two corner points is: a seeded
 * share of a mineral's inner edges crease at its `edgeDark`, the rest stay
 * smooth, so chunks and plates read instead of a uniform mesh. The silhouette
 * never creases; it carries the rim line.
 */
export function rockCrease(seed: number, mineral: number, a: number, b: number): number {
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  const surface = rockSurface(mineral);
  if (high < 16 || surface.edgeDark <= 0) {
    return 0;
  }
  return rockHash(seed, CREASE_SALT + low * 49 + high) < surface.crease ? surface.edgeDark : 0;
}

/**
 * Rim line on a silhouette edge (both corners on the outline): the mineral's
 * `rimLine`, full on the side facing `RIM_DIRECTION` (away from the key) and
 * `rimLineFloor` of it facing the key. (mx, my) is the edge midpoint, turned
 * with the rock, so the lit side stays fixed in the world as the rock spins.
 */
export function rockRimLine(mineral: number, a: number, b: number, mx: number, my: number): number {
  if (a >= 16 || b >= 16) {
    return 0;
  }
  const reach = Math.hypot(mx, my);
  const side =
    reach > 1e-4 ? Math.max((mx * RIM_DIRECTION[0] + my * RIM_DIRECTION[1]) / reach, 0) : 0;
  return (
    rockSurface(mineral).rimLine *
    (ROCK_LIGHT.rimLineFloor + (1 - ROCK_LIGHT.rimLineFloor) * side * side)
  );
}

/** Rim line color: the identity lifted toward white the way the shared rim is. */
export function rockRimColor(identity: Readonly<Rgb>, out: Rgb): Rgb {
  for (const c of CHANNELS) {
    out[c] = identity[c] + (1 - identity[c]) * SHADING.rimWhiteMix;
  }
  return out;
}

/** The light that burns in a mineral's fissures. */
export function rockVeinColor(mineral: number): Readonly<Rgb> {
  return rockSurface(mineral).veinColor;
}

/** How bright a rock's fissures burn: the mineral's own light plus what damage opens. */
export function rockVeinStrength(mineral: number, damage: number, spread: number): number {
  return rockSurface(mineral).vein + ROCK_LIGHT.veinDamage * damage * spread;
}

/** White-hot color of heat, keeping `heatTint` of the mineral's hue. */
export function rockHeatColor(identity: Readonly<Rgb>, out: Rgb): Rgb {
  for (const c of CHANNELS) {
    const hot = ROCK_LIGHT.heatColor[c] as number;
    out[c] = hot + (identity[c] * hot - hot) * ROCK_LIGHT.heatTint;
  }
  return out;
}

/** Expects `SHADING_GLSL`, `ROCK_GEOMETRY_GLSL` (tables and `rockHash`) before inclusion. */
export const ROCK_LIGHT_GLSL = `
float rockFlashShare(vec2 c, vec2 hit) {
  float reach = length(c);
  float facing = reach > 1e-4 ? max(dot(c, hit) / reach, 0.0) : 0.0;
  return ${glslFloat(ROCK_LIGHT.flashFloor)} + ${glslFloat(1 - ROCK_LIGHT.flashFloor)}
    * pow(facing, ${glslFloat(ROCK_LIGHT.flashFocus)}) * min(1.0, reach / 0.45);
}
vec3 shadeRockFacet(vec3 n, vec2 c, float edge, float jitter, int m, vec3 identity, float gloss,
                    float albedo, float damage, float glow, float flash, vec2 hit) {
  float tone = ${glslFloat(MID_TONE)} + (jitter - ${glslFloat(SHADING.facetJitterRange * 0.5)}) * SURFACE_GRAIN[m];
  float dim = 1.0 - ${glslFloat(ROCK_LIGHT.damageDim)} * damage;
  float inside = (1.0 - edge) * (1.0 - edge);
  vec3 color = shadeFacet(n, identity * SURFACE_BODY[m] * albedo * tone * dim, gloss, edge, identity, 1.0, 0.0,
                          identity * glow * inside, SURFACE_METAL[m]);
  float sheen = SURFACE_SHEEN[m] * pow(max(dot(n, HALF_VECTOR), 0.0), ${glslFloat(ROCK_LIGHT.sheenExponent)}) * dim;
  float lit = flash > 0.0 ? flash * rockFlashShare(c, hit) * ${glslFloat(ROCK_LIGHT.flashGain)} : 0.0;
  return color + identity * SURFACE_BODY[m] * sheen + mix(${glslVec3(SHADING.flashColor)}, identity, ${glslFloat(ROCK_LIGHT.flashTint)}) * lit;
}
float rockCrease(uint seed, int m, int a, int b) {
  int low = min(a, b);
  int high = max(a, b);
  if (high < 16 || SURFACE_EDGE_DARK[m] <= 0.0) { return 0.0; }
  return rockHash(seed, uint(${CREASE_SALT} + low * 49 + high)) < SURFACE_CREASE[m] ? SURFACE_EDGE_DARK[m] : 0.0;
}
float rockRimLine(int m, int a, int b, vec2 mid) {
  if (a >= 16 || b >= 16) { return 0.0; }
  float reach = length(mid);
  float side = reach > 1e-4 ? max(dot(mid / reach, RIM_DIRECTION), 0.0) : 0.0;
  return SURFACE_RIM_LINE[m] * (${glslFloat(ROCK_LIGHT.rimLineFloor)} + ${glslFloat(1 - ROCK_LIGHT.rimLineFloor)} * side * side);
}
vec3 rockRimColor(vec3 identity) {
  return identity + (1.0 - identity) * ${glslFloat(SHADING.rimWhiteMix)};
}
float rockEdgeWidth(float size) {
  return clamp(size * ${glslFloat(ROCK_LIGHT.edgeWidth)}, ${glslFloat(ROCK_LIGHT.edgeWidthMin)}, ${glslFloat(ROCK_LIGHT.edgeWidthMax)});
}`;

/**
 * Expects `SHADING_GLSL`, `ROCK_MINERAL_GLSL`, `rockHash` and `ROCK_VEIN_GLSL` before inclusion. Light that
 * varies across a facet, added to its flat color `c` at rock-local `p`:
 * `n` is the facet normal and `turn` (cos, sin) the rock's angle, both in
 * screen axes; `sizePx` is the rock's radius in device pixels.
 */
export const ROCK_PIXEL_GLSL = `
vec3 rockHeatColor(vec3 identity) {
  vec3 hot = ${glslVec3(ROCK_LIGHT.heatColor)};
  return hot + (identity * hot - hot) * ${glslFloat(ROCK_LIGHT.heatTint)};
}
float rockNoise(vec2 q, uint seed) {
  vec2 i = floor(q);
  vec2 f = q - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  uint x = uint(int(i.x) + 4096);
  uint y = uint(int(i.y) + 4096);
  float a = rockHash(seed + x * 131u, y);
  float b = rockHash(seed + (x + 1u) * 131u, y);
  float c = rockHash(seed + x * 131u, y + 1u);
  float d = rockHash(seed + (x + 1u) * 131u, y + 1u);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
vec3 rockPixel(vec3 c, vec2 p, vec3 n, vec2 turn, float sizePx, int m, uint seed, vec3 identity,
               float damage, float flash, vec2 hit, vec2 struck) {
  float r = min(length(p), 1.0);
  // Damage dims the body's own light too (glint, heart, glassy edge), so the burning cracks carry a failing rock.
  float dim = 1.0 - ${glslFloat(ROCK_LIGHT.damageDim)} * damage;
  if (SURFACE_GRIT[m] > 0.0) {
    // Rough stone: smooth grain about two pixels across over a coarser mottle, never blocky.
    float cells = clamp(sizePx / ${glslFloat(ROCK_LIGHT.gritPixels)}, 4.0, 64.0);
    float grain = 0.6 * rockNoise(p * cells, seed) + 0.4 * rockNoise(p * 3.1 + 17.0, seed + 7u);
    c *= 1.0 - SURFACE_GRIT[m] * grain;
  }
  // A rounded normal for the glint, so it is a point of light rather than a lit facet.
  vec3 domed = normalize(vec3(p * 0.9, sqrt(max(1.0 - r * r, 0.0)) + 0.25));
  vec3 bent = normalize(mix(n, vec3(turn.x * domed.x - turn.y * domed.y, turn.y * domed.x + turn.x * domed.y, domed.z),
                            SURFACE_SMOOTH[m]));
  float glint = pow(max(dot(bent, HALF_VECTOR), 0.0), SURFACE_GLINT_EXPONENT[m]) * SURFACE_GLINT[m];
  if (SURFACE_ANISO[m] > 0.0) {
    // Brushed plates: the gleam is a streak along the brushing, broken by a soft grain across it.
    float a = rockHash(seed, 150u) * 3.14159265;
    vec2 brush = vec2(cos(a), sin(a));
    vec3 along = vec3(turn.x * brush.x - turn.y * brush.y, turn.y * brush.x + turn.x * brush.y, 0.0);
    along = normalize(along - bent * dot(bent, along) + vec3(0.0, 0.0, 1e-4));
    float th = dot(along, HALF_VECTOR);
    float streak = pow(sqrt(max(1.0 - th * th, 0.0)), SURFACE_GLINT_EXPONENT[m]);
    float across = dot(p, vec2(-brush.y, brush.x)) * ${glslFloat(ROCK_LIGHT.brushCells)};
    float bands = 0.55 + 0.45 * rockNoise(vec2(across, 0.5), seed + 151u);
    // A hard specular point rides on the streak: polished metal, not satin.
    float point = pow(max(dot(bent, HALF_VECTOR), 0.0), SURFACE_GLINT_EXPONENT[m] * 3.0) * 1.6;
    glint = mix(glint, (streak * bands + point) * SURFACE_GLINT[m], SURFACE_ANISO[m]);
  }
  c += mix(vec3(1.0, 0.97, 0.92), identity * 1.25, SURFACE_METAL[m]) * glint * dim;
  vec3 deep = identity * SURFACE_BODY[m];
  // Translucent bodies: light from the heart, and a glassy lift toward the silhouette.
  c += deep * SURFACE_INNER[m] * pow(1.0 - r, 1.6) * dim;
  c += mix(identity, vec3(1.0), 0.35) * SURFACE_FRESNEL[m] * pow(r, 5.0) * dim;
  // Fissures: the cell boundaries of the vein network, burning as damage spreads them.
  float spread = rockFaultSpread(seed, p, damage, struck);
  vec3 veinLight = SURFACE_VEIN_COLOR[m];
  float strength = SURFACE_VEIN[m] + ${glslFloat(ROCK_LIGHT.veinDamage)} * damage * spread;
  if (strength > 0.0 || SURFACE_VEIN_LIP[m] > 0.0) {
    vec2 vein = rockVein(p, seed, int(SURFACE_VEIN_SITES[m] + 0.5));
    float widthPx = SURFACE_VEIN_WIDTH[m] * (1.0 + ${glslFloat(ROCK_LIGHT.veinDamageWidth)} * damage * spread) * sizePx;
    float drawn = max(widthPx, ${glslFloat(ROCK_LIGHT.veinMinPixels)});
    float coverage = min(1.0, ${glslFloat(ROCK_LIGHT.veinCoverageFloor)}
      + ${glslFloat(1 - ROCK_LIGHT.veinCoverageFloor)} * widthPx / ${glslFloat(ROCK_LIGHT.veinMinPixels)});
    float d = vein.x * sizePx;
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.5, d)) * coverage;
    float glow = exp(-(d * d) / max(drawn * drawn * ${glslFloat(ROCK_LIGHT.veinGlow * ROCK_LIGHT.veinGlow)}, 1e-4)) * 0.45;
    float lip = (1.0 - smoothstep(drawn * 1.2, drawn * 2.4 + 1.0, d)) * SURFACE_VEIN_LIP[m] * coverage;
    c *= 1.0 - lip;
    c += veinLight * strength * vein.y * (core + glow);
  }
  // The fine crackle between the veins, once the rock is big enough on screen to carry it.
  float fine = smoothstep(${glslFloat(ROCK_LIGHT.crackleFromPixels)}, ${glslFloat(ROCK_LIGHT.crackleFullPixels)}, sizePx);
  float crackle = (SURFACE_CRACKLE[m] + ${glslFloat(ROCK_LIGHT.crackleDamage)} * damage * spread) * fine;
  if (crackle > 0.0) {
    vec2 k = rockCrackle(p, seed, SURFACE_CRACKLE_SCALE[m]);
    float widthPx = SURFACE_VEIN_WIDTH[m] * ${glslFloat(ROCK_LIGHT.crackleWidth)} * (1.0 + ${glslFloat(ROCK_LIGHT.veinDamageWidth)} * damage * spread) * sizePx;
    float drawn = max(widthPx, ${glslFloat(ROCK_LIGHT.veinMinPixels)});
    float coverage = min(1.0, widthPx / ${glslFloat(ROCK_LIGHT.veinMinPixels)});
    float d = k.x * sizePx;
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.5, d)) * coverage;
    float glow = exp(-(d * d) / max(drawn * drawn * 6.0, 1e-4)) * 0.3;
    c += veinLight * crackle * k.y * (core + glow);
  }
  if (flash > 0.0) {
    // The bolt's burning spot, with a bloom round it, just inside the struck rim.
    vec2 at = hit * ${glslFloat(ROCK_LIGHT.spotInset)};
    float q = dot(p - at, p - at);
    vec3 hot = mix(${glslVec3(SHADING.flashColor)}, vec3(1.0, 0.95, 0.85), 0.55);
    c += hot * flash * (${glslFloat(ROCK_LIGHT.spotGain)} * exp(-q / ${glslFloat(ROCK_LIGHT.spotCore)})
                        + ${glslFloat(ROCK_LIGHT.bloomGain)} * exp(-q / ${glslFloat(ROCK_LIGHT.spotBloom)}));
  }
  return c;
}`;
