/**
 * The Canvas 2D twin of the WebGL2 world renderer. It paints the same
 * `SceneFrame` rows with the same shading functions, facet by facet, so a
 * browser without WebGL2, a lost GL context and the Node (Cairo) Wiki media
 * recorder all show the same lit scene. It is deterministic: it reads no clock
 * and no random source beyond the frame it is given.
 */

import { BURST_LIGHT_ROW, burstLightOn } from './burstLights';
import { CanvasHulls } from './canvasHulls';
import { CanvasRocks } from './canvasRocks';
import { colorStyle, lineLight, type SceneCanvasContext } from './canvasStyle';
import { FIREBALL_PICTURE, fireballPose, paintFireball } from './fireballs';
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
  farCalmAt,
  floorLightAt,
  inkKeyShade,
  keptInk,
  levelSpacing,
  litInk,
  lockedInk,
  type RailLight,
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
import { LightStrokes } from './lightStrokes';
import { meshAtlas } from './meshes';
import { MESH_FLOATS_PER_VERTEX } from './meshGeometry';
import { placeVertex, turnVertex } from './meshPlacement';
import {
  cinderHeat,
  cinderStreak,
  cinderSwerve,
  glintWink,
  HULL_MASK,
  PARTICLE_FLOATS,
  PARTICLE_KIND,
  particleCurlAt,
  particleLiesLow,
  particlePositionAt,
  particleSizeAt,
  particleSwingAt,
  SPARK_STRETCH,
} from './particles';
import { PUFF_ACROSS, PUFF_DOWN, PUFF_PICTURE, PUFF_STAGES, paintPuffPicture } from './puffs';
import { ROLY_CURLS, ROLY_CURLS_TURNED, ROLY_MESHES } from './rolyPolyMesh';
import {
  LINE_GLOW_ALPHA,
  LINE_ROW,
  MESH_ROW,
  RIBBON_LOOK,
  RIBBON_SEGMENT_VERTICES,
  RIBBON_VERTEX,
  type SceneFrame,
  SURGE_ROW,
} from './sceneFrame';
import {
  addShellRim,
  type ResolvedSurface,
  type Rgb,
  resolveSurface,
  SHADING,
  SHADOW_DIRECTION,
  shadeFacet,
  VIGNETTE_BODY_SHARE,
} from './shading';

const VOID_STYLE = '#000011';
const corner0: [number, number, number, number] = [0, 0, 0, 0];
/** Gaussian falloff exp(-(d/glow)^2) sampled at stops out to 1.6 glow radii. */
const GLOW_FALLOFF = [0, 0.25, 0.5, 0.75, 1].map(
  (at) => [at, Math.exp(-((at * 1.6) ** 2))] as const
);

const corner1: [number, number, number, number] = [0, 0, 0, 0];
const corner2: [number, number, number, number] = [0, 0, 0, 0];
const surface: ResolvedSurface = { base: [0, 0, 0], gloss: 0, emissive: [0, 0, 0], shine: 0 };
const shaded: Rgb = [0, 0, 0];
const burst: Rgb = [0, 0, 0];
const identity: Rgb = [0, 0, 0];
const normal: [number, number, number, number] = [0, 0, 0, 0];
const point = { x: 0, y: 0 };
const ink: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
const railLit: RailLight = { light: 0, danger: 0 };
const lit: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
const dust: DustStar = { x: 0, y: 0, radius: 0, brightness: 0, warm: false };
const floorSample: FloorLightSample = {
  gain: 0,
  tint: [0, 0, 0],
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
/** The locked rail's glow, as this many strokes one inside the next, so it falls off without an edge. */
const LOCK_GLOW_RINGS = 6;
/** The twin gathers the surge's light into a picture this many CSS pixels to a pixel. */
const SURGE_CSS = 4;
/** Only swells at least this wide (world units) light the ink: a wake's many narrow ones light the ground alone. */
const SURGE_INK_RADIUS = 60;
/**
 * The share of a light thrown over the ground that the twin lays on it. The GL composite holds each
 * light to what the dark ground under it can show; the twin adds light flat, so it lays on less.
 */
const GROUND_SHOWS = 0.4;
/** How much of the surge's light lands on ordinary lit ground, faces turned to it and away averaged. */
const SURGE_GROUND = (FLOOR_SURGE.ground + FLOOR_SURGE.relief * 0.1) * 0.5 * GROUND_SHOWS;
/** The twin works out each headlight beam at this many points along it, and half as many across. */
const HEADLIGHT_POINTS = 96;
const beamSample = { light: 0, shade: 0 };
const surgeLight: Rgb = [0, 0, 0];
const railColor: Rgb = [0, 0, 0];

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
    const fromLight = rows[o + 10] as number;
    const strength = fromLight + ((rows[o + 11] as number) - fromLight) * t;
    const hue = Math.max(rows[o + 4] as number, rows[o + 5] as number, rows[o + 6] as number);
    const light = Math.exp(-square) * strength * hue;
    if (light > most) {
      most = light;
      out[0] = (rows[o + 4] as number) / hue;
      out[1] = (rows[o + 5] as number) / hue;
      out[2] = (rows[o + 6] as number) / hue;
    }
  }
  return most;
}

