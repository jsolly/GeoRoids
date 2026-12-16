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
  reliefAt,
  reliefNormal,
  type ShadedRelief,
  STAR_DUST,
  shadedReliefFor,
} from './floorLook';
import { type MeshEntry, meshAtlas } from './meshes';
import { MESH_FLOATS_PER_VERTEX } from './meshGeometry';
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
  rockEdgeColor,
  rockEdgeFade,
  rockRimColor,
  rockRimLine,
  rockSeam,
  rockSeamColor,
  shadeRockFacet,
} from './rockLight';
import { ROCK_LIGHT, rockEdgeWidth, rockSeamWidth, rockSurface } from './rockMinerals';
import {
  LINE_GLOW_ALPHA,
  LINE_ROW,
  MESH_ROW,
  RIBBON_LOOK,
  RIBBON_SEGMENT_VERTICES,
  RIBBON_VERTEX,
  ROCK_OFFSETS,
  ROCK_ROW,
  readRockForm,
  type SceneFrame,
} from './sceneFrame';
import {
  facetJitter,
  type ResolvedSurface,
  type Rgb,
  resolveSurface,
  SHADING,
  SHADOW_DIRECTION,
  shadeFacet,
  tonemapShoulder,
} from './shading';

export type SceneCanvasContext = Pick<
  CanvasRenderingContext2D,
  | 'arc'
  | 'beginPath'
  | 'closePath'
  | 'createRadialGradient'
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
  const ai = Math.round(Math.min(1, Math.max(0, alpha)) * 100);
  const key = ((ri * 256 + gi) * 256 + bi) * 101 + ai;
  let style = colorStyles.get(key);
  if (!style) {
    if (colorStyles.size > 8192) {
      colorStyles.clear();
    }
    style = ai === 100 ? `rgb(${ri},${gi},${bi})` : `rgba(${ri},${gi},${bi},${ai / 100})`;
    colorStyles.set(key, style);
  }
  return style;
}

const corner0: [number, number, number, number] = [0, 0, 0, 0];
const corner0Local: [number, number, number, number] = [0, 0, 0, 0];
const corner1Local: [number, number, number, number] = [0, 0, 0, 0];
const corner2Local: [number, number, number, number] = [0, 0, 0, 0];
const form: RockForm = { count: 0, mineral: 0, seed: 0, squash: 0, dirX: 1, dirY: 0 };
const seamColor: Rgb = [0, 0, 0];
const edgeColor: Rgb = [0, 0, 0];
const rimColor: Rgb = [0, 0, 0];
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
/** Per-segment core and glow styles of the layer being painted, reused across frames. */
const coreStyles: string[] = [];
const glowStyles: string[] = [];
/** (1 - u)² sampled for the ground glow's (1 - d²/R²)⁴ falloff, by radius share. */
const GROUND_FALLOFF = [0, 0.2, 0.4, 0.6, 0.8, 1].map((at) => [at, (1 - at * at) ** 4] as const);
/** Gaussian lock bands the twin re-strokes the locked level in, by lock strength. */
const LOCK_BANDS = [0.25, 0.55, 0.9] as const;
const floorStyles = new WeakMap<ShadedRelief, (string | undefined)[]>();
const segmentRelief: ReliefSample = { height: 0, slopeX: 0, slopeY: 0, cavity: 0 };
const segmentNormal: ReliefNormal = [0, 0, 1];

/** The CSS color of one shaded floor sample, cached per patch. */
function floorStyle(relief: ShadedRelief, k: number): string {
  let styles = floorStyles.get(relief);
  if (!styles) {
    styles = [];
    floorStyles.set(relief, styles);
  }
  let style = styles[k];
  if (style === undefined) {
    const c = relief.colors;
    style = `rgb(${c[k * 3]},${c[k * 3 + 1]},${c[k * 3 + 2]})`;
    styles[k] = style;
  }
  return style;
}

