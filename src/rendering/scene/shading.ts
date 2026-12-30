/**
 * The one shading model. Every lit object in both world backends is colored by
 * these constants and functions: the WebGL2 shaders are string-built from them
 * (`SHADING_GLSL`), and the Canvas 2D twin calls `shadeFacet` per facet.
 *
 * Axes are screen axes: x right, y down, z toward the viewer. Colors are display
 * values in 0..1; lit sums may exceed 1 and pass through `tonemapShoulder`.
 */

export type Rgb = [number, number, number];

function normalize3(x: number, y: number, z: number): Rgb {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/** Direction toward the one world-fixed key light, upper left, about 35° above the plane. */
export const KEY_LIGHT: Readonly<Rgb> = normalize3(-0.55, -0.62, 0.58);
/** Share of the vignette a body escapes; the floor under it takes it whole. */
export const VIGNETTE_BODY_SHARE = 0.92;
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
  shadowAlpha: 0.5,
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
  /** 0..1 hit flash toward hot orange. */
  flash: number;
  emissive: Readonly<Rgb>;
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
  const flash = input.flash * input.flash;
  const occlusion = 1 - SHADING.edgeOcclusion * input.edge * input.edge;
  for (const channel of CHANNELS) {
    const ambient =
      SHADING.ambientLow[channel] +
      (SHADING.ambientHigh[channel] - SHADING.ambientLow[channel]) * Math.max(nz, 0);
    out[channel] =
      input.base[channel] * (ambient + lambert * SHADING.diffuse) * occlusion +
      specular * SHADING.specularColor[channel] +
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

export function glslVec2(value: readonly [number, number]): string {
  return `vec2(${glslFloat(value[0])}, ${glslFloat(value[1])})`;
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
vec3 shadeFacet(vec3 n, vec3 base, float gloss, float edge, float flash, vec3 emissive) {
  float lambert = max(dot(n, KEY_LIGHT), 0.0);
  float specular = pow(max(dot(n, HALF_VECTOR), 0.0),
      ${glslFloat(SHADING.specularExponent)} + ${glslFloat(SHADING.specularExponentPerGloss)} * gloss)
    * (${glslFloat(SHADING.specularBase)} + ${glslFloat(SHADING.specularPerGloss)} * gloss);
  vec3 ambient = mix(${glslVec3(SHADING.ambientLow)}, ${glslVec3(SHADING.ambientHigh)}, max(n.z, 0.0));
  float occlusion = 1.0 - ${glslFloat(SHADING.edgeOcclusion)} * edge * edge;
  return base * (ambient + lambert * ${glslFloat(SHADING.diffuse)}) * occlusion
    + specular * ${glslVec3(SHADING.specularColor)} + emissive
    + flash * flash * ${glslVec3(SHADING.flashColor)} * (2.4 + lambert);
}
float tonemapShoulder(float x) {
  const float knee = ${glslFloat(SHADING.shoulderKnee)};
  return x < knee ? x : knee + (1.0 - knee) * (1.0 - exp(-(x - knee) / (1.0 - knee)));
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
  emberColor: [1, 0.42, 0.1] as Rgb,
  emberGain: 1.5,
  emberGloss: 0.6,
  /** A plate gap: a deep shade of the body's own color, with no shine to give its depth away. */
  seamShade: 0.2,
  /** A dock lamp's teal, and how brightly it burns at `glow` 1. */
  lampColor: [0.12, 0.92, 0.86] as Rgb,
  lampGain: 1.7,
  lampGloss: 0.6,
  /** Slate deepens the identity color by this power, under a clear coat. */
  slatePower: 2.1,
  slateGloss: 1.35,
  /** Trims reach full strength at `1 / trimGlowScale` of glow. */
  trimGain: 1.9,
  trimGlowScale: 2.5,
  /** A settlement's iron, the steel its edges are worn to, and its stone, tinted by the identity color. */
  ironTint: [0.16, 0.175, 0.215] as Rgb,
  ironMix: 0.86,
  ironGloss: 0.75,
  steelTint: [0.4, 0.44, 0.52] as Rgb,
  steelMix: 0.8,
  steelGloss: 1.1,
  stoneTint: [0.15, 0.155, 0.185] as Rgb,
  stoneMix: 0.95,
  stoneGloss: 0.1,
  /** Dark paint still shines this much in a burst's light; worn iron and stone only soak it up. */
  burstShine: 0.12,
} as const;

/** The gloss a material brings of its own, by id; the others take the instance's. */
const MATERIAL_GLOSS: Readonly<Record<number, number>> = {
  1: MATERIAL_LOOK.panelGloss,
  2: MATERIAL_LOOK.glassGloss,
  4: MATERIAL_LOOK.metalGloss,
  5: MATERIAL_LOOK.emberGloss,
  6: 0,
  7: MATERIAL_LOOK.lampGloss,
  8: MATERIAL_LOOK.slateGloss,
  11: MATERIAL_LOOK.ironGloss,
  12: MATERIAL_LOOK.steelGloss,
  13: MATERIAL_LOOK.stoneGloss,
};

/** The rim along the flank of a shell turned from the key: how bright, and how far toward white. */
const SHELL = { material: 10, rim: 1.5, white: 0.35 } as const;

/** Add a shell's rim to `out`; every other material keeps the light it has. */
export function addShellRim(
  material: number,
  normal: readonly [number, number, number, number],
  identity: Readonly<Rgb>,
  out: Rgb
): void {
  if (material !== SHELL.material) {
    return;
  }
  const away = Math.max(normal[0] * RIM_DIRECTION[0] + normal[1] * RIM_DIRECTION[1], 0);
  const rim = SHELL.rim * away * (1 - Math.max(normal[2], 0));
  for (const c of CHANNELS) {
    out[c] += rim * (identity[c] + (1 - identity[c]) * SHELL.white);
  }
}

/** What a settlement's plate and stone are cut from, by material id: a tint, and how far it covers the identity color. */
const WORN_BASE = new Map<number, readonly [tint: Readonly<Rgb>, mix: number]>([
  [11, [MATERIAL_LOOK.ironTint, MATERIAL_LOOK.ironMix]],
  [12, [MATERIAL_LOOK.steelTint, MATERIAL_LOOK.steelMix]],
  [13, [MATERIAL_LOOK.stoneTint, MATERIAL_LOOK.stoneMix]],
]);

export interface ResolvedSurface {
  base: Rgb;
  gloss: number;
  emissive: Rgb;
  /** How much of a burst's light it throws back beyond its own color. */
  shine: number;
}

/**
 * Base color, gloss and emissive light of one face, from its mesh material and
 * the instance's identity color. `glow` scales emissive parts.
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
  const worn = WORN_BASE.get(material);
  for (const c of CHANNELS) {
    const id = identity[c];
    if (worn) {
      out.base[c] = (id + (worn[0][c] - id) * worn[1]) * tone;
      out.emissive[c] = 0;
    } else if (material === 1) {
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
      out.base[c] = MATERIAL_LOOK.emberColor[c] * 0.12;
      out.emissive[c] = MATERIAL_LOOK.emberColor[c] * MATERIAL_LOOK.emberGain * glow;
    } else if (material === 6) {
      out.base[c] = id * albedo * MATERIAL_LOOK.seamShade;
      out.emissive[c] = 0;
    } else if (material === 7) {
      out.base[c] = MATERIAL_LOOK.lampColor[c] * 0.12;
      out.emissive[c] = MATERIAL_LOOK.lampColor[c] * MATERIAL_LOOK.lampGain * glow;
    } else if (material === 8) {
      out.base[c] = id ** MATERIAL_LOOK.slatePower * albedo * tone;
      out.emissive[c] = 0;
    } else if (material === 9) {
      out.base[c] = 0;
      out.emissive[c] =
        id * MATERIAL_LOOK.trimGain * Math.min(1, glow * MATERIAL_LOOK.trimGlowScale);
    } else {
      out.base[c] = id * albedo * tone;
      out.emissive[c] = 0;
    }
  }
  out.gloss = MATERIAL_GLOSS[material] ?? gloss;
  out.shine = worn ? 0 : MATERIAL_LOOK.burstShine;
  return out;
}

export const MATERIAL_GLSL = `
vec3 shellRim(float material, vec3 n, vec3 identity) {
  if (material != ${glslFloat(SHELL.material)}) { return vec3(0.0); }
  float away = max(dot(n.xy, RIM_DIRECTION), 0.0);
  return ${glslFloat(SHELL.rim)} * away * (1.0 - max(n.z, 0.0)) * mix(identity, vec3(1.0), ${glslFloat(SHELL.white)});
}
float burstShine(float material) { return material < 10.5 ? ${glslFloat(MATERIAL_LOOK.burstShine)} : 0.0; }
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
    base = ${glslVec3(MATERIAL_LOOK.emberColor)} * 0.12;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.emberGloss)};
    emissive = ${glslVec3(MATERIAL_LOOK.emberColor)} * ${glslFloat(MATERIAL_LOOK.emberGain)} * glow;
  } else if (material == 6.0) {
    base = identity * albedo * ${glslFloat(MATERIAL_LOOK.seamShade)};
    surfaceGloss = 0.0;
  } else if (material == 7.0) {
    base = ${glslVec3(MATERIAL_LOOK.lampColor)} * 0.12;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.lampGloss)};
    emissive = ${glslVec3(MATERIAL_LOOK.lampColor)} * ${glslFloat(MATERIAL_LOOK.lampGain)} * glow;
  } else if (material == 8.0) {
    base = pow(identity, vec3(${glslFloat(MATERIAL_LOOK.slatePower)})) * albedo * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.slateGloss)};
  } else if (material == 9.0) {
    base = vec3(0.0);
    emissive = identity * ${glslFloat(MATERIAL_LOOK.trimGain)} * min(1.0, glow * ${glslFloat(MATERIAL_LOOK.trimGlowScale)});
${[...WORN_BASE]
  .map(
    ([id, [tint, mix]]) => `  } else if (material == ${glslFloat(id)}) {
    base = mix(identity, ${glslVec3(tint)}, ${glslFloat(mix)}) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_GLOSS[id] as number)};`
  )
  .join('\n')}
  } else {
    base = identity * albedo * tone;
  }
}`;

/** Crew hulls: teal for the local pilot, sky blue for teammates, bone for AI Workers, so no worker passes for a pilot. */
export const CREW_LOOK = {
  local: { identity: hexToRgb('#5EEAD4'), gloss: 0.95, albedo: 0.82 },
  teammate: { identity: hexToRgb('#7DD3FC'), gloss: 0.95, albedo: 0.96 },
  worker: { identity: hexToRgb('#D2C6B0'), gloss: 0.8, albedo: 0.74 },
} as const;

export type CrewRole = keyof typeof CREW_LOOK;
