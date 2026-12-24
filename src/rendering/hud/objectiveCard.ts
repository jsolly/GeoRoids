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
  segmentedBar,
  shortCount,
  valueFont,
} from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

const ACCENT = HUD_INK.local;
type Kind = HudRequirement['kind'];

/** A line opens or closes this fast, and a new goal fades in over it. */
const TURN_MS = 200;
/** A band of light crosses a line a delivery just fed, and its icon swells with it. */
const FED_MS = 900;
/** Its gauge holds the old level this long, white where the new ore will land, then fills. */
const JUMP_HOLD_MS = 260;
const JUMP_FILL_MS = 520;
/** What was added stays up in place of what is missing this long. */
const GAIN_MS = 1700;
/** Then the line that was fed stays this long in all, so its new level is read. */
const FED_LINE_MS = 3200;
/** A settlement level just built is named this long. */
const BUILT_MS = 4200;
/** A phone's card opens to the whole goal for this long when the goal turns to another ore. */
const TURNED_MS = 3000;

const DESKTOP = {
  textX: 14,
  right: 13,
  lineY: 17,
  gaugeY: 32,
  gaugeH: 8,
  /** Each further line of a payout stands this far under the one above. */
  row: 32,
  icon: 9,
  labelPx: 14,
  countPx: 20,
  /** The words after the count. */
  wordPx: 14,
  segments: 12,
} as const;
/** A phone's card is an icon and what is missing, until something changes and it opens. */
const PHONE = {
  textX: 8,
  right: 9,
  lineY: 11,
  gaugeY: 21.5,
  gaugeH: 5,
  row: 23,
  icon: 6,
  labelPx: 12,
  countPx: 15,
  wordPx: 11.5,
  segments: 9,
  /** What opening adds under the one line. */
  opens: 8,
} as const;

export function requirementInk(requirement: Pick<HudRequirement, 'kind'>) {
  return requirement.kind === 'points' ? HUD_INK.points : asteroidMapInk(requirement.kind);
}

