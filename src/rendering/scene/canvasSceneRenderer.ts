/**
 * The Canvas 2D twin of the WebGL2 world renderer. It paints the same
 * `SceneFrame` rows with the same shading functions, facet by facet, so a
 * browser without WebGL2, a lost GL context and the Node (Cairo) Wiki media
 * recorder all show the same lit scene. It is deterministic: it reads no clock
 * and no random source beyond the frame it is given.
 */

import {
  CONTOUR_INK,
  CONTOUR_LOCK_LOOK,
  type ContourInkStyle,
  contourInk,
  type DustLayer,
  type DustStar,
  dustShift,
  dustStarAt,
  FLOOR_LIGHT,
  FLOOR_LIGHT_ROW,
  type FloorLightSample,
  floorLightAt,
  inkKeyShade,
  litInk,
  lockedInk,
  type ReliefNormal,
  type ReliefSample,
  railLight,
  reliefAt,
  reliefNormal,
  type ShadedRelief,
  STAR_DUST,
  shadedReliefFor,
} from './floorLook';
import { FLOOR_SURGE } from './floorSurge';
import { LightStrokes } from './lightStrokes';
import { meshAtlas } from './meshes';
import { MESH_FLOATS_PER_VERTEX, MESH_MATERIAL } from './meshGeometry';
import { assembleVertex, orientVertex, placeVertex } from './meshPlacement';
import {
  PARTICLE_FLOATS,
  PARTICLE_KIND,
  particleCurlAt,
  particlePositionAt,
  particleSizeAt,
} from './particles';
import {
  ROCK_FACETS_PER_VERTEX,
  type RockForm,
  rockCorner,
  rockFacetIsEmpty,
  rockPoint,
} from './rockGeometry';
import {
  rockCrease,
  rockHeatColor,
  rockRimColor,
  rockRimLine,
  rockVeinColor,
  rockVeinStrength,
  shadeRockFacet,
} from './rockLight';
import {
  ROCK_CONTACT_SHADOW,
  ROCK_LIGHT,
  rockEdgeWidth,
  rockRimWidth,
  rockSurface,
} from './rockMinerals';
import { rockCrackleSegments, rockFaultSpread, rockVeinSegments } from './rockVeins';
import {
  LINE_GLOW_ALPHA,
  LINE_ROW,
  MESH_ACCENT,
  MESH_CARGO,
  MESH_MUZZLE,
  MESH_RIM,
  MESH_ROW,
  RIBBON_LOOK,
  RIBBON_SEGMENT_VERTICES,
  RIBBON_VERTEX,
  ROCK_OFFSETS,
  ROCK_ROW,
  readRockForm,
  type SceneFrame,
  SURGE_ROW,
} from './sceneFrame';
import {
  accentPaint,
  beaconPhase,
  beaconStrobe,
  facetJitter,
  fillCargoCell,
  HALF_VECTOR,
  type ResolvedSurface,
  type Rgb,
  resolveSurface,
  SHADING,
  SHADOW_DIRECTION,
  shadeFacet,
  tonemapShoulder,
} from './shading';
import { type ShipLamps, shipLamps } from './shipDetail';
import { meshAt } from './shipFits';
import { lampLight, rollExposure, SHIP_LIGHT, shadeHullFacet } from './shipLight';

export type SceneCanvasContext = Pick<
  CanvasRenderingContext2D,
  | 'arc'
  | 'beginPath'
  | 'clip'
  | 'closePath'
  | 'createRadialGradient'
  | 'drawImage'
  | 'fillRect'
  | 'fillStyle'
  | 'globalAlpha'
  | 'globalCompositeOperation'
  | 'lineCap'
  | 'lineJoin'
  | 'lineTo'
  | 'lineWidth'
  | 'moveTo'
  | 'restore'
  | 'save'
  | 'setTransform'
  | 'strokeStyle'
> & {
  fill(): void;
  stroke(): void;
};

const VOID_STYLE = '#000011';
const colorStyles = new Map<number, string>();

/** Display color (0..1+, tonemapped) as a cached CSS color string. */
function colorStyle(r: number, g: number, b: number, alpha = 1): string {
  const ri = Math.round(Math.min(1, Math.max(0, tonemapShoulder(r))) * 255);
  const gi = Math.round(Math.min(1, Math.max(0, tonemapShoulder(g))) * 255);
  const bi = Math.round(Math.min(1, Math.max(0, tonemapShoulder(b))) * 255);
  return byteStyle(ri, gi, bi, alpha);
}

function byteStyle(ri: number, gi: number, bi: number, alpha: number): string {
  const ai = Math.round(Math.min(1, Math.max(0, alpha)) * 100);
  const key = ((ri * 256 + gi) * 256 + bi) * 101 + ai;
  let style = colorStyles.get(key);
  if (style === undefined) {
    if (colorStyles.size > 8192) {
      colorStyles.clear();
    }
    style = ai === 100 ? `rgb(${ri},${gi},${bi})` : `rgba(${ri},${gi},${bi},${ai / 100})`;
    colorStyles.set(key, style);
  }
  return style;
}

/**
 * The steps, in bytes, of light drawn as lines. Relief, floor lights and faults tint every segment
 * a little differently, so exact colors would cost a stroke a segment; steps this small do not
 * show on a line a pixel or two wide.
 */
const LINE_LIGHT_STEP = 4;

/**
 * What a line of display color `(r, g, b)` at `alpha` adds to the pixels under it, in whole
 * `LINE_LIGHT_STEP`s; null when it would add nothing. Only for strokes that add light.
 */
function lineLight(r: number, g: number, b: number, alpha: number): string | null {
  const steps = (Math.min(1, Math.max(0, alpha)) * 255) / LINE_LIGHT_STEP;
  const byte = (value: number) => {
    const added = Math.round(Math.min(1, Math.max(0, tonemapShoulder(value))) * steps);
    return Math.min(255, added * LINE_LIGHT_STEP);
  };
  const [ri, gi, bi] = [byte(r), byte(g), byte(b)];
  return ri + gi + bi === 0 ? null : byteStyle(ri, gi, bi, 1);
}

const corner0: [number, number, number, number] = [0, 0, 0, 0];
const corner0Local: [number, number, number, number] = [0, 0, 0, 0];
const corner1Local: [number, number, number, number] = [0, 0, 0, 0];
const corner2Local: [number, number, number, number] = [0, 0, 0, 0];
const form: RockForm = { count: 0, mineral: 0, seed: 0, squash: 0, dirX: 1, dirY: 0, chip: 0 };
const heatColor: Rgb = [0, 0, 0];
const rimColor: Rgb = [0, 0, 0];
/**
 * Where on a domed rock (rock-local, in screen axes) the GL glint peaks: the
 * point whose rounded normal faces the half vector, found once.
 */
const GLINT_AT = (() => {
  const length = Math.hypot(HALF_VECTOR[0], HALF_VECTOR[1]) || 1;
  const ux = HALF_VECTOR[0] / length;
  const uy = HALF_VECTOR[1] / length;
  let best = 0;
  let bestDot = -1;
  for (let r = 0; r <= 0.95; r += 0.01) {
    const z = Math.sqrt(1 - r * r) + 0.25;
    const n = Math.hypot(0.9 * r, z);
    const dot =
      ((0.9 * r) / n) * (ux * HALF_VECTOR[0] + uy * HALF_VECTOR[1]) + (z / n) * HALF_VECTOR[2];
    if (dot > bestDot) {
      bestDot = dot;
      best = r;
    }
  }
  return [ux * best, uy * best] as const;
})();
/** Stops of the twin's soft radial terms: (1 - r)^1.6 for the heart, r^5 for the glassy edge. */
const HEART_FALLOFF = [0, 0.25, 0.5, 0.75, 1].map((at) => [at, (1 - at) ** 1.6] as const);
const EDGE_RISE = [0, 0.5, 0.7, 0.85, 1].map((at) => [at, at ** 5] as const);
/** Gaussian falloff exp(-(d/glow)^2) sampled at stops out to 1.6 glow radii. */
const GLOW_FALLOFF = [0, 0.25, 0.5, 0.75, 1].map(
  (at) => [at, Math.exp(-((at * 1.6) ** 2))] as const
);

