/**
 * The hangar stage's Canvas 2D twin, for browsers without WebGL2 and for the
 * compare cards: `HeroRaster` lights the same meshes with the same expressions
 * at a pixel budget the machine can hold, and the canvas scales the picture up
 * and lays the stage's additive light over it. The deck's mirror image is the
 * one thing only the WebGL2 renderer draws.
 */

import type { Rgb } from '../scene/shading';
import { CanvasHangarFire } from './canvasHangarFire';
import type { StageSet } from './glHangarRenderer';
import type { HangarLook } from './hangarFloor';
import type { StagePart } from './hangarModel';
import { type HangarFrame, projectWorldPoint, type StageGlow } from './hangarStage';
import { HERO_LIGHT, OPEN_MOOD } from './hero/heroLight';
import { HeroRaster, type RasterPose } from './hero/heroRaster';
import type { HeroShape } from './hero/heroShape';
import { type OcclusionGrid, occlusionGrid } from './hero/occlusion';
import type { Vec3 } from './hero/solid';

/** Pixels lit per frame, and the time one may take before the budget shrinks. */
const BUDGET = { least: 60_000, most: 420_000, start: 160_000, frameMs: 110 } as const;

const ORIGIN: Vec3 = [0, 0, 0];
const STILL: Readonly<RasterPose> = {
  model: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
  highlight: 0,
  flash: 0,
  out: 1,
};

function rgba(color: Readonly<Rgb>, alpha: number): string {
  return `rgba(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)},${Math.max(0, Math.min(1, alpha))})`;
}

/** An offscreen picture the rasterizer fills. */
class Plate {
  private readonly ctx: OffscreenCanvasRenderingContext2D;
  private image: ImageData | null = null;

  constructor() {
    const ctx = new OffscreenCanvas(1, 1).getContext('2d');
    if (!ctx) {
      throw new Error('The hangar twin needs a 2D canvas');
    }
    this.ctx = ctx;
  }

  pixels(width: number, height: number): Uint8ClampedArray {
    if (this.image?.width !== width || this.image.height !== height) {
      this.ctx.canvas.width = width;
      this.ctx.canvas.height = height;
      this.image = this.ctx.createImageData(width, height);
    }
    return this.image.data;
  }

  finish(): OffscreenCanvas {
    if (this.image) {
      this.ctx.putImageData(this.image, 0, 0);
    }
    return this.ctx.canvas;
  }
}

/** A card's picture is small and stands on no lit deck, so it takes more of the bay's fill and rim. */
const CARD_LIGHT = { fill: 2.1, rim: 1.5 } as const;

export class CanvasHangarRenderer {
  private readonly raster = new HeroRaster();
  private readonly plate = new Plate();
  private readonly bayPlate = new Plate();
  private bayFor = '';
  private set: StageSet | null = null;
  private pedestalGrid: OcclusionGrid | null = null;
  private parts: readonly StagePart[] = [];
  private whole: OcclusionGrid | null = null;
  private budget: number = BUDGET.start;
  private readonly a = { x: 0, y: 0, depth: 0 };
  private readonly b = { x: 0, y: 0, depth: 0 };

  private readonly fire: CanvasHangarFire;

  constructor(
    private readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    private look: HangarLook
  ) {
    this.fire = new CanvasHangarFire(ctx);
  }

  setLook(look: HangarLook): void {
    this.look = look;
  }

  setStage(set: StageSet): void {
    if (this.set?.pedestal !== set.pedestal) {
      this.pedestalGrid = occlusionGrid([set.pedestal]);
    }
    this.set = set;
    this.bayFor = '';
  }

  setParts(parts: readonly StagePart[], whole: OcclusionGrid): void {
    this.parts = parts;
    this.whole = whole;
  }

