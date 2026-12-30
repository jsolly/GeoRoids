import { hexToRgba } from '../../utils/colorUtils';
import { formatPoints } from '../../utils/formatPoints';
import type { BlowPrice } from '../blowForecast';
import { HULL_CRITICAL, localHit } from '../localHit';
import { ownLoss } from '../ownLoss';
import { drawWordRing } from './contourRings';
import { drawFurnaceMapMark } from './furnaceMapMark';
import type { HudFx } from './hudFx';
import { crateIcon, kitGlyph, oreIcon, pointsIcon, towIcon } from './hudIcons';
import type { HudPilot, HudTow } from './hudModel';
import { hullInk } from './hudModel';
import type { HudMotion } from './hudMotion';
import {
  backIcon,
  chevron,
  drawHullPlate,
  drawValue,
  formatRange,
  type Glass,
  HUD_INK,
  type HudRect,
  layingGround,
  paintPanel,
  segmentedBar,
  valueFont,
  writeOn,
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
  /** The hold's gauge runs the panel's width under its own line. */
  rowYs: {
    hull: number;
    loss: number;
    ore: number;
    oreBar: number;
    credits: number;
    tow: number;
  };
  hullH: number;
  hullPx: number;
  oreH: number;
  orePx: number;
  /** What the hold can carry, after what it carries. */
  capacityPx: number;
  /** The credits' figure while they are being paid, and small at rest. */
  creditsPx: number;
  restingPx: number;
  /** The words that name the hold and the credits, beside their figures. */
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
  rowYs: { hull: 26, loss: 50, ore: 65, oreBar: 80, credits: 99, tow: 123 },
  hullH: 22,
  hullPx: 32,
  oreH: 8,
  orePx: 19,
  capacityPx: 14,
  creditsPx: 20,
  restingPx: 15,
  wordPx: 14,
  towPx: 16,
  segments: 10,
  oreSegments: 10,
};

const PHONE: PanelMetrics = {
  cut: 10,
  pad: 9,
  iconX: 16.5,
  icon: 7.5,
  barX: 29,
  rowYs: { hull: 19, loss: 37, ore: 50, oreBar: 62, credits: 76, tow: 92.5 },
  hullH: 18,
  hullPx: 30,
  oreH: 6.5,
  orePx: 16,
  capacityPx: 12.5,
  creditsPx: 16.5,
  restingPx: 12,
  wordPx: 12.5,
  towPx: 13.5,
  segments: 8,
  oreSegments: 8,
};

/** What a blow on its way would take pulses this often: three times a second at the very most. */
const BITE_MS = 340;
/** What may be lost, in the place kept for it: paler than a loss, which is solid red. */
const RISK_INK = '#FFB3BF';
const LOST_INK = '#FF3B5C';
/** What was lost stays in that place this long, and fades over the last of it. */
const LOST_MS = 1500;
const LOST_FADE_MS = 300;
/** What a gauge or a figure with nothing to say keeps of its strength. */
const QUIET = 0.5;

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
  out.ore.x = rect.x + (m.barX + rect.width - m.pad) / 2;
  out.ore.y = rect.y + m.rowYs.oreBar;
}

/** The tow's row folds away while the cable holds nothing. */
export function pilotPanelFold(compact: boolean, open: number): number {
  const rows = (compact ? PHONE : DESKTOP).rowYs;
  return (rows.tow - rows.credits) * (1 - open);
}

/**
 * A payout landing on the counter: gold light blooms behind the digits, and the ring of the coin it
 * came as stays round the star while it fades.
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
  ctx.globalAlpha = flash;
  const r = px * 0.6;
  drawWordRing(ctx, { x: starX, y: cy, rx: r, ry: r }, 0, 'gold', 1.8);
  ctx.restore();
}

/**
 * The pilot panel: your hull first and largest, your hold, your credits, and the tow while there is
 * one. What a coming blow would take is hatched at the end of the bar it would come off, and written
 * on a line kept for it between the gauges, where what it did take then stands in solid red. Once
 * the hull is critical its figure takes the same red plate here as on the ship itself (`ShipTags`).
 * An empty hold and credits that are not moving step back to half strength. The tool's charge is on
 * its own key.
 */
