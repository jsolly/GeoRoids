import type { AsteroidMaterial } from '../../../shared-types';
import { checkMark, oreIcon, pointsIcon } from './hudIcons';
import type { HudObjective, HudRequirement } from './hudModel';
import {
  drawLabel,
  drawValue,
  HUD_INK,
  type HudRect,
  paintPanel,
  ringGauge,
  segmentedBar,
  shortCount,
} from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

const ACCENT = HUD_INK.local;
/** The whole list stays open this long after a delivery changes it. */
const OPEN_MS = 4200;
/** Opening and closing takes this long. */
const TURN_MS = 200;
/** A band of light crosses a requirement a delivery just fed, and its icon swells with it. */
const FED_MS = 900;
/** The closed card's height; its open height is the layout's. */
const CLOSED_HEIGHT = 36;

function requirementInk(requirement: HudRequirement) {
  return requirement.kind === 'points' ? HUD_INK.points : asteroidMapInk(requirement.kind);
}

function requirementIcon(
  ctx: CanvasRenderingContext2D,
  requirement: HudRequirement,
  cx: number,
  cy: number,
  s: number
): void {
  if (requirement.kind === 'points') {
    pointsIcon(ctx, cx, cy, s * 1.1);
  } else {
    oreIcon(ctx, requirement.kind, cx, cy, s);
  }
}

function share(requirement: HudRequirement): number {
  return Math.min(1, requirement.have / Math.max(1, requirement.need));
}

/**
 * What the crew should bring next: the load already on the cable when the order wants it, else
 * the ore closest to done, so there is always one finish line in sight.
 */
function nextRequirement(
  objective: HudObjective,
  towed: AsteroidMaterial | null
): HudRequirement | undefined {
  const open = objective.requirements.filter((requirement) => share(requirement) < 1);
  return (
    open.find((requirement) => requirement.kind === towed) ??
    open
      .filter((requirement) => requirement.kind !== 'points')
      .sort((a, b) => share(b) - share(a))[0] ??
    open[0]
  );
}

/**
 * The crew's shared build order. In flight it is one line, the next thing to bring and how much
 * is still missing, so it costs the sky almost nothing. A delivery, or coming in to a furnace
 * with a load, opens the full list; what was just fed is swept with light and its icon swells.
 */
export class ObjectiveCard {
  private readonly have = new Map<HudRequirement['kind'], number>();
  private readonly fedAt = new Map<HudRequirement['kind'], number>();
  private level = '';
  private changedAt = Number.NEGATIVE_INFINITY;
  private open = 0;
  private seenAt = Number.NaN;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  /** `arriving` keeps the list open: the pilot is bringing a load in. */
  observe(objective: HudObjective, arriving: boolean, now: number): void {
    const settled = this.level === objective.title;
    for (const { kind, have } of objective.requirements) {
      const before = this.have.get(kind);
      if (settled && before !== undefined && have > before) {
        this.fedAt.set(kind, now);
        this.changedAt = now;
      }
      this.have.set(kind, have);
    }
    if (!settled) {
      if (this.level !== '') {
        this.changedAt = now;
      }
      this.level = objective.title;
    }
    const elapsed = Number.isNaN(this.seenAt) ? 0 : Math.max(0, now - this.seenAt);
    this.seenAt = now;
    const goal = arriving || now - this.changedAt < OPEN_MS ? 1 : 0;
    const step = elapsed / TURN_MS;
    this.open += Math.max(-step, Math.min(step, goal - this.open));
  }

  /** The card's ground this frame; it grows downward as the list opens. */
  place(slot: HudRect, compact: boolean): HudRect {
    const { rect } = this;
    rect.x = slot.x;
    rect.y = slot.y;
    rect.width = slot.width;
    rect.height = compact ? slot.height : CLOSED_HEIGHT + (slot.height - CLOSED_HEIGHT) * this.open;
    return rect;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    slot: HudRect,
    objective: HudObjective,
    towed: AsteroidMaterial | null,
    compact: boolean,
    now: number,
    clear = 0
  ): void {
    const rect = this.place(slot, compact);
    ctx.save();
    paintPanel(ctx, rect, {
      rim: ACCENT,
      now,
      cut: compact ? 7 : 10,
      opacity: compact ? 0.78 : 0.84,
      clear,
    });
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    if (this.open < 0.5) {
      ctx.globalAlpha = 1 - this.open * 2;
      this.drawNext(ctx, rect, objective, towed, compact);
    } else {
      ctx.globalAlpha = this.open * 2 - 1;
      if (compact) {
        this.drawStrip(ctx, rect, objective, now);
      } else {
        this.drawList(ctx, rect, objective, now);
      }
    }
    ctx.restore();
    ctx.restore();
  }

