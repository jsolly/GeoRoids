import { isAsteroidMaterial } from '../../../shared/asteroidMaterials';
import type { AsteroidMaterial } from '../../../shared-types';
import { PALETTE } from '../../constants';
import type { DrawingContext } from '../../rendering/drawingContext';

type Point = readonly [number, number];
const DETAILS: Record<AsteroidMaterial, readonly (readonly Point[])[]> = {
  crystal: [
    [
      [0, -0.8],
      [0.55, 0],
      [0, 0.8],
      [-0.55, 0],
      [0, -0.8],
    ],
    [
      [0, -0.8],
      [0, 0.8],
    ],
  ],
  ice: [
    [
      [-0.72, 0.05],
      [-0.12, -0.22],
      [0.35, -0.7],
    ],
    [
      [-0.12, -0.22],
      [0.5, 0.43],
    ],
  ],
  metal: [
    [
      [-0.46, -0.37],
      [0.35, -0.42],
      [0.53, 0.24],
      [-0.27, 0.5],
      [-0.46, -0.37],
    ],
  ],
  rubble: [
    [
      [-0.62, -0.13],
      [-0.31, -0.49],
      [-0.04, -0.18],
      [-0.62, -0.13],
    ],
    [
      [0.12, 0.01],
      [0.48, -0.2],
      [0.53, 0.28],
    ],
    [
      [-0.32, 0.38],
      [-0.09, 0.2],
      [0.15, 0.58],
    ],
  ],
};

export function drawAsteroidMaterialDetails(
  ctx: DrawingContext,
  material: AsteroidMaterial,
  x: number,
  y: number,
  radius: number,
  rotation: number,
  healthFraction: number
): void {
  if (!(radius > 0) || !Number.isFinite(radius)) {
    return;
  }
  if (!isAsteroidMaterial(material)) {
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(radius, radius);
  ctx.strokeStyle = PALETTE.ROID;
  ctx.lineWidth = 0.85 / radius;
  ctx.globalAlpha = 0.62;
  ctx.shadowBlur = 0;
  for (const line of DETAILS[material]) {
    ctx.beginPath();
    for (let i = 0; i < line.length; i++) {
      const point = line[i];
      if (!point) {
        continue;
      }
      if (i === 0) {
        ctx.moveTo(point[0], point[1]);
      } else {
        ctx.lineTo(point[0], point[1]);
      }
    }
    ctx.stroke();
  }
  if (material === 'metal' && healthFraction < 1) {
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.moveTo(-0.22, -0.92);
    ctx.lineTo(-0.08, -0.51);
    ctx.lineTo(0.1, -0.26);
    if (healthFraction < 0.5) {
      ctx.lineTo(-0.08, 0.12);
      ctx.lineTo(0.2, 0.63);
    }
    ctx.stroke();
  }
  ctx.restore();
}
