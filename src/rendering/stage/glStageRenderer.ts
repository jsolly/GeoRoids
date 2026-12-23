/**
 * WebGL2 menu stage: the title's hero models drawn with a perspective matrix
 * and a depth buffer (art canon, "Menu stage in both backends"). Facets are
 * lit by the GLSL string-built from `../scene/shading.ts`, rocks by play's
 * `ROCK_LIGHT_GLSL`, and the floor ink by play's `FLOOR_LIGHT_GLSL` under
 * `FLOOR_INK_GLSL`, so this renderer and the Canvas 2D twin agree.
 */

import { SHIP_KIT_IDS } from '../../../shared/shipKits';
import type { ShipKitId } from '../../../shared-types';
import { CONTOUR_INK, FLOOR_LIGHT_GLSL } from '../scene/floorLook';
import { ROCK_GEOMETRY_GLSL } from '../scene/rockGeometry';
import { ROCK_LIGHT_GLSL } from '../scene/rockLight';
import { FACET_HASH_GLSL, glslFloat, MATERIAL_GLSL, SHADING_GLSL } from '../scene/shading';
import { STAGE_FLOATS_PER_VERTEX, type StageMesh } from './stageGeometry';
import {
  FLASH_COLOR,
  FLOOR_INK,
  FLOOR_INK_FLOATS,
  FLOOR_INK_GLSL,
  GRID_COLOR,
  GRID_WEIGHTS,
  isHull,
  packInk,
  STAGE_MESH_KEYS,
  STAGE_RIM_GLSL,
  type StageDecal,
  type StageFloor,
  type StageFrame,
  type StageGrids,
  type StageLines,
  type StageMeshInstance,
  type StageMeshKey,
  type StageStreak,
} from './stageScene';
import { STAGE_SURFACE_GLSL } from './stageSurface';

const HEADER = `#version 300 es
precision highp float;
`;

const MESH_VERTEX = `${HEADER}
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_info; // material + jitter, edge
uniform mat4 u_viewProjection;
uniform mat4 u_model;
uniform mat3 u_rotation;
uniform mat3 u_lightFrame;
flat out vec3 v_normal;
flat out float v_tone;
out float v_edge;
out vec3 v_world;
out float v_modelZ;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  gl_Position = u_viewProjection * world;
  v_world = world.xyz;
  v_modelZ = a_position.z;
  v_normal = normalize(u_lightFrame * (u_rotation * a_normal));
  v_tone = a_info.x;
  v_edge = a_info.y;
}`;

const MESH_FRAGMENT = `${HEADER}
${SHADING_GLSL}
${MATERIAL_GLSL}
${STAGE_RIM_GLSL}
${STAGE_SURFACE_GLSL}
uniform mat3 u_lightFrame;
uniform vec3 u_eye;
uniform vec3 u_identity;
uniform vec4 u_look; // albedo, gloss, glow, rim strength
uniform float u_fresnel;
uniform float u_alpha;
uniform vec4 u_deck; // a mirrored hull's deck: x, y, z, radius (0: not a mirror image)
flat in vec3 v_normal;
flat in float v_tone;
in float v_edge;
in vec3 v_world;
in float v_modelZ;
out vec4 outColor;
void main() {
  float alpha = u_alpha;
  if (u_deck.w > 0.0) {
    // Only what the eye sees through the deck's disc is a reflection in it.
    float t = (u_eye.z - u_deck.z) / max(1e-3, u_eye.z - v_world.z);
    vec2 hit = u_eye.xy + (v_world.xy - u_eye.xy) * t;
    if (length(hit - u_deck.xy) > u_deck.w) {
      discard;
    }
    alpha *= mirrorFade(u_deck.z - v_world.z, u_deck.w);
  }
  float material = floor(v_tone + 0.001);
  vec3 base;
  float gloss;
  vec3 emissive;
  resolveSurface(material, v_tone - material, u_identity, u_look.x, u_look.y, u_look.z, base, gloss, emissive);
  // Play lights its meshes with white specular (metal 0); only minerals tint theirs.
  float edge = stageRimEdge(v_edge, v_normal.z, u_fresnel);
  vec3 lit = shadeFacet(v_normal, base, gloss, edge, u_identity, u_look.w, 0.0, emissive, 0.0);
  // The close camera's own terms give way to play's exact light as the launch lands (u_fresnel).
  vec3 eye = u_lightFrame * normalize(u_eye - v_world);
  lit = mix(lit, (lit - emissive) * undersideShade(v_modelZ) + emissive, u_fresnel)
    + stageSheen(v_normal, eye, gloss) * u_fresnel;
  outColor = vec4(vec3(tonemapShoulder(lit.r), tonemapShoulder(lit.g), tonemapShoulder(lit.b)) * alpha, alpha);
}`;

