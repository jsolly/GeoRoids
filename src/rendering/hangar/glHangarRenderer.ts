/**
 * WebGL2 hangar stage (art canon, "Menu stage in both backends"): the hero
 * model with a perspective matrix and a depth buffer, on its turntable in the
 * hangar bay. Every surface is lit by the GLSL of `hero/heroLight.ts`, so this
 * renderer and `CanvasHangarRenderer` agree on color. A frame casts the key's
 * shadow map, lays the bay (drawn once and kept while the camera is still),
 * then the turntable, the model mirrored in its deck, the model, and the
 * stage's additive light: engine throats, seam tethers, seat flashes, sparks
 * and the bay's lamps.
 */

import type { HangarLook } from './hangarFloor';
import type { StagePart } from './hangarModel';
import { type HangarFrame, MAX_GLOWS, type StageGlow } from './hangarStage';
import { coarser } from './hero/coarser';
import { linkProgram, made } from './hero/glProgram';
import { type DeckState, HERO_LIGHT, type HeroMood, OPEN_MOOD } from './hero/heroLight';
import { type HeroCamera, type HeroPart, HeroPass, type HeroShow } from './hero/heroPass';
import type { HeroShape } from './hero/heroShape';
import { type OcclusionGrid, occlusionGrid } from './hero/occlusion';
import type { Vec3 } from './hero/solid';
import type { Turntable } from './hero/stageSet';

const HEADER = `#version 300 es
precision highp float;
`;

/** Samples per pixel of the kept bay image. */
const BAY_SAMPLES = 4;