export function requirementIcon(
  ctx: CanvasRenderingContext2D,
  requirement: Pick<HudRequirement, 'kind'>,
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
 * The crew's shared build order, one goal at a time: the next thing to bring, how much is still
 * missing and its gauge, always in the same three places. `UniverseMap.svelte` lists all of it.
 * A delivery turns the card to what it feeds, one such line for each ore the haul carried: the
 * gauge fills from the old level to the new, white-hot over the share that was won, under the
 * amount as a figure. Then the next goal takes the place back. On a phone the card is the ore's icon
 * and what is missing of it; it opens to the whole line when the goal changes or ore arrives, and
 * folds up again.
 */
export class ObjectiveCard {
  private readonly have = new Map<Kind, number>();
  private readonly fedAt = new Map<Kind, number>();
  private readonly fedFrom = new Map<Kind, number>();
  private level = '';
  private builtAt = Number.NEGATIVE_INFINITY;
  /** The goals on the card now, from the top. */
  private readonly lines: HudRequirement[] = [];
  private linesKey = '';
  private turnedAt = Number.NEGATIVE_INFINITY;
  /** How many lines tall the card is, easing to how many it holds. */
  private tall = 1;
  /** 0..1 how far a phone's card has opened from its icon and number to the whole line. */
  private open = 1;
  private seenAt = Number.NaN;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  observe(
    objective: HudObjective,
    towed: AsteroidMaterial | null,
    /** The ores a payout on its way in is about to add. */
    paying: readonly Kind[],
    now: number
  ): void {
    const settled = this.level === objective.title;
    for (const { kind, have } of objective.requirements) {
      const before = this.have.get(kind);
      if (settled && before !== undefined && have > before) {
        // Ore from the same haul keeps counting from where the haul began.
        if (now - (this.fedAt.get(kind) ?? Number.NEGATIVE_INFINITY) > GAIN_MS) {
          this.fedFrom.set(kind, before);
        }
        this.fedAt.set(kind, now);
      }
      this.have.set(kind, have);
    }
    if (!settled) {
      if (this.level !== '') {
        this.builtAt = now;
        this.fedAt.clear();
      }
      this.level = objective.title;
    }

    // A haul's points land in the credits, so only its ores are told here.
    const fed = objective.requirements.filter(
      ({ kind }) =>
        kind !== 'points' &&
        (paying.includes(kind) ||
          now - (this.fedAt.get(kind) ?? Number.NEGATIVE_INFINITY) < FED_LINE_MS)
    );
    const next = nextRequirement(objective, towed);
    this.lines.length = 0;
    this.lines.push(...(fed.length > 0 ? fed : next ? [next] : []));
    const key = this.lines.map(({ kind }) => kind).join();
    if (key !== this.linesKey) {
      this.linesKey = key;
      this.turnedAt = now;
    }
    const elapsed = Number.isNaN(this.seenAt) ? Number.POSITIVE_INFINITY : now - this.seenAt;
    this.seenAt = now;
    const step = Math.max(0, elapsed) / TURN_MS;
    const goal = Math.max(1, this.lines.length);
    this.tall += Math.max(-step, Math.min(step, goal - this.tall));
    const news =
      fed.length > 0 ||
      next === undefined ||
      now - this.turnedAt < TURNED_MS ||
      now - this.builtAt < BUILT_MS;
    this.open += Math.max(-step, Math.min(step, Number(news) - this.open));
  }

  /** The card's ground this frame; it grows downward by a line for each further ore of a haul. */
  place(ctx: CanvasRenderingContext2D, slot: HudRect, compact: boolean): HudRect {
    const { rect } = this;
    rect.x = slot.x;
    rect.y = slot.y;
    rect.width = slot.width;
    rect.height = slot.height + (this.tall - 1) * (compact ? PHONE : DESKTOP).row;
    if (compact) {
      const [goal] = this.lines;
      ctx.font = valueFont(PHONE.countPx, 800);
      const closed =
        PHONE.textX + PHONE.icon * 2 + 5 + PHONE.right + ctx.measureText(missingOf(goal)).width;
      rect.width = closed + (slot.width - closed) * this.open;
      rect.height += PHONE.opens * this.open;
    }
    return rect;
  }

  /** Where an ore's icon stands, for a reward to fly to; null while the card does not name it. */
  cell(slot: HudRect, kind: Kind, compact: boolean): { x: number; y: number } | null {
    const index = this.lines.findIndex((line) => line.kind === kind);
    if (index < 0) {
      return null;
    }
    const m = compact ? PHONE : DESKTOP;
    return { x: slot.x + m.textX + m.icon, y: slot.y + m.lineY + m.row * index };
  }

  draw(
    ctx: CanvasRenderingContext2D,
    slot: HudRect,
    objective: HudObjective,
    compact: boolean,
    now: number,
    clear: number
  ): void {
    const rect = this.place(ctx, slot, compact);
    const m = compact ? PHONE : DESKTOP;
    ctx.save();
    paintPanel(ctx, rect, {
      rim: ACCENT,
      now,
      clear,
      cut: compact ? 7 : 10,
    });
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    const middle = rect.y + (compact ? PHONE.lineY : slot.height / 2);
    const textX = rect.x + m.textX;
    if (now - this.builtAt < BUILT_MS || this.lines.length === 0) {
      const built = this.lines.length === 0 ? 'Order filled' : `${objective.title} built`;
      checkMark(ctx, textX + 5, middle, compact ? 4 : 5, ACCENT);
      drawLabel(ctx, built, textX + 16, middle, m.labelPx - (compact ? 1 : 0), ACCENT);
    } else {
      ctx.globalAlpha *= Math.min(1, (now - this.turnedAt) / TURN_MS);
      this.lines.forEach((line, index) => {
        this.drawLine(ctx, rect, line, rect.y + m.row * index, compact, now);
      });
    }
    ctx.restore();
  }

  /** One goal: what to bring, how much is still missing, and how far along it is. */
  private drawLine(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    goal: HudRequirement,
    top: number,
    compact: boolean,
    now: number
  ): void {
    const m = compact ? PHONE : DESKTOP;
    const ink = requirementInk(goal);
    const x = rect.x + m.textX;
    const right = rect.x + rect.width - m.right;
    const cy = top + m.lineY;
    const at = this.fedAt.get(goal.kind);
    const fed = at === undefined ? 1 : Math.max(0, Math.min(1, (now - at) / FED_MS));
    const jump = this.jump(goal, now);
    requirementIcon(ctx, goal, x + m.icon, cy, m.icon * (1 + 0.55 * swell(fed)));

    if (compact && this.open < 0.5) {
      drawValue(ctx, missingOf(goal), right, cy + 0.5, m.countPx, HUD_INK.text, 'right', 800);
      return;
    }
    const left = goal.need - goal.have;
    const missing = jump.gain <= 0 && left > 0;
    const count = jump.gain > 0 ? `+${shortCount(jump.gain)}` : missingOf(goal);
    const countPx = m.countPx * (jump.gain > 0 ? 1.12 + 0.3 * swell(fed) : 1);
    const countInk = jump.gain > 0 ? ink : left > 0 ? HUD_INK.text : ACCENT;
    const labelX = x + m.icon * 2 + 6;
    const name = goal.kind === 'points' ? 'Score' : goal.kind;
    const labelEnd = labelX + drawLabel(ctx, name, labelX, cy + 0.5, m.labelPx, ink);
    let countRight = right;
    if (missing) {
      // The words stand small after the figure, and give way first when the two run out of room.
      ctx.font = valueFont(countPx, 800);
      const figure = ctx.measureText(count).width;
      ctx.font = valueFont(m.wordPx, 700);
      const word = ctx.measureText('to go').width + 5;
      if (labelEnd + 5 + figure + word <= right) {
        drawValue(ctx, 'to go', right, cy + 1.5, m.wordPx, HUD_INK.text, 'right', 700);
        countRight = right - word;
      }
    }
    drawValue(ctx, count, countRight, cy + 0.5, countPx, countInk, 'right', 800);

    segmentedBar(ctx, x, top + m.gaugeY, right - x, m.gaugeH, jump.shown, ink, {
      segments: m.segments,
      gap: 2,
      trail: jump.goal,
      trailInk: '#FFFFFF',
    });
    sweepLight(ctx, x - 6, top + 2, rect.x + rect.width - x + 4, m.row - 4, ink, fed);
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

  reset(): void {
    this.have.clear();
    this.fedAt.clear();
    this.fedFrom.clear();
    this.level = '';
    this.builtAt = Number.NEGATIVE_INFINITY;
    this.lines.length = 0;
    this.linesKey = '';
    this.turnedAt = Number.NEGATIVE_INFINITY;
    this.tall = 1;
    this.open = 1;
    this.seenAt = Number.NaN;
  }
}

/** What is still missing of a goal, as its card counts it. */
function missingOf(goal: HudRequirement | undefined): string {
  const left = goal === undefined ? 0 : goal.need - goal.have;
  return left > 0 ? shortCount(left) : 'DONE';
}

/** The icon's swell as light crosses its item: quick up, slow down. */
function swell(fed: number): number {
  return fed < 0.2 ? fed / 0.2 : (1 - fed) / 0.8;
}

/** A soft slanted light in the item's color crossing its line once, left to right. */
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
