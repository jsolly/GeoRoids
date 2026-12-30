import { hexToRgba } from '../../utils/colorUtils';
import { type HudRect, valueFont } from './hudStyle';

/**
 * Who keeps their place when two labels want the same spot, highest first. The pilot's own payouts
 * and damage lead, then a partner who needs help, then what was just picked up, crew identity and
 * work in hand, and the names of places last. The mark of
 * a blow that is coming (`ThreatMarks`) is no label: its ground, and its whole track, are reserved
 * before any of these is placed.
 */
export const LABEL_RANK = {
  payout: 100,
  ownDamage: 95,
  /** A partner about to go down, or already down. */
  crewInNeed: 90,
  oreGain: 85,
  crewName: 80,
  rockReadout: 60,
  toolNotice: 54,
  warning: 48,
  furnace: 40,
  pickup: 30,
  landmark: 20,
} as const;

interface LabelRequest {
  /** Stable across frames, so a label stays on the side of its owner it first took. */
  id: string;
  rank: number;
  width: number;
  height: number;
  /** Candidate centers in HUD units, best first. */
  spots: ReadonlyArray<{ x: number; y: number }>;
  /**
   * Always drawn whole, at the first spot free when it came; those below make way, and a spot it
   * has outgrown moves in from the screen's edge. It leaves that spot only for a blow on its way
   * (`reserveThreat`).
   */
  fixed?: boolean;
  /**
   * The name of a place that never moves: it keeps its side while that is blocked, unseen, and
   * only changes sides once it has been blocked for `BLOCKED_MS`.
   */
  steady?: boolean;
  paint: (ctx: CanvasRenderingContext2D, x: number, y: number) => void;
}

interface Ground extends HudRect {
  yieldsAbove: number;
}

interface LabelMemory {
  spot: number;
  movedAt: number;
  shownAt: number;
  /** When the spot it holds was last free. */
  freeAt: number;
  seen: boolean;
}

/**
 * How many things may speak round your own hull at once, and how far from its ring that is. The marks
 * of a coming blow count first, then what the last one took, then what was picked up; the rest wait.
 */
const MOST_AT_SHIP = 3;
const AT_SHIP = 64;
/** Breathing room between two labels, and between a label and a panel. */
const GAP = 3;
const FADE_MS = 130;
/** What a hushed name keeps of its strength. */
const HUSHED = 0.3;
/** The first spots of `aroundSpots` sit square to the owner; the ones after are its corners. */
const SQUARE_SPOTS = 4;
/** A label waits this long on a corner before it goes back to a side. */
const CORNER_MS = 400;
/** A place's name waits this long for its own side to clear before it takes another. */
const BLOCKED_MS = 1200;

/**
 * One layout for every word painted over the playfield. Painters ask for a place each frame and
 * the layout hands places out by rank: a label that would cover a panel, a ship or a more
 * important label moves to its next spot, and when it has none it stays off the screen. Text
 * therefore never prints over text, however busy the fight, and no more than three things ever stand
 * round the pilot's own hull.
 */
export class HudLabels {
  private readonly requests: LabelRequest[] = [];
  private readonly taken: Ground[] = [];
  /** The part of `taken` that a coming blow holds: its mark, its body and the way it still has to come. */
  private readonly threatened: Ground[] = [];
  private readonly memory = new Map<string, LabelMemory>();
  private hush = 0;
  private ship: { x: number; y: number; r: number } | null = null;
  /** What stands round the pilot's own hull so far this frame. */
  private atShip = 0;

  /**
   * Start a frame: `blocked` is the glass and controls no label may cover. `hush` is 0..1 how far
   * the names of the crew and of places step back, so a blow on the pilot is the only thing speaking.
   * `ship` is the pilot's own hull with its ring, round which only so much may stand.
   */
  begin(
    blocked: readonly HudRect[],
    hush = 0,
    ship: { x: number; y: number; r: number } | null = null
  ): void {
    this.hush = hush;
    this.ship = ship;
    this.atShip = 0;
    this.requests.length = 0;
    this.taken.length = 0;
    this.threatened.length = 0;
    for (const { x, y, width, height } of blocked) {
      this.taken.push({ x, y, width, height, yieldsAbove: Number.POSITIVE_INFINITY });
    }
  }

  /**
   * Ground a label may not cover, such as a ship's hull; labels ranked above `yieldsAbove` may,
   * so a minor mark never costs a pilot their name.
   */
  reserve(
    x: number,
    y: number,
    width: number,
    height: number,
    yieldsAbove = Number.POSITIVE_INFINITY
  ): void {
    this.taken.push({ x: x - width / 2, y: y - height / 2, width, height, yieldsAbove });
  }

