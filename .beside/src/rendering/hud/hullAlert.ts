import { eventIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import { HULL_CRITICAL, type HudPilot, hullInk } from './hudModel';
import type { HudMotion } from './hudMotion';
import { drawValue, HUD_INK, type HudRect, paintPanel, segmentedBar, valueFont } from './hudStyle';

/** The call-out stays this long after the last hit; a critical hull keeps it up. */
const HOLD_MS = 2600;
const SLAM_MS = 170;
const SHAKE_MS = 300;
const FADE_MS = 320;
/** Hits closer together than this add into one figure. */
const MERGE_MS = 900;
/** Only a blow that costs this share of the hull is worth stopping the pilot for. */
const CALL_OUT_SHARE = 0.15;

/**
 * The hull call-out: a blow that takes a real share of the hull slams a lit plate in at the top
 * centre with what it cost, a wide segmented gauge that burns away the lost cells, and the hull
 * that is left as one large figure in the hull state's own color. Grazes stay on the ship, where
 * their small number already tells the story. It leaves once the hits stop, except while the hull
 * is critical, when it stays and breathes. Its glass clears over a threat like any other panel.
 */
export class HullAlert {
  private health = Number.NaN;
  private shownAt = Number.NaN;
  private hitAt = Number.NEGATIVE_INFINITY;
  private lost = 0;
  private leavingAt = Number.NaN;
  private readonly rect: HudRect = { x: 0, y: 0, width: 0, height: 0 };

  observe(pilot: HudPilot, now: number): void {
    if (!pilot.alive || Number.isNaN(this.health)) {
      this.reset();
      this.health = pilot.alive ? pilot.health : Number.NaN;
      return;
    }
    if (pilot.health < this.health) {
      const cost = this.health - pilot.health;
      this.lost = now - this.hitAt < MERGE_MS ? this.lost + cost : cost;
      this.hitAt = now;
    }
    this.health = pilot.health;
    const heavy = this.lost / pilot.maxHealth >= CALL_OUT_SHARE && now - this.hitAt < HOLD_MS;
    const wanted = heavy || pilot.health / pilot.maxHealth < HULL_CRITICAL;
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
    now: number
  ): void {
    const presence = this.presence(now);
    if (presence <= 0) {
      return;
    }
    const rect = this.place(layout, viewportWidth);
    const { compact } = layout;
    const ratio = pilot.health / pilot.maxHealth;
    const critical = ratio < HULL_CRITICAL;
    const age = now - this.hitAt;
    const recent = age >= 0 && age < HOLD_MS;
    const breath = critical ? 0.5 + 0.5 * Math.sin(now / 140) : 0;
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
      alert: Math.max(0.35, heat, critical ? 0.4 + 0.4 * breath : 0),
      clear,
      sweep: motion.hitSweep(now),
      sweepInk: '#FFF1F2',
    });

    const pad = compact ? 12 : 16;
    const iconR = compact ? 9 : 11;
    const topY = rect.y + (compact ? 17 : 21);
    // Pale while the hull is sound: a healthy green would argue with a red plate.
    const ink = hullInk(ratio, '#FFF1F2');
    const alarm = critical ? HUD_INK.danger : '#FFE4E6';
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
    const title = critical ? 'HULL CRITICAL' : 'HEAVY HIT';
    const titleWidth = drawValue(ctx, title, textX, topY, titlePx, alarm, 'left', 800);
    if (recent && this.lost >= 1) {
      const lost = `−${Math.round(this.lost)}`;
      ctx.font = valueFont(titlePx, 800);
      ctx.fillStyle = '#FF5C77';
      ctx.fillText(lost, textX + titleWidth + 9, topY);
    }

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
    this.lost = 0;
    this.leavingAt = Number.NaN;
  }
}
