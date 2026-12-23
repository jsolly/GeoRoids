import type { Position } from '../../../shared-types';
import { lastMeteorLanding } from '../../network/meteorField';
import { hexToRgba } from '../../utils/colorUtils';
import { localHit } from '../localHit';
import { spillForce } from './cargoSpill';
import type { HudThreatSet } from './hudClearance';
import { HUD_INK } from './hudStyle';

const HIT_ARROW_MS = 1200;
/** A blow taking this share of the hull draws at full strength. */
const FULL_FORCE = 0.25;
/** A body counts as the hit's source within this much of touching the hull. */
const SOURCE_REACH = 90;
/** A meteor that burst this recently is what the hull just lost its health to, in ms. */
const LANDING_MS = 250;

/**
 * Where the local pilot's last blow came from: a red crescent on the ship's own ring points at
 * what hit it, whether the hull or the hold paid, and the figures fly out on the other side. The
 * screen's edge belongs to the warning before a blow (`ThreatWarning`), never to the blow itself.
 */
export class HudDamage {
  /** 0..1 how heavy the last blow was. */
  private force = 0;
  /** Canvas bearing (0 = east, y down) from the ship toward the hit's source; NaN if unknown. */
  private bearing = Number.NaN;

  observe(
    ship: { position: Position; r: number; maxHealth: number },
    threats: readonly HudThreatSet[],
    now: number
  ): void {
    if (localHit.at() !== now) {
      return;
    }
    this.force = Math.max(
      localHit.hullAt === now ? Math.min(1, localHit.hull / ship.maxHealth / FULL_FORCE) : 0,
      localHit.oreAt === now ? spillForce(localHit.ore) : 0
    );
    const landing = lastMeteorLanding();
    this.bearing =
      now - landing.at < LANDING_MS
        ? Math.atan2(landing.y - ship.position.y, landing.x - ship.position.x)
        : sourceBearing(ship.position, ship.r, threats);
  }

  /** 0..1 how heavy the last blow was, on whichever of the hull and the hold it cost more. */
  blow(): number {
    return this.force;
  }

  /** Bearing toward the last hit's source while its crescent shows, else NaN. */
  hitBearing(now: number): number {
    return now - localHit.at() < HIT_ARROW_MS ? this.bearing : Number.NaN;
  }

  /** The red crescent on the ship's ring, on the side the blow came from. */
  drawCrescent(
    ctx: CanvasRenderingContext2D,
    center: { x: number; y: number },
    ringR: number,
    now: number
  ): void {
    const age = now - localHit.at();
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
    ctx.strokeStyle = hexToRgba(HUD_INK.danger, fade);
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
    ctx.fillStyle = hexToRgba(HUD_INK.danger, fade);
    ctx.fill();
    ctx.restore();
  }

  reset(): void {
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