/** Whether the lines at `a` and `b` differ only in where they lie. */
function sameLineLook(rows: Float32Array, a: number, b: number): boolean {
  for (let lane = 4; lane < LINE_ROW; lane++) {
    if (rows[a + lane] !== rows[b + lane]) {
      return false;
    }
  }
  return true;
}

/** Solid lines thinner than this in device pixels are drawn one pixel wide, which costs a tenth as much. */
const HAIR_PIXELS = 1.5;
/** Under this width a solid line ends square: its round ends would not show, but cost more than it does. */
const SQUARE_PIXELS = 3;

const segmentRelief: ReliefSample = { height: 0, slopeX: 0, slopeY: 0, cavity: 0 };
const segmentNormal: ReliefNormal = [0, 0, 1];

export class CanvasSceneRenderer {
  /** The shaded relief of each patch as a picture, one pixel per sample. */
  private readonly floorPictures = new WeakMap<ShadedRelief, HTMLCanvasElement>();
  private readonly puffPictures = new Map<string, HTMLCanvasElement>();
  private readonly blastPictures = new Map<string, HTMLCanvasElement>();
  private readonly animalPictures = new Map<number, HTMLCanvasElement>();
  private blastScratch: HTMLCanvasElement | null = null;
  private blastFilm: CanvasImageSource | null = null;

  /** The surge's light, gathered at low resolution so overlapping swells never stack. */
  private surgePicture: HTMLCanvasElement | null = null;
  private headlightPicture: HTMLCanvasElement | null = null;

  constructor(
    private readonly createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')
  ) {
    this.hulls = new CanvasHulls(createCanvas);
  }