export class CanvasSceneRenderer {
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
   * The shaded relief: one rectangle per sample of `shadedReliefFor` centred on
   * it, merged into runs of equal color, where the GL composite shades the same
   * relief per pixel.
   */
  private paintFloor(ctx: SceneCanvasContext, frame: SceneFrame): void {
    if (!frame.floor) {
      return;
    }
    const relief = shadedReliefFor(frame.floor);
    const view = frame.view;
    const halfWidth = view.width / (2 * view.zoom);
    const halfHeight = view.height / (2 * view.zoom);
    const { cell, dim, originX, originY } = relief;
    const clampIndex = (value: number) => Math.min(dim - 1, Math.max(0, value));
    const i0 = clampIndex(Math.floor((view.centerX - halfWidth - originX) / cell + 0.5));
    const i1 = clampIndex(Math.ceil((view.centerX + halfWidth - originX) / cell + 0.5));
    const j0 = clampIndex(Math.floor((view.centerY - halfHeight - originY) / cell + 0.5));
    const j1 = clampIndex(Math.ceil((view.centerY + halfHeight - originY) / cell + 0.5));
    for (let j = j0; j <= j1; j++) {
      const y = originY + (j - 0.5) * cell;
      let runStart = i0;
      let runStyle = floorStyle(relief, j * dim + i0);
      for (let i = i0 + 1; i <= i1 + 1; i++) {
        const style = i <= i1 ? floorStyle(relief, j * dim + i) : '';
        if (style !== runStyle) {
          ctx.fillStyle = runStyle;
          // A hair of overlap hides antialiased seams between rows and runs.
          ctx.fillRect(
            originX + (runStart - 0.5) * cell,
            y,
            (i - runStart) * cell + 0.5,
            cell + 0.5
          );
          runStart = i;
          runStyle = style;
        }
      }
    }
  }

