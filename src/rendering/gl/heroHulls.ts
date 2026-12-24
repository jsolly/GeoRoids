/**
 * The crew's hulls, drawn as hero objects. They never take the governed scene
 * scale: each hull is lit, multisampled, into its own tile at up to three times
 * the canvas's pixels, tone-mapped there, and laid over the finished world as
 * one filtered quad, so its edges and markings stay smooth at any pixel ratio.
 *
 * The first time a model is flown its surface maps are baked on the GPU, seen
 * straight down like play: open sky (occlusion), edge wear, height, groove
 * slopes, and how its bells and guns light its plating. The painted markings
 * come from `shipDetail.ts`. The maps never change afterwards, so a hull costs
 * four draws a frame: its shadow, its light in the scene, its tile and its quad.
 * A refitted ship is one model like any other (`shipFits.ts`), so it costs the
 * same; only the most recently flown models keep their maps.
 */

import type { GpuResources } from '../gpuResources';
import type { MeshEntry, ShipFit } from '../scene/meshes';
import { HERO_SLOTS, MESH_RIM, MESH_ROW, type SceneFrame } from '../scene/sceneFrame';
import { SHADOW_DIRECTION } from '../scene/shading';
import { paintShipDetail, type ShipLamps, shipLamps } from '../scene/shipDetail';
import { meshAt } from '../scene/shipFits';
import { CABIN, PILOT_MARKS, SHIP_LIGHT } from '../scene/shipLight';
import { setBurstLights } from './glCommon';
import { FULLSCREEN_VERTEX } from './glShaders';
import {
  HERO_FRAGMENT,
  HERO_LAMP_FRAGMENT,
  HERO_LAMPS,
  HERO_MAP,
  HERO_QUAD_FRAGMENT,
  HERO_QUAD_VERTEX,
  HERO_RELIEF_FRAGMENT,
  HERO_RELIEF_VERTEX,
  HERO_SHADOW_FRAGMENT,
  HERO_SHADOW_VERTEX,
  HERO_SURFACE_FRAGMENT,
  HERO_VERTEX,
} from './heroShaders';

/** Side of a hull's tile, in texels. */
const TILE = 512;
/**
 * The most of a tile a hull is lit into. Never all of it: Chromium's ANGLE lost one
 * hull's tile from the second frame on when several hulls each resolved the whole
 * shared multisampled target, and never when the resolve left a texel out.
 */
const LARGEST_HULL = TILE - 1;
/** The most a hull is supersampled. */
const MAX_SUPERSAMPLE = 3;
const SAMPLES = 4;
/** Canvas pixels kept clear round a hull's reach, for its filtered edge. */
const PAD = 3;
/**
 * The outline rims: width as a share of the hull's reach and never under `leastPixels` canvas
 * pixels, so a small hull's rim is a line rather than broken dots; and strength per unit of rim.
 */
const RIM = { width: 0.055, leastPixels: 2.5, gain: 0.2 } as const;
/**
 * A hull this many canvas pixels across starts to show its lettering, rivets and panel lines, and
 * from `full` shows them all; a smaller one keeps its big blocks of colour clean.
 */
const FINE_DETAIL = { from: 110, full: 250 } as const;
/** How far a level hull's shadow falls from it, in hull radii, and how far a full bank slides it. */
const SHADOW = { offset: 0.22, bankSlide: 0.42 } as const;

/** Models whose maps are kept, the longest unflown dropped first: every hull of a frame, and a few to spare. */
const MAPS_KEPT = HERO_SLOTS + 4;

interface SurfaceMaps {
  readonly surface: WebGLTexture;
  readonly lamps: WebGLTexture;
  readonly detail: WebGLTexture;
  readonly coats: WebGLTexture;
}

interface Program<Name extends string> {
  readonly program: WebGLProgram;
  readonly uniforms: Readonly<Record<Name, WebGLUniformLocation>>;
}

/** What the world pass knows about the canvas and its post chain. */
interface HeroCanvas {
  width: number;
  height: number;
}

interface HeroTile {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
}

