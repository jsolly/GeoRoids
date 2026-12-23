/** GLSL and sizes the world renderer's program modules share. */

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
