import { PALETTE, STEERING } from '../constants';
import type { Ship } from '../entities/ship/Ship';
import { canvasManager } from './canvasSurface';
import { PLAYFIELD_CLOSE_SCALE } from './playfieldCamera';

/** Screen-pixel distance from ship center to the heading caret tip. */
function headingCueTipDistance(scaledShipRadius: number): number {
  return Math.max(STEERING.ARROW_DISTANCE_PX, scaledShipRadius + 32);
}

const HEADING_CUE_ALPHA = 0.5;

const shipScreen = { x: 0, y: 0 };

/**
 * The current travel heading stays visible beyond a finger resting on the hull.
 * It rides on the ship where the camera frames it, which leads and lags the
 * screen centre, projected like every other overlay in the same layer.
 */
export function drawHeadingCue(ctx: CanvasRenderingContext2D, ship: Ship): void {
  if (ship.exploding || ship.health <= 0) {
    return;
  }
  const tip = headingCueTipDistance(ship.r * PLAYFIELD_CLOSE_SCALE);
  canvasManager.worldToScreenInto(shipScreen, ship.position, ship.position);
  ctx.save();
  // Quieter than the hull it points for: the ship is what the eye lands on.
  ctx.globalAlpha = HEADING_CUE_ALPHA;
  ctx.translate(shipScreen.x, shipScreen.y);
  ctx.rotate(-ship.angle);
  ctx.beginPath();
  ctx.moveTo(tip - STEERING.ARROW_LENGTH_PX, -STEERING.ARROW_HALF_WIDTH_PX);
  ctx.lineTo(tip, 0);
  ctx.lineTo(tip - STEERING.ARROW_LENGTH_PX, STEERING.ARROW_HALF_WIDTH_PX);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = PALETTE.BG;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = PALETTE.HUD;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}