  draw(frame: HangarFrame, dpr: number, spacing: number): void {
    const { view } = frame;
    const canvas = this.ctx.canvas;
    const width = Math.max(1, Math.round(view.width * dpr));
    const height = Math.max(1, Math.round(view.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const scale = Math.min(1, Math.sqrt(this.budget / (width * height)));
    const started = performance.now();
    this.paint(frame, spacing, Math.ceil(width * scale), Math.ceil(height * scale));
    const took = performance.now() - started;
    this.budget = Math.max(
      BUDGET.least,
      Math.min(BUDGET.most, this.budget * Math.max(0.7, Math.min(1.08, BUDGET.frameMs / took)))
    );
  }

  /** Draw once at `quality` lit pixels per canvas pixel each way: the compare cards. */
  still(frame: HangarFrame, quality: number): void {
    const { view } = frame;
    const canvas = this.ctx.canvas;
    canvas.width = view.width;
    canvas.height = view.height;
    const { mood } = frame;
    const lit = { ...mood, fill: mood.fill * CARD_LIGHT.fill, rim: mood.rim * CARD_LIGHT.rim };
    this.paint({ ...frame, mood: lit }, 1, canvas.width * quality, canvas.height * quality);
  }

  private paint(frame: HangarFrame, spacing: number, width: number, height: number): void {
    const { view } = frame;
    const ctx = this.ctx;
    const [cy, sy] = [Math.cos(view.yaw), Math.sin(view.yaw)];
    const deck = { spacing, ringRadius: frame.ring.radius, ringStrength: frame.ring.strength };
    const shared = {
      key: frame.key,
      identity: this.look.identity,
      glow: frame.heat,
      deck,
      mood: frame.mood,
    };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.imageSmoothingQuality = 'high';
    const dpr = ctx.canvas.width / view.width;
    const blit = (picture: OffscreenCanvas) =>
      ctx.drawImage(
        picture,
        view.shakeX * dpr,
        view.shakeY * dpr,
        ctx.canvas.width,
        ctx.canvas.height
      );
    const parts: (HeroShape & { seam: Vec3; alone: OcclusionGrid | null })[] = [...this.parts];
    const poses: RasterPose[] = frame.poses.slice(0, parts.length);
    const casters = parts.length;
    if (this.set) {
      const camera = `${width}x${height}:${Array.from(view.viewProjection, (v) => v.toFixed(2)).join()}`;
      if (this.bayFor !== camera) {
        this.bayFor = camera;
        const pixels = this.bayPlate.pixels(width, height);
        this.raster.draw(
          {
            ...shared,
            parts: [{ ...this.set.bay, seam: ORIGIN, alone: null }],
            poses: [STILL],
            casters: 0,
            whole: null,
            view,
            mood: OPEN_MOOD,
            fog: true,
          },
          pixels,
          width,
          height
        );
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] === 0) {
            for (const c of [0, 1, 2] as const) {
              pixels[i + c] = HERO_LIGHT.fogColor[c] * 255;
            }
            pixels[i + 3] = 255;
          }
        }
      }
      blit(this.bayPlate.finish());
      ctx.fillStyle = `rgba(0, 0, 0, ${1 - frame.bay})`;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      const model = Float32Array.of(cy, sy, 0, 0, -sy, cy, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
      const names = this.set.names.filter((_, axis) => (frame.names[axis] as number) > 0.5);
      for (const shape of [this.set.pedestal, ...names]) {
        parts.push({ ...shape, seam: ORIGIN, alone: this.pedestalGrid });
        poses.push({ ...STILL, model });
      }
    }
    this.raster.draw(
      { ...shared, lamp: frame.lamp, parts, poses, casters, whole: this.whole, view, fog: false },
      this.plate.pixels(width, height),
      width,
      height
    );
    blit(this.plate.finish());
    ctx.setTransform(dpr, 0, 0, dpr, view.shakeX * dpr, view.shakeY * dpr);
    this.drawFires(frame, width);
    this.drawGlows(frame, width);
  }

  private drawFires(frame: HangarFrame, rasterWidth: number): void {
    const { view } = frame;
    const perCss = rasterWidth / view.width;
    for (const fire of frame.fires) {
      const other = fire.kind === 'plume' ? fire.b : fire.from;
      const { a, b } = this;
      if (!projectWorldPoint(view, ...fire.a, a) || !projectWorldPoint(view, ...other, b)) {
        continue;
      }
      // A plume is hidden by what stands before its flame, not by the bell round its root.
      const share = fire.kind === 'plume' ? 0.3 : 0;
      const [x, y] = [a.x + (b.x - a.x) * share, a.y + (b.y - a.y) * share];
      const depth = a.depth + (b.depth - a.depth) * share;
      if (this.raster.depthAt(x * perCss, y * perCss, rasterWidth) < depth - 0.03) {
        continue;
      }
      if (fire.kind === 'plume') {
        this.fire.plume(fire, a, b, view.focalPx);
      } else {
        this.fire.smoke(fire, a, b, view.focalPx);
      }
    }
  }

  private drawGlows(frame: HangarFrame, rasterWidth: number): void {
    const ctx = this.ctx;
    const { view } = frame;
    const perCss = rasterWidth / view.width;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < frame.glowCount; i++) {
      const glow = frame.glows[i] as StageGlow;
      if (
        !projectWorldPoint(view, glow.a[0], glow.a[1], glow.a[2], this.a) ||
        !projectWorldPoint(view, glow.b[0], glow.b[1], glow.b[2], this.b)
      ) {
        continue;
      }
      const { x, y, depth } = this.b;
      if (this.raster.depthAt(x * perCss, y * perCss, rasterWidth) < depth - 0.03) {
        continue;
      }
      const radius = Math.max(1, (glow.radius * view.focalPx) / ((this.a.depth + depth) / 2));
      if (Math.hypot(x - this.a.x, y - this.a.y) < radius * 0.5) {
        const reach = radius * 1.6;
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, reach);
        gradient.addColorStop(0, rgba(glow.color, glow.intensity));
        gradient.addColorStop(0.45, rgba(glow.color, glow.intensity * 0.35));
        gradient.addColorStop(1, rgba(glow.color, 0));
        ctx.fillStyle = gradient;
        ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
        continue;
      }
      // A streak: a soft wide stroke under a bright core.
      ctx.beginPath();
      ctx.moveTo(this.a.x, this.a.y);
      ctx.lineTo(x, y);
      ctx.strokeStyle = rgba(glow.color, glow.intensity * 0.3);
      ctx.lineWidth = radius * 2.4;
      ctx.stroke();
      ctx.strokeStyle = rgba(glow.color, glow.intensity);
      ctx.lineWidth = Math.max(1, radius * 0.9);
      ctx.stroke();
    }
    ctx.restore();
  }
}
