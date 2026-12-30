/**
 * Canvas 2D twin of the menu stage (art canon, "Menu stage in both backends").
 * The hero ships, their pads and the foundry are rasterized by the hangar's
 * software hero pass (`../hangar/hero/heroRaster.ts`) into plates a few hundred
 * pixels across and laid into the shot back to front with the rocks; the floor
 * is stroked in play's contour ink. The chosen ship is drawn on every frame, at
 * whatever resolution the machine keeps up with; what stands far off is kept
 * and redrawn now and then, as the camera drifts round it.
 */

import { type HeroLamp, type HeroMood, LAMP_OUT } from '../hangar/hero/heroLight';
import type { HeroBody, StandingModel } from '../hangar/hero/heroPass';
import { HeroRaster } from '../hangar/hero/heroRaster';
import type { Vec3 } from '../hangar/hero/solid';
import { CONTOUR_INK, type ContourInkStyle } from '../scene/floorLook';
import { rockSolidLight } from '../scene/rockLight';
import { rockSurface } from '../scene/rockMinerals';
import { type Rgb, tonemapShoulder } from '../scene/shading';
import { CanvasFire } from './canvasFire';
import { type Projected, projectPoint, type StageView } from './stageCamera';
import {
  CHANNELS,
  FLOOR_INK,
  FLOOR_INK_FLOATS,
  floorInk,
  GRID_COLOR,
  GRID_WEIGHTS,
  ROCK_BORDER,
  ROCK_HOLLOW,
  ROCK_ROUND,
  rockPixels,
  type StageFloor,
  type StageGrids,
  stageRimEdge,
} from './stageFloor';
import { FOUNDRY_HEAT, FOUNDRY_MELT } from './stageFoundry';
import { type StageModels, type StageShips, setBody, shipBody } from './stageModels';
import type { StageDecal, StageFrame, StageHero, StageRock, StageStreak } from './stageScene';
import { paintShimmer } from './stageShimmer';
import { domeAt, MOON, skyRays, stageSky } from './stageSky';
import {
  heroCamera,
  heroKey,
  heroModel,
  lampKey,
  type StagePlace,
  toModel,
  toStage,
} from './stageSpace';
import { lensAt, type StageVeil, veilAt } from './stageVeil';

function channel(value: number): number {
  return Math.round(Math.min(1, Math.max(0, tonemapShoulder(value))) * 255);
}

