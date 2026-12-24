import { formatPoints } from '../../utils/formatPoints';
import type { HudFx } from './hudFx';
import { crateIcon, kitBadge, oreIcon, pointsIcon, towIcon } from './hudIcons';
import type { HudPilot } from './hudModel';
import { HULL_CRITICAL, hullInk } from './hudModel';
import type { HudMotion } from './hudMotion';
import {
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
  barH: number;
  segments: number;
  valuePx: number;
}

const DESKTOP: PanelMetrics = {
  pad: 14,
  badgeR: 23,
  badgeY: 33,
  nameX: 64,
  nameY: 22,
  namePx: 16,
  kitY: 41,
  labelPx: 10.5,
  rowYs: [66, 84, 101],
  barX: 70,
  barRight: 70,
  barH: 9,
  segments: 20,
  valuePx: 12.5,
};

const PHONE: PanelMetrics = {
  pad: 9,
  badgeR: 15,
  badgeY: 21,
  nameX: 42,
  nameY: 15,
  namePx: 14,
  kitY: 31,
  labelPx: 11,
  rowYs: [50, 65, 80],
  /** Clear of SHIELD, the longest label a bar follows. */
  barX: 64,
  barRight: 38,
  barH: 7,
  segments: 12,
  valuePx: 12,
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

/** The pilot panel: who you are, your hull and spawn shield, your hold, your points, your work. */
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
  const breathe = critical ? 0.5 + 0.5 * Math.sin(now / 140) : 0;
  const alert = Math.max(
    motion.hitAlert(now),
    critical ? 0.25 + 0.35 * breathe : 0,
    pilot.downed ? 0.45 : 0
  );

  ctx.save();
  const landedSweep = fx.landed(now);
  const hitSweep = motion.hitSweep(now);
  paintPanel(ctx, rect, {
    rim: pilot.color,
    now,
    alert,
    clear,
    // A payout landing sweeps gold light across the slab; a hit sweeps red.
    sweep: hitSweep >= 0 ? hitSweep : landedSweep ? landedSweep.t * 2 : -1,
    sweepInk: hitSweep >= 0 ? HUD_INK.danger : HUD_INK.points,
  });

  kitBadge(ctx, pilot.kitId, x + m.pad + m.badgeR - 2, y + m.badgeY, m.badgeR, pilot.color, alert);

  // Points, top right, rolling toward the balance. A landing reward lights the counter gold and
  // swells it, and its "+N" settles underneath.
  const pointsText = formatPoints(motion.points());
  const pointsRight = x + w - m.pad;
  const flash = fx.creditFlash(now);
  if (flash > 0) {
    ctx.save();
    ctx.globalAlpha = 0.5 * flash;
    ctx.fillStyle = HUD_INK.points;
    ctx.beginPath();
    ctx.ellipse(
      pointsRight - m.namePx * 1.8,
      y + m.nameY,
      m.namePx * 3.2,
      m.namePx * 0.95,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();
  }
  if (flash > 0) {
    // A gold shock ring leaves the counter as the payout lands.
    ctx.save();
    ctx.globalAlpha = 0.85 * flash;
    ctx.strokeStyle = HUD_INK.points;
    ctx.lineWidth = 1 + 2.5 * flash;
    ctx.beginPath();
    ctx.ellipse(
      pointsRight - m.namePx * 1.8,
      y + m.nameY,
      m.namePx * (2.2 + 2.4 * (1 - flash)),
      m.namePx * (0.8 + 0.9 * (1 - flash)),
      0,
      0,
      Math.PI * 2
    );
    ctx.stroke();
    ctx.restore();
  }
  const pointsPx = m.namePx * (1 + 0.42 * flash);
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
  const landed = fx.landed(now);
  if (landed) {
    ctx.globalAlpha = landed.t < 0.7 ? 1 : 1 - (landed.t - 0.7) / 0.3;
    drawValue(
      ctx,
      `+${formatPoints(landed.amount)}`,
      pointsRight,
      y + m.kitY - (compact ? 0 : 2) + landed.t * -3,
      m.valuePx * (1.2 + 0.25 * flash),
      HUD_INK.points,
      'right',
      700
    );
    ctx.globalAlpha = 1;
  } else if (digging.streak) {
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
  // The gauge changes color as it drains: green, amber below 55%, red and breathing below 30%.
  const shielded = pilot.shield > 0;
  drawLabel(
    ctx,
    shielded && !pilot.downed ? 'Shield' : 'Hull',
    x + m.pad,
    y + hullY,
    m.labelPx,
    pilot.downed
      ? HUD_INK.danger
      : shielded
        ? HUD_INK.shield
        : critical
          ? HUD_INK.danger
          : HUD_INK.label
  );
  segmentedBar(
    ctx,
    barX,
    y + hullY - m.barH / 2,
    barW,
    m.barH,
    hull,
    hullInk(hull, alert > 0.3 ? '#FFF1F2' : HUD_INK.health),
    {
      segments: m.segments,
      trail: motion.hullTrail(),
      flash: motion.hitFlash(now),
      pulse: critical ? breathe : 0,
    }
  );
  if (shielded) {
    // The spawn shield is a bright band over the hull that drains as protection runs out.
    ctx.globalAlpha = 0.7 + 0.3 * Math.sin(now / 90) ** 2;
    ctx.fillStyle = HUD_INK.shield;
    ctx.fillRect(barX, y + hullY - m.barH / 2 - 3.5, barW * pilot.shield, 2);
    ctx.globalAlpha = 1;
  }
  drawValue(
    ctx,
    // A downed hull reads DOWN until a crewmate's rescue brings it back.
    pilot.downed ? 'DOWN' : pilot.alive ? String(Math.ceil(pilot.health)) : '0',
    valueX,
    y + hullY,
    m.valuePx,
    critical || pilot.downed ? HUD_INK.danger : HUD_INK.text,
    'right'
  );

  // Ore in the hold.
  const full = pilot.cargo >= pilot.cargoCapacity;
  const { rock } = digging;
  // While you dig, the row wears the rock's mineral: its icon kicks with every chip, and a line
  // under the hold burns down with the rock, so the panel works the rock with you.
  const oreX = x + m.pad + m.labelPx * 0.5;
  const oreInk = rock ? rock.ink : HUD_INK.label;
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
      flash: 0.7 * fx.orePulse(now),
    }
  );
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
    full ? HUD_INK.points : HUD_INK.text,
    'right'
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
      `→ ${pilot.tow.destination}`,
      cursor,
      y + statusY,
      m.valuePx - 1,
      HUD_INK.text,
      'left',
      500,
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
