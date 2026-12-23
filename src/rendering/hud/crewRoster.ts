import { kitGlyph } from './hudIcons';
import type { HudLayout } from './hudLayout';
import { type HudCrewMember, hullInk } from './hudModel';
import {
  chevron,
  drawLabel,
  drawValue,
  formatClock,
  formatRange,
  HUD_INK,
  paintPanel,
  RESCUE_INK,
  segmentedBar,
  valueFont,
} from './hudStyle';

const ELLIPSIS = '…';

type TextMeasurer = Pick<CanvasRenderingContext2D, 'measureText'>;

/**
 * Keep the full name when it fits, otherwise use the longest measured prefix that leaves room
 * for an ellipsis. Array.from keeps surrogate pairs intact.
 */
function fitCrewName(ctx: TextMeasurer, name: string, maxWidth: number): string {
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) {
    return '';
  }
  if (ctx.measureText(name).width <= maxWidth) {
    return name;
  }
  if (ctx.measureText(ELLIPSIS).width > maxWidth) {
    return '';
  }
  const characters = Array.from(name);
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const count = Math.ceil((low + high) / 2);
    const candidate = `${characters.slice(0, count).join('').trimEnd()}${ELLIPSIS}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      low = count;
    } else {
      high = count - 1;
    }
  }
  return `${characters.slice(0, low).join('').trimEnd()}${ELLIPSIS}`;
}

/** The roster lists your partners: the pilot panel already says who you are and how you fare. */
export function crewRosterRows(crew: readonly HudCrewMember[]): readonly HudCrewMember[] {
  return crew.filter((member) => !member.you);
}

/** The roster's painted height for this many rows. */
export function crewRosterHeight(layout: HudLayout['roster'], rows: number): number {
  return rows === 0
    ? 0
    : layout.headerHeight + Math.min(layout.maxRows, rows) * layout.rowHeight + 6;
}

/**
 * The crew roster: your partners, nearest first, and nothing at all while you fly alone. Every
 * row says how far away they are and which way, in their callsign color with a bold bearing
 * chevron, so the crew can always find each other, plus their hull; a downed partner's row turns
 * to a rescue call. A phone drops the header, so the top band stays slim.
 */
export function drawCrewRoster(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  crew: readonly HudCrewMember[],
  now: number,
  clear = 0
): void {
  const { roster, compact } = layout;
  const rows = crewRosterRows(crew);
  if (rows.length === 0) {
    return;
  }
  const visible = rows.slice(0, roster.maxRows);
  const height = crewRosterHeight(roster, visible.length);
  const rect = { x: roster.x, y: roster.y, width: roster.width, height };
  const pad = compact ? 8 : 12;
  const labelPx = compact ? 11 : 10.5;
  const namePx = compact ? 12.5 : 13.5;
  const right = rect.x + rect.width - pad;

  ctx.save();
  const anyDowned = visible.some((member) => member.downed);
  paintPanel(ctx, rect, {
    rim: HUD_INK.teammate,
    now,
    cut: compact ? 8 : 11,
    alert: anyDowned ? 0.5 + 0.4 * Math.sin(now / 160) : 0,
    alertBody: false,
    clear,
  });
  if (roster.headerHeight > 0) {
    const headerY = rect.y + roster.headerHeight / 2 + 1;
    drawLabel(ctx, 'Crew', rect.x + pad, headerY, labelPx, HUD_INK.teammate);
    drawLabel(
      ctx,
      `${crew.length} ${crew.length === 1 ? 'pilot' : 'pilots'}`,
      right,
      headerY,
      labelPx,
      HUD_INK.label,
      'right'
    );
  }

  visible.forEach((member, index) => {
    // With no header over them, a phone's rows sit in from the rim.
    const rowY = rect.y + roster.headerHeight + (compact ? 3 : 0) + index * roster.rowHeight;
    const lineY = rowY + (compact ? 9 : 10);
    const subY = rowY + (compact ? 18.5 : 22);
    const glyphX = rect.x + pad + 5;
    const calling = member.downed;
    const ink = calling ? RESCUE_INK : member.color;
    if (calling) {
      // A downed partner's row lights amber: it is the most urgent thing on the panel.
      ctx.fillStyle = RESCUE_INK;
      ctx.globalAlpha = 0.14 + 0.16 * Math.sin(now / 200) ** 2;
      ctx.fillRect(rect.x + 2, rowY + 1, rect.width - 4, roster.rowHeight - 2);
      ctx.globalAlpha = 1;
    }

    // A slim accent tab in the pilot's crew color marks the row as theirs.
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.8;
    ctx.fillRect(rect.x + 2, rowY + 3, 2, roster.rowHeight - 6);
    ctx.globalAlpha = member.dead ? 0.4 : 1;
    kitGlyph(ctx, member.kitId, glyphX, lineY, compact ? 5.5 : 6.5, ink);

    // Right column: the partner's range and a chevron pointing at them.
    const status = member.dead ? 'lost' : formatRange(member.distance);
    const arrowRoom = compact ? 17 : 19;
    const rangeWidth = drawValue(ctx, status, right - arrowRoom, lineY, namePx, ink, 'right', 700);
    if (!member.dead) {
      // The bearing chevron sits on a dark disc with a callsign rim, so it reads at a glance.
      const cx = right - (compact ? 7 : 8);
      ctx.beginPath();
      ctx.arc(cx, lineY, compact ? 7 : 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(4, 8, 20, 0.8)';
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.stroke();
      chevron(ctx, cx, lineY, compact ? 5.5 : 6.5, member.bearing, ink);
    }

    const nameX = glyphX + (compact ? 10 : 13);
    ctx.font = valueFont(namePx, 600);
    const nameRoom = right - arrowRoom - rangeWidth - 8 - nameX;
    drawValue(ctx, fitCrewName(ctx, member.name, nameRoom), nameX, lineY, namePx, ink, 'left', 600);

    // Second line: the pilot's hull, or what they need from you.
    if (calling) {
      const seconds = member.rescue?.seconds ?? 0;
      drawLabel(ctx, `Rescue ${formatClock(seconds)}`, nameX, subY, 11, RESCUE_INK);
    } else {
      const barWidth = compact ? Math.min(64, right - nameX) : 92;
      segmentedBar(
        ctx,
        nameX,
        subY - (compact ? 1.5 : 2),
        barWidth,
        compact ? 3 : 4,
        member.health,
        hullInk(member.health),
        { segments: compact ? 8 : 10, gap: 1.5 }
      );
    }
    ctx.globalAlpha = 1;
  });
  ctx.restore();
}
