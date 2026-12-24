/**
 * The one shading model. Every lit object in both world backends is colored by
 * these constants and functions: the WebGL2 shaders are string-built from them
 * (`SHADING_GLSL`), and the Canvas 2D twin calls `shadeFacet` per facet.
 *
 * Axes are screen axes: x right, y down, z toward the viewer. Colors are display
 * values in 0..1; lit sums may exceed 1 and pass through `tonemapShoulder`.
 */

import { PALETTE } from '../../constants';

export type Rgb = [number, number, number];

function normalize3(x: number, y: number, z: number): Rgb {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/** Direction toward the one world-fixed key light, upper left, about 35° above the plane. */
export const KEY_LIGHT: Readonly<Rgb> = normalize3(-0.55, -0.62, 0.58);
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/u;
/** Rim lights silhouette faces turned toward the lower right, away from the key. */
export const RIM_DIRECTION = (() => {
  const length = Math.hypot(0.62, 0.78);
  return [0.62 / length, 0.78 / length] as const;
})();
export const HALF_VECTOR: Readonly<Rgb> = normalize3(KEY_LIGHT[0], KEY_LIGHT[1], KEY_LIGHT[2] + 1);

export const SHADING = {
  ambientLow: hexToRgb('#080A14'),
  ambientHigh: hexToRgb('#1F2438'),
  diffuse: 1.15,
  specularColor: [1, 0.96, 0.9] as Rgb,
  specularExponent: 18,
  specularExponentPerGloss: 40,
  specularBase: 0.12,
  specularPerGloss: 0.75,
  /** A metal's specular is its identity color times this. */
  metalSpecularGain: 1.25,
  rimFloor: 0.22,
  rimSide: 1.6,
  rimWhiteMix: 0.35,
  /**
   * Faces low on a part (near its silhouette, where `edge` is 1) take less light:
   * a cheap occlusion that gives every bevel a lit crown and a darker foot.
   */
  edgeOcclusion: 0.38,
  flashColor: [1, 0.42, 0.1] as Rgb,
  /** Darkest and brightest facet tone multipliers. */
  facetJitterFloor: 0.92,
  facetJitterRange: 0.16,
  shoulderKnee: 0.62,
  /** Shadows fall away from the light, down and to the right. */
  shadowAlpha: 0.32,
} as const;

/** Unit xy direction in which drop shadows are offset. */
export const SHADOW_DIRECTION = (() => {
  const length = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
  return [-KEY_LIGHT[0] / length, -KEY_LIGHT[1] / length] as const;
})();

export function hexToRgb(hex: string): Rgb {
  if (!HEX_COLOR.test(hex)) {
    throw new Error(`Shading needs a #RRGGBB color, got ${hex}`);
  }
  return [
    Number.parseInt(hex.slice(1, 3), 16) / 255,
    Number.parseInt(hex.slice(3, 5), 16) / 255,
    Number.parseInt(hex.slice(5, 7), 16) / 255,
  ];
}

/** Deterministic 32-bit hash; `FACET_HASH_GLSL` computes the same value with uint math. */
export function facetHash(a: number, b: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Per-facet tone variation so neighbouring flat faces never merge. */
export function facetJitter(seed: number, facet: number): number {
  return (facetHash(seed, facet) / 4294967296) * SHADING.facetJitterRange;
}

/** Highlight compression shared by the GL composite and the Canvas twin. */
export function tonemapShoulder(value: number): number {
  const knee = SHADING.shoulderKnee;
  return value < knee ? value : knee + (1 - knee) * (1 - Math.exp(-(value - knee) / (1 - knee)));
}

interface FacetInput {
  /** Unit face normal in screen axes. */
  nx: number;
  ny: number;
  nz: number;
  /** Base (albedo) color of the face, jitter already applied. */
  base: Readonly<Rgb>;
  gloss: number;
  /** 1 on the silhouette, 0 deep inside the outline. */
  edge: number;
  /** Identity color; the rim mixes it toward white. */
  identity: Readonly<Rgb>;
  rimStrength: number;
  /** 0..1 hit flash toward hot orange. */
  flash: number;
  emissive: Readonly<Rgb>;
  /** 0: white specular; 1: specular tinted by the identity color, like polished metal. */
  metal: number;
}

const CHANNELS = [0, 1, 2] as const;

/** Light one face. The GLSL `shadeFacet` in `SHADING_GLSL` is the same expression. */
export function shadeFacet(input: FacetInput, out: Rgb): Rgb {
  const { nx, ny, nz } = input;
  const lambert = Math.max(nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2], 0);
  const specularDot = Math.max(nx * HALF_VECTOR[0] + ny * HALF_VECTOR[1] + nz * HALF_VECTOR[2], 0);
  const specular =
    specularDot ** (SHADING.specularExponent + SHADING.specularExponentPerGloss * input.gloss) *
    (SHADING.specularBase + SHADING.specularPerGloss * input.gloss);
  const planar = Math.hypot(nx, ny);
  const side =
    planar > 1e-4
      ? Math.max((nx / planar) * RIM_DIRECTION[0] + (ny / planar) * RIM_DIRECTION[1], 0)
      : 0;
  const rim =
    input.edge ** 3 *
    (SHADING.rimFloor + SHADING.rimSide * side * side * side) *
    (0.4 + 0.6 * (1 - nz)) *
    input.rimStrength;
  const flash = input.flash * input.flash;
  const occlusion = 1 - SHADING.edgeOcclusion * input.edge * input.edge;
  for (const channel of CHANNELS) {
    const ambient =
      SHADING.ambientLow[channel] +
      (SHADING.ambientHigh[channel] - SHADING.ambientLow[channel]) * Math.max(nz, 0);
    const rimColor = input.identity[channel] + (1 - input.identity[channel]) * SHADING.rimWhiteMix;
    const specularColor =
      SHADING.specularColor[channel] +
      (input.identity[channel] * SHADING.metalSpecularGain - SHADING.specularColor[channel]) *
        input.metal;
    out[channel] =
      input.base[channel] * (ambient + lambert * SHADING.diffuse) * occlusion +
      specular * specularColor +
      rimColor * rim +
      input.emissive[channel] +
      flash * SHADING.flashColor[channel] * (2.4 + lambert);
  }
  return out;
}

/** A finite number as a GLSL float literal. */
export function glslFloat(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`GLSL constant must be finite, got ${value}`);
  }
  const text = value.toPrecision(9);
  return text.includes('.') || text.includes('e') ? text : `${text}.0`;
}

