import type { Position } from '../../../shared-types';
import { type CollisionThreat, collisionCourse, LANDED_SECONDS } from '../collisionCourse';
import { localHit } from '../localHit';
import type { HudLayout } from './hudLayout';
import {
  chevron,
  drawValue,
  HUD_INK,
  type HudRect,
  paintPanel,
  segmentedBar,
  valueFont,
} from './hudStyle';

const OPEN_MS = 120;
const CLOSE_MS = 220;
/** How the last call ended stays up this long, and only this long when another is waiting. */
const VERDICT_MS = 620;
const VERDICT_BRIEF_MS = 340;
/** The next call slides in from this far, in HUD units, over this long. */
const SLIDE_MS = 170;
const SLIDE_REACH = 70;
/** Another blow takes the plate from a call still running only when it lands this much sooner. */
const SOONER_SECONDS = 0.35;
/** A hull or a hold that lost something this recently was struck by the blow being called. */
const STRUCK_MS = 260;
/** For this long after any blow no miss is cheered: a pilot who just lost hull was not lucky. */
const SORE_MS = 900;
/** What the blow would take, against the plate's pale title. */
const STAKES_INK = '#FFC2CC';

type Verdict = 'dodged' | 'hit';

/**
 * The call before a crash: the loudest thing the HUD says. A red plate opens at the top centre
 * while there is still time to turn, with what is coming, an arrow toward it, what it would cost,
 * the seconds left as one large figure and a gauge that runs out on the frame it hits. One plate
 * speaks for one blow: its count only ever falls, and it closes on how that blow ended (DODGED,
 * CLEAR of a rock, or HIT) before the next call slides in. The plate is solid: it is read in a
 * glance or not at all, so nothing shows through it.
 */
export class IncomingAlert {
  /** The threat this plate speaks for, or null while it is closed. */
  private id: string | null = null;
  private kind: CollisionThreat['kind'] = 'meteor';
  private seconds = 0;
  private urgency = 0;
  private bearing = 0;
  private stakes = '';
  private openedAt = Number.NaN;
  /** Whether this call took over from another, whose plate was already up. */
  private follows = false;
  private verdict: Verdict | null = null;
  private verdictAt = Number.NaN;
  private lost = '';
  private closingAt = Number.NaN;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  /** `soonest` is the soonest blow worth calling now. */
  observe(
    soonest: CollisionThreat | undefined,
    origin: Position,
    alive: boolean,
    /** The hull is critical and has its own plate to say so, in this same place. */
    hullCalled: boolean,
    now: number
  ): void {
    if (!Number.isNaN(this.closingAt)) {
      if (soonest === undefined && now - this.closingAt < CLOSE_MS) {
        return;
      }
      this.reset();
    }
    if (this.id === null) {
      if (soonest !== undefined) {
        this.call(soonest, origin, now, false);
      }
      return;
    }
    if (!alive && now - localHit.at() > STRUCK_MS) {
      this.reset();
      return;
    }
    if (this.verdict !== null) {
      // The blow can land a frame or more before what it took is told.
      if (this.verdict === 'hit' && localHit.at() >= this.verdictAt - STRUCK_MS) {
        this.lost = lossText();
      }
      const sore = this.verdict === 'dodged' && now - localHit.at() < SORE_MS;
      if (this.verdict === 'hit' && hullCalled) {
        this.reset();
      } else if (sore || now - this.verdictAt >= (soonest ? VERDICT_BRIEF_MS : VERDICT_MS)) {
        if (soonest) {
          this.call(soonest, origin, now, true);
        } else {
          this.closingAt = now;
        }
      }
      return;
    }
    const current = collisionCourse.threat(this.id);
    if (current?.live === true) {
      if (
        soonest !== undefined &&
        soonest.id !== this.id &&
        soonest.seconds < current.seconds - SOONER_SECONDS
      ) {
        this.call(soonest, origin, now, true);
      } else {
        this.read(current, origin);
      }
      return;
    }
    // Off course it may only be wavering: it has ended once its marks have eased away too.
    if (current === undefined || soonest !== undefined) {
      const struck = this.seconds < LANDED_SECONDS || now - localHit.at() < STRUCK_MS;
      if (!struck && now - localHit.at() < SORE_MS) {
        if (soonest) {
          this.call(soonest, origin, now, true);
        } else {
          this.closingAt = now;
        }
        return;
      }
      this.verdict = struck ? 'hit' : 'dodged';
      this.verdictAt = now;
      this.lost = struck && now - localHit.at() < STRUCK_MS ? lossText() : '';
    }
  }

  private call(threat: CollisionThreat, origin: Position, now: number, follows: boolean): void {
    this.id = threat.id;
    this.kind = threat.kind;
    this.verdict = null;
    this.openedAt = now;
    this.follows = follows;
    this.read(threat, origin);
  }

  private read(threat: CollisionThreat, origin: Position): void {
    this.stakes = stakesText(threat);
    this.seconds = threat.seconds;
    this.urgency = threat.urgency;
    this.bearing = Math.atan2(threat.position.y - origin.y, threat.position.x - origin.x);
  }

  /** The threat whose seconds this plate is counting, so no other mark counts them too. */
  counting(): string | null {
    return this.verdict === null ? this.id : null;
  }

  presence(now: number): number {
    if (this.id === null) {
      return 0;
    }
    if (!Number.isNaN(this.closingAt)) {
      return Math.max(0, 1 - (now - this.closingAt) / CLOSE_MS);
    }
    return this.follows ? 1 : Math.min(1, (now - this.openedAt) / OPEN_MS);
  }

