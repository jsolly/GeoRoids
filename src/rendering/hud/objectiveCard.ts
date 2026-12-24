import type { AsteroidMaterial } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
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
/** Its gauge holds the old level this long, white where the new ore will land, then fills. */
const JUMP_HOLD_MS = 260;
const JUMP_FILL_MS = 520;
/** What was added stays up in place of its count this long. */
const GAIN_MS = 2600;
/** The closed card's height; its open height is the layout's. */
const CLOSED_HEIGHT = 40;
/**
 * The order can wait, a ship under it cannot: the card all but leaves while anything that matters
 * passes beneath, so a crewmate there keeps their own hull, ring and name.
 */
const ASIDE_FADE = 0.88;

/** Where the desktop's open list starts inside the card, and its row of icons. */
const LIST_X = 60;
const LIST_Y = 38;

/** The width of one item in the desktop's open list, and in the phone's strip. */
function listStep(rect: HudRect, items: readonly HudRequirement[]): number {
  return (rect.width - LIST_X - 12) / Math.max(1, items.length);
}
function stripStep(rect: HudRect, items: readonly HudRequirement[]): number {
  return (rect.width - 12) / Math.max(1, items.length);
}
function stripIconY(rect: HudRect): number {
  return rect.y + rect.height / 2 - 7;
}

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
 * with a load, opens the full list. What was just fed jumps: its gauge fills from the old level to
 * the new, white-hot over the share that was won, under the amount as a figure. Every item's number
 * is how much is still missing, and the next one to bring wears it largest.
 */
export class ObjectiveCard {
  private readonly have = new Map<HudRequirement['kind'], number>();
  private readonly fedAt = new Map<HudRequirement['kind'], number>();
  private readonly fedFrom = new Map<HudRequirement['kind'], number>();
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
        // Ore from the same haul keeps counting from where the haul began.
        if (now - (this.fedAt.get(kind) ?? Number.NEGATIVE_INFINITY) > GAIN_MS) {
          this.fedFrom.set(kind, before);
        }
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

  /** Where an item's icon stands in the open list, for a reward to fly to. */
  cell(
    slot: HudRect,
    objective: HudObjective,
    kind: HudRequirement['kind'],
    compact: boolean
  ): { x: number; y: number } | null {
    const { requirements } = objective;
    const index = requirements.findIndex((requirement) => requirement.kind === kind);
    if (index < 0) {
      return null;
    }
    const rect = this.place(slot, compact);
    return compact
      ? { x: rect.x + 6 + stripStep(rect, requirements) * (index + 0.5), y: stripIconY(rect) }
      : { x: rect.x + LIST_X + listStep(rect, requirements) * index + 6, y: rect.y + LIST_Y };
  }