export function glslVec3(value: Readonly<Rgb>): string {
  return `vec3(${value.map(glslFloat).join(', ')})`;
}

/** GLSL twin of `facetHash` (GLSL ES 3.0 uint arithmetic wraps modulo 2^32). */
export const FACET_HASH_GLSL = `
// A hash is a sum of its two seeds, stirred: neighbours on a lattice share the sum but for a step.
const uint FACET_A = 374761393u;
const uint FACET_B = 668265263u;
uint facetStir(uint h) {
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}
uint facetHash(uint a, uint b) {
  return facetStir(a * FACET_A + b * FACET_B);
}
float facetJitter(uint seed, uint facet) {
  return float(facetHash(seed, facet)) / 4294967296.0 * ${glslFloat(SHADING.facetJitterRange)};
}`;

/** The shading model as GLSL, built from the constants above. */
export const SHADING_GLSL = `
const vec3 KEY_LIGHT = ${glslVec3(KEY_LIGHT)};
const vec3 HALF_VECTOR = ${glslVec3(HALF_VECTOR)};
const vec2 RIM_DIRECTION = vec2(${glslFloat(RIM_DIRECTION[0])}, ${glslFloat(RIM_DIRECTION[1])});
vec3 shadeFacet(vec3 n, vec3 base, float gloss, float edge, vec3 identity, float rimStrength,
                float flash, vec3 emissive, float metal) {
  float lambert = max(dot(n, KEY_LIGHT), 0.0);
  float specular = pow(max(dot(n, HALF_VECTOR), 0.0),
      ${glslFloat(SHADING.specularExponent)} + ${glslFloat(SHADING.specularExponentPerGloss)} * gloss)
    * (${glslFloat(SHADING.specularBase)} + ${glslFloat(SHADING.specularPerGloss)} * gloss);
  float planar = length(n.xy);
  float side = planar > 1e-4 ? max(dot(n.xy / planar, RIM_DIRECTION), 0.0) : 0.0;
  float rim = edge * edge * edge
    * (${glslFloat(SHADING.rimFloor)} + ${glslFloat(SHADING.rimSide)} * side * side * side)
    * (0.4 + 0.6 * (1.0 - n.z)) * rimStrength;
  vec3 ambient = mix(${glslVec3(SHADING.ambientLow)}, ${glslVec3(SHADING.ambientHigh)}, max(n.z, 0.0));
  vec3 rimColor = mix(identity, vec3(1.0), ${glslFloat(SHADING.rimWhiteMix)});
  float occlusion = 1.0 - ${glslFloat(SHADING.edgeOcclusion)} * edge * edge;
  return base * (ambient + lambert * ${glslFloat(SHADING.diffuse)}) * occlusion
    + specular * mix(${glslVec3(SHADING.specularColor)}, identity * ${glslFloat(SHADING.metalSpecularGain)}, metal)
    + rimColor * rim + emissive
    + flash * flash * ${glslVec3(SHADING.flashColor)} * (2.4 + lambert);
}
float tonemapShoulder(float x) {
  const float knee = ${glslFloat(SHADING.shoulderKnee)};
  return x < knee ? x : knee + (1.0 - knee) * (1.0 - exp(-(x - knee) / (1.0 - knee)));
}`;