  private readonly rocks = new CanvasRocks();
  private readonly hulls: CanvasHulls;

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
      this.hulls.paintPools(ctx, frame);
      this.paintShadows(ctx, frame);
      this.paintParticles(ctx, frame, pixel, 'dust');
      this.paintVignette(ctx, frame, VIGNETTE_BODY_SHARE);
      // Ribbons sit at effect height, where the GL depth test puts them: over what stands on the
      // floor (a hearth, Town Square's deck) and under every body that flies.
      this.paintMeshes(ctx, frame, pixel, true);
      this.paintRibbons(ctx, frame);
      this.rocks.paint(ctx, frame, pixel);
      this.paintMeshes(ctx, frame, pixel, false);
      this.paintLines(ctx, frame.lines, frame.lineCount, pixel);
      this.paintParticles(ctx, frame, pixel, 'effects');
      // The crew's ships are laid over the finished scene, as the GL tiles are.
      this.hulls.paint(ctx, frame, pixel);
      this.paintVignette(ctx, frame, 1 - VIGNETTE_BODY_SHARE);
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
    const view = frame.view;
    const { cell } = STAR_DUST;
    const halfWidth = view.width / (2 * view.zoom);
    const halfHeight = view.height / (2 * view.zoom);
    const cssWorld = 1 / view.zoom;
    const devicePixel = 1 / scale;
    const shiftX = dustShift(view.centerX);
    const shiftY = dustShift(view.centerY);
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
        // Sub-pixel stars keep their light as coverage, like the GL core.
        const coverage = Math.min(1, (dust.radius * 2 * cssWorld) / devicePixel);
        const x = dust.x + shiftX;
        const y = dust.y + shiftY;
        ctx.fillStyle = colorStyle(r, g, b, Math.min(1, dust.brightness * coverage));
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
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
      const strength =
        (rows[o + 3] as number) * (rows[o + 9] as number) * FLOOR_LIGHT.groundGlow * GROUND_SHOWS;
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
      const fromLight = rows[o + 10] as number;
      const toLight = rows[o + 11] as number;
      const most = Math.max(fromLight, toLight);
      if (most <= 0) {
        continue;
      }
      const glow = field.createRadialGradient(0, 0, 0, 0, 0, reach);
      for (const [at, share] of GLOW_FALLOFF) {
        glow.addColorStop(
          at,
          colorStyle(
            (rows[o + 4] as number) * most * share * SURGE_GROUND,
            (rows[o + 5] as number) * most * share * SURGE_GROUND,
            (rows[o + 6] as number) * most * share * SURGE_GROUND
          )
        );
      }
      field.fillStyle = glow;
      // A ridge is a row of domes, near enough together at this resolution to read as one.
      const domes = Math.ceil(Math.hypot(runX, runY) / (reach * 0.4));
      for (let n = 0; n <= domes; n++) {
        const share = domes > 0 ? n / domes : 1;
        field.globalAlpha = (fromLight + (toLight - fromLight) * share) / most;
        field.setTransform(1, 0, 0, 1, x + runX * share, y + runY * share);
        field.fillRect(-reach, -reach, reach * 2, reach * 2);
      }
    }
    field.globalAlpha = 1;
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

  /** Every body presses the floor and its ink dark round it; where two meet they add up a little here. */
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
      const depth = rows[o + 8] as number;
      const shadow = ctx.createRadialGradient(x, y, 0, x, y, radius);
      for (const [at, share] of GROUND_FALLOFF) {
        // (1 - d²/R²)² is the square root of the ground falloff.
        shadow.addColorStop(at, `rgba(0,0,0,${(depth * Math.sqrt(share)).toFixed(3)})`);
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
    // The rail itself is stroked over again in its own light (`paintContourLock`).
    const kept = 1 - CONTOUR_LOCK_LOOK.hush.ink * frame.contourFocus.hush;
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
        let crowd = 1;
        if (frame.floor) {
          reliefNormal(reliefAt(frame.floor, x, y, segmentRelief), segmentNormal);
          crowd = keptInk(layer.index, levelSpacing(segmentRelief) / widthScale);
          if (crowd < 0.02) {
            continue;
          }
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
        lightInk.alpha *= kept * crowd * farCalmAt(frame.calm, x, y);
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
    let runDanger = 0;
    const strokeRun = () => {
      const first = run[0];
      if (first === undefined) {
        return;
      }
      const lock = runLight / LOCK_STEPS;
      const danger = runDanger / LOCK_STEPS;
      for (let c = 0; c < 3; c++) {
        const own = focus.color[c] as number;
        railColor[c] = own + ((CONTOUR_LOCK_LOOK.block.color[c] as number) - own) * danger;
      }
      lockedInk(ink, lock, railColor, danger, lit);
      const [r, g, b] = lit.color;
      const glowGain = 1 + (CONTOUR_LOCK_LOOK.glowGain - 1) * Math.min(1, lock);
      ctx.beginPath();
      ctx.moveTo(first.ax, first.ay);
      for (const segment of run) {
        ctx.lineTo(segment.bx, segment.by);
      }
      const glow = (lit.alpha * CONTOUR_INK.glowAlpha * glowGain * 0.9) / LOCK_GLOW_RINGS;
      // As in the GL shader, the halo keeps the rail's color however white its core burns.
      const held = Math.max(danger, Math.min(1, lock));
      ctx.strokeStyle = colorStyle(
        r + ((railColor[0] as number) - r) * held,
        g + ((railColor[1] as number) - g) * held,
        b + ((railColor[2] as number) - b) * held,
        glow
      );
      for (let ring = 1; ring <= LOCK_GLOW_RINGS; ring++) {
        const across = lit.halfWidth + (lit.glow * 0.8 * ring) / LOCK_GLOW_RINGS;
        ctx.lineWidth = Math.max(across * 2 * widthScale, pixel);
        ctx.stroke();
      }
      ctx.lineWidth = Math.max(lit.halfWidth * 2 * widthScale, pixel);
      ctx.strokeStyle = colorStyle(r, g, b, lit.alpha);
      ctx.stroke();
      run = [];
    };
    for (const segment of target.segments) {
      const middle =
        segment.along + Math.hypot(segment.bx - segment.ax, segment.by - segment.ay) / 2;
      const ridden = segment.rail === focus.rail;
      if (ridden) {
        railLight(focus, middle, railLit);
      }
      const danger = ridden ? Math.round(railLit.danger * LOCK_STEPS) : 0;
      const light = ridden ? Math.round(railLit.light * LOCK_STEPS) : 0;
      const last = run.at(-1);
      if (
        last !== undefined &&
        (light !== runLight || danger !== runDanger || last.bx !== segment.ax)
      ) {
        strokeRun();
      }
      if (light > 0) {
        runLight = light;
        runDanger = danger;
        run.push(segment);
      }
    }
    strokeRun();
  }

  /** Solid lines in a row with one look are stroked as one path: a herd's legs cost one stroke. */
  private paintLines(
    ctx: SceneCanvasContext,
    rows: Float32Array,
    count: number,
    pixel: number
  ): void {
    let joined = false;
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
      if (!joined) {
        ctx.beginPath();
      }
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx + (ax === bx && ay === by ? pixel * 0.01 : 0), by);
      const solid = glow <= 0 && alpha >= 1 && occlusion > 0.5;
      joined = solid && i + 1 < count && sameLineLook(rows, o, o + LINE_ROW);
      if (!joined) {
        const width = Math.max(halfWidth * 2, pixel);
        const hair = solid && width < HAIR_PIXELS * pixel;
        // A hair keeps the light of its true width.
        const gain = hair ? width / pixel : 1;
        ctx.globalCompositeOperation = occlusion > 0.5 ? 'source-over' : 'lighter';
        ctx.lineWidth = hair ? pixel : width;
        ctx.lineCap = solid && width < SQUARE_PIXELS * pixel ? 'butt' : 'round';
        ctx.strokeStyle = colorStyle(r * gain, g * gain, b * gain, Math.min(1, alpha));
        ctx.stroke();
        ctx.lineCap = 'round';
      }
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
      this.ribbonQuad(ctx, d, ar, al, bl, br, 0.22 + 0.24 * heat);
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
    this.hulls.paintShadows(ctx, frame);
    for (let i = 0; i < frame.meshCount; i++) {
      const o = i * MESH_ROW;
      const d = frame.meshes;
      const scale = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const lift = d[o + 6] as number;
      const x = (d[o] as number) + sx * lift * scale;
      const y = (d[o + 1] as number) + sy * lift * scale;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const outline = silhouetteAt(d[o + 4] as number);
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

  /** The meshes that stand on the floor (`depthBias` below 0), or the ones that fly over it. */
  private paintMeshes(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    pixel: number,
    grounded: boolean
  ): void {
    const d = frame.meshes;
    ctx.lineWidth = pixel * 0.8;
    // Painter's order by draw height, like the GL depth test: lower bodies first.
    for (let i = 0; i < frame.meshCount; i++) {
      const o = i * MESH_ROW;
      if ((d[o + 7] as number) < 0 !== grounded) {
        continue;
      }
      const x = d[o] as number;
      const y = d[o + 1] as number;
      const scale = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const headings = animalHeadings(d[o + 4] as number);
      // A burst near an animal lights each of its faces apart, so it is painted anew.
      if (headings !== undefined && !this.burstReaches(frame, x, y, scale)) {
        const step = (Math.PI * 2) / headings;
        const turned = Math.round(angle / step);
        const heading = ((turned % headings) + headings) % headings;
        const picture = this.animalPicture(frame, o, heading, step, scale / pixel);
        const reach = scale * ANIMAL_PICTURE_REACH;
        if (headings === ANIMAL_HEADINGS.walking) {
          ctx.drawImage(picture, x - reach, y - reach, reach * 2, reach * 2);
        } else {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle - turned * step);
          ctx.drawImage(picture, -reach, -reach, reach * 2, reach * 2);
          ctx.restore();
        }
      } else {
        this.paintMesh(ctx, frame, o, x, y, scale, angle, frame.burstLightCount);
      }
    }
  }

  private burstReaches(frame: SceneFrame, x: number, y: number, radius: number): boolean {
    const rows = frame.burstLights;
    for (let o = 0; o < frame.burstLightCount * BURST_LIGHT_ROW; o += BURST_LIGHT_ROW) {
      const away = Math.hypot((rows[o] as number) - x, (rows[o + 1] as number) - y);
      if (away < (rows[o + 2] as number) + radius) {
        return true;
      }
    }
    return false;
  }

  /**
   * The roly-poly in row `o`, turned to `heading` steps of `step`, `radius` device pixels large. A herd
   * walks in a handful of poses and every animal wears one look, so each pose is painted once and
   * stamped after that.
   */
  private animalPicture(
    frame: SceneFrame,
    o: number,
    heading: number,
    step: number,
    radius: number
  ): HTMLCanvasElement {
    const size = Math.ceil((radius * ANIMAL_PICTURE_REACH * 2) / ANIMAL_PICTURE_STEP);
    const key = ((frame.meshes[o + 4] as number) * ANIMAL_HEADINGS.walking + heading) * 1024 + size;
    const kept = this.animalPictures.get(key);
    if (kept) {
      return kept;
    }
    const picture = this.createCanvas();
    picture.width = size * ANIMAL_PICTURE_STEP;
    picture.height = picture.width;
    const paint = picture.getContext('2d');
    if (!paint) {
      throw new Error('No 2D context for a roly-poly picture');
    }
    const scale = picture.width / (2 * ANIMAL_PICTURE_REACH);
    paint.setTransform(scale, 0, 0, scale, picture.width / 2, picture.width / 2);
    paint.lineJoin = 'round';
    paint.lineWidth = 0.8 / scale;
    this.paintMesh(paint, frame, o, 0, 0, 1, heading * step, 0);
    for (const oldest of this.animalPictures.keys()) {
      if (this.animalPictures.size < ANIMAL_PICTURES_KEPT) {
        break;
      }
      this.animalPictures.delete(oldest);
    }
    this.animalPictures.set(key, picture);
    return picture;
  }

  /** Paint the mesh in row `o` face by face, here and this large, under the first `bursts` lights. */
  private paintMesh(
    ctx: SceneCanvasContext,
    frame: SceneFrame,
    o: number,
    x: number,
    y: number,
    scale: number,
    angle: number,
    bursts: number
  ): void {
    const vertices = meshAtlas().vertices;
    const d = frame.meshes;
    const base = d[o + 4] as number;
    const count = d[o + 5] as number;
    identity[0] = d[o + 8] as number;
    identity[1] = d[o + 9] as number;
    identity[2] = d[o + 10] as number;
    const gloss = d[o + 11] as number;
    const albedo = d[o + 12] as number;
    const flash = d[o + 13] as number;
    const glow = d[o + 14] as number;
    const alpha = d[o + 15] as number;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (let v = 0; v < count; v += 3) {
      const at = (base + v) * MESH_FLOATS_PER_VERTEX;
      for (const [k, corner] of [corner0, corner1, corner2].entries()) {
        const from = at + k * MESH_FLOATS_PER_VERTEX;
        for (let lane = 0; lane < 4; lane++) {
          corner[lane as 0 | 1 | 2 | 3] = vertices[from + lane] as number;
        }
        turnVertex(corner, cos, sin);
      }
      normal[0] = vertices[at + 4] as number;
      normal[1] = vertices[at + 5] as number;
      normal[2] = vertices[at + 6] as number;
      turnVertex(normal, cos, sin);
      const tone = vertices[at + 7] as number;
      const material = Math.floor(tone + 0.001);
      resolveSurface(material, tone - material, identity, albedo, gloss, glow, surface);
      shadeFacet(
        {
          nx: normal[0],
          ny: normal[1],
          nz: normal[2],
          base: surface.base,
          gloss: surface.gloss,
          edge: (corner0[3] + corner1[3] + corner2[3]) / 3,
          flash,
          emissive: surface.emissive,
        },
        shaded
      );
      addShellRim(material, normal, identity, shaded);
      this.fillShaded(ctx, frame, x, y, scale, surface, alpha, bursts);
    }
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
    bursts: number
  ): void {
    if (bursts > 0) {
      burstLightOn(
        frame.burstLights,
        bursts,
        x + (corner0[0] + corner1[0] + corner2[0]) * scale * (1 / 3),
        y + (corner0[1] + corner1[1] + corner2[1]) * scale * (1 / 3),
        normal[0],
        normal[1],
        normal[2],
        burst
      );
      for (let c = 0; c < 3; c++) {
        shaded[c] =
          (shaded[c] as number) + (burst[c] as number) * ((look.base[c] as number) + look.shine);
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
      if (particleLiesLow(d[o + 12] as number) !== (layer === 'dust')) {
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
      const kind = d[o + 12] as number;
      const seed = d[o + 15] as number;
      const swerve = kind === PARTICLE_KIND.cinder ? cinderSwerve(seed, progress) : 0;
      if (swerve !== 0) {
        const fx = x - (d[o] as number);
        const fy = y - (d[o + 1] as number);
        x = (d[o] as number) + Math.cos(swerve) * fx - Math.sin(swerve) * fy;
        y = (d[o + 1] as number) + Math.cos(swerve) * fy + Math.sin(swerve) * fx;
      }
      const size = Math.max(
        pixel,
        particleSizeAt(d[o + 6] as number, d[o + 7] as number, progress)
      );
      const r = d[o + 8] as number;
      const g = d[o + 9] as number;
      const b = d[o + 10] as number;
      let a = d[o + 11] as number;
      if (
        (kind === PARTICLE_KIND.flash || kind === PARTICLE_KIND.ring) &&
        frame.ownHull.radius > 0 &&
        size > frame.ownHull.radius * HULL_MASK.wide
      ) {
        // WebGL leaves only the hull out of the glow; here the whole of a glow that covers it is dimmer.
        const { ownHull } = frame;
        const over = Math.hypot(x - ownHull.x, y - ownHull.y) < size;
        a *= over ? HULL_MASK.dim + 0.2 : 1;
      }
      const fade = 1 - progress;
      if (kind === PARTICLE_KIND.smoke) {
        ctx.globalCompositeOperation = 'source-over';
        paintPuff(ctx, x, y, size, pixel, [r, g, b, a * fade * Math.min(1, progress / 0.12) * 0.8]);
        continue;
      }
      if (kind === PARTICLE_KIND.fireball) {
        this.paintBlast(ctx, x, y, size, seed, progress, [r, g, b]);
        continue;
      }
      if (layer === 'dust') {
        const picture = this.puffPicture(
          Math.floor(((seed * 13) % 1) * PUFF_ACROSS * PUFF_DOWN),
          Math.min(PUFF_STAGES - 1, Math.floor(progress * PUFF_STAGES)),
          kind === PARTICLE_KIND.blaze ? 1 : 0,
          [r, g, b]
        );
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(1, a);
        ctx.drawImage(picture, x - size, y - size, size * 2, size * 2);
        ctx.globalAlpha = 1;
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
      } else if (kind === PARTICLE_KIND.cinder) {
        const reach = Math.exp(-drag * age) * SPARK_STRETCH * cinderStreak(seed);
        const cos = Math.cos(2 * swerve) * reach;
        const sin = Math.sin(2 * swerve) * reach;
        const heat = cinderHeat(progress);
        // Nothing glows over white here: a brighter color keeps its hue instead.
        const hue = 1 / Math.max(1, r, g, b);
        ctx.lineWidth = size * 0.65;
        ctx.strokeStyle = colorStyle(
          r * hue + (1.5 - r * hue) * heat,
          g * hue + (1.42 - g * hue) * heat,
          b * hue + (1.25 - b * hue) * heat,
          a * fade
        );
        ctx.beginPath();
        ctx.moveTo(x - vx * cos + vy * sin, y - vy * cos - vx * sin);
        ctx.lineTo(x + vx * cos - vy * sin, y + vy * cos + vx * sin);
        ctx.stroke();
      } else if (kind === PARTICLE_KIND.glint) {
        const wink = glintWink(seed, progress) * (1 - progress ** 2) * a;
        ctx.lineWidth = Math.max(pixel, size * 0.12);
        ctx.strokeStyle = colorStyle(r, g, b, wink);
        ctx.beginPath();
        ctx.moveTo(x - size * 0.7, y);
        ctx.lineTo(x + size * 0.7, y);
        ctx.moveTo(x, y - size * 0.7);
        ctx.lineTo(x, y + size * 0.7);
        ctx.stroke();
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

  /** The film every fireball is played from; until it comes a blast is only its sparks and pieces. */
  takeFireballs(film: CanvasImageSource): void {
    this.blastFilm = film;
  }

  /** The carved skin of rocks: until it comes they show plain faces. */
  takeRelief(texels: Uint8Array): void {
    this.rocks.takeRelief(texels);
  }

  /** A fireball `f` of the way through its life, reaching `size` at most; each frame it needs is painted once. */
  private paintBlast(
    ctx: SceneCanvasContext,
    x: number,
    y: number,
    size: number,
    seed: number,
    f: number,
    hue: readonly [number, number, number]
  ): void {
    if (!this.blastFilm) {
      return;
    }
    const pose = fireballPose(seed, f);
    const key = `${pose.key} ${hue.join(' ')}`;
    let picture = this.blastPictures.get(key);
    if (!picture) {
      picture = this.createCanvas();
      picture.width = FIREBALL_PICTURE;
      picture.height = FIREBALL_PICTURE;
      this.blastScratch ??= this.createCanvas();
      this.blastScratch.width = FIREBALL_PICTURE;
      this.blastScratch.height = FIREBALL_PICTURE;
      const scratch = this.blastScratch.getContext('2d', { willReadFrequently: true });
      const paint = picture.getContext('2d');
      if (!scratch || !paint) {
        return;
      }
      const image = paint.createImageData(FIREBALL_PICTURE, FIREBALL_PICTURE);
      paintFireball(this.blastFilm, image.data, scratch, pose, [...hue]);
      paint.putImageData(image, 0, 0);
      if (this.blastPictures.size >= BLAST_PICTURES_KEPT) {
        this.blastPictures.clear();
      }
      this.blastPictures.set(key, picture);
    }
    const reach = size * pose.reach;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.translate(x, y);
    ctx.rotate(pose.turn);
    ctx.drawImage(picture, -reach, -reach, reach * 2, reach * 2);
    ctx.restore();
  }

  /** One puff at one stage of its life, painted once for each color it comes in. */
  private puffPicture(
    puff: number,
    stage: number,
    burn: 0 | 1,
    color: readonly [number, number, number]
  ): HTMLCanvasElement {
    // Near colors share a picture: dust differs a little from puff to puff.
    const hue = color.map((c) => Math.round(c * PUFF_HUES) / PUFF_HUES) as [number, number, number];
    const key = `${puff} ${stage} ${burn} ${hue.join(' ')}`;
    const drawn = this.puffPictures.get(key);
    if (drawn) {
      return drawn;
    }
    const picture = this.createCanvas();
    picture.width = PUFF_PICTURE;
    picture.height = PUFF_PICTURE;
    const ctx = picture.getContext('2d');
    if (ctx) {
      const image = ctx.createImageData(PUFF_PICTURE, PUFF_PICTURE);
      paintPuffPicture(image.data, puff, stage, burn, hue);
      ctx.putImageData(image, 0, 0);
    }
    if (this.puffPictures.size >= PUFF_PICTURES_KEPT) {
      this.puffPictures.clear();
    }
    this.puffPictures.set(key, picture);
    return picture;
  }

  /**
   * `share` of the edge darkening over everything painted so far. The bodies are painted between
   * two of these, so they keep most of their light at the screen's edge.
   */
  private paintVignette(ctx: SceneCanvasContext, frame: SceneFrame, share: number): void {
    const { centerX, centerY, zoom } = frame.view;
    const width = frame.view.width / zoom;
    const height = frame.view.height / zoom;
    const radius = Math.hypot(width, height) / 2;
    const gradient = ctx.createRadialGradient(
      centerX,
      centerY,
      radius * 0.45,
      centerX,
      centerY,
      radius
    );
    gradient.addColorStop(0, colorStyle(0, 0, 0, 0));
    gradient.addColorStop(1, colorStyle(0, 0, 0, 0.45 * share));
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = gradient;
    ctx.fillRect(centerX - width / 2, centerY - height / 2, width, height);
  }
}

/** Steps of each channel of a puff's color, and how many painted puffs are kept (16 KB each). */
const PUFF_HUES = 12;
const PUFF_PICTURES_KEPT = 512;
/** How many painted frames of fireballs are kept (50 KB each): a few blasts' worth. */
const BLAST_PICTURES_KEPT = 160;

/**
 * Headings a roly-poly's picture is painted for. A walking one, the common sight, has so many that
 * it is laid down as it is, at half the cost; the others are turned the rest of the way.
 */
const ANIMAL_HEADINGS = { walking: 128, curled: 32 } as const;
/** Half the side of its picture in hit radii, and the steps of its side in pixels, so a zoom reuses it. */
const ANIMAL_PICTURE_REACH = 1.08;
const ANIMAL_PICTURE_STEP = 8;
/** Every walk and every step of a roll at every heading, and a herd's curls. */
const ANIMAL_PICTURES_KEPT = 1024;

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

let silhouettes: Map<number, Float32Array> | null = null;

/** The shadow outline of the mesh whose vertices start at `base`. */
function silhouetteAt(base: number): Float32Array {
  silhouettes ??= new Map(
    Object.values(meshAtlas().entries).map((mesh) => [mesh.base, mesh.silhouette])
  );
  const silhouette = silhouettes.get(base);
  if (!silhouette) {
    throw new Error(`No mesh starts at atlas vertex ${base}`);
  }
  return silhouette;
}

let headingsOf: Map<number, number> | null = null;

/** How many headings the roly-poly model at `base` is painted for; undefined for any other mesh. */
function animalHeadings(base: number): number | undefined {
  headingsOf ??= new Map(
    ROLY_MESHES.map((id) => [
      meshAtlas().entries[id].base,
      id === ROLY_CURLS[0] || id === ROLY_CURLS_TURNED[0]
        ? ANIMAL_HEADINGS.walking
        : ANIMAL_HEADINGS.curled,
    ])
  );
  return headingsOf.get(base);
}
