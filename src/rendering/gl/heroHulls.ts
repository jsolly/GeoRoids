/**
 * The crew's hulls, drawn as hero objects. They never take the governed scene scale: each hull
 * is lit into its own tile at up to three times the canvas's pixels, tone-mapped there, and laid over
 * the finished world as one filtered quad, so its edges and markings stay smooth at any pixel
 * ratio.
 *
 * A hull is four baked pictures (`shipBake.ts`), so it costs five quads a frame whatever its model
 * and fit: the calm round it, its shadow, its light in the scene, its tile and that tile on the
 * canvas. The pictures are uploaded the first time it is flown: a crewmate's one a frame while
 * another hull of its kit can stand in, because all four at once can cost a frame, and the pilot's
 * own all at once, because nothing stands in for it. Only the most recently flown hulls keep theirs.
 */

import type { GpuResources } from '../gpuResources';
import { crossingOf, HULL_SLOTS, type HullRow, type SceneFrame } from '../scene/sceneFrame';
import { KEY_LIGHT, SHADOW_DIRECTION } from '../scene/shading';
import type { ShipHull } from '../scene/shipHulls';
import {
  BEACONS,
  barrelsOf,
  crewPaint,
  FILL_LIGHT,
  hullAxes,
  PILOT_MARKS,
  SHIP_LIGHT,
  towardKey,
  woundOn,
} from '../scene/shipLight';
import { HULL_DEPTH, HULL_MAP, HULL_REACH } from '../scene/shipPictures';
import { HULL_SHADOW, poolStrength } from '../scene/shipPool';
import { setBurstLights } from './glCommon';
import {
  HULL_FRAGMENT,
  HULL_GLOW_FRAGMENT,
  HULL_PIECES,
  HULL_QUAD_FRAGMENT,
  HULL_QUAD_VERTEX,
  HULL_SHADOW_FRAGMENT,
  HULL_SHADOW_VERTEX,
  HULL_VERTEX,
  SHIP_POOL_FRAGMENT,
  SHIP_POOL_VERTEX,
} from './heroShaders';

/** Side of a hull's tile, in texels, and the most a hull is supersampled into it. */
const TILE = 512;
const MAX_SUPERSAMPLE = 3;
/** Canvas pixels kept clear round a hull's reach, for its filtered edge. */
const PAD = 3;
/**
 * The closer, lighter shadow a hull lays on another it flies over. It and a line of light along both
 * their outlines, each in its pilot's colour and so many CSS pixels wide, keep the two apart.
 */
const CONTACT = { offset: 0.16, alpha: 0.62 } as const;
const CROSSING_RIM = 3;
/** Hulls whose textures are kept, the longest unflown dropped first: a full frame, and a few to spare. */
const HULLS_KEPT = HULL_SLOTS + 4;

const PICTURES = ['paint', 'finish', 'relief', 'light'] as const;
type HullTextures = Record<(typeof PICTURES)[number], WebGLTexture>;

function isWhole(textures: Partial<HullTextures>): textures is HullTextures {
  return PICTURES.every((name) => textures[name]);
}

interface Program<Name extends string> {
  readonly program: WebGLProgram;
  readonly uniforms: Readonly<Record<Name, WebGLUniformLocation>>;
}

/** The canvas the tiles are laid on, in its own pixels. */
interface HeroCanvas {
  width: number;
  height: number;
}

/** One hull on screen this frame, and the tile it is lit into. */
interface HeroTile {
  readonly texture: WebGLTexture;
  readonly fbo: WebGLFramebuffer;
  row: HullRow;
  textures: HullTextures;
  /** Side of the lit part of the tile, in texels, and of its quad on the canvas. */
  size: number;
  side: number;
  /** World view of the tile: centre x, y, clip units per world unit x, y. */
  readonly view: Float32Array;
  readonly rect: Float32Array;
}

