import type { Position } from '../../../shared-types';
import { playCue } from '../../audio/soundEngine';
import { formatPoints } from '../../utils/formatPoints';
import { HULL_CRITICAL, type HudModel } from './hudModel';
import { HUD_INK, valueFont } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The reward bursts at its source for this long, then flies to the credits counter. */
const CREDIT_POP_MS = 520;
const CREDIT_FLY_MS = 560;
/** After it lands the counter glows and rolls, ticking as it counts. */
const CREDIT_FLASH_MS = 700;
const COUNT_ROLL_MS = 650;
const COUNT_TICK_MS = 62;
/** A delivery the server announced this recently claims the next rise in points. */
const DELIVERY_CLAIM_MS = 2500;
/** A reward that rose from the ship this recently moves to a furnace announced after it. */
const RETARGET_MS = 400;
/** Ore motes take this long to fly from the ship to the hold bar, a little apart. */
const ORE_FLY_MS = 480;
const ORE_STAGGER_MS = 55;
const ORE_PULSE_MS = 420;
const MAX_ORE_MOTES = 6;
/** Rises in points or ore this soon after the HUD starts are the session loading, not rewards. */
const SETTLE_MS = 1500;
/** While the hull is critical the warning repeats this often. */
const HULL_ALARM_EVERY_MS = 2200;

interface CreditFlyer {
  amount: number;
  /** World point the reward bursts from: the furnace that paid, or the ship. */
  origin: { x: number; y: number };
  fromShip: boolean;
  born: number;
}

interface OreMote {
  origin: { x: number; y: number };
  born: number;
}

interface PendingDelivery {
  position: { x: number; y: number };
  at: number;
}

let pendingDelivery: PendingDelivery | null = null;

/**
 * A furnace credited the local pilot for a delivery at `position`. The HUD bursts that reward
 * at the furnace and flies it into the credits counter once the points arrive.
 */
export function noteLocalDelivery(position: Position): void {
  pendingDelivery = { position: { x: position.x, y: position.y }, at: performance.now() };
}

const p0 = { x: 0, y: 0 };
const p2 = { x: 0, y: 0 };

function bezier(
  out: { x: number; y: number },
  ax: number,
  ay: number,
  cx: number,
  cy: number,
  bx: number,
  by: number,
  t: number
): void {
  const u = 1 - t;
  out.x = u * u * ax + 2 * u * t * cx + t * t * bx;
  out.y = u * u * ay + 2 * u * t * cy + t * t * by;
}

const along = { x: 0, y: 0 };

/**
 * The HUD stages its events where they happen. A delivery's reward bursts as a large gold figure
 * at the furnace, flies into the credits counter, and the counter flashes and rolls with a
 * ticking count; ore streaks from the ship into the hold bar, which pulses as each mote lands; a
 * critical hull keeps sounding its alarm and a partner going down calls out. Rewards in flight are
 * held back from the counter until they land, so the number moves when the figure arrives.
 */
export class HudFx {
  private readonly credits: CreditFlyer[] = [];
  private readonly motes: OreMote[] = [];
  private points = Number.NaN;
  private cargo = Number.NaN;
  private startedAt = Number.NaN;
  private landedAt = Number.NEGATIVE_INFINITY;
  private landedAmount = 0;
  private landedSmall = false;
  private lastTick = Number.NEGATIVE_INFINITY;
  private orePulseAt = Number.NEGATIVE_INFINITY;
  private alarmAt = Number.NEGATIVE_INFINITY;
  private readonly downed = new Set<string>();

