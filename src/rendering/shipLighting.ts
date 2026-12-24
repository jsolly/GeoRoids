import { GLOWTOY } from '../../shared/glowtoy';
import type { MapAsset, Position } from '../../shared-types';
import type { Ship } from '../entities/ship/Ship';
import { getWorldRemains } from '../network/worldExploration';
import { canvasManager } from './canvasSurface';
import type { DrawingContext } from './drawingContext';

/**
 * The headlight cone: nested wedges narrowing toward the beam's axis, so its
 * light falls off toward the edges instead of ending on a hard line across the
 * floor. A teammate's cone is dimmer than your own, so three pilots' beams
 * never slice the floor into flat polygons.
 */
const HEADLIGHT = {
  /** Half angles (radians) of the nested wedges, widest first. */
  wedges: [0.42, 0.34, 0.26, 0.18],
  /** Light at the beam's root, summed over the wedges, for your ship and a teammate's. */
  own: 0.12,
  teammate: 0.06,
} as const;

/** Opaque wreck silhouettes clip only the cone, leaving the rest of the scene untouched. */
function drawHeadlight(
  ctx: DrawingContext & Pick<CanvasRenderingContext2D, 'clip' | 'createLinearGradient'>,
  at: Position,
  angle: number,
  scale: number,
  ghosts: readonly Position[],
  strength: number
): void {
  const range = GLOWTOY.headlightRange * scale;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(-angle);
  const light = ctx.createLinearGradient(0, 0, range, 0);
  const layer = strength / HEADLIGHT.wedges.length;
  light.addColorStop(0, `rgba(165,214,234,${layer.toFixed(4)})`);
  light.addColorStop(1, 'rgba(165,214,234,0)');
  ctx.fillStyle = light;
  for (const half of HEADLIGHT.wedges) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(range, -range * Math.tan(half));
    ctx.lineTo(range, range * Math.tan(half));
    ctx.closePath();
    ctx.fill();
  }
  // Wreck shadows are clipped to the widest wedge.
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(range, -range * Math.tan(HEADLIGHT.wedges[0]));
  ctx.lineTo(range, range * Math.tan(HEADLIGHT.wedges[0]));
  ctx.closePath();
  ctx.clip();
  for (const ghost of ghosts) {
    const dx = ghost.x - at.x;
    const dy = ghost.y - at.y;
    const x = dx * Math.cos(angle) - dy * Math.sin(angle);
    const y = dx * Math.sin(angle) + dy * Math.cos(angle);
    const radius = 20 * scale;
    if (x < radius || x > range || Math.abs(y) > x * 0.5 + radius) {
      continue;
    }
    const far = range / x;
    ctx.fillStyle = 'rgba(3,7,13,0.65)';
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.lineTo(range, (y - radius) * far);
    ctx.lineTo(range, (y + radius) * far);
    ctx.lineTo(x, y + radius);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export function drawShipHeadlights(viewer: Position, ships: readonly Ship[], own: Ship): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }
  const scale = canvasManager.getPlayfieldScale();
  const viewport = canvasManager.getViewportSize();
  const ghosts = getWorldRemains()
    .filter((asset: MapAsset) => asset.kind === 'ship-remains')
    .map((asset) => canvasManager.worldToScreen(asset.position, viewer));
  for (const ship of ships) {
    if (ship.exploding || ship.health <= 0 || ship.furnaceTransit) {
      continue;
    }
    const at = canvasManager.worldToScreen(ship.position, viewer);
    const padding = GLOWTOY.headlightRange * scale;
    if (
      at.x < -padding ||
      at.y < -padding ||
      at.x > viewport.width + padding ||
      at.y > viewport.height + padding
    ) {
      continue;
    }
    drawHeadlight(
      ctx,
      at,
      ship.angle,
      scale,
      ghosts,
      ship === own ? HEADLIGHT.own : HEADLIGHT.teammate
    );
  }
}
