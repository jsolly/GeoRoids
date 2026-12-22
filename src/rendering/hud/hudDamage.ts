import type { Position } from '../../../shared-types';
import type { HudThreatSet } from './hudClearance';
import { HULL_CRITICAL } from './hudModel';

/** A hit's screen-edge frame and its direction crescent fade over these. */
const HIT_FRAME_MS = 1000;
const HIT_ARROW_MS = 1500;
/** A body counts as the hit's source within this much of touching the hull. */
const SOURCE_REACH = 90;

/**
 * The local pilot's damage, staged on the HUD layer so it reads the same on desktop and phone: a
 * red frame breathes in from every screen edge on a hit (and keeps breathing while the hull is
 * critical), brightest on the side the blow came from, and a red crescent on the ship's own ring
 * points at what hit it. The hit's direction also tells the ship tags where to throw the damage
 * figure: away from the rock, never on it.
 */
export class HudDamage {
  private health = Number.NaN;
  private hitAt = Number.NEGATIVE_INFINITY;
  /** Canvas bearing (0 = east, y down) from the ship toward the hit's source; NaN if unknown. */
  private bearing = Number.NaN;

  observe(
    ship: { position: Position; r: number; health: number; alive: boolean },
    threats: readonly HudThreatSet[],
    now: number
  ): void {
    if (Number.isNaN(this.health) || !ship.alive) {
      this.health = ship.health;
      return;
    }
    if (ship.health < this.health) {
      this.hitAt = now;
      this.bearing = sourceBearing(ship.position, ship.r, threats);
    }
    this.health = ship.health;
  }

  /** Bearing toward the last hit's source while its crescent shows, else NaN. */
  hitBearing(now: number): number {
    return now - this.hitAt < HIT_ARROW_MS ? this.bearing : Number.NaN;
  }

  /**
   * The screen-edge frame, in HUD units over the whole viewport: `ratio` is the hull share, so a
   * critical hull keeps a slow red breath at the edges between hits.
   */
  drawFrame(
    ctx: CanvasRenderingContext2D,
    viewport: { width: number; height: number },
    ratio: number,
    alive: boolean,
    now: number
  ): void {
    const t = (now - this.hitAt) / HIT_FRAME_MS;
    const hit = t >= 0 && t < 1 ? (1 - t) ** 1.4 : 0;
    const critical = alive && ratio < HULL_CRITICAL;
    const breath = critical
      ? (0.22 + 0.3 * (1 - ratio / HULL_CRITICAL)) * (0.55 + 0.45 * Math.sin(now / 220))
      : 0;
    const strength = Math.max(hit * 0.85, breath);
    if (strength <= 0.01) {
      return;
    }
    const { width: w, height: h } = viewport;
    const depth = Math.min(w, h) * 0.16;
    const facing = Number.isNaN(this.bearing) ? null : this.bearing;
    ctx.save();
    // Each edge glows by how much it faces the blow; with no known source all four glow alike.
    const edges: Array<[number, number, number, number, number, number, number, number, number]> = [
      [0, 0, w, depth, 0, 0, 0, depth, -Math.PI / 2],
      [0, h - depth, w, depth, 0, h, 0, h - depth, Math.PI / 2],
      [0, 0, depth, h, 0, 0, depth, 0, Math.PI],
      [w - depth, 0, depth, h, w, 0, w - depth, 0, 0],
    ];
    for (const [x, y, ew, eh, gx0, gy0, gx1, gy1, normal] of edges) {
      const toward = facing === null ? 0.5 : Math.max(0, Math.cos(facing - normal));
      const alpha = strength * (0.55 + 0.75 * toward * (hit > 0 ? 1 : 0.4));
      const gradient = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
      gradient.addColorStop(0, `rgba(255, 46, 70, ${Math.min(0.85, alpha).toFixed(3)})`);
      gradient.addColorStop(1, 'rgba(255, 46, 70, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, ew, eh);
    }
    ctx.restore();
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
    const t = age / HIT_ARROW_MS;
    const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    const r = ringR + 10 + 6 * Math.min(1, t * 4);
    const half = 0.55;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(center.x, center.y, r, this.bearing - half, this.bearing + half);
    ctx.strokeStyle = `rgba(20, 0, 6, ${(0.7 * fade).toFixed(3)})`;
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 70, 92, ${fade.toFixed(3)})`;
    ctx.lineWidth = 5;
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
