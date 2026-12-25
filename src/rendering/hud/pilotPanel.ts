import { hexToRgba } from '../../utils/colorUtils';
import { formatPoints } from '../../utils/formatPoints';
import type { CollisionThreat } from '../collisionCourse';
import { HULL_CRITICAL } from '../localHit';
import { drawFurnaceMapMark } from './furnaceMapMark';
import type { HudFx } from './hudFx';
import { crateIcon, kitGlyph, oreIcon, pointsIcon, towIcon } from './hudIcons';
import type { HudPilot, HudTow } from './hudModel';
import { hullInk } from './hudModel';
import type { HudMotion } from './hudMotion';
import {
  chevron,
  drawHullPlate,
  drawKeylined,
  drawValue,
  formatRange,
  HUD_INK,
  type HudRect,
  paintPanel,
  segmentedBar,
  valueFont,
} from './hudStyle';

/** Three things in one column of icons: the hull, by far the largest, the hold, and the credits. */
interface PanelMetrics {
  /** The cut corners: the one toward the ship leaves room for what flies in past it. */
  cut: number;
  pad: number;
  /** The middle of the icon column. */
  iconX: number;
  icon: number;
  /** Where gauges and the lines beside an icon start. */
  barX: number;
  rowYs: { hull: number; ore: number; credits: number; tow: number };
  hullH: number;
  hullPx: number;
  oreH: number;
  orePx: number;
  /** The credits' figure while they are being paid, and small at rest. */
  creditsPx: number;
  restingPx: number;
  /** The words that name the hold and the credits. */
  wordPx: number;
  towPx: number;
  segments: number;
  oreSegments: number;
}

const DESKTOP: PanelMetrics = {
  cut: 16,
  pad: 13,
  iconX: 22,
  icon: 10.5,
  barX: 39,
  rowYs: { hull: 27, ore: 57, credits: 82, tow: 107 },
  hullH: 22,
  hullPx: 32,
  oreH: 11,
  orePx: 20,
  creditsPx: 20,
  restingPx: 15,
  wordPx: 14,
  towPx: 16,
  segments: 10,
  oreSegments: 6,
};

const PHONE: PanelMetrics = {
  cut: 10,
  pad: 9,
  iconX: 16.5,
  icon: 7.5,
  barX: 29,
  rowYs: { hull: 20, ore: 44, credits: 62, tow: 78.5 },
  hullH: 18,
  hullPx: 30,
  oreH: 9,
  orePx: 16.5,
  creditsPx: 16.5,
  restingPx: 12,
  wordPx: 12.5,
  towPx: 13.5,
  segments: 8,
  oreSegments: 5,
};

/** What a blow on its way would take pulses this often: three times a second at the very most. */
const BITE_MS = 340;

/**
 * Where on the pilot panel rewards land: the star of the credits row, so nothing lands on the
 * digits, and the middle of the ore bar, in HUD units, with the counter's type size so a landing
 * figure shrinks to match it. `HudFx` flies delivery figures and ore motes to these points.
 */
export function pilotPanelAnchors(
  rect: HudRect,
  compact: boolean,
  out: { points: { x: number; y: number }; ore: { x: number; y: number }; counterPx: number }
): void {
  const m = compact ? PHONE : DESKTOP;
  out.counterPx = m.creditsPx;
  out.points.x = rect.x + m.iconX;
  out.points.y = rect.y + m.rowYs.credits;
  out.ore.x = rect.x + m.barX + (rect.width - m.barX) * 0.46;
  out.ore.y = rect.y + m.rowYs.ore;
}

/** Where the hull's figure stands, for the warning that ends in it. */
export function pilotPanelHull(rect: HudRect, compact: boolean): { x: number; y: number } {
  const m = compact ? PHONE : DESKTOP;
  return { x: rect.x + rect.width - m.pad - m.hullPx * 0.8, y: rect.y + m.rowYs.hull };
}

