import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import type { AsteroidMaterial } from '../../../shared-types';
import type { DrawingContext } from '../drawingContext';
import { HUD_INK } from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

/**
 * The solid marks the radar and the universe map share. Every mark is a filled shape cut out by
 * a dark keyline and lit from the upper left like the HUD's slabs, and each meaning keeps one
 * silhouette on both maps: a pilot is an arrow, ore is a cut gem in its mineral's color, danger is
 * a red triangle, and a furnace is a campfire (`furnaceMapMark.ts`).
 */
const MAP_KEYLINE = 'rgba(2, 5, 14, 0.92)';

function tracePilotArrow(
  ctx: DrawingContext,
  x: number,
  y: number,
  size: number,
  bearing: number
): void {
  const cos = Math.cos(bearing);
  const sin = Math.sin(bearing);
  ctx.beginPath();
  ctx.moveTo(x + cos * size, y + sin * size);
  for (const [fx, fy] of [
    [-0.8, 0.82],
    [-0.38, 0],
    [-0.8, -0.82],
  ] as const) {
    ctx.lineTo(x + (fx * cos - fy * sin) * size, y + (fx * sin + fy * cos) * size);
  }
  ctx.closePath();
}

/** Half the width of the dark edge round a pilot's arrow. */
const ARROW_EDGE = 2.25;

/** The ground a crewmate's arrow covers, dark edge included. */
export function crewArrowReach(size: number): number {
  return size + ARROW_EDGE;
}

/**
 * A pilot: a solid arrow in their callsign color pointing where they fly (`bearing` in canvas
 * radians, 0 = east, y down), cut out by a broad dark edge and lit on its upper-left wing. Only your
 * own arrow wears a white outline, so it is never taken for a crewmate's.
 */
export function drawPilotMark(
  ctx: DrawingContext,
  x: number,
  y: number,
  size: number,
  bearing: number,
  ink: string,
  you: boolean
): void {
  ctx.save();
  ctx.lineJoin = 'round';
  tracePilotArrow(ctx, x, y, size, bearing);
  ctx.strokeStyle = MAP_KEYLINE;
  ctx.lineWidth = ARROW_EDGE * 2;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fill();
  if (you) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    // The wing toward the upper-left light is lit near white, which finds the arrow in grey too,
    // and the one turned away falls into shade.
    const cos = Math.cos(bearing);
    const sin = Math.sin(bearing);
    const shaded = Math.sin(bearing - Math.PI / 4) < 0 ? 0.82 : -0.82;
    for (const [wing, light] of [
      [-shaded, 'rgba(255, 255, 255, 0.42)'],
      [shaded, 'rgba(0, 0, 24, 0.24)'],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(x + cos * size, y + sin * size);
      ctx.lineTo(x + (-0.8 * cos - wing * sin) * size, y + (-0.8 * sin + wing * cos) * size);
      ctx.lineTo(x - 0.38 * cos * size, y - 0.38 * sin * size);
      ctx.closePath();
      ctx.fillStyle = light;
      ctx.fill();
    }
  }
  ctx.restore();
}

/** A downed pilot: the medic's cross on a dark disc, `size` to the disc's rim. */
export function drawRescueMark(
  ctx: DrawingContext,
  x: number,
  y: number,
  size: number,
  ink: string
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20, 10, 2, 0.94)';
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.75;
  ctx.stroke();
  const arm = size * 0.56;
  const half = size * 0.2;
  ctx.fillStyle = ink;
  ctx.fillRect(x - arm, y - half, arm * 2, half * 2);
  ctx.fillRect(x - half, y - arm, half * 2, arm * 2);
  ctx.restore();
}

/** Where a pilot's ship was destroyed: a heavy red cross in a broken ring of their color, `size` to the ring. */
export function drawFallenMark(
  ctx: DrawingContext,
  x: number,
  y: number,
  size: number,
  ink: string
): void {
  ctx.save();
  ctx.beginPath();
  for (let quarter = 0; quarter < 4; quarter += 1) {
    const from = quarter * (Math.PI / 2) + 0.28;
    ctx.moveTo(x + Math.cos(from) * size, y + Math.sin(from) * size);
    ctx.arc(x, y, size, from, from + Math.PI / 2 - 0.56);
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1.75, size * 0.16);
  ctx.stroke();
  const arm = size * 0.5;
  ctx.beginPath();
  ctx.moveTo(x - arm, y - arm);
  ctx.lineTo(x + arm, y + arm);
  ctx.moveTo(x + arm, y - arm);
  ctx.lineTo(x - arm, y + arm);
  ctx.lineCap = 'butt';
  ctx.strokeStyle = MAP_KEYLINE;
  ctx.lineWidth = size * 0.52;
  ctx.stroke();
  ctx.strokeStyle = HUD_INK.danger;
  ctx.lineWidth = size * 0.34;
  ctx.stroke();
  ctx.restore();
}

/** Corners of the cut gem, clockwise from the top: a tall hexagon with a flat table. */
const GEM = [
  [-0.55, -0.85],
  [0.55, -0.85],
  [1, -0.1],
  [0, 1.05],
  [-1, -0.1],
] as const;