/**
 * Navigation beacons strobe: a short flash, then a falling glow down to a pilot
 * level. Port lamps flash first, starboard half a period later and centre-line
 * lamps between, so a hull's lights walk across it. Time is the effects clock.
 */
const BEACON = {
  periodS: 1.15,
  flashS: 0.08,
  decayS: 0.22,
  floor: 0.42,
  /** Beacons farther than this from the long axis (model units) are port or starboard lamps. */
  sideY: 0.05,
  flank: [1, 0.56, 0.13] as Rgb,
  spine: [0.42, 0.4, 0.37] as Rgb,
} as const;

/** Strobe phase (share of a period) of a beacon at model lateral position `y`. */
export function beaconPhase(y: number): 0 | 0.25 | 0.5 {
  return y > BEACON.sideY ? 0 : y < -BEACON.sideY ? 0.5 : 0.25;
}

/** A running light's colour: amber on the flanks, white on the centre line, whoever flies the ship. */
export function beaconColor(y: number): Readonly<Rgb> {
  return Math.abs(y) > BEACON.sideY ? BEACON.flank : BEACON.spine;
}

/** Beacon brightness 0..1 at `time` seconds; `BEACON_GLSL` is the same expression. */
export function beaconStrobe(time: number, phase: number): number {
  const cycle = time / BEACON.periodS + phase;
  const t = (cycle - Math.floor(cycle)) * BEACON.periodS;
  const level = t < BEACON.flashS ? 1 : Math.exp(-(t - BEACON.flashS) / BEACON.decayS);
  return BEACON.floor + (1 - BEACON.floor) * level;
}

export const BEACON_GLSL = `
float beaconPhase(vec3 p) {
  return p.y > ${glslFloat(BEACON.sideY)} ? 0.0 : (p.y < ${glslFloat(-BEACON.sideY)} ? 0.5 : 0.25);
}
float beaconStrobe(float time, float phase) {
  float t = fract(time / ${glslFloat(BEACON.periodS)} + phase) * ${glslFloat(BEACON.periodS)};
  float level = t < ${glslFloat(BEACON.flashS)} ? 1.0 : exp(-(t - ${glslFloat(BEACON.flashS)}) / ${glslFloat(BEACON.decayS)});
  return ${glslFloat(BEACON.floor)} + ${glslFloat(1 - BEACON.floor)} * level;
}
/** A beacon's colour (\`beaconColor\`) at its strobe's brightness. */
vec3 beaconLight(float time, vec3 p) {
  return (abs(p.y) > ${glslFloat(BEACON.sideY)} ? ${glslVec3(BEACON.flank)} : ${glslVec3(BEACON.spine)})
    * beaconStrobe(time, beaconPhase(p));
}`;

