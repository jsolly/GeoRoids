/** GLSL, sizes and uniforms the world renderer's program modules share. */

import { BURST_LIGHT_ROW } from '../scene/burstLights';
import type { SceneFrame } from '../scene/sceneFrame';
import { glslFloat, VIGNETTE_BODY_SHARE } from '../scene/shading';

export const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

/** Width of the vertex atlas texture, in texels (two texels per vertex). */
export const ATLAS_WIDTH = 1024;

/**
 * The screen's last touch, on the floor and the hero hulls alike: the vignette. The floor falls
 * dark toward the edges; a body there (`body`, its cover) keeps most of its light, so what flies
 * in from outside is seen at once.
 */
export const POST_GLSL = `
vec3 screenFinish(vec3 c, vec2 uv, float aspect, float body) {
  float edge = length((uv - 0.5) * vec2(aspect, 1.0)) * 1.05;
  float dark = 0.45 * smoothstep(0.25, 0.95, edge);
  return c * (1.0 - dark * (1.0 - ${glslFloat(VIGNETTE_BODY_SHARE)} * body));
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
