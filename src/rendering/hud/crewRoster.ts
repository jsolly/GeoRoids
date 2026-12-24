import { kitGlyph } from './hudIcons';
import type { HudLayout } from './hudLayout';
import {
  crewHullInk,
  HULL_CRITICAL,
  HULL_WORN,
  type HudCrewMember,
  type HudRescue,
} from './hudModel';
import {
  chevron,
  drawLabel,
  drawValue,
  formatClock,
  formatRange,
  HUD_INK,
  type HudRect,
  paintPanel,
  RESCUE_INK,
  ringGauge,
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

/** A partner who drops off the server keeps their row this long: most are back within seconds. */
const GONE_MS = 20_000;

/**
 * The roster's rows: your partners. A partner never just disappears from it: one who is down,
 * respawning or cut off keeps their row, and the row says which. Nor do rows trade places as the
 * crew moves: the ones with room are whoever needs a rescue and then the nearest, but each stands
 * where it joined, so a glance always finds the same partner in the same place.
 */
export class CrewRows {
  /** In the order they first flew with you. */
  private readonly known: { member: HudCrewMember; seenAt: number }[] = [];

  /** The `room` rows to show first, then everyone there is no room for. */
  read(crew: readonly HudCrewMember[], room: number, now: number): readonly HudCrewMember[] {
    const { known } = this;
    for (const member of crew) {
      if (member.you) {
        continue;
      }
      // One who drops off and rejoins has a new id but the same name, and takes their row back.
      const row =
        known.find((entry) => entry.member.id === member.id) ??
        known.find(
          (entry) =>
            entry.member.name === member.name && !crew.some(({ id }) => id === entry.member.id)
        );
      if (row) {
        row.member = member;
        row.seenAt = now;
      } else {
        known.push({ member, seenAt: now });
      }
    }
    for (let index = known.length - 1; index >= 0; index--) {
      if (now - (known[index]?.seenAt ?? now) > GONE_MS) {
        known.splice(index, 1);
      }
    }
    const rows = known.map(({ member, seenAt }) =>
      seenAt === now ? member : { ...member, gone: true, rescue: null }
    );
    if (rows.length <= room) {
      return rows;
    }
    const urgent = [...rows].sort(
      (a, b) =>
        Number(a.gone) - Number(b.gone) ||
        Number(b.rescue !== null) - Number(a.rescue !== null) ||
        a.distance - b.distance
    );
    const shown = new Set(urgent.slice(0, room));
    return [...rows.filter((row) => shown.has(row)), ...urgent.slice(room)];
  }

  reset(): void {
    this.known.length = 0;
  }
}

/** The roster's painted height for this many rows. */
export function crewRosterHeight(layout: HudLayout['roster'], rows: number): number {
  return rows === 0
    ? 0
    : layout.headerHeight + Math.min(layout.maxRows, rows) * layout.rowHeight + 6;
}

/**
 * The crew roster: your partners, and nothing at all while you fly alone. Every
 * row says how far away they are and which way, in their callsign color with a bold bearing
 * chevron, so the crew can always find each other, plus their hull. A hurt partner's row adds what
 * is left of it, and one more blow from going down the row turns amber; a downed partner's row turns
 * to a rescue call with a layout of its own. A phone drops the header, so the top band stays
 * slim.
 */
export function drawCrewRoster(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  rows: readonly HudCrewMember[],
  now: number,
  clear = 0
): void {
  const { roster, compact } = layout;
  if (rows.length === 0) {
    return;
  }
  const visible = rows.slice(0, roster.maxRows);
  const height = crewRosterHeight(roster, visible.length);
  const rect = { x: roster.x, y: roster.y, width: roster.width, height };
  const pad = compact ? 8 : 12;
  const labelPx = compact ? 11 : 12;
  const namePx = compact ? 13.5 : 15.5;
  const right = rect.x + rect.width - pad;

  ctx.save();
  const anyDowned = visible.some((member) => member.downed);
  paintPanel(ctx, rect, {
    rim: anyDowned ? RESCUE_INK : HUD_INK.teammate,
    now,
    cut: compact ? 8 : 11,
    clear,
  });
  if (roster.headerHeight > 0) {
    const headerY = rect.y + roster.headerHeight / 2 + 1;
    drawLabel(ctx, 'Crew', rect.x + pad, headerY, labelPx, HUD_INK.teammate);
    const flying = 1 + rows.filter((member) => !member.gone).length;
    drawLabel(
      ctx,
      `${flying} ${flying === 1 ? 'pilot' : 'pilots'}`,
      right,
      headerY,
      labelPx,
      HUD_INK.text,
      'right'
    );
  }

  visible.forEach((member, index) => {
    // With no header over them, a phone's rows sit in from the rim.
    const rowY = rect.y + roster.headerHeight + (compact ? 3 : 0) + index * roster.rowHeight;
    const lineY = rowY + (compact ? 9 : 11.5);
    const subY = rowY + (compact ? 19.5 : 26.5);
    const glyphX = rect.x + pad + 5;
    const ink = member.color;
    if (member.rescue !== null) {
      drawRescueRow(ctx, member, member.rescue, rect, rowY, roster.rowHeight, compact, now);
      return;
    }
    const away = member.dead || member.gone;
    const hurt = !away && member.health < HULL_WORN;
    const failing = !away && member.health < HULL_CRITICAL;
    const percent = `${Math.ceil(member.health * 100)}%`;
    const percentInk = failing ? '#FFF7E6' : HUD_INK.warning;
    if (failing) {
      ctx.fillStyle = HUD_INK.warning;
      ctx.globalAlpha = 0.3;
      ctx.fillRect(rect.x + 2, rowY + 1, rect.width - 4, roster.rowHeight - 2);
      ctx.globalAlpha = 1;
      ctx.fillRect(rect.x + 2, rowY + 1, 4, roster.rowHeight - 2);
    }
    // A slim accent tab in the pilot's crew color marks the row as theirs.
    ctx.fillStyle = failing ? HUD_INK.warning : ink;
    ctx.globalAlpha = 0.8;
    ctx.fillRect(rect.x + 2, rowY + 3, 2, roster.rowHeight - 6);
    kitGlyph(ctx, member.kitId, glyphX, lineY, compact ? 5.5 : 6.5, ink);

    // Right column: the partner's range and a chevron pointing at them. A phone's rows have room
    // for one figure, and what is left of a hurt partner's hull is the one that matters.
    const arrowRoom = away ? 0 : compact ? 17 : 19;
    const rangeWidth = away
      ? 0
      : drawValue(
          ctx,
          compact && hurt ? percent : formatRange(member.distance),
          right - arrowRoom,
          lineY,
          compact && hurt ? namePx + 1.5 : namePx,
          compact && hurt ? percentInk : ink,
          'right',
          compact && hurt ? 800 : 700
        );
    if (!away) {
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

    if (away) {
      // No hull to gauge: the row says why, on a slow beat, until they are back.
      ctx.globalAlpha = 0.72 + 0.28 * Math.sin(now / 420);
      drawLabel(
        ctx,
        member.gone ? 'Reconnecting' : 'Respawning',
        nameX,
        subY - (compact ? 0 : 1),
        compact ? 11 : 12,
        HUD_INK.warning
      );
      ctx.globalAlpha = 1;
      return;
    }
    // Hurt, they say how much hull is left; about to go down, the whole row says it.
    const percentWidth =
      hurt && !compact
        ? drawValue(ctx, percent, right, subY + 1.5, 14.5, percentInk, 'right', 800) + 6
        : 0;
    const barH = compact ? 6 : 7;
    segmentedBar(
      ctx,
      nameX,
      subY - barH / 2,
      right - percentWidth - nameX,
      barH,
      member.health,
      crewHullInk(member.health),
      { segments: compact ? 10 : 14, gap: 1.5 }
    );
  });
  ctx.restore();
}

/**
 * A downed partner's row, on amber: a medic's cross in a ring that drains with the rescue window,
 * their name, the seconds left as the largest figure on the panel, and the way to them.
 */
function drawRescueRow(
  ctx: CanvasRenderingContext2D,
  member: HudCrewMember,
  rescue: HudRescue,
  rect: HudRect,
  rowY: number,
  rowHeight: number,
  compact: boolean,
  now: number
): void {
  const cy = rowY + rowHeight / 2;
  const reviving = rescue.revive !== null;
  const ink = reviving ? HUD_INK.health : RESCUE_INK;
  ctx.save();
  ctx.globalAlpha = 0.2 + 0.18 * Math.sin(now / 200) ** 2;
  ctx.fillStyle = ink;
  ctx.fillRect(rect.x + 2, rowY + 1, rect.width - 4, rowHeight - 2);
  ctx.globalAlpha = 1;
  ctx.fillRect(rect.x + 2, rowY + 1, 3, rowHeight - 2);

  const ringR = compact ? 8.5 : 10.5;
  const ringX = rect.x + (compact ? 17 : 22);
  ringGauge(ctx, ringX, cy, ringR, 2.5, rescue.revive ?? rescue.remaining, ink);
  const arm = ringR * 0.52;
  ctx.fillStyle = ink;
  ctx.fillRect(ringX - arm, cy - 1.4, arm * 2, 2.8);
  ctx.fillRect(ringX - 1.4, cy - arm, 2.8, arm * 2);

  // Right to left: which way, then how long, so the name gives up room first.
  const chevronR = compact ? 6.5 : 7.5;
  const chevronX = rect.x + rect.width - (compact ? 13 : 18);
  chevron(ctx, chevronX, cy, chevronR, member.bearing, ink);
  const clockPx = compact ? 17 : 20;
  const clockRight = chevronX - chevronR - 5;
  const clockWidth = drawValue(
    ctx,
    formatClock(rescue.seconds),
    clockRight,
    cy + 0.5,
    clockPx,
    '#FFF7E6',
    'right',
    800
  );
  const nameX = ringX + ringR + (compact ? 6 : 9);
  const namePx = compact ? 12.5 : 14;
  ctx.font = valueFont(namePx, 700);
  const name = fitCrewName(ctx, member.name, clockRight - clockWidth - 6 - nameX);
  drawValue(ctx, name, nameX, cy, namePx, ink, 'left', 700);
  ctx.restore();
}
