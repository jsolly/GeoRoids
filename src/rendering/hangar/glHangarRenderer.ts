/**
 * WebGL2 hangar stage: the hero model with a perspective matrix and a depth
 * buffer over its landing pad (art canon, "Menu stage in both backends").
 * Facets are lit by the GLSL built from `../scene/shading.ts` plus the stage
 * light of `./hangarLight.ts`, so this renderer and `CanvasHangarRenderer`
 * agree on every color. A frame draws the pad's deck, the model mirrored in
 * it, the pad's grid, lights and contact shadow, the model itself, and then
 * the stage's additive light: engine cores, seam tethers, seat flashes and
 * sparks.
 */

import { MATERIAL_GLSL, SHADING_GLSL } from '../scene/shading';
import { HANGAR_FLOOR, type HangarLook } from './hangarFloor';
import { STAGE_LIGHT, STAGE_LIGHT_GLSL } from './hangarLight';
import { STAGE_FLOATS, STAGE_FLOOR_Z, type StagePart } from './hangarModel';
import type { HangarFrame, StageGlow } from './hangarStage';

const HEADER = `#version 300 es
precision highp float;
`;

const f = (value: number) => value.toFixed(4);
const v3 = (value: readonly number[]) => `vec3(${value.map(f).join(', ')})`;

const FACET_VERTEX = `${HEADER}
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_info; // tone, edge
uniform mat4 u_viewProjection;
uniform mat4 u_model;
uniform mat3 u_normalToShade;
uniform vec2 u_shake;
uniform float u_reflect;
flat out vec3 v_normal;
flat out float v_tone;
out float v_edge;
out float v_worldX;
out float v_below;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  v_below = 0.0;
  if (u_reflect > 0.5) {
    v_below = world.z - ${f(STAGE_FLOOR_Z)};
    world.z = ${f(2 * STAGE_FLOOR_Z)} - world.z;
  }
  vec4 clip = u_viewProjection * world;
  gl_Position = clip + vec4(u_shake * clip.w, 0.0, 0.0);
  v_normal = normalize(u_normalToShade * a_normal);
  v_tone = a_info.x;
  v_edge = a_info.y;
  v_worldX = world.x;
}`;

const FACET_FRAGMENT = `${HEADER}
${SHADING_GLSL}
${MATERIAL_GLSL}
${STAGE_LIGHT_GLSL}
uniform vec3 u_identity;
uniform vec4 u_look; // albedo, gloss, glow, rim strength
uniform float u_highlight;
uniform float u_flash;
uniform float u_sweep;
uniform float u_reflect;
flat in vec3 v_normal;
flat in float v_tone;
in float v_edge;
in float v_worldX;
in float v_below;
out vec4 outColor;
void main() {
  float material = floor(v_tone + 0.001);
  vec3 base;
  float gloss;
  vec3 emissive;
  resolveSurface(material, v_tone - material, u_identity, u_look.x, u_look.y,
      u_look.z * (1.0 + 0.6 * u_highlight), base, gloss, emissive);
  float edge = max(v_edge, clamp(1.0 - v_normal.z * 0.9, 0.0, 1.0));
  vec3 lit = shadeFacet(v_normal, base, gloss, edge, u_identity, u_look.w, 0.0, emissive, 0.0);
  lit = stageLight(lit, v_normal, v_worldX, u_sweep, gloss, u_identity, u_highlight, u_flash);
  vec3 color = vec3(tonemapShoulder(lit.r), tonemapShoulder(lit.g), tonemapShoulder(lit.b));
  if (u_reflect > 0.5) {
    float fade = ${f(STAGE_LIGHT.reflection)} * exp(-v_below * ${f(STAGE_LIGHT.reflectionFalloff)});
    outColor = vec4(color * fade, fade);
  } else {
    outColor = vec4(color, 1.0);
  }
}`;

