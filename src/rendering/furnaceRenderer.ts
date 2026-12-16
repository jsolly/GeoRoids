import { WIRE_PALETTE } from '../../shared/constants/gameplay';
import { explorationCellAt, isCellExplored } from '../../shared/exploration';
import { CIVIC_LOTS, TOWN_HEARTH } from '../../shared/furnaces';
import type { Position } from '../../shared-types';
import { PALETTE } from '../constants';
import { getWorldExploration, worldFurnaces } from '../network/worldExploration';
import { hexToRgba } from '../utils/colorUtils';
import { formatPoints } from '../utils/formatPoints';
import { canvasManager } from './canvasSurface';
import type { DrawingContext } from './drawingContext';
import { labelFont, valueFont } from './hud/hudStyle';

const furnaceScreen = { x: 0, y: 0 };
const trailEmber = { x: 0, y: 0 };
const FURNACE_COLOR = WIRE_PALETTE.SATELLITE;
const FURNACE_LABEL_COLOR = PALETTE.HUD;

/**
 * Furnace and foundation names, painted on the HUD canvas above the lit scene so
 * text stays above ships, loot, lasers and neighbouring fire trails. The hearths,
 * Town Square, rings and conduits themselves are scene rows (`furnaceScene.ts`).
 */
export function drawFurnaceLabels(viewerPosition: Position): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }
  const scale = canvasManager.getPlayfieldScale();
  const viewport = canvasManager.getViewportSize();
  const reach = Math.hypot(viewport.width, viewport.height) / scale + 200;
  const exploration = getWorldExploration();
  for (const furnace of worldFurnaces.nearby(viewerPosition, reach)) {
    const cell = explorationCellAt(furnace.position);
    if (cell === null || !isCellExplored(exploration, cell)) {
      continue;
    }
    if (labelOnScreen(furnace.position, furnace.radius, viewerPosition)) {
      drawFurnaceLabel(
        ctx,
        furnaceScreen.x,
        furnaceScreen.y,
        furnace.radius * scale,
        furnace.name,
        furnace.id === TOWN_HEARTH.id ? 'STORE' : 'DELIVERY ZONE'
      );
    }
  }
  for (const lot of CIVIC_LOTS) {
    if (worldFurnaces.isLit(lot.id)) {
      continue;
    }
    if (Math.hypot(lot.position.x - viewerPosition.x, lot.position.y - viewerPosition.y) > reach) {
      continue;
    }
    if (labelOnScreen(lot.position, lot.radius, viewerPosition)) {
      drawFurnaceLabel(
        ctx,
        furnaceScreen.x,
        furnaceScreen.y,
        lot.radius * scale,
        lot.name,
        `SCORE ${formatPoints(lot.cost)}`
      );
    }
  }
}

/** Projects into `furnaceScreen` and reports whether the label could be on screen. */
function labelOnScreen(position: Position, worldRadius: number, viewer: Position): boolean {
  const screen = canvasManager.worldToScreenInto(furnaceScreen, position, viewer);
  const viewport = canvasManager.getViewportSize();
  const cull = worldRadius * canvasManager.getPlayfieldScale() * 5;
  return !(
    screen.x < -cull ||
    screen.y < -cull ||
    screen.x > viewport.width + cull ||
    screen.y > viewport.height + cull
  );
}

function drawFurnaceLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  name: string,
  subtitle: string
): void {
  ctx.save();
  ctx.strokeStyle = PALETTE.BG;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.fillStyle = hexToRgba(FURNACE_LABEL_COLOR, 0.82);
  ctx.font = valueFont(12, 700);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.strokeText(name, x, y - radius - 7);
  ctx.fillText(name, x, y - radius - 7);
  ctx.fillStyle = hexToRgba(FURNACE_COLOR, 0.72);
  ctx.font = labelFont(9.5);
  ctx.textBaseline = 'top';
  ctx.strokeText(subtitle, x, y + radius + 7);
  ctx.fillText(subtitle, x, y + radius + 7);
  ctx.restore();
}

function polylineLength(points: readonly Position[], count: number): number {
  let length = 0;
  for (let index = 0; index < count - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (!start || !end) {
      continue;
    }
    length += Math.hypot(end.x - start.x, end.y - start.y);
  }
  return length;
}

function pointAlongInto(
  out: Position,
  points: readonly Position[],
  count: number,
  distance: number
): void {
  let remaining = Math.max(0, distance);
  for (let index = 0; index < count - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (!start || !end) {
      continue;
    }
    const span = Math.hypot(end.x - start.x, end.y - start.y);
    if (remaining <= span || index === count - 2) {
      const t = span === 0 ? 1 : Math.min(1, remaining / span);
      out.x = start.x + (end.x - start.x) * t;
      out.y = start.y + (end.y - start.y) * t;
      return;
    }
    remaining -= span;
  }
  const last = points[count - 1];
  out.x = last?.x ?? 0;
  out.y = last?.y ?? 0;
}

function tracePolyline(ctx: DrawingContext, points: readonly Position[], count: number): void {
  const first = points[0];
  if (!first) {
    return;
  }
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let index = 1; index < count; index += 1) {
    const point = points[index];
    if (point) {
      ctx.lineTo(point.x, point.y);
    }
  }
}

/**
 * A burning furnace's pipeline on the minimap and universe map: a hot core with
 * embers running toward Town Square. `points` and `width` use the caller's
 * coordinate space.
 */
export function strokeFurnaceFireTrail(
  ctx: DrawingContext,
  points: readonly Position[],
  count: number,
  now: number,
  width: number,
  emberSpacing: number
): void {
  if (count < 2 || !(width > 0)) {
    return;
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  tracePolyline(ctx, points, count);
  ctx.strokeStyle = hexToRgba(PALETTE.DANGER, 0.72);
  ctx.lineWidth = width * 2.6;
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(PALETTE.LASER_LOCAL, 0.95);
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(PALETTE.LOOT, 1);
  ctx.lineWidth = Math.max(1, width * 0.45);
  ctx.stroke();
  const length = polylineLength(points, count);
  if (length > 0 && emberSpacing > 0) {
    const phase = ((now / 1000) * emberSpacing * 0.85) % emberSpacing;
    const radius = width * 0.9;
    for (let distance = phase; distance < length; distance += emberSpacing) {
      pointAlongInto(trailEmber, points, count, distance);
      ctx.fillStyle = hexToRgba(
        Math.floor(distance / emberSpacing) % 2 === 0 ? PALETTE.LASER_LOCAL : PALETTE.LOOT,
        0.95
      );
      ctx.beginPath();
      ctx.arc(trailEmber.x, trailEmber.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}
