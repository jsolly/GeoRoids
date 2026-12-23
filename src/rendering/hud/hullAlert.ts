import { eventIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import { HULL_CRITICAL, type HudPilot, hullInk } from './hudModel';
import type { HudMotion } from './hudMotion';
import { drawValue, HUD_INK, type HudRect, paintPanel, segmentedBar } from './hudStyle';

const SLAM_MS = 170;
const SHAKE_MS = 300;
const FADE_MS = 320;

/**
 * The hull call-out: one more blow and the ship is down. It slams a lit plate in at the top centre
 * with a wide gauge and the hull that is left as one large figure, and stays, breathing, until the
 * hull is patched. Lighter damage never opens it: the ship's own ring, its thrown figure and the
 * pilot panel already say it. The call before a crash (`IncomingAlert`) takes the same place and
 * always wins it. Its glass clears over a threat like any other panel.
 */
export class HullAlert {
  private health = Number.NaN;
  private shownAt = Number.NaN;
  private hitAt = Number.NEGATIVE_INFINITY;
  private leavingAt = Number.NaN;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  observe(pilot: HudPilot, now: number): void {
    if (!pilot.alive || Number.isNaN(this.health)) {
      this.reset();
      this.health = pilot.alive ? pilot.health : Number.NaN;
      return;
    }
    if (pilot.health < this.health) {
      this.hitAt = now;
    }
    this.health = pilot.health;
    const wanted = pilot.health / pilot.maxHealth < HULL_CRITICAL;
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

  /** Where the plate sits: top centre on desktop, the full width under the phone's top band. */
  place(layout: HudLayout, viewportWidth: number): HudRect {
    const { rect } = this;
    if (layout.compact) {
      rect.x = layout.pilot.x;
      rect.width = viewportWidth - layout.pilot.x - layout.padRight;
      rect.y = layout.topClusterBottom + 8;
      rect.height = 50;
    } else {
      rect.width = Math.min(400, layout.event.maxWidth);
      rect.x = Math.round(layout.event.centerX - rect.width / 2);
      rect.y = layout.event.y - 18;
      rect.height = 62;
    }
    return rect;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    layout: HudLayout,
    viewportWidth: number,
    pilot: HudPilot,
    motion: HudMotion,
    /** Off with the Motion switch or the system's reduced motion: the plate fades in, still. */
    moves: boolean,
    clear: number,
    /** 0..1 how far the call before a crash has taken the place over. */
    yielded: number,
    now: number
  ): void {
    const presence = this.presence(now) * (1 - yielded);
    if (presence <= 0) {
      return;
    }
    const rect = this.place(layout, viewportWidth);
    const { compact } = layout;
    const ratio = pilot.health / pilot.maxHealth;
    const age = now - this.hitAt;
    const breath = 0.5 + 0.5 * Math.sin(now / 140);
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
      alert: Math.max(heat, 0.4 + 0.4 * breath),
      clear,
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
    drawValue(
      ctx,
      String(Math.ceil(pilot.health)),
      rect.x + rect.width - pad,
      cy + 1,
      figurePx,
      ink,
      'right',
      800
    );

    const textX = rect.x + pad + iconR * 2 + 8;
    const titlePx = compact ? 14.5 : 18;
    drawValue(ctx, 'HULL CRITICAL', textX, topY, titlePx, HUD_INK.danger, 'left', 800);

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
        pulse: breath * 0.6,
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