const PAD_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
uniform mat4 u_viewProjection;
uniform mat4 u_model;
uniform vec2 u_shake;
out vec2 v_plane;
void main() {
  v_plane = a_corner * ${f(HANGAR_FLOOR.reach)};
  vec4 clip = u_viewProjection * (u_model * vec4(v_plane, ${f(STAGE_FLOOR_Z)}, 1.0));
  gl_Position = clip + vec4(u_shake * clip.w, 0.0, 0.0);
}`;

/** Layer 0: the deck under the reflections. Layer 1: grid, lip, lights, shadow and shockwave over them. */
const PAD_FRAGMENT = `${HEADER}
uniform float u_layer;
uniform float u_spacing;
uniform vec4 u_shadow;        // half length, half width, strength, unused
uniform vec2 u_ring;          // radius, strength
uniform float u_time;
in vec2 v_plane;
out vec4 outColor;
float lineMask(float coordinate, float spacing, float width) {
  float cell = coordinate / spacing;
  float d = abs(fract(cell - 0.5) - 0.5) * spacing;
  float aa = fwidth(coordinate) * 0.9;
  return 1.0 - smoothstep(width, width + aa, d);
}
void main() {
  float r = length(v_plane);
  const float R = ${f(HANGAR_FLOOR.padRadius)};
  float aa = fwidth(r);
  float pad = 1.0 - smoothstep(R - aa, R + aa, r);
  float bay = 1.0 - smoothstep(0.3, 1.0, r / ${f(HANGAR_FLOOR.reach)});
  if (u_layer < 0.5) {
    vec3 deck = mix(${v3(HANGAR_FLOOR.deck)}, ${v3(HANGAR_FLOOR.deckEdge)}, smoothstep(0.0, R, r));
    deck += ${v3(HANGAR_FLOOR.pool)} * exp(-r * r * 1.4) * 0.9;
    float alpha = max(pad * ${f(HANGAR_FLOOR.deckAlpha)}, bay * 0.35);
    outColor = vec4(deck * alpha, alpha);
    return;
  }
  float inner = mix(0.55, 1.0, pad);
  float minor = max(lineMask(v_plane.x, u_spacing, 0.004), lineMask(v_plane.y, u_spacing, 0.004));
  float major = max(lineMask(v_plane.x, u_spacing * 4.0, 0.007), lineMask(v_plane.y, u_spacing * 4.0, 0.007));
  float fore = (1.0 - smoothstep(0.007, 0.007 + fwidth(v_plane.y), abs(v_plane.y))) * step(0.0, v_plane.x);
  float port = (1.0 - smoothstep(0.007, 0.007 + fwidth(v_plane.x), abs(v_plane.x))) * step(0.0, v_plane.y);
  vec3 color = ${v3(HANGAR_FLOOR.minor)} * minor * ${f(HANGAR_FLOOR.minorAlpha)}
    + ${v3(HANGAR_FLOOR.major)} * major * ${f(HANGAR_FLOOR.majorAlpha)};
  color *= bay * inner;
  color += (${v3(HANGAR_FLOOR.fore)} * fore + ${v3(HANGAR_FLOOR.port)} * port) * 0.85 * bay;
  // The pad's steel lip and its ring of lights.
  float lip = exp(-pow((r - R) / 0.012, 2.0)) * ${f(HANGAR_FLOOR.lipAlpha)};
  float angle = atan(v_plane.y, v_plane.x) / 6.2831853 + 0.5;
  float dash = smoothstep(0.25, 0.4, fract(angle * ${f(HANGAR_FLOOR.lightCount)})) *
               (1.0 - smoothstep(0.6, 0.75, fract(angle * ${f(HANGAR_FLOOR.lightCount)})));
  float lights = exp(-pow((r - ${f(HANGAR_FLOOR.lightsRadius)}) / 0.014, 2.0)) * dash;
  float chase = 0.65 + 0.35 * sin(angle * 6.2831853 * 3.0 - u_time * 0.0015);
  color += ${v3(HANGAR_FLOOR.lip)} * lip + ${v3(HANGAR_FLOOR.lights)} * lights * chase * 1.3;
  color += ${v3(HANGAR_FLOOR.lights)} * exp(-pow((r - ${f(HANGAR_FLOOR.lightsRadius)}) / 0.06, 2.0)) * 0.12;
  // The snap's shockwave.
  float wave = exp(-pow((r - u_ring.x) / 0.05, 2.0)) * u_ring.y;
  color += ${v3(HANGAR_FLOOR.ring)} * wave * 1.2;
  float light = clamp(max(max(color.r, color.g), color.b), 0.0, 1.0);
  // Contact shadow under the hull.
  vec2 q = v_plane / max(u_shadow.xy, vec2(0.05));
  float shadow = u_shadow.z * exp(-dot(q, q) * 1.6);
  float alpha = 1.0 - (1.0 - light) * (1.0 - shadow);
  outColor = vec4(color, alpha);
}`;

const GLOW_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_a; // x, y, z, world radius
layout(location = 2) in vec4 i_b; // x, y, z, intensity
layout(location = 3) in vec3 i_color;
uniform mat4 u_viewProjection;
uniform vec2 u_viewport;
uniform vec2 u_shake;
uniform float u_focal;
out vec2 v_local;
flat out float v_length;
flat out float v_radius;
flat out vec3 v_color;
void main() {
  vec4 ca = u_viewProjection * vec4(i_a.xyz, 1.0);
  vec4 cb = u_viewProjection * vec4(i_b.xyz, 1.0);
  if (ca.w <= 0.05 || cb.w <= 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 half_ = u_viewport * 0.5;
  vec2 sa = ca.xy / ca.w * half_;
  vec2 sb = cb.xy / cb.w * half_;
  float radius = max(1.0, i_a.w * u_focal / ((ca.w + cb.w) * 0.5));
  vec2 d = sb - sa;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  float reach = radius * 2.0;
  float along = mix(-reach, len + reach, a_corner.x);
  vec2 s = sa + dir * along + normal * a_corner.y * reach;
  v_local = vec2(along, a_corner.y * reach);
  v_length = len;
  v_radius = radius;
  v_color = i_color * i_b.w;
  gl_Position = vec4(s / half_ + u_shake, 0.0, 1.0);
}`;

