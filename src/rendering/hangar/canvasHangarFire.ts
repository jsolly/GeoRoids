/**
 * The Canvas 2D twin's fire: `plumeAt` and `smokeAt` worked out once into small pictures, for a few
 * moments and lights each, and laid where the WebGL2 renderer would shade its quads. A puff is
 * painted lit from its right and turned to face the engines.
 */

import type { Rgb } from '../scene/shading';
import {
  type HangarPlume,
  type HangarSmoke,
  PLUME_BOX,
  plumeAt,
  SMOKE_BOX,
  SMOKE_GREY,
  smokeAt,
} from './hangarFire';

const PLUME = { width: 144, height: 48, moments: 6 } as const;
const SMOKE = { size: 44, seeds: 5, steps: 12, brightest: 1.8 } as const;

/** A place on the screen, and its depth. */
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

function picture(
  width: number,
  height: number,
  pixel: (u: number, v: number, out: Rgb) => number
): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('The hangar twin needs a 2D canvas');
  }
  const image = ctx.createImageData(width, height);
  const color: Rgb = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      image.data[o + 3] = pixel((x + 0.5) / width, (y + 0.5) / height, color) * 255;
      for (const c of [0, 1, 2] as const) {
        image.data[o + c] = color[c] * 255;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export class CanvasHangarFire {
  private readonly pictures = new Map<string, OffscreenCanvas>();

  constructor(private readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) {}

  /** From the bell at `a` to the tip at `b`; `focalPx` is a world unit's size one unit away. */
  plume(fire: HangarPlume, a: Spot, b: Spot, focalPx: number): void {
    const { ctx } = this;
    const { shape, flame } = fire;
    const widest = Math.max(1, shape.opens) * PLUME_BOX.across;
    const moment = Math.floor(fire.time * 24 + fire.seed * 5) % PLUME.moments;
    const made = this.kept(`plume ${shape.long} ${flame.join()} ${moment}`, () =>
      picture(PLUME.width, PLUME.height, (u, v, out) => {
        const hides = plumeAt(
          u * (shape.long + PLUME_BOX.before) - PLUME_BOX.before,
          (v * 2 - 1) * widest,
          shape,
          flame,
          0.37,
          moment / 7,
          out
        );
        const cover = Math.min(1, Math.max(hides, out[0], out[1], out[2]));
        for (const c of [0, 1, 2] as const) {
          out[c] = cover > 0 ? Math.min(1, out[c] / cover) : 0;
        }
        return cover;
      })
    );
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const before = (length * PLUME_BOX.before) / shape.long;
    const half = (widest * fire.radius * focalPx * 2) / (a.depth + b.depth);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, fire.heat);
    ctx.translate(a.x, a.y);
    ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
    ctx.drawImage(made, -before, -half, length + before, half * 2);
    ctx.restore();
  }

  smoke(fire: HangarSmoke, at: Spot, from: Spot, focalPx: number): void {
    if (fire.cover < 0.01) {
      return;
    }
    const { ctx } = this;
    const { size, seeds, steps, brightest } = SMOKE;
    const seed = Math.floor(fire.seed * 7.3) % seeds;
    // Its light in steps, so its pictures can be kept, but always the flame's own hue.
    const stepped = (value: number) =>
      (Math.min(steps, Math.round((value / brightest) * steps)) * brightest) / steps;
    const most = Math.max(...fire.lit, 1e-3);
    const engines = stepped(most);
    const hue = fire.lit.map((value) => (engines > 0 ? Math.round((value / most) * 8) / 8 : 0));
    const bay = stepped(fire.ambient);
    const made = this.kept(`smoke ${seed} ${engines} ${hue.join()} ${bay}`, () => {
      const light = { engines: 0, bay: 0 };
      return picture(size, size, (u, v, out) => {
        const [x, y] = [(u * 2 - 1) * SMOKE_BOX, (1 - v * 2) * SMOKE_BOX];
        const dense = smokeAt(x, y, seed + 0.4, 1, 0, light);
        for (const c of [0, 1, 2] as const) {
          const own = engines * (hue[c] as number) * light.engines;
          out[c] = Math.min(1, own + SMOKE_GREY[c] * bay * light.bay);
        }
        return dense;
      });
    });
    const half = (fire.radius * SMOKE_BOX * focalPx) / at.depth;
    ctx.save();
    ctx.globalAlpha = Math.min(1, fire.cover);
    ctx.translate(at.x, at.y);
    ctx.rotate(Math.atan2(from.y - at.y, from.x - at.x));
    ctx.drawImage(made, -half, -half, half * 2, half * 2);
    ctx.restore();
  }

  private kept(key: string, make: () => OffscreenCanvas): OffscreenCanvas {
    let known = this.pictures.get(key);
    if (!known) {
      known = make();
      this.pictures.set(key, known);
    }
    return known;
  }
}