  /** One line: the level being built, the next item, its gauge and what is still missing. */
  private drawNext(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    objective: HudObjective,
    towed: AsteroidMaterial | null,
    compact: boolean
  ): void {
    const cy = rect.y + rect.height / 2;
    const px = compact ? 12 : 13;
    const ringX = rect.x + (compact ? 15 : 21);
    ringGauge(ctx, ringX, cy, compact ? 9.5 : 12, compact ? 2.5 : 3, objective.progress, ACCENT);
    drawValue(ctx, objective.next, ringX, cy + 0.5, compact ? 11 : 12, ACCENT, 'center', 800);
    const next = nextRequirement(objective, towed);
    const right = rect.x + rect.width - (compact ? 10 : 14);
    if (next === undefined) {
      drawLabel(ctx, 'Order filled', ringX + 20, cy, px - 1, ACCENT);
      return;
    }
    const ink = requirementInk(next);
    const iconX = ringX + (compact ? 21 : 28);
    requirementIcon(ctx, next, iconX, cy, compact ? 5.5 : 7);
    const count = `${shortCount(next.have)}/${shortCount(next.need)}`;
    const countWidth = drawValue(ctx, count, right, cy, px, HUD_INK.text, 'right', 700);
    let barX = iconX + (compact ? 11 : 14);
    if (!compact) {
      const name = next.kind === 'points' ? 'Score' : next.kind;
      barX += drawLabel(ctx, `Bring ${name}`, barX, cy, 10.5, ink) + 10;
    }
    segmentedBar(
      ctx,
      barX,
      cy - 3,
      Math.max(20, right - countWidth - 8 - barX),
      6,
      share(next),
      ink,
      {
        segments: compact ? 5 : 8,
        gap: 1.5,
      }
    );
  }

  /** The phone's open list: every item as an icon over its gauge. */
  private drawStrip(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    objective: HudObjective,
    now: number
  ): void {
    const step = (rect.width - 12) / Math.max(1, objective.requirements.length);
    const cy = rect.y + rect.height / 2;
    objective.requirements.forEach((requirement, index) => {
      const cx = rect.x + 6 + step * (index + 0.5);
      const fed = this.fed(requirement.kind, now);
      const ink = share(requirement) >= 1 ? ACCENT : requirementInk(requirement);
      requirementIcon(ctx, requirement, cx, cy - 3, 5.5 * (1 + 0.5 * swell(fed)));
      const barW = step - 8;
      ctx.fillStyle = HUD_INK.track;
      ctx.fillRect(cx - barW / 2, cy + 6, barW, 3);
      ctx.fillStyle = swell(fed) > 0.6 ? '#FFFFFF' : ink;
      ctx.fillRect(cx - barW / 2, cy + 6, barW * share(requirement), 3);
      sweepLight(ctx, cx - step / 2, rect.y, step, rect.height, ink, fed);
    });
  }

  /** The desktop's open list: every item with its gauge and count. */
  private drawList(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    objective: HudObjective,
    now: number
  ): void {
    const { x, y, width: w } = rect;
    const ringX = x + 30;
    const ringY = y + rect.height / 2;
    ringGauge(ctx, ringX, ringY, 19, 4, objective.progress, ACCENT);
    const percent = `${Math.floor(objective.progress * 100)}%`;
    drawValue(ctx, percent, ringX, ringY + 0.5, 12, HUD_INK.text, 'center', 700);

    const textX = x + 60;
    drawLabel(ctx, objective.label, textX, y + 15, 10.5, ACCENT);
    const titleRight = x + w - 14;
    drawValue(
      ctx,
      `${objective.title} → ${objective.next}`,
      titleRight,
      y + 15,
      12.5,
      HUD_INK.text,
      'right',
      700
    );

    const chipY = y + 36;
    const step = (w - 60 - 12) / Math.max(1, objective.requirements.length);
    objective.requirements.forEach((requirement, index) => {
      const chipX = textX + step * index;
      const done = share(requirement) >= 1;
      const ink = requirementInk(requirement);
      const fed = this.fed(requirement.kind, now);
      requirementIcon(ctx, requirement, chipX + 6, chipY, 5.5 * (1 + 0.55 * swell(fed)));
      const barWidth = step - (done ? 30 : 22);
      segmentedBar(
        ctx,
        chipX + 15,
        chipY - 2.5,
        barWidth,
        5,
        share(requirement),
        done ? ACCENT : ink,
        {
          segments: 4,
          gap: 1.5,
          flash: swell(fed),
        }
      );
      if (done) {
        checkMark(ctx, chipX + 15 + barWidth + 6, chipY, 3, ACCENT);
      }
      const count = `${shortCount(Math.min(requirement.have, requirement.need))}/${shortCount(requirement.need)}`;
      drawValue(ctx, count, chipX + 15, chipY + 13, 11, HUD_INK.text, 'left', 600);
      sweepLight(ctx, chipX - 4, y + 24, step, rect.height - 26, ink, fed);
    });
  }

  /** 0..1 progress of the light over an item just fed; 1 when none runs. */
  private fed(kind: HudRequirement['kind'], now: number): number {
    const at = this.fedAt.get(kind);
    return at === undefined ? 1 : Math.max(0, Math.min(1, (now - at) / FED_MS));
  }

  reset(): void {
    this.have.clear();
    this.fedAt.clear();
    this.level = '';
    this.changedAt = Number.NEGATIVE_INFINITY;
    this.open = 0;
    this.seenAt = Number.NaN;
  }
}

/** The icon's swell as light crosses its item: quick up, slow down. */
function swell(fed: number): number {
  return fed < 0.2 ? fed / 0.2 : (1 - fed) / 0.8;
}

/** A slanted band of light in the item's color crossing its cell once, left to right. */
function sweepLight(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ink: string,
  fed: number
): void {
  if (fed <= 0 || fed >= 1) {
    return;
  }
  const band = w * 0.55;
  const head = x - band + (w + band * 2) * Math.min(1, fed * 1.6);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= 0.6 * (1 - fed);
  ctx.beginPath();
  ctx.moveTo(head, y);
  ctx.lineTo(head + band * 0.5, y);
  ctx.lineTo(head + band * 0.5 - h * 0.45, y + h);
  ctx.lineTo(head - h * 0.45, y + h);
  ctx.closePath();
  ctx.fillStyle = ink;
  ctx.fill();
  ctx.restore();
}