type RockFacetPaint = Parameters<typeof shadeRockFacet>[0];

function copyCorner(from: readonly number[], to: [number, number, number, number]): void {
  to[0] = from[0] as number;
  to[1] = from[1] as number;
  to[2] = from[2] as number;
  to[3] = from[3] as number;
}
const corner1: [number, number, number, number] = [0, 0, 0, 0];
const corner2: [number, number, number, number] = [0, 0, 0, 0];
const surface: ResolvedSurface = { base: [0, 0, 0], gloss: 0, emissive: [0, 0, 0] };
const shaded: Rgb = [0, 0, 0];
const identity: Rgb = [0, 0, 0];
const accent: Rgb = [0, 0, 0];
const normal: [number, number, number, number] = [0, 0, 0, 0];
const point = { x: 0, y: 0 };
const ink: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
const lit: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
const dust: DustStar = { x: 0, y: 0, radius: 0, brightness: 0, warm: false };
const floorSample: FloorLightSample = {
  gain: 0,
  tint: [0, 0, 0],
  ground: [0, 0, 0],
  shade: 0,
};
const lightInk: ContourInkStyle = {
  color: [0, 0, 0],
  alpha: 0,
  halfWidth: 0,
  glow: 0,
};
/** The contour ink or fault light being painted, reused across frames. */
const lightStrokes = new LightStrokes();
/** (1 - u)² sampled for the ground glow's (1 - d²/R²)⁴ falloff, by radius share. */
const GROUND_FALLOFF = [0, 0.2, 0.4, 0.6, 0.8, 1].map((at) => [at, (1 - at * at) ** 4] as const);
/** Steps of lock strength the twin re-strokes the locked rail in, per unit of light. */
const LOCK_STEPS = 12;
/** The twin gathers the surge's light into a picture this many CSS pixels to a pixel. */
const SURGE_CSS = 4;
/** Only swells at least this wide (world units) light the ink: a wake's many narrow ones light the ground alone. */
const SURGE_INK_RADIUS = 60;
/** How much of the surge's light lands on ordinary lit ground. */
const SURGE_GROUND = FLOOR_SURGE.ground + FLOOR_SURGE.relief * 0.1;
const surgeLight: Rgb = [0, 0, 0];

/** The surge's brightest light at a world point, from its wide swells. */
function surgeLightAt(frame: SceneFrame, x: number, y: number, out: Rgb): number {
  const rows = frame.surges;
  let most = 0;
  for (let o = 0; o < frame.surgeCount * SURGE_ROW; o += SURGE_ROW) {
    const radius = rows[o + 2] as number;
    if (radius < SURGE_INK_RADIUS) {
      continue;
    }
    const dx = (x - (rows[o] as number)) / radius;
    const dy = (y - (rows[o + 1] as number)) / radius;
    const square = dx * dx + dy * dy;
    if (square > 4.8) {
      continue;
    }
    const share = Math.exp(-square);
    const light =
      share * Math.max(rows[o + 4] as number, rows[o + 5] as number, rows[o + 6] as number);
    if (light > most) {
      most = light;
      out[0] = ((rows[o + 4] as number) * share) / light;
      out[1] = ((rows[o + 5] as number) * share) / light;
      out[2] = ((rows[o + 6] as number) * share) / light;
    }
  }
  return most;
}

const segmentRelief: ReliefSample = { height: 0, slopeX: 0, slopeY: 0, cavity: 0 };
const segmentNormal: ReliefNormal = [0, 0, 1];

export class CanvasSceneRenderer {
  /** The shaded relief of each patch as a picture, one pixel per sample. */
  private readonly floorPictures = new WeakMap<ShadedRelief, HTMLCanvasElement>();

  /** The surge's light, gathered at low resolution so overlapping swells never stack. */
  private surgePicture: HTMLCanvasElement | null = null;

  constructor(
    private readonly createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')
  ) {}

  /**
   * Paint `frame` into `ctx`, whose backing store is `pixelRatio` device pixels per
   * CSS pixel. Leaves the context transform at identity.
   */
  render(ctx: SceneCanvasContext, frame: SceneFrame, pixelRatio: number): void {
    const view = frame.view;
    ctx.save();
    try {
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = VOID_STYLE;
      ctx.fillRect(0, 0, view.width, view.height);
      const scale = pixelRatio * view.zoom;
      ctx.setTransform(
        scale,
        0,
        0,
        scale,
        pixelRatio * (view.width / 2 - view.centerX * view.zoom),
        pixelRatio * (view.height / 2 - view.centerY * view.zoom)
      );
      const pixel = 1 / scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      this.paintFloor(ctx, frame);
      this.paintStarDust(ctx, frame, scale);
      this.paintGroundGlow(ctx, frame);
      this.paintSurge(ctx, frame);
      this.paintContours(ctx, frame, pixel);
      this.paintContactShadows(ctx, frame);
      this.paintLines(ctx, frame.floorLines, frame.floorLineCount, pixel);
      this.paintShadows(ctx, frame);
      // Ribbons sit at effect height, under every body as the GL depth test puts them.
      this.paintRibbons(ctx, frame);
      this.paintRocks(ctx, frame, pixel);
      this.paintMeshes(ctx, frame, pixel);
      this.paintLines(ctx, frame.lines, frame.lineCount, pixel);
      this.paintParticles(ctx, frame, pixel);
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      this.paintVignette(ctx, frame);
    } finally {
      ctx.restore();
    }
  }

  /**
   * The shaded relief as one stretched picture, a pixel per sample of `shadedReliefFor`
   * blended into the next, where the GL composite shades the same relief per pixel.
   */
  private paintFloor(ctx: SceneCanvasContext, frame: SceneFrame): void {
    if (!frame.floor) {
      return;
    }
    const relief = shadedReliefFor(frame.floor);
    const { cell, dim, originX, originY } = relief;
    const size = dim * cell;
    ctx.drawImage(this.floorPicture(relief), originX - cell / 2, originY - cell / 2, size, size);
  }

