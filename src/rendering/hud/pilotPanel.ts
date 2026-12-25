import { hexToRgba } from '../../utils/colorUtils';
import { formatPoints } from '../../utils/formatPoints';
import type { HudFx } from './hudFx';
import { crateIcon, kitBadge, oreIcon, pointsIcon, towIcon } from './hudIcons';
import type { HudPilot } from './hudModel';
import { HULL_CRITICAL, hullInk } from './hudModel';
import type { HudMotion } from './hudMotion';
import {
  drawHullPlate,
  drawLabel,
  drawValue,
  formatRange,
  HUD_INK,
  type HudRect,
  paintPanel,
  segmentedBar,
  shortCount,
  valueFont,
} from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';
import type { MiningState } from './rockTarget';

/** The star's centre stands this far left of the balance, in shares of its type size. */
const STAR_GAP = 0.62;

interface PanelMetrics {
  pad: number;
  badgeR: number;
  badgeY: number;
  nameX: number;
  nameY: number;
  namePx: number;
  kitY: number;
  labelPx: number;
  rowYs: readonly [number, number, number];
  barX: number;
  barRight: number;
  /** The hull's gauge, the largest thing on the panel, and every other gauge. */
  hullH: number;
  barH: number;
  segments: number;
  hullPx: number;
  /** The plate a critical hull's figure stands on, half as large again, and how far it rides up
   *  from its row to leave the ore under it alone. */
  plateH: number;
  plateUp: number;
  valuePx: number;
}

/** A critical hull's figure, in shares of its size while the hull is sound. */
const CRITICAL_FIGURE = 1.55;

const DESKTOP: PanelMetrics = {
  pad: 14,
  badgeR: 23,
  badgeY: 33,
  nameX: 64,
  nameY: 22,
  namePx: 16,
  kitY: 40,
  labelPx: 13,
  rowYs: [68, 90, 109],
  barX: 84,
  barRight: 84,
  hullH: 14,
  barH: 9,
  segments: 20,
  hullPx: 23,
  plateH: 32,
  plateUp: 5,
  valuePx: 15.5,
};

const PHONE: PanelMetrics = {
  pad: 9,
  badgeR: 15,
  badgeY: 21,
  nameX: 42,
  nameY: 15,
  namePx: 14,
  kitY: 30,
  labelPx: 12,
  rowYs: [50, 68, 84],
  /** Clear of SHIELD, the longest label a bar follows. */
  barX: 68,
  barRight: 52,
  hullH: 11,
  barH: 7,
  segments: 12,
  hullPx: 18,
  plateH: 25,
  plateUp: 3.5,
  valuePx: 14,
};

/**
 * Where on the pilot panel rewards land: the star of the credits counter (top right), so nothing
 * lands on the digits, and the middle of the ore bar, in HUD units, with the counter's type size so a landing figure shrinks to match it. `HudFx` flies delivery figures and ore motes to these points.
 */
export function pilotPanelAnchors(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  /** The balance the counter shows now. */
  points: number,
  compact: boolean,
  out: { points: { x: number; y: number }; ore: { x: number; y: number }; counterPx: number }
): void {
  const m = compact ? PHONE : DESKTOP;
  out.counterPx = m.namePx;
  ctx.font = valueFont(m.namePx, 700);
  out.points.x =
    rect.x + rect.width - m.pad - ctx.measureText(formatPoints(points)).width - m.namePx * STAR_GAP;
  out.points.y = rect.y + m.nameY;
  out.ore.x = rect.x + m.barX + (rect.width - m.barX - m.barRight) / 2;
  out.ore.y = rect.y + m.rowYs[1];
}

/** The status row folds away while no tow and no working tool gives it anything to say. */
export function pilotPanelFold(compact: boolean, open: number): number {
  const rows = (compact ? PHONE : DESKTOP).rowYs;
  return (rows[2] - rows[1]) * (1 - open);
}

