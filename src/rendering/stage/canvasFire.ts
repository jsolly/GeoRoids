/**
 * The Canvas 2D twin's fire: `plumeAt` and `puffAt` worked out once into small
 * pictures, for a few heats and moments each, then laid where the WebGL2
 * renderer would shade its quads. Fire is added to what is behind it; smoke
 * covers it.
 */

import type { Rgb } from '../scene/shading';
import { type Projected, projectPoint, type StageView } from './stageCamera';
import {
  BLAZE_BOX,
  blazeAt,
  PLUME_BOX,
  plumeAt,
  puffAt,
  puffCover,
  type StageBlaze,
  type StageFire,
  type StagePlume,
} from './stageFire';

const PUFF = { size: 56, reach: 1.55, heats: 14, seeds: 5 } as const;
const PLUME = {
  width: 128,
  height: 32,
  raws: 5,
  moments: 6,
} as const;
/** Steps a blaze's bell is rounded to, for the same reason. */
const BELL_STEPS = 24;
/** Steps the light on smoke is rounded to, so its pictures can be kept. */
const LIT_STEPS = 10;

type Picture = HTMLCanvasElement;

function picture(
  width: number,
  height: number,
  pixel: (u: number, v: number, out: Rgb) => number
): Picture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('The title twin needs a 2D canvas');
  }
  const image = ctx.createImageData(width, height);
  const color: Rgb = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      image.data[o + 3] = pixel((x + 0.5) / width, (y + 0.5) / height, color) * 255;
      for (const k of [0, 1, 2] as const) {
        image.data[o + k] = color[k] * 255;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Additive light as a picture: its color at full strength, its brightness in the alpha. */
function glowing(light: Rgb, out: Rgb): number {
  const most = Math.max(light[0], light[1], light[2]);
  const strength = Math.min(1, most);
  for (const k of [0, 1, 2] as const) {
    out[k] = strength > 0 ? Math.min(1, light[k] / strength) : 0;
  }
  return strength;
}

export class CanvasFire {
  private readonly pictures = new Map<string, Picture>();
  private readonly p0: Projected = { x: 0, y: 0, depth: 0 };
  private readonly p1: Projected = { x: 0, y: 0, depth: 0 };

  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  paint(view: StageView, fire: StageFire): void {
    const a = projectPoint(view, ...fire.a, this.p0);
    const b = projectPoint(view, ...(fire.kind === 'puff' ? fire.a : fire.b), this.p1);
    if (a.depth <= 1 || b.depth <= 1) {
      return;
    }
    const radius = (fire.radius * view.focalPx) / a.depth;
    if (radius < 0.4) {
      return;
    }
    if (fire.kind === 'plume') {
      this.plume(fire, a, b, radius);
      return;
    }
    if (fire.kind === 'blaze') {
      this.blaze(fire, a, b, radius);
      return;
    }
    const { ctx } = this;
    const half = radius * PUFF.reach;
    const box = [a.x - half, a.y - half, half * 2, half * 2] as const;
    const seed = Math.floor(fire.seed * 7.3) % PUFF.seeds;
    const cover = puffCover(fire.cover, fire.heat);
    if (cover > 0.01) {
      ctx.globalAlpha = Math.min(1, cover);
      ctx.drawImage(this.smoke(seed, fire.lit), ...box);
      ctx.globalAlpha = 1;
    }
    const heat = Math.min(PUFF.heats, Math.round(fire.heat * PUFF.heats));
    if (heat > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.burning(seed, heat), ...box);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  private plume(fire: StagePlume, a: Projected, b: Projected, radius: number): void {
    const [from, to] = [fire.a, fire.b];
    const world = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const long = Math.max(2, Math.round((world / fire.radius) * 0.5) * 2);
    const raw = Math.round(fire.raw * (PLUME.raws - 1));
    const moment = Math.floor(fire.time * 24 + fire.seed * 5) % PLUME.moments;
    const made = this.kept(`plume ${long} ${raw} ${moment}`, () =>
      picture(PLUME.width, PLUME.height, (u, v, out) =>
        glowing(
          plumeAt(
            u * (long + PLUME_BOX.before) - PLUME_BOX.before,
            (v * 2 - 1) * PLUME_BOX.across,
            long,
            raw / (PLUME.raws - 1),
            0.37,
            moment / 7
          ),
          out
        )
      )
    );
    this.lay(made, a, b, radius, long, PLUME_BOX, 'lighter', Math.min(1, fire.heat));
  }

  private blaze(fire: StageBlaze, a: Projected, b: Projected, radius: number): void {
    const [from, to] = [fire.a, fire.b];
    const world = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const long = Math.max(1, Math.round((world / fire.radius) * 4) / 4);
    const heat = Math.max(1, Math.round(fire.heat * 12)) / 12;
    const moment = Math.floor(fire.time * 24 + fire.seed * 5) % PLUME.moments;
    const bell = Math.round(fire.bell * BELL_STEPS) / BELL_STEPS;
    const look = { heat, bell, seed: fire.seed, time: moment / 24 };
    const made = this.kept(`blaze ${long} ${heat} ${bell} ${fire.seed} ${moment}`, () =>
      picture(PLUME.width, PLUME.height * 2, (u, v, out) => {
        const cover = blazeAt(
          u * (long + BLAZE_BOX.before) - BLAZE_BOX.before,
          (v * 2 - 1) * BLAZE_BOX.across,
          long,
          look,
          out
        );
        for (const k of [0, 1, 2] as const) {
          out[k] = Math.min(1, out[k] / Math.max(cover, 1e-3));
        }
        return cover;
      })
    );
    this.lay(made, a, b, radius, long, BLAZE_BOX, 'source-over', 1);
  }

  /** A flame's picture between two points, in strips, each as wide as the flame stands at its depth. */
  private lay(
    made: Picture,
    a: Projected,
    b: Projected,
    radius: number,
    long: number,
    box: { readonly before: number; readonly across: number },
    blend: GlobalCompositeOperation,
    strength: number
  ): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
    ctx.globalCompositeOperation = blend;
    ctx.globalAlpha = strength;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const before = box.before / long;
    // Share of the plume's own length to share of its length on screen.
    const seen = (t: number) => (t * b.depth) / (a.depth + (b.depth - a.depth) * t);
    const strips = Math.min(16, 1 + Math.round(Math.abs(Math.log(a.depth / b.depth)) * 14));
    for (let i = 0; i < strips; i++) {
      const [u0, u1] = [i / strips, (i + 1) / strips];
      const [t0, t1] = [u0 * (1 + before) - before, u1 * (1 + before) - before];
      const [x0, x1] = [seen(t0) * length, seen(t1) * length];
      const depth = a.depth + (b.depth - a.depth) * ((t0 + t1) / 2);
      const half = (box.across * radius * a.depth) / depth;
      ctx.drawImage(
        made,
        u0 * made.width,
        0,
        made.width / strips,
        made.height,
        x0,
        -half,
        x1 - x0,
        half * 2
      );
    }
    ctx.restore();
  }

  private burning(seed: number, heat: number): Picture {
    return this.kept(`fire ${seed} ${heat}`, () =>
      picture(PUFF.size, PUFF.size, (u, v, out) =>
        glowing(this.puff(u, v, heat / PUFF.heats, seed).fire, out)
      )
    );
  }

  private smoke(seed: number, lit: Readonly<Rgb>): Picture {
    const steps = lit.map((value) => Math.min(LIT_STEPS, Math.round(value * LIT_STEPS)));
    return this.kept(`smoke ${seed} ${steps.join()}`, () =>
      picture(PUFF.size, PUFF.size, (u, v, out) => {
        const { dense, shade } = this.puff(u, v, 0, seed);
        for (const k of [0, 1, 2] as const) {
          out[k] = Math.min(1, ((steps[k] as number) / LIT_STEPS) * shade);
        }
        return dense;
      })
    );
  }

  private puff(u: number, v: number, heat: number, seed: number) {
    return puffAt((u * 2 - 1) * PUFF.reach, (1 - v * 2) * PUFF.reach, heat, seed + 0.4, 0);
  }

  private kept(key: string, make: () => Picture): Picture {
    let known = this.pictures.get(key);
    if (!known) {
      known = make();
      this.pictures.set(key, known);
    }
    return known;
  }
}