  private floorPicture(relief: ShadedRelief): HTMLCanvasElement {
    const drawn = this.floorPictures.get(relief);
    if (drawn) {
      return drawn;
    }
    const picture = this.createCanvas();
    picture.width = relief.dim;
    picture.height = relief.dim;
    const ctx = picture.getContext('2d');
    if (ctx) {
      const image = ctx.createImageData(relief.dim, relief.dim);
      for (let k = 0; k < relief.dim * relief.dim; k++) {
        image.data[k * 4] = relief.colors[k * 3] as number;
        image.data[k * 4 + 1] = relief.colors[k * 3 + 1] as number;
        image.data[k * 4 + 2] = relief.colors[k * 3 + 2] as number;
        image.data[k * 4 + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    }
    this.floorPictures.set(relief, picture);
    return picture;
  }

  /** The deep star dust the GL composite lays per pixel, painted per visible lattice cell. */
  private paintStarDust(ctx: SceneCanvasContext, frame: SceneFrame, scale: number): void {
    for (const layer of STAR_DUST.layers) {
      this.paintDustLayer(ctx, frame, scale, layer);
    }
  }

  private paintDustLayer(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    scale: number,
    layer: DustLayer
  ): void {
    const view = frame.view;
    const { cell } = layer;
    const halfWidth = view.width / (2 * view.zoom);
    const halfHeight = view.height / (2 * view.zoom);
    const cssWorld = 1 / view.zoom;
    const devicePixel = 1 / scale;
    const shiftX = dustShift(layer, view.centerX);
    const shiftY = dustShift(layer, view.centerY);
    const streakX = frame.dustStreak[0] * layer.streak;
    const streakY = frame.dustStreak[1] * layer.streak;
    const streak = Math.hypot(streakX, streakY);
    const x0 = Math.floor((view.centerX - shiftX - halfWidth) / cell);
    const x1 = Math.floor((view.centerX - shiftX + halfWidth) / cell);
    const y0 = Math.floor((view.centerY - shiftY - halfHeight) / cell);
    const y1 = Math.floor((view.centerY - shiftY + halfHeight) / cell);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (!dustStarAt(layer, cx, cy, dust)) {
          continue;
        }
        const [r, g, b] = dust.warm ? STAR_DUST.warm : STAR_DUST.cool;
        const size = Math.max(dust.radius * 2 * cssWorld, devicePixel);
        // Sub-pixel stars keep their light as coverage, like the GL core; a streak spreads it.
        const coverage = Math.min(1, (dust.radius * 2 * cssWorld) / devicePixel);
        const spread = size / (size + 2 * streak);
        const style = colorStyle(r, g, b, Math.min(1, dust.brightness * coverage * spread));
        const x = dust.x + shiftX;
        const y = dust.y + shiftY;
        if (streak > 0) {
          ctx.strokeStyle = style;
          ctx.lineWidth = size;
          ctx.beginPath();
          ctx.moveTo(x - streakX, y - streakY);
          ctx.lineTo(x + streakX, y + streakY);
          ctx.stroke();
        } else {
          ctx.fillStyle = style;
          ctx.fillRect(x - size / 2, y - size / 2, size, size);
        }
      }
    }
  }