/** Surface looks per mesh material id (see `MESH_MATERIAL`). */
const MATERIAL_LOOK = {
  panelTint: [0.11, 0.13, 0.17] as Rgb,
  panelMix: 0.72,
  panelGloss: 0.7,
  glassBase: [0.04, 0.1, 0.16] as Rgb,
  glassGloss: 1.6,
  glassGlow: 0.25,
  emissiveGain: 1.6,
  emissiveLift: 0.45,
  metalTint: [0.7, 0.75, 0.83] as Rgb,
  metalMix: 0.62,
  metalGloss: 1.15,
  /** Paint deepens the identity color by this power, so pastel crew colors read saturated. */
  paintPower: 2.1,
  paintGloss: 1.35,
  /** A plate gap: a deep shade of the hull's own color, with no shine to give its depth away. */
  seamShade: 0.2,
  /** Livery gold, deep enough to stay gold under the key light. */
  liveryBase: [0.86, 0.5, 0.07] as Rgb,
  trimGain: 1.9,
  /** Trims reach full strength at this glow, so idling engines leave the running lights on. */
  trimGlowScale: 2.5,
  /** Beacons: bright enough to bloom at the flash; `beaconColor` tints them. */
  beaconGain: 3.2,
  /** An empty cargo cell: a crew-tinted steel hatch, darker than the frames round it. */
  cargoTint: [0.16, 0.18, 0.22] as Rgb,
  cargoMix: 0.72,
  cargoTone: 0.8,
  cargoGloss: 0.9,
  /** Callsign enamel: the pilot's callsign color laid on as paint of its own, brighter than `paint`. */
  accentPower: 1.8,
  accentGloss: 1.2,
  /** Ceramic heat tiles and markings: off-white, faintly tinted by the crew color. */
  ceramicTint: [0.95, 0.97, 1] as Rgb,
  ceramicMix: 0.86,
  ceramicGloss: 0.6,
  /**
   * The lining of an engine bell: a low flame in the pilot's own color while the engine idles
   * (`ENGINE_IDLE_GLOW`), glowing amber as thrust soaks it with heat and cooling back after.
   */
  emberColor: [1, 0.42, 0.1] as Rgb,
  emberGain: 1.7,
  pilotFlame: 0.75,
} as const;

/** A loaded cargo cell: a gold crate (the loot color) that glows faintly, brighter as the full hold pulses. */
const CARGO_CRATE = {
  base: hexToRgb(PALETTE.LOOT),
  baseGain: 0.85,
  gloss: 1.2,
  /** Emissive share of the crate color at lamp 1. */
  glow: 0.32,
} as const;

/** The `glow` of a hull whose engine idles: running lights and pilot flames on, no heat in the bells. */
export const ENGINE_IDLE_GLOW = 0.3;

export interface ResolvedSurface {
  base: Rgb;
  gloss: number;
  emissive: Rgb;
}

/**
 * Base color, gloss and emissive light of one face, from its mesh material and
 * the instance's identity color. `glow` scales emissive parts (engines idle low).
 * `GLSL resolveSurface` in `MATERIAL_GLSL` is the same mapping.
 */
