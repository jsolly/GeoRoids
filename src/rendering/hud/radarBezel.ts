import { PALETTE } from '../../constants';
import { hexToRgba } from '../../utils/colorUtils';
import { formatRange, HUD_INK, labelFont, setTracking } from './hudStyle';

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

/** Range rings and a crosshair, under the marks. */
export function drawRadarGrid(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
) {
  ctx.save();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.13)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, radius / 3, 0, Math.PI * 2);
  ctx.moveTo(cx + (radius * 2) / 3, cy);
  ctx.arc(cx, cy, (radius * 2) / 3, 0, Math.PI * 2);
  ctx.moveTo(cx - radius, cy);
  ctx.lineTo(cx + radius, cy);
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx, cy + radius);
  ctx.stroke();
  ctx.restore();
}

/** The sweeping arm: a bright leading edge with a fading wedge behind it. */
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
    ctx.fillStyle = hexToRgba(ink, 0.12 * (1 - i / SWEEP_SLICES));
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(lead) * radius, cy + Math.sin(lead) * radius);
  ctx.strokeStyle = hexToRgba(ink, 0.55);
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.restore();
}

/** North letter on the bezel and the radar's range under it. */
export function drawRadarLegend(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  worldRadius: number,
  compact: boolean
): void {
  const bezel = radarBezelWidth(radius * 2);
  const px = compact ? 7.5 : 9;
  ctx.save();
  ctx.font = labelFont(px);
  setTracking(ctx, 0.12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // A small plate behind the N so it reads over the bezel.
  const ny = cy - radius - bezel - px * 0.9;
  ctx.fillStyle = 'rgba(4, 8, 20, 0.8)';
  ctx.beginPath();
  ctx.arc(cx, ny, px * 0.95, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = HUD_INK.text;
  ctx.fillText('N', cx + 0.5, ny + 0.5);
  // Each range ring wears its distance just inside it, on the quiet lower-right diagonal.
  const ringPx = compact ? 7 : 8.5;
  ctx.font = labelFont(ringPx);
  ctx.textAlign = 'left';
  for (const share of [1 / 3, 2 / 3]) {
    const a = Math.PI * 0.28;
    const r = radius * share;
    const lx = cx + Math.cos(a) * r + 2;
    const ly = cy + Math.sin(a) * r + ringPx * 0.4;
    ctx.fillStyle = 'rgba(4, 8, 20, 0.6)';
    const text = formatRange(worldRadius * share);
    ctx.fillRect(lx - 1, ly - ringPx * 0.6, ctx.measureText(text).width + 2, ringPx * 1.2);
    ctx.fillStyle = 'rgba(148, 197, 230, 0.8)';
    ctx.fillText(text, lx, ly);
  }
  ctx.font = labelFont(px);
  ctx.fillStyle = HUD_INK.label;
  ctx.textAlign = 'right';
  ctx.fillText(`${formatRange(worldRadius)}`, cx - radius * 0.72, cy + radius + bezel - 2);
  setTracking(ctx, 0);
  ctx.restore();
}
