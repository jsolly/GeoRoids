import type { CrewReturn } from '../crewLosses';
import { crewWorkIcon } from './crewWork';
import { kitGlyph } from './hudIcons';
import type { HudLayout } from './hudLayout';
import { crewHullInk, HULL_FAILING, HULL_WORN, type HudCrewMember } from './hudModel';
import {
  backIcon,
  chevron,
  drawValue,
  fitText,
  formatClock,
  formatRange,
  type Glass,
  HUD_INK,
  type HudRect,
  paintPanel,
  RESCUE_INK,
  segmentedBar,
  valueFont,
  writeOn,
} from './hudStyle';

/** A partner who drops off the server keeps their row this long: most are back within seconds. */
const GONE_MS = 20_000;

/**
 * The roster's rows: your partners. A partner never just disappears from it: one who is down,
 * destroyed or cut off keeps their row, and the row says which. Nor do rows trade places as the
 * crew moves: the ones with room are whoever needs help and then the nearest, but each stands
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
      seenAt === now ? member : { ...member, gone: true, rescue: null, loss: null }
    );
    if (rows.length <= room) {
      return rows;
    }
    const urgent = [...rows].sort(
      (a, b) =>
        Number(a.gone) - Number(b.gone) ||
        Number(b.loss !== null) - Number(a.loss !== null) ||
        Number(b.rescue !== null) - Number(a.rescue !== null) ||
        Number(failing(b)) - Number(failing(a)) ||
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
  return rows === 0 ? 0 : Math.min(layout.maxRows, rows) * layout.rowHeight + 4;
}

/** One row's measures: the name and range on its first line, the hull's gauge on its second. */
const ROW = {
  desktop: {
    pad: 12,
    name: 17,
    range: 17,
    hurt: 16,
    line: 14,
    sub: 31,
    bar: 8,
    arrow: 7.5,
    tab: 14,
  },
  phone: { pad: 8, name: 14, range: 14, hurt: 14, line: 10, sub: 23, bar: 7, arrow: 5.5, tab: 8 },
} as const;
/** The same cut as the pilot panel's, mirrored: what flies in past the corner stays in sight. */
const CUT = 16;
/** The words that count: near white, so they read on the dark plate whatever the row's color. */
const BRIGHT = '#FFF7E6';

type RowLook = (typeof ROW)['desktop' | 'phone'];

/**
 * The crew roster: your partners, and nothing at all while you fly alone. Every row says who, in
 * their callsign color, how far and which way, what they are doing and what is left of their hull. A partner in trouble
 * keeps the same places: the hull's figure joins its bar in amber, a partner about to go down has
 * their whole row beat red, and a downed one's takes the medic's cross and its bar turns into the
 * time left to reach them. The loudest is a partner destroyed: a solid red row that says so and counts
 * down to their return.
 */
export function drawCrewRoster(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  rows: readonly HudCrewMember[],
  now: number,
  glass: Glass
): void {
  const { roster, compact } = layout;
  if (rows.length === 0) {
    return;
  }
  const visible = rows.slice(0, roster.maxRows);
  const height = crewRosterHeight(roster, visible.length);
  const rect = { x: roster.x, y: roster.y, width: roster.width, height };
  ctx.save();
  const face = paintPanel(ctx, rect, {
    rim: visible.some((member) => member.downed)
      ? RESCUE_INK
      : visible.some((member) => failing(member) || member.loss !== null)
        ? HUD_INK.danger
        : HUD_INK.teammate,
    now,
    glass,
    cut: compact ? 10 : CUT,
  });
  writeOn(ctx, glass, face, () => {
    visible.forEach((member, index) => {
      const y = rect.y + 2 + index * roster.rowHeight;
      drawRow(ctx, member, rect, y, roster.rowHeight, compact ? ROW.phone : ROW.desktop, now);
    });
  });
  ctx.restore();
}

/** Still flying, but one more blow from going down. */
function failing(member: HudCrewMember): boolean {
  return (
    !(member.dead || member.gone || member.downed || member.loss !== null) &&
    member.health < HULL_FAILING
  );
}

