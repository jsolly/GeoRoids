import { formatPoints } from '../../utils/formatPoints';
import { kitGlyph, pointsIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import { HULL_CRITICAL, type HudCrewMember } from './hudModel';
import {
  chevron,
  drawLabel,
  drawValue,
  formatRange,
  HUD_INK,
  labelFont,
  paintPanel,
  segmentedBar,
  valueFont,
} from './hudStyle';

const ELLIPSIS = '…';
const RESCUE_INK = '#FFBD69';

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

/** The roster's painted height for this many pilots. */
export function crewRosterHeight(layout: HudLayout['roster'], pilots: number): number {
  const rows = Math.max(1, Math.min(layout.maxRows, pilots));
  return layout.headerHeight + rows * layout.rowHeight + 6;
}

/**
 * The crew roster: you, then your partners nearest first. Every partner row says how far away
 * they are and which way, so the pair can always find each other, plus their hull; a downed
 * partner's row turns to a rescue call.
 */
export function drawCrewRoster(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  crew: readonly HudCrewMember[],
  now: number,
  ownPoints: number,
  clear = 0
): void {
  if (crew.length === 0) {
    return;
  }
  const { roster, compact } = layout;
  const visible = crew.slice(0, roster.maxRows);
  const height = crewRosterHeight(roster, visible.length);
  const rect = { x: roster.x, y: roster.y, width: roster.width, height };
  const pad = compact ? 8 : 12;
  const labelPx = compact ? 8 : 9;
  const namePx = compact ? 11 : 12.5;
  const right = rect.x + rect.width - pad;

  ctx.save();
  const anyDowned = visible.some((member) => member.downed && !member.you);
  paintPanel(ctx, rect, {
    rim: HUD_INK.teammate,
    cut: compact ? 8 : 11,
    alert: anyDowned ? 0.5 + 0.4 * Math.sin(now / 160) : 0,
    alertBody: false,
    clear,
  });
  const headerY = rect.y + roster.headerHeight / 2 + 1;
  drawLabel(ctx, 'Crew', rect.x + pad, headerY, labelPx, HUD_INK.teammate);
  drawLabel(
    ctx,
    `${crew.length} ${crew.length === 1 ? 'pilot' : 'pilots'}`,
    right,
    headerY,
    labelPx,
    HUD_INK.muted,
    'right'
  );

  visible.forEach((member, index) => {
    const rowY = rect.y + roster.headerHeight + index * roster.rowHeight;
    const lineY = rowY + (compact ? 8 : 10);
    const subY = rowY + (compact ? 18 : 22);
    const glyphX = rect.x + pad + 5;
    const hurt = member.you && !member.dead && member.health < HULL_CRITICAL;
    const ink = member.downed && !member.you ? RESCUE_INK : hurt ? HUD_INK.danger : member.color;
    if (hurt) {
      // Your own row warms red with the pilot panel while the hull is critical.
      ctx.fillStyle = HUD_INK.danger;
      ctx.globalAlpha = 0.12 + 0.1 * Math.sin(now / 140) ** 2;
      ctx.fillRect(rect.x + 2, rowY + 1, rect.width - 4, roster.rowHeight - 2);
      ctx.globalAlpha = 1;
    }

    // A slim accent tab in the pilot's crew color marks the row as theirs.
    ctx.fillStyle = ink;
    ctx.globalAlpha = member.you ? 0.9 : 0.7;
    ctx.fillRect(rect.x + 2, rowY + 3, 2, roster.rowHeight - 6);
    ctx.globalAlpha = member.dead ? 0.4 : 1;
    kitGlyph(ctx, member.kitId, glyphX, lineY, compact ? 5.5 : 6.5, ink);

    // Right column: the partner's range and a chevron pointing at them; your own score on yours.
    let rightWidth: number;
    if (member.you) {
      // Credits wear the gold star the pilot panel's counter wears, so the figure reads as credits,
      // and roll with that counter, so a delivery lands in both at once.
      const px = compact ? 10 : 11;
      rightWidth = drawValue(
        ctx,
        formatPoints(ownPoints),
        right,
        lineY,
        px,
        HUD_INK.points,
        'right',
        600
      );
      pointsIcon(ctx, right - rightWidth - px * 0.6, lineY, px * 0.42);
      rightWidth += px * 1.2;
    } else {
      const status = member.dead ? 'down' : formatRange(member.distance);
      rightWidth = drawValue(
        ctx,
        status,
        right - (compact ? 13 : 15),
        lineY,
        compact ? 10.5 : 11.5,
        ink,
        'right',
        600
      );
      if (!member.dead) {
        chevron(ctx, right - (compact ? 5 : 6), lineY, compact ? 4.5 : 5.5, member.bearing, ink);
      }
      rightWidth += compact ? 13 : 15;
    }

    const nameX = glyphX + (compact ? 10 : 13);
    ctx.font = valueFont(namePx, 600);
    const you = member.you ? ' (you)' : '';
    ctx.font = labelFont(labelPx);
    const youWidth = you === '' ? 0 : ctx.measureText(you).width;
    ctx.font = valueFont(namePx, 600);
    const nameRoom = right - rightWidth - 8 - nameX - youWidth;
    const name = fitCrewName(ctx, member.name, nameRoom);
    const nameWidth = drawValue(ctx, name, nameX, lineY, namePx, ink, 'left', 600);
    if (you !== '') {
      ctx.font = labelFont(labelPx);
      ctx.fillStyle = HUD_INK.muted;
      ctx.textAlign = 'left';
      ctx.fillText(you, nameX + nameWidth, lineY);
    }

    // Second line: the pilot's hull, or what they need from you.
    if (member.downed && !member.you) {
      drawLabel(ctx, 'Needs rescue', nameX, subY, compact ? 7.5 : 8.5, RESCUE_INK);
    } else {
      const barWidth = compact ? Math.min(64, right - nameX) : 92;
      segmentedBar(
        ctx,
        nameX,
        subY - (compact ? 1.5 : 2),
        barWidth,
        compact ? 3 : 4,
        member.health,
        member.health < 0.3 ? HUD_INK.danger : HUD_INK.health,
        { segments: compact ? 8 : 10, gap: 1.5 }
      );
      if (!compact && !member.you) {
        const width = drawValue(
          ctx,
          formatPoints(member.score),
          right,
          subY,
          9.5,
          HUD_INK.points,
          'right',
          500
        );
        pointsIcon(ctx, right - width - 6, subY, 4);
      }
    }
    ctx.globalAlpha = 1;
  });
  ctx.restore();
}
