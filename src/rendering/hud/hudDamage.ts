import type { Position } from '../../../shared-types';
import { lastMeteorLanding } from '../../network/meteorField';
import { hexToRgba } from '../../utils/colorUtils';
import { localHit } from '../localHit';
import { HUD_INK } from './hudStyle';
import { spillForce } from './lossFigure';

/** One kind of body that can strike the ship, with the radius the bodies of that kind share. */
export interface HudThreatSet {
  bodies: readonly { position: Position; r?: number }[];
  radius: number;
}

const HIT_ARROW_MS = 1200;
/** The screen's edge flashes once on a blow and is dark again in well under half a second. */
const PULSE_MS = 380;
const PULSE_ALPHA = 0.62;
/** How deep the flash reaches in, in shares of the screen's shorter side. */
const PULSE_DEPTH = 0.075;
/** A blow taking this share of the hull draws at full strength. */
const FULL_FORCE = 0.25;
/** A body counts as the hit's source within this much of touching the hull. */
const SOURCE_REACH = 90;
/** A meteor that burst this recently is what the hull just lost its health to, in ms. */
const LANDING_MS = 250;

/**
 * Where the local pilot's last blow came from: a red crescent on the ship's own ring points at
 * what hit it, whether the hull or the hold paid, and the figures fly out on the other side. The
 * screen's edge flashes once with it, on that side, and never stays lit: how much hull is left is
 * told by the ship's ring and the panel's bar.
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

  /** Bearing toward the last hit's source, or NaN when nothing could be blamed. */
  hitBearing(): number {
    return this.bearing;
  }

  /** The one flash of the screen's edge, on the side the blow came from. */
  drawPulse(
    ctx: CanvasRenderingContext2D,
    { width: w, height: h }: { width: number; height: number },
    now: number
  ): void {
    const t = (now - localHit.at()) / PULSE_MS;
    if (!(t >= 0 && t < 1)) {
      return;
    }
    const strength = PULSE_ALPHA * (0.35 + 0.65 * this.force) * (1 - t) ** 2;
    const depth = Math.min(w, h) * PULSE_DEPTH;
    for (const [x, y, ew, eh, x0, y0, x1, y1, normal] of [
      [0, 0, w, depth, 0, 0, 0, depth, -Math.PI / 2],
      [0, h - depth, w, depth, 0, h, 0, h - depth, Math.PI / 2],
      [0, 0, depth, h, 0, 0, depth, 0, Math.PI],
      [w - depth, 0, depth, h, w, 0, w - depth, 0, 0],
    ] as const) {
      const side = Number.isNaN(this.bearing) ? 1 : Math.max(0, Math.cos(this.bearing - normal));
      const alpha = strength * side;
      if (alpha < 0.02) {
        continue;
      }
      const glow = ctx.createLinearGradient(x0, y0, x1, y1);
      glow.addColorStop(0, hexToRgba(HUD_INK.danger, alpha));
      glow.addColorStop(1, hexToRgba(HUD_INK.danger, 0));
      ctx.fillStyle = glow;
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
