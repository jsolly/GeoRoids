/**
 * How one rock facet is lit, on top of the shared shading model: its mineral
 * surface, the core light inside the crown, the dimming of damage, the white-hot
 * flash of a hit on the facets facing the blow, and the seams damage opens along
 * facet edges. `shadeRockFacet` and `rockSeam` are what the Canvas 2D twin
 * calls; `ROCK_LIGHT_GLSL` is the same arithmetic for the WebGL2 rock shader.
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
const SEAM_SALT = 64;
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
 * How open the damage seam between two corner points is: 0 closed, 1 fully
 * glowing. Seams open along inner edges only; the silhouette never cracks
 * into an outline. At full damage a little over half the inner edges glow.
 */
export function rockSeam(seed: number, a: number, b: number, damage: number): number {
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  if (high < 16) {
    return 0;
  }
  const threshold = rockHash(seed, SEAM_SALT + low * 49 + high);
  return Math.min(1, Math.max(0, (damage * 0.7 - threshold) / 0.12));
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

/** Emissive seam color of a mineral: its identity, saturated, brightened and lifted toward white. */
export function rockSeamColor(identity: Readonly<Rgb>, out: Rgb): Rgb {
  const grey = Math.min(identity[0], identity[1], identity[2]) * ROCK_LIGHT.seamSaturate;
  for (const c of CHANNELS) {
    out[c] = (identity[c] - grey) * ROCK_LIGHT.seamGain + ROCK_LIGHT.seamWhite;
  }
  return out;
}

/**
 * Emissive edge light of a mineral at full strength: its identity with
 * `edgeSaturate` of the grey share pulled out, times `edgeLight`.
 */
export function rockEdgeColor(identity: Readonly<Rgb>, mineral: number, out: Rgb): Rgb {
  const surface = rockSurface(mineral);
  const grey = Math.min(identity[0], identity[1], identity[2]) * surface.edgeSaturate;
  for (const c of CHANNELS) {
    out[c] = (identity[c] - grey) * surface.edgeLight;
  }
  return out;
}

/** How bright a facet's edge light is: full on the silhouette, faded toward the crown. */
export function rockEdgeFade(edge: number): number {
  return 1 - ROCK_LIGHT.edgeCrownFade * (1 - edge);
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
float rockSeam(uint seed, int a, int b, float damage) {
  int low = min(a, b);
  int high = max(a, b);
  if (high < 16) { return 0.0; }
  float threshold = rockHash(seed, uint(${SEAM_SALT} + low * 49 + high));
  return clamp((damage * 0.7 - threshold) / 0.12, 0.0, 1.0);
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
vec3 rockSeamColor(vec3 identity) {
  float grey = min(identity.r, min(identity.g, identity.b)) * ${glslFloat(ROCK_LIGHT.seamSaturate)};
  return (identity - grey) * ${glslFloat(ROCK_LIGHT.seamGain)} + ${glslFloat(ROCK_LIGHT.seamWhite)};
}
vec3 rockEdgeColor(vec3 identity, int m) {
  return (identity - min(identity.r, min(identity.g, identity.b)) * SURFACE_EDGE_SATURATE[m]) * SURFACE_EDGE_LIGHT[m];
}
float rockEdgeFade(float edge) {
  return 1.0 - ${glslFloat(ROCK_LIGHT.edgeCrownFade)} * (1.0 - edge);
}
float rockSeamWidth(float size) {
  return clamp(size * ${glslFloat(ROCK_LIGHT.seamWidth)}, ${glslFloat(ROCK_LIGHT.seamWidthMin)}, ${glslFloat(ROCK_LIGHT.seamWidthMax)});
}
float rockEdgeWidth(float size) {
  return clamp(size * ${glslFloat(ROCK_LIGHT.edgeWidth)}, ${glslFloat(ROCK_LIGHT.edgeWidthMin)}, ${glslFloat(ROCK_LIGHT.edgeWidthMax)});
}`;