export class HeroHulls {
  private readonly hull: Program<
    | 'u_view'
    | 'u_stand'
    | 'u_pieces'
    | 'u_paint'
    | 'u_finish'
    | 'u_relief'
    | 'u_light'
    | 'u_lod'
    | 'u_pixel'
    | 'u_joints'
    | 'u_barrels'
    | 'u_recoil'
    | 'u_glint'
    | 'u_place'
    | 'u_bank'
    | 'u_key'
    | 'u_eye'
    | 'u_fill'
    | 'u_toward'
    | 'u_burnt'
    | 'u_identity'
    | 'u_crew'
    | 'u_events'
    | 'u_livery'
    | 'u_markBox'
    | 'u_hauler'
    | 'u_beacon'
    | 'u_bursts'
    | 'u_burstCount'
  >;
  private readonly glow: Program<
    'u_view' | 'u_stand' | 'u_pieces' | 'u_paint' | 'u_finish' | 'u_glow' | 'u_roll'
  >;
  private readonly shadow: Program<'u_view' | 'u_stand' | 'u_paint' | 'u_cast'>;
  private readonly quad: Program<
    'u_rect' | 'u_span' | 'u_rim' | 'u_hull' | 'u_bloom' | 'u_bloomGain' | 'u_aspect'
  >;
  private readonly pool: Program<'u_view' | 'u_pools' | 'u_burns' | 'u_fires' | 'u_poolCount'>;
  private readonly poolRows = new Float32Array(HULL_SLOTS * 4);
  private readonly poolBurns = new Float32Array(HULL_SLOTS * 3);
  private readonly poolFires = new Float32Array(HULL_SLOTS * 3);
  private readonly empty: WebGLVertexArrayObject;
  private readonly tiles: HeroTile[] = [];
  private count = 0;
  /** Canvas pixels to a CSS pixel. */
  private density = 1;
  /** Uploaded hulls and those on their way up, the most recently flown last. */
  private readonly uploaded = new Map<ShipHull, Partial<HullTextures>>();
  /** A picture has gone up this frame. */
  private sent = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly owner: GpuResources
  ) {
    this.hull = this.link(HULL_VERTEX, HULL_FRAGMENT, [
      'u_view',
      'u_stand',
      'u_pieces',
      'u_paint',
      'u_finish',
      'u_relief',
      'u_light',
      'u_lod',
      'u_pixel',
      'u_joints',
      'u_barrels',
      'u_recoil',
      'u_glint',
      'u_place',
      'u_bank',
      'u_key',
      'u_eye',
      'u_fill',
      'u_toward',
      'u_burnt',
      'u_identity',
      'u_crew',
      'u_events',
      'u_livery',
      'u_markBox',
      'u_hauler',
      'u_beacon',
      'u_bursts',
      'u_burstCount',
    ]);
    this.glow = this.link(HULL_VERTEX, HULL_GLOW_FRAGMENT, [
      'u_view',
      'u_stand',
      'u_pieces',
      'u_paint',
      'u_finish',
      'u_glow',
      'u_roll',
    ]);
    this.shadow = this.link(HULL_SHADOW_VERTEX, HULL_SHADOW_FRAGMENT, [
      'u_view',
      'u_stand',
      'u_paint',
      'u_cast',
    ]);
    this.quad = this.link(HULL_QUAD_VERTEX, HULL_QUAD_FRAGMENT, [
      'u_rect',
      'u_span',
      'u_rim',
      'u_hull',
      'u_bloom',
      'u_bloomGain',
      'u_aspect',
    ]);
    this.pool = this.link(SHIP_POOL_VERTEX, SHIP_POOL_FRAGMENT, [
      'u_view',
      'u_pools',
      'u_burns',
      'u_fires',
      'u_poolCount',
    ]);
    this.empty = owner.vertexArray();
  }

  /** Hulls that hold a tile this frame. */
  drawn(): number {
    return this.count;
  }

  /** Bytes of the tiles handed out so far and of the hulls' textures. */
  bytes(): number {
    const mips = 4 / 3;
    return (
      TILE * TILE * 4 * this.tiles.length +
      this.uploaded.size * HULL_MAP * HULL_MAP * 4 * PICTURES.length * mips
    );
  }

  /**
   * Give every hull on screen a tile, its corner on a whole canvas pixel, and its textures. Call
   * before the frame binds a target, a texture or a program.
   */
  prepare(frame: SceneFrame, canvas: HeroCanvas): void {
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.sent = false;
    // Before any is picked, so a hull drawn this frame keeps its textures.
    for (const [hull, textures] of this.uploaded) {
      if (this.uploaded.size <= HULLS_KEPT) {
        break;
      }
      this.uploaded.delete(hull);
      this.owner.releaseTargets(Object.values(textures), [], []);
    }
    const view = frame.view;
    const kx = (view.zoom * canvas.width) / view.width;
    const ky = (view.zoom * canvas.height) / view.height;
    this.count = 0;
    this.density = canvas.width / view.width;
    for (const row of frame.hulls) {
      const half = Math.ceil(row.reach * Math.max(kx, ky)) + PAD;
      const px = canvas.width / 2 + (row.x - view.centerX) * kx;
      const py = canvas.height / 2 - (row.y - view.centerY) * ky;
      if (px + half < 0 || px - half > canvas.width || py + half < 0 || py - half > canvas.height) {
        continue;
      }
      const textures = this.texturesOf(row.hull, row.own);
      const tile = this.tiles[this.count] ?? this.addTile(row, textures);
      tile.row = row;
      tile.textures = textures;
      tile.side = 2 * half;
      tile.size = Math.min(TILE, tile.side * MAX_SUPERSAMPLE);
      const cornerX = Math.floor(px - half);
      const cornerY = Math.floor(py - half);
      tile.view[0] = view.centerX + (cornerX + half - canvas.width / 2) / kx;
      tile.view[1] = view.centerY + (canvas.height / 2 - cornerY - half) / ky;
      tile.view[2] = (2 * kx) / tile.side;
      tile.view[3] = (-2 * ky) / tile.side;
      tile.rect[0] = (2 * cornerX) / canvas.width - 1;
      tile.rect[1] = (2 * cornerY) / canvas.height - 1;
      tile.rect[2] = (2 * tile.side) / canvas.width;
      tile.rect[3] = (2 * tile.side) / canvas.height;
      this.count += 1;
    }
  }

  /** Calm the floor in the bound scene target round every ship and lay its fire there (premultiplied blending on). */
  drawPools({ hulls, view }: SceneFrame, viewX: number, viewY: number): number {
    if (hulls.length === 0) {
      return 0;
    }
    const gl = this.gl;
    const u = this.pool.uniforms;
    hulls.forEach((row, i) => {
      this.poolRows.set([row.x, row.y, row.radius, poolStrength(row)], i * 4);
      this.poolBurns.set([Math.cos(row.angle), Math.sin(row.angle), row.fire], i * 3);
      this.poolFires.set(row.identity, i * 3);
    });
    gl.useProgram(this.pool.program);
    gl.bindVertexArray(this.empty);
    gl.uniform4f(u.u_view, view.centerX, view.centerY, viewX, viewY);
    gl.uniform4fv(u.u_pools, this.poolRows);
    gl.uniform3fv(u.u_burns, this.poolBurns);
    gl.uniform3fv(u.u_fires, this.poolFires);
    gl.uniform1i(u.u_poolCount, hulls.length);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, hulls.length);
    return 1;
  }

  /** Draw one hull's shadow, falling `offset` model units from it, into the bound target. */
  private castShadow(
    { row, textures }: HeroTile,
    frame: SceneFrame,
    viewX: number,
    viewY: number,
    { offset, alpha }: { readonly offset: number; readonly alpha: number }
  ): void {
    const gl = this.gl;
    const u = this.shadow.uniforms;
    gl.useProgram(this.shadow.program);
    gl.uniform4f(u.u_view, frame.view.centerX, frame.view.centerY, viewX, viewY);
    // Unit 1: the scene's mesh passes keep the atlas on unit 0, and a tile is read from there.
    gl.uniform1i(u.u_paint, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, textures.paint);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform4f(u.u_stand, row.x, row.y, row.scale, row.angle);
    // The shadow slides toward the wing that drops as the hull banks.
    const [cos, sin] = [Math.cos(row.angle), Math.sin(row.angle)];
    const [x, y] = [SHADOW_DIRECTION[0] * offset, SHADOW_DIRECTION[1] * offset];
    gl.uniform4f(
      u.u_cast,
      cos * x + sin * y,
      cos * y - sin * x + Math.sin(row.bank) * HULL_SHADOW.bankSlide,
      1 / Math.cos(row.bank),
      Math.max(0, 1 - row.spread) * alpha
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Lay each hull's shadow on the floor of the bound scene target (premultiplied blending on). */
  drawShadows(frame: SceneFrame, viewX: number, viewY: number): number {
    if (this.count === 0) {
      return 0;
    }
    this.gl.bindVertexArray(this.empty);
    for (const tile of this.tiles.slice(0, this.count)) {
      this.castShadow(tile, frame, viewX, viewY, HULL_SHADOW);
    }
    return this.count;
  }

  /** Add every hull's own lights to the bound scene target for the bloom to spread. */
  drawGlow(frame: SceneFrame, viewX: number, viewY: number): number {
    if (this.count === 0) {
      return 0;
    }
    const gl = this.gl;
    const u = this.glow.uniforms;
    gl.useProgram(this.glow.program);
    gl.bindVertexArray(this.empty);
    gl.uniform4f(u.u_view, frame.view.centerX, frame.view.centerY, viewX, viewY);
    gl.uniform1i(u.u_paint, 0);
    gl.uniform1i(u.u_finish, 1);
    // A hull is laid over everything the scene holds, so nothing in it hides the hull's light.
    gl.disable(gl.DEPTH_TEST);
    for (let i = 0; i < this.count; i++) {
      const { row, textures } = this.tiles[i] as HeroTile;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, textures.finish);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textures.paint);
      gl.uniform1f(u.u_glow, SHIP_LIGHT.lamp * row.glow);
      gl.uniform2f(u.u_roll, Math.cos(row.bank), Math.sin(row.bank) * HULL_DEPTH);
      this.drawPieces(u.u_stand, u.u_pieces, row);
    }
    gl.enable(gl.DEPTH_TEST);
    return this.count;
  }

  /** Light every hull into its tile. Leaves blending off. */
  drawTiles(frame: SceneFrame): number {
    if (this.count === 0) {
      return 0;
    }
    const gl = this.gl;
    const u = this.hull.uniforms;
    gl.useProgram(this.hull.program);
    gl.bindVertexArray(this.empty);
    PICTURES.forEach((name, unit) => {
      gl.uniform1i(u[`u_${name}`], unit);
    });
    setBurstLights(gl, u.u_bursts, u.u_burstCount, frame);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    for (let i = 0; i < this.count; i++) {
      const { row, textures, fbo, size, view } = this.tiles[i] as HeroTile;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, size, size);
      gl.clear(gl.COLOR_BUFFER_BIT);
      PICTURES.forEach((name, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[name]);
      });
      gl.uniform4fv(u.u_view, view);
      const pixel = 2 / (size * (view[2] as number) * row.scale);
      gl.uniform1f(u.u_pixel, pixel);
      gl.uniform2f(u.u_joints, row.sway, row.gimbal);
      gl.uniform4f(u.u_barrels, ...barrelsOf(row));
      gl.uniform1f(u.u_recoil, row.recoil);
      gl.uniform2f(u.u_glint, row.glint, row.glint > 0 ? row.glintOn : 0);
      gl.uniform1f(u.u_lod, Math.max(0, Math.log2((pixel * HULL_MAP) / (2 * HULL_REACH))));
      gl.uniform4f(u.u_place, row.x, row.y, row.scale, row.angle);
      const sin = Math.sin(row.bank);
      gl.uniform4f(u.u_bank, Math.cos(row.bank), sin, sin * HULL_DEPTH, sin * SHIP_LIGHT.rollLift);
      const lit = row.bank * SHIP_LIGHT.rollTurn;
      gl.uniform3fv(u.u_key, hullAxes(KEY_LIGHT, row.angle, lit));
      gl.uniform3fv(u.u_fill, hullAxes(FILL_LIGHT, row.angle, lit));
      const struck = row.struck - row.angle;
      gl.uniform4f(u.u_toward, ...towardKey(row.angle), Math.cos(struck), Math.sin(struck));
      const [wx, wy] = woundOn(row.hull.bake, row.wound);
      gl.uniform4f(u.u_burnt, wx, wy, row.heat, Math.max(0, 1 - row.spread));
      gl.uniform3fv(u.u_eye, hullAxes([0, 0, 1], row.angle, row.bank));
      gl.uniform3f(u.u_identity, row.identity[0], row.identity[1], row.identity[2]);
      gl.uniform3fv(u.u_crew, crewPaint(row.identity));
      gl.uniform4f(u.u_events, row.engine, row.muzzle, row.flash, row.damage);
      gl.uniform4f(u.u_livery, row.cargo, row.cargoLamp, row.glow, row.mark);
      const { kitId } = row.hull.fit;
      gl.uniform4fv(u.u_markBox, PILOT_MARKS.box[kitId]);
      gl.uniform1f(u.u_hauler, kitId === 'hauler' ? 1 : 0);
      gl.uniform3f(u.u_beacon, ...BEACONS.at[kitId], row.beacon);
      this.drawPieces(u.u_stand, u.u_pieces, row);
    }
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    return this.count;
  }

  /**
   * Lay the tiles over the world on the bound canvas, lowest priority first. A hull that flies
   * over another drops a close shadow on it, so two ships never run together into one.
   */
  drawQuads(
    frame: SceneFrame,
    viewX: number,
    viewY: number,
    bloom: WebGLTexture,
    bloomGain: number
  ): number {
    if (this.count === 0) {
      return 0;
    }
    const gl = this.gl;
    const u = this.quad.uniforms;
    gl.useProgram(this.quad.program);
    gl.bindVertexArray(this.empty);
    gl.uniform1i(u.u_hull, 0);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, bloom);
    gl.uniform1i(u.u_bloom, 2);
    gl.uniform1f(u.u_bloomGain, bloomGain);
    gl.uniform1f(u.u_aspect, frame.view.width / frame.view.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    let draws = 0;
    for (let i = this.count - 1; i >= 0; i--) {
      const tile = this.tiles[i] as HeroTile;
      const crossed = this.tiles
        .slice(0, this.count)
        .map((other) => (other === tile ? 0 : crossingOf(other.row, tile.row)));
      if (crossed.some((over, place) => over > 0 && place > i)) {
        this.castShadow(tile, frame, viewX, viewY, CONTACT);
        gl.useProgram(this.quad.program);
        draws += 1;
      }
      gl.bindTexture(gl.TEXTURE_2D, tile.texture);
      gl.uniform4fv(u.u_rect, tile.rect);
      gl.uniform1f(u.u_span, tile.size / TILE);
      const share = tile.row.spread > 0 ? 0 : Math.max(...crossed);
      const [r, g, b] = tile.row.identity;
      const rim = CROSSING_RIM * this.density * share;
      gl.uniform4f(u.u_rim, r * share, g * share, b * share, rim);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      draws += 1;
    }
    gl.disable(gl.BLEND);
    return draws;
  }

  /** Draw a hull's square with the bound program: whole, or in the pieces of a deploying hull. */
  private drawPieces(
    stand: WebGLUniformLocation,
    pieces: WebGLUniformLocation,
    row: HullRow
  ): void {
    const gl = this.gl;
    const side = row.spread > 0 ? HULL_PIECES : 1;
    gl.uniform4f(stand, row.x, row.y, row.scale, row.angle);
    gl.uniform2f(pieces, side, row.spread);
    gl.drawArrays(gl.TRIANGLES, 0, side * side * 6);
  }

  private addTile(row: HullRow, textures: HullTextures): HeroTile {
    const gl = this.gl;
    const texture = this.owner.texture(TILE, TILE, gl.RGBA8);
    this.filter(false);
    const fbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const tile: HeroTile = {
      texture,
      fbo,
      row,
      textures,
      size: 0,
      side: 0,
      view: new Float32Array(4),
      rect: new Float32Array(4),
    };
    this.tiles.push(tile);
    return tile;
  }

  /** The pictures to draw a hull from now: its own, or a crewmate's stand-in's until they are all up. */
  private texturesOf(hull: ShipHull, local: boolean): HullTextures {
    const textures = this.uploaded.get(hull) ?? {};
    const standIn = local || isWhole(textures) ? null : this.standInFor(hull);
    this.uploaded.delete(hull);
    this.uploaded.set(hull, textures);
    for (const name of PICTURES) {
      if (!(textures[name] || (standIn && this.sent))) {
        textures[name] = this.upload(hull.bake[name]);
        this.sent = true;
      }
    }
    if (isWhole(textures)) {
      return textures;
    }
    if (!standIn) {
      throw new Error(`The ${hull.fit.kitId} hull has neither its pictures nor a stand-in`);
    }
    return standIn;
  }

  /** The hull of the same kit flown last, of those whose pictures are all up. */
  private standInFor({ fit }: ShipHull): HullTextures | null {
    let found: HullTextures | null = null;
    for (const [other, textures] of this.uploaded) {
      if (other.fit.kitId === fit.kitId && isWhole(textures)) {
        found = textures;
      }
    }
    return found;
  }

  private upload(picture: Uint8Array): WebGLTexture {
    const gl = this.gl;
    const texture = this.owner.texture(HULL_MAP, HULL_MAP, gl.RGBA8, Math.log2(HULL_MAP) + 1);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      HULL_MAP,
      HULL_MAP,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      picture
    );
    this.filter(true);
    gl.generateMipmap(gl.TEXTURE_2D);
    return texture;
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