function rgba(color: Readonly<Rgb>, alpha: number): string {
  return `rgba(${channel(color[0])},${channel(color[1])},${channel(color[2])},${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
}

/** A vein's glow, then its core: how wide and how bright each stroke is. */
const VEIN_STROKES = [
  [4.5, 0.1],
  [1, 0.42],
] as const;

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

/**
 * Lit pixels of the chosen ship's plate: raised or lowered to keep a frame under `flightMs` while
 * the ship flies, and `restMs` while it stands, when nothing moves but the camera's slow drift and
 * a sharp hull is worth more than a fast one. It starts at the least, so a slow machine never
 * opens on stalled frames. In flight it gets `flight` of its pixels, for speed hides the rest. All
 * through the launch a plate also serves the next frame if that comes within `every` seconds and
 * the hull has turned to the eye by less than `turned` of its radius: a machine drawing 60 frames
 * a second lights a steady hull on every other one, a slow one on each.
 */
const BUDGET = {
  least: 30_000,
  most: 260_000,
  flightMs: 46,
  restMs: 110,
  flight: 0.72,
  every: 0.025,
  turned: 0.02,
} as const;
/** Lit pixels of a plate of something far off, and the frames it is kept for at most. */
const FAR_PIXELS = 34_000;
const FAR_KEPT = 14;
/** The pad the ship has left, and the partner's ship in flight, both passing out of the shot. */
const PASSING = { pixels: 12_000, kept: 2 } as const;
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
  readonly shadow?: StageHero['shadow'];
  readonly lamp: HeroLamp;
  readonly deck: StageHero['deck'];
  readonly standing?: StandingModel & {
    readonly from: number;
    readonly mood: HeroMood;
  };
}

/**
 * The nebula is soft, and so is the cloud the launch crosses: the twin works them out on grids of
 * this many cells along the longer side and lets the canvas smooth them.
 */
const DOME_CELLS = 96;
const VEIL_CELLS = 112;

function scratchCanvas(): CanvasRenderingContext2D {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) {
    throw new Error('The title twin needs a 2D canvas');
  }
  return ctx;
}

/** Where the hull's nose and wingtip show from its middle, in hull radii at the middle's depth. */
function stance(view: StageView, { place, ship }: StageHero): number[] {
  const p: Projected = { x: 0, y: 0, depth: 0 };
  const middle = { ...projectPoint(view, ...toStage(place, ship, [0, 0, 0]), p) };
  const radius = (view.focalPx * place.scale) / Math.max(1, middle.depth);
  return (
    [
      [1, 0, 0],
      [0, 1, 0],
    ] as const
  ).flatMap((tip) => {
    const { x, y } = projectPoint(view, ...toStage(place, ship, tip), p);
    return [(x - middle.x) / radius, (y - middle.y) / radius];
  });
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
    this.ctx = scratchCanvas();
  }

  /** Whether the last picture still serves, when each is kept for `keep` frames. */
  keeps(keep: number): boolean {
    return this.age < keep;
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
    let beside = false;
    const at = { x: middle.x, y: middle.y, depth: middle.depth };
    if (this.keeps(keep)) {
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
          } else {
            beside = true;
          }
        }
      }
    }
    if (beside) {
      // The lens is inside the box, as it is when it closes on the canopy: the body may be anywhere.
      [x0, y0, x1, y1] = [0, 0, view.width, view.height];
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
        key:
          subject.shadow === 'lamp'
            ? lampKey(subject.lamp.at, centre, 1.3)
            : heroKey(camera.toShade, centre, 1.3),
        fog: false,
      },
      this.image.data,
      width,
      height
    );
    this.ctx.putImageData(this.image, 0, 0);
    this.box = {
      x: x0 - at.x,
      y: y0 - at.y,
      width: boxWidth,
      height: boxHeight,
      depth: at.depth,
    };
    this.age = 0;
    return true;
  }

  /** Lay the picture where its subject stands now. */
  paint(ctx: CanvasRenderingContext2D, view: StageView): void {
    const at = projectPoint(view, ...this.anchor, this.p);
    if (at.depth < 8 || !this.image) {
      return;
    }
    const grown = this.box.depth / at.depth;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      this.ctx.canvas,
      at.x + this.box.x * grown,
      at.y + this.box.y * grown,
      this.box.width * grown,
      this.box.height * grown
    );
    ctx.imageSmoothingQuality = 'low';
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
  private readonly shaded: Rgb = [0, 0, 0];
  private readonly line: ContourInkStyle = {
    color: [0, 0, 0],
    alpha: 0,
    halfWidth: 0,
    glow: 0,
  };
  private readonly lit: ContourInkStyle = {
    color: [0, 0, 0],
    alpha: 0,
    halfWidth: 0,
    glow: 0,
  };
  private readonly p0: Projected = { x: 0, y: 0, depth: 0 };
  private readonly p1: Projected = { x: 0, y: 0, depth: 0 };
  private readonly p2: Projected = { x: 0, y: 0, depth: 0 };
  /** Floor segment endpoints per ink bucket, reused across frames. */
  private readonly buckets = new Map<number, FloorBucket>();
  private readonly near = new Plate();
  private readonly pad = new Plate();
  private readonly far = new Plate();
  private readonly horizon = new Plate();
  private readonly dome = scratchCanvas();
  private readonly moon = scratchCanvas();
  private readonly cloud = scratchCanvas();
  private readonly air = scratchCanvas();
  private readonly fire: CanvasFire;
  private budget: number = BUDGET.least;
  /** The chosen ship's last plate: the launch seconds it was lit at, and how the hull lay. */
  private taken: { at: number; stance: readonly number[] } = { at: Number.NaN, stance: [] };
  private farKit: string | null = null;

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private models: StageModels,
    private readonly floor: StageFloor,
    private readonly grids: StageGrids,
    private readonly stars: readonly StageStreak[]
  ) {
    this.fire = new CanvasFire(ctx);
    const { size } = MOON;
    this.moon.canvas.width = size;
    this.moon.canvas.height = size;
    this.moon.putImageData(new ImageData(stageSky().moon, size, size), 0, 0);
  }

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
    // Sky, cloud, smoke and fire are soft already: only a sharp picture is worth the finer smoothing.
    ctx.imageSmoothingQuality = 'low';
    const { veil } = frame;
    if (!frame.crossed) {
      this.drawStage(frame, veil !== null);
      if (frame.shimmer) {
        paintShimmer(ctx, frame.shimmer, dpr, this.air);
      }
    }
    if (veil) {
      this.drawVeil(view, veil, veilAt);
    }
    for (const fire of frame.bedFires) {
      this.fire.paint(view, fire);
    }
    for (const glow of frame.bed) {
      this.streak(view, glow);
    }
    const chosen = frame.heroes.find((hero) => hero.leads);
    if (chosen?.shown && (veil || frame.crossed)) {
      // The pilot's ship flies in front of the cloud, and of the play behind it.
      for (const { paint } of this.heroPlates(frame, chosen, {
        pad: false,
        ship: true,
      })) {
        ctx.globalAlpha = chosen.opacity;
        paint();
        ctx.globalAlpha = 1;
      }
    }
    for (const fire of frame.wakeFires) {
      const p = projectPoint(view, ...fire.a, this.p0);
      if (
        this.near.depthAt(view, p.x, p.y) * wideGlow(frame) * 2 >
        p.depth - 0.1 * wideGlow(frame)
      ) {
        this.fire.paint(view, fire);
      }
    }
    this.smallGlows(frame, frame.wake);
    if (veil) {
      this.drawVeil(view, veil, lensAt);
    }
  }

  /** The nebula over the whole shot, and the moon in it. */
  private drawSky({ view, moon, ambient }: StageFrame): void {
    const { ctx } = this;
    const longest = Math.max(view.width, view.height);
    const columns = Math.max(8, Math.round((DOME_CELLS * view.width) / longest));
    const rows = Math.max(8, Math.round((DOME_CELLS * view.height) / longest));
    const image = this.dome.createImageData(columns, rows);
    const [origin, across, down] = skyRays(view);
    const { dome } = stageSky();
    const color: Rgb = [0, 0, 0];
    for (let row = 0; row < rows; row++) {
      const y = ((row + 0.5) / rows) * view.height;
      for (let column = 0; column < columns; column++) {
        const x = ((column + 0.5) / columns) * view.width;
        const ray = (k: 0 | 1 | 2) => origin[k] + across[k] * x + down[k] * y;
        domeAt(dome, ray(0), ray(1), ray(2), color);
        const o = (row * columns + column) * 4;
        for (const k of CHANNELS) {
          image.data[o + k] = color[k] * ambient * 255;
        }
        image.data[o + 3] = 255;
      }
    }
    if (this.dome.canvas.width !== columns || this.dome.canvas.height !== rows) {
      this.dome.canvas.width = columns;
      this.dome.canvas.height = rows;
    }
    this.dome.putImageData(image, 0, 0);
    ctx.drawImage(this.dome.canvas, 0, 0, view.width, view.height);
    if (moon) {
      const half = moon.radius / MOON.disc;
      ctx.globalAlpha = ambient;
      ctx.drawImage(this.moon.canvas, moon.x - half, moon.y - half, half * 2, half * 2);
      ctx.globalAlpha = 1;
    }
  }

  /** The cloud between the stage and play, over whichever is behind it (`veilAt`), or what goes by the lens (`lensAt`). */
  private drawVeil(view: StageView, veil: StageVeil, at: typeof veilAt): void {
    const longest = Math.max(view.width, view.height);
    const columns = Math.max(2, Math.round((VEIL_CELLS * view.width) / longest));
    const rows = Math.max(2, Math.round((VEIL_CELLS * view.height) / longest));
    const image = this.cloud.createImageData(columns, rows);
    const color: Rgb = [0, 0, 0];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = (((column + 0.5) / columns - 0.5) * view.width) / longest;
        const y = (((row + 0.5) / rows - 0.5) * view.height) / longest;
        const cover = at(veil, x, y, color);
        const o = (row * columns + column) * 4;
        for (const k of CHANNELS) {
          image.data[o + k] = (color[k] / Math.max(cover, 1e-3)) * 255;
        }
        image.data[o + 3] = cover * 255;
      }
    }
    this.cloud.canvas.width = columns;
    this.cloud.canvas.height = rows;
    this.cloud.putImageData(image, 0, 0);
    this.ctx.drawImage(this.cloud.canvas, 0, 0, view.width, view.height);
  }

  /** Everything but the chosen ship's own light; the ship too, unless the veil comes between. */
  private drawStage(frame: StageFrame, revealing: boolean): void {
    const { ctx } = this;
    const { view } = frame;
    this.drawSky(frame);
    for (const star of this.stars) {
      this.streak(view, star);
    }
    for (const glow of frame.backdrop) {
      this.streak(view, glow);
    }
    this.floorLines(frame);
    this.gridLines(frame);
    ctx.globalCompositeOperation = 'lighter';
    for (const decal of frame.decals) {
      this.decal(view, decal);
    }
    ctx.globalCompositeOperation = 'source-over';
    // Wide light hangs behind the hulls; small glows are tested against them below.
    const reach = wideGlow(frame);
    for (const streak of [...frame.streaks, ...frame.wake]) {
      if (streak.radius >= reach) {
        this.streak(view, streak);
      }
    }
    const standing = this.standing(frame, revealing);
    standing.sort((a, b) => b.depth - a.depth);
    for (const { paint } of standing) {
      paint();
    }
    this.smallGlows(frame, frame.streaks);
  }

  /** Glows the chosen hull can hide, tested against its plate. */
  private smallGlows(frame: StageFrame, glows: readonly StageStreak[]): void {
    const { view } = frame;
    const reach = wideGlow(frame);
    for (const streak of glows) {
      const p = projectPoint(view, ...streak.a, this.p0);
      // The plate's depth is in hull radii, as its camera is.
      const seen = this.near.depthAt(view, p.x, p.y) * reach * 2 > p.depth - 0.1 * reach;
      if (streak.radius < reach && seen) {
        this.streak(view, streak);
      }
    }
  }

  /** Everything that stands on or over the floor, with its depth, ready to paint. */
  private standing(frame: StageFrame, revealing: boolean): { depth: number; paint: () => void }[] {
    const { ctx } = this;
    const { view } = frame;
    const depthOf = (x: number, y: number, z: number) => projectPoint(view, x, y, z, this.p0).depth;
    const out: { depth: number; paint: () => void }[] = [];
    for (const rock of frame.rocks) {
      const m = rock.model;
      out.push({
        depth: depthOf(m[12] as number, m[13] as number, m[14] as number),
        paint: () => this.paintRock(frame, rock),
      });
    }
    for (const fire of frame.fires) {
      out.push({ depth: depthOf(...fire.a), paint: () => this.fire.paint(view, fire) });
    }
    const { foundry } = frame;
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
      identity: FOUNDRY_HEAT,
      lamp: LAMP_OUT,
      deck: { spacing: 1, ringRadius: 0, ringStrength: 0 },
    };
    if (this.horizon.take(frame, subject, FAR_PIXELS, FAR_KEPT)) {
      out.push({
        // Its near wall stands in front of the fire it holds.
        depth: depthOf(place.x, place.y, place.z) - FOUNDRY_MELT.radius * place.scale,
        paint: () => this.horizon.paint(ctx, view),
      });
    }
    for (const hero of frame.heroes) {
      const ship = hero.shown && !(hero.leads && revealing);
      out.push(...this.heroPlates(frame, hero, { pad: true, ship }));
    }
    return out;
  }

  private heroPlates(
    frame: StageFrame,
    hero: StageHero,
    show: { readonly pad: boolean; readonly ship: boolean }
  ): { depth: number; paint: () => void }[] {
    const { ctx } = this;
    const { view } = frame;
    const model = this.models.ships[hero.kit];
    const { parts, whole } = model;
    const ship = shipBody(model, hero.ship, hero, 'far');
    const pad = setBody(this.models.pads[hero.kit], hero.pad);
    const onDeck = {
      grid: whole,
      toModel: toModel(hero.ship),
      mood: hero.padMood,
    };
    const away = Math.hypot(...hero.centre) > OFF_PAD;
    const depth = (centre: Vec3) => {
      const at = toStage(hero.place, hero.pad, centre);
      return projectPoint(view, ...at, this.p0).depth;
    };
    const out: { depth: number; paint: () => void }[] = [];
    if (away && show.pad) {
      const alone: PlateSubject = {
        ...hero,
        mood: hero.padMood,
        body: pad,
        casters: 0,
        standing: { ...onDeck, from: 0 },
        centre: [0, 0, -0.42],
        half: [1.36, 1.36, 0.14],
      };
      if (hero.leads && this.pad.take(frame, alone, PASSING.pixels, PASSING.kept)) {
        out.push({
          // The ship has lifted off it: whatever the angle, the pad lies underneath.
          depth: Number.MAX_VALUE,
          paint: () => this.pad.paint(ctx, view),
        });
      }
    }
    if (!show.ship) {
      return out;
    }
    const standing = !away && show.pad;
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
      casters: hero.leads ? parts.length : 0,
      ...(standing ? { standing: { ...onDeck, from: parts.length } } : {}),
      centre: standing ? [0, 0, -0.05] : hero.centre,
      half: standing ? [1.36, 1.36, 0.52 + Math.max(0, hero.centre[2])] : [1.15, 1.15, 0.6],
    };
    const plate = hero.leads ? this.near : this.far;
    const far = away || hero.lifted ? PASSING : { pixels: FAR_PIXELS / 2, kept: FAR_KEPT };
    const lit = { at: frame.launched ?? Number.NaN, stance: hero.leads ? stance(view, hero) : [] };
    const steady =
      Math.abs(lit.at - this.taken.at) < BUDGET.every &&
      lit.stance.every((v, i) => Math.abs(v - (this.taken.stance[i] as number)) < BUDGET.turned);
    const again = steady ? 1 : 0;
    const kept = hero.leads ? again : this.farKit !== hero.kit ? 0 : far.kept;
    const near = this.budget * (away ? BUDGET.flight : 1);
    const started = performance.now();
    const fresh = !hero.leads || !plate.keeps(kept);
    const seen = plate.take(frame, subject, hero.leads ? near : far.pixels, kept);
    if (hero.leads && fresh) {
      this.taken = lit;
      const took = performance.now() - started;
      // No plate is drawn in no time: a browser that coarsens this clock has measured nothing.
      if (took > 0) {
        this.budget = Math.max(
          BUDGET.least,
          Math.min(
            BUDGET.most,
            this.budget *
              Math.max(0.7, Math.min(1.08, (away ? BUDGET.flightMs : BUDGET.restMs) / took))
          )
        );
      }
    } else {
      this.farKit = hero.kit;
    }
    if (seen) {
      out.push({
        depth: depth(subject.centre),
        paint: () => plate.paint(ctx, view),
      });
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
      // This twin draws a line at play's width, or past half of it lost to distance, bare.
      const close = Math.min(1, FLOOR_INK.full / Math.max(p0.depth, p1.depth));
      const far = close < 0.5;
      line.alpha *= far ? close * 2 : 1;
      line.halfWidth = far ? FLOOR_INK.finest : (styles[o + 4] as number);
      line.glow = far ? 0 : (styles[o + 5] as number);
      floorInk(ink, (ax + bx) / 2, (ay + by) / 2, line, lit);
      if (lit.alpha < 0.01) {
        continue;
      }
      const a = Math.min(ALPHA_STEPS - 1, Math.round(Math.min(1, lit.alpha) * (ALPHA_STEPS - 1)));
      if (a === 0) {
        continue;
      }
      let key = far ? 2 : lit.halfWidth >= CONTOUR_INK.indexHalfWidth ? 1 : 0;
      for (const c of CHANNELS) {
        const step = Math.round(Math.min(1, Math.max(0, lit.color[c])) * (COLOR_STEPS - 1));
        key = key * COLOR_STEPS + step;
      }
      key = key * ALPHA_STEPS + a;
      let bucket = this.buckets.get(key);
      if (!bucket) {
        bucket = {
          points: [],
          color: [0, 0, 0],
          alpha: 0,
          halfWidth: 0,
          glow: 0,
        };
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

  /** A stage rock's faces turned to the camera, each flat in play's light with its burning seams over it. */
  private paintRock(frame: StageFrame, rock: StageRock): void {
    const { ctx } = this;
    const { view, light } = frame;
    const ambient = frame.ambient * rock.light;
    const m = rock.model;
    const at = (row: number, p: Readonly<Vec3>) =>
      (m[row] as number) * p[0] +
      (m[4 + row] as number) * p[1] +
      (m[8 + row] as number) * p[2] +
      (m[12 + row] as number);
    const place = (p: Readonly<Vec3>, out: Projected) =>
      projectPoint(view, at(0, p), at(1, p), at(2, p), out);
    const size = rockPixels(view, rock);
    const { bevel, veinColor, veinWidth } = rockSurface(rock.mineral);
    const r = rock.normal;
    const turned = (by: Float32Array, n: Readonly<Vec3>): Vec3 =>
      [0, 1, 2].map(
        (row) =>
          (by[row] as number) * n[0] +
          (by[row + 3] as number) * n[1] +
          (by[row + 6] as number) * n[2]
      ) as unknown as Vec3;
    const faces = this.models.rocks[rock.mesh].faces
      .map((face) => {
        const world = turned(r, face.normal);
        const middle = place(face.middle, this.p0);
        const toEye =
          world[0] * (view.eye[0] - at(0, face.middle)) +
          world[1] * (view.eye[1] - at(1, face.middle)) +
          world[2] * (view.eye[2] - at(2, face.middle));
        return { face, world, toEye, depth: middle.depth };
      })
      .filter(({ toEye, depth }) => toEye > 0 && depth > 8)
      .sort((a, b) => b.depth - a.depth);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const { face, world } of faces) {
      const reach = Math.hypot(...face.middle);
      const outward = turned(r, face.middle);
      const lean = [0, 1, 2].map(
        (k) => (world[k] as number) + ((outward[k] as number) / reach) * ROCK_ROUND
      ) as unknown as Vec3;
      const long = Math.hypot(...lean);
      rockSolidLight(
        rock.mineral,
        turned(light, [lean[0] / long, lean[1] / long, lean[2] / long]) as [number, number, number],
        face.tone,
        stageRimEdge(turned(view.lightFrame, world)[2]),
        rock.glow,
        this.shaded
      );
      const [red, green, blue] = this.shaded;
      const deep = Math.min(1, Math.max(0, (reach - 0.55) / 0.4));
      const shade = ambient * (ROCK_HOLLOW + (1 - ROCK_HOLLOW) * deep);
      const tone = (gain: number) =>
        rgba([red * shade * gain, green * shade * gain, blue * shade * gain], 1);
      ctx.fillStyle = tone(1);
      ctx.strokeStyle = tone(1 + ROCK_BORDER * bevel);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (const corner of face.corners) {
        const p = place(corner, this.p0);
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (size < 6) {
        continue;
      }
      ctx.globalCompositeOperation = 'lighter';
      for (const { a, b, burn } of face.seams) {
        const [p, q] = [place(a, this.p0), place(b, this.p1)];
        const width = Math.max(0.8, veinWidth * size);
        for (const [wide, strength] of VEIN_STROKES) {
          ctx.strokeStyle = rgba(veinColor, Math.min(1, burn * strength * ambient));
          ctx.lineWidth = width * wide;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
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

  private streak(view: StageView, streak: StageStreak): void {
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
    const cover = streak.cover ?? 0;
    if (cover > 0) {
      this.puff(a, radius, streak, cover);
      return;
    }
    ctx.globalCompositeOperation = 'lighter';
    const { intensity } = streak;
    if (streak.disc === true) {
      const flat = ctx.createRadialGradient(a.x, a.y, 0, a.x, a.y, radius);
      flat.addColorStop(0, rgba(streak.color, intensity * 0.7));
      flat.addColorStop(0.4, rgba(streak.color, intensity * 0.7));
      flat.addColorStop(0.78, rgba(streak.color, intensity * 0.95));
      flat.addColorStop(1, rgba(streak.color, 0));
      ctx.fillStyle = flat;
      ctx.beginPath();
      ctx.arc(a.x, a.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      return;
    }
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
      ctx.globalCompositeOperation = 'source-over';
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
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Smoke: it hides what is behind it as well as catching light. */
  private puff(at: Projected, radius: number, smoke: StageStreak, cover: number): void {
    const { ctx } = this;
    const share = smoke.intensity / cover;
    const color: Rgb = [smoke.color[0] * share, smoke.color[1] * share, smoke.color[2] * share];
    const gradient = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius * 1.6);
    gradient.addColorStop(0, rgba(color, cover));
    gradient.addColorStop(0.35, rgba(color, cover * 0.5));
    gradient.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(at.x, at.y, radius * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Glows at least this wide (stage units) hang behind the hulls in the twin. */
function wideGlow(frame: StageFrame): number {
  return (frame.heroes[0]?.place.scale ?? 1) * 0.5;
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
