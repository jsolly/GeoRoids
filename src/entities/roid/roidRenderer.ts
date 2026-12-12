import { isColossalAsteroid } from '../../../shared/asteroidScale';
import { ROID } from '../../../shared/constants/gameplay';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { PALETTE, VISUAL } from '../../constants';
import type { Ship } from '../../entities/ship/Ship';
import { canvasManager } from '../../rendering/canvasSurface';
import type { DrawingContext } from '../../rendering/drawingContext';
import { drawingOffsets } from '../../rendering/playfieldCamera';
import { latchShudderOffset } from './latchShudder';
import type { Roid } from './Roid';

const roidScreen = { x: 0, y: 0 };
const latchShudders = new Map<string, number>();

export function recordAsteroidLatch(id: string, now = performance.now()): void {
  latchShudders.set(id, now);
}

/** Sideways kick of a freshly latched rock's drawn pose; its simulated pose never moves. */
export function asteroidLatchKick(id: string, now: number): number {
  const startedAt = latchShudders.get(id);
  if (startedAt === undefined || now - startedAt >= 240) {
    return 0;
  }
  return latchShudderOffset(now - startedAt);
}

export function clearAsteroidLatches(): void {
  latchShudders.clear();
}

export function getRoidStrokeWidth(
  radius: number
):
  | typeof VISUAL.ROID_STROKE_COLOSSAL
  | typeof VISUAL.ROID_STROKE_LARGE
  | typeof VISUAL.ROID_STROKE_MEDIUM
  | typeof VISUAL.ROID_STROKE_SMALL {
  if (isColossalAsteroid(radius)) {
    return VISUAL.ROID_STROKE_COLOSSAL;
  }
  if (radius >= ROID.SIZE * 0.8) {
    return VISUAL.ROID_STROKE_LARGE;
  }
  if (radius >= ROID.SIZE * 0.4) {
    return VISUAL.ROID_STROKE_MEDIUM;
  }
  return VISUAL.ROID_STROKE_SMALL;
}

/** Skip a pose that would throw during path construction and crash the frame. */
export function canDrawAsteroid(roid: {
  position: { x: number; y: number };
  r: number;
  angle: number;
  offsets: number[];
}): boolean {
  const offsets = drawingOffsets(roid.offsets);
  return (
    Number.isFinite(roid.position.x) &&
    Number.isFinite(roid.position.y) &&
    Number.isFinite(roid.r) &&
    Number.isFinite(roid.angle) &&
    Number.isFinite(offsets[0])
  );
}

export function reflectiveFacetCueCount(energy: number, maxEnergy: number): number {
  if (!Number.isFinite(energy) || !Number.isFinite(maxEnergy) || maxEnergy <= 0) {
    return 1;
  }
  return Math.max(1, Math.min(3, Math.ceil((Math.max(0, energy) / maxEnergy) * 3)));
}

function drawReflectiveCue(
  ctx: DrawingContext,
  radius: number,
  energy: number,
  maxEnergy: number
): void {
  const count = reflectiveFacetCueCount(energy, maxEnergy);
  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = PALETTE.ROID;
  ctx.lineWidth = Math.max(0.7, Math.min(1.1, radius * 0.055));
  ctx.lineCap = 'round';
  for (let index = 0; index < count; index += 1) {
    const angle = -Math.PI * 0.72 + index * Math.PI * 0.72;
    const inner = radius * 0.22;
    const outer = radius * (0.5 + index * 0.06);
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
    ctx.stroke();
  }
}

