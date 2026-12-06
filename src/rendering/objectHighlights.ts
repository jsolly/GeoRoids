import type { Player } from '../entities/player/Player';
import { interactionTargets } from '../input/objectActions';
import { selectedObjectId } from '../input/touchControls';
import { shouldUseTouchControls } from '../ui/viewportChrome';
import { canvasManager } from './canvasSurface';

/**
 * Draw in HUD coordinates so hit targets and markers agree during Scan zoom. Object rings mark
 * what a right-click or O can act on, so touch pilots, who have no object menu, do not see them.
 */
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
  if (!shouldUseTouchControls()) {
    for (const object of interactionTargets(p)) {
      const at = project(object.position);
      ctx.strokeStyle =
        object.id === selectedObjectId() ? 'rgba(134,218,225,0.75)' : 'rgba(134,218,225,0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(at.x, at.y, Math.max(8, object.radius * scale + 4), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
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