/** Credits that are not moving step back, so the hull is what the panel says first. */
const IDLE_CREDITS = 0.6;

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
 * The pilot panel: who you are, your hull and spawn shield, your hold, your points, your work.
 * Its glass clears over a threat only while the hull can take one: from a critical hull on, the
 * slab is solid whatever flies behind it.
 */
export function drawPilotPanel(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  pilot: HudPilot,
  motion: HudMotion,
  fx: HudFx,
  /** The rock under your laser and the chain of breaks behind it, if any. */
  digging: { rock: MiningState | null; streak: { count: number; left: number } | null },
  compact: boolean,
  now: number,
  clear = 0
): void {
  const m = compact ? PHONE : DESKTOP;
  const { x, y, width: w } = rect;
  const hull = pilot.health / pilot.maxHealth;
  const critical = pilot.alive && hull < HULL_CRITICAL;
  const lost = critical || pilot.downed;
  const alert = Math.max(motion.hitAlert(now), lost ? 0.5 : 0);

  ctx.save();
  const hitSweep = motion.hitSweep(now);
  // Only a blow that reached the hull whitens its gauge: ore lost instead of it does not.
  const hullHit = motion.hitFlash(now);
  paintPanel(ctx, rect, {
    rim: pilot.color,
    now,
    alert,
    clear: lost ? 0 : clear,
    opacity: lost ? 0.98 : 0.94,
    // A payout landing sweeps gold light across the slab; a hit sweeps red.
    sweep: hitSweep >= 0 ? hitSweep : fx.landedSweep(now),
    sweepInk: hitSweep >= 0 ? HUD_INK.danger : HUD_INK.points,
  });

  kitBadge(ctx, pilot.kitId, x + m.pad + m.badgeR - 2, y + m.badgeY, m.badgeR, pilot.color, alert);

  // Points, top right, rolling toward the balance. A landing reward lights the counter gold and
  // swells it; the figure that just flew in said how much, so nothing here repeats it.
  const pointsText = formatPoints(motion.points());
  const pointsRight = x + w - m.pad;
  const flash = fx.creditFlash(now);
  const pointsPx = m.namePx * (1 + 0.42 * flash);
  if (flash > 0) {
    ctx.font = valueFont(pointsPx, 700);
    const starX = pointsRight - ctx.measureText(pointsText).width - m.namePx * STAR_GAP;
    creditFlare(ctx, starX, pointsRight, y + m.nameY, m.namePx, flash);
  }
  ctx.globalAlpha = fx.earning(now) ? 1 : IDLE_CREDITS;
  const pointsWidth = drawValue(
    ctx,
    pointsText,
    pointsRight,
    y + m.nameY,
    pointsPx,
    flash > 0.5 ? '#FFF8E1' : HUD_INK.points,
    'right',
    700
  );
  pointsIcon(ctx, pointsRight - pointsWidth - m.namePx * STAR_GAP, y + m.nameY, m.namePx * 0.45);
  ctx.globalAlpha = 1;
  if (digging.streak) {
    // Breaking rock after rock: the chain counts up beside the credits while it is still warm.
    const { count, left } = digging.streak;
    const width = drawLabel(
      ctx,
      `Chain ×${count}`,
      pointsRight,
      y + m.kitY,
      m.labelPx,
      HUD_INK.points,
      'right'
    );
    ctx.fillStyle = HUD_INK.track;
    ctx.fillRect(pointsRight - width, y + m.kitY + m.labelPx * 0.75, width, 2);
    ctx.fillStyle = HUD_INK.points;
    ctx.fillRect(pointsRight - width * left, y + m.kitY + m.labelPx * 0.75, width * left, 2);
  } else if (pilot.silk > 0) {
    // Stored spider silk sits quietly under the points once you hold any.
    drawLabel(
      ctx,
      `${shortCount(pilot.silk)} silk`,
      pointsRight,
      y + m.kitY,
      m.labelPx,
      HUD_INK.label,
      'right'
    );
  }

  const nameRoom = pointsRight - pointsWidth - m.namePx * 1.4 - (x + m.nameX);
  drawValue(
    ctx,
    pilot.name,
    x + m.nameX,
    y + m.nameY,
    m.namePx,
    HUD_INK.text,
    'left',
    700,
    Math.max(20, nameRoom)
  );
  drawLabel(ctx, pilot.kitName, x + m.nameX, y + m.kitY, m.labelPx, pilot.color);

  const barX = x + m.barX;
  const barW = w - m.barX - m.barRight;
  const valueX = x + w - m.pad;
  const [hullY, oreY, statusY] = m.rowYs;

  // Hull, with the spawn shield wrapped around it while it lasts.
  // The gauge changes color as it drains: green, amber below 55%, red once critical.
  const shielded = pilot.shield > 0;
  drawLabel(
    ctx,
    shielded && !pilot.downed ? 'Shield' : 'Hull',
    x + m.pad,
    y + hullY,
    m.labelPx,
    shielded && !pilot.downed ? HUD_INK.shield : lost ? '#FFD9DF' : HUD_INK.text
  );
  segmentedBar(
    ctx,
    barX,
    y + hullY - m.hullH / 2,
    barW,
    m.hullH,
    hull,
    hullInk(hull, hullHit > 0.25 ? '#FFF1F2' : HUD_INK.health),
    {
      segments: m.segments,
      trail: motion.hullTrail(),
      flash: motion.hitFlash(now),
    }
  );
  if (shielded) {
    // The spawn shield is a bright band over the hull that drains as protection runs out.
    ctx.globalAlpha = 0.7 + 0.3 * Math.sin(now / 90) ** 2;
    ctx.fillStyle = HUD_INK.shield;
    ctx.fillRect(barX, y + hullY - m.hullH / 2 - 3.5, barW * pilot.shield, 2);
    ctx.globalAlpha = 1;
  }
  const left = String(pilot.alive ? Math.ceil(pilot.health) : 0);
  if (lost) {
    const from = barX + barW + 5;
    const to = x + w - 5;
    drawHullPlate(
      ctx,
      (from + to) / 2,
      y + hullY - m.plateUp,
      to - from,
      m.plateH,
      // A downed hull reads DOWN until a crewmate's rescue brings it back.
      pilot.downed ? 'DOWN' : left,
      m.hullPx * (pilot.downed ? 0.72 : CRITICAL_FIGURE)
    );
  } else {
    drawValue(ctx, left, valueX, y + hullY + 0.5, m.hullPx, HUD_INK.text, 'right', 800);
  }

  // Ore in the hold.
  const full = pilot.cargo >= pilot.cargoCapacity;
  const { rock } = digging;
  // While you dig, the row wears the rock's mineral: its icon kicks with every chip, and a line
  // under the hold burns down with the rock, so the panel works the rock with you.
  const oreX = x + m.pad + m.labelPx * 0.5;
  const spill = motion.spillFlash(now);
  const spilling = motion.oreTrail() > pilot.cargo / pilot.cargoCapacity;
  const oreInk = rock ? rock.ink : HUD_INK.text;
  if (rock?.material) {
    oreIcon(ctx, rock.material, oreX, y + oreY, m.labelPx * (0.48 + 0.2 * rock.kick));
  } else if (!compact) {
    crateIcon(ctx, oreX, y + oreY, m.labelPx * 0.5, HUD_INK.cargo);
  }
  const oreLabelX = compact && !rock?.material ? x + m.pad : oreX + m.labelPx * 1.05;
  drawLabel(ctx, 'Ore', oreLabelX, y + oreY, m.labelPx, oreInk);
  segmentedBar(
    ctx,
    barX,
    y + oreY - m.barH / 2,
    barW,
    m.barH,
    pilot.cargo / pilot.cargoCapacity,
    HUD_INK.cargo,
    {
      segments: m.segments,
      pulse: full ? 0.5 + 0.5 * Math.sin(now / 220) : 0,
      flash: Math.max(0.7 * fx.orePulse(now), spill),
      trail: motion.oreTrail(),
    }
  );
  const pulse = fx.orePulse(now);
  if (pulse > 0) {
    // Each piece landing in the hold rings the gauge in its own color.
    const grow = 3 * (1 - pulse);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = fx.orePulseColor();
    ctx.lineWidth = 2;
    ctx.strokeRect(
      barX - 2 - grow,
      y + oreY - m.barH / 2 - 2 - grow,
      barW + 4 + grow * 2,
      m.barH + 4 + grow * 2
    );
    ctx.globalAlpha = 1;
  }
  if (rock) {
    const lineY = y + oreY + m.barH / 2 + 1.5;
    ctx.fillStyle = HUD_INK.track;
    ctx.fillRect(barX, lineY, barW, 2);
    ctx.fillStyle = rock.kick > 0.4 ? '#FFFFFF' : rock.ink;
    ctx.fillRect(barX, lineY, barW * rock.left, 2);
  }
  drawValue(
    ctx,
    full
      ? 'FULL'
      : compact
        ? String(Math.floor(pilot.cargo))
        : `${Math.floor(pilot.cargo)}/${pilot.cargoCapacity}`,
    valueX,
    y + oreY,
    m.valuePx,
    spilling ? HUD_INK.danger : full ? HUD_INK.points : HUD_INK.text,
    'right',
    600,
    m.barRight - m.pad - 6
  );

  // Status: the tow and where to take it, or the ship tool at work or recharging. A tool that is
  // ready says nothing here: its own button does.
  ctx.globalAlpha = Math.max(0, motion.statusRow() * 2 - 1);
  if (pilot.tow) {
    towIcon(ctx, x + m.pad + 4, y + statusY, m.labelPx * 0.55, HUD_INK.cargo);
    let cursor = x + m.pad + 14;
    if (!compact) {
      cursor += drawLabel(ctx, 'Tow', cursor, y + statusY, m.labelPx, HUD_INK.cargo) + 8;
    }
    if (pilot.tow.material) {
      const ink = asteroidMapInk(pilot.tow.material);
      cursor += drawLabel(ctx, pilot.tow.material, cursor, y + statusY, m.labelPx, ink) + 8;
    }
    const range = formatRange(pilot.tow.distance);
    const rangeWidth = drawValue(
      ctx,
      range,
      valueX,
      y + statusY,
      m.valuePx,
      HUD_INK.furnace,
      'right'
    );
    drawValue(
      ctx,
      // Over the intake the ship has arrived and the rock has not: say which is still to come.
      pilot.tow.inZone ? (compact ? 'IN ZONE' : 'IN THE ZONE') : `→ ${pilot.tow.destination}`,
      cursor,
      y + statusY,
      m.valuePx - 1,
      pilot.tow.inZone ? HUD_INK.furnace : HUD_INK.text,
      'left',
      pilot.tow.inZone ? 800 : 500,
      Math.max(10, valueX - rangeWidth - 8 - cursor)
    );
  } else if (pilot.abilityActive || pilot.abilityCooldown > 0) {
    const toolInk = pilot.abilityActive ? HUD_INK.shield : HUD_INK.label;
    const nameWidth = drawLabel(ctx, pilot.toolName, x + m.pad, y + statusY, m.labelPx, toolInk);
    if (pilot.abilityActive) {
      drawValue(ctx, 'ACTIVE', valueX, y + statusY, m.valuePx - 1, toolInk, 'right', 700);
    } else {
      const chargeX = x + m.pad + nameWidth + 10;
      const chargeW = Math.max(12, valueX - 36 - chargeX);
      segmentedBar(
        ctx,
        chargeX,
        y + statusY - 2,
        chargeW,
        4,
        1 - pilot.abilityCooldown,
        pilot.color,
        {
          segments: compact ? 8 : 12,
          gap: 2,
        }
      );
      drawValue(
        ctx,
        `${Math.round((1 - pilot.abilityCooldown) * 100)}%`,
        valueX,
        y + statusY,
        m.valuePx - 1,
        HUD_INK.label,
        'right'
      );
    }
  }
  ctx.restore();
}
