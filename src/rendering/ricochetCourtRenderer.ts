import { WIRE_PALETTE } from '../../shared/constants/gameplay';
import { COURT_REFLECTORS, RICOCHET_COURT } from '../../shared/ricochetCourt';
import type { Position } from '../../shared-types';
import { PALETTE } from '../constants';
import { hexToRgba } from '../utils/colorUtils';
import { canvasManager } from './canvasSurface';
import { labelFont, valueFont } from './hud/hudStyle';
import { PLAYFIELD_CLOSE_SCALE } from './playfieldCamera';

const courtScreen = { x: 0, y: 0 };
/** Open corners, rather than a closed boundary, identify the fly-through court on maps. */
export function drawCourtMapMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number
): void {
  ctx.save();
  ctx.translate(x, y);
  const scale = radius / RICOCHET_COURT.radius;
  ctx.strokeStyle = WIRE_PALETTE.REMOTE;
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const reflector of COURT_REFLECTORS) {
    ctx.moveTo(
      (reflector.start.x - RICOCHET_COURT.center.x) * scale,
      (reflector.start.y - RICOCHET_COURT.center.y) * scale
    );
    ctx.lineTo(
      (reflector.end.x - RICOCHET_COURT.center.x) * scale,
      (reflector.end.y - RICOCHET_COURT.center.y) * scale
    );
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * The court's name plate, on the HUD canvas. Its reflector panels and emitters are
 * scene floor lines the scene builder emits.
 */
export function drawRicochetCourtLabels(viewer: Position): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }
  const viewport = canvasManager.getViewportSize();
  const center = canvasManager.worldToScreenInto(courtScreen, RICOCHET_COURT.center, viewer);
  const radius = RICOCHET_COURT.radius * PLAYFIELD_CLOSE_SCALE + 40;
  if (
    center.x + radius < 0 ||
    center.x - radius > viewport.width ||
    center.y + radius < 0 ||
    center.y - radius > viewport.height
  ) {
    return;
  }
  ctx.save();
  try {
    ctx.translate(center.x, center.y);
    ctx.scale(PLAYFIELD_CLOSE_SCALE, PLAYFIELD_CLOSE_SCALE);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = valueFont(12.5, 700);
    ctx.fillStyle = hexToRgba(WIRE_PALETTE.REMOTE, 0.55);
    ctx.fillText(RICOCHET_COURT.name.toUpperCase(), 0, -100);
    ctx.font = labelFont(10);
    ctx.fillStyle = hexToRgba(PALETTE.HUD, 0.4);
    ctx.fillText('BANK SHOTS • FLY THROUGH', 0, -80);
  } finally {
    ctx.restore();
  }
}