  /** Something painted outside this layout, centered here, that counts among what is round the hull. */
  count(x: number, y: number, width: number, height: number): void {
    if (this.roundShip(x, y, width, height)) {
      this.atShip += 1;
    }
  }

  private roundShip(x: number, y: number, width: number, height: number): boolean {
    const { ship } = this;
    if (ship === null) {
      return false;
    }
    const dx = Math.max(0, Math.abs(x - ship.x) - width / 2);
    const dy = Math.max(0, Math.abs(y - ship.y) - height / 2);
    return Math.hypot(dx, dy) < ship.r + AT_SHIP;
  }

  /** Ground a coming blow needs open: every label keeps off it, a fixed one included. */
  reserveThreat(x: number, y: number, width: number, height: number): void {
    const ground = {
      x: x - width / 2,
      y: y - height / 2,
      width,
      height,
      yieldsAbove: Number.POSITIVE_INFINITY,
    };
    this.taken.push(ground);
    this.threatened.push(ground);
  }

  request(label: LabelRequest): void {
    this.requests.push(label);
  }

  /** Place and paint the frame's labels. */
  paint(
    ctx: CanvasRenderingContext2D,
    viewport: { width: number; height: number },
    now: number
  ): void {
    for (const entry of this.memory.values()) {
      entry.seen = false;
    }
    this.requests.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
    for (const label of this.requests) {
      const known = this.memory.get(label.id);
      const spot =
        label.fixed === true
          ? this.fixedSpot(label, known, viewport)
          : this.findSpot(label, known, viewport, now);
      const at = label.spots[spot];
      if (at === undefined) {
        if (label.steady === true && known !== undefined) {
          // Out of sight but still holding its side, so it comes back where it was.
          known.seen = true;
          known.shownAt = now;
        }
        continue;
      }
      const x = label.fixed === true ? within(at.x, label.width, viewport.width) : at.x;
      const y = label.fixed === true ? within(at.y, label.height, viewport.height) : at.y;
      if (this.roundShip(x, y, label.width, label.height)) {
        if (this.atShip >= MOST_AT_SHIP) {
          continue;
        }
        this.atShip += 1;
      }
      this.reserve(x, y, label.width, label.height);
      const entry = known ?? {
        spot,
        movedAt: now,
        shownAt: now,
        freeAt: now,
        seen: true,
      };
      if (entry.spot !== spot) {
        entry.spot = spot;
        entry.movedAt = now;
      }
      entry.freeAt = now;
      entry.seen = true;
      this.memory.set(label.id, entry);
      const fade = label.fixed === true ? 1 : Math.min(1, (now - entry.shownAt) / FADE_MS);
      ctx.save();
      const named = label.rank === LABEL_RANK.crewName || label.rank <= LABEL_RANK.furnace;
      const hushed = named ? 1 - (1 - HUSHED) * this.hush : 1;
      ctx.globalAlpha *= Math.max(0, fade) * hushed;
      label.paint(ctx, x, y);
      ctx.restore();
    }
    for (const [id, entry] of this.memory) {
      if (!entry.seen) {
        this.memory.delete(id);
      }
    }
  }

  /** Where a fixed label stands: the spot it took, until a blow on its way needs that ground. */
  private fixedSpot(
    label: LabelRequest,
    known: LabelMemory | undefined,
    viewport: { width: number; height: number }
  ): number {
    const held = known?.spot ?? 0;
    if (known !== undefined && this.clearOf(label, held, viewport, this.threatened)) {
      return held;
    }
    const free = this.freeSpot(label, viewport);
    if (free >= 0) {
      return free;
    }
    // Nowhere is empty: over a hull, then, before it is over what is coming.
    const open = label.spots.findIndex((_, index) =>
      this.clearOf(label, index, viewport, this.threatened)
    );
    return open >= 0 ? open : held;
  }

  /**
   * The first free spot, trying the one the label already holds before any other; -1 if none. A
   * corner reads as a neighbor's name in a tight formation, so a label only stops there.
   */
  private findSpot(
    label: LabelRequest,
    known: LabelMemory | undefined,
    viewport: { width: number; height: number },
    now: number
  ): number {
    const held = known?.spot ?? 0;
    if (label.steady === true && known !== undefined) {
      if (this.free(label, held, viewport)) {
        return held;
      }
      if (now - known.freeAt < BLOCKED_MS) {
        return -1;
      }
    }
    const cornered = held >= SQUARE_SPOTS && now - (known?.movedAt ?? now) > CORNER_MS;
    if (!cornered && this.free(label, held, viewport)) {
      return held;
    }
    return this.freeSpot(label, viewport);
  }

