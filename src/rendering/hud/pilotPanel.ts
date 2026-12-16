import { formatPoints } from '../../utils/formatPoints';
import { crateIcon, kitBadge, pointsIcon, towIcon } from './hudIcons';
import type { HudPilot } from './hudModel';
import { HULL_CRITICAL } from './hudModel';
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
} from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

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
  labelPx: 9,
  rowYs: [66, 84, 101],
  barX: 62,
  barRight: 70,
  barH: 9,
  segments: 20,
  valuePx: 12,
};

const PHONE: PanelMetrics = {
  pad: 9,
  badgeR: 15,
  badgeY: 21,
  nameX: 42,
  nameY: 15,
  namePx: 13,
  kitY: 29,
  labelPx: 8,
  rowYs: [47, 61, 75],
  barX: 40,
  barRight: 44,
  barH: 7,
  segments: 14,
  valuePx: 10,
};

/** The pilot panel: who you are, your hull and spawn shield, your hold, your points, your tool. */
export function drawPilotPanel(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  pilot: HudPilot,
  motion: HudMotion,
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
  paintPanel(ctx, rect, { rim: pilot.color, alert, clear });

  kitBadge(ctx, pilot.kitId, x + m.pad + m.badgeR - 2, y + m.badgeY, m.badgeR, pilot.color, alert);

  // Points, top right, rolling toward the balance, with a gold "+N" that rises and fades.
  const pointsText = formatPoints(motion.points());
  const pointsRight = x + w - m.pad;
  const pointsWidth = drawValue(
    ctx,
    pointsText,
    pointsRight,
    y + m.nameY,
    m.namePx,
    HUD_INK.points,
    'right',
    700
  );
  pointsIcon(ctx, pointsRight - pointsWidth - m.namePx * 0.62, y + m.nameY, m.namePx * 0.45);
  const pop = motion.pop(now);
  if (pop) {
    ctx.globalAlpha = pop.t < 0.7 ? 1 : 1 - (pop.t - 0.7) / 0.3;
    drawValue(
      ctx,
      `+${formatPoints(pop.amount)}`,
      pointsRight,
      y + m.kitY - (compact ? 0 : 2) + pop.t * -3,
      m.valuePx,
      HUD_INK.points,
      'right',
      700
    );
    ctx.globalAlpha = 1;
  } else if (pilot.silk > 0) {
    // Stored spider silk sits quietly under the points once you hold any.
    drawLabel(
      ctx,
      `${shortCount(pilot.silk)} silk`,
      pointsRight,
      y + m.kitY,
      m.labelPx,
      HUD_INK.muted,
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
  const hullInk = critical ? HUD_INK.danger : HUD_INK.health;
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
  segmentedBar(ctx, barX, y + hullY - m.barH / 2, barW, m.barH, hull, hullInk, {
    segments: m.segments,
    trail: motion.hullTrail(),
    flash: motion.hitFlash(now),
    pulse: critical ? breathe : 0,
  });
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
  if (compact) {
    drawLabel(ctx, 'Ore', x + m.pad, y + oreY, m.labelPx);
  } else {
    crateIcon(ctx, x + m.pad + m.labelPx * 0.5, y + oreY, m.labelPx * 0.5, HUD_INK.cargo);
    drawLabel(ctx, 'Ore', x + m.pad + m.labelPx * 1.5, y + oreY, m.labelPx);
  }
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
    }
  );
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

  // Status: the tow and where to take it, or the ship tool's charge.
  if (pilot.tow) {
    towIcon(ctx, x + m.pad + 4, y + statusY, m.labelPx * 0.55, HUD_INK.cargo);
    let cursor = x + m.pad + 14;
    cursor += drawLabel(ctx, 'Tow', cursor, y + statusY, m.labelPx, HUD_INK.cargo) + 8;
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
  } else {
    const ready = pilot.abilityCooldown <= 0;
    const toolInk = pilot.abilityActive ? HUD_INK.shield : ready ? pilot.color : HUD_INK.label;
    const nameWidth = drawLabel(ctx, pilot.abilityName, x + m.pad, y + statusY, m.labelPx, toolInk);
    if (ready) {
      drawValue(
        ctx,
        pilot.abilityActive ? 'ACTIVE' : 'READY',
        valueX,
        y + statusY,
        m.valuePx - 1,
        toolInk,
        'right',
        700
      );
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