export function drawPilotPanel(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  pilot: HudPilot,
  motion: HudMotion,
  fx: HudFx,
  /** What the soonest blow on course would take, if any (`BlowForecast.price`). */
  crash: BlowPrice | null,
  compact: boolean,
  /** Off with the Motion switch or the system's reduced motion: a new hull's gauge is full at once. */
  moves: boolean,
  now: number,
  glass: Glass
): void {
  const m = compact ? PHONE : DESKTOP;
  const { x, y, width: w } = rect;
  const right = x + w - m.pad;

  ctx.save();
  const face = paintPanel(ctx, rect, {
    rim: pilot.color,
    cut: m.cut,
    flipped: true,
    now,
    glass,
    // A payout landing sweeps gold light across the slab; a hit shows on the bar it came off.
    sweep: fx.landedSweep(now),
    sweepInk: HUD_INK.points,
  });

  writeOn(ctx, glass, face, () => {
    const fill = ownLoss.hullFill(now, moves);
    drawHull(ctx, m, pilot, motion, crash, { x, right, y: y + m.rowYs.hull }, fill, now);
    drawHold(ctx, m, pilot, motion, fx, crash, { x, right, y }, now);
    drawCredits(ctx, m, motion, fx, { x, right, y: y + m.rowYs.credits }, now);
    ctx.globalAlpha = Math.max(0, motion.towRow() * 2 - 1);
    if (pilot.tow && ctx.globalAlpha > 0) {
      drawTow(ctx, pilot.tow, m, { x, right, y: y + m.rowYs.tow });
    }
  });
  ctx.restore();
}

/** Where a row of the panel stands: the slab's left edge, the row's right end and its middle. */
interface Row {
  x: number;
  right: number;
  y: number;
}

/** The share of a bar that a called blow would take, hatched on its end. */
function bite(crash: BlowPrice | null, lost: number, room: number, now: number) {
  if (crash === null || lost <= 0) {
    return null;
  }
  const phase = 0.5 + 0.5 * Math.sin((now / BITE_MS) * Math.PI * 2);
  return { share: lost / room, phase: phase * crash.level };
}

/** A loss to write: what a coming blow will take from a gauge, or what the last one took. */
function lossOf(
  crash: BlowPrice | null,
  gauge: 'hull' | 'ore',
  now: number
): { text: string; level: number; ink: string } | null {
  const text = (amount: number) => `\u2212${Math.round(amount)}`;
  const coming = crash?.stakes[gauge] ?? 0;
  if (crash !== null && coming >= 0.5) {
    const ink = crash.state === 'cleared' ? HUD_INK.local : RISK_INK;
    return { text: text(coming), level: crash.level, ink };
  }
  const age = now - (gauge === 'hull' ? localHit.hullAt : localHit.oreAt);
  if (age < 0 || age >= LOST_MS || localHit[gauge] < 0.5) {
    return null;
  }
  const level = Math.min(1, (LOST_MS - age) / LOST_FADE_MS);
  return { text: text(localHit[gauge]), level, ink: LOST_INK };
}

/**
 * The line kept for losses between the two gauges: the hull's under the end of its bar, the ore's
 * over the end of its own with the crate, so neither ever moves or stands in for a figure.
 */
function drawLosses(
  ctx: CanvasRenderingContext2D,
  m: PanelMetrics,
  crash: BlowPrice | null,
  hullRight: number,
  { right, y }: Row,
  now: number
): void {
  const px = m.capacityPx * 1.12;
  const hull = lossOf(crash, 'hull', now);
  if (hull !== null) {
    ctx.globalAlpha = hull.level;
    drawValue(ctx, hull.text, hullRight, y, px, hull.ink, 'right', 900);
  }
  const ore = lossOf(crash, 'ore', now);
  if (ore !== null) {
    ctx.globalAlpha = ore.level;
    const width = drawValue(ctx, ore.text, right, y, px, ore.ink, 'right', 900);
    const icon = px * 0.38;
    backIcon(ctx, right - width - icon - 4, y - 0.5, icon);
    crateIcon(ctx, right - width - icon - 4, y - 0.5, icon, ore.ink);
  }
  ctx.globalAlpha = 1;
}

/**
 * Hull: green, amber below 55%, red once critical. Its figure and its bar read one number, which a
 * new ship's runs up to in green.
 */
