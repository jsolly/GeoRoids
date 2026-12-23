import type { Position } from '../../../shared-types';
import type { HudThreatSet } from './hudClearance';
import { HULL_CRITICAL } from './hudModel';

/** The edge flash is one blink: it says where the blow came from and is gone. */
const HIT_FRAME_MS = 170;
const HIT_ARROW_MS = 1200;
/** A blow taking this share of the hull flashes at full strength. */
const FULL_FLASH = 0.25;
/** The flash hugs the glass: this share of the shorter side, and never more than this. */
const FRAME_SHARE = 0.045;
const FRAME_MAX = 30;
/** A body counts as the hit's source within this much of touching the hull. */
const SOURCE_REACH = 90;

/**
 * The local pilot's damage, staged on the HUD layer so it reads the same on desktop and phone: a
 * thin red edge blinks on the side the blow came from, as strong as the blow was heavy, and a red
 * crescent on the ship's own ring points at what hit it. The edge is gone within a few frames, so
 * it never hides the next danger; a critical hull keeps only a hairline breathing. The hit's
 * direction also tells the ship tags where to throw the damage figure: away from the rock.
 */
export class HudDamage {
  private health = Number.NaN;
  private hitAt = Number.NEGATIVE_INFINITY;
  /** 0..1 how heavy the last blow was. */
  private force = 0;
  /** Canvas bearing (0 = east, y down) from the ship toward the hit's source; NaN if unknown. */
  private bearing = Number.NaN;

  observe(
    ship: { position: Position; r: number; health: number; maxHealth: number; alive: boolean },
    threats: readonly HudThreatSet[],
    now: number
  ): void {
    if (Number.isNaN(this.health) || !ship.alive) {
      this.health = ship.health;
      return;
    }
    if (ship.health < this.health) {
      this.hitAt = now;
      this.force = Math.min(1, (this.health - ship.health) / ship.maxHealth / FULL_FLASH);
      this.bearing = sourceBearing(ship.position, ship.r, threats);
    }
    this.health = ship.health;
  }

  /** Bearing toward the last hit's source while its crescent shows, else NaN. */
  hitBearing(now: number): number {
    return now - this.hitAt < HIT_ARROW_MS ? this.bearing : Number.NaN;
  }

  /** The screen-edge flash, in HUD units; `ratio` is the hull share left. */
  drawFrame(
    ctx: CanvasRenderingContext2D,
    viewport: { width: number; height: number },
    ratio: number,
    alive: boolean,
    now: number
  ): void {
    const { width: w, height: h } = viewport;
    if (alive && ratio < HULL_CRITICAL) {
      const breath = 0.35 + 0.35 * Math.sin(now / 220) ** 2;
      ctx.strokeStyle = `rgba(255, 46, 70, ${breath.toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
    }
    const t = (now - this.hitAt) / HIT_FRAME_MS;
    if (!(t >= 0 && t < 1)) {
      return;
    }
    const strength = (1 - t) * (0.25 + 0.6 * this.force);
    const depth = Math.min(FRAME_MAX, Math.min(w, h) * FRAME_SHARE);
    // Only the edges facing the blow flash; with no known source all four do, at half strength.
    for (const [x, y, ew, eh, gx0, gy0, gx1, gy1, normal] of [
      [0, 0, w, depth, 0, 0, 0, depth, -Math.PI / 2],
      [0, h - depth, w, depth, 0, h, 0, h - depth, Math.PI / 2],
      [0, 0, depth, h, 0, 0, depth, 0, Math.PI],
      [w - depth, 0, depth, h, w, 0, w - depth, 0, 0],
    ] as const) {
      const facing = Number.isNaN(this.bearing)
        ? 0.5
        : Math.max(0, Math.cos(this.bearing - normal));
      const alpha = strength * facing;
      if (alpha < 0.02) {
        continue;
      }
      const gradient = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
      gradient.addColorStop(0, `rgba(255, 46, 70, ${alpha.toFixed(3)})`);
      gradient.addColorStop(1, 'rgba(255, 46, 70, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, ew, eh);
    }
  }

  /** The red crescent on the ship's ring, on the side the blow came from. */
  drawCrescent(
    ctx: CanvasRenderingContext2D,
    center: { x: number; y: number },
    ringR: number,
    now: number
  ): void {
    const age = now - this.hitAt;
    if (Number.isNaN(this.bearing) || age < 0 || age >= HIT_ARROW_MS) {
      return;
    }
    const t = age / (HIT_ARROW_MS * (0.4 + 0.6 * this.force));
    if (t >= 1) {
      return;
    }
    const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    const r = ringR + 10 + 6 * Math.min(1, t * 4);
    const half = 0.55;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(center.x, center.y, r, this.bearing - half, this.bearing + half);
    ctx.strokeStyle = `rgba(20, 0, 6, ${(0.7 * fade).toFixed(3)})`;
    ctx.lineWidth = 6 + 4 * this.force;
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 70, 92, ${fade.toFixed(3)})`;
    ctx.lineWidth = 2.5 + 3 * this.force;
    ctx.stroke();
    // An arrowhead at the crescent's middle points out at the source.
    const tipR = r + 12;
    const tx = center.x + Math.cos(this.bearing) * tipR;
    const ty = center.y + Math.sin(this.bearing) * tipR;
    const bx = center.x + Math.cos(this.bearing) * (r + 2);
    const by = center.y + Math.sin(this.bearing) * (r + 2);
    const nx = -Math.sin(this.bearing) * 7;
    const ny = Math.cos(this.bearing) * 7;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(bx + nx, by + ny);
    ctx.lineTo(bx - nx, by - ny);
    ctx.closePath();
    ctx.fillStyle = `rgba(255, 70, 92, ${fade.toFixed(3)})`;
    ctx.fill();
    ctx.restore();
  }

  reset(): void {
    this.health = Number.NaN;
    this.hitAt = Number.NEGATIVE_INFINITY;
    this.bearing = Number.NaN;
    this.force = 0;
  }
}

/** The bearing toward the nearest body touching (or nearly touching) the hull, or NaN. */
function sourceBearing(ship: Position, shipR: number, threats: readonly HudThreatSet[]): number {
  let best = Number.POSITIVE_INFINITY;
  let bearing = Number.NaN;
  for (const set of threats) {
    for (const body of set.bodies) {
      const dx = body.position.x - ship.x;
      const dy = body.position.y - ship.y;
      const gap = Math.hypot(dx, dy) - shipR - (body.r ?? set.radius);
      if (gap < SOURCE_REACH && gap < best) {
        best = gap;
        bearing = Math.atan2(dy, dx);
      }
    }
  }
  return bearing;
}
