import type { Position, ShipKitId } from '../../shared-types';
import { PALETTE } from '../constants';
import { hexToRgba } from '../utils/colorUtils';
import type { DrawingContext } from './drawingContext';

/**
 * The Wiki art's hull-local holds, aft of the cockpit and clear of the equipped
 * tool. In play the lit containers on the Hauler's deck (`scene/shipLight.ts`) show the load.
 */
const CARGO_BAYS: Record<
  ShipKitId,
  { forward: number; length: number; width: number; columns: number; rows: number }
> = {
  scout: { forward: -0.4, length: 0.3, width: 0.6, columns: 2, rows: 2 },
  hauler: { forward: -0.6, length: 0.4, width: 0.52, columns: 4, rows: 3 },
};

/** Flat Wiki demonstration art: cargo crates fill the bay from aft to fore as the hold fills. */
export function drawCargoHoldArtwork(
  ctx: DrawingContext,
  {
    position,
    radius,
    angle,
    kitId,
    color,
    fraction,
    now,
  }: {
    position: Position;
    radius: number;
    angle: number;
    kitId: ShipKitId;
    color: string;
    fraction: number;
    now: number;
  }
): void {
  const fill = Math.max(0, Math.min(1, fraction));
  const full = fill >= 1;
  const bay = CARGO_BAYS[kitId];
  const x = bay.forward * radius;
  const y = (-bay.width * radius) / 2;
  const width = bay.length * radius;
  const height = bay.width * radius;
  const inset = Math.min(0.6, width * 0.1);
  const gap = Math.min(0.8, width * 0.08);
  const cellWidth = (width - inset * 2 - gap * (bay.columns - 1)) / bay.columns;
  const cellHeight = (height - inset * 2 - gap * (bay.rows - 1)) / bay.rows;

  ctx.save();
  ctx.translate(position.x, position.y);
  // Match hullOutlines' +forward/-screen-y projection.
  ctx.rotate(-angle);
  ctx.fillStyle = hexToRgba(PALETTE.BG, 0.95);
  ctx.fillRect(x, y, width, height);
  ctx.lineWidth = full ? 1 : 0.65;
  ctx.strokeStyle = full ? PALETTE.LOOT : hexToRgba(color, 0.7);
  ctx.strokeRect(x, y, width, height);
  for (let cell = 0; cell < bay.columns * bay.rows; cell++) {
    const column = Math.floor(cell / bay.rows);
    const row = cell % bay.rows;
    const cellX = x + inset + column * (cellWidth + gap);
    const cellY = y + inset + row * (cellHeight + gap);
    ctx.fillStyle = hexToRgba(color, 0.12);
    ctx.fillRect(cellX, cellY, cellWidth, cellHeight);
    const covered = Math.min(1, Math.max(0, fill * bay.columns * bay.rows - cell));
    if (covered > 0) {
      ctx.fillStyle = hexToRgba(PALETTE.LOOT, full ? 0.8 + 0.2 * Math.sin(now / 250) : 0.9);
      ctx.fillRect(cellX, cellY, cellWidth * covered, cellHeight);
    }
  }
  ctx.restore();
}