  draw(
    ctx: CanvasRenderingContext2D,
    slot: HudRect,
    objective: HudObjective,
    towed: AsteroidMaterial | null,
    compact: boolean,
    now: number,
    /** 0..1 how far the whole card has stood aside for a ship or a danger under it. */
    aside = 0
  ): void {
    const rect = this.place(slot, compact);
    const presence = 1 - ASIDE_FADE * aside;
    ctx.save();
    ctx.globalAlpha = presence;
    paintPanel(ctx, rect, {
      rim: ACCENT,
      now,
      cut: compact ? 7 : 10,
    });
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    if (this.open < 0.5) {
      ctx.globalAlpha = presence * (1 - this.open * 2);
      this.drawNext(ctx, rect, objective, towed, compact);
    } else {
      ctx.globalAlpha = presence * (this.open * 2 - 1);
      if (compact) {
        this.drawStrip(ctx, rect, objective, now);
      } else {
        this.drawList(ctx, rect, objective, nextRequirement(objective, towed), now);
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
    const px = compact ? 14 : 16;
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
    // The order as an instruction: what to bring and how many are still missing.
    const count = `${shortCount(next.need - next.have)} ${compact ? 'MORE' : 'TO GO'}`;
    const countWidth = drawValue(ctx, count, right, cy, px, HUD_INK.text, 'right', 800);
    let barX = iconX + (compact ? 11 : 14);
    if (!compact) {
      const name = next.kind === 'points' ? 'Score' : next.kind;
      barX += drawLabel(ctx, `Bring ${name}`, barX, cy, 12.5, ink) + 10;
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

  /** The phone's open list: every item as an icon beside what is still missing, over its gauge. */
  private drawStrip(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    objective: HudObjective,
    now: number
  ): void {
    const step = stripStep(rect, objective.requirements);
    const cy = rect.y + rect.height / 2;
    objective.requirements.forEach((requirement, index) => {
      const cx = rect.x + 6 + step * (index + 0.5);
      const fed = this.fed(requirement.kind, now);
      const ink = share(requirement) >= 1 ? ACCENT : requirementInk(requirement);
      requirementIcon(ctx, requirement, cx, stripIconY(rect), 5.5 * (1 + 0.5 * swell(fed)));
      const barW = step - 6;
      const jump = this.jump(requirement, now);
      const won = jump.gain > 0 && requirement.kind !== 'points';
      const left = requirement.need - requirement.have;
      if (left > 0 || won) {
        drawValue(
          ctx,
          won ? `+${shortCount(jump.gain)}` : shortCount(left),
          cx,
          cy + 5,
          won ? 13 : 11,
          won ? ink : HUD_INK.text,
          'center',
          800,
          step - 2
        );
      } else {
        checkMark(ctx, cx, cy + 5, 3, ACCENT);
      }
      ctx.fillStyle = HUD_INK.track;
      ctx.fillRect(cx - barW / 2, cy + 12, barW, 2.5);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(cx - barW / 2, cy + 12, barW * jump.goal, 2.5);
      ctx.fillStyle = ink;
      ctx.fillRect(cx - barW / 2, cy + 12, barW * jump.shown, 2.5);
      sweepLight(ctx, cx - step / 2, rect.y, step, rect.height, ink, fed);
    });
  }

  /** The desktop's open list: every item with its gauge and count. */
  private drawList(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    objective: HudObjective,
    next: HudRequirement | undefined,
    now: number
  ): void {
    const { x, y, width: w } = rect;
    const ringX = x + 30;
    const ringY = y + rect.height / 2;
    ringGauge(ctx, ringX, ringY, 19, 4, objective.progress, ACCENT);
    const percent = `${Math.floor(objective.progress * 100)}%`;
    drawValue(ctx, percent, ringX, ringY + 0.5, 12, HUD_INK.text, 'center', 700);

    const textX = x + LIST_X;
    drawLabel(ctx, 'Needed', textX, y + 16, 11.5, ACCENT);
    const titleRight = x + w - 14;
    drawValue(
      ctx,
      `${objective.title} → ${objective.next}`,
      titleRight,
      y + 16,
      13.5,
      HUD_INK.text,
      'right',
      700
    );

    const chipY = y + LIST_Y;
    const step = listStep(rect, objective.requirements);
    objective.requirements.forEach((requirement, index) => {
      const chipX = textX + step * index;
      const done = share(requirement) >= 1;
      const ink = requirementInk(requirement);
      const fed = this.fed(requirement.kind, now);
      const jump = this.jump(requirement, now);
      requirementIcon(ctx, requirement, chipX + 6, chipY, 6 * (1 + 0.55 * swell(fed)));
      const barWidth = step - (done ? 30 : 22);
      segmentedBar(ctx, chipX + 15, chipY - 2.5, barWidth, 6, jump.shown, done ? ACCENT : ink, {
        segments: 4,
        gap: 1.5,
        trail: jump.goal,
        trailInk: '#FFFFFF',
      });
      if (done) {
        checkMark(ctx, chipX + 15 + barWidth + 6, chipY, 3, ACCENT);
      }
      // The haul's own mineral counts up here; its points land in the credits, not in both.
      if (jump.gain > 0 && requirement.kind !== 'points') {
        const px = 17 * (1 + 0.45 * swell(fed));
        drawValue(ctx, `+${shortCount(jump.gain)}`, chipX + 2, chipY + 19, px, ink, 'left', 800);
      } else {
        const left = requirement.need - requirement.have;
        const wanted = requirement === next;
        drawValue(
          ctx,
          left > 0 ? shortCount(left) : 'DONE',
          chipX + 2,
          chipY + 19,
          wanted ? 15 : 12.5,
          wanted ? HUD_INK.text : HUD_INK.label,
          'left',
          wanted ? 800 : 700,
          step - 4
        );
      }
      sweepLight(ctx, chipX - 4, y + 24, step, rect.height - 26, ink, fed);
    });
  }

  /** A gauge on its way to a new level: what it shows, where it is going and what was won. */
  private jump(
    requirement: HudRequirement,
    now: number
  ): { shown: number; goal: number; gain: number } {
    const goal = share(requirement);
    const age = now - (this.fedAt.get(requirement.kind) ?? Number.NEGATIVE_INFINITY);
    if (age >= GAIN_MS) {
      return { shown: goal, goal, gain: 0 };
    }
    const from = this.fedFrom.get(requirement.kind) ?? requirement.have;
    const start = Math.min(1, from / Math.max(1, requirement.need));
    const t = Math.max(0, Math.min(1, (age - JUMP_HOLD_MS) / JUMP_FILL_MS));
    const eased = 1 - (1 - t) ** 3;
    return { shown: start + (goal - start) * eased, goal, gain: requirement.have - from };
  }

  /** 0..1 progress of the light over an item just fed; 1 when none runs. */
  private fed(kind: HudRequirement['kind'], now: number): number {
    const at = this.fedAt.get(kind);
    return at === undefined ? 1 : Math.max(0, Math.min(1, (now - at) / FED_MS));
  }

  reset(): void {
    this.have.clear();
    this.fedAt.clear();
    this.fedFrom.clear();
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

/** A soft slanted light in the item's color crossing its cell once, left to right. */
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
  const band = w * 0.8;
  const head = x - band + (w + band * 2) * Math.min(1, fed * 1.6);
  const light = ctx.createLinearGradient(head - band / 2, y, head + band / 2, y + h * 0.35);
  light.addColorStop(0, hexToRgba(ink, 0));
  light.addColorStop(0.5, hexToRgba(ink, 0.5 * (1 - fed)));
  light.addColorStop(1, hexToRgba(ink, 0));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = light;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}