  /** The deep star dust the GL composite lays per pixel, painted per visible lattice cell. */
  private paintStarDust(ctx: SceneCanvasContext, frame: SceneFrame, scale: number): void {
    const view = frame.view;
    const cell = STAR_DUST.cell;
    const halfWidth = view.width / (2 * view.zoom);
    const halfHeight = view.height / (2 * view.zoom);
    const cssWorld = 1 / view.zoom;
    const devicePixel = 1 / scale;
    const shiftX = dustShift(view.centerX);
    const shiftY = dustShift(view.centerY);
    const [streakX, streakY] = frame.dustStreak;
    const streak = Math.hypot(streakX, streakY);
    const x0 = Math.floor((view.centerX - shiftX - halfWidth) / cell);
    const x1 = Math.floor((view.centerX - shiftX + halfWidth) / cell);
    const y0 = Math.floor((view.centerY - shiftY - halfHeight) / cell);
    const y1 = Math.floor((view.centerY - shiftY + halfHeight) / cell);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (!dustStarAt(cx, cy, dust)) {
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
   * the GL line shader. Runs of segments sharing a style stroke as one path, so
   * the unlit floor still costs a handful of strokes per level.
   */
  private paintContours(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    // Contour ink is sized in CSS pixels, like the GL line shader's width scale.
    const widthScale = 1 / frame.view.zoom;
    const lights = frame.floorLights;
    const lightCount = frame.floorLightCount;
    ctx.globalCompositeOperation = 'lighter';
    for (const layer of frame.contours) {
      const segments = layer.segments;
      if (segments.length === 0) {
        continue;
      }
      contourInk(layer.index, ink);
      for (let i = 0; i < segments.length; i++) {
        const segment = segments[i] as (typeof segments)[number];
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
        const [r, g, b] = lightInk.color;
        coreStyles[i] = colorStyle(r, g, b, lightInk.alpha);
        glowStyles[i] = colorStyle(r, g, b, lightInk.alpha * CONTOUR_INK.glowAlpha * 0.6);
      }
      if (ink.glow > 0) {
        this.strokeRuns(
          ctx,
          segments,
          Math.max((ink.halfWidth + ink.glow) * 2 * widthScale, pixel),
          glowStyles
        );
      }
      this.strokeRuns(ctx, segments, Math.max(ink.halfWidth * 2 * widthScale, pixel), coreStyles);
    }
    this.paintContourLock(ctx, frame, widthScale, pixel);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Stroke `segments` in runs of equal style from `styles` (one per segment). */
  private strokeRuns(
    ctx: SceneCanvasContext,
    segments: SceneFrame['contours'][number]['segments'],
    width: number,
    styles: readonly string[]
  ): void {
    ctx.lineWidth = width;
    let style = '';
    for (let i = 0; i < segments.length; i++) {
      const next = styles[i] as string;
      if (next !== style) {
        if (style !== '') {
          ctx.stroke();
        }
        style = next;
        ctx.strokeStyle = style;
        ctx.beginPath();
      }
      const segment = segments[i] as (typeof segments)[number];
      ctx.moveTo(segment.ax, segment.ay);
      ctx.lineTo(segment.bx, segment.by);
    }
    if (style !== '') {
      ctx.stroke();
    }
  }

  /**
   * Contour lock: the same `lockedInk` as the GL line shader, sampled in three
   * nested gaussian bands around the ship and its hot spot, plus the engage
   * pulse's ring.
   */
  private paintContourLock(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    widthScale: number,
    pixel: number
  ): void {
    const focus = frame.contourFocus;
    if (focus.strength <= 0 && focus.pulseStrength <= 0) {
      return;
    }
    const look = CONTOUR_LOCK_LOOK;
    const radius2 = look.radius * look.radius;
    const target = frame.contours.find((layer) => layer.index === focus.level);
    if (!target) {
      return;
    }
    contourInk(target.index, ink);
    const lockStroke = (lock: number, share: number, near: (distance2: number) => boolean) => {
      lockedInk(ink, lock, focus.color, lit);
      const [r, g, b] = lit.color;
      const glowGain = 1 + (look.glowGain - 1) * Math.min(1, lock);
      const strokeNear = (width: number, style: string) => {
        ctx.lineWidth = Math.max(width, pixel);
        ctx.strokeStyle = style;
        ctx.beginPath();
        for (const segment of target.segments) {
          if (focus.rail >= 0 && segment.rail !== focus.rail) {
            continue;
          }
          const mx = (segment.ax + segment.bx) / 2 - focus.x;
          const my = (segment.ay + segment.by) / 2 - focus.y;
          if (near(mx * mx + my * my)) {
            ctx.moveTo(segment.ax, segment.ay);
            ctx.lineTo(segment.bx, segment.by);
          }
        }
        ctx.stroke();
      };
      strokeNear(
        (lit.halfWidth + lit.glow) * 2 * widthScale,
        colorStyle(r, g, b, lit.alpha * CONTOUR_INK.glowAlpha * glowGain * 0.6 * share)
      );
      strokeNear(lit.halfWidth * 2 * widthScale, colorStyle(r, g, b, lit.alpha * share));
    };
    if (focus.strength > 0) {
      for (const band of LOCK_BANDS) {
        const reach2 = -Math.log(band) * radius2;
        lockStroke(
          band * focus.strength,
          1 / LOCK_BANDS.length,
          (distance2) => distance2 <= reach2
        );
      }
      // The hot spot under the ship runs the lit rail toward white.
      const hotReach2 = -Math.log(0.5) * look.hotRadius * look.hotRadius;
      lockStroke(
        focus.strength * (1 + look.hotGain * 0.75),
        0.5,
        (distance2) => distance2 <= hotReach2
      );
    }
    if (focus.pulseStrength > 0) {
      const inner = Math.max(0, focus.pulseRadius - look.pulseBand);
      const outer = focus.pulseRadius + look.pulseBand;
      const rail = focus.strength * Math.exp(-(focus.pulseRadius * focus.pulseRadius) / radius2);
      lockStroke(
        rail + focus.pulseStrength,
        1,
        (distance2) => distance2 >= inner * inner && distance2 <= outer * outer
      );
    }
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
      const c = RIBBON_LOOK.core;
      ctx.fillStyle = colorStyle(
        r * core + c[0] * hot,
        g * core + c[1] * hot,
        b * core + c[2] * hot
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
      const x = (d[o] as number) + sx * lift * size;
      const y = (d[o + 1] as number) + sy * lift * size;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * (d[o + 7] as number));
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
      ctx.fill();
    }
    for (let i = 0; i < frame.meshCount; i++) {
      const o = i * MESH_ROW;
      const d = frame.meshes;
      const base = d[o + 4] as number;
      const entry = entryAt(base);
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
      this.paintRockEdges(ctx, frame, o, pixel, cos, sin);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Edge light, creases, the silhouette's rim line and damage seams along each
   * facet edge, once per shared edge (the GL backend draws half of it from
   * either side).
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
    const mineral = rockSurface(form.mineral);
    const alpha = d[o + 7] as number;
    const damage = d[o + 16] as number;
    const x = d[o] as number;
    const y = d[o + 1] as number;
    const size = d[o + 2] as number;
    const width = Math.max(rockEdgeWidth(size), pixel);
    rockSeamColor(identity, seamColor);
    rockRimColor(identity, rimColor);
    rockEdgeColor(identity, form.mineral, edgeColor);
    const facets = form.count * ROCK_FACETS_PER_VERTEX;
    const corners = [corner0, corner1, corner2];
    for (let f = 0; f < facets; f++) {
      if (rockFacetIsEmpty(form.count, f)) {
        continue;
      }
      this.rockFacet(d, o, f, cos, sin);
      const fade = rockEdgeFade((corner0[3] + corner1[3] + corner2[3]) / 3) * alpha;
      const light = colorStyle(edgeColor[0] * fade, edgeColor[1] * fade, edgeColor[2] * fade, 1);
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
        if (mineral.edgeLight > 0) {
          this.strokeRockEdge(ctx, x, y, size, from, to, light, width, 'lighter');
        }
        const rim = rockRimLine(
          form.mineral,
          a,
          b,
          ((from[0] as number) + (to[0] as number)) / 2,
          ((from[1] as number) + (to[1] as number)) / 2
        );
        if (rim > 0) {
          const k = rim * alpha;
          const style = colorStyle(rimColor[0] * k, rimColor[1] * k, rimColor[2] * k, 1);
          this.strokeRockEdge(ctx, x, y, size, from, to, style, width, 'lighter');
        }
        const seam = damage > 0 ? rockSeam(form.seed, a, b, damage) : 0;
        if (seam > 0) {
          // A crack: a dark lip round a core glowing in the mineral's color.
          const seamWidth = Math.max(rockSeamWidth(size), pixel * 1.5);
          const lip = colorStyle(0, 0, 0, ROCK_LIGHT.seamLip * seam * alpha);
          this.strokeRockEdge(ctx, x, y, size, from, to, lip, seamWidth, 'source-over');
          const core = colorStyle(seamColor[0], seamColor[1], seamColor[2], seam * alpha);
          this.strokeRockEdge(
            ctx,
            x,
            y,
            size,
            from,
            to,
            core,
            Math.max(seamWidth * ROCK_LIGHT.seamCore, pixel),
            'source-over'
          );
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
      const rim = d[o + 18] as number;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const cb = Math.cos(bank);
      const sb = Math.sin(bank);
      for (let v = 0; v < count; v += 3) {
        const at = (base + v) * MESH_FLOATS_PER_VERTEX;
        readFacet(vertices, at, spread);
        orientVertex(corner0, cb, sb, cos, sin);
        orientVertex(corner1, cb, sb, cos, sin);
        orientVertex(corner2, cb, sb, cos, sin);
        // Static meshes carry their face normal; orient it like the corners.
        normal[0] = vertices[at + 4] as number;
        normal[1] = vertices[at + 5] as number;
        normal[2] = vertices[at + 6] as number;
        orientVertex(normal, cb, sb, cos, sin);
        const tone = vertices[at + 7] as number;
        const material = Math.floor(tone + 0.001);
        resolveSurface(material, tone - material, identity, albedo, gloss, glow, surface);
        this.fillFacet(ctx, x, y, scale, surface, flash, alpha, rim);
      }
    }
  }

  /** Shade and fill one triangle held in corner0..2 (oriented model units) facing `normal`. */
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
    if (frame.damagePulse > 0) {
      const pulse = ctx.createRadialGradient(
        width / 2,
        height / 2,
        radius * 0.5,
        width / 2,
        height / 2,
        radius
      );
      pulse.addColorStop(0, 'rgba(242,41,56,0)');
      pulse.addColorStop(1, `rgba(242,41,56,${(0.45 * frame.damagePulse).toFixed(3)})`);
      ctx.fillStyle = pulse;
      ctx.fillRect(0, 0, width, height);
    }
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

function entryAt(base: number): MeshEntry {
  if (!entriesByBase) {
    entriesByBase = new Map();
    for (const entry of Object.values(meshAtlas().entries)) {
      entriesByBase.set(entry.base, entry);
    }
  }
  const entry = entriesByBase.get(base);
  if (entry === undefined) {
    throw new Error(`No mesh starts at atlas vertex ${base}`);
  }
  return entry;
}

let entriesByBase: Map<number, MeshEntry> | null = null;
