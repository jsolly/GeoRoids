/** The Canvas 2D surface the scene's twin paints on, and its cached color strings. */

import { tonemapShoulder } from './shading';

export type SceneCanvasContext = Pick<
  CanvasRenderingContext2D,
  | 'arc'
  | 'beginPath'
  | 'clip'
  | 'closePath'
  | 'createLinearGradient'
  | 'createPattern'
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
  | 'rotate'
  | 'save'
  | 'setTransform'
  | 'strokeStyle'
  | 'transform'
  | 'translate'
> & {
  fill(): void;
  stroke(): void;
};

const colorStyles = new Map<number, string>();

/** Display color (0..1+, tonemapped) as a cached CSS color string. */
export function colorStyle(r: number, g: number, b: number, alpha = 1): string {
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
export function lineLight(r: number, g: number, b: number, alpha: number): string | null {
  const steps = (Math.min(1, Math.max(0, alpha)) * 255) / LINE_LIGHT_STEP;
  const byte = (value: number) => {
    const added = Math.round(Math.min(1, Math.max(0, tonemapShoulder(value))) * steps);
    return Math.min(255, added * LINE_LIGHT_STEP);
  };
  const [ri, gi, bi] = [byte(r), byte(g), byte(b)];
  return ri + gi + bi === 0 ? null : byteStyle(ri, gi, bi, 1);
}