const BAY_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner; // 0..1
uniform vec2 u_shake;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_corner.x, a_corner.y * 0.5 + 0.5);
  gl_Position = vec4(v_uv * 2.0 - 1.0 + u_shake, 0.0, 1.0);
}`;

const BAY_FRAGMENT = `${HEADER}
uniform sampler2D u_bay;
uniform float u_light;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = vec4(texture(u_bay, v_uv).rgb * u_light, 1.0);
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
  float reach = radius * 1.7;
  float along = mix(-reach, len + reach, a_corner.x);
  vec2 s = sa + dir * along + normal * a_corner.y * reach;
  v_local = vec2(along, a_corner.y * reach);
  v_length = len;
  v_radius = radius;
  v_color = i_color * i_b.w;
  // Depth-tested a little in front of its source, so hardware in front of a light hides it.
  vec4 lifted = mix(ca, cb, a_corner.x);
  gl_Position = vec4(s / half_ + u_shake, lifted.z / lifted.w - 0.0006, 1.0);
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
  outColor = vec4(v_color * max(0.0, exp(-2.2 * q * q) - 0.0018), 0.0);
}`;

interface BayImage {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
  readonly samples: WebGLFramebuffer;
  readonly color: WebGLRenderbuffer;
  readonly depth: WebGLRenderbuffer;
  readonly width: number;
  readonly height: number;
  /** The camera it was drawn for. */
  camera: string;
}

/** What stands round the model: the turntable for its grid, and the bay behind. */
export interface StageSet extends Turntable {
  readonly bay: HeroShape;
}

const GLOW_FLOATS = 11;
/** Standing still where it was built. */
const STILL = {
  model: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
  highlight: 0,
  flash: 0,
  out: 1,
};
const ORIGIN: Vec3 = [0, 0, 0];

function setPiece(shape: HeroShape) {
  return { ...shape, seam: ORIGIN, alone: null };
}

export class GlHangarRenderer {
  private readonly pass: HeroPass;
  private readonly bay;
  private readonly glow;
  private readonly glowVao: WebGLVertexArrayObject;
  private readonly glowBuffer: WebGLBuffer;
  private readonly glowData = new Float32Array(MAX_GLOWS * GLOW_FLOATS);
  private readonly cornerBuffer: WebGLBuffer;
  private readonly cornerVao: WebGLVertexArrayObject;
  private bayImage: BayImage | null = null;
  private set: StageSet | null = null;
  private pedestalGrid: OcclusionGrid | null = null;
  private whole: OcclusionGrid | null = null;
  private parts: readonly StagePart[] = [];
  /** The same parts as faint in the polished deck. */
  private mirrored: readonly HeroPart[] = [];
  private readonly turnModel = new Float32Array(16);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private look: HangarLook
  ) {
    this.pass = new HeroPass(gl);
    this.bay = linkProgram(gl, BAY_VERTEX, BAY_FRAGMENT, ['u_bay', 'u_light', 'u_shake']);
    this.glow = linkProgram(gl, GLOW_VERTEX, GLOW_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_shake',
      'u_focal',
    ]);
    this.cornerBuffer = made(gl.createBuffer());
    this.glowBuffer = made(gl.createBuffer());
    this.cornerVao = made(gl.createVertexArray());
    this.glowVao = made(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.of(0, -1, 1, -1, 0, 1, 1, 1), gl.STATIC_DRAW);
    for (const vao of [this.cornerVao, this.glowVao]) {
      gl.bindVertexArray(vao);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.glowData.byteLength, gl.DYNAMIC_DRAW);
    for (const [location, size, offset] of [
      [1, 4, 0],
      [2, 4, 4],
      [3, 3, 8],
    ] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, GLOW_FLOATS * 4, offset * 4);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
  }

  setLook(look: HangarLook): void {
    this.look = look;
  }

  /** Mount the turntable and bay. */
  setStage(set: StageSet): void {
    if (this.set?.pedestal !== set.pedestal) {
      this.pedestalGrid = occlusionGrid([set.pedestal]);
    }
    this.set = set;
    this.release();
  }

  /** Show these parts; `whole` is their contact shadow with everything seated. */
  setParts(parts: readonly StagePart[], whole: OcclusionGrid): void {
    this.rehearse(parts, whole);
    this.release();
  }

  /** Stand these parts alone on the stage, to put them on the GPU beside all it holds already. */
  rehearse(parts: readonly StagePart[], whole: OcclusionGrid): void {
    this.parts = parts;
    this.mirrored = parts.map((part) => ({
      ...coarser(part, 'far'),
      seam: part.seam,
      alone: null,
    }));
    this.whole = whole;
  }

  /** Whether `part` is on the GPU. */
  holds(part: StagePart): boolean {
    return this.pass.holds(part);
  }

  /** Free what nothing on the stage uses any more. */
  private release(): void {
    this.pass.keepOnly(
      [
        ...this.parts,
        ...this.mirrored,
        ...(this.set ? [this.set.pedestal, ...this.set.names, this.set.bay].map(setPiece) : []),
      ],
      [this.whole, this.pedestalGrid]
    );
  }

  private show(glow: number, deck: DeckState, mood: HeroMood): HeroShow {
    return { identity: this.look.identity, glow, mood, deck, alpha: 1 };
  }

  draw(frame: HangarFrame, dpr: number, spacing: number): void {
    const passes = this.passes(frame, dpr, spacing);
    while (!passes.next().done) {
      // One picture, all in this frame.
    }
  }

  /**
   * Draw one pass at a time, for a caller that spreads the first picture over frames: the browser
   * builds a shader again for each way it blends and each target it draws to.
   */
  *passes(frame: HangarFrame, dpr: number, spacing: number): Generator<void, void> {
    const gl = this.gl;
    const { view } = frame;
    const width = Math.max(1, Math.round(view.width * dpr));
    const height = Math.max(1, Math.round(view.height * dpr));
    if (gl.canvas.width !== width || gl.canvas.height !== height) {
      gl.canvas.width = width;
      gl.canvas.height = height;
    }
    const [cy, sy] = [Math.cos(view.yaw), Math.sin(view.yaw)];
    this.turnModel.set([cy, sy, 0, 0, -sy, cy, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    const body = { parts: this.parts, poses: frame.poses, whole: this.whole };
    this.pass.castShadow(frame.key, body);
    const still: HeroCamera = {
      viewProjection: view.viewProjection,
      toShade: view.toShade,
      eye: view.eye,
      perPixel: 1 / (view.focalPx * dpr),
      shake: [0, 0],
    };
    if (this.set) {
      this.keepBay(still, this.set, width, height);
      yield;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const shake = [(view.shakeX / view.width) * 2, (-view.shakeY / view.height) * 2] as const;
    const camera: HeroCamera = { ...still, shake };
    const show = {
      ...this.show(
        frame.heat,
        { spacing, ringRadius: frame.ring.radius, ringStrength: frame.ring.strength },
        frame.mood
      ),
      lamp: frame.lamp,
    };
    if (this.set && this.bayImage) {
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.bay.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.bayImage.texture);
      gl.uniform1i(this.bay.at.u_bay, 0);
      gl.uniform1f(this.bay.at.u_light, frame.bay);
      gl.uniform2f(this.bay.at.u_shake, ...shake);
      gl.bindVertexArray(this.cornerVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.DEPTH_TEST);
      const deck = { ...STILL, model: this.turnModel };
      const piece = (shape: HeroShape) => ({
        parts: [{ ...setPiece(shape), alone: this.pedestalGrid }],
        poses: [deck],
        whole: null,
      });
      this.pass.draw(camera, show, piece(this.set.pedestal));
      yield;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      for (const [axis, alpha] of frame.names.entries()) {
        if (alpha > 0) {
          this.pass.draw(camera, { ...show, alpha }, piece(this.set.names[axis] as HeroShape));
        }
      }
      // The model mirrored in the deck, clipped to it.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const image = { ...body, parts: this.mirrored };
      this.pass.layDepth(camera, image, true);
      this.pass.draw(camera, { ...show, mirror: { share: 0.3, fade: 3.4 } }, image);
      gl.disable(gl.BLEND);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      yield;
    }
    this.pass.layDepth(camera, body);
    this.pass.draw(camera, show, body);
    this.drawGlows(frame, shake);
    gl.bindVertexArray(null);
  }

  /** Redraw the bay only when the camera or the canvas has changed. */
  private keepBay(still: HeroCamera, set: StageSet, width: number, height: number): void {
    const gl = this.gl;
    if (this.bayImage && (this.bayImage.width !== width || this.bayImage.height !== height)) {
      this.dropBay();
    }
    this.bayImage ??= this.makeBay(width, height);
    const camera = Array.from(still.viewProjection, (value) => value.toFixed(3)).join();
    if (this.bayImage.camera === camera) {
      return;
    }
    this.bayImage.camera = camera;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bayImage.samples);
    gl.viewport(0, 0, width, height);
    gl.clearColor(...HERO_LIGHT.fogColor, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.pass.draw(
      still,
      { ...this.show(0, { spacing: 1, ringRadius: 0, ringStrength: 0 }, OPEN_MOOD), fog: true },
      { parts: [setPiece(set.bay)], poses: [STILL], whole: null }
    );
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.bayImage.samples);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.bayImage.framebuffer);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  private makeBay(width: number, height: number): BayImage {
    const gl = this.gl;
    const texture = made(gl.createTexture());
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = made(gl.createFramebuffer());
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const samples = made(gl.createFramebuffer());
    const color = made(gl.createRenderbuffer());
    const depth = made(gl.createRenderbuffer());
    gl.bindFramebuffer(gl.FRAMEBUFFER, samples);
    for (const [buffer, format, slot] of [
      [color, gl.RGBA8, gl.COLOR_ATTACHMENT0],
      [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
    ] as const) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, BAY_SAMPLES, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
    }
    return { texture, framebuffer, samples, color, depth, width, height, camera: '' };
  }

  private dropBay(): void {
    const gl = this.gl;
    const image = this.bayImage;
    if (image) {
      gl.deleteTexture(image.texture);
      gl.deleteFramebuffer(image.framebuffer);
      gl.deleteFramebuffer(image.samples);
      gl.deleteRenderbuffer(image.color);
      gl.deleteRenderbuffer(image.depth);
      this.bayImage = null;
    }
  }

  private drawGlows(frame: HangarFrame, shake: readonly [number, number]): void {
    const gl = this.gl;
    const count = Math.min(MAX_GLOWS, frame.glowCount);
    if (count === 0) {
      return;
    }
    for (let i = 0; i < count; i++) {
      packGlow(this.glowData, i, frame.glows[i] as StageGlow);
    }
    const at = this.glow.at;
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.glow.program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, frame.view.viewProjection);
    gl.uniform2f(at.u_viewport, frame.view.width, frame.view.height);
    gl.uniform2f(at.u_shake, ...shake);
    gl.uniform1f(at.u_focal, frame.view.focalPx);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.glowData, 0, count * GLOW_FLOATS);
    gl.bindVertexArray(this.glowVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  dispose(): void {
    const gl = this.gl;
    this.parts = [];
    this.set = null;
    this.whole = null;
    this.pedestalGrid = null;
    this.pass.dispose();
    this.dropBay();
    gl.deleteVertexArray(this.cornerVao);
    gl.deleteVertexArray(this.glowVao);
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteBuffer(this.glowBuffer);
    for (const program of [this.bay, this.glow]) {
      gl.deleteProgram(program.program);
    }
  }
}

function packGlow(target: Float32Array, index: number, glow: StageGlow): void {
  target.set(glow.a, index * GLOW_FLOATS);
  target[index * GLOW_FLOATS + 3] = glow.radius;
  target.set(glow.b, index * GLOW_FLOATS + 4);
  target[index * GLOW_FLOATS + 7] = glow.intensity;
  target.set(glow.color, index * GLOW_FLOATS + 8);
}