export function resolveSurface(
  material: number,
  jitter: number,
  identity: Readonly<Rgb>,
  albedo: number,
  gloss: number,
  glow: number,
  out: ResolvedSurface
): ResolvedSurface {
  const tone = SHADING.facetJitterFloor + jitter;
  for (const c of CHANNELS) {
    const id = identity[c];
    if (material === 1) {
      out.base[c] = (id + (MATERIAL_LOOK.panelTint[c] - id) * MATERIAL_LOOK.panelMix) * tone;
      out.emissive[c] = 0;
    } else if (material === 2) {
      out.base[c] = MATERIAL_LOOK.glassBase[c] * tone;
      out.emissive[c] = id * MATERIAL_LOOK.glassGlow * glow;
    } else if (material === 3) {
      out.base[c] = 0;
      out.emissive[c] = (id * MATERIAL_LOOK.emissiveGain + MATERIAL_LOOK.emissiveLift) * glow;
    } else if (material === 4) {
      out.base[c] = (id + (MATERIAL_LOOK.metalTint[c] - id) * MATERIAL_LOOK.metalMix) * tone;
      out.emissive[c] = 0;
    } else if (material === 5) {
      out.base[c] = 0;
      out.emissive[c] =
        id * MATERIAL_LOOK.trimGain * Math.min(1, glow * MATERIAL_LOOK.trimGlowScale);
    } else if (material === 6) {
      out.base[c] = id ** MATERIAL_LOOK.paintPower * albedo * tone;
      out.emissive[c] = 0;
    } else if (material === 7) {
      out.base[c] = 0;
      out.emissive[c] = MATERIAL_LOOK.beaconGain * Math.min(1, glow * MATERIAL_LOOK.trimGlowScale);
    } else if (material === 8) {
      out.base[c] =
        (id + (MATERIAL_LOOK.cargoTint[c] - id) * MATERIAL_LOOK.cargoMix) * MATERIAL_LOOK.cargoTone;
      out.emissive[c] = 0;
    } else if (material === 9) {
      out.base[c] = id ** MATERIAL_LOOK.accentPower * tone;
      out.emissive[c] = 0;
    } else if (material === 10) {
      out.base[c] = (id + (MATERIAL_LOOK.ceramicTint[c] - id) * MATERIAL_LOOK.ceramicMix) * tone;
      out.emissive[c] = 0;
    } else if (material === 11) {
      out.base[c] = MATERIAL_LOOK.emberColor[c] * 0.12;
      const heat = Math.max(0, (glow - ENGINE_IDLE_GLOW) / (1 - ENGINE_IDLE_GLOW));
      const pilot = id * MATERIAL_LOOK.pilotFlame * Math.min(1, glow / ENGINE_IDLE_GLOW);
      out.emissive[c] =
        pilot * (1 - heat) + MATERIAL_LOOK.emberColor[c] * MATERIAL_LOOK.emberGain * heat;
    } else if (material === 12) {
      out.base[c] = id * albedo * MATERIAL_LOOK.seamShade;
      out.emissive[c] = 0;
    } else if (material === 13) {
      out.base[c] = MATERIAL_LOOK.liveryBase[c] * tone;
      out.emissive[c] = 0;
    } else {
      out.base[c] = id * albedo * tone;
      out.emissive[c] = 0;
    }
  }
  out.gloss =
    material === 1
      ? MATERIAL_LOOK.panelGloss
      : material === 2
        ? MATERIAL_LOOK.glassGloss
        : material === 4
          ? MATERIAL_LOOK.metalGloss
          : material === 6 || material === 13
            ? MATERIAL_LOOK.paintGloss
            : material === 8
              ? MATERIAL_LOOK.cargoGloss
              : material === 9
                ? MATERIAL_LOOK.accentGloss
                : material === 10 || material === 11
                  ? MATERIAL_LOOK.ceramicGloss
                  : material === 12
                    ? 0
                    : gloss;
  return out;
}

/**
 * Light a cargo cell (`MESH_MATERIAL.cargo`) as a gold crate once the hold's
 * `fill` (0..1) passes its place in the fill order (`order`, its tone fraction).
 * `lamp` scales the crate's glow: 1 normally, pulsing while the hold is full.
 * `GLSL fillCargoCell` is the same rule.
 */
export function fillCargoCell(
  order: number,
  fill: number,
  lamp: number,
  out: ResolvedSurface
): ResolvedSurface {
  if (fill > order) {
    for (const c of CHANNELS) {
      out.base[c] = CARGO_CRATE.base[c] * CARGO_CRATE.baseGain;
      out.emissive[c] = CARGO_CRATE.base[c] * CARGO_CRATE.glow * lamp;
    }
    out.gloss = CARGO_CRATE.gloss;
  }
  return out;
}