function drawHull(
  ctx: CanvasRenderingContext2D,
  m: PanelMetrics,
  pilot: HudPilot,
  motion: HudMotion,
  crash: BlowPrice | null,
  { x, right, y }: Row,
  /** 0..1 of the hull to show yet, below 1 while a new ship's gauge fills. */
  fill: number,
  now: number
): void {
  const barX = x + m.barX;
  const iconX = x + m.iconX;
  const health = Math.ceil(pilot.health * fill);
  const filling = fill < 1;
  const hull = health / pilot.maxHealth;
  const shielded = pilot.shield > 0;
  backIcon(ctx, iconX, y, m.icon * 1.25);
  kitGlyph(ctx, pilot.kitId, iconX, y, m.icon, shielded ? HUD_INK.shield : pilot.color);
  ctx.font = valueFont(m.hullPx, 800);
  // The room of a whole hull's figure, so the gauge never changes length as it drains.
  const figureRoom = ctx.measureText(String(pilot.maxHealth)).width;
  const hullRight = right - figureRoom - m.pad * 0.7;
  const px = m.hullPx;
  if (filling || hull >= HULL_CRITICAL) {
    drawValue(ctx, String(health), right, y + 1, px, HUD_INK.text, 'right', 800);
  } else {
    const text = String(health);
    drawHullPlate(ctx, right - figureRoom / 2, y - 1, figureRoom, px * 0.76, text, px * 0.8);
  }
  const lossY = y + m.rowYs.loss - m.rowYs.hull;
  drawLosses(ctx, m, crash, hullRight, { x, right, y: lossY }, now);
  const flash = motion.hitFlash(now);
  segmentedBar(
    ctx,
    barX,
    y - m.hullH / 2,
    hullRight - barX,
    m.hullH,
    hull,
    // Only a blow that reached the hull whitens its gauge: ore lost instead of it does not.
    filling ? HUD_INK.health : hullInk(hull, flash > 0.25 ? '#FFF1F2' : HUD_INK.health),
    {
      segments: m.segments,
      trail: health > 0 && !filling ? motion.hullTrail() : 0,
      flash,
      bite: bite(crash, crash?.stakes.hull ?? 0, pilot.maxHealth, now),
    }
  );
  if (shielded) {
    // The spawn shield is a bright band over the hull that drains as protection runs out.
    ctx.globalAlpha = 0.7 + 0.3 * Math.sin(now / 90) ** 2;
    ctx.fillStyle = HUD_INK.shield;
    ctx.fillRect(barX, y - m.hullH / 2 - 4, (hullRight - barX) * pilot.shield, 2.5);
    ctx.globalAlpha = 1;
  }
}

/** Ore in the hold: how much of what it can carry over a gauge as wide as the panel, or FULL. */
function drawHold(
  ctx: CanvasRenderingContext2D,
  m: PanelMetrics,
  pilot: HudPilot,
  motion: HudMotion,
  fx: HudFx,
  crash: BlowPrice | null,
  { x, right, y }: Row,
  now: number
): void {
  const barX = x + m.barX;
  const iconX = x + m.iconX;
  const lineY = y + m.rowYs.ore;
  const barY = y + m.rowYs.oreBar;
  const share = pilot.cargo / pilot.cargoCapacity;
  const full = share >= 1;
  ctx.globalAlpha = share > 0 || motion.oreTrail() > 0 ? 1 : QUIET;
  const iconY = (lineY + barY) / 2;
  backIcon(ctx, iconX, iconY, m.icon * 1.1);
  crateIcon(ctx, iconX, iconY, m.icon * 0.78, full ? HUD_INK.points : HUD_INK.cargo);

  const spilling = motion.oreTrail() > share;
  const ink = spilling ? HUD_INK.danger : full ? HUD_INK.points : HUD_INK.text;
  const amount = String(Math.floor(pilot.cargo));
  let left = barX + drawValue(ctx, amount, barX, lineY + 0.5, m.orePx, ink, 'left', 700);
  if (full) {
    drawFull(ctx, left + 7, lineY, m.capacityPx);
  } else {
    left += drawValue(
      ctx,
      `/${pilot.cargoCapacity}`,
      left + 1.5,
      lineY + (m.orePx - m.capacityPx) * 0.32,
      m.capacityPx,
      HUD_INK.label,
      'left',
      700
    );
  }
  if (!full) {
    drawWord(ctx, 'ORE', left + 5, lineY + (m.orePx - m.wordPx) * 0.32, m.wordPx, right);
  }

  const pulse = fx.orePulse(now);
  const top = barY - m.oreH / 2;
  segmentedBar(ctx, barX, top, right - barX, m.oreH, share, full ? HUD_INK.points : HUD_INK.cargo, {
    segments: m.oreSegments,
    flash: Math.max(0.7 * pulse, motion.spillFlash(now)),
    trail: motion.oreTrail(),
    bite: bite(crash, crash?.stakes.ore ?? 0, pilot.cargoCapacity, now),
  });
  ctx.globalAlpha = 1;
  if (pulse > 0) {
    // Each piece landing in the hold rings the gauge in its own color.
    const grow = 3 * (1 - pulse);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = fx.orePulseColor();
    ctx.lineWidth = 2;
    ctx.strokeRect(
      barX - 2 - grow,
      top - 2 - grow,
      right - barX + 4 + grow * 2,
      m.oreH + 4 + grow * 2
    );
    ctx.globalAlpha = 1;
  }
}

