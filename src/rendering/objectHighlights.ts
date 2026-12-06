import type { Player } from '../entities/player/Player';
import { canvasManager } from './canvasSurface';

/** Draw in HUD coordinates so shield rings stay on their ships during Scan zoom. */
export function drawObjectHighlights(p: Player, players: readonly Player[]): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }
  const ship = p.ship;
  const frame = canvasManager.getViewportSize();
  const scale = canvasManager.readInputScale();
  const project = (point: { x: number; y: number }) => ({
    x: frame.width / 2 + (point.x - ship.position.x) * scale,
    y: frame.height / 2 + (point.y - ship.position.y) * scale,
  });
  ctx.save();
  for (const pilot of players) {
    if (pilot.ship.shieldFrames > 0) {
      const at = project(pilot.ship.position);
      ctx.strokeStyle = '#91dcff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(at.x, at.y, (pilot.ship.r + 8) * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}
