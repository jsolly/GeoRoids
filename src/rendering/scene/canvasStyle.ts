/** The Canvas 2D surface the scene's twin paints on, and its cached color strings. */

import { tonemapShoulder } from './shading';

export type SceneCanvasContext = Pick<
  CanvasRenderingContext2D,
  | 'arc'
  | 'beginPath'
  | 'clip'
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

const colorStyles = new Map<number, string>();

/** Display color (0..1+, tonemapped) as a cached CSS color string. */
export function colorStyle(r: number, g: number, b: number, alpha = 1): string {
  const ri = Math.round(Math.min(1, Math.max(0, tonemapShoulder(r))) * 255);
  const gi = Math.round(Math.min(1, Math.max(0, tonemapShoulder(g))) * 255);
  const bi = Math.round(Math.min(1, Math.max(0, tonemapShoulder(b))) * 255);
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