  /** Each floor light pools its color on the void, as the GL composite adds its ground glow. */
  private paintGroundGlow(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const rows = frame.floorLights;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < frame.floorLightCount; i++) {
      const o = i * FLOOR_LIGHT_ROW;
      const x = rows[o] as number;
      const y = rows[o + 1] as number;
      const reach = rows[o + 2] as number;
      const strength = (rows[o + 3] as number) * FLOOR_LIGHT.groundGlow;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, reach);
      for (const [at, share] of GROUND_FALLOFF) {
        glow.addColorStop(
          at,
          colorStyle(
            (rows[o + 4] as number) * strength * share,
            (rows[o + 5] as number) * strength * share,
            (rows[o + 6] as number) * strength * share
          )
        );
      }
      ctx.fillStyle = glow;
      ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * The surge's light on the ground. The twin paints no heave: tilting the relief needs its
   * shading per pixel, which only the GL composite does.
   */
  private paintSurge(ctx: SceneCanvasContext, frame: SceneFrame): void {
    if (frame.surgeCount === 0) {
      return;
    }
    const { view } = frame;
    this.surgePicture ??= this.createCanvas();
    const picture = this.surgePicture;
    const width = Math.max(1, Math.ceil(view.width / SURGE_CSS));
    const height = Math.max(1, Math.ceil(view.height / SURGE_CSS));
    if (picture.width !== width || picture.height !== height) {
      picture.width = width;
      picture.height = height;
    }
    const field = picture.getContext('2d');
    if (!field) {
      return;
    }
    const scale = view.zoom / SURGE_CSS;
    field.globalCompositeOperation = 'source-over';
    field.fillStyle = '#000';
    field.fillRect(0, 0, width, height);
    field.globalCompositeOperation = 'lighten';
    const rows = frame.surges;
    for (let o = 0; o < frame.surgeCount * SURGE_ROW; o += SURGE_ROW) {
      const x = ((rows[o] as number) - view.centerX) * scale + width / 2;
      const y = ((rows[o + 1] as number) - view.centerY) * scale + height / 2;
      const reach = (rows[o + 2] as number) * scale * 1.6;
      const glow = field.createRadialGradient(x, y, 0, x, y, reach);
      for (const [at, share] of GLOW_FALLOFF) {
        glow.addColorStop(
          at,
          colorStyle(
            (rows[o + 4] as number) * share * SURGE_GROUND,
            (rows[o + 5] as number) * share * SURGE_GROUND,
            (rows[o + 6] as number) * share * SURGE_GROUND
          )
        );
      }
      field.fillStyle = glow;
      field.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    }
    ctx.globalCompositeOperation = 'lighter';
    const across = (width * SURGE_CSS) / view.zoom;
    const down = (height * SURGE_CSS) / view.zoom;
    ctx.drawImage(picture, view.centerX - across / 2, view.centerY - down / 2, across, down);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Bodies sit in a soft contact shadow that darkens the floor and its ink under them. */
  private paintContactShadows(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const rows = frame.floorLights;
    for (let i = 0; i < frame.floorLightCount; i++) {
      const o = i * FLOOR_LIGHT_ROW;
      const radius = rows[o + 7] as number;
      if (radius <= 0) {
        continue;
      }
      const x = rows[o] as number;
      const y = rows[o + 1] as number;
      const shadow = ctx.createRadialGradient(x, y, 0, x, y, radius);
      for (const [at, share] of GROUND_FALLOFF) {
        // (1 - d²/R²)² is the square root of the ground falloff.
        shadow.addColorStop(
          at,
          `rgba(0,0,0,${(FLOOR_LIGHT.shadow * Math.sqrt(share)).toFixed(3)})`
        );
      }
      ctx.fillStyle = shadow;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
  }

  /**
   * Contour ink, lit per segment by the floor lights with the same `litInk` as
   * the GL line shader.
   */
  private paintContours(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    // Contour ink is sized in CSS pixels, like the GL line shader's width scale.
    const widthScale = 1 / frame.view.zoom;
    const lights = frame.floorLights;
    const lightCount = frame.floorLightCount;
    ctx.globalCompositeOperation = 'lighter';
    // Runs meet end to end along a curve: a round cap on both would light their joint twice.
    ctx.lineCap = 'butt';
    for (const layer of frame.contours) {
      const segments = layer.segments;
      if (segments.length === 0) {
        continue;
      }
      contourInk(layer.index, ink);
      const coreWidth = Math.max(ink.halfWidth * 2 * widthScale, pixel);
      const glowWidth = Math.max((ink.halfWidth + ink.glow) * 2 * widthScale, pixel);
      for (const segment of segments) {
        const x = (segment.ax + segment.bx) / 2;
        const y = (segment.ay + segment.by) / 2;
        if (frame.floor) {
          reliefNormal(reliefAt(frame.floor, x, y, segmentRelief), segmentNormal);
        } else {
          segmentNormal[0] = 0;
          segmentNormal[1] = 0;
          segmentNormal[2] = 1;
        }
        floorLightAt(lights, lightCount, x, y, floorSample, segmentNormal);
        litInk(ink, floorSample, lightInk, inkKeyShade(segmentNormal));
        const swell = surgeLightAt(frame, x, y, surgeLight);
        if (swell > 1e-3) {
          const turn = Math.min(1, swell) * FLOOR_SURGE.inkTint;
          for (let c = 0; c < 3; c++) {
            const own = lightInk.color[c] as number;
            lightInk.color[c] = own + ((surgeLight[c] as number) - own) * turn;
          }
          lightInk.alpha = Math.min(1, lightInk.alpha * (1 + FLOOR_SURGE.inkGain * swell));
        }
        const [r, g, b] = lightInk.color;
        const { ax, ay, bx, by } = segment;
        lightStrokes.add(coreWidth, lineLight(r, g, b, lightInk.alpha), ax, ay, bx, by);
        if (ink.glow > 0) {
          const glow = lineLight(r, g, b, lightInk.alpha * CONTOUR_INK.glowAlpha * 0.6);
          lightStrokes.add(glowWidth, glow, ax, ay, bx, by);
        }
      }
    }
    lightStrokes.stroke(ctx);
    this.paintContourLock(ctx, frame, widthScale, pixel);
    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Contour lock: the rail's segments stroked over again with the `railLight` and `lockedInk`
   * of the GL line shader, in runs of equal light so their joints stay round.
   */
  private paintContourLock(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    widthScale: number,
    pixel: number
  ): void {
    const focus = frame.contourFocus;
    const target = frame.contours.find((layer) => layer.index === focus.level);
    if ((focus.strength <= 0 && focus.pulseStrength <= 0) || !target) {
      return;
    }
    contourInk(target.index, ink);
    let run: (typeof target.segments)[number][] = [];
    let runLight = 0;
    const strokeRun = () => {
      const first = run[0];
      if (first === undefined) {
        return;
      }
      const lock = runLight / LOCK_STEPS;
      lockedInk(ink, lock, focus.color, lit);
      const [r, g, b] = lit.color;
      const glowGain = 1 + (CONTOUR_LOCK_LOOK.glowGain - 1) * Math.min(1, lock);
      ctx.beginPath();
      ctx.moveTo(first.ax, first.ay);
      for (const segment of run) {
        ctx.lineTo(segment.bx, segment.by);
      }
      ctx.lineWidth = Math.max((lit.halfWidth + lit.glow) * 2 * widthScale, pixel);
      ctx.strokeStyle = colorStyle(r, g, b, lit.alpha * CONTOUR_INK.glowAlpha * glowGain * 0.6);
      ctx.stroke();
      ctx.lineWidth = Math.max(lit.halfWidth * 2 * widthScale, pixel);
      ctx.strokeStyle = colorStyle(r, g, b, lit.alpha);
      ctx.stroke();
      run = [];
    };
    for (const segment of target.segments) {
      const along = segment.along ?? 0;
      const light =
        segment.rail === focus.rail
          ? Math.round(
              railLight(
                focus,
                along + Math.hypot(segment.bx - segment.ax, segment.by - segment.ay) / 2
              ) * LOCK_STEPS
            )
          : 0;
      const last = run.at(-1);
      if (last !== undefined && (light !== runLight || last.bx !== segment.ax)) {
        strokeRun();
      }
      if (light > 0) {
        runLight = light;
        run.push(segment);
      }
    }
    strokeRun();
  }

  private paintLines(
    ctx: SceneCanvasContext,
    rows: Float32Array,
    count: number,
    pixel: number
  ): void {
    for (let i = 0; i < count; i++) {
      const o = i * LINE_ROW;
      const halfWidth = rows[o + 4] as number;
      const glow = rows[o + 5] as number;
      const r = rows[o + 6] as number;
      const g = rows[o + 7] as number;
      const b = rows[o + 8] as number;
      const alpha = rows[o + 9] as number;
      const occlusion = rows[o + 10] as number;
      const ax = rows[o] as number;
      const ay = rows[o + 1] as number;
      const bx = rows[o + 2] as number;
      const by = rows[o + 3] as number;
      if (glow > 0 && halfWidth <= 0 && ax === bx && ay === by) {
        // A point of light (a rock's halo, an emitter) falls off softly, as the GL glow does.
        ctx.globalCompositeOperation = 'lighter';
        const light = ctx.createRadialGradient(ax, ay, 0, ax, ay, glow * 1.6);
        for (const [at, share] of GLOW_FALLOFF) {
          light.addColorStop(at, colorStyle(r, g, b, alpha * CONTOUR_INK.glowAlpha * share));
        }
        ctx.fillStyle = light;
        ctx.beginPath();
        ctx.arc(ax, ay, glow * 1.6, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      if (glow > 0) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineWidth = Math.max((halfWidth + glow) * 2, pixel);
        ctx.strokeStyle = colorStyle(r, g, b, alpha * LINE_GLOW_ALPHA);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx + (ax === bx && ay === by ? pixel * 0.01 : 0), by);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = occlusion > 0.5 ? 'source-over' : 'lighter';
      ctx.lineWidth = Math.max(halfWidth * 2, pixel);
      ctx.strokeStyle = colorStyle(r, g, b, Math.min(1, alpha));
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx + (ax === bx && ay === by ? pixel * 0.01 : 0), by);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Exhaust ribbons, segment by segment: a full-width haze quad, then a half-width
   * core quad, both additive, approximating the GL falloff across the width.
   */
  private paintRibbons(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const d = frame.ribbons;
    const stride = RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < frame.ribbonSegmentCount; i++) {
      const o = i * stride;
      // Corners: a right (0), a left (1), b left (2), b right (5).
      const ar = o;
      const al = o + RIBBON_VERTEX;
      const bl = o + RIBBON_VERTEX * 2;
      const br = o + RIBBON_VERTEX * 5;
      const alpha = ((d[ar + 7] as number) + (d[br + 7] as number)) / 2;
      if (alpha <= 0.004) {
        continue;
      }
      const heat = ((d[ar + 3] as number) + (d[br + 3] as number)) / 2;
      const r = ((d[ar + 4] as number) + (d[br + 4] as number)) / 2;
      const g = ((d[ar + 5] as number) + (d[br + 5] as number)) / 2;
      const b = ((d[ar + 6] as number) + (d[br + 6] as number)) / 2;
      const haze = alpha * RIBBON_LOOK.hazeGain * 0.45;
      ctx.fillStyle = colorStyle(r * haze, g * haze, b * haze);
      this.ribbonQuad(ctx, d, ar, al, bl, br, 1);
      const core = alpha * RIBBON_LOOK.hazeGain * 0.55;
      const hot = alpha * heat * RIBBON_LOOK.coreGain;
      const { core: white, coolCore: cool } = RIBBON_LOOK;
      ctx.fillStyle = colorStyle(
        r * core + (cool[0] + (white[0] - cool[0]) * heat) * hot,
        g * core + (cool[1] + (white[1] - cool[1]) * heat) * hot,
        b * core + (cool[2] + (white[2] - cool[2]) * heat) * hot
      );
      this.ribbonQuad(ctx, d, ar, al, bl, br, 0.4);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Fill the quad of one ribbon segment, narrowed to `width` of its span about the centre. */
  private ribbonQuad(
    ctx: SceneCanvasContext,
    d: Float32Array,
    ar: number,
    al: number,
    bl: number,
    br: number,
    width: number
  ): void {
    const inset = (1 - width) / 2;
    const ax = d[ar] as number;
    const ay = d[ar + 1] as number;
    const aLx = d[al] as number;
    const aLy = d[al + 1] as number;
    const bx = d[br] as number;
    const by = d[br + 1] as number;
    const bLx = d[bl] as number;
    const bLy = d[bl + 1] as number;
    ctx.beginPath();
    ctx.moveTo(ax + (aLx - ax) * inset, ay + (aLy - ay) * inset);
    ctx.lineTo(aLx + (ax - aLx) * inset, aLy + (ay - aLy) * inset);
    ctx.lineTo(bLx + (bx - bLx) * inset, bLy + (by - bLy) * inset);
    ctx.lineTo(bx + (bLx - bx) * inset, by + (bLy - by) * inset);
    ctx.closePath();
    ctx.fill();
  }

  private paintShadows(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const [sx, sy] = SHADOW_DIRECTION;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      const d = frame.rocks;
      readRockForm(d, o, form);
      const size = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const lift = d[o + 14] as number;
      const alpha = d[o + 7] as number;
      // The contact shadow round the foot, as the GL contact pass draws it.
      const cx = (d[o] as number) + sx * lift * size * ROCK_CONTACT_SHADOW.offset;
      const cy = (d[o + 1] as number) + sy * lift * size * ROCK_CONTACT_SHADOW.offset;
      const reach = size * ROCK_CONTACT_SHADOW.spread;
      const contact = ctx.createRadialGradient(cx, cy, 0, cx, cy, reach);
      contact.addColorStop(0, colorStyle(0, 0, 0, ROCK_CONTACT_SHADOW.alpha * alpha));
      contact.addColorStop(
        ROCK_CONTACT_SHADOW.core,
        colorStyle(0, 0, 0, ROCK_CONTACT_SHADOW.alpha * alpha)
      );
      contact.addColorStop(1, colorStyle(0, 0, 0, 0));
      ctx.fillStyle = contact;
      ctx.beginPath();
      ctx.arc(cx, cy, reach, 0, Math.PI * 2);
      ctx.fill();
      const x = (d[o] as number) + sx * lift * size;
      const y = (d[o + 1] as number) + sy * lift * size;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * alpha);
      this.traceRockOutline(ctx, d, o, x, y, size, cos, sin);
      ctx.fill();
    }
    for (let i = 0; i < frame.meshCount; i++) {
      const o = i * MESH_ROW;
      const d = frame.meshes;
      const base = d[o + 4] as number;
      const entry = meshAt(base);
      const scale = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const lift = d[o + 7] as number;
      const x = (d[o] as number) + sx * lift * scale;
      const y = (d[o + 1] as number) + sy * lift * scale;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const outline = entry.silhouette;
      ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * (d[o + 15] as number));
      ctx.beginPath();
      for (let k = 0; k < outline.length; k += 2) {
        const lx = (outline[k] as number) * scale;
        const ly = (outline[k + 1] as number) * scale;
        const px = x + cos * lx - sin * ly;
        const py = y + sin * lx + cos * ly;
        if (k === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.closePath();
      ctx.fill();
    }
  }

  private paintRocks(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const d = frame.rocks;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      readRockForm(d, o, form);
      const x = d[o] as number;
      const y = d[o + 1] as number;
      const size = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const alpha = d[o + 7] as number;
      identity[0] = d[o + 8] as number;
      identity[1] = d[o + 9] as number;
      identity[2] = d[o + 10] as number;
      const facet: RockFacetPaint = {
        nx: 0,
        ny: 0,
        nz: 1,
        cx: 0,
        cy: 0,
        edge: 0,
        jitter: 0,
        mineral: form.mineral,
        identity,
        gloss: d[o + 11] as number,
        albedo: d[o + 12] as number,
        damage: d[o + 16] as number,
        glow: d[o + 13] as number,
        flash: d[o + 6] as number,
        hitX: form.dirX,
        hitY: form.dirY,
      };
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const facets = form.count * ROCK_FACETS_PER_VERTEX;
      ctx.lineWidth = pixel * 0.8;
      ctx.globalCompositeOperation = 'source-over';
      for (let f = 0; f < facets; f++) {
        if (rockFacetIsEmpty(form.count, f)) {
          continue;
        }
        this.rockFacet(d, o, f, cos, sin);
        facet.nx = normal[0];
        facet.ny = normal[1];
        facet.nz = normal[2];
        facet.cx = (corner0Local[0] + corner1Local[0] + corner2Local[0]) / 3;
        facet.cy = (corner0Local[1] + corner1Local[1] + corner2Local[1]) / 3;
        facet.edge = (corner0[3] + corner1[3] + corner2[3]) / 3;
        facet.jitter = facetJitter(form.seed, f);
        shadeRockFacet(facet, shaded);
        const style = colorStyle(shaded[0] * alpha, shaded[1] * alpha, shaded[2] * alpha, alpha);
        ctx.fillStyle = style;
        ctx.strokeStyle = style;
        this.traceFacet(ctx, x, y, size);
        ctx.fill();
        // A hairline in the same color closes antialiasing seams between facets.
        ctx.stroke();
      }
      this.paintRockPixels(ctx, frame, o, pixel, cos, sin);
      this.paintRockEdges(ctx, frame, o, pixel, cos, sin);
      const heat = Math.min(1, Math.max(0, d[o + 20] as number));
      if (heat > 0) {
        // Heat lifts the body toward white as light, so the facets underneath still read.
        rockHeatColor(identity, heatColor);
        const k = heat * (ROCK_LIGHT.heatLift + ROCK_LIGHT.heatGain * 0.25) * alpha;
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = colorStyle(heatColor[0] * k, heatColor[1] * k, heatColor[2] * k, 1);
        this.traceRockOutline(ctx, d, o, x, y, size, cos, sin);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Path the silhouette (ring 0, chipped) of the rock row at `o`, centered at (x, y). */
  private traceRockOutline(
    ctx: SceneCanvasContext,
    d: Float32Array,
    o: number,
    x: number,
    y: number,
    size: number,
    cos: number,
    sin: number
  ): void {
    ctx.beginPath();
    for (let k = 0; k < form.count; k++) {
      // Corner 0 of a vertex's first facet is its outline point.
      rockCorner(d, o + ROCK_OFFSETS, form, k * ROCK_FACETS_PER_VERTEX, 0, corner0);
      const lx = corner0[0] * size;
      const ly = corner0[1] * size;
      const px = x + cos * lx - sin * ly;
      const py = y + sin * lx + cos * ly;
      if (k === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.closePath();
  }

  /**
   * What the GL fragment adds across a facet, painted inside the silhouette:
   * the translucent heart, the glassy edge, the glint, the fissure network and
   * the bolt's burning spot.
   */
  private paintRockPixels(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    o: number,
    pixel: number,
    cos: number,
    sin: number
  ): void {
    const d = frame.rocks;
    const look = rockSurface(form.mineral);
    const x = d[o] as number;
    const y = d[o + 1] as number;
    const size = d[o + 2] as number;
    const alpha = d[o + 7] as number;
    const damage = d[o + 16] as number;
    const flash = d[o + 6] as number;
    // Damage dims the body's own light as it does in the GL fragment.
    const bodyLight = alpha * (1 - ROCK_LIGHT.damageDim * damage);
    ctx.save();
    this.traceRockOutline(ctx, d, o, x, y, size, cos, sin);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    if (look.inner > 0) {
      const heart = ctx.createRadialGradient(x, y, 0, x, y, size);
      for (const [at, share] of HEART_FALLOFF) {
        const k = look.inner * share * bodyLight;
        heart.addColorStop(
          at,
          colorStyle(
            identity[0] * look.body[0] * k,
            identity[1] * look.body[1] * k,
            identity[2] * look.body[2] * k,
            1
          )
        );
      }
      ctx.fillStyle = heart;
      ctx.fillRect(x - size, y - size, size * 2, size * 2);
    }
    if (look.fresnel > 0) {
      const glass = ctx.createRadialGradient(x, y, 0, x, y, size);
      for (const [at, share] of EDGE_RISE) {
        const k = look.fresnel * share * bodyLight;
        glass.addColorStop(
          at,
          colorStyle(
            (identity[0] + (1 - identity[0]) * 0.35) * k,
            (identity[1] + (1 - identity[1]) * 0.35) * k,
            (identity[2] + (1 - identity[2]) * 0.35) * k,
            1
          )
        );
      }
      ctx.fillStyle = glass;
      ctx.fillRect(x - size, y - size, size * 2, size * 2);
    }
    if (look.glint * look.smooth > 0.1) {
      // The glint is world-fixed toward the key light, sized by how tight it is.
      const gx = x + GLINT_AT[0] * size;
      const gy = y + GLINT_AT[1] * size;
      const reach = size * Math.min(0.5, 2.2 / Math.sqrt(look.glintExponent));
      const k = Math.min(1, look.glint * look.smooth) * bodyLight;
      const spot = ctx.createRadialGradient(gx, gy, 0, gx, gy, reach);
      spot.addColorStop(0, colorStyle(k, k * 0.97, k * 0.92, 1));
      spot.addColorStop(1, colorStyle(0, 0, 0, 1));
      ctx.fillStyle = spot;
      ctx.beginPath();
      ctx.arc(gx, gy, reach, 0, Math.PI * 2);
      ctx.fill();
    }
    const struckX = d[o + 21] as number;
    const struckY = d[o + 22] as number;
    const network = { x, y, size, pixel, cos, sin, alpha, damage, struckX, struckY, look };
    this.strokeRockVeins(ctx, network, rockVeinSegments(form.seed, look.veinSites), 1, 1, true);
    const fine = Math.min(
      1,
      Math.max(
        0,
        (size / pixel - ROCK_LIGHT.crackleFromPixels) /
          (ROCK_LIGHT.crackleFullPixels - ROCK_LIGHT.crackleFromPixels)
      )
    );
    if (fine > 0 && (look.crackle > 0 || damage > 0)) {
      this.strokeRockVeins(
        ctx,
        network,
        rockCrackleSegments(form.seed, look.crackleScale),
        ROCK_LIGHT.crackleWidth,
        fine,
        false
      );
    }
    if (flash > 0) {
      // The bolt's burning spot with its bloom, just inside the struck rim.
      const hx = form.dirX * ROCK_LIGHT.spotInset;
      const hy = form.dirY * ROCK_LIGHT.spotInset;
      const sx = x + (cos * hx - sin * hy) * size;
      const sy = y + (sin * hx + cos * hy) * size;
      const bloom = Math.sqrt(ROCK_LIGHT.spotBloom) * size * 1.6;
      const spot = ctx.createRadialGradient(sx, sy, 0, sx, sy, bloom);
      const core = (ROCK_LIGHT.spotGain + ROCK_LIGHT.bloomGain) * flash * alpha;
      const hot = SHADING.flashColor;
      const r = hot[0] + (1 - hot[0]) * 0.55;
      const g = hot[1] + (0.95 - hot[1]) * 0.55;
      const b = hot[2] + (0.85 - hot[2]) * 0.55;
      spot.addColorStop(0, colorStyle(r * core, g * core, b * core, 1));
      const ring = ROCK_LIGHT.bloomGain * flash * alpha * 0.5;
      spot.addColorStop(0.2, colorStyle(r * ring, g * ring, b * ring, 1));
      spot.addColorStop(1, colorStyle(0, 0, 0, 1));
      ctx.fillStyle = spot;
      ctx.beginPath();
      ctx.arc(sx, sy, bloom, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Stroke one fissure network (the major veins or the fine crackle) the way
   * the GL fragment lights it: a dark lip on rough stone, a soft glow and a
   * core, burning brighter and wider where damage has spread from the fault.
   */
  private strokeRockVeins(
    ctx: SceneCanvasContext,
    rock: {
      x: number;
      y: number;
      size: number;
      pixel: number;
      cos: number;
      sin: number;
      alpha: number;
      damage: number;
      struckX: number;
      struckY: number;
      look: ReturnType<typeof rockSurface>;
    },
    segments: Float32Array,
    widthShare: number,
    fade: number,
    major: boolean
  ): void {
    const { x, y, size, pixel, cos, sin, alpha, damage, look } = rock;
    for (let i = 0; i < segments.length; i += 5) {
      const ax = segments[i] as number;
      const ay = segments[i + 1] as number;
      const bx = segments[i + 2] as number;
      const by = segments[i + 3] as number;
      const spread = rockFaultSpread(
        form.seed,
        rock.struckX,
        rock.struckY,
        (ax + bx) / 2,
        (ay + by) / 2,
        damage
      );
      const strength =
        (major
          ? rockVeinStrength(form.mineral, damage, spread)
          : look.crackle + ROCK_LIGHT.crackleDamage * damage * spread) *
        (segments[i + 4] as number) *
        fade;
      const width =
        look.veinWidth * widthShare * (1 + ROCK_LIGHT.veinDamageWidth * damage * spread) * size;
      const drawn = Math.max(width, pixel * ROCK_LIGHT.veinMinPixels);
      const thin = width / (pixel * ROCK_LIGHT.veinMinPixels);
      const coverage = Math.min(
        1,
        major ? ROCK_LIGHT.veinCoverageFloor + (1 - ROCK_LIGHT.veinCoverageFloor) * thin : thin
      );
      const fromX = x + (cos * ax - sin * ay) * size;
      const fromY = y + (sin * ax + cos * ay) * size;
      const toX = x + (cos * bx - sin * by) * size;
      const toY = y + (sin * bx + cos * by) * size;
      if (major && look.veinLip > 0) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = colorStyle(0, 0, 0, look.veinLip * coverage * alpha * 0.8);
        ctx.lineWidth = drawn * 2.4;
        ctx.beginPath();
        ctx.moveTo(fromX, fromY);
        ctx.lineTo(toX, toY);
        ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
      }
      if (strength <= 0) {
        continue;
      }
      const [r, g, b] = rockVeinColor(form.mineral);
      const glow = strength * 0.2 * alpha;
      const halo = lineLight(r * glow, g * glow, b * glow, 1);
      lightStrokes.add(drawn * ROCK_LIGHT.veinGlow, halo, fromX, fromY, toX, toY);
      const core = strength * coverage * alpha;
      lightStrokes.add(drawn, lineLight(r * core, g * core, b * core, 1), fromX, fromY, toX, toY);
    }
    lightStrokes.stroke(ctx);
  }

  /**
   * Creases and the silhouette's rim along each facet edge, once per shared
   * edge (the GL backend draws half of it from either side).
   */
  private paintRockEdges(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    o: number,
    pixel: number,
    cos: number,
    sin: number
  ): void {
    const d = frame.rocks;
    const alpha = d[o + 7] as number;
    const x = d[o] as number;
    const y = d[o + 1] as number;
    const size = d[o + 2] as number;
    const width = Math.max(rockEdgeWidth(size), pixel);
    const rimWide = rockRimWidth(size / pixel) * pixel;
    rockRimColor(identity, rimColor);
    const facets = form.count * ROCK_FACETS_PER_VERTEX;
    const corners = [corner0, corner1, corner2];
    for (let f = 0; f < facets; f++) {
      if (rockFacetIsEmpty(form.count, f)) {
        continue;
      }
      this.rockFacet(d, o, f, cos, sin);
      for (let e = 0; e < 3; e++) {
        const a = rockPoint(form.count, f, e);
        const b = rockPoint(form.count, f, (e + 1) % 3);
        // An inner edge belongs to two facets; paint it from the one that runs it upward.
        if (a > b && (a >= 16 || b >= 16)) {
          continue;
        }
        const from = corners[e] as [number, number, number, number];
        const to = corners[(e + 1) % 3] as [number, number, number, number];
        const crease = rockCrease(form.seed, form.mineral, a, b);
        if (crease > 0) {
          const dark = colorStyle(0, 0, 0, crease * alpha);
          this.strokeRockEdge(ctx, x, y, size, from, to, dark, width, 'source-over');
        }
        const rim = rockRimLine(
          form.mineral,
          a,
          b,
          ((from[0] as number) + (to[0] as number)) / 2,
          ((from[1] as number) + (to[1] as number)) / 2
        );
        if (rim > 0) {
          // A crisp line on the silhouette and a soft band fading inward from it.
          const soft = rim * alpha * 0.35;
          const band = colorStyle(rimColor[0] * soft, rimColor[1] * soft, rimColor[2] * soft, 1);
          this.strokeRockEdge(ctx, x, y, size, from, to, band, rimWide * 2, 'lighter');
          const k = rim * alpha;
          const style = colorStyle(rimColor[0] * k, rimColor[1] * k, rimColor[2] * k, 1);
          this.strokeRockEdge(ctx, x, y, size, from, to, style, pixel * 1.4, 'lighter');
        }
      }
    }
  }

  private strokeRockEdge(
    ctx: SceneCanvasContext,
    x: number,
    y: number,
    size: number,
    from: readonly number[],
    to: readonly number[],
    style: string,
    width: number,
    composite: GlobalCompositeOperation
  ): void {
    ctx.globalCompositeOperation = composite;
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    placeVertex(x, y, from[0] as number, from[1] as number, size, point);
    ctx.moveTo(point.x, point.y);
    placeVertex(x, y, to[0] as number, to[1] as number, size, point);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  }

  /** Raise facet `f` of the rock row at `o` into corner0..2 (turned) and their local copies. */
  private rockFacet(d: Float32Array, o: number, f: number, cos: number, sin: number): void {
    rockCorner(d, o + ROCK_OFFSETS, form, f, 0, corner0Local);
    rockCorner(d, o + ROCK_OFFSETS, form, f, 1, corner1Local);
    rockCorner(d, o + ROCK_OFFSETS, form, f, 2, corner2Local);
    copyCorner(corner0Local, corner0);
    copyCorner(corner1Local, corner1);
    copyCorner(corner2Local, corner2);
    orientVertex(corner0, 1, 0, cos, sin);
    orientVertex(corner1, 1, 0, cos, sin);
    orientVertex(corner2, 1, 0, cos, sin);
    facetNormal(normal);
  }

  /** Path the triangle held in corner0..2 (oriented model units). */
  private traceFacet(ctx: SceneCanvasContext, x: number, y: number, scale: number): void {
    ctx.beginPath();
    placeVertex(x, y, corner0[0], corner0[1], scale, point);
    ctx.moveTo(point.x, point.y);
    placeVertex(x, y, corner1[0], corner1[1], scale, point);
    ctx.lineTo(point.x, point.y);
    placeVertex(x, y, corner2[0], corner2[1], scale, point);
    ctx.lineTo(point.x, point.y);
    ctx.closePath();
  }

  private paintMeshes(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const atlas = meshAtlas();
    const vertices = atlas.vertices;
    const d = frame.meshes;
    ctx.lineWidth = pixel * 0.8;
    // Painter's order by draw height, like the GL depth test: lower bodies first.
    for (let i = 0; i < frame.meshCount; i++) {
      const o = i * MESH_ROW;
      const x = d[o] as number;
      const y = d[o + 1] as number;
      const scale = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const base = d[o + 4] as number;
      const count = d[o + 5] as number;
      const bank = d[o + 6] as number;
      identity[0] = d[o + 8] as number;
      identity[1] = d[o + 9] as number;
      identity[2] = d[o + 10] as number;
      const gloss = d[o + 11] as number;
      const albedo = d[o + 12] as number;
      const flash = d[o + 13] as number;
      const glow = d[o + 14] as number;
      const alpha = d[o + 15] as number;
      const spread = d[o + 17] as number;
      const rim = d[o + MESH_RIM] as number;
      const cargo = d[o + MESH_CARGO] as number;
      const cargoLamp = d[o + MESH_CARGO + 1] as number;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const cb = Math.cos(bank);
      const sb = Math.sin(bank);
      const entry = meshAt(base);
      // A crew hull takes the hero rig: its lights roll further than it does, and its own fire lights it.
      const lamps = entry.ship ? shipLamps(entry) : null;
      const litBank = lamps ? bank * SHIP_LIGHT.rollTurn : bank;
      const litCb = Math.cos(litBank);
      const litSb = Math.sin(litBank);
      accent[0] = d[o + MESH_ACCENT] as number;
      accent[1] = d[o + MESH_ACCENT + 1] as number;
      accent[2] = d[o + MESH_ACCENT + 2] as number;
      for (let v = 0; v < count; v += 3) {
        const at = (base + v) * MESH_FLOATS_PER_VERTEX;
        readFacet(vertices, at, spread);
        orientVertex(corner0, cb, sb, cos, sin);
        orientVertex(corner1, cb, sb, cos, sin);
        orientVertex(corner2, cb, sb, cos, sin);
        // A facet is filled with one normal: the mean of its corners' (they agree on a flat
        // face; a smooth part's differ and the GL fragment interpolates them).
        const step = MESH_FLOATS_PER_VERTEX;
        normal[0] =
          (vertices[at + 4] as number) +
          (vertices[at + step + 4] as number) +
          (vertices[at + 2 * step + 4] as number);
        normal[1] =
          (vertices[at + 5] as number) +
          (vertices[at + step + 5] as number) +
          (vertices[at + 2 * step + 5] as number);
        normal[2] =
          (vertices[at + 6] as number) +
          (vertices[at + step + 6] as number) +
          (vertices[at + 2 * step + 6] as number);
        const length = Math.hypot(normal[0], normal[1], normal[2]) || 1;
        normal[0] /= length;
        normal[1] /= length;
        normal[2] /= length;
        orientVertex(normal, litCb, litSb, cos, sin);
        const tone = vertices[at + 7] as number;
        const material = Math.floor(tone + 0.001);
        resolveSurface(material, tone - material, identity, albedo, gloss, glow, surface);
        if (material === MESH_MATERIAL.beacon) {
          const strobe = beaconStrobe(frame.time, beaconPhase(vertices[at + 1] as number));
          surface.emissive[0] *= strobe;
          surface.emissive[1] *= strobe;
          surface.emissive[2] *= strobe;
        } else if (material === MESH_MATERIAL.cargo) {
          fillCargoCell(tone - material, cargo, cargoLamp, surface);
        } else if (material === MESH_MATERIAL.accent) {
          accentPaint(accent, tone - material, surface);
        }
        if (lamps) {
          this.lightHullFacet(lamps, vertices, at, d, o, sb, surface, flash, rim);
          this.fillShaded(ctx, x, y, scale, alpha);
        } else {
          this.fillFacet(ctx, x, y, scale, surface, flash, alpha, rim);
        }
      }
    }
  }

  /** Shade and fill one triangle held in corner0..2 (oriented model units) facing `normal`. */
  /** Light the facet in `corner0..2` as crew plating, into `shaded`. */
  private lightHullFacet(
    lamps: ShipLamps,
    vertices: Float32Array,
    at: number,
    row: Float32Array,
    o: number,
    sinBank: number,
    look: ResolvedSurface,
    flash: number,
    rim: number
  ): void {
    const step = MESH_FLOATS_PER_VERTEX;
    const middle = (axis: number): number =>
      ((vertices[at + axis] as number) +
        (vertices[at + step + axis] as number) +
        (vertices[at + 2 * step + axis] as number)) /
      3;
    const mx = middle(0);
    const my = middle(1);
    shadeHullFacet(
      {
        normal: [normal[0], normal[1], normal[2]],
        base: look.base,
        emissive: look.emissive,
        gloss: look.gloss,
        edge: rim > 0 ? (corner0[3] + corner1[3] + corner2[3]) / 3 : 0,
        exposure: rollExposure(my, sinBank),
        bells: lampLight(lamps.bells, mx, my) * Math.sqrt(row[o + MESH_ACCENT + 3] as number),
        guns: lampLight(lamps.guns, mx, my) * (row[o + MESH_MUZZLE] as number),
        flame: accent,
        flash,
      },
      shaded
    );
  }

  private fillFacet(
    ctx: SceneCanvasContext,
    x: number,
    y: number,
    scale: number,
    look: ResolvedSurface,
    flash: number,
    alpha: number,
    rim: number
  ): void {
    const edge = (corner0[3] + corner1[3] + corner2[3]) / 3;
    shadeFacet(
      {
        nx: normal[0],
        ny: normal[1],
        nz: normal[2],
        base: look.base,
        gloss: look.gloss,
        edge,
        identity,
        rimStrength: rim,
        flash,
        emissive: look.emissive,
        metal: 0,
      },
      shaded
    );
    this.fillShaded(ctx, x, y, scale, alpha);
  }

  /** Fill the facet in `corner0..2` with the light in `shaded`. */
  private fillShaded(
    ctx: SceneCanvasContext,
    x: number,
    y: number,
    scale: number,
    alpha: number
  ): void {
    const style = colorStyle(shaded[0] * alpha, shaded[1] * alpha, shaded[2] * alpha, alpha);
    ctx.fillStyle = style;
    ctx.strokeStyle = style;
    this.traceFacet(ctx, x, y, scale);
    ctx.fill();
    // A hairline in the same color closes antialiasing seams between facets.
    ctx.stroke();
  }

  private paintParticles(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const ring = frame.particles;
    const d = ring.data;
    const time = frame.time;
    for (let i = ring.tail; i !== ring.head; i = (i + 1) % ring.capacity) {
      const o = i * PARTICLE_FLOATS;
      const t0 = d[o + 4] as number;
      const life = d[o + 5] as number;
      const age = time - t0;
      if (age < 0 || age > life || life <= 0) {
        continue;
      }
      const progress = age / life;
      const drag = d[o + 13] as number;
      const vx = d[o + 2] as number;
      const vy = d[o + 3] as number;
      let x = particlePositionAt(d[o] as number, vx, drag, age);
      let y = particlePositionAt(d[o + 1] as number, vy, drag, age);
      const curl = d[o + 14] as number;
      if (curl !== 0) {
        const launch = Math.hypot(vx, vy);
        const sway = particleCurlAt(curl, d[o + 15] as number, age, progress);
        if (launch > 1e-3) {
          x += (-vy / launch) * sway;
          y += (vx / launch) * sway;
        } else {
          y += sway;
        }
      }
      const size = Math.max(
        pixel,
        particleSizeAt(d[o + 6] as number, d[o + 7] as number, progress)
      );
      const kind = d[o + 12] as number;
      const r = d[o + 8] as number;
      const g = d[o + 9] as number;
      const b = d[o + 10] as number;
      const a = d[o + 11] as number;
      const fade = 1 - progress;
      if (kind === PARTICLE_KIND.smoke) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = colorStyle(r, g, b, a * fade * Math.min(1, progress / 0.12) * 0.7);
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.globalCompositeOperation = 'lighter';
      if (kind === PARTICLE_KIND.spark) {
        const decay = Math.exp(-drag * age);
        const sx = vx * decay * 0.035;
        const sy = vy * decay * 0.035;
        ctx.lineWidth = size;
        ctx.strokeStyle = colorStyle(r, g, b, a * fade);
        ctx.beginPath();
        ctx.moveTo(x - sx, y - sy);
        ctx.lineTo(x + sx, y + sy);
        ctx.stroke();
      } else if (kind === PARTICLE_KIND.ring) {
        ctx.lineWidth = Math.max(pixel, size * 0.12);
        ctx.strokeStyle = colorStyle(r, g, b, a * fade * fade);
        ctx.beginPath();
        ctx.arc(x, y, size * 0.85, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const heat = kind === PARTICLE_KIND.fire ? 1 + (1 - Math.min(1, progress / 0.3)) * 1.2 : 1;
        ctx.fillStyle = colorStyle(r * heat, g * heat, b * heat, a * fade * 0.8);
        ctx.beginPath();
        ctx.arc(x, y, size * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private paintVignette(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const { width, height } = frame.view;
    const radius = Math.hypot(width, height) / 2;
    const gradient = ctx.createRadialGradient(
      width / 2,
      height / 2,
      radius * 0.45,
      width / 2,
      height / 2,
      radius
    );
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }
}

/**
 * Read one atlas triangle into corner0..2 (x, y, z, edge). A deploying hull
 * pushes the whole facet out along its centroid direction by `spread`.
 */
function readFacet(vertices: Float32Array, at: number, spread: number): void {
  const corners = [corner0, corner1, corner2];
  let towardX = 0;
  let towardY = 0;
  if (spread > 0) {
    for (let k = 0; k < 3; k++) {
      towardX += vertices[at + k * MESH_FLOATS_PER_VERTEX] as number;
      towardY += vertices[at + k * MESH_FLOATS_PER_VERTEX + 1] as number;
    }
    const length = Math.hypot(towardX, towardY);
    towardX = length > 1e-4 ? towardX / length : 0;
    towardY = length > 1e-4 ? towardY / length : 0;
  }
  for (let k = 0; k < 3; k++) {
    const corner = corners[k] as [number, number, number, number];
    const o = at + k * MESH_FLOATS_PER_VERTEX;
    assembleVertex(
      vertices[o] as number,
      vertices[o + 1] as number,
      vertices[o + 2] as number,
      towardX,
      towardY,
      spread,
      corner
    );
    corner[3] = vertices[o + 3] as number;
  }
}

/** Unit normal of corner0..2, turned to face up like the GL rock shader's. */
function facetNormal(out: [number, number, number, number]): void {
  const ux = corner1[0] - corner0[0];
  const uy = corner1[1] - corner0[1];
  const uz = corner1[2] - corner0[2];
  const vx = corner2[0] - corner0[0];
  const vy = corner2[1] - corner0[1];
  const vz = corner2[2] - corner0[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  const sign = nz < 0 ? -1 : 1;
  out[0] = (nx / length) * sign;
  out[1] = (ny / length) * sign;
  out[2] = (nz / length) * sign;
}