  private freeSpot(label: LabelRequest, viewport: { width: number; height: number }): number {
    return label.spots.findIndex((_, index) => this.free(label, index, viewport));
  }

  private free(
    label: LabelRequest,
    index: number,
    viewport: { width: number; height: number }
  ): boolean {
    const spot = label.spots[index];
    if (spot === undefined) {
      return false;
    }
    const x0 = spot.x - label.width / 2;
    const y0 = spot.y - label.height / 2;
    // Not half off the screen, where it could not be read anyway.
    if (
      x0 < 0 ||
      y0 < 0 ||
      x0 + label.width > viewport.width ||
      y0 + label.height > viewport.height
    ) {
      return false;
    }
    return this.clearOf(label, index, viewport, this.taken);
  }

  /** Whether the label, moved in from the screen's edge as it is drawn, stands off all of `grounds`. */
  private clearOf(
    label: LabelRequest,
    index: number,
    viewport: { width: number; height: number },
    grounds: readonly Ground[]
  ): boolean {
    const spot = label.spots[index];
    if (spot === undefined) {
      return false;
    }
    const x0 = within(spot.x, label.width, viewport.width) - label.width / 2;
    const y0 = within(spot.y, label.height, viewport.height) - label.height / 2;
    const x1 = x0 + label.width;
    const y1 = y0 + label.height;
    return !grounds.some(
      (rect) =>
        label.rank <= rect.yieldsAbove &&
        x0 < rect.x + rect.width + GAP &&
        x1 > rect.x - GAP &&
        y0 < rect.y + rect.height + GAP &&
        y1 > rect.y - GAP
    );
  }

  reset(): void {
    this.memory.clear();
  }
}

/** The nearest center to `at` that keeps something `size` across inside a screen `room` across. */
function within(at: number, size: number, room: number): number {
  const half = size / 2 + GAP;
  return Math.max(half, Math.min(room - half, at));
}

interface PlateText {
  text: string;
  px: number;
  ink: string;
}

/** The four places around something `reach` across: under it, over it, then either side. */
export function aroundSpots(
  x: number,
  y: number,
  reach: number,
  width: number,
  height: number,
  first: 'above' | 'below' = 'below'
): Array<{ x: number; y: number }> {
  const drop = reach + height / 2;
  const side = reach + width / 2;
  const below = { x, y: y + drop };
  const above = { x, y: y - drop };
  return [
    ...(first === 'below' ? [below, above] : [above, below]),
    { x: x + side, y },
    { x: x - side, y },
    { x: x + side * 0.8, y: y + drop * 0.8 },
    { x: x - side * 0.8, y: y + drop * 0.8 },
    { x: x + side * 0.8, y: y - drop * 0.8 },
    { x: x - side * 0.8, y: y - drop * 0.8 },
  ];
}

/**
 * The one plate every name on the playfield wears: dark glass, a thin border and a tab at its
 * left end in the owner's color, so names read over bright rock, fire and floor lines alike.
 */
export function plateLabel(
  ctx: CanvasRenderingContext2D,
  lines: readonly PlateText[],
  ink: string
): { width: number; height: number; paint: LabelRequest['paint'] } {
  let width = 0;
  let height = 6;
  for (const line of lines) {
    ctx.font = valueFont(line.px, 700);
    width = Math.max(width, ctx.measureText(line.text).width);
    height += line.px + 2;
  }
  width += 18;
  return {
    width,
    height,
    paint: (target, x, y) => {
      const left = x - width / 2;
      const top = y - height / 2;
      target.beginPath();
      target.roundRect(left, top, width, height, 4);
      target.fillStyle = 'rgba(3, 8, 20, 0.82)';
      target.fill();
      target.strokeStyle = hexToRgba(ink, 0.5);
      target.lineWidth = 1;
      target.stroke();
      target.fillStyle = ink;
      target.fillRect(left + 3, top + 4, 2.5, height - 8);
      target.textAlign = 'center';
      target.textBaseline = 'middle';
      let baseline = top + 4;
      for (const line of lines) {
        target.font = valueFont(line.px, 700);
        target.fillStyle = line.ink;
        target.fillText(line.text, x + 2, baseline + line.px / 2 + 0.5);
        baseline += line.px + 2;
      }
    },
  };
}
