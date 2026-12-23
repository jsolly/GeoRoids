import type { Position } from '../../../shared-types';
import { type CollisionThreat, LANDED_SECONDS } from '../collisionCourse';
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
/** Once called a crash is named at least this long, so a course that wavers never strobes. */
const HOLD_MS = 700;
/** What the blow would take, against the plate's pale title. */
const STAKES_INK = '#FFC2CC';

/**
 * The call before a crash: the loudest thing the HUD says. A red plate opens at the top centre
 * while there is still time to turn, with what is coming, an arrow toward it, what it would cost,
 * the seconds left as one large figure and a gauge that runs out on the frame it hits. It folds as
 * soon as the course clears. Only the soonest called blow speaks. The plate is solid: it is read
 * in a glance or not at all, so nothing shows through it.
 */
export class IncomingAlert {
  private kind: CollisionThreat['kind'] = 'meteor';
  private seconds = 0;
  private urgency = 0;
  private bearing = 0;
  private stakes = '';
  private openedAt = Number.NaN;
  private seenAt = Number.NEGATIVE_INFINITY;
  private closingAt = Number.NaN;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  observe(threat: CollisionThreat | undefined, origin: Position, now: number): void {
    if (threat) {
      this.kind = threat.kind;
      this.stakes = stakesText(threat);
      this.seconds = threat.seconds;
      this.urgency = threat.urgency;
      this.bearing = Math.atan2(threat.position.y - origin.y, threat.position.x - origin.x);
      this.seenAt = now;
      this.closingAt = Number.NaN;
      if (Number.isNaN(this.openedAt)) {
        this.openedAt = now;
      }
      return;
    }
    if (Number.isNaN(this.openedAt)) {
      return;
    }
    if (this.seconds < LANDED_SECONDS) {
      // It hit: the ship's own ring and figure take it from here.
      this.openedAt = Number.NaN;
      this.closingAt = Number.NaN;
      return;
    }
    if (Number.isNaN(this.closingAt)) {
      if (now - this.openedAt >= HOLD_MS || now - this.seenAt >= HOLD_MS) {
        this.closingAt = now;
      }
    } else if (now - this.closingAt >= CLOSE_MS) {
      this.openedAt = Number.NaN;
      this.closingAt = Number.NaN;
    }
  }

  presence(now: number): number {
    if (Number.isNaN(this.openedAt)) {
      return 0;
    }
    if (!Number.isNaN(this.closingAt)) {
      return Math.max(0, 1 - (now - this.closingAt) / CLOSE_MS);
    }
    return Math.min(1, (now - this.openedAt) / OPEN_MS);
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
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const pulse = 0.5 + 0.5 * Math.sin(now / (120 - 70 * this.urgency));
    ctx.save();
    ctx.globalAlpha = presence;
    if (moves) {
      const scale = 1 + 0.18 * (1 - presence) ** 2 + 0.05 * this.urgency * pulse;
      ctx.translate(cx, cy);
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

  reset(): void {
    this.openedAt = Number.NaN;
    this.closingAt = Number.NaN;
    this.seenAt = Number.NEGATIVE_INFINITY;
  }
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
