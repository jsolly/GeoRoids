import { PALETTE } from '../../constants';
import { hexToRgba } from '../../utils/colorUtils';
import { formatRange, HUD_INK, labelFont } from './hudStyle';

/** One sweep of the radar arm takes this long. */
const SWEEP_MS = 3200;
const BEZEL_FACETS = 16;
const SWEEP_SLICES = 6;
const SWEEP_SPAN = 0.9;

/** Width of the faceted bezel ring outside the radar disc. */
function radarBezelWidth(size: number): number {
  return Math.max(5, Math.round(size * 0.045));
}

/**
 * The radar's housing, drawn under the marks: a drop shadow, a faceted bezel ring lit from the
 * upper left with a crew-teal rim on its lower right, then the glass disc with faint range rings
 * and a crosshair.
 */
export function drawRadarHousing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rim: string
): void {
  const bezel = radarBezelWidth(radius * 2);
  const outer = radius + bezel;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx + 3, cy + 4, outer, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 6, 0.45)';
  ctx.fill();

  // Faceted bezel: each facet shaded by how squarely it faces the key light.
  for (let i = 0; i < BEZEL_FACETS; i++) {
    const a0 = (i / BEZEL_FACETS) * Math.PI * 2;
    const a1 = ((i + 1) / BEZEL_FACETS) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    const facing = -0.55 * Math.cos(mid) - 0.62 * Math.sin(mid);
    const light = 0.5 + (0.5 * facing) / 0.83;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a0) * outer, cy + Math.sin(a0) * outer);
    ctx.lineTo(cx + Math.cos(a1) * outer, cy + Math.sin(a1) * outer);
    ctx.lineTo(cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius);
    ctx.lineTo(cx + Math.cos(a0) * radius, cy + Math.sin(a0) * radius);
    ctx.closePath();
    ctx.fillStyle = `rgb(${Math.round(14 + light * 44)}, ${Math.round(20 + light * 52)}, ${Math.round(36 + light * 66)})`;
    ctx.fill();
  }
  // Rim light on the lower-right arc, in the pilot's crew color.
  ctx.beginPath();
  ctx.arc(cx, cy, outer - 0.75, -0.15 * Math.PI, 0.75 * Math.PI);
  ctx.strokeStyle = hexToRgba(rim, 0.75);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, outer - 0.5, 0.95 * Math.PI, 1.55 * Math.PI);
  ctx.strokeStyle = HUD_INK.bevel;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Twelve bezel ticks; north is long and bright.
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const north = i === 0;
    const inner = radius + (north ? 0.5 : bezel * 0.45);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (outer - 1.5), cy + Math.sin(a) * (outer - 1.5));
    ctx.strokeStyle = north ? HUD_INK.text : 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = north ? 2 : 1;
    ctx.stroke();
  }

  // Glass disc, opaque so nothing on the playfield shows through, lit from the upper left and
  // falling to the void at its rim so the marks sit in a clean, deep bowl.
  const glass = ctx.createRadialGradient(
    cx - radius * 0.25,
    cy - radius * 0.3,
    radius * 0.05,
    cx,
    cy,
    radius
  );
  glass.addColorStop(0, '#16304B');
  glass.addColorStop(0.55, '#0C1A2E');
  glass.addColorStop(1, PALETTE.BG);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.restore();
}

/** The half-range ring and a short crosshair, under the marks. */
export function drawRadarGrid(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
) {
  ctx.save();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, radius / 2, 0, Math.PI * 2);
  ctx.moveTo(cx - radius, cy);
  ctx.lineTo(cx - radius * 0.86, cy);
  ctx.moveTo(cx + radius * 0.86, cy);
  ctx.lineTo(cx + radius, cy);
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx, cy - radius * 0.86);
  ctx.moveTo(cx, cy + radius * 0.86);
  ctx.lineTo(cx, cy + radius);
  ctx.stroke();
  ctx.restore();
}

/** The sweeping arm: a quiet wedge of light that never competes with a mark. */
export function drawRadarSweep(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ink: string,
  now: number
): void {
  const lead = ((now % SWEEP_MS) / SWEEP_MS) * Math.PI * 2 - Math.PI / 2;
  ctx.save();
  for (let i = 0; i < SWEEP_SLICES; i++) {
    const a1 = lead - (i / SWEEP_SLICES) * SWEEP_SPAN;
    const a0 = lead - ((i + 1) / SWEEP_SLICES) * SWEEP_SPAN;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, a0, a1);
    ctx.closePath();
    ctx.fillStyle = hexToRgba(ink, 0.07 * (1 - i / SWEEP_SLICES));
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(lead) * radius, cy + Math.sin(lead) * radius);
  ctx.strokeStyle = hexToRgba(ink, 0.22);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

/** North and the dial's range, each on its own plate on the bezel so the plot stays clean. */
export function drawRadarLegend(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  worldRadius: number,
  compact: boolean
): void {
  const ring = radius + radarBezelWidth(radius * 2) / 2;
  const px = compact ? 11 : 10.5;
  ctx.save();
  ctx.font = labelFont(px);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  bezelPlate(ctx, 'N', cx, cy - ring, px, HUD_INK.text);
  bezelPlate(ctx, formatRange(worldRadius), cx, cy + ring, px, '#C6D3E3');
  ctx.restore();
}

function bezelPlate(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
  ink: string
): void {
  const width = ctx.measureText(text).width + px;
  const height = px * 1.4;
  ctx.beginPath();
  ctx.roundRect(x - width / 2, y - height / 2, width, height, 3);
  ctx.fillStyle = '#0B1526';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 197, 230, 0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y + 0.5);
}
