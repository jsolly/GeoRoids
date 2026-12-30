/**
 * WebGL2 hangar stage (art canon, "Menu stage in both backends"): the hero
 * model with a perspective matrix and a depth buffer, on its turntable in the
 * hangar bay. Every surface is lit by the GLSL of `hero/heroLight.ts`, so this
 * renderer and `CanvasHangarRenderer` agree on color. A frame casts the key's
 * shadow map, lays the bay (drawn once and kept while the camera is still),
 * then the turntable, the model mirrored in its deck, the model, the test
 * burn's plumes and smoke, and the stage's additive light: engine throats,
 * seam tethers, seat flashes, sparks and the bay's lamps.
 */

import { FIRE_NOISE_SIZE, fireNoise } from '../stage/stageFire';
import {
  HANGAR_FIRE_GLSL,
  type HangarFire,
  type HangarSmoke,
  MAX_FIRES,
  PLUME_BOX,
  SMOKE_BOX,
} from './hangarFire';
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
const SAMPLES = 4;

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

const FIRE_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_a; // the bell's mouth or the puff's middle, world radius
layout(location = 2) in vec4 i_b; // the tip, or where the puff is lit from; the plume's gap between diamonds, 0 for a puff
layout(location = 3) in vec4 i_look; // a plume's heat, seed, seconds, opening; a puff's cover, seed, turn, deck height
layout(location = 4) in vec4 i_tone; // flame and how torn, or light and the bay's share
uniform mat4 u_viewProjection;
uniform vec2 u_viewport;
uniform vec2 u_shake;
uniform float u_focal;
uniform float u_climb; // world height a unit up the screen climbs
out vec2 v_at;
flat out float v_long;
flat out float v_gap;
flat out vec4 v_look;
flat out vec4 v_tone;
flat out vec2 v_toward;
flat out vec2 v_rise;
void main() {
  v_gap = i_b.w;
  v_look = i_look;
  v_tone = i_tone;
  v_long = 1.0;
  v_toward = vec2(0.0);
  v_rise = vec2(0.0);
  vec4 ca = u_viewProjection * vec4(i_a.xyz, 1.0);
  vec4 cb = u_viewProjection * vec4(i_b.xyz, 1.0);
  if (ca.w <= 0.05 || cb.w <= 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 half_ = u_viewport * 0.5;
  vec2 d = (cb.xy / cb.w - ca.xy / ca.w) * half_;
  float px = length(d);
  vec2 dir = px > 1e-4 ? d / px : vec2(1.0, 0.0);
  vec4 at;
  if (v_gap > 0.0) {
    // In true perspective, so one that blows at the lens widens toward it.
    v_long = distance(i_a.xyz, i_b.xyz) / i_a.w;
    float x = mix(-${PLUME_BOX.before.toFixed(2)}, v_long, a_corner.x);
    float y = a_corner.y * ${PLUME_BOX.across.toFixed(2)} * max(1.0, i_look.w);
    v_at = vec2(x, y);
    at = mix(ca, cb, x / v_long);
    at.xy += vec2(-dir.y, dir.x) * y * i_a.w * u_focal / half_;
  } else {
    float r = i_a.w * u_focal / ca.w;
    v_at = vec2(a_corner.x * 2.0 - 1.0, a_corner.y) * ${SMOKE_BOX.toFixed(2)};
    v_toward = dir * min(1.0, px / r);
    v_rise = vec2((i_a.z - i_look.w) / i_a.w, u_climb);
    at = ca;
    at.xy += v_at * r / half_ * ca.w;
  }
  gl_Position = at + vec4(u_shake * at.w, 0.0, 0.0);
}`;

const FIRE_FRAGMENT = `${HEADER}
in vec2 v_at;
flat in float v_long;
flat in float v_gap;
flat in vec4 v_look;
flat in vec4 v_tone;
flat in vec2 v_toward;
flat in vec2 v_rise;
out vec4 outColor;
${HANGAR_FIRE_GLSL}
void main() {
  outColor = v_gap > 0.0 ? plume(v_at, v_long, v_look, v_tone.rgb, v_gap, v_tone.a)
    : smoke(v_at, v_look, v_tone.rgb, v_tone.a, v_toward, v_rise);
}`;

const FIRE_FLOATS = 16;
/** Smoke that hides nothing: the first picture burns it, so the first test burn waits for no shader. */
const UNSEEN: HangarSmoke = {
  kind: 'smoke',
  a: [0, 0, 0],
  from: [0, 0, 1],
  radius: 0.1,
  cover: 0,
  seed: 0,
  turn: 0,
  ground: 0,
  lit: [0, 0, 0],
  ambient: 0,
};

/**
 * What every picture is drawn in, several samples a pixel, before it is copied where it is shown. Not
 * the canvas's own antialiasing, which only a new canvas size gives back, and that holds the page.
 */
interface Samples {
  readonly framebuffer: WebGLFramebuffer;
  readonly color: WebGLRenderbuffer;
  readonly depth: WebGLRenderbuffer;
  readonly width: number;
  readonly height: number;
}

interface BayImage {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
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
  private readonly fire;
  private readonly fireVao: WebGLVertexArrayObject;
  private readonly fireBuffer: WebGLBuffer;
  private readonly fireData = new Float32Array(MAX_FIRES * FIRE_FLOATS);
  private readonly noise: WebGLTexture;
  private warmed = false;
  private readonly cornerBuffer: WebGLBuffer;
  private readonly cornerVao: WebGLVertexArrayObject;
  private samples: Samples | null = null;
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
    this.fire = linkProgram(gl, FIRE_VERTEX, FIRE_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_shake',
      'u_focal',
      'u_climb',
      'u_noise',
    ]);
    this.noise = made(gl.createTexture());
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RG8,
      FIRE_NOISE_SIZE,
      FIRE_NOISE_SIZE,
      0,
      gl.RG,
      gl.UNSIGNED_BYTE,
      fireNoise()
    );
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.fireBuffer = made(gl.createBuffer());
    this.fireVao = made(gl.createVertexArray());
    this.cornerBuffer = made(gl.createBuffer());
    this.glowBuffer = made(gl.createBuffer());
    this.cornerVao = made(gl.createVertexArray());
    this.glowVao = made(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.of(0, -1, 1, -1, 0, 1, 1, 1), gl.STATIC_DRAW);
    for (const vao of [this.cornerVao, this.fireVao, this.glowVao]) {
      gl.bindVertexArray(vao);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    this.instances(this.glowVao, this.glowBuffer, this.glowData, [4, 4, 3]);
    this.instances(this.fireVao, this.fireBuffer, this.fireData, [4, 4, 4, 4]);
    gl.bindVertexArray(null);
  }

  /** One instance a row of `data` holds, its fields at locations 1 up. */
  private instances(
    vao: WebGLVertexArrayObject,
    buffer: WebGLBuffer,
    data: Float32Array,
    sizes: readonly number[]
  ): void {
    const gl = this.gl;
    const stride = sizes.reduce((sum, size) => sum + size, 0) * 4;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    let offset = 0;
    for (const [field, size] of sizes.entries()) {
      gl.enableVertexAttribArray(field + 1);
      gl.vertexAttribPointer(field + 1, size, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(field + 1, 1);
      offset += size * 4;
    }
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
    if (this.samples && (this.samples.width !== width || this.samples.height !== height)) {
      this.rest();
    }
    this.samples ??= this.makeSamples(width, height);
    const samples = this.samples.framebuffer;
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
      this.keepBay(still, this.set, samples, width, height);
      yield;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, samples);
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
    this.drawFires(frame, shake);
    this.drawGlows(frame, shake);
    gl.bindVertexArray(null);
    this.copySamples(samples, null, width, height);
  }

  /** Give back the full-size pictures; the next draw makes them again. */
  rest(): void {
    const gl = this.gl;
    if (this.samples) {
      gl.deleteFramebuffer(this.samples.framebuffer);
      gl.deleteRenderbuffer(this.samples.color);
      gl.deleteRenderbuffer(this.samples.depth);
      this.samples = null;
    }
    if (this.bayImage) {
      gl.deleteTexture(this.bayImage.texture);
      gl.deleteFramebuffer(this.bayImage.framebuffer);
      this.bayImage = null;
    }
  }

  /** Put what was drawn on the canvas, or in another picture of its size. */
  private copySamples(
    from: WebGLFramebuffer,
    to: WebGLFramebuffer | null,
    width: number,
    height: number
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // Copied, so a phone's GPU need not keep them.
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
  }

  /** Redraw the bay only when the camera or the canvas has changed. */
  private keepBay(
    still: HeroCamera,
    set: StageSet,
    samples: WebGLFramebuffer,
    width: number,
    height: number
  ): void {
    const gl = this.gl;
    this.bayImage ??= this.makeBay(width, height);
    const camera = Array.from(still.viewProjection, (value) => value.toFixed(3)).join();
    if (this.bayImage.camera === camera) {
      return;
    }
    this.bayImage.camera = camera;
    gl.bindFramebuffer(gl.FRAMEBUFFER, samples);
    gl.viewport(0, 0, width, height);
    gl.clearColor(...HERO_LIGHT.fogColor, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.pass.draw(
      still,
      { ...this.show(0, { spacing: 1, ringRadius: 0, ringStrength: 0 }, OPEN_MOOD), fog: true },
      { parts: [setPiece(set.bay)], poses: [STILL], whole: null }
    );
    this.copySamples(samples, this.bayImage.framebuffer, width, height);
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
    return { texture, framebuffer, camera: '' };
  }

  private makeSamples(width: number, height: number): Samples {
    const gl = this.gl;
    const framebuffer = made(gl.createFramebuffer());
    const color = made(gl.createRenderbuffer());
    const depth = made(gl.createRenderbuffer());
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    for (const [buffer, format, slot] of [
      [color, gl.RGBA8, gl.COLOR_ATTACHMENT0],
      [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
    ] as const) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SAMPLES, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
    }
    return { framebuffer, color, depth, width, height };
  }

  /** The burn, farthest first: a flame adds its light, and smoke hides what is behind it. */
  private drawFires(frame: HangarFrame, shake: readonly [number, number]): void {
    const fires = this.warmed ? frame.fires : [UNSEEN, ...frame.fires];
    this.warmed = true;
    if (fires.length === 0) {
      return;
    }
    if (fires.length > MAX_FIRES) {
      throw new Error(`The hangar burns at most ${MAX_FIRES} fires at once, not ${fires.length}`);
    }
    for (const [i, fire] of fires.entries()) {
      packFire(this.fireData, i, fire);
    }
    const gl = this.gl;
    const { view } = frame;
    const at = this.fire.at;
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.fire.program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, view.viewProjection);
    gl.uniform2f(at.u_viewport, view.width, view.height);
    gl.uniform2f(at.u_shake, ...shake);
    gl.uniform1f(at.u_focal, view.focalPx);
    gl.uniform1f(at.u_climb, view.up[2]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.uniform1i(at.u_noise, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fireBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.fireData, 0, fires.length * FIRE_FLOATS);
    gl.bindVertexArray(this.fireVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, fires.length);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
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
    this.rest();
    gl.deleteVertexArray(this.cornerVao);
    gl.deleteVertexArray(this.glowVao);
    gl.deleteVertexArray(this.fireVao);
    gl.deleteBuffer(this.fireBuffer);
    gl.deleteTexture(this.noise);
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteBuffer(this.glowBuffer);
    for (const program of [this.bay, this.glow, this.fire]) {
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

function packFire(target: Float32Array, index: number, fire: HangarFire): void {
  const o = index * FIRE_FLOATS;
  target.set(fire.a, o);
  target[o + 3] = fire.radius;
  if (fire.kind === 'plume') {
    const { shape } = fire;
    target.set([...fire.b, shape.gap, fire.heat, fire.seed, fire.time, shape.opens], o + 4);
    target.set([...fire.flame, shape.torn], o + 12);
    return;
  }
  target.set([...fire.from, 0, fire.cover, fire.seed, fire.turn, fire.ground], o + 4);
  target.set([...fire.lit, fire.ambient], o + 12);
}