/** Three tight contour lines hug a surge rock: the ring it will release. */
function drawSurgeCue(ctx: DrawingContext, radius: number): void {
  ctx.strokeStyle = PALETTE.SURGE;
  ctx.lineWidth = Math.max(0.7, Math.min(1.1, radius * 0.05));
  for (let index = 0; index < 3; index += 1) {
    ctx.globalAlpha = 0.62 - index * 0.16;
    ctx.beginPath();
    ctx.arc(0, 0, radius * (1.18 + index * 0.14), 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Draw only sparse, screen-readable metadata cues; the rock remains an outline. */
export function drawRoidInteractionCues(
  ctx: DrawingContext,
  roid: Pick<Roid, 'phenomenon' | 'surge'>,
  radius: number,
  centerX = 0,
  centerY = 0
): void {
  if (!(radius > 0) || !Number.isFinite(radius)) {
    return;
  }
  const phenomenon = roid.phenomenon;
  if (!phenomenon && roid.surge !== true) {
    return;
  }
  ctx.save();
  // Cue geometry is authored around the origin so each marker stays aligned
  // with its rock after the world-to-screen projection.
  ctx.translate(centerX, centerY);
  if (phenomenon?.kind === 'reflective') {
    drawReflectiveCue(ctx, radius, phenomenon.energy, phenomenon.maxEnergy);
  }
  if (roid.surge === true) {
    drawSurgeCue(ctx, radius);
  }
  ctx.restore();
}

/** Guidance heading is independent of the asteroid silhouette's spin. */
function drawAsteroidBoost(
  ctx: DrawingContext,
  roid: Roid,
  x: number,
  y: number,
  radius: number
): void {
  const boost = roid.boost;
  if (!boost) {
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-boost.angle);
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = PALETTE.LOOT;
  ctx.beginPath();
  ctx.moveTo(-radius - 5, -4);
  ctx.lineTo(-radius + 2, -4);
  ctx.lineTo(-radius + 2, 4);
  ctx.lineTo(-radius - 5, 4);
  ctx.stroke();
  if (boost.phase === 'armed') {
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(radius + 5, 0);
    ctx.lineTo(radius + 38, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(radius + 31, -5);
    ctx.lineTo(radius + 38, 0);
    ctx.lineTo(radius + 31, 5);
    ctx.stroke();
  } else {
    const length = 24 + Math.sin(performance.now() / 65) * 5;
    ctx.beginPath();
    ctx.moveTo(-radius - 5, -4);
    ctx.lineTo(-radius - length, 0);
    ctx.lineTo(-radius - 5, 4);
    ctx.stroke();
    ctx.strokeStyle = PALETTE.LASER_LOCAL;
    ctx.beginPath();
    ctx.moveTo(-radius - 5, 0);
    ctx.lineTo(-radius - length * 0.6, 0);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawRoidsRelative(ship: Ship, roids: readonly Roid[]): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }

  const scale = canvasManager.getPlayfieldScale();
  const viewport = canvasManager.getViewportSize();
  const viewW = viewport.width;
  const viewH = viewport.height;

  const now = performance.now();
  for (const [id, startedAt] of latchShudders) {
    if (now - startedAt >= 240) {
      latchShudders.delete(id);
    }
  }
  for (const roid of roids) {
    if (!canDrawAsteroid(roid)) {
      continue;
    }

    const screenPos = canvasManager.worldToScreenInto(roidScreen, roid.position, ship.position);
    const latchStart = latchShudders.get(roid.id);
    if (latchStart !== undefined) {
      const kick = latchShudderOffset(now - latchStart);
      screenPos.x += kick;
      screenPos.y += kick * 0.35;
    }
    const r = roid.r * scale;
    if (
      screenPos.x < -r ||
      screenPos.y < -r ||
      screenPos.x > viewW + r ||
      screenPos.y > viewH + r
    ) {
      continue;
    }
    if (!isAsteroidLit(roid)) {
      continue;
    }
    if (roid.glowtoy) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, roid.glowtoy.charge * 2);
      ctx.strokeStyle = '#a2ffcf';
      ctx.lineWidth = 1 + roid.glowtoy.charge * 2;
      ctx.beginPath();
      ctx.arc(screenPos.x, screenPos.y, r + 5 + roid.glowtoy.charge * 8, 0, Math.PI * 2);
      ctx.stroke();
      if (!roid.glowtoy.cacheRevealed && roid.glowtoy.charge >= 0.7) {
        const cache = canvasManager.worldToScreen(roid.glowtoy.cachePosition, ship.position);
        ctx.setLineDash([2, 12]);
        ctx.beginPath();
        ctx.moveTo(screenPos.x, screenPos.y);
        ctx.lineTo(cache.x, cache.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
    // The faceted, mineral-lit body is a scene rock; this pass paints only its cues.
    if (roid.supply) {
      ctx.save();
      ctx.fillStyle = '#78dddc';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Supply · ${roid.supply.value} ore`, screenPos.x, screenPos.y - r - 16);
      ctx.restore();
    }
    if (roid.contourRider) {
      ctx.save();
      ctx.strokeStyle = '#a4eeff';
      ctx.lineWidth = 1.5;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(
          screenPos.x,
          screenPos.y,
          r + 5,
          side > 0 ? -0.6 : Math.PI - 0.6,
          side > 0 ? 0.6 : Math.PI + 0.6
        );
        ctx.stroke();
      }

      ctx.restore();
    }
    drawRoidInteractionCues(ctx, roid, r, screenPos.x, screenPos.y);
    drawAsteroidBoost(ctx, roid, screenPos.x, screenPos.y, r);
  }
}