export class HeroHulls {
  private readonly hull: Program<
    | 'u_view'
    | 'u_time'
    | 'u_atlas'
    | 'u_surface'
    | 'u_lamps'
    | 'u_detail'
    | 'u_coats'
    | 'u_markBox'
    | 'u_cabin'
    | 'u_fine'
    | 'u_bursts'
    | 'u_burstCount'
  >;
  private readonly shadow: Program<'u_view' | 'u_place' | 'u_cast' | 'u_surface' | 'u_alpha'>;
  private readonly quad: Program<
    'u_rect' | 'u_span' | 'u_rim' | 'u_kicker' | 'u_hero' | 'u_bloom' | 'u_bloomGain' | 'u_aspect'
  >;
  private readonly reliefBake: Program<'u_atlas' | 'u_base'>;
  private readonly surfaceBake: Program<'u_relief' | 'u_detail'>;
  private readonly lampBake: Program<'u_relief' | 'u_detail' | 'u_bells' | 'u_guns'>;
  private readonly rows: WebGLVertexArrayObject;
  private readonly empty: WebGLVertexArrayObject;
  /** The multisampled target every hull is lit into, then the resolved tile of each slot. */
  private readonly samplesFbo: WebGLFramebuffer;
  private readonly tiles: HeroTile[] = [];
  /** Baked maps by model, the most recently flown last. */
  private readonly maps = new Map<MeshEntry, SurfaceMaps>();
  /** The maps of each hull that holds a tile this frame. */
  private readonly hullMaps: SurfaceMaps[] = [];
  private count = 0;
  private readonly heroRow = new Int32Array(HERO_SLOTS);
  private readonly sizes = new Float32Array(HERO_SLOTS);
  /** Side of each hull's quad on the canvas, in canvas pixels. */
  private readonly sides = new Float32Array(HERO_SLOTS);
  /** World view of each tile: centre x, y, clip units per world unit x, y. */
  private readonly views = new Float32Array(HERO_SLOTS * 4);
  private readonly rects = new Float32Array(HERO_SLOTS * 4);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly owner: GpuResources,
    private readonly meshTexture: WebGLTexture,
    private readonly meshRows: WebGLBuffer
  ) {
    this.hull = this.link(HERO_VERTEX, HERO_FRAGMENT, [
      'u_view',
      'u_time',
      'u_atlas',
      'u_surface',
      'u_lamps',
      'u_detail',
      'u_coats',
      'u_markBox',
      'u_cabin',
      'u_fine',
      'u_bursts',
      'u_burstCount',
    ]);
    this.shadow = this.link(HERO_SHADOW_VERTEX, HERO_SHADOW_FRAGMENT, [
      'u_view',
      'u_place',
      'u_cast',
      'u_surface',
      'u_alpha',
    ]);
    this.quad = this.link(HERO_QUAD_VERTEX, HERO_QUAD_FRAGMENT, [
      'u_rect',
      'u_span',
      'u_rim',
      'u_kicker',
      'u_hero',
      'u_bloom',
      'u_bloomGain',
      'u_aspect',
    ]);
    this.reliefBake = this.link(HERO_RELIEF_VERTEX, HERO_RELIEF_FRAGMENT, ['u_atlas', 'u_base']);
    this.surfaceBake = this.link(FULLSCREEN_VERTEX, HERO_SURFACE_FRAGMENT, [
      'u_relief',
      'u_detail',
    ]);
    this.lampBake = this.link(FULLSCREEN_VERTEX, HERO_LAMP_FRAGMENT, [
      'u_relief',
      'u_detail',
      'u_bells',
      'u_guns',
    ]);
    this.rows = owner.vertexArray();
    this.empty = owner.vertexArray();
    gl.bindVertexArray(this.rows);
    for (let a = 0; a < MESH_ROW / 4; a++) {
      gl.enableVertexAttribArray(a);
      gl.vertexAttribDivisor(a, 1);
    }
    gl.bindVertexArray(null);

    this.samplesFbo = owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.samplesFbo);
    const samples = Math.min(SAMPLES, gl.getParameter(gl.MAX_SAMPLES) as number);
    for (const [attachment, format] of [
      [gl.COLOR_ATTACHMENT0, gl.RGBA8],
      [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24],
    ] as const) {
      const buffer = owner.renderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, TILE, TILE);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
    }
    this.requireComplete('hero tile');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Hulls that hold a tile this frame. */
  drawn(): number {
    return this.count;
  }

  /** Bytes of the multisampled target, the tiles handed out so far and the baked maps. */
  bytes(): number {
    const mips = 4 / 3;
    return (
      TILE * TILE * 4 * (SAMPLES * 2 + this.tiles.length) +
      this.maps.size * HERO_MAP * HERO_MAP * 4 * 4 * mips
    );
  }

  /**
   * Give every hero hull on screen a tile, its corner on a whole canvas pixel. A
   * hull off screen keeps no tile, and its row leaves the scene as well.
   */
  assign(frame: SceneFrame, canvas: HeroCanvas): void {
    const view = frame.view;
    const kx = (view.zoom * canvas.width) / view.width;
    const ky = (view.zoom * canvas.height) / view.height;
    const rows = frame.meshes;
    let count = 0;
    for (let h = 0; h < frame.heroCount; h++) {
      const row = frame.heroRows[h] as number;
      const o = row * MESH_ROW;
      const half = Math.ceil((frame.heroReach[h] as number) * Math.max(kx, ky)) + PAD;
      const px = canvas.width / 2 + ((rows[o] as number) - view.centerX) * kx;
      const py = canvas.height / 2 - ((rows[o + 1] as number) - view.centerY) * ky;
      if (px + half < 0 || px - half > canvas.width || py + half < 0 || py - half > canvas.height) {
        continue;
      }
      const side = 2 * half;
      const cornerX = Math.floor(px - half);
      const cornerY = Math.floor(py - half);
      const size = Math.min(LARGEST_HULL, side * MAX_SUPERSAMPLE);
      const t = count * 4;
      this.views[t] = view.centerX + (cornerX + half - canvas.width / 2) / kx;
      this.views[t + 1] = view.centerY + (canvas.height / 2 - cornerY - half) / ky;
      this.views[t + 2] = (2 * kx) / side;
      this.views[t + 3] = (-2 * ky) / side;
      this.rects[t] = (2 * cornerX) / canvas.width - 1;
      this.rects[t + 1] = (2 * cornerY) / canvas.height - 1;
      this.rects[t + 2] = (2 * side) / canvas.width;
      this.rects[t + 3] = (2 * side) / canvas.height;
      this.heroRow[count] = row;
      this.sizes[count] = size;
      this.sides[count] = side;
      count += 1;
    }
    this.count = count;
  }

  /**
   * Add every hull's own lights to the bound scene target for the bloom to spread,
   * with the renderer's mesh program and its uniforms already bound.
   */
  drawGlow(frame: SceneFrame): number {
    const gl = this.gl;
    gl.bindVertexArray(this.rows);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshRows);
    for (let i = 0; i < this.count; i++) {
      this.drawHull(frame, this.heroRow[i] as number);
    }
    return this.count;
  }

  /** Draw one mesh row with the bound program: only its own vertices, not the atlas's longest mesh. */
  private drawHull(frame: SceneFrame, row: number): void {
    const gl = this.gl;
    const o = row * MESH_ROW;
    for (let a = 0; a < MESH_ROW / 4; a++) {
      gl.vertexAttribPointer(a, 4, gl.FLOAT, false, MESH_ROW * 4, (o + a * 4) * 4);
    }
    gl.drawArraysInstanced(gl.TRIANGLES, 0, frame.meshes[o + 5] as number, 1);
  }

  /** Lay each hull's soft shadow on the floor of the bound scene target (premultiplied blending on). */
  drawShadows(frame: SceneFrame, viewX: number, viewY: number): number {
    if (this.count === 0) {
      return 0;
    }
    const gl = this.gl;
    const rows = frame.meshes;
    gl.useProgram(this.shadow.program);
    const u = this.shadow.uniforms;
    gl.bindVertexArray(this.empty);
    gl.uniform4f(u.u_view, frame.view.centerX, frame.view.centerY, viewX, viewY);
    // Unit 1: the scene's mesh passes keep the atlas on unit 0.
    gl.uniform1i(u.u_surface, 1);
    gl.activeTexture(gl.TEXTURE1);
    for (let i = 0; i < this.count; i++) {
      const o = (this.heroRow[i] as number) * MESH_ROW;
      const spread = rows[o + 17] as number;
      const alpha = (rows[o + 15] as number) * Math.max(0, 1 - spread);
      if (alpha <= 0) {
        continue;
      }
      gl.bindTexture(gl.TEXTURE_2D, (this.hullMaps[i] as SurfaceMaps).surface);
      gl.uniform4f(
        u.u_place,
        rows[o] as number,
        rows[o + 1] as number,
        rows[o + 2] as number,
        rows[o + 3] as number
      );
      // The shadow slides toward the wing that drops as the hull banks.
      const bank = rows[o + 6] as number;
      const angle = rows[o + 3] as number;
      const slide = Math.sin(bank) * SHADOW.bankSlide;
      gl.uniform4f(
        u.u_cast,
        SHADOW_DIRECTION[0] * SHADOW.offset - Math.sin(angle) * slide,
        SHADOW_DIRECTION[1] * SHADOW.offset + Math.cos(angle) * slide,
        bank,
        0
      );
      gl.uniform1f(u.u_alpha, alpha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.activeTexture(gl.TEXTURE0);
    return this.count;
  }

  /**
   * Allocate the tiles this frame needs and bake the maps of any model flown for the
   * first time. Call before the frame binds a target, a texture or a program.
   */
  prepare(frame: SceneFrame): void {
    this.gl.activeTexture(this.gl.TEXTURE0);
    while (this.tiles.length < this.count) {
      const texture = this.owner.texture(TILE, TILE, this.gl.RGBA8);
      this.filter(false);
      this.tiles.push({ texture, fbo: this.target(texture) });
    }
    for (let i = 0; i < this.count; i++) {
      const model = meshAt(frame.meshes[(this.heroRow[i] as number) * MESH_ROW + 4] as number);
      const maps = this.maps.get(model) ?? this.bake(model);
      this.maps.delete(model);
      this.maps.set(model, maps);
      this.hullMaps[i] = maps;
    }
    for (const [model, { surface, lamps, detail, coats }] of this.maps) {
      if (this.maps.size <= MAPS_KEPT) {
        break;
      }
      this.maps.delete(model);
      this.owner.releaseTargets([surface, lamps, detail, coats], [], []);
    }
  }

  /** Light every hull into its tile. Leaves blending, depth and scissor off. */
  drawTiles(frame: SceneFrame): number {
    if (this.count === 0) {
      return 0;
    }
    const gl = this.gl;
    gl.useProgram(this.hull.program);
    const u = this.hull.uniforms;
    gl.uniform1f(u.u_time, frame.time);
    gl.uniform1i(u.u_atlas, 0);
    gl.uniform1i(u.u_surface, 1);
    gl.uniform1i(u.u_lamps, 2);
    gl.uniform1i(u.u_detail, 3);
    gl.uniform1i(u.u_coats, 4);
    setBurstLights(gl, u.u_bursts, u.u_burstCount, frame);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.meshTexture);
    gl.bindVertexArray(this.rows);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshRows);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    for (let i = 0; i < this.count; i++) {
      const row = this.heroRow[i] as number;
      const size = this.sizes[i] as number;
      const t = i * 4;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.samplesFbo);
      gl.viewport(0, 0, size, size);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const maps = this.hullMaps[i] as SurfaceMaps;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, maps.surface);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, maps.lamps);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, maps.detail);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, maps.coats);
      gl.uniform4f(
        u.u_view,
        this.views[t] as number,
        this.views[t + 1] as number,
        this.views[t + 2] as number,
        this.views[t + 3] as number
      );
      const model = meshAt(frame.meshes[row * MESH_ROW + 4] as number);
      const { kitId } = model.ship as ShipFit;
      const [x0, y0, x1, y1] = PILOT_MARKS.box[kitId];
      const [seatX, seatY, seatReach] = CABIN.seat[kitId];
      const unit = model.sourceScale;
      gl.uniform3f(u.u_cabin, seatX * unit, seatY * unit, seatReach * unit);
      gl.uniform1f(u.u_fine, fineShare(this.sides[i] as number));
      gl.uniform4f(u.u_markBox, x0 * unit, y0 * unit, x1 * unit, y1 * unit);
      this.drawHull(frame, row);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.samplesFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, (this.tiles[i] as HeroTile).fbo);
      gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0);
    return this.count;
  }

  /** Lay the tiles over the world on the bound canvas, lowest priority first. */
  drawQuads(frame: SceneFrame, bloom: WebGLTexture, bloomGain: number): number {
    if (this.count === 0) {
      return 0;
    }
    const gl = this.gl;
    gl.useProgram(this.quad.program);
    const u = this.quad.uniforms;
    gl.bindVertexArray(this.empty);
    gl.uniform1i(u.u_hero, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloom);
    gl.uniform1i(u.u_bloom, 1);
    gl.uniform1f(u.u_bloomGain, bloomGain);
    gl.uniform1f(u.u_aspect, frame.view.width / frame.view.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    const rows = frame.meshes;
    for (let i = this.count - 1; i >= 0; i--) {
      const o = (this.heroRow[i] as number) * MESH_ROW;
      const span = (this.sizes[i] as number) / TILE;
      const strength = (rows[o + MESH_RIM] as number) * RIM.gain;
      const t = i * 4;
      gl.bindTexture(gl.TEXTURE_2D, (this.tiles[i] as HeroTile).texture);
      gl.uniform4f(
        u.u_rect,
        this.rects[t] as number,
        this.rects[t + 1] as number,
        this.rects[t + 2] as number,
        this.rects[t + 3] as number
      );
      gl.uniform1f(u.u_span, span);
      gl.uniform4f(
        u.u_rim,
        (rows[o + 8] as number) * strength,
        (rows[o + 9] as number) * strength,
        (rows[o + 10] as number) * strength,
        Math.max(RIM.width / 2, RIM.leastPixels / (this.sides[i] as number)) * span
      );
      gl.uniform1f(
        u.u_kicker,
        SHIP_LIGHT.kickerRim * (rows[o + 15] as number) * Math.max(0, 1 - (rows[o + 17] as number))
      );
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.BLEND);
    return this.count;
  }

  /** Bake one model's surface maps; four passes, once per model and context. */
  private bake(entry: MeshEntry): SurfaceMaps {
    const gl = this.gl;
    const owner = this.owner;
    const levels = Math.log2(HERO_MAP) + 1;
    const paint = paintShipDetail(entry, HERO_MAP);
    const [detail, coats] = [paint.detail, paint.coats].map((image) => {
      const map = owner.texture(HERO_MAP, HERO_MAP, gl.RGBA8, levels);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
      this.filter(true);
      gl.generateMipmap(gl.TEXTURE_2D);
      return map;
    }) as [WebGLTexture, WebGLTexture];

    // The scratch relief and its depth live only for this bake.
    const relief = owner.texture(HERO_MAP, HERO_MAP, gl.RGBA8);
    this.filter(false);
    const reliefFbo = this.target(relief);
    const depth = owner.renderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, HERO_MAP, HERO_MAP);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    this.requireComplete('hull relief');
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.viewport(0, 0, HERO_MAP, HERO_MAP);
    gl.clearColor(0, 0.5, 0.5, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const from = this.reliefBake;
    gl.useProgram(from.program);
    gl.bindVertexArray(this.empty);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.meshTexture);
    gl.uniform1i(from.uniforms.u_atlas, 0);
    gl.uniform1i(from.uniforms.u_base, entry.base);
    gl.drawArrays(gl.TRIANGLES, 0, entry.count);
    gl.disable(gl.DEPTH_TEST);

    const surface = owner.texture(HERO_MAP, HERO_MAP, gl.RGBA8, levels);
    const surfaceFbo = this.target(surface);
    const open = this.surfaceBake;
    gl.useProgram(open.program);
    gl.bindTexture(gl.TEXTURE_2D, relief);
    gl.uniform1i(open.uniforms.u_relief, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, detail);
    gl.uniform1i(open.uniforms.u_detail, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, surface);
    this.filter(true);
    gl.generateMipmap(gl.TEXTURE_2D);

    const lamps = owner.texture(HERO_MAP, HERO_MAP, gl.RGBA8, levels);
    const lampsFbo = this.target(lamps);
    const lit = this.lampBake;
    gl.useProgram(lit.program);
    gl.bindTexture(gl.TEXTURE_2D, relief);
    gl.uniform1i(lit.uniforms.u_relief, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, detail);
    gl.uniform1i(lit.uniforms.u_detail, 1);
    const sources = shipLamps(entry);
    gl.uniform3fv(lit.uniforms.u_bells, lampRows(sources.bells));
    gl.uniform3fv(lit.uniforms.u_guns, lampRows(sources.guns));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, lamps);
    this.filter(true);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    owner.releaseTargets([relief], [reliefFbo, surfaceFbo, lampsFbo], [depth]);
    return { surface, lamps, detail, coats };
  }

  private target(texture: WebGLTexture): WebGLFramebuffer {
    const gl = this.gl;
    const fbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return fbo;
  }

  private requireComplete(name: string): void {
    const gl = this.gl;
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`The ${name} target is incomplete`);
    }
  }

  private filter(mipmapped: boolean): void {
    const gl = this.gl;
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private link<Name extends string>(
    vertex: string,
    fragment: string,
    names: readonly Name[]
  ): Program<Name> {
    const program = this.owner.program(vertex, fragment);
    const uniforms = {} as Record<Name, WebGLUniformLocation>;
    for (const name of names) {
      uniforms[name] = this.owner.uniform(program, name);
    }
    return { program, uniforms };
  }
}

/** 0..1 how much of the fine marking a hull `side` canvas pixels across has room to show. */
function fineShare(side: number): number {
  return Math.max(
    0,
    Math.min(1, (side - FINE_DETAIL.from) / (FINE_DETAIL.full - FINE_DETAIL.from))
  );
}

/** x, y, reach of up to `HERO_LAMPS` lights, zero where unused. */
function lampRows(lamps: ShipLamps['bells']): Float32Array {
  if (lamps.length > HERO_LAMPS) {
    throw new Error(`A hull's maps hold ${HERO_LAMPS} lights a kind, got ${lamps.length}`);
  }
  const rows = new Float32Array(HERO_LAMPS * 3);
  lamps.forEach((lamp, i) => {
    rows.set(lamp, i * 3);
  });
  return rows;
}
