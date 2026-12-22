/**
 * Canvas 2D twin of the menu stage (art canon, "Menu stage in both backends").
 * The hero ships, their pads and the foundry are rasterized by the hangar's
 * software hero pass (`../hangar/hero/heroRaster.ts`) into plates a few hundred
 * pixels across and laid into the shot back to front with the rocks; the floor
 * is stroked in play's contour ink. The chosen ship is drawn on every frame, at
 * whatever resolution the machine keeps up with; what stands far off is kept
 * and redrawn now and then, as the camera drifts round it.
 */

import type { HeroMood } from '../hangar/hero/heroLight';
import type { HeroBody } from '../hangar/hero/heroPass';
import { HeroRaster } from '../hangar/hero/heroRaster';
import type { Vec3 } from '../hangar/hero/solid';
import { CONTOUR_INK, type ContourInkStyle } from '../scene/floorLook';
import { shadeRockFacet } from '../scene/rockLight';
import { type Rgb, tonemapShoulder } from '../scene/shading';
import { type Projected, projectPoint, type StageView } from './stageCamera';
import {
  CHANNELS,
  FLOOR_INK_FLOATS,
  floorInk,
  GRID_COLOR,
  GRID_WEIGHTS,
  type StageFloor,
  type StageGrids,
  stageRimEdge,
} from './stageFloor';
import { STAGE_FLOATS_PER_VERTEX } from './stageGeometry';
import { type StageModels, type StageShips, setBody, shipBody } from './stageModels';
import type { StageDecal, StageFrame, StageHero, StageRock, StageStreak } from './stageScene';
import { heroCamera, heroKey, heroModel, type StagePlace, toStage } from './stageSpace';

function channel(value: number): number {
  return Math.round(Math.min(1, Math.max(0, tonemapShoulder(value))) * 255);
}

