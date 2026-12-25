/**
 * Hot air over the pad while the engines burn at it: what stands behind it wavers. The picture so
 * far is drawn again over itself, each point from a little way off. Both backends bend it by
 * `shimmerAt`.
 */

import { glslFloat } from '../scene/shading';

export interface StageShimmer {
  /** The box of air on screen, in CSS pixels, whole inside the viewport. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 0 still air, 1 the most it wavers. */
  readonly strength: number;
  readonly time: number;
}

/** The most a point is moved, as a share of the box's height, and the waves that move it. */
const MOST = 0.0075;
const WAVES = { up: [46, 83], across: [9, 21], rise: [17, 29] } as const;

/** How far aside the picture at (`u`, `v`) of the box is taken from, as a share of its height. */
function shimmerAt(u: number, v: number, time: number): number {
  const [ux, vy] = [u * 2 - 1, v * 2 - 1];
  const near = Math.max(0, 1 - ux * ux - vy * vy);
  const { up, across, rise } = WAVES;
  return (
    MOST *
    near *
    (Math.sin(v * up[0] + time * rise[0] + Math.sin(u * across[0]) * 1.7) +
      0.6 * Math.sin(v * up[1] + time * rise[1] - u * across[1]))
  );
}

/** GLSL twin of `shimmerAt`. */
export const SHIMMER_GLSL = `
float shimmerAt(vec2 uv, float time) {
  vec2 p = uv * 2.0 - 1.0;
  return ${glslFloat(MOST)} * max(0.0, 1.0 - dot(p, p))
    * (sin(uv.y * ${glslFloat(WAVES.up[0])} + time * ${glslFloat(WAVES.rise[0])} + sin(uv.x * ${glslFloat(WAVES.across[0])}) * 1.7)
      + 0.6 * sin(uv.y * ${glslFloat(WAVES.up[1])} + time * ${glslFloat(WAVES.rise[1])} - uv.x * ${glslFloat(WAVES.across[1])}));
}`;

/**
 * The twin's shimmer: the box's rows, each slid aside as its middle is. The rows come from one copy
 * of the box in `air`: a canvas drawn onto itself is copied whole for every row.
 */
export function paintShimmer(
  ctx: CanvasRenderingContext2D,
  air: CanvasRenderingContext2D,
  { x, y, width, height, strength, time }: StageShimmer,
  dpr: number
): void {
  const row = 3;
  const [left, top] = [Math.floor(x * dpr), Math.floor(y * dpr)];
  const across = Math.ceil((x + width) * dpr) - left;
  const down = Math.ceil((y + height) * dpr) - top;
  if (across < 1 || down < 1) {
    return;
  }
  if (air.canvas.width < across || air.canvas.height < down) {
    air.canvas.width = Math.max(air.canvas.width, across);
    air.canvas.height = Math.max(air.canvas.height, down);
  }
  air.globalCompositeOperation = 'copy';
  air.drawImage(ctx.canvas, left, top, across, down, 0, 0, across, down);
  for (let at = 0; at + row <= height; at += row) {
    const v = (at + row / 2) / height;
    const half = (Math.sqrt(Math.max(0, 1 - (v * 2 - 1) ** 2)) * width) / 2;
    const slide = shimmerAt(0.5, v, time) * strength * height;
    if (half < 4 || Math.abs(slide) < 0.15) {
      continue;
    }
    const from = x + width / 2 - half;
    ctx.drawImage(
      air.canvas,
      (from + slide) * dpr - left,
      (y + at) * dpr - top,
      half * 2 * dpr,
      row * dpr,
      from,
      y + at,
      half * 2,
      row
    );
  }
}
