import { PALETTE } from '../../constants';
import { hexToRgba } from '../../utils/colorUtils';
import { formatRange, glassAlpha, HUD_INK, labelFont } from './hudStyle';

/** One sweep of the radar arm takes this long. */
const SWEEP_MS = 3200;
const BEZEL_FACETS = 16;
const SWEEP_SLICES = 14;
const SWEEP_SPAN = 1.25;

/** Width of the faceted bezel ring outside the radar disc. */
export function radarBezelWidth(size: number): number {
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
  rim: string,
  /** 0..1 how clear the glass is for a danger or a goal behind it. */
  clear: number
): void {
  const bezel = radarBezelWidth(radius * 2);
  const outer = radius + bezel;
  ctx.save();
  const presence = ctx.globalAlpha;
  ctx.globalAlpha = presence * glassAlpha(clear);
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
  ctx.globalAlpha = presence;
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

  // Glass disc, lit from the upper left and falling to the void at its rim, so the marks sit in a
  // clean, deep bowl.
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
  ctx.globalAlpha = presence * glassAlpha(clear);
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

/** The sweeping arm: a wedge of light fading behind a bright edge, under every mark. */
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
    ctx.fillStyle = hexToRgba(ink, 0.24 * (1 - i / SWEEP_SLICES) ** 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(lead) * radius, cy + Math.sin(lead) * radius);
  ctx.strokeStyle = hexToRgba(ink, 0.6);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

/**
 * North and the dial's range, each on a tab cast into the bezel: it starts at the plot's rim and
 * grows outward, so the text sits wholly on metal and never on the plot or the playfield.
 */
export function drawRadarLegend(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  /** The range printed at the dial's foot, and 0..1 how freshly it changed. */
  range: number,
  fresh: number
): void {
  const px = 12;
  ctx.save();
  ctx.font = labelFont(px);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  bezelTab(ctx, 'N', cx, cy, radius, -1, px, HUD_INK.text);
  bezelTab(ctx, formatRange(range), cx, cy, radius, 1, px, fresh > 0 ? HUD_INK.local : '#D5E0EE');
  ctx.restore();
}

/** Half of each tab's width as an angle at the bezel: pinned marks keep out of both. */
export function radarTabReach(radius: number, compact: boolean): { north: number; range: number } {
  return {
    north: Math.asin(Math.min(1, 12 / radius)),
    range: Math.asin(Math.min(1, (compact ? 30 : 29) / radius)),
  };
}

/** One tab: `side` is -1 over the dial and 1 under it. */
function bezelTab(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  side: -1 | 1,
  px: number,
  ink: string
): void {
  const half = ctx.measureText(text).width / 2 + px * 0.6;
  const height = px * 1.35;
  const bezel = radarBezelWidth(radius * 2);
  // The tab follows the rim: its inner edge is an arc, its shoulders run out into the bezel.
  const shoulder = half + height * 0.75;
  const spread = Math.asin(Math.min(1, shoulder / (radius + 1)));
  const middle = (side * Math.PI) / 2;
  const far = cy + side * (radius + 1 + height);
  const near = cy + side * Math.cos(spread) * (radius + bezel);
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 1, middle - spread, middle + spread);
  // The arc ends at its clockwise side: left of a bottom tab, right of a top one.
  ctx.lineTo(cx - side * (shoulder + bezel * 0.4), near);
  ctx.lineTo(cx - side * half, far);
  ctx.lineTo(cx + side * half, far);
  ctx.lineTo(cx + side * (shoulder + bezel * 0.4), near);
  ctx.closePath();
  const metal = ctx.createLinearGradient(0, cy + side * radius, 0, far);
  metal.addColorStop(0, '#1B2A44');
  metal.addColorStop(1, side < 0 ? '#31435F' : '#111C30');
  ctx.fillStyle = metal;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - half, far);
  ctx.lineTo(cx + half, far);
  ctx.strokeStyle = side < 0 ? HUD_INK.bevel : 'rgba(94, 234, 212, 0.75)';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fillText(text, cx, cy + side * (radius + 1 + height / 2) + 0.5);
}
