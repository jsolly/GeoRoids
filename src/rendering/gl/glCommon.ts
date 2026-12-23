/** GLSL, sizes and uniforms the world renderer's program modules share. */

import { BURST_LIGHT_ROW } from '../scene/burstLights';
import type { SceneFrame } from '../scene/sceneFrame';

export const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

/** Width of the vertex atlas texture, in texels (two texels per vertex). */
export const ATLAS_WIDTH = 1024;

/** The screen's last touch, on the floor and the hero hulls alike: vignette and damage pulse. */
export const POST_GLSL = `
vec3 screenFinish(vec3 c, vec2 uv, float aspect, float damage) {
  float edge = length((uv - 0.5) * vec2(aspect, 1.0)) * 1.05;
  c *= mix(0.55, 1.0, smoothstep(0.95, 0.25, edge));
  return c + vec3(0.95, 0.16, 0.22) * damage * smoothstep(0.35, 1.0, edge) * 0.45;
}`;

/** Upload this frame's burst lights to the bound program (`BURST_LIGHT_GLSL`). */
export function setBurstLights(
  gl: WebGL2RenderingContext,
  lights: WebGLUniformLocation,
  count: WebGLUniformLocation,
  frame: SceneFrame
): void {
  gl.uniform1i(count, frame.burstLightCount);
  if (frame.burstLightCount > 0) {
    gl.uniform4fv(lights, frame.burstLights, 0, frame.burstLightCount * BURST_LIGHT_ROW);
  }
}