/** A full hold says so on a solid gold plate: nothing more goes in until it is delivered. */
function drawFull(ctx: CanvasRenderingContext2D, x: number, y: number, px: number): void {
  ctx.font = valueFont(px, 800);
  const width = ctx.measureText('FULL').width + 10;
  ctx.fillStyle = HUD_INK.points;
  ctx.fillRect(x, y - px * 0.62, width, px * 1.24);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#241500';
  ctx.fillText('FULL', x + width / 2, y + 0.75);
}

/**
 * Credits, rolling toward the balance. A landing reward lights the counter gold and swells it; the
 * figure that just flew in said how much, so nothing here repeats it.
 */
function drawCredits(
  ctx: CanvasRenderingContext2D,
  m: PanelMetrics,
  motion: HudMotion,
  fx: HudFx,
  { x, right, y }: Row,
  now: number
): void {
  const barX = x + m.barX;
  const iconX = x + m.iconX;
  const text = formatPoints(motion.points());
  const flash = fx.creditFlash(now);
  const earning = fx.earningShare(now);
  const px = (m.restingPx + (m.creditsPx - m.restingPx) * earning) * (1 + 0.42 * flash);
  if (flash > 0 && !layingGround()) {
    ctx.font = valueFont(px, 700);
    creditFlare(ctx, iconX, barX + ctx.measureText(text).width, y, m.creditsPx, flash);
  }
  backIcon(ctx, iconX, y, m.icon * 1.05);
  const awake = Math.max(earning, motion.creditsAwake(now));
  ctx.globalAlpha = QUIET + (1 - QUIET) * awake;
  pointsIcon(ctx, iconX, y, m.icon * (0.62 + 0.18 * earning));
  const ink = flash > 0.5 ? '#FFF8E1' : HUD_INK.points;
  const digits = drawValue(ctx, text, barX, y + 0.5, px, ink, 'left', 700);
  drawWord(ctx, 'CREDITS', barX + digits + 6, y + (px - m.wordPx) * 0.32, m.wordPx, right);
  ctx.globalAlpha = 1;
}

/** What a figure counts, close behind it, or nothing where it would run past `right`. */
function drawWord(
  ctx: CanvasRenderingContext2D,
  word: string,
  x: number,
  y: number,
  px: number,
  right: number
): void {
  ctx.font = valueFont(px, 700);
  if (x + ctx.measureText(word).width <= right) {
    drawValue(ctx, word, x, y, px, HUD_INK.label, 'left', 700);
  }
}

/**
 * What is on the cable, and how far the rock still has to go to the fire and which way. The place's
 * name stands on the place itself.
 */
function drawTow(ctx: CanvasRenderingContext2D, tow: HudTow, m: PanelMetrics, row: Row): void {
  const { y } = row;
  backIcon(ctx, row.x + m.iconX, y, m.icon * 1.05);
  towIcon(ctx, row.x + m.iconX, y, m.icon * 0.72, HUD_INK.cargo);
  let left = row.x + m.barX;
  if (tow.material) {
    backIcon(ctx, left + m.icon * 0.7, y, m.icon);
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
  backIcon(ctx, rangeRight - range - 6 - m.icon * 0.7, y, m.icon);
  drawFurnaceMapMark(ctx, rangeRight - range - 6 - m.icon * 0.7, y - 0.5, m.icon * 0.82);
}
