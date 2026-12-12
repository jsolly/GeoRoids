import type { Position } from '../../../shared-types';
import { canvasManager } from '../../rendering/canvasSurface';
import type { SatellitePickup } from './SatellitePickup';
import { drawSatelliteHealth } from './satelliteHealthRenderer';
import { drawSatellitePickupGlow } from './satellitePickupGlow';

export function drawSatellitePickups(pickups: SatellitePickup[], viewer: Position): void {
  for (const pickup of pickups) {
    if ((pickup.state === 'loose' || pickup.state === 'orbiting') && pickup.health > 0) {
      drawSatellitePickup(pickup, viewer);
    }
  }
}

function drawSatellitePickup(pickup: SatellitePickup, viewer: Position): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }

  const screen = canvasManager.worldToScreen(pickup.position, viewer);
  const radius = Math.max(5, pickup.radius * canvasManager.getPlayfieldScale());
  // The lit hardware is a scene mesh; this pass paints its pickup glow and health.
  drawSatellitePickupGlow(ctx, pickup, screen, radius);
  drawSatelliteHealth(ctx, pickup, screen, radius);
}