/**
 * Stage rocks: play's `shadeRockFacet` on the baked facets. Play raises its
 * rocks in the vertex shader from these globals; the stage bakes them into the
 * mesh, so here they only satisfy `ROCK_GEOMETRY_GLSL`, whose `rockHash` and
 * mineral tables the rock light reads.
 */
const ROCK_FRAGMENT = `${HEADER}
int g_count;
int g_mineral;
uint g_seed;
float g_squash;
vec2 g_dir;
float g_chip;
float rockOffset(int k) {
  return 1.0;
}
${FACET_HASH_GLSL}
${SHADING_GLSL}
${ROCK_GEOMETRY_GLSL}
${ROCK_LIGHT_GLSL}
${STAGE_RIM_GLSL}
uniform vec3 u_identity;
uniform vec4 u_look; // albedo, gloss, core glow, mineral id
uniform float u_fresnel;
uniform float u_alpha;
flat in vec3 v_normal;
flat in float v_tone;
in float v_edge;
out vec4 outColor;
void main() {
  float material = floor(v_tone + 0.001);
  float edge = stageRimEdge(v_edge, v_normal.z, u_fresnel);
  vec3 lit = shadeRockFacet(v_normal, vec2(0.0), edge, v_tone - material, int(u_look.w + 0.5),
                            u_identity, u_look.y, u_look.x, 0.0, u_look.z, 0.0, vec2(1.0, 0.0));
  outColor = vec4(vec3(tonemapShoulder(lit.r), tonemapShoulder(lit.g), tonemapShoulder(lit.b)) * u_alpha, u_alpha);
}`;

/** Screen-space quads around projected segment ends; shared by lines and glows. */
const SEGMENT_QUAD = `
uniform mat4 u_viewProjection;
uniform vec2 u_viewport; // CSS pixels
bool segmentQuad(vec3 a, vec3 b, float reach, vec2 corner, out vec2 local, out float len, out float t) {
  vec4 ca = u_viewProjection * vec4(a, 1.0);
  vec4 cb = u_viewProjection * vec4(b, 1.0);
  if (ca.w <= 1.0 || cb.w <= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return false;
  }
  vec2 half_ = u_viewport * 0.5;
  vec2 sa = ca.xy / ca.w * half_;
  vec2 sb = cb.xy / cb.w * half_;
  vec2 d = sb - sa;
  len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  float along = mix(-reach, len + reach, corner.x);
  vec2 s = sa + dir * along + normal * corner.y * reach;
  t = len > 1e-4 ? clamp(along / len, 0.0, 1.0) : 0.0;
  vec4 c = mix(ca, cb, t);
  local = vec2(along, corner.y * reach);
  gl_Position = vec4(s / half_ * c.w, c.z, c.w);
  return true;
}`;

/** Pixel distance from a quad fragment to its segment's core. */
const SEGMENT_DISTANCE = `
float segmentDistance(vec2 local, float len) {
  float dx = max(max(-local.x, local.x - len), 0.0);
  return length(vec2(dx, local.y));
}`;