  place({ callout, compact }: HudLayout): HudRect {
    const { rect } = this;
    rect.width = Math.min(compact ? 330 : 400, callout.maxWidth);
    rect.x = Math.round(callout.centerX - rect.width / 2);
    rect.y = callout.y;
    rect.height = compact ? 62 : 76;
    return rect;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    layout: HudLayout,
    /** Off with the Motion switch or the system's reduced motion: the plate fades in, still. */
    moves: boolean,
    now: number
  ): void {
    const presence = this.presence(now);
    if (presence <= 0) {
      return;
    }
    const rect = this.place(layout);
    const { compact } = layout;
    if (this.verdict !== null) {
      this.drawVerdict(ctx, rect, this.verdict, presence, compact, moves, now);
      return;
    }
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const pulse = 0.5 + 0.5 * Math.sin(now / (120 - 70 * this.urgency));
    const slide = this.follows ? 1 - Math.min(1, (now - this.openedAt) / SLIDE_MS) : 0;
    ctx.save();
    ctx.globalAlpha = presence * (1 - slide);
    if (moves) {
      const scale = 1 + 0.18 * (1 - presence) ** 2 + 0.05 * this.urgency * pulse;
      ctx.translate(cx + SLIDE_REACH * slide ** 2, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
    }
    paintPanel(ctx, rect, {
      rim: HUD_INK.danger,
      cut: compact ? 10 : 14,
      alert: 0.45 + 0.55 * this.urgency * (0.5 + 0.5 * pulse),
      opacity: 0.97,
    });
    const pad = compact ? 12 : 16;
    const iconR = compact ? 11 : 13;
    chevron(ctx, rect.x + pad + iconR, cy, iconR, this.bearing, HUD_INK.danger);

    const figurePx = compact ? 32 : 42;
    ctx.font = valueFont(figurePx, 900);
    const figureWidth = ctx.measureText('0.0').width;
    drawValue(
      ctx,
      this.seconds.toFixed(1),
      // From the left of its room: the digits differ in width, and the seconds must not shiver.
      rect.x + rect.width - pad - figureWidth,
      cy + 1,
      figurePx,
      '#FFF1F2',
      'left',
      900
    );
    const textX = rect.x + pad + iconR * 2 + 10;
    const room = rect.x + rect.width - pad - figureWidth - 12 - textX;
    drawValue(
      ctx,
      this.kind === 'meteor' ? 'METEOR INCOMING' : 'COLLISION COURSE',
      textX,
      rect.y + (compact ? 16 : 20),
      compact ? 14.5 : 18,
      '#FFE1E6',
      'left',
      800,
      room
    );
    drawValue(
      ctx,
      this.stakes,
      textX,
      rect.y + (compact ? 34 : 42),
      compact ? 13.5 : 16,
      STAKES_INK,
      'left',
      800,
      room
    );
    const barH = compact ? 8 : 10;
    segmentedBar(
      ctx,
      textX,
      rect.y + rect.height - barH - (compact ? 10 : 12),
      room,
      barH,
      1 - this.urgency,
      HUD_INK.danger,
      { segments: compact ? 14 : 18, trail: 1 - this.urgency, flash: 0, pulse: 0, gap: 2 }
    );
    ctx.restore();
  }

  /** How the blow it called ended, in one word: the crew's teal for a miss, red for a hit. */
  private drawVerdict(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    verdict: Verdict,
    presence: number,
    compact: boolean,
    moves: boolean,
    now: number
  ): void {
    const hit = verdict === 'hit';
    const ink = hit ? HUD_INK.danger : HUD_INK.local;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const t = Math.min(1, (now - this.verdictAt) / 140);
    ctx.save();
    ctx.globalAlpha = presence;
    paintPanel(ctx, rect, {
      rim: ink,
      cut: compact ? 10 : 14,
      alert: hit ? 0.8 : 0,
      opacity: 0.97,
      sweep: Math.min(1, (now - this.verdictAt) / 320),
      sweepInk: hit ? '#FFF1F2' : ink,
    });
    const px = (compact ? 25 : 32) * (moves ? 1 + 0.35 * (1 - t) ** 2 : 1);
    const missed = this.kind === 'meteor' ? 'DODGED' : 'CLEAR';
    const text = hit ? `HIT${this.lost}` : missed;
    drawValue(ctx, text, cx, cy + 1, px, hit ? '#FFF1F2' : ink, 'center', 900, rect.width - 24);
    ctx.restore();
  }

  reset(): void {
    this.id = null;
    this.verdict = null;
    this.verdictAt = Number.NaN;
    this.openedAt = Number.NaN;
    this.closingAt = Number.NaN;
    this.follows = false;
  }
}

/** What the last blow took, after the word HIT. */
function lossText(): string {
  const parts = [
    ...(localHit.hull >= 0.5 ? [`−${Math.round(localHit.hull)} HULL`] : []),
    ...(localHit.ore >= 0.5 ? [`−${Math.round(localHit.ore)} ORE`] : []),
  ];
  return parts.map((part) => ` ${part}`).join('');
}

/**
 * What a blow would take from the pilot, in the words of the figure that follows it: `COULD COST
 * 250 ORE`. Damage doubles at a fixed speed, so near it the plate tells the worse blow as a chance.
 */
function stakesText({ stakes: { ore, hull, downs } }: CollisionThreat): string {
  const lost = Math.round(hull);
  if (downs) {
    return ore > 0 ? `COULD DOWN YOU, COST ${Math.round(ore)} ORE` : 'COULD DOWN YOU';
  }
  if (ore > 0) {
    return `COULD COST ${Math.round(ore)} ORE${lost > 0 ? `, ${lost} HULL` : ''}`;
  }
  return `COULD COST ${lost} HULL`;
}