  /** Watch the frame's model for rewards and alarms; `ship` is the local ship's world position. */
  observe(model: HudModel, ship: Position, now: number): void {
    if (Number.isNaN(this.startedAt)) {
      this.startedAt = now;
    }
    const settling = now - this.startedAt < SETTLE_MS;
    const { pilot } = model;

    if (Number.isNaN(this.points) || settling || pilot.points < this.points) {
      this.points = pilot.points;
    } else if (pilot.points > this.points) {
      const claim =
        pendingDelivery !== null && now - pendingDelivery.at < DELIVERY_CLAIM_MS
          ? pendingDelivery
          : null;
      if (claim) {
        pendingDelivery = null;
      }
      this.credits.push({
        amount: pilot.points - this.points,
        origin: claim ? { ...claim.position } : { x: ship.x, y: ship.y },
        fromShip: claim === null,
        born: now,
      });
      this.points = pilot.points;
    }
    // A delivery announced just after its points still bursts at the furnace, not the ship.
    if (pendingDelivery !== null) {
      const recent = this.credits.find((flyer) => flyer.fromShip && now - flyer.born < RETARGET_MS);
      if (recent) {
        recent.origin.x = pendingDelivery.position.x;
        recent.origin.y = pendingDelivery.position.y;
        recent.fromShip = false;
        pendingDelivery = null;
      }
    }

    if (Number.isNaN(this.cargo) || settling || pilot.cargo < this.cargo) {
      this.cargo = pilot.cargo;
    } else if (pilot.cargo > this.cargo) {
      const gained = pilot.cargo - this.cargo;
      const count = Math.max(1, Math.min(MAX_ORE_MOTES, Math.ceil(gained / 4)));
      for (let i = 0; i < count && this.motes.length < MAX_ORE_MOTES * 2; i++) {
        this.motes.push({ origin: { x: ship.x, y: ship.y }, born: now + i * ORE_STAGGER_MS });
      }
      this.cargo = pilot.cargo;
    }

    const critical = pilot.alive && pilot.health / pilot.maxHealth < HULL_CRITICAL;
    if (!critical) {
      this.alarmAt = Number.NEGATIVE_INFINITY;
    } else if (this.alarmAt === Number.NEGATIVE_INFINITY) {
      // The crossing itself already sounded the hull alarm; repeat it from here.
      this.alarmAt = now;
    } else if (now - this.alarmAt >= HULL_ALARM_EVERY_MS) {
      this.alarmAt = now;
      playCue('hud-hull-critical');
    }

    for (const member of model.crew) {
      if (member.you) {
        continue;
      }
      if (member.downed && !this.downed.has(member.id)) {
        this.downed.add(member.id);
        if (!settling) {
          playCue('hud-partner-down');
        }
      } else if (!member.downed) {
        this.downed.delete(member.id);
      }
    }
  }

  /** Points still flying toward the counter, which it does not show until they land. */
  heldPoints(): number {
    let held = 0;
    for (const flyer of this.credits) {
      held += flyer.amount;
    }
    return held;
  }

  /** 0..1 glow on the credits counter after a reward lands. */
  creditFlash(now: number): number {
    const t = (now - this.landedAt) / CREDIT_FLASH_MS;
    return t >= 0 && t < 1 ? (1 - t) ** 1.5 : 0;
  }

  /** The reward that last landed and how far its small "+N" under the counter has faded. */
  landed(now: number): { amount: number; t: number } | null {
    const t = (now - this.landedAt) / (CREDIT_FLASH_MS * 2);
    return t >= 0 && t < 1 && this.landedAmount > 0 ? { amount: this.landedAmount, t } : null;
  }

  /** 0..1 flash on the ore bar as a mote lands. */
  orePulse(now: number): number {
    const t = (now - this.orePulseAt) / ORE_PULSE_MS;
    return t >= 0 && t < 1 ? 1 - t : 0;
  }

  /**
   * Paint the flyers. `points` and `ore` are the HUD-unit anchors on the pilot panel they fly to.
   */
  draw(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    points: { x: number; y: number },
    ore: { x: number; y: number },
    compact: boolean,
    now: number
  ): void {
    ctx.save();
    this.drawMotes(ctx, project, ore, now);
    this.drawCredits(ctx, project, points, compact, now);
    ctx.restore();
    // The counter ticks as it rolls up to the new balance, climbing in pitch.
    const rolling = now - this.landedAt;
    if (rolling >= 0 && rolling < COUNT_ROLL_MS && now - this.lastTick >= COUNT_TICK_MS) {
      this.lastTick = now;
      if (!this.landedSmall) {
        playCue('hud-count', { semitones: Math.round((rolling / COUNT_ROLL_MS) * 7) });
      }
    }
  }

