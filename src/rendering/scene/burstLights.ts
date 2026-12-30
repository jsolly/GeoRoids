/**
 * Short lights thrown by impacts: a bolt landing, two rocks knocking, a rock
 * bursting. Each lights every rock and hull near it for a few frames, on the
 * faces turned toward it, in its own color, so a blow is felt by everything
 * around it. `BURST_LIGHT_GLSL` is the light per pixel in the WebGL2 shaders;
 * the Canvas 2D twin calls `burstLightOn` per face.
 */

import { ROCK_LIGHT } from './rockMinerals';
import { glslFloat, type Rgb } from './shading';

/** Lights one frame carries; when full, a stronger light replaces the weakest. */
export const BURST_LIGHTS = 8;
/** x, y, reach, intensity | r, g, b, 0 */
export const BURST_LIGHT_ROW = 8;

/**
 * Share of a thrown light's own color a rock keeps, of a cold light and of a warm one: the rest only
 * lights up what the mineral is.
 */
const KEPT_TINT = { cold: 0.15, warm: 0.85 } as const;
/** How far toward plain white a rock's skin (`lit`) throws a cold light and a warm one back. */
const SKIN_WHITE = { cold: 0.08, warm: 0.4 } as const;

/**
 * `light` as a rock whose key side is `lit` throws it back: gold beside breaking ice shines gold, never
 * lime or cream, but fire turns all it nears orange.
 */
export function rockBurstLight(light: Rgb, lit: Readonly<Rgb>): Rgb {
  const grey = light[0] * 0.3 + light[1] * 0.4 + light[2] * 0.3;
  const warm = Math.min(1, Math.max(0, (light[0] - light[2]) / Math.max(light[0], 1e-4)));
  const kept = KEPT_TINT.cold + (KEPT_TINT.warm - KEPT_TINT.cold) * warm;
  const white = SKIN_WHITE.cold + (SKIN_WHITE.warm - SKIN_WHITE.cold) * warm;
  for (const c of [0, 1, 2] as const) {
    light[c] = (grey + (light[c] - grey) * kept) * (lit[c] + (1 - lit[c]) * white);
  }
  return light;
}

/** Light the bursts in `rows` throw on a face with normal (nx, ny, nz) at world (x, y). */
export function burstLightOn(
  rows: Float32Array,
  count: number,
  x: number,
  y: number,
  nx: number,
  ny: number,
  nz: number,
  out: Rgb
): Rgb {
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  for (let i = 0; i < count; i++) {
    const o = i * BURST_LIGHT_ROW;
    const reach = rows[o + 2] as number;
    const dx = (rows[o] as number) - x;
    const dy = (rows[o + 1] as number) - y;
    const near = Math.max(0, 1 - (dx * dx + dy * dy) / (reach * reach));
    if (near <= 0) {
      continue;
    }
    const length = Math.hypot(dx, dy, ROCK_LIGHT.burstHeight);
    const facing = Math.max(0, (nx * dx + ny * dy + nz * ROCK_LIGHT.burstHeight) / length);
    const light = near * near * facing * (rows[o + 3] as number);
    out[0] += (rows[o + 4] as number) * light;
    out[1] += (rows[o + 5] as number) * light;
    out[2] += (rows[o + 6] as number) * light;
  }
  return out;
}

export const BURST_LIGHT_GLSL = `
uniform vec4 u_bursts[${BURST_LIGHTS * 2}];
uniform int u_burstCount;
vec3 burstLight(vec2 world, vec3 n, float height) {
  vec3 light = vec3(0.0);
  for (int i = 0; i < ${BURST_LIGHTS}; i++) {
    if (i >= u_burstCount) { break; }
    vec4 a = u_bursts[i * 2];
    vec3 d = vec3(a.xy - world, max(${glslFloat(ROCK_LIGHT.burstHeight)} - height, 6.0));
    float near = 1.0 - dot(d.xy, d.xy) / (a.z * a.z);
    if (near <= 0.0) { continue; }
    light += u_bursts[i * 2 + 1].rgb * near * near * a.w * max(dot(n, normalize(d)), 0.0);
  }
  return light;
}
vec3 rockBurstLight(vec3 light, vec3 lit) {
  float warm = clamp((light.r - light.b) / max(light.r, 1e-4), 0.0, 1.0);
  vec3 taken = mix(vec3(dot(light, vec3(0.3, 0.4, 0.3))), light, mix(${glslFloat(KEPT_TINT.cold)}, ${glslFloat(KEPT_TINT.warm)}, warm));
  return taken * mix(lit, vec3(1.0), mix(${glslFloat(SKIN_WHITE.cold)}, ${glslFloat(SKIN_WHITE.warm)}, warm));
}`;