function drawRow(
  ctx: CanvasRenderingContext2D,
  member: HudCrewMember,
  rect: HudRect,
  y: number,
  height: number,
  look: RowLook,
  now: number
): void {
  const { rescue } = member;
  const away = member.dead || member.gone;
  const dying = failing(member);
  const trouble = rescue !== null || dying;
  const beat = 0.5 + 0.5 * Math.sin(now / 200);
  const lineY = y + look.line;
  const subY = y + look.sub;
  const left = rect.x + look.pad + 3;
  const right = rect.x + rect.width - look.pad;

  // It starts under the cut corner.
  const top = Math.max(y + 2, rect.y + look.tab);
  const flood = () => {
    ctx.beginPath();
    ctx.moveTo(rect.x + 2, top);
    ctx.lineTo(rect.x + 2 + top - y, y + 1);
    ctx.lineTo(rect.x + rect.width - 2, y + 1);
    ctx.lineTo(rect.x + rect.width - 2, y + height - 1);
    ctx.lineTo(rect.x + 2, y + height - 1);
    ctx.fill();
  };
  if (member.loss !== null) {
    drawLossRow(ctx, member, member.loss, { left, right, lineY, subY }, look, flood);
    return;
  }
  if (dying) {
    // The whole row beats red, clear of the panel's edges.
    ctx.fillStyle = HUD_INK.danger;
    ctx.globalAlpha = 0.24 + 0.34 * beat;
    flood();
  }
  // The tab in the pilot's color marks the row as theirs; in trouble it is broad and beats.
  ctx.fillStyle = dying ? HUD_INK.danger : trouble ? RESCUE_INK : member.color;
  ctx.globalAlpha = trouble ? 0.7 + 0.3 * beat : 0.85;
  ctx.fillRect(rect.x + 2, top, trouble ? 5 : 2.5, y + height - 2 - top);
  ctx.globalAlpha = 1;

  let nameRoom = right - left;
  if (!away) {
    const cx = right - look.arrow;
    chevron(
      ctx,
      cx,
      lineY,
      look.arrow,
      member.bearing,
      rescue === null ? member.color : RESCUE_INK
    );
    const rangeRight = cx - look.arrow - 4;
    const range = drawValue(
      ctx,
      formatRange(member.distance),
      rangeRight,
      lineY + 0.5,
      look.range,
      trouble ? BRIGHT : member.color,
      'right',
      700
    );
    nameRoom = rangeRight - range - 7 - left;
  }
  let nameX = left;
  if (rescue !== null) {
    // The medic's cross of the beacon over their wreck.
    const arm = look.name * 0.36;
    const cx = left + arm;
    backIcon(ctx, cx, lineY, arm * 1.4);
    ctx.fillStyle = rescue.revive === null ? RESCUE_INK : HUD_INK.health;
    ctx.fillRect(cx - arm, lineY - arm * 0.36, arm * 2, arm * 0.72);
    ctx.fillRect(cx - arm * 0.36, lineY - arm, arm * 0.72, arm * 2);
    nameX += arm * 2 + 6;
    nameRoom -= arm * 2 + 6;
  }
  ctx.font = valueFont(look.name, 700);
  const name = fitText(ctx, member.name, nameRoom);
  drawValue(ctx, name, nameX, lineY + 0.5, look.name, member.color, 'left', 700);

  if (away) {
    // No hull to gauge: the row says why, on a slow beat, until they are back.
    ctx.globalAlpha = 0.72 + 0.28 * Math.sin(now / 420);
    const why = member.gone ? 'Reconnecting' : 'Respawning';
    drawValue(ctx, why, left, subY, look.hurt - 1, HUD_INK.warning, 'left', 600);
    ctx.globalAlpha = 1;
    return;
  }
  // What they are doing leads the hull's line; with nothing to say it is their ship, held back.
  const icon = look.bar * 0.9;
  const barX = left + icon * 2 + 5;
  backIcon(ctx, left + icon, subY, icon);
  if (member.work === null) {
    ctx.globalAlpha = 0.5;
    kitGlyph(ctx, member.kitId, left + icon, subY, icon, member.color);
    ctx.globalAlpha = 1;
  } else {
    const ink = trouble ? BRIGHT : member.work === 'towing' ? HUD_INK.cargo : '#DCE6F2';
    crewWorkIcon(ctx, member.work, left + icon, subY, icon * 0.95, ink);
  }
  const bar = (share: number, ink: string, figure: string | null, figureInk: string) => {
    const room =
      figure === null
        ? 0
        : drawValue(ctx, figure, right, subY + 0.5, look.hurt, figureInk, 'right', 800) + 7;
    segmentedBar(ctx, barX, subY - look.bar / 2, right - room - barX, look.bar, share, ink, {
      segments: 10,
      gap: 1.5,
    });
  };
  if (rescue !== null) {
    // The time left to reach them, or the revive filling up.
    bar(
      rescue.revive ?? rescue.remaining,
      rescue.revive === null ? RESCUE_INK : HUD_INK.health,
      formatClock(rescue.seconds),
      BRIGHT
    );
    return;
  }
  const hurt = member.health < HULL_WORN;
  bar(
    member.health,
    crewHullInk(member.health),
    hurt ? `${member.percent}%` : null,
    dying ? BRIGHT : HUD_INK.warning
  );
}

/** A partner just destroyed: solid red, near-white words, and the wait for them running out. */
function drawLossRow(
  ctx: CanvasRenderingContext2D,
  member: HudCrewMember,
  loss: CrewReturn,
  at: { left: number; right: number; lineY: number; subY: number },
  look: RowLook,
  flood: () => void
): void {
  const { left, right, lineY, subY } = at;
  ctx.fillStyle = '#C8102E';
  flood();
  const seconds = String(loss.seconds);
  const px = look.name + (subY - lineY) * 0.6;
  // The countdown is as tall as the row, in the place the range and the arrow have on the others.
  const figure = drawValue(ctx, seconds, right, (lineY + subY) / 2 + 1, px, BRIGHT, 'right', 800);
  ctx.font = valueFont(look.name, 800);
  const room = right - figure - 8 - left;
  drawValue(
    ctx,
    fitText(ctx, member.name, room),
    left,
    lineY - 0.5,
    look.name,
    BRIGHT,
    'left',
    800
  );
  ctx.font = valueFont(look.hurt - 2.5, 800);
  const word = fitText(ctx, 'DESTROYED', room);
  drawValue(ctx, word, left, subY, look.hurt - 2.5, '#FFD5DC', 'left', 800);
  // The wait itself, draining along the row's foot.
  ctx.fillStyle = 'rgba(20, 0, 6, 0.45)';
  ctx.fillRect(left, subY + look.hurt * 0.5, room, 2);
  ctx.fillStyle = BRIGHT;
  ctx.fillRect(left, subY + look.hurt * 0.5, room * loss.remaining, 2);
}
