import { hexToRgba } from '../../utils/colorUtils';
import { eventIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import { HULL_CRITICAL, type HudPilot, hullInk } from './hudModel';
import type { HudMotion } from './hudMotion';
import {
  drawHullPlate,
  drawValue,
  HUD_INK,
  type HudRect,
  paintPanel,
  segmentedBar,
} from './hudStyle';

const SLAM_MS = 170;
const SHAKE_MS = 300;
const FADE_MS = 320;

/** The plate says it once and leaves; the ship's red arc and the panel keep saying it. */
const SAY_MS = 1150;
/** While the hull is critical the screen's edge burns a steady red this deep, in shares of its shorter side. */
const EDGE_DEPTH = 0.075;
const EDGE_ALPHA = 0.42;

/**
 * The hull call-out: one more blow and the ship is down. The blow that takes the hull into the
 * critical band slams a lit plate in at the top centre for about a second, with a wide gauge and
 * the hull that is left as one large figure; then the ship's own arc and the pilot panel carry it.
 * A steady red edge round the whole screen stays until the hull is repaired. It speaks again only once the hull has been repaired out of the band. Lighter damage never opens
 * it. The call before a crash (`IncomingAlert`) takes the same place and always
 * wins it.
 */
export class HullAlert {
  private health = Number.NaN;
  private shownAt = Number.NaN;
  private hitAt = Number.NEGATIVE_INFINITY;
  private leavingAt = Number.NaN;
  /** When the call before a crash last held the place. */
  private yieldedAt = Number.NEGATIVE_INFINITY;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  observe(pilot: HudPilot, now: number): void {
    if (!pilot.alive || Number.isNaN(this.health)) {
      this.reset();
      this.health = pilot.alive ? pilot.health : Number.NaN;
      return;
    }
    const critical = pilot.maxHealth * HULL_CRITICAL;
    if (pilot.health < critical && this.health >= critical) {
      this.hitAt = now;
    }
    this.health = pilot.health;
    const wanted = pilot.health < critical && now - this.hitAt < SAY_MS;
    if (wanted) {
      if (Number.isNaN(this.shownAt)) {
        this.shownAt = now;
      }
      this.leavingAt = Number.NaN;
    } else if (!Number.isNaN(this.shownAt)) {
      if (Number.isNaN(this.leavingAt)) {
        this.leavingAt = now;
      } else if (now - this.leavingAt >= FADE_MS) {
        this.shownAt = Number.NaN;
        this.leavingAt = Number.NaN;
      }
    }
  }

  /** 0..1 how present the plate is; the event line and notices make room for it by this much. */
  presence(now: number): number {
    if (Number.isNaN(this.shownAt)) {
      return 0;
    }
    if (!Number.isNaN(this.leavingAt)) {
      return Math.max(0, 1 - (now - this.leavingAt) / FADE_MS);
    }
    return Math.min(1, (now - this.shownAt) / SLAM_MS);
  }

  /**
   * The screen's edge while one more blow is the last. It never pulses: a threat's own warmth
   * (`ThreatWarning.drawFrame`) beats over it on the side it comes from.
   */
  drawEdge(
    ctx: CanvasRenderingContext2D,
    { width: w, height: h }: { width: number; height: number },
    pilot: HudPilot
  ): void {
    if (!pilot.alive || pilot.health / pilot.maxHealth >= HULL_CRITICAL) {
      return;
    }
    const depth = Math.min(w, h) * EDGE_DEPTH;
    for (const [x, y, ew, eh, x0, y0, x1, y1] of [
      [0, 0, w, depth, 0, 0, 0, depth],
      [0, h - depth, w, depth, 0, h, 0, h - depth],
      [0, 0, depth, h, 0, 0, depth, 0],
      [w - depth, 0, depth, h, w, 0, w - depth, 0],
    ] as const) {
      const glow = ctx.createLinearGradient(x0, y0, x1, y1);
      glow.addColorStop(0, hexToRgba(HUD_INK.danger, EDGE_ALPHA));
      glow.addColorStop(1, hexToRgba(HUD_INK.danger, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(x, y, ew, eh);
    }
  }

  place({ callout, compact }: HudLayout): HudRect {
    const { rect } = this;
    rect.width = Math.min(400, callout.maxWidth);
    rect.x = Math.round(callout.centerX - rect.width / 2);
    rect.y = callout.y;
    rect.height = compact ? 50 : 62;
    return rect;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    layout: HudLayout,
    pilot: HudPilot,
    motion: HudMotion,
    /** Off with the Motion switch or the system's reduced motion: the plate fades in, still. */
    moves: boolean,
    /** The call before a crash has the place: the two never show through each other. */
    yielded: boolean,
    now: number
  ): void {
    if (yielded) {
      this.yieldedAt = now;
      return;
    }
    const presence = Math.min(this.presence(now), (now - this.yieldedAt) / SLAM_MS);
    if (presence <= 0) {
      return;
    }
    const rect = this.place(layout);
    const { compact } = layout;
    const ratio = pilot.health / pilot.maxHealth;
    const age = now - this.hitAt;
    const heat = age >= 0 && age < 900 ? 1 - age / 900 : 0;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;

    ctx.save();
    ctx.globalAlpha = presence;
    if (moves) {
      const slam = Number.isNaN(this.leavingAt) ? 1 + 0.22 * (1 - presence) ** 2 : 1;
      const shake = age >= 0 && age < SHAKE_MS ? (1 - age / SHAKE_MS) * 7 : 0;
      ctx.translate(cx + Math.sin(now / 17) * shake, cy);
      ctx.scale(slam, slam);
      ctx.translate(-cx, -cy);
    }
    paintPanel(ctx, rect, {
      rim: HUD_INK.danger,
      cut: compact ? 10 : 14,
      alert: Math.max(heat, 0.6),
      opacity: 0.98,
      sweep: motion.hitSweep(now),
      sweepInk: '#FFF1F2',
    });

    const pad = compact ? 12 : 16;
    const iconR = compact ? 9 : 11;
    const topY = rect.y + (compact ? 17 : 21);
    const ink = hullInk(ratio);
    eventIcon(ctx, 'hull', rect.x + pad + iconR, topY, iconR * 0.8, HUD_INK.danger);

    // What is left, as one large figure at the right of both rows.
    const figurePx = (compact ? 27 : 34) * (1 + 0.18 * heat);
    const figureWidth = (compact ? 27 : 34) * 1.95;
    drawHullPlate(
      ctx,
      rect.x + rect.width - pad - figureWidth / 2 + 4,
      cy,
      figureWidth,
      rect.height - (compact ? 14 : 18),
      String(Math.ceil(pilot.health)),
      figurePx
    );

    const textX = rect.x + pad + iconR * 2 + 8;
    const titlePx = compact ? 14.5 : 18;
    drawValue(ctx, 'HULL CRITICAL', textX, topY, titlePx, '#FFE1E6', 'left', 800);

    const barH = compact ? 10 : 13;
    segmentedBar(
      ctx,
      rect.x + pad,
      rect.y + rect.height - barH - (compact ? 10 : 12),
      rect.width - pad * 2 - figureWidth,
      barH,
      ratio,
      ink,
      {
        segments: compact ? 20 : 25,
        trail: motion.hullTrail(),
        flash: motion.hitFlash(now),
        gap: 2,
      }
    );
    ctx.restore();
  }

  reset(): void {
    this.health = Number.NaN;
    this.shownAt = Number.NaN;
    this.hitAt = Number.NEGATIVE_INFINITY;
    this.leavingAt = Number.NaN;
  }
}
