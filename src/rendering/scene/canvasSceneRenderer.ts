/**
 * The Canvas 2D twin of the WebGL2 world renderer. It paints the same
 * `SceneFrame` rows with the same shading functions, facet by facet, so a
 * browser without WebGL2, a lost GL context and the Node (Cairo) Wiki media
 * recorder all show the same lit scene. It is deterministic: it reads no clock
 * and no random source beyond the frame it is given.
 */

import { burstLightOn } from './burstLights';
import { CanvasRocks } from './canvasRocks';
import { colorStyle, lineLight, type SceneCanvasContext } from './canvasStyle';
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
import { HEADLIGHT, HEADLIGHT_HALF_WIDTH, HEADLIGHT_ROW, headlightAt } from './headlights';
import { hullDecal } from './hullDecal';
import { LightStrokes } from './lightStrokes';
import { meshAtlas } from './meshes';
import { MESH_FLOATS_PER_VERTEX, MESH_MATERIAL } from './meshGeometry';
import { assembleVertex, bankVertex, orientNormal, placeVertex } from './meshPlacement';
import {
  DUST_LOOK,
  PARTICLE_FLOATS,
  PARTICLE_KIND,
  particleCurlAt,
  particlePositionAt,
  particleSizeAt,
  particleSwingAt,
  SPARK_STRETCH,
} from './particles';
import {
  LINE_GLOW_ALPHA,
  LINE_ROW,
  MESH_CARGO,
  MESH_DAMAGE,
  MESH_ENGINE,
  MESH_MUZZLE,
  MESH_RIM,
  MESH_ROW,
  MESH_STRUCK,
  MESH_WOUND,
  RIBBON_LOOK,
  RIBBON_SEGMENT_VERTICES,
  RIBBON_VERTEX,
  type SceneFrame,
  SURGE_ROW,
} from './sceneFrame';
import {
  beaconColor,
  beaconPhase,
  beaconStrobe,
  ENGINE_IDLE_GLOW,
  fillCargoCell,
  KEY_LIGHT,
  type ResolvedSurface,
  type Rgb,
  resolveSurface,
  SHADING,
  SHADOW_DIRECTION,
  shadeFacet,
} from './shading';
import { SHIP_DETAIL_REACH, type ShipLamps, shipLamps } from './shipDetail';
import { meshAt } from './shipFits';
import {
  blowShare,
  CABIN,
  heatStain,
  hullPart,
  hullScorch,
  isCrewPaint,
  lampLight,
  rollExposure,
  SCORCH_DEPTH,
  SHIP_LIGHT,
  shadeHullFacet,
  swellNormal,
  vividPaint,
} from './shipLight';

const VOID_STYLE = '#000011';
/** How bright the sky mirrored in a canopy is, against the sky itself. */
const SKY_SHARE = 0.55;
const corner0: [number, number, number, number] = [0, 0, 0, 0];
/** Gaussian falloff exp(-(d/glow)^2) sampled at stops out to 1.6 glow radii. */
const GLOW_FALLOFF = [0, 0.25, 0.5, 0.75, 1].map(
  (at) => [at, Math.exp(-((at * 1.6) ** 2))] as const
);

const corner1: [number, number, number, number] = [0, 0, 0, 0];
const corner2: [number, number, number, number] = [0, 0, 0, 0];
const surface: ResolvedSurface = { base: [0, 0, 0], gloss: 0, emissive: [0, 0, 0] };
const shaded: Rgb = [0, 0, 0];
const burst: Rgb = [0, 0, 0];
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
/** The twin works out each headlight beam at this many points along it, and half as many across. */
const HEADLIGHT_POINTS = 96;
const beamSample = { light: 0, shade: 0 };
const surgeLight: Rgb = [0, 0, 0];