const GLOW_FRAGMENT = `${HEADER}
in vec2 v_local;
flat in float v_length;
flat in float v_radius;
flat in vec3 v_color;
out vec4 outColor;
void main() {
  float dx = max(max(-v_local.x, v_local.x - v_length), 0.0);
  float q = length(vec2(dx, v_local.y)) / max(v_radius, 1e-3);
  outColor = vec4(v_color * exp(-2.2 * q * q), 0.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Hangar stage could not create a shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader) ?? 'no log';
    gl.deleteShader(shader);
    throw new Error(`Hangar stage shader failed to compile: ${log}`);
  }
  return shader;
}

interface Program {
  readonly program: WebGLProgram;
  readonly uniforms: Record<string, WebGLUniformLocation | null>;
}

function link(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  names: readonly string[]
): Program {
  const program = gl.createProgram();
  if (!program) {
    throw new Error('Hangar stage could not create a program');
  }
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`Hangar stage program failed to link: ${gl.getProgramInfoLog(program) ?? ''}`);
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const name of names) {
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

interface UploadedPart {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
}

const GLOW_FLOATS = 11;
const MAX_GLOWS = 256;

export class GlHangarRenderer {
  private readonly facet: Program;
  private readonly pad: Program;
  private readonly glow: Program;
  private readonly padVao: WebGLVertexArrayObject;
  private readonly quad: WebGLBuffer;
  private readonly glowVao: WebGLVertexArrayObject;
  private readonly glowBuffer: WebGLBuffer;
  private readonly glowData = new Float32Array(MAX_GLOWS * GLOW_FLOATS);
  private readonly cornerBuffer: WebGLBuffer;
  private uploaded: UploadedPart[] = [];
  private readonly yawModel = new Float32Array(16);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private look: HangarLook
  ) {
    this.facet = link(gl, FACET_VERTEX, FACET_FRAGMENT, [
      'u_viewProjection',
      'u_model',
      'u_normalToShade',
      'u_shake',
      'u_reflect',
      'u_identity',
      'u_look',
      'u_highlight',
      'u_flash',
      'u_sweep',
    ]);
    this.pad = link(gl, PAD_VERTEX, PAD_FRAGMENT, [
      'u_viewProjection',
      'u_model',
      'u_shake',
      'u_layer',
      'u_spacing',
      'u_shadow',
      'u_ring',
      'u_time',
    ]);
    this.glow = link(gl, GLOW_VERTEX, GLOW_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_shake',
      'u_focal',
    ]);
    const quad = gl.createBuffer();
    const corners = gl.createBuffer();
    const glowBuffer = gl.createBuffer();
    const padVao = gl.createVertexArray();
    const glowVao = gl.createVertexArray();
    if (!quad || !corners || !glowBuffer || !padVao || !glowVao) {
      throw new Error('Hangar stage could not allocate its buffers');
    }
    this.quad = quad;
    this.cornerBuffer = corners;
    this.glowBuffer = glowBuffer;
    this.padVao = padVao;
    this.glowVao = glowVao;
    gl.bindVertexArray(padVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(glowVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.of(0, -1, 1, -1, 0, 1, 1, 1), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, glowBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.glowData.byteLength, gl.DYNAMIC_DRAW);
    const stride = GLOW_FLOATS * 4;
    for (const [location, size, offset] of [
      [1, 4, 0],
      [2, 4, 4],
      [3, 3, 8],
    ] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset * 4);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
  }

  setLook(look: HangarLook): void {
    this.look = look;
  }

  setParts(parts: readonly StagePart[]): void {
    const gl = this.gl;
    this.releaseParts();
    for (const part of parts) {
      const vao = gl.createVertexArray();
      const buffer = gl.createBuffer();
      if (!vao || !buffer) {
        throw new Error('Hangar stage could not allocate a part');
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, part.vertices, gl.STATIC_DRAW);
      const stride = STAGE_FLOATS * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
      this.uploaded.push({ vao, buffer, count: part.vertices.length / STAGE_FLOATS });
    }
    gl.bindVertexArray(null);
  }

  draw(frame: HangarFrame, dpr: number, spacing: number, now: number): void {
    const gl = this.gl;
    const { view } = frame;
    const width = Math.round(view.width * dpr);
    const height = Math.round(view.height * dpr);
    if (gl.canvas.width !== width || gl.canvas.height !== height) {
      gl.canvas.width = width;
      gl.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const shakeX = (view.shakeX / view.width) * 2;
    const shakeY = (-view.shakeY / view.height) * 2;
    const cy = Math.cos(view.yaw);
    const sy = Math.sin(view.yaw);
    const yaw = this.yawModel;
    yaw.fill(0);
    yaw[0] = cy;
    yaw[1] = sy;
    yaw[4] = -sy;
    yaw[5] = cy;
    yaw[10] = 1;
    yaw[15] = 1;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    const pad = this.pad;
    gl.useProgram(pad.program);
    const pu = pad.uniforms;
    gl.uniformMatrix4fv(pu['u_viewProjection'] ?? null, false, view.viewProjection);
    gl.uniformMatrix4fv(pu['u_model'] ?? null, false, yaw);
    gl.uniform2f(pu['u_shake'] ?? null, shakeX, shakeY);
    gl.uniform1f(pu['u_spacing'] ?? null, spacing);
    const { shadow, ring } = frame.floor;
    gl.uniform4f(pu['u_shadow'] ?? null, shadow.length, shadow.width, shadow.strength, 0);
    gl.uniform2f(pu['u_ring'] ?? null, ring.radius, ring.strength);
    gl.uniform1f(pu['u_time'] ?? null, now % 100_000);
    gl.uniform1f(pu['u_layer'] ?? null, 0);
    gl.bindVertexArray(this.padVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // The model mirrored in the deck.
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    this.drawParts(frame, shakeX, shakeY, true);

    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(pad.program);
    gl.uniform1f(pu['u_layer'] ?? null, 1);
    gl.bindVertexArray(this.padVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    this.drawParts(frame, shakeX, shakeY, false);

    // Engine cores, tethers, flashes and sparks: additive light on top.
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const count = Math.min(MAX_GLOWS, frame.glowCount);
    if (count > 0) {
      for (let i = 0; i < count; i++) {
        packGlow(this.glowData, i, frame.glows[i] as StageGlow);
      }
      const glow = this.glow;
      gl.useProgram(glow.program);
      gl.uniformMatrix4fv(glow.uniforms['u_viewProjection'] ?? null, false, view.viewProjection);
      gl.uniform2f(glow.uniforms['u_viewport'] ?? null, view.width, view.height);
      gl.uniform2f(glow.uniforms['u_shake'] ?? null, shakeX, shakeY);
      gl.uniform1f(glow.uniforms['u_focal'] ?? null, view.focalPx);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.glowData, 0, count * GLOW_FLOATS);
      gl.bindVertexArray(this.glowVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  private drawParts(frame: HangarFrame, shakeX: number, shakeY: number, reflect: boolean): void {
    const gl = this.gl;
    const facet = this.facet;
    const u = facet.uniforms;
    gl.useProgram(facet.program);
    gl.uniformMatrix4fv(u['u_viewProjection'] ?? null, false, frame.view.viewProjection);
    gl.uniformMatrix3fv(u['u_normalToShade'] ?? null, false, frame.view.normalToShade);
    gl.uniform2f(u['u_shake'] ?? null, shakeX, shakeY);
    gl.uniform1f(u['u_reflect'] ?? null, reflect ? 1 : 0);
    gl.uniform1f(u['u_sweep'] ?? null, frame.floor.sweep);
    gl.uniform3f(u['u_identity'] ?? null, ...this.look.identity);
    gl.uniform4f(
      u['u_look'] ?? null,
      this.look.albedo,
      this.look.gloss,
      this.look.glow,
      this.look.rim
    );
    for (const [index, part] of this.uploaded.entries()) {
      const pose = frame.poses[index];
      if (!pose) {
        continue;
      }
      gl.uniformMatrix4fv(u['u_model'] ?? null, false, pose.model);
      gl.uniform1f(u['u_highlight'] ?? null, pose.highlight);
      gl.uniform1f(u['u_flash'] ?? null, pose.flash);
      gl.bindVertexArray(part.vao);
      gl.drawArrays(gl.TRIANGLES, 0, part.count);
    }
  }

  private releaseParts(): void {
    for (const part of this.uploaded) {
      this.gl.deleteVertexArray(part.vao);
      this.gl.deleteBuffer(part.buffer);
    }
    this.uploaded = [];
  }

  dispose(): void {
    const gl = this.gl;
    this.releaseParts();
    gl.deleteVertexArray(this.padVao);
    gl.deleteVertexArray(this.glowVao);
    gl.deleteBuffer(this.quad);
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteBuffer(this.glowBuffer);
    for (const program of [this.facet, this.pad, this.glow]) {
      gl.deleteProgram(program.program);
    }
  }
}

function packGlow(target: Float32Array, index: number, glow: StageGlow): void {
  const o = index * GLOW_FLOATS;
  target[o] = glow.a[0];
  target[o + 1] = glow.a[1];
  target[o + 2] = glow.a[2];
  target[o + 3] = glow.radius;
  target[o + 4] = glow.b[0];
  target[o + 5] = glow.b[1];
  target[o + 6] = glow.b[2];
  target[o + 7] = glow.intensity;
  target[o + 8] = glow.color[0];
  target[o + 9] = glow.color[1];
  target[o + 10] = glow.color[2];
}