export const MATERIAL_GLSL = `
void resolveSurface(float material, float jitter, vec3 identity, float albedo, float gloss, float glow,
                    out vec3 base, out float surfaceGloss, out vec3 emissive) {
  float tone = ${glslFloat(SHADING.facetJitterFloor)} + jitter;
  surfaceGloss = gloss;
  emissive = vec3(0.0);
  if (material == 1.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.panelTint)}, ${glslFloat(MATERIAL_LOOK.panelMix)}) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.panelGloss)};
  } else if (material == 2.0) {
    base = ${glslVec3(MATERIAL_LOOK.glassBase)} * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.glassGloss)};
    emissive = identity * ${glslFloat(MATERIAL_LOOK.glassGlow)} * glow;
  } else if (material == 3.0) {
    base = vec3(0.0);
    emissive = (identity * ${glslFloat(MATERIAL_LOOK.emissiveGain)} + ${glslFloat(MATERIAL_LOOK.emissiveLift)}) * glow;
  } else if (material == 4.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.metalTint)}, ${glslFloat(MATERIAL_LOOK.metalMix)}) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.metalGloss)};
  } else if (material == 5.0) {
    base = vec3(0.0);
    emissive = identity * ${glslFloat(MATERIAL_LOOK.trimGain)} * min(1.0, glow * ${glslFloat(MATERIAL_LOOK.trimGlowScale)});
  } else if (material == 6.0) {
    base = pow(identity, vec3(${glslFloat(MATERIAL_LOOK.paintPower)})) * albedo * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.paintGloss)};
  } else if (material == 7.0) {
    base = vec3(0.0);
    emissive = vec3(${glslFloat(MATERIAL_LOOK.beaconGain)}) * min(1.0, glow * ${glslFloat(MATERIAL_LOOK.trimGlowScale)});
  } else if (material == 8.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.cargoTint)}, ${glslFloat(MATERIAL_LOOK.cargoMix)}) * ${glslFloat(MATERIAL_LOOK.cargoTone)};
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.cargoGloss)};
  } else if (material == 9.0) {
    base = pow(identity, vec3(${glslFloat(MATERIAL_LOOK.accentPower)})) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.accentGloss)};
  } else if (material == 10.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.ceramicTint)}, ${glslFloat(MATERIAL_LOOK.ceramicMix)}) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.ceramicGloss)};
  } else if (material == 11.0) {
    base = ${glslVec3(MATERIAL_LOOK.emberColor)} * 0.12;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.ceramicGloss)};
    float heat = max(0.0, (glow - ${glslFloat(ENGINE_IDLE_GLOW)}) / ${glslFloat(1 - ENGINE_IDLE_GLOW)});
    emissive = identity * ${glslFloat(MATERIAL_LOOK.pilotFlame)} * min(1.0, glow / ${glslFloat(ENGINE_IDLE_GLOW)}) * (1.0 - heat)
      + ${glslVec3(MATERIAL_LOOK.emberColor)} * ${glslFloat(MATERIAL_LOOK.emberGain)} * heat;
  } else if (material == 12.0) {
    base = identity * albedo * ${glslFloat(MATERIAL_LOOK.seamShade)};
    surfaceGloss = 0.0;
  } else if (material == 13.0) {
    base = ${glslVec3(MATERIAL_LOOK.liveryBase)} * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.paintGloss)};
  } else {
    base = identity * albedo * tone;
  }
}`;

/** The `accent` enamel as a plain colour, for markings painted on another material. */
export const ENAMEL_GLSL = `
vec3 crewEnamel(vec3 identity) { return pow(identity, vec3(${glslFloat(MATERIAL_LOOK.accentPower)})); }`;

export const CARGO_GLSL = `
void fillCargoCell(float order, float fill, float lamp, inout vec3 base, inout float surfaceGloss,
                   inout vec3 emissive) {
  if (fill > order) {
    base = ${glslVec3(CARGO_CRATE.base)} * ${glslFloat(CARGO_CRATE.baseGain)};
    emissive = ${glslVec3(CARGO_CRATE.base)} * ${glslFloat(CARGO_CRATE.glow)} * lamp;
    surfaceGloss = ${glslFloat(CARGO_CRATE.gloss)};
  }
}`;

/** Crew hulls: teal for the local pilot, sky blue for teammates, bone for AI Workers, so no worker passes for a pilot. */
export const CREW_LOOK = {
  local: { identity: hexToRgb('#5EEAD4'), gloss: 0.95, albedo: 0.82 },
  teammate: { identity: hexToRgb('#7DD3FC'), gloss: 0.95, albedo: 0.96 },
  worker: { identity: hexToRgb('#D2C6B0'), gloss: 0.8, albedo: 0.74 },
} as const;

export type CrewRole = keyof typeof CREW_LOOK;