function rgba(color: Readonly<Rgb>, alpha: number): string {
  return `rgba(${channel(color[0])},${channel(color[1])},${channel(color[2])},${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
}

interface Facet {
  depth: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  style: string;
}

/** Floor strokes are batched by quantized color and alpha, per line weight. */
const ALPHA_STEPS = 14;
const COLOR_STEPS = 12;

interface FloorBucket {
  readonly points: number[];
  readonly color: Rgb;
  alpha: number;
  halfWidth: number;
  glow: number;
}

/** Lit pixels of the chosen ship's plate: raised or lowered to keep a frame under `frameMs`. */
const BUDGET = { least: 26_000, most: 260_000, start: 90_000, frameMs: 46 } as const;
/** Lit pixels of a plate of something far off, and the frames it is kept for at most. */
const FAR_PIXELS = 34_000;
const FAR_KEPT = 14;
/** Farther than this (in hull radii) from its pad, a ship gets a plate of its own. */
const OFF_PAD = 0.8;

/** What one plate shows: a body in its own hero space, inside a box round `centre`. */
interface PlateSubject {
  readonly place: StagePlace;
  readonly body: HeroBody;
  /** How many of the body's parts cast the key's shadow. */
  readonly casters: number;
  readonly centre: Vec3;
  /** Half extents of the box, in hull radii. */
  readonly half: Vec3;
  readonly identity: Readonly<Rgb>;
  readonly glow: number;
  readonly mood: HeroMood;
  readonly deck: StageHero['deck'];
  readonly alpha: number;
}

/** A picture of one hero, and where on the stage it was taken. */
class Plate {
  readonly raster = new HeroRaster();
  private readonly ctx: CanvasRenderingContext2D;
  private image: ImageData | null = null;
  /** The picture's box in CSS pixels, relative to the subject's projected centre and its depth. */
  private box = { x: 0, y: 0, width: 0, height: 0, depth: 1 };
  private age = Number.POSITIVE_INFINITY;
  private anchor: readonly [number, number, number] = [0, 0, 0];
  private readonly p: Projected = { x: 0, y: 0, depth: 0 };

  constructor() {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) {
      throw new Error('The title twin needs a 2D canvas');
    }
    this.ctx = ctx;
  }

  /** Take the picture again, unless the last one is fresh enough. False when out of shot. */
  take(frame: StageFrame, subject: PlateSubject, pixels: number, keep: number): boolean {
    const { view } = frame;
    const { place, centre, half } = subject;
    const identity = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    this.anchor = toStage(place, identity, centre);
    const middle = projectPoint(view, ...this.anchor, this.p);
    if (middle.depth < 8) {
      return false;
    }
    const at = { x: middle.x, y: middle.y, depth: middle.depth };
    if (this.age < keep) {
      this.age += 1;
      return true;
    }
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const corner = toStage(place, identity, [
            centre[0] + sx * half[0],
            centre[1] + sy * half[1],
            centre[2] + sz * half[2],
          ]);
          const p = projectPoint(view, ...corner, this.p);
          if (p.depth > 4) {
            x0 = Math.min(x0, p.x);
            y0 = Math.min(y0, p.y);
            x1 = Math.max(x1, p.x);
            y1 = Math.max(y1, p.y);
          }
        }
      }
    }
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(view.width, x1);
    y1 = Math.min(view.height, y1);
    if (x1 - x0 < 2 || y1 - y0 < 2) {
      return false;
    }
    const [boxWidth, boxHeight] = [x1 - x0, y1 - y0];
    const scale = Math.min(2, Math.sqrt(pixels / (boxWidth * boxHeight)));
    const width = Math.max(1, Math.round(boxWidth * scale));
    const height = Math.max(1, Math.round(boxHeight * scale));
    if (this.image?.width !== width || this.image.height !== height) {
      this.ctx.canvas.width = width;
      this.ctx.canvas.height = height;
      this.image = this.ctx.createImageData(width, height);
    }
    const camera = heroCamera(view, frame.light, place, 1);
    // The same shot, cropped to the box.
    const crop = Float32Array.from(camera.viewProjection);
    const [ax, ay] = [view.width / boxWidth, view.height / boxHeight];
    const bx = (view.width - x0 - x1) / boxWidth;
    const by = (y0 + y1 - view.height) / boxHeight;
    for (let c = 0; c < 4; c++) {
      const w = crop[c * 4 + 3] as number;
      crop[c * 4] = (crop[c * 4] as number) * ax + bx * w;
      crop[c * 4 + 1] = (crop[c * 4 + 1] as number) * ay + by * w;
    }
    this.raster.draw(
      {
        ...subject,
        ...subject.body,
        view: {
          viewProjection: crop,
          toShade: camera.toShade,
          eye: camera.eye,
          width: boxWidth,
          height: boxHeight,
          focalPx: view.focalPx * place.scale,
        },
        key: heroKey(camera.toShade, centre, 1.3),
        fog: false,
      },
      this.image.data,
      width,
      height
    );
    this.ctx.putImageData(this.image, 0, 0);
    this.box = { x: x0 - at.x, y: y0 - at.y, width: boxWidth, height: boxHeight, depth: at.depth };
    this.age = 0;
    return true;
  }

  /** Lay the picture where its subject stands now. */
  paint(ctx: CanvasRenderingContext2D, view: StageView, alpha: number): void {
    const at = projectPoint(view, ...this.anchor, this.p);
    if (alpha <= 0.01 || at.depth < 8 || !this.image) {
      return;
    }
    const grown = this.box.depth / at.depth;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.drawImage(
      this.ctx.canvas,
      at.x + this.box.x * grown,
      at.y + this.box.y * grown,
      this.box.width * grown,
      this.box.height * grown
    );
    ctx.globalAlpha = 1;
  }

  /** The depth of what the picture shows at a CSS pixel, or Infinity where it is empty. */
  depthAt(view: StageView, x: number, y: number): number {
    const at = projectPoint(view, ...this.anchor, this.p);
    const u = (x - at.x - this.box.x) / this.box.width;
    const v = (y - at.y - this.box.y) / this.box.height;
    if (!this.image || u < 0 || v < 0 || u >= 1 || v >= 1) {
      return Infinity;
    }
    return this.raster.depthAt(u * this.image.width, v * this.image.height, this.image.width);
  }
}

export class CanvasStageRenderer {
  private readonly facets: Facet[] = [];
  private facetCount = 0;
  private readonly shaded: Rgb = [0, 0, 0];
  private readonly line: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
  private readonly lit: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
  private readonly p0: Projected = { x: 0, y: 0, depth: 0 };
  private readonly p1: Projected = { x: 0, y: 0, depth: 0 };
  private readonly p2: Projected = { x: 0, y: 0, depth: 0 };
  /** Floor segment endpoints per ink bucket, reused across frames. */
  private readonly buckets = new Map<number, FloorBucket>();
  private readonly near = new Plate();
  private readonly pad = new Plate();
  private readonly far = new Plate();
  private readonly horizon = new Plate();
  private budget: number = BUDGET.start;
  private farKit: string | null = null;

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private models: StageModels,
    private readonly floor: StageFloor,
    private readonly grids: StageGrids,
    private readonly stars: readonly StageStreak[]
  ) {}

  /** Swap both hulls for newly fitted ones. */
  setShips(ships: StageShips): void {
    this.models = { ...this.models, ships };
    this.farKit = null;
  }

  draw(frame: StageFrame, dpr: number): void {
    const ctx = this.ctx;
    const { view } = frame;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.globalCompositeOperation = 'lighter';
    if (frame.starGain > 0) {
      for (const star of this.stars) {
        this.streak(view, star, frame.starGain);
      }
    }
    for (const glow of frame.backdrop) {
      this.streak(view, glow, 1);
    }
    ctx.globalCompositeOperation = 'source-over';
    this.floorLines(frame);
    this.gridLines(frame);
    ctx.globalCompositeOperation = 'lighter';
    for (const decal of frame.decals) {
      this.decal(view, decal);
    }
    ctx.globalCompositeOperation = 'source-over';
    // Wide light hangs behind the hulls; small glows are tested against them below.
    const reach = (frame.heroes[0]?.place.scale ?? 1) * 0.5;
    ctx.globalCompositeOperation = 'lighter';
    for (const streak of frame.streaks) {
      if (streak.radius >= reach) {
        this.streak(view, streak, 1);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    const standing = this.standing(frame);
    standing.sort((a, b) => b.depth - a.depth);
    for (const { paint } of standing) {
      paint();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const streak of frame.streaks) {
      const p = projectPoint(view, ...streak.a, this.p0);
      // The plate's depth is in hull radii, as its camera is.
      const seen = this.near.depthAt(view, p.x, p.y) * reach * 2 > p.depth - 0.1 * reach;
      if (streak.radius < reach && seen) {
        this.streak(view, streak, 1);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Everything that stands on or over the floor, with its depth, ready to paint. */
  private standing(frame: StageFrame): { depth: number; paint: () => void }[] {
    const { ctx } = this;
    const { view } = frame;
    const depthOf = (x: number, y: number, z: number) => projectPoint(view, x, y, z, this.p0).depth;
    const out: { depth: number; paint: () => void }[] = [];
    if (frame.rockAlpha > 0.01) {
      for (const rock of frame.rocks) {
        const m = rock.model;
        out.push({
          depth: depthOf(m[12] as number, m[13] as number, m[14] as number),
          paint: () => this.paintRock(frame, rock),
        });
      }
    }
    const { foundry } = frame;
    if (foundry.alpha > 0.01) {
      const { place } = foundry;
      const model = heroModel(place, {
        x: place.x,
        y: place.y,
        z: 0.3 * place.scale,
        heading: -place.azimuth,
        roll: 0,
        pitch: 0,
        scale: place.scale,
      });
      const subject: PlateSubject = {
        ...foundry,
        body: setBody(this.models.foundry, model),
        casters: 0,
        centre: [0.3, 0.6, 1.1],
        half: [4.6, 2, 1.7],
        identity: GRID_COLOR,
        deck: { spacing: 1, ringRadius: 0, ringStrength: 0 },
      };
      if (this.horizon.take(frame, subject, FAR_PIXELS, FAR_KEPT)) {
        out.push({
          depth: depthOf(place.x, place.y, place.z),
          paint: () => this.horizon.paint(ctx, view, foundry.alpha),
        });
      }
    }
    for (const hero of frame.heroes) {
      out.push(...this.heroPlates(frame, hero));
    }
    return out;
  }

  private heroPlates(frame: StageFrame, hero: StageHero): { depth: number; paint: () => void }[] {
    const { ctx } = this;
    const { view } = frame;
    const model = this.models.ships[hero.kit];
    const { parts, whole } = model;
    const ship = shipBody(model, hero.ship, hero.stowed);
    const pad = setBody(this.models.pads[hero.kit], hero.pad);
    const away = Math.hypot(...hero.centre) > OFF_PAD;
    const depth = (centre: Vec3) => {
      const at = toStage(hero.place, hero.pad, centre);
      return projectPoint(view, ...at, this.p0).depth;
    };
    const out: { depth: number; paint: () => void }[] = [];
    if (away && hero.padAlpha > 0.01) {
      const alone: PlateSubject = {
        ...hero,
        mood: hero.padMood,
        body: pad,
        casters: 0,
        centre: [0, 0, -0.42],
        half: [1.36, 1.36, 0.14],
      };
      if (hero.chosen && this.pad.take(frame, alone, FAR_PIXELS, 0)) {
        out.push({
          // The ship has lifted off it: whatever the angle, the pad lies underneath.
          depth: Number.MAX_VALUE,
          paint: () => this.pad.paint(ctx, view, hero.padAlpha),
        });
      }
    }
    if (hero.alpha <= 0.01) {
      return out;
    }
    const standing = !away && hero.padAlpha > 0.01;
    const subject: PlateSubject = {
      ...hero,
      body: standing
        ? {
            // Contact shadow comes from each part's own grid once the pad stands with them.
            parts: [...ship.parts, ...pad.parts],
            poses: [...ship.poses, ...pad.poses.map((pose) => ({ ...pose, out: 1 }))],
            whole,
          }
        : ship,
      casters: hero.chosen ? parts.length : 0,
      centre: standing ? [0, 0, -0.05] : hero.centre,
      half: standing ? [1.36, 1.36, 0.52 + Math.max(0, hero.centre[2])] : [1.15, 1.15, 0.6],
    };
    const plate = hero.chosen ? this.near : this.far;
    const kept = hero.chosen || away || this.farKit !== hero.kit ? 0 : FAR_KEPT;
    const started = performance.now();
    const seen = plate.take(frame, subject, hero.chosen ? this.budget : FAR_PIXELS / 2, kept);
    if (hero.chosen) {
      const took = Math.max(1, performance.now() - started);
      this.budget = Math.max(
        BUDGET.least,
        Math.min(BUDGET.most, this.budget * Math.max(0.7, Math.min(1.08, BUDGET.frameMs / took)))
      );
    } else {
      this.farKit = hero.kit;
    }
    if (seen) {
      out.push({ depth: depth(subject.centre), paint: () => plate.paint(ctx, view, hero.alpha) });
    }
    return out;
  }

  private floorLines(frame: StageFrame): void {
    const { view, ink } = frame;
    const ctx = this.ctx;
    const segments = this.floor.segments;
    const styles = this.floor.ink;
    const line = this.line;
    const lit = this.lit;
    const ox = frame.floor.x;
    const oy = frame.floor.y;
    const p0 = this.p0;
    const p1 = this.p1;
    for (const bucket of this.buckets.values()) {
      bucket.points.length = 0;
    }
    const margin = 40;
    const count = segments.length / 4;
    for (let i = 0; i < count; i++) {
      const ax = (segments[i * 4] as number) + ox;
      const ay = (segments[i * 4 + 1] as number) + oy;
      const bx = (segments[i * 4 + 2] as number) + ox;
      const by = (segments[i * 4 + 3] as number) + oy;
      projectPoint(view, ax, ay, 0, p0);
      projectPoint(view, bx, by, 0, p1);
      if (p0.depth <= 1 || p1.depth <= 1) {
        continue;
      }
      if (
        (p0.x < -margin && p1.x < -margin) ||
        (p0.y < -margin && p1.y < -margin) ||
        (p0.x > view.width + margin && p1.x > view.width + margin) ||
        (p0.y > view.height + margin && p1.y > view.height + margin)
      ) {
        continue;
      }
      const o = i * FLOOR_INK_FLOATS;
      line.color[0] = styles[o] as number;
      line.color[1] = styles[o + 1] as number;
      line.color[2] = styles[o + 2] as number;
      line.alpha = styles[o + 3] as number;
      line.halfWidth = styles[o + 4] as number;
      line.glow = styles[o + 5] as number;
      floorInk(ink, (ax + bx) / 2, (ay + by) / 2, line, lit);
      if (lit.alpha < 0.01) {
        continue;
      }
      const a = Math.min(ALPHA_STEPS - 1, Math.round(Math.min(1, lit.alpha) * (ALPHA_STEPS - 1)));
      if (a === 0) {
        continue;
      }
      let key = lit.halfWidth >= CONTOUR_INK.indexHalfWidth ? 1 : 0;
      for (const c of CHANNELS) {
        const step = Math.round(Math.min(1, Math.max(0, lit.color[c])) * (COLOR_STEPS - 1));
        key = key * COLOR_STEPS + step;
      }
      key = key * ALPHA_STEPS + a;
      let bucket = this.buckets.get(key);
      if (!bucket) {
        bucket = { points: [], color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
        this.buckets.set(key, bucket);
      }
      if (bucket.points.length === 0) {
        bucket.color[0] = lit.color[0];
        bucket.color[1] = lit.color[1];
        bucket.color[2] = lit.color[2];
        bucket.alpha = a / (ALPHA_STEPS - 1);
        bucket.halfWidth = lit.halfWidth;
        bucket.glow = lit.glow;
      }
      bucket.points.push(p0.x, p0.y, p1.x, p1.y);
    }
    ctx.lineCap = 'round';
    for (const bucket of this.buckets.values()) {
      const points = bucket.points;
      if (points.length === 0) {
        continue;
      }
      ctx.beginPath();
      for (let k = 0; k < points.length; k += 4) {
        ctx.moveTo(points[k] as number, points[k + 1] as number);
        ctx.lineTo(points[k + 2] as number, points[k + 3] as number);
      }
      if (bucket.glow > 0) {
        ctx.strokeStyle = rgba(bucket.color, bucket.alpha * CONTOUR_INK.glowAlpha);
        ctx.lineWidth = bucket.glow * 1.6;
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(bucket.color, bucket.alpha);
      ctx.lineWidth = bucket.halfWidth * 2;
      ctx.stroke();
    }
  }

  private gridLines(frame: StageFrame): void {
    const { view } = frame;
    const ctx = this.ctx;
    const p0 = this.p0;
    const p1 = this.p1;
    for (const grid of frame.grids) {
      const { segments, index } = this.grids[grid.lines];
      const ca = Math.cos(grid.angle);
      const sa = Math.sin(grid.angle);
      const scale = grid.radius;
      for (const [weight, look] of GRID_WEIGHTS.entries()) {
        ctx.beginPath();
        for (let i = 0; i < index.length; i++) {
          if (index[i] !== weight) {
            continue;
          }
          const ax = (segments[i * 4] as number) * scale;
          const ay = (segments[i * 4 + 1] as number) * scale;
          const bx = (segments[i * 4 + 2] as number) * scale;
          const by = (segments[i * 4 + 3] as number) * scale;
          projectPoint(view, grid.x + ca * ax - sa * ay, grid.y + sa * ax + ca * ay, grid.z, p0);
          projectPoint(view, grid.x + ca * bx - sa * by, grid.y + sa * bx + ca * by, grid.z, p1);
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
        }
        ctx.strokeStyle = rgba(GRID_COLOR, grid.alpha * look.alpha);
        ctx.lineWidth = look.halfWidth * 2;
        ctx.stroke();
      }
    }
  }

  private paintRock(frame: StageFrame, rock: StageRock): void {
    this.facetCount = 0;
    this.collect(frame, rock);
    const used = this.facets.slice(0, this.facetCount).sort((a, b) => b.depth - a.depth);
    const ctx = this.ctx;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.6;
    ctx.globalAlpha = Math.min(1, frame.rockAlpha);
    for (const facet of used) {
      ctx.fillStyle = facet.style;
      ctx.strokeStyle = facet.style;
      ctx.beginPath();
      ctx.moveTo(facet.x0, facet.y0);
      ctx.lineTo(facet.x1, facet.y1);
      ctx.lineTo(facet.x2, facet.y2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private collect(frame: StageFrame, rock: StageRock): void {
    const { view } = frame;
    const light = view.lightFrame;
    const mesh = this.models.rocks[rock.mesh];
    const v = mesh.vertices;
    const m = rock.model;
    const r = rock.normal;
    const stride = STAGE_FLOATS_PER_VERTEX;
    const points = [this.p0, this.p1, this.p2];
    for (let i = 0; i < mesh.count; i += 3) {
      let depth = 0;
      let edge = 0;
      for (let k = 0; k < 3; k++) {
        const at = (i + k) * stride;
        const x = v[at] as number;
        const y = v[at + 1] as number;
        const z = v[at + 2] as number;
        const p = projectPoint(
          view,
          (m[0] as number) * x + (m[4] as number) * y + (m[8] as number) * z + (m[12] as number),
          (m[1] as number) * x + (m[5] as number) * y + (m[9] as number) * z + (m[13] as number),
          (m[2] as number) * x + (m[6] as number) * y + (m[10] as number) * z + (m[14] as number),
          points[k] as Projected
        );
        depth += p.depth;
        edge += v[at + 7] as number;
      }
      if (this.p0.depth <= 1 || this.p1.depth <= 1 || this.p2.depth <= 1) {
        continue;
      }
      const at = i * stride;
      const nx = v[at + 3] as number;
      const ny = v[at + 4] as number;
      const nz = v[at + 5] as number;
      const wnx = (r[0] as number) * nx + (r[3] as number) * ny + (r[6] as number) * nz;
      const wny = (r[1] as number) * nx + (r[4] as number) * ny + (r[7] as number) * nz;
      const wnz = (r[2] as number) * nx + (r[5] as number) * ny + (r[8] as number) * nz;
      const [lnx, lny, lnz] = [0, 1, 2].map(
        (row) =>
          (light[row] as number) * wnx +
          (light[row + 3] as number) * wny +
          (light[row + 6] as number) * wnz
      ) as [number, number, number];
      const tone = v[at + 6] as number;
      const material = Math.floor(tone + 0.001);
      shadeRockFacet(
        {
          nx: lnx,
          ny: lny,
          nz: lnz,
          cx: 0,
          cy: 0,
          edge: stageRimEdge(edge / 3, lnz, frame.fresnel),
          jitter: tone - material,
          mineral: rock.mineral,
          identity: rock.identity,
          gloss: rock.gloss,
          albedo: rock.albedo,
          damage: 0,
          glow: rock.glow,
          flash: 0,
          hitX: 1,
          hitY: 0,
        },
        this.shaded
      );
      let facet = this.facets[this.facetCount];
      if (!facet) {
        facet = { depth: 0, x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, style: '' };
        this.facets.push(facet);
      }
      this.facetCount += 1;
      facet.depth = depth;
      facet.x0 = this.p0.x;
      facet.y0 = this.p0.y;
      facet.x1 = this.p1.x;
      facet.y1 = this.p1.y;
      facet.x2 = this.p2.x;
      facet.y2 = this.p2.y;
      facet.style = `rgb(${channel(this.shaded[0])},${channel(this.shaded[1])},${channel(this.shaded[2])})`;
    }
  }

  /** A floor decal: the local affine of the perspective around its centre carries a radial fill. */
  private decal(view: StageView, decal: StageDecal): void {
    const ctx = this.ctx;
    const reach = decal.ring + decal.width * 1.8;
    const c = projectPoint(view, decal.x, decal.y, decal.z, this.p0);
    if (c.depth <= 1) {
      return;
    }
    // Measured close in: a wide decal's rim can lie behind the launch's close camera.
    const step = reach * 0.1;
    const ex = projectPoint(view, decal.x + step, decal.y, decal.z, this.p1);
    const ey = projectPoint(view, decal.x, decal.y + step, decal.z, this.p2);
    if (ex.depth <= 1 || ey.depth <= 1) {
      return;
    }
    const ax = (ex.x - c.x) * 10;
    const ay = (ex.y - c.y) * 10;
    const bx = (ey.x - c.x) * 10;
    const by = (ey.y - c.y) * 10;
    ctx.save();
    ctx.transform(ax, ay, bx, by, c.x, c.y);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    const color = decal.color;
    const inner = decal.ring / reach;
    const width = decal.width / reach;
    if (decal.ring <= 0) {
      gradient.addColorStop(0, rgba(color, decal.intensity));
      gradient.addColorStop(Math.min(1, width * 0.5), rgba(color, decal.intensity * 0.55));
      gradient.addColorStop(Math.min(1, width), rgba(color, decal.intensity * 0.14));
      gradient.addColorStop(1, rgba(color, 0));
    } else {
      gradient.addColorStop(Math.max(0, inner - width), rgba(color, 0));
      gradient.addColorStop(Math.max(0, Math.min(1, inner)), rgba(color, decal.intensity));
      gradient.addColorStop(Math.min(1, inner + width), rgba(color, 0));
      gradient.addColorStop(1, rgba(color, 0));
    }
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private streak(view: StageView, streak: StageStreak, gain: number): void {
    const a = projectPoint(view, streak.a[0], streak.a[1], streak.a[2], this.p0);
    const b = projectPoint(view, streak.b[0], streak.b[1], streak.b[2], this.p1);
    if (a.depth <= 1 || b.depth <= 1) {
      return;
    }
    const radius = (streak.radius * view.focalPx) / ((a.depth + b.depth) / 2);
    if (radius < 0.3) {
      return;
    }
    const ctx = this.ctx;
    const intensity = streak.intensity * gain;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < radius * 0.25) {
      const gradient = ctx.createRadialGradient(a.x, a.y, 0, a.x, a.y, radius * 2);
      gradient.addColorStop(0, rgba(streak.color, intensity));
      gradient.addColorStop(0.3, rgba(streak.color, intensity * 0.45));
      gradient.addColorStop(1, rgba(streak.color, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(a.x, a.y, radius * 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.lineCap = 'round';
    for (const [width, share] of STREAK_LAYERS) {
      ctx.strokeStyle = rgba(streak.color, intensity * share);
      ctx.lineWidth = radius * width;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
}

/** Width (in glow radii) and strength of the strokes that approximate a streak's falloff. */
const STREAK_LAYERS: readonly (readonly [number, number])[] = [
  [3.4, 0.05],
  [2.7, 0.08],
  [2.1, 0.12],
  [1.5, 0.18],
  [1, 0.28],
  [0.55, 0.42],
];