  private drawCredits(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    anchor: { x: number; y: number },
    compact: boolean,
    now: number
  ): void {
    for (let index = this.credits.length - 1; index >= 0; index--) {
      const flyer = this.credits[index] as CreditFlyer;
      const age = now - flyer.born;
      if (age >= CREDIT_POP_MS + CREDIT_FLY_MS) {
        this.credits.splice(index, 1);
        this.landedAmount =
          now - this.landedAt < CREDIT_FLASH_MS ? this.landedAmount + flyer.amount : flyer.amount;
        this.landedAt = now;
        this.landedSmall = flyer.fromShip;
        // Points earned out on the field land as a light tick; the fanfare is a delivery's.
        playCue(flyer.fromShip ? 'hud-ore' : 'hud-credit');
        continue;
      }
      project(p0, flyer.origin);
      // Burst just above the source so the figure never sits on the flame or the hull.
      p0.y -= compact ? 26 : 34;
      const big = compact ? 28 : 38;
      const text = `+${formatPoints(flyer.amount)}`;
      if (age < CREDIT_POP_MS) {
        const t = age / CREDIT_POP_MS;
        const scale = t < 0.28 ? 0.45 + (t / 0.28) * 0.85 : 1.3 - Math.min(0.3, (t - 0.28) * 1.2);
        this.burst(ctx, p0.x, p0.y, big, t);
        this.figure(ctx, text, p0.x, p0.y, big * scale, 1);
        continue;
      }
      const t = (age - CREDIT_POP_MS) / CREDIT_FLY_MS;
      const eased = t * t * (3 - 2 * t);
      p2.x = anchor.x;
      p2.y = anchor.y;
      // Arc up and over toward the counter so the path reads as a throw, not a slide.
      const cx = (p0.x + p2.x) / 2;
      const cy = Math.min(p0.y, p2.y) - (compact ? 60 : 110);
      for (let ghost = 5; ghost >= 1; ghost--) {
        const back = Math.max(0, eased - ghost * 0.045);
        bezier(along, p0.x, p0.y, cx, cy, p2.x, p2.y, back);
        ctx.globalAlpha = 0.55 * (1 - ghost / 6);
        ctx.fillStyle = ghost % 2 === 0 ? '#FFF8E1' : HUD_INK.points;
        ctx.beginPath();
        ctx.arc(along.x, along.y, (compact ? 2.4 : 3) * (1 - ghost / 7), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      bezier(along, p0.x, p0.y, cx, cy, p2.x, p2.y, eased);
      this.figure(ctx, text, along.x, along.y, big * (1 - 0.5 * eased), 1);
    }
  }

  /** A ring and gold rays thrown out as the reward appears. */
  private burst(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, t: number) {
    const fade = 1 - t;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, size * (0.5 + 1.1 * t), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(253, 230, 138, ${(0.75 * fade).toFixed(3)})`;
    ctx.lineWidth = 2 + 3 * fade;
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 248, 225, ${(0.9 * fade).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const inner = size * (0.55 + 0.9 * t);
      const outer = inner + size * 0.35 * fade + 3;
      ctx.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
      ctx.lineTo(x + Math.cos(a) * outer, y + Math.sin(a) * outer);
    }
    ctx.stroke();
  }

  private figure(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    px: number,
    alpha: number
  ): void {
    ctx.globalAlpha = alpha;
    ctx.font = valueFont(px, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, px * 0.16);
    ctx.strokeStyle = 'rgba(40, 18, 0, 0.9)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = HUD_INK.points;
    ctx.fillText(text, x, y);
    // A pale top light on the figure, so it reads as a lit gold token.
    ctx.globalAlpha = alpha * 0.45;
    ctx.fillStyle = '#FFF8E1';
    ctx.fillText(text, x, y - px * 0.06);
    ctx.globalAlpha = 1;
  }

  private drawMotes(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    anchor: { x: number; y: number },
    now: number
  ): void {
    for (let index = this.motes.length - 1; index >= 0; index--) {
      const mote = this.motes[index] as OreMote;
      const age = now - mote.born;
      if (age < 0) {
        continue;
      }
      if (age >= ORE_FLY_MS) {
        this.motes.splice(index, 1);
        this.orePulseAt = now;
        playCue('hud-ore');
        continue;
      }
      project(p0, mote.origin);
      const t = age / ORE_FLY_MS;
      const eased = t * t;
      const cx = p0.x + (anchor.x - p0.x) * 0.2;
      const cy = Math.min(p0.y, anchor.y) - 40;
      bezier(along, p0.x, p0.y, cx, cy, anchor.x, anchor.y, eased);
      bezier(p2, p0.x, p0.y, cx, cy, anchor.x, anchor.y, Math.max(0, eased - 0.08));
      // A short glowing streak in the hold's ore color, head bright, tail fading.
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(232, 213, 163, 0.55)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(p2.x, p2.y);
      ctx.lineTo(along.x, along.y);
      ctx.stroke();
      ctx.fillStyle = '#FFF8E1';
      ctx.beginPath();
      ctx.arc(along.x, along.y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  reset(): void {
    this.credits.length = 0;
    this.motes.length = 0;
    this.points = Number.NaN;
    this.cargo = Number.NaN;
    this.startedAt = Number.NaN;
    this.landedAt = Number.NEGATIVE_INFINITY;
    this.landedAmount = 0;
    this.orePulseAt = Number.NEGATIVE_INFINITY;
    this.alarmAt = Number.NEGATIVE_INFINITY;
    this.downed.clear();
    pendingDelivery = null;
  }
}
