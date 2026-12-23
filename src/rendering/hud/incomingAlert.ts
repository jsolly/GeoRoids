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
const HOLD_MS = 420;

/**
 * The call before a crash: the loudest thing the HUD says. A red plate opens at the top centre
 * while there is still time to turn, with what is coming, an arrow toward it, the seconds left as
 * one large figure and a gauge that runs out on the frame it hits. It folds as soon as the course
 * clears. Only the soonest crash speaks; the rest wear their triangles.
 */
export class IncomingAlert {
  private kind: CollisionThreat['kind'] = 'meteor';
  private seconds = 0;
  private urgency = 0;
  private bearing = 0;
  private openedAt = Number.NaN;
  private seenAt = Number.NEGATIVE_INFINITY;
  private closingAt = Number.NaN;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  observe(threat: CollisionThreat | undefined, origin: Position, now: number): void {
    if (threat) {
      this.kind = threat.kind;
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

  /** Top centre on desktop, the full width under the phone's top band. */
  place(layout: HudLayout, viewportWidth: number): HudRect {
    const { rect } = this;
    if (layout.compact) {
      rect.width = Math.min(320, viewportWidth - layout.pilot.x - layout.padRight);
      rect.x = Math.round(viewportWidth / 2 - rect.width / 2);
      rect.y = layout.topClusterBottom + 8;
      rect.height = 46;
    } else {
      rect.width = Math.min(360, layout.event.maxWidth);
      rect.x = Math.round(layout.event.centerX - rect.width / 2);
      rect.y = layout.event.y - 18;
      rect.height = 56;
    }
    return rect;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    layout: HudLayout,
    viewportWidth: number,
    /** Off with the Motion switch or the system's reduced motion: the plate fades in, still. */
    moves: boolean,
    clear: number,
    now: number
  ): void {
    const presence = this.presence(now);
    if (presence <= 0) {
      return;
    }
    const rect = this.place(layout, viewportWidth);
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
      clear,
    });
    const pad = compact ? 12 : 16;
    const iconR = compact ? 11 : 13;
    chevron(ctx, rect.x + pad + iconR, cy, iconR, this.bearing, HUD_INK.danger);

    const figurePx = compact ? 29 : 36;
    ctx.font = valueFont(figurePx, 900);
    const figureWidth = ctx.measureText('0.0').width;
    drawValue(
      ctx,
      this.seconds.toFixed(1),
      rect.x + rect.width - pad,
      cy + 1,
      figurePx,
      '#FFF1F2',
      'right',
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