const LINE_VERTEX = `${HEADER}
${SEGMENT_QUAD}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_segment;
layout(location = 2) in float i_index;      // grid: line weight (GRID_WEIGHTS)
layout(location = 3) in vec4 i_ink;        // floor: contour ink rgb, alpha
layout(location = 4) in vec2 i_inkWidth;   // floor: core half width, glow radius (CSS px)
uniform vec4 u_plane; // cos, sin, scale, height
uniform vec2 u_offset;
uniform float u_reach;
out vec2 v_local;
out vec2 v_world;
flat out float v_length;
flat out float v_index;
flat out vec4 v_ink;
flat out vec2 v_inkWidth;
void main() {
  mat2 turn = mat2(u_plane.x, u_plane.y, -u_plane.y, u_plane.x);
  vec2 a = u_offset + turn * (i_segment.xy * u_plane.z);
  vec2 b = u_offset + turn * (i_segment.zw * u_plane.z);
  float len;
  float t;
  if (segmentQuad(vec3(a, u_plane.w), vec3(b, u_plane.w), u_reach, a_corner, v_local, len, t)) {
    v_world = mix(a, b, t);
    v_length = len;
    v_index = i_index;
    v_ink = i_ink;
    v_inkWidth = i_inkWidth;
  }
}`;

const gridTable = (values: readonly number[]) =>
  `float[${values.length}](${values.map(glslFloat).join(', ')})`;

const LINE_FRAGMENT = `${HEADER}
const float gridAlpha[${GRID_WEIGHTS.length}] = ${gridTable(GRID_WEIGHTS.map((weight) => weight.alpha))};
const float gridHalfWidth[${GRID_WEIGHTS.length}] = ${gridTable(GRID_WEIGHTS.map((weight) => weight.halfWidth))};
${FLOOR_LIGHT_GLSL}
${FLOOR_INK_GLSL}
${SEGMENT_DISTANCE}
in vec2 v_local;
in vec2 v_world;
flat in float v_length;
flat in float v_index;
flat in vec4 v_ink;
flat in vec2 v_inkWidth;
uniform float u_grid;      // 0 floor contours, 1 grid lines
uniform vec4 u_gridColor;  // rgb, alpha
out vec4 outColor;
void main() {
  float d = segmentDistance(v_local, v_length);
  vec3 color;
  float alpha;
  float halfWidth;
  float glowRadius = 1.0;
  float glowAlpha = 0.0;
  if (u_grid > 0.5) {
    color = u_gridColor.rgb;
    int weight = int(v_index + 0.5);
    alpha = u_gridColor.a * gridAlpha[weight];
    halfWidth = gridHalfWidth[weight];
  } else {
    color = v_ink.rgb;
    alpha = floorInk(v_world, color, v_ink.a);
    halfWidth = v_inkWidth.x;
    if (v_inkWidth.y > 0.0) {
      glowRadius = v_inkWidth.y;
      glowAlpha = ${glslFloat(CONTOUR_INK.glowAlpha)};
    }
  }
  float core = 1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, d);
  float glow = exp(-(d * d) / (glowRadius * glowRadius)) * glowAlpha;
  float light = clamp((core + glow) * alpha, 0.0, 1.0);
  outColor = vec4(color * light, light);
}`;

const GLOW_VERTEX = `${HEADER}
${SEGMENT_QUAD}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_a; // x, y, z, world radius
layout(location = 2) in vec4 i_b; // x, y, z, intensity
layout(location = 3) in vec3 i_color;
uniform float u_focal;
uniform float u_gain;
out vec2 v_local;
flat out float v_length;
flat out float v_radius;
flat out vec3 v_color;
void main() {
  vec4 ca = u_viewProjection * vec4(i_a.xyz, 1.0);
  vec4 cb = u_viewProjection * vec4(i_b.xyz, 1.0);
  float radius = i_a.w * u_focal / max(1.0, (ca.w + cb.w) * 0.5);
  float len;
  float t;
  if (segmentQuad(i_a.xyz, i_b.xyz, radius * 2.0, a_corner, v_local, len, t)) {
    v_length = len;
    v_radius = radius;
    v_color = i_color * i_b.w * u_gain;
  }
}`;

const GLOW_FRAGMENT = `${HEADER}
in vec2 v_local;
flat in float v_length;
flat in float v_radius;
flat in vec3 v_color;
out vec4 outColor;
${SEGMENT_DISTANCE}
void main() {
  float q = segmentDistance(v_local, v_length) / max(v_radius, 1e-3);
  outColor = vec4(v_color * exp(-2.2 * q * q), 0.0);
}`;