/** An ore deposit, or several close together merged into one larger gem. */
export function drawGemMark(
  ctx: DrawingContext,
  x: number,
  y: number,
  size: number,
  material: AsteroidMaterial
): void {
  const ink = asteroidMapInk(material);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const [index, [gx, gy]] of GEM.entries()) {
    if (index === 0) {
      ctx.moveTo(x + gx * size, y + gy * size);
    } else {
      ctx.lineTo(x + gx * size, y + gy * size);
    }
  }
  ctx.closePath();
  ctx.strokeStyle = MAP_KEYLINE;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fill();
  // The lit left table and the shaded right pavilion.
  ctx.beginPath();
  ctx.moveTo(x - 0.55 * size, y - 0.85 * size);
  ctx.lineTo(x + 0.1 * size, y - 0.85 * size);
  ctx.lineTo(x - 0.25 * size, y - 0.1 * size);
  ctx.lineTo(x - size, y - 0.1 * size);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + size, y - 0.1 * size);
  ctx.lineTo(x, y + 1.05 * size);
  ctx.lineTo(x + 0.2 * size, y - 0.1 * size);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0, 0, 16, 0.32)';
  ctx.fill();
  ctx.restore();
}

/** Danger: a solid red triangle, the only triangle standing on its base on either map. */
export function drawThreatMark(
  ctx: DrawingContext,
  x: number,
  y: number,
  size: number,
  ink: string = HUD_INK.danger
): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 0.95, y + size * 0.7);
  ctx.lineTo(x - size * 0.95, y + size * 0.7);
  ctx.closePath();
  ctx.strokeStyle = MAP_KEYLINE;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x, y + size * 0.7);
  ctx.lineTo(x - size * 0.95, y + size * 0.7);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.fill();
  ctx.restore();
}

/** Fill the current path in `ink` on the shared keyline. */
function fillCut(ctx: DrawingContext, ink: string): void {
  ctx.lineJoin = 'round';
  ctx.strokeStyle = MAP_KEYLINE;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fill();
}

/** Recoverable cargo: a strapped crate. */
export function drawCargoMark(ctx: DrawingContext, x: number, y: number, size: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - size * 0.85, y - size * 0.7, size * 1.7, size * 1.4);
  fillCut(ctx, HUD_INK.cargo);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.fillRect(x - size * 0.85, y - size * 0.7, size * 1.7, size * 0.35);
  ctx.fillStyle = 'rgba(40, 20, 0, 0.6)';
  ctx.fillRect(x - size * 0.16, y - size * 0.7, size * 0.32, size * 1.4);
  ctx.restore();
}

/** A satellite: a lilac bus between two solar wings, like the hardware in the world. */
export function drawSatelliteMark(ctx: DrawingContext, x: number, y: number, size: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - size * 1.15, y - size * 0.45, size * 0.75, size * 0.9);
  ctx.rect(x + size * 0.4, y - size * 0.45, size * 0.75, size * 0.9);
  ctx.rect(x - size * 0.28, y - size * 0.7, size * 0.56, size * 1.4);
  fillCut(ctx, WIRE_PALETTE.SATELLITE);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.fillRect(x - size * 0.28, y - size * 0.7, size * 0.56, size * 0.4);
  ctx.fillStyle = 'rgba(20, 0, 50, 0.4)';
  ctx.fillRect(x + size * 0.4, y - size * 0.05, size * 0.75, size * 0.5);
  ctx.fillRect(x - size * 1.15, y - size * 0.05, size * 0.75, size * 0.5);
  ctx.restore();
}

/** Remains worth nothing: two grey halves of a hull that has come apart. */
export function drawRemainsGlyph(ctx: DrawingContext, x: number, y: number, size: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x - size * 0.9, y + size * 0.7);
  ctx.lineTo(x - size * 0.35, y - size * 0.6);
  ctx.lineTo(x - size * 0.05, y + size * 0.4);
  ctx.closePath();
  ctx.moveTo(x + size * 0.15, y - size * 0.75);
  ctx.lineTo(x + size * 0.95, y + size * 0.1);
  ctx.lineTo(x + size * 0.25, y + size * 0.6);
  ctx.closePath();
  fillCut(ctx, '#8EA0B8');
  ctx.restore();
}

/** An unlit furnace lot: the campfire's ring, waiting for its flame. */
export function drawFoundationGlyph(ctx: DrawingContext, x: number, y: number, size: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fillStyle = MAP_KEYLINE;
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, size * 0.35, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.75)';
  ctx.fill();
  ctx.restore();
}

/** Ricochet Court: four corner walls round an open middle. */
export function drawCourtGlyph(ctx: DrawingContext, x: number, y: number, size: number): void {
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (let corner = 0; corner < 4; corner += 1) {
    const from = corner * (Math.PI / 2) + 0.3;
    ctx.moveTo(x + Math.cos(from) * size, y + Math.sin(from) * size);
    ctx.arc(x, y, size, from, from + Math.PI / 2 - 0.6);
  }
  ctx.strokeStyle = MAP_KEYLINE;
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}