/** The surge's brightest light at a world point, from its wide swells. */
function surgeLightAt(frame: SceneFrame, x: number, y: number, out: Rgb): number {
  const rows = frame.surges;
  let most = 0;
  for (let o = 0; o < frame.surgeCount * SURGE_ROW; o += SURGE_ROW) {
    const radius = rows[o + 7] as number;
    if (radius < SURGE_INK_RADIUS) {
      continue;
    }
    const fromX = rows[o] as number;
    const fromY = rows[o + 1] as number;
    const runX = (rows[o + 2] as number) - fromX;
    const runY = (rows[o + 3] as number) - fromY;
    const run = runX * runX + runY * runY;
    const at = run > 0 ? ((x - fromX) * runX + (y - fromY) * runY) / run : 0;
    const t = Math.min(1, Math.max(0, at));
    const dx = (x - fromX - t * runX) / radius;
    const dy = (y - fromY - t * runY) / radius;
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
  private headlightPicture: HTMLCanvasElement | null = null;

  constructor(
    private readonly createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')
  ) {}

  private readonly rocks = new CanvasRocks();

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
      this.paintHeadlights(ctx, frame);
      this.paintContactShadows(ctx, frame);
      this.paintLines(ctx, frame.floorLines, frame.floorLineCount, pixel);
      this.paintShadows(ctx, frame);
      this.paintParticles(ctx, frame, pixel, 'dust');
      // Ribbons sit at effect height, under every body as the GL depth test puts them.
      this.paintRibbons(ctx, frame);
      this.rocks.paint(ctx, frame, pixel);
      this.paintMeshes(ctx, frame, pixel);
      this.paintLines(ctx, frame.lines, frame.lineCount, pixel);
      this.paintParticles(ctx, frame, pixel, 'effects');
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
      const runX = ((rows[o + 2] as number) - (rows[o] as number)) * scale;
      const runY = ((rows[o + 3] as number) - (rows[o + 1] as number)) * scale;
      const reach = (rows[o + 7] as number) * scale * 1.6;
      const glow = field.createRadialGradient(0, 0, 0, 0, 0, reach);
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
      // A ridge is a row of domes, near enough together at this resolution to read as one.
      const domes = Math.ceil(Math.hypot(runX, runY) / (reach * 0.4));
      for (let n = 0; n <= domes; n++) {
        const share = domes > 0 ? n / domes : 0;
        field.setTransform(1, 0, 0, 1, x + runX * share, y + runY * share);
        field.fillRect(-reach, -reach, reach * 2, reach * 2);
      }
    }
    field.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    const across = (width * SURGE_CSS) / view.zoom;
    const down = (height * SURGE_CSS) / view.zoom;
    ctx.drawImage(picture, view.centerX - across / 2, view.centerY - down / 2, across, down);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Each beam as one small stretched picture of `headlightAt`, which the GL shader works out per pixel. */
  private paintHeadlights(ctx: SceneCanvasContext, frame: SceneFrame): void {
    if (frame.headlightCount === 0) {
      return;
    }
    const width = HEADLIGHT_POINTS;
    const height = HEADLIGHT_POINTS / 2;
    this.headlightPicture ??= this.createCanvas();
    const picture = this.headlightPicture;
    picture.width = width;
    picture.height = height;
    const beam = picture.getContext('2d');
    if (!beam) {
      return;
    }
    const image = beam.createImageData(width, height);
    const [r, g, b] = HEADLIGHT.color;
    const acrossStep = (HEADLIGHT_HALF_WIDTH * 2) / height;
    for (let slot = 0; slot < frame.headlightCount; slot++) {
      for (let k = 0; k < width * height; k++) {
        const along = (((k % width) + 0.5) / width) * HEADLIGHT.range;
        const across = (Math.floor(k / width) + 0.5) * acrossStep - HEADLIGHT_HALF_WIDTH;
        headlightAt(frame.headlights, slot, along, across, beamSample);
        const { light, shade } = beamSample;
        const alpha = Math.max(light, shade, 1e-6);
        image.data[k * 4] = (light * r * 255) / alpha;
        image.data[k * 4 + 1] = (light * g * 255) / alpha;
        image.data[k * 4 + 2] = (light * b * 255) / alpha;
        image.data[k * 4 + 3] = Math.round(alpha * 255);
      }
      beam.putImageData(image, 0, 0);
      const o = slot * HEADLIGHT_ROW;
      const x = frame.headlights[o] as number;
      const y = frame.headlights[o + 1] as number;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(frame.headlights[o + 3] as number, frame.headlights[o + 2] as number));
      ctx.drawImage(picture, 0, -HEADLIGHT_HALF_WIDTH, HEADLIGHT.range, HEADLIGHT_HALF_WIDTH * 2);
      ctx.restore();
    }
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
      const { along } = segment;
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
      // Billows in the churning gas come out as segments that are thicker and thinner.
      const churn = ((d[ar + 9] as number) + (d[br + 9] as number)) / 2;
      const gas = 0.5 + 0.5 * Math.sin((d[ar + 8] as number) * 2.6);
      const haze = alpha * RIBBON_LOOK.hazeGain * 0.45 * (1 + churn * (gas * 0.9 - 0.45));
      ctx.fillStyle = colorStyle(r * haze, g * haze, b * haze);
      this.ribbonQuad(ctx, d, ar, al, bl, br, 0.86);
      const core = alpha * RIBBON_LOOK.hazeGain * 0.55;
      const hot = alpha * heat * RIBBON_LOOK.coreGain;
      const { core: white, whiteFrom } = RIBBON_LOOK;
      const t = Math.max(0, Math.min(1, (heat - whiteFrom) / (1 - whiteFrom)));
      const bleach = t * t * (3 - 2 * t);
      const hue = 1 / Math.max(r, g, b, 1e-3);
      ctx.fillStyle = colorStyle(
        r * core + (r * hue + (white[0] - r * hue) * bleach) * hot,
        g * core + (g * hue + (white[1] - g * hue) * bleach) * hot,
        b * core + (b * hue + (white[2] - b * hue) * bleach) * hot
      );
      this.ribbonQuad(ctx, d, ar, al, bl, br, 0.3 + 0.2 * heat);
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
    this.rocks.paintShadows(ctx, frame, sx, sy);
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
      for (let v = 0; v < count; v += 3) {
        const at = (base + v) * MESH_FLOATS_PER_VERTEX;
        readFacet(vertices, at, spread);
        bankVertex(corner0, cb, sb, cos, sin);
        bankVertex(corner1, cb, sb, cos, sin);
        bankVertex(corner2, cb, sb, cos, sin);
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
        if (lamps) {
          swellNormal(normal, facetMiddle(vertices, at, 0), facetMiddle(vertices, at, 1));
        }
        orientNormal(normal, litCb, litSb, cos, sin);
        const tone = vertices[at + 7] as number;
        const material = Math.floor(tone + 0.001);
        resolveSurface(material, tone - material, identity, albedo, gloss, glow, surface);
        if (lamps) {
          hullPart(material, tone - material, identity, surface);
        }
        if (material === MESH_MATERIAL.beacon) {
          const side = vertices[at + 1] as number;
          const strobe = beaconStrobe(frame.time, beaconPhase(side));
          const color = beaconColor(side);
          surface.emissive[0] *= strobe * color[0];
          surface.emissive[1] *= strobe * color[1];
          surface.emissive[2] *= strobe * color[2];
        } else if (material === MESH_MATERIAL.cargo) {
          fillCargoCell(tone - material, cargo, cargoLamp, surface);
        }
        if (lamps) {
          this.lightHullFacet(
            lamps,
            material,
            vertices,
            at,
            d,
            o,
            sb,
            surface,
            flash,
            rim,
            cos,
            sin
          );
        } else {
          this.lightFacet(surface, flash, rim);
        }
        this.fillShaded(ctx, frame, x, y, scale, surface, alpha, lamps !== null);
      }
      // The painted plating rolls and turns with the hull; a deploying one has no plating to paint yet.
      if (lamps && spread === 0) {
        const decal = hullDecal(entry, vertices);
        const side = 2 * SHIP_DETAIL_REACH;
        const half = decal.height / 2;
        for (const flank of [-1, 1] as const) {
          // Each flank is squeezed as `bankVertex` squeezes it, taken half way out.
          corner0[0] = 0;
          corner0[1] = (flank * side) / 4;
          corner0[2] = 0;
          bankVertex(corner0, cb, sb, 1, 0);
          const across = corner0[1] / ((flank * side) / 4);
          ctx.save();
          ctx.transform(
            cos * scale,
            sin * scale,
            -sin * across * scale,
            cos * across * scale,
            x,
            y
          );
          ctx.globalAlpha = alpha;
          const top = flank < 0 ? 0 : half;
          ctx.drawImage(
            decal,
            0,
            top,
            decal.width,
            half,
            -side / 2,
            flank < 0 ? -side / 2 : 0,
            side,
            side / 2
          );
          ctx.restore();
        }
      }
    }
  }

  /** Light the facet in `corner0..2` as crew plating, into `shaded`. */
  private lightHullFacet(
    lamps: ShipLamps,
    material: number,
    vertices: Float32Array,
    at: number,
    row: Float32Array,
    o: number,
    sinBank: number,
    look: ResolvedSurface,
    flash: number,
    rim: number,
    cos: number,
    sin: number
  ): void {
    vividPaint(look.base);
    if (isCrewPaint(material)) {
      for (const c of [0, 1, 2] as const) {
        look.base[c] *= SHIP_LIGHT.enamelDepth;
      }
    }
    const mx = facetMiddle(vertices, at, 0);
    const my = facetMiddle(vertices, at, 1);
    const intact =
      1 -
      SCORCH_DEPTH *
        hullScorch(mx, my, row[o + MESH_DAMAGE] as number, row[o + MESH_WOUND] as number);
    for (const c of [0, 1, 2] as const) {
      look.base[c] *= intact;
    }
    const near = lampLight(lamps.bells, mx, my);
    if (material === MESH_MATERIAL.metal) {
      heatStain(look.base, near);
    }
    if (material === MESH_MATERIAL.glass) {
      const [seatX, seatY, reach] = lamps.seat;
      // The pane of sky lies on the faces turned toward the key, with a hard edge.
      const sky = normal[0] * KEY_LIGHT[0] + normal[1] * KEY_LIGHT[1] > 0.12 ? 1 : 0;
      const lamp = CABIN.gain * lampLight([[seatX, seatY, reach]], mx, my);
      for (const c of [0, 1, 2] as const) {
        look.base[c] = SHIP_LIGHT.glass[c];
        look.emissive[c] += CABIN.lamp[c] * lamp + SHIP_LIGHT.sky[c] * SKY_SHARE * sky;
      }
    }
    const struck = row[o + MESH_STRUCK] as number;
    shadeHullFacet(
      {
        normal: [normal[0], normal[1], normal[2]],
        base: look.base,
        emissive: look.emissive,
        material,
        axis: [cos, sin],
        blow: blowShare(
          (corner0[0] + corner1[0] + corner2[0]) / 3,
          (corner0[1] + corner1[1] + corner2[1]) / 3,
          Math.cos(struck),
          Math.sin(struck),
          normal[0],
          normal[1]
        ),
        edge: rim > 0 ? (corner0[3] + corner1[3] + corner2[3]) / 3 : 0,
        exposure: rollExposure(
          my,
          sinBank,
          (corner0[0] + corner1[0] + corner2[0]) / 3,
          (corner0[1] + corner1[1] + corner2[1]) / 3
        ),
        bells: near * Math.sqrt(row[o + MESH_ENGINE] as number),
        heat: Math.max(0, ((row[o + 14] as number) - ENGINE_IDLE_GLOW) / (1 - ENGINE_IDLE_GLOW)),
        guns: lampLight(lamps.guns, mx, my) * (row[o + MESH_MUZZLE] as number),
        flame: identity,
        flash,
      },
      shaded
    );
  }

  /** Light the facet in `corner0..2` facing `normal` as anything but crew plating, into `shaded`. */
  private lightFacet(look: ResolvedSurface, flash: number, rim: number): void {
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
  }

  /** Fill the facet in `corner0..2` with the light in `shaded` and what the bursts round it throw. */
  private fillShaded(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    x: number,
    y: number,
    scale: number,
    look: ResolvedSurface,
    alpha: number,
    crewHull: boolean
  ): void {
    if (frame.burstLightCount > 0) {
      const share = crewHull ? SHIP_LIGHT.burstBase : 1;
      const wash = crewHull ? SHIP_LIGHT.burstWash : 0.12;
      const lean = crewHull ? SHIP_LIGHT.burstLean / 3 : 0;
      const towardX = normal[0] + (corner0[0] + corner1[0] + corner2[0]) * lean;
      const towardY = normal[1] + (corner0[1] + corner1[1] + corner2[1]) * lean;
      const length = Math.hypot(towardX, towardY, normal[2]) || 1;
      burstLightOn(
        frame.burstLights,
        frame.burstLightCount,
        x + (corner0[0] + corner1[0] + corner2[0]) * scale * (1 / 3),
        y + (corner0[1] + corner1[1] + corner2[1]) * scale * (1 / 3),
        towardX / length,
        towardY / length,
        normal[2] / length,
        burst
      );
      for (let c = 0; c < 3; c++) {
        shaded[c] =
          (shaded[c] as number) + (burst[c] as number) * ((look.base[c] as number) * share + wash);
      }
    }
    const style = colorStyle(shaded[0] * alpha, shaded[1] * alpha, shaded[2] * alpha, alpha);
    ctx.fillStyle = style;
    ctx.strokeStyle = style;
    this.traceFacet(ctx, x, y, scale);
    ctx.fill();
    // A hairline in the same color closes antialiasing seams between facets.
    ctx.stroke();
  }

  /** Dust hangs low, under every body; everything else a burst throws flies over them. */
  private paintParticles(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    pixel: number,
    layer: 'dust' | 'effects'
  ): void {
    const ring = frame.particles;
    const d = ring.data;
    const time = frame.time;
    for (let i = ring.tail; i !== ring.head; i = (i + 1) % ring.capacity) {
      const o = i * PARTICLE_FLOATS;
      const t0 = d[o + 4] as number;
      const life = d[o + 5] as number;
      const age = time - t0;
      if ((d[o + 12] === PARTICLE_KIND.dust) !== (layer === 'dust')) {
        continue;
      }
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
        paintPuff(ctx, x, y, size, pixel, [r, g, b, a * fade * Math.min(1, progress / 0.12) * 0.8]);
        continue;
      }
      if (kind === PARTICLE_KIND.dust) {
        ctx.globalCompositeOperation = 'source-over';
        const fray = Math.max(0, progress - DUST_LOOK.frayFrom) / (1 - DUST_LOOK.frayFrom);
        const alpha = a * Math.min(1, progress / 0.04) * (1 - fray) * 0.8;
        const cooling = Math.max(0, 1 - progress / DUST_LOOK.coolBy) ** 2 * DUST_LOOK.glow * 0.85;
        const far = DUST_LOOK.far + cooling;
        const near = DUST_LOOK.key * 0.8 + cooling;
        const span = size * (1 - 0.35 * fray);
        paintPuff(ctx, x, y, span, pixel, [r * far, g * far, b * far, alpha]);
        paintPuff(
          ctx,
          x + KEY_LIGHT[0] * span * 0.3,
          y + KEY_LIGHT[1] * span * 0.3,
          span * 0.7,
          pixel,
          [r * near, g * near, b * near, alpha * 0.8]
        );
        continue;
      }
      ctx.globalCompositeOperation = 'lighter';
      if (kind === PARTICLE_KIND.spark) {
        const decay = Math.exp(-drag * age);
        let dx = vx * decay;
        let dy = vy * decay;
        const launch = Math.hypot(vx, vy);
        if (curl !== 0 && launch > 1e-3) {
          const swing = particleSwingAt(curl, d[o + 15] as number, age, d[o + 5] as number);
          dx += (-vy / launch) * swing;
          dy += (vx / launch) * swing;
        }
        // A comet: broad at the head, a point at the end of its tail.
        const sx = dx * SPARK_STRETCH;
        const sy = dy * SPARK_STRETCH;
        const reach = Math.hypot(sx, sy) || 1;
        const px = (-sy / reach) * size * 0.5;
        const py = (sx / reach) * size * 0.5;
        ctx.fillStyle = colorStyle(r, g, b, a * fade);
        ctx.beginPath();
        ctx.moveTo(x + sx + px, y + sy + py);
        ctx.lineTo(x - sx, y - sy);
        ctx.lineTo(x + sx - px, y + sy - py);
        ctx.fill();
      } else if (kind === PARTICLE_KIND.ring) {
        ctx.lineWidth = Math.max(pixel, size * 0.12);
        ctx.strokeStyle = colorStyle(r, g, b, a * fade * fade);
        ctx.beginPath();
        ctx.arc(x, y, size * 0.85, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const heat = kind === PARTICLE_KIND.fire ? 1 + (1 - Math.min(1, progress / 0.3)) * 1.2 : 1;
        paintPuff(ctx, x, y, size * 0.8, pixel, [r * heat, g * heat, b * heat, a * fade]);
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

/** Puffs under this radius in device pixels are plain dots: too small to show a soft edge. */
const SOFT_PUFF_PIXELS = 4;

/** A round puff, thick in the middle and gone at its edge. */
function paintPuff(
  ctx: SceneCanvasContext,
  x: number,
  y: number,
  size: number,
  pixel: number,
  [r, g, b, a]: readonly [number, number, number, number]
): void {
  if (size < SOFT_PUFF_PIXELS * pixel) {
    ctx.fillStyle = colorStyle(r, g, b, a * 0.8);
  } else {
    const soft = ctx.createRadialGradient(x, y, 0, x, y, size);
    soft.addColorStop(0, colorStyle(r, g, b, a));
    soft.addColorStop(0.35, colorStyle(r, g, b, a * 0.7));
    soft.addColorStop(1, colorStyle(r, g, b, 0));
    ctx.fillStyle = soft;
  }
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fill();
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

/** The middle of the atlas triangle starting at float `at`, along one model axis. */
function facetMiddle(vertices: Float32Array, at: number, axis: 0 | 1): number {
  const step = MESH_FLOATS_PER_VERTEX;
  return (
    ((vertices[at + axis] as number) +
      (vertices[at + step + axis] as number) +
      (vertices[at + 2 * step + axis] as number)) /
    3
  );
}