/** The tow's row folds away while the cable holds nothing. */
export function pilotPanelFold(compact: boolean, open: number): number {
  const rows = (compact ? PHONE : DESKTOP).rowYs;
  return (rows.tow - rows.credits) * (1 - open);
}

/** Where the ore gauge starts after its word. */
function oreWordRoom(ctx: CanvasRenderingContext2D, m: PanelMetrics): number {
  ctx.font = valueFont(m.wordPx, 700);
  return ctx.measureText('ORE').width + 7;
}

/** Credits that are not moving step back, small as well, so the hull is what the panel says first. */
const IDLE_CREDITS = 0.8;

/**
 * A payout landing on the counter: gold light blooms behind the digits and the star the figure flew
 * into throws four long glints. All of it fades out at its edges, so nothing reads as a shape.
 */
function creditFlare(
  ctx: CanvasRenderingContext2D,
  starX: number,
  right: number,
  cy: number,
  px: number,
  flash: number
): void {
  const half = (right - starX) / 2 + px * 1.6;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(starX + (right - starX) / 2, cy);
  ctx.scale(1, (px * 2.1) / half);
  const bloom = ctx.createRadialGradient(0, 0, 0, 0, 0, half);
  bloom.addColorStop(0, hexToRgba(HUD_INK.points, 0.55 * flash));
  bloom.addColorStop(0.45, hexToRgba(HUD_INK.points, 0.24 * flash));
  bloom.addColorStop(1, hexToRgba(HUD_INK.points, 0));
  ctx.fillStyle = bloom;
  ctx.fillRect(-half, -half, half * 2, half * 2);
  ctx.restore();

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(starX, cy);
  for (const [reach, turn] of [
    [px * (1.6 + 2.6 * flash), 0],
    [px * (1.2 + 1.5 * flash), Math.PI / 2],
  ] as const) {
    ctx.rotate(turn);
    const glint = ctx.createLinearGradient(-reach, 0, reach, 0);
    glint.addColorStop(0, hexToRgba(HUD_INK.points, 0));
    glint.addColorStop(0.5, `rgba(255, 248, 225, ${flash.toFixed(3)})`);
    glint.addColorStop(1, hexToRgba(HUD_INK.points, 0));
    ctx.fillStyle = glint;
    ctx.beginPath();
    ctx.moveTo(-reach, 0);
    ctx.lineTo(0, -px * 0.14);
    ctx.lineTo(reach, 0);
    ctx.lineTo(0, px * 0.14);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * The pilot panel: your hull first and largest, your hold, your credits, and the tow while there is
 * one. What a called blow would take is hatched at the end of the bar it would come off, with the
 * amount and a question mark beside the figure it threatens. Once the hull
 * is critical its figure takes the same red plate here as on the ship itself (`ShipTags`), in the
 * place it always has. The tool's charge is on its own key.
 */
export function drawPilotPanel(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  pilot: HudPilot,
  motion: HudMotion,
  fx: HudFx,
  /** The soonest called blow, if any. */
  crash: CollisionThreat | undefined,
  compact: boolean,
  now: number,
  clear: number
): void {
  const m = compact ? PHONE : DESKTOP;
  const { x, y, width: w } = rect;
  const { rowYs } = m;
  const right = x + w - m.pad;
  const barX = x + m.barX;
  const iconX = x + m.iconX;
  const phase = 0.5 + 0.5 * Math.sin((now / BITE_MS) * Math.PI * 2);
  const bite = (lost: number, room: number) =>
    crash === undefined || lost <= 0 ? null : { share: lost / room, phase: phase * crash.level };

  ctx.save();
  paintPanel(ctx, rect, {
    rim: pilot.color,
    cut: m.cut,
    flipped: true,
    now,
    clear,
    // A payout landing sweeps gold light across the slab; a hit shows on the bar it came off.
    sweep: fx.landedSweep(now),
    sweepInk: HUD_INK.points,
  });

  // Hull: green, amber below 55%, red once critical. Its figure and its bar read one number.
  const hull = pilot.health / pilot.maxHealth;
  const hullY = y + rowYs.hull;
  const shielded = pilot.shield > 0;
  kitGlyph(ctx, pilot.kitId, iconX, hullY, m.icon, shielded ? HUD_INK.shield : pilot.color);
  ctx.font = valueFont(m.hullPx, 800);
  // The room of a whole hull's figure, so the gauge never changes length as it drains.
  const figureRoom = ctx.measureText(String(pilot.maxHealth)).width;
  const hullRight = right - figureRoom - m.pad * 0.7;
  if (hull >= HULL_CRITICAL) {
    drawValue(ctx, String(pilot.health), right, hullY + 1, m.hullPx, HUD_INK.text, 'right', 800);
  } else {
    drawHullPlate(
      ctx,
      right - figureRoom / 2,
      hullY,
      figureRoom,
      m.hullPx * 0.94,
      String(pilot.health),
      m.hullPx * 0.88
    );
  }
  const hullFlash = motion.hitFlash(now);
  segmentedBar(
    ctx,
    barX,
    hullY - m.hullH / 2,
    hullRight - barX,
    m.hullH,
    hull,
    // Only a blow that reached the hull whitens its gauge: ore lost instead of it does not.
    hullInk(hull, hullFlash > 0.25 ? '#FFF1F2' : HUD_INK.health),
    {
      segments: m.segments,
      trail: pilot.health > 0 ? motion.hullTrail() : 0,
      flash: hullFlash,
      bite: bite(crash?.stakes.hull ?? 0, pilot.maxHealth),
    }
  );
  if (shielded) {
    // The spawn shield is a bright band over the hull that drains as protection runs out.
    ctx.globalAlpha = 0.7 + 0.3 * Math.sin(now / 90) ** 2;
    ctx.fillStyle = HUD_INK.shield;
    ctx.fillRect(barX, hullY - m.hullH / 2 - 4, (hullRight - barX) * pilot.shield, 2.5);
    ctx.globalAlpha = 1;
  }

  drawRisk(ctx, crash?.stakes.hull ?? 0, hullRight, hullY, compact ? 11.5 : m.hullH * 0.78);

  // Ore in the hold.
  const oreY = y + rowYs.ore;
  const full = pilot.cargo >= pilot.cargoCapacity;
  const spill = motion.spillFlash(now);
  const spilling = motion.oreTrail() > pilot.cargo / pilot.cargoCapacity;
  crateIcon(ctx, iconX, oreY, m.icon * 0.72, HUD_INK.cargo);
  const oreX = barX + oreWordRoom(ctx, m);
  drawValue(ctx, 'ORE', barX, oreY + 0.5, m.wordPx, HUD_INK.label, 'left', 700);
  const pulse = fx.orePulse(now);
  segmentedBar(
    ctx,
    oreX,
    oreY - m.oreH / 2,
    hullRight - oreX,
    m.oreH,
    pilot.cargo / pilot.cargoCapacity,
    HUD_INK.cargo,
    {
      segments: m.oreSegments,
      flash: Math.max(0.7 * pulse, spill),
      trail: motion.oreTrail(),
      bite: bite(crash?.stakes.ore ?? 0, pilot.cargoCapacity),
    }
  );
  drawRisk(ctx, crash?.stakes.ore ?? 0, hullRight, oreY, compact ? 11.5 : m.orePx * 0.8);
  if (pulse > 0) {
    // Each piece landing in the hold rings the gauge in its own color.
    const grow = 3 * (1 - pulse);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = fx.orePulseColor();
    ctx.lineWidth = 2;
    ctx.strokeRect(
      oreX - 2 - grow,
      oreY - m.oreH / 2 - 2 - grow,
      hullRight - oreX + 4 + grow * 2,
      m.oreH + 4 + grow * 2
    );
    ctx.globalAlpha = 1;
  }
  drawValue(
    ctx,
    full ? 'FULL' : String(Math.floor(pilot.cargo)),
    right,
    oreY + 0.5,
    m.orePx,
    spilling ? HUD_INK.danger : full ? HUD_INK.points : HUD_INK.text,
    'right',
    700
  );

  // Credits, rolling toward the balance. A landing reward lights the counter gold and swells it;
  // the figure that just flew in said how much, so nothing here repeats it.
  const creditsY = y + rowYs.credits;
  const text = formatPoints(motion.points());
  const flash = fx.creditFlash(now);
  const earning = fx.earningShare(now);
  const px = (m.restingPx + (m.creditsPx - m.restingPx) * earning) * (1 + 0.42 * flash);
  if (flash > 0) {
    ctx.font = valueFont(px, 700);
    creditFlare(ctx, iconX, barX + ctx.measureText(text).width, creditsY, m.creditsPx, flash);
  }
  ctx.globalAlpha = IDLE_CREDITS + (1 - IDLE_CREDITS) * earning;
  pointsIcon(ctx, iconX, creditsY, m.icon * (0.62 + 0.18 * earning));
  drawValue(
    ctx,
    text,
    barX,
    creditsY + 0.5,
    px,
    flash > 0.5 ? '#FFF8E1' : HUD_INK.points,
    'left',
    700
  );
  if (!compact) {
    const digits = ctx.measureText(text).width;
    ctx.font = valueFont(m.wordPx, 700);
    if (barX + digits + 8 + ctx.measureText('CREDITS').width <= right) {
      drawValue(ctx, 'CREDITS', right, creditsY + 0.5, m.wordPx, HUD_INK.label, 'right', 700);
    }
  }

  ctx.globalAlpha = Math.max(0, motion.towRow() * 2 - 1);
  if (pilot.tow) {
    drawTow(ctx, pilot.tow, m, { x, right, y: y + rowYs.tow });
  }
  ctx.restore();
}

/** What a coming blow might take, on the end of the bar next to the figure it would come off. */
function drawRisk(
  ctx: CanvasRenderingContext2D,
  amount: number,
  right: number,
  y: number,
  px: number
): void {
  if (amount < 0.5) {
    return;
  }
  const text = `\u2212${Math.round(amount)}?`;
  ctx.font = valueFont(px, 900);
  const middle = right - ctx.measureText(text).width / 2 - 3;
  drawKeylined(ctx, text, middle, y + px * 0.06, px, '#FFE4E8');
}

/**
 * What is on the cable, and how far the rock still has to go to the fire and which way. The place's
 * name stands on the place itself.
 */
function drawTow(
  ctx: CanvasRenderingContext2D,
  tow: HudTow,
  m: PanelMetrics,
  row: { x: number; right: number; y: number }
): void {
  const { y } = row;
  towIcon(ctx, row.x + m.iconX, y, m.icon * 0.72, HUD_INK.cargo);
  let left = row.x + m.barX;
  if (tow.material) {
    oreIcon(ctx, tow.material, left + m.icon * 0.7, y, m.icon * 0.72);
    left += m.icon * 1.4 + 6;
  }
  if (tow.inZone) {
    // Over the intake the ship has arrived and the rock has not: it is still to come.
    drawValue(ctx, 'IN ZONE', left, y + 0.5, m.towPx, HUD_INK.furnace, 'left', 800);
    return;
  }
  const arrow = m.icon * 0.72;
  chevron(ctx, row.right - arrow, y, arrow, tow.bearing, HUD_INK.furnace);
  const rangeRight = row.right - arrow * 2 - 5;
  const range = drawValue(
    ctx,
    formatRange(tow.distance),
    rangeRight,
    y + 0.5,
    m.towPx,
    HUD_INK.furnace,
    'right',
    700
  );
  drawFurnaceMapMark(ctx, rangeRight - range - 6 - m.icon * 0.7, y - 0.5, m.icon * 0.82);
}