const DECAL_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
uniform mat4 u_viewProjection;
uniform vec4 u_decal; // x, y, z, reach
out vec2 v_offset;
void main() {
  v_offset = (a_corner * 2.0 - 1.0) * u_decal.w;
  gl_Position = u_viewProjection * vec4(u_decal.xy + v_offset, u_decal.z, 1.0);
}`;

const DECAL_FRAGMENT = `${HEADER}
in vec2 v_offset;
uniform vec2 u_shape; // ring radius, width
uniform vec4 u_color; // rgb, intensity
uniform float u_shadow; // 1: darken by the falloff instead of lighting
out vec4 outColor;
void main() {
  float q = (length(v_offset) - u_shape.x) / u_shape.y;
  float falloff = exp(-2.0 * q * q);
  outColor = u_shadow > 0.5
    ? vec4(0.0, 0.0, 0.0, u_color.a * falloff)
    : vec4(u_color.rgb * u_color.a * falloff, 0.0);
}`;

const FLASH_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
void main() {
  gl_Position = vec4(a_corner.x * 2.0 - 1.0, a_corner.y, 0.0, 1.0);
}`;

const FLASH_FRAGMENT = `${HEADER}
uniform vec4 u_flash; // rgb, strength
out vec4 outColor;
void main() {
  outColor = vec4(u_flash.rgb * u_flash.a, u_flash.a);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Stage shader allocation failed');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Stage shader failed to compile: ${log}`);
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
    throw new Error('Stage program allocation failed');
  }
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`Stage program failed to link: ${gl.getProgramInfoLog(program)}`);
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const name of names) {
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

interface MeshBuffers {
  readonly vao: WebGLVertexArrayObject;
  readonly buffer: WebGLBuffer;
  readonly count: number;
}

interface LineBuffers {
  readonly vao: WebGLVertexArrayObject;
  readonly buffers: readonly WebGLBuffer[];
  readonly count: number;
}

const QUAD = Float32Array.of(0, -1, 1, -1, 0, 1, 1, 1);
const GLOW_FLOATS = 11;
const MAX_GLOWS = 512;

export class GlStageRenderer {
  private readonly meshProgram: Program;
  private readonly rockProgram: Program;
  private readonly lineProgram: Program;
  private readonly glowProgram: Program;
  private readonly decalProgram: Program;
  private readonly flashProgram: Program;
  private readonly meshes = new Map<StageMeshKey, MeshBuffers>();
  private readonly floor: LineBuffers;
  private readonly grids = new Map<keyof StageGrids, LineBuffers>();
  private readonly quad: WebGLBuffer;
  private readonly glowVao: WebGLVertexArrayObject;
  private readonly glowBuffer: WebGLBuffer;
  private readonly glowData = new Float32Array(MAX_GLOWS * GLOW_FLOATS);
  private readonly decalVao: WebGLVertexArrayObject;
  private readonly inkData = new Float32Array(12);
  private readonly starData: Float32Array;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    meshes: Readonly<Record<StageMeshKey, StageMesh>>,
    floor: StageFloor,
    grids: StageGrids,
    stars: readonly StageStreak[]
  ) {
    const meshUniforms = [
      'u_viewProjection',
      'u_model',
      'u_rotation',
      'u_lightFrame',
      'u_identity',
      'u_look',
      'u_fresnel',
      'u_alpha',
      'u_eye',
      'u_deck',
    ];
    this.meshProgram = link(gl, MESH_VERTEX, MESH_FRAGMENT, meshUniforms);
    this.rockProgram = link(gl, MESH_VERTEX, ROCK_FRAGMENT, meshUniforms);
    this.lineProgram = link(gl, LINE_VERTEX, LINE_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_plane',
      'u_offset',
      'u_reach',
      'u_ink',
      'u_lights',
      'u_lightCount',
      'u_grid',
      'u_gridColor',
    ]);
    this.glowProgram = link(gl, GLOW_VERTEX, GLOW_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_focal',
      'u_gain',
    ]);
    this.decalProgram = link(gl, DECAL_VERTEX, DECAL_FRAGMENT, [
      'u_viewProjection',
      'u_decal',
      'u_shape',
      'u_color',
      'u_shadow',
    ]);
    this.flashProgram = link(gl, FLASH_VERTEX, FLASH_FRAGMENT, ['u_flash']);
    for (const key of STAGE_MESH_KEYS) {
      this.meshes.set(key, this.uploadMesh(meshes[key]));
    }
    this.quad = this.buffer(QUAD);
    this.floor = this.uploadFloor(floor);
    for (const key of ['deck', 'scout', 'hauler'] as const) {
      this.grids.set(key, this.uploadLines(grids[key]));
    }

    this.glowBuffer = this.buffer(this.glowData, gl.DYNAMIC_DRAW);
    this.glowVao = this.vertexArray();
    this.bindQuad(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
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

    this.decalVao = this.vertexArray();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.starData = new Float32Array(stars.length * GLOW_FLOATS);
    for (const [index, star] of stars.entries()) {
      this.packGlow(this.starData, index, star);
    }
  }

  private buffer(
    data: Float32Array | Uint8Array,
    usage: number = this.gl.STATIC_DRAW
  ): WebGLBuffer {
    const gl = this.gl;
    const buffer = gl.createBuffer();
    if (!buffer) {
      throw new Error('Stage buffer allocation failed');
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return buffer;
  }

  private vertexArray(): WebGLVertexArrayObject {
    const vao = this.gl.createVertexArray();
    if (!vao) {
      throw new Error('Stage vertex array allocation failed');
    }
    this.gl.bindVertexArray(vao);
    return vao;
  }

  private bindQuad(location: number): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  }

  /** Swap both hulls for newly fitted ones. */
  setShips(ships: Readonly<Record<ShipKitId, StageMesh>>): void {
    for (const kit of SHIP_KIT_IDS) {
      const old = this.meshes.get(kit);
      if (old) {
        this.gl.deleteBuffer(old.buffer);
        this.gl.deleteVertexArray(old.vao);
      }
      this.meshes.set(kit, this.uploadMesh(ships[kit]));
    }
  }

  private uploadMesh(mesh: StageMesh): MeshBuffers {
    const gl = this.gl;
    const vao = this.vertexArray();
    const buffer = this.buffer(mesh.vertices);
    const stride = STAGE_FLOATS_PER_VERTEX * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
    gl.bindVertexArray(null);
    return { vao, buffer, count: mesh.count };
  }

  private uploadLines(lines: StageLines): LineBuffers {
    const gl = this.gl;
    const vao = this.vertexArray();
    this.bindQuad(0);
    const segments = this.buffer(lines.segments);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    const index = this.buffer(Float32Array.from(lines.index));
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    return { vao, buffers: [segments, index], count: lines.index.length };
  }

  private uploadFloor(floor: StageFloor): LineBuffers {
    const gl = this.gl;
    const vao = this.vertexArray();
    this.bindQuad(0);
    const segments = this.buffer(floor.segments);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    const ink = this.buffer(floor.ink);
    const stride = FLOOR_INK_FLOATS * 4;
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(4, 1);
    gl.bindVertexArray(null);
    return { vao, buffers: [segments, ink], count: floor.segments.length / 4 };
  }

  private packGlow(target: Float32Array, index: number, glow: StageStreak): void {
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

  draw(frame: StageFrame, dpr: number): void {
    const gl = this.gl;
    const { view } = frame;
    gl.viewport(0, 0, Math.round(view.width * dpr), Math.round(view.height * dpr));
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Deep stars, under everything.
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.drawGlows(frame, this.starData, this.starData.length / GLOW_FLOATS, frame.starGain);
    this.drawGlowList(frame, frame.backdrop);

    // Solid models; a hangar thinning out under the launch's reveal is premultiplied over the rest.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    const standing = [...frame.base, ...frame.bodies.filter((body) => !isHull(body))];
    this.drawMeshes(frame, standing);
    if (frame.reflections.length > 0) {
      this.drawReflections(frame);
      // The mirror images lie under the decks: their depth goes, and the solids' comes back.
      gl.colorMask(false, false, false, false);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.drawMeshes(frame, standing);
      gl.colorMask(true, true, true, true);
    }
    this.drawMeshes(frame, frame.bodies.filter(isHull));

    // Lines and decals test against the models but leave depth alone.
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const line = this.lineProgram;
    gl.useProgram(line.program);
    gl.uniformMatrix4fv(line.uniforms['u_viewProjection'] ?? null, false, view.viewProjection);
    gl.uniform2f(line.uniforms['u_viewport'] ?? null, view.width, view.height);
    gl.uniform4fv(line.uniforms['u_ink'] ?? null, packInk(frame.ink, this.inkData));
    gl.uniform4fv(line.uniforms['u_lights'] ?? null, frame.ink.lights);
    gl.uniform1i(line.uniforms['u_lightCount'] ?? null, frame.ink.lightCount);
    gl.uniform1f(line.uniforms['u_grid'] ?? null, 0);
    gl.uniform4f(line.uniforms['u_plane'] ?? null, 1, 0, 1, 0);
    gl.uniform2f(line.uniforms['u_offset'] ?? null, frame.floor.x, frame.floor.y);
    gl.uniform1f(line.uniforms['u_reach'] ?? null, FLOOR_INK.reach);
    gl.bindVertexArray(this.floor.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.floor.count);
    gl.uniform1f(line.uniforms['u_grid'] ?? null, 1);
    gl.uniform1f(line.uniforms['u_reach'] ?? null, 2);
    for (const grid of frame.grids) {
      const lines = this.grids.get(grid.lines);
      if (!lines) {
        continue;
      }
      gl.uniform4f(
        line.uniforms['u_gridColor'] ?? null,
        GRID_COLOR[0],
        GRID_COLOR[1],
        GRID_COLOR[2],
        grid.alpha
      );
      gl.uniform4f(
        line.uniforms['u_plane'] ?? null,
        Math.cos(grid.angle),
        Math.sin(grid.angle),
        grid.radius,
        grid.z
      );
      gl.uniform2f(line.uniforms['u_offset'] ?? null, grid.x, grid.y);
      gl.bindVertexArray(lines.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lines.count);
    }

    const decal = this.decalProgram;
    gl.useProgram(decal.program);
    gl.uniformMatrix4fv(decal.uniforms['u_viewProjection'] ?? null, false, view.viewProjection);
    gl.bindVertexArray(this.decalVao);
    // Contact shadows darken the pads under the hulls (the depth test keeps them off the
    // hulls), keeping the canvas's own coverage; light decals add on top.
    gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.uniform1f(decal.uniforms['u_shadow'] ?? null, 1);
    for (const item of frame.decals) {
      if (item.shadow === true) {
        this.drawDecal(item);
      }
    }
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1f(decal.uniforms['u_shadow'] ?? null, 0);
    for (const item of frame.decals) {
      if (item.shadow !== true) {
        this.drawDecal(item);
      }
    }

    // Engine light sits on top: a nozzle glow is a billboard, not a solid to be clipped.
    gl.disable(gl.DEPTH_TEST);
    this.drawGlowList(frame, frame.streaks);
    if (frame.flash > 0.002) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.flashProgram.program);
      gl.uniform4f(
        this.flashProgram.uniforms['u_flash'] ?? null,
        FLASH_COLOR[0],
        FLASH_COLOR[1],
        FLASH_COLOR[2],
        Math.min(1, frame.flash)
      );
      gl.bindVertexArray(this.decalVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  private drawMeshes(frame: StageFrame, instances: readonly StageMeshInstance[]): void {
    const gl = this.gl;
    const { view } = frame;
    for (const program of [this.meshProgram, this.rockProgram]) {
      const rocks = program === this.rockProgram;
      const drawn = instances.filter((instance) => (instance.mineral !== undefined) === rocks);
      if (drawn.length === 0) {
        continue;
      }
      gl.useProgram(program.program);
      gl.uniformMatrix4fv(program.uniforms['u_viewProjection'] ?? null, false, view.viewProjection);
      gl.uniformMatrix3fv(program.uniforms['u_lightFrame'] ?? null, false, view.lightFrame);
      gl.uniform1f(program.uniforms['u_fresnel'] ?? null, frame.fresnel);
      gl.uniform3f(program.uniforms['u_eye'] ?? null, view.eye[0], view.eye[1], view.eye[2]);
      gl.uniform4f(program.uniforms['u_deck'] ?? null, 0, 0, 0, 0);
      for (const instance of drawn) {
        this.drawMesh(program, instance);
      }
    }
  }

  /**
   * Each hull mirrored in the deck below it. Its own depth is laid first, so the translucent
   * image shows its nearest face only.
   */
  private drawReflections(frame: StageFrame): void {
    const gl = this.gl;
    const program = this.meshProgram;
    gl.useProgram(program.program);
    for (const { body, deck } of frame.reflections) {
      gl.uniform4f(program.uniforms['u_deck'] ?? null, deck[0], deck[1], deck[2], deck[3]);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      this.drawMesh(program, body, true);
      gl.colorMask(true, true, true, true);
      this.drawMesh(program, body);
    }
    gl.depthMask(true);
  }

  private drawDecal(item: StageDecal): void {
    const gl = this.gl;
    const uniforms = this.decalProgram.uniforms;
    gl.uniform4f(uniforms['u_decal'] ?? null, item.x, item.y, item.z, item.ring + item.width * 1.8);
    gl.uniform2f(uniforms['u_shape'] ?? null, item.ring, item.width);
    gl.uniform4f(
      uniforms['u_color'] ?? null,
      item.color[0],
      item.color[1],
      item.color[2],
      item.intensity
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private drawGlowList(frame: StageFrame, glows: readonly StageStreak[]): void {
    const count = Math.min(MAX_GLOWS, glows.length);
    for (let i = 0; i < count; i++) {
      this.packGlow(this.glowData, i, glows[i] as StageStreak);
    }
    this.drawGlows(frame, this.glowData, count, 1);
  }

  private drawGlows(frame: StageFrame, data: Float32Array, count: number, gain: number): void {
    if (count === 0 || gain <= 0) {
      return;
    }
    const gl = this.gl;
    const glow = this.glowProgram;
    gl.useProgram(glow.program);
    gl.uniformMatrix4fv(
      glow.uniforms['u_viewProjection'] ?? null,
      false,
      frame.view.viewProjection
    );
    gl.uniform2f(glow.uniforms['u_viewport'] ?? null, frame.view.width, frame.view.height);
    gl.uniform1f(glow.uniforms['u_focal'] ?? null, frame.view.focalPx);
    gl.uniform1f(glow.uniforms['u_gain'] ?? null, gain);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * GLOW_FLOATS);
    gl.bindVertexArray(this.glowVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  private drawMesh(program: Program, instance: StageMeshInstance, depth = false): void {
    const gl = this.gl;
    const buffers = this.meshes.get(instance.mesh);
    if (!buffers) {
      return;
    }
    const uniforms = program.uniforms;
    gl.uniformMatrix4fv(uniforms['u_model'] ?? null, false, instance.model);
    gl.uniformMatrix3fv(uniforms['u_rotation'] ?? null, false, instance.normal);
    gl.uniform3f(
      uniforms['u_identity'] ?? null,
      instance.identity[0],
      instance.identity[1],
      instance.identity[2]
    );
    gl.uniform4f(
      uniforms['u_look'] ?? null,
      instance.albedo,
      instance.gloss,
      instance.glow,
      // Rocks take play's rock rim and carry their mineral id in its place.
      instance.mineral ?? instance.rim
    );
    const alpha = Math.min(1, Math.max(0, instance.alpha ?? 1));
    gl.uniform1f(uniforms['u_alpha'] ?? null, alpha);
    gl.depthMask(depth || alpha >= 0.999);
    gl.bindVertexArray(buffers.vao);
    gl.drawArrays(gl.TRIANGLES, 0, buffers.count);
  }

  dispose(): void {
    const gl = this.gl;
    for (const buffers of this.meshes.values()) {
      gl.deleteBuffer(buffers.buffer);
      gl.deleteVertexArray(buffers.vao);
    }
    for (const lines of [this.floor, ...this.grids.values()]) {
      for (const buffer of lines.buffers) {
        gl.deleteBuffer(buffer);
      }
      gl.deleteVertexArray(lines.vao);
    }
    gl.deleteBuffer(this.quad);
    gl.deleteBuffer(this.glowBuffer);
    gl.deleteVertexArray(this.glowVao);
    gl.deleteVertexArray(this.decalVao);
    for (const program of [
      this.meshProgram,
      this.rockProgram,
      this.lineProgram,
      this.glowProgram,
      this.decalProgram,
      this.flashProgram,
    ]) {
      gl.deleteProgram(program.program);
    }
  }
}
