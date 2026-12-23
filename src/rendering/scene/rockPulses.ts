/**
 * Hit flashes and wobbles of rocks. A laser chip or a physical knock records a
 * pulse in the rock's own frame, so the flash stays on the struck facet while
 * the rock spins. A pulse starts on the first frame that draws it, not when its
 * event arrived, so that frame always shows the blow at its peak however long
 * frames are. Each frame the scene asks a rock's pose: how bright its struck
 * side flashes, how far it rocks about its spin, how much it is pressed flatter
 * along the blow and punched smaller, and how far it is knocked back from the
 * blow. Pressing and punching only pull points inward, and the knock never
 * moves the body farther than the punch shrank it, so a wobbling rock never
 * draws past its hit circle.
 */

import type { ImpactEvent, Position } from '../../../shared-types';
import { ROCK_LIGHT } from './rockMinerals';

const ROCK_WOBBLE = {
  /** The turn starts this far (radians) into its cycle, so the first frame already shows it. */
  turnLead: 0.9,
  /** Share of the punch the body is knocked back by. */
  knock: 0.9,
  /** A pulse is forgotten after this long. */
  lifeMs: 900,
  /** Wobble cycle and its decay: a sharp shove, then about three swings ringing out. */
  periodMs: 165,
  decayMs: 230,
  /** Peak turn, press and scale punch of a full-strength hit on a reference-size rock. */
  turn: 0.15,
  squash: 0.13,
  punch: 0.07,
  /** Smaller rocks rock harder: amplitude scales by reference / radius, clamped. */
  referenceRadius: 30,
  minScale: 0.75,
  maxScale: 1.6,
  /** Knocks lighter than a full laser chip: speed change (px per tick) for full strength. */
  impactFullSpeed: 0.9,
  impactMinStrength: 0.25,
  /** A knock lights the rock less than a laser chip. */
  impactFlash: 0.9,
  /** A contact this close to a rock's hit circle belongs to it. */
  contactSlack: 6,
} as const;

interface Pulse {
  /** Null until the first frame draws it. */
  startedAt: number | null;
  hitX: number;
  hitY: number;
  /** World unit direction from the blow to the rock's centre: the way it is knocked. */
  pushX: number;
  pushY: number;
  /** +1 or -1: which way the blow turns the rock. */
  spin: number;
  strength: number;
  flash: number;
  scorch: number;
}

interface RockBody {
  id: string;
  position: Position;
  angle: number;
  r: number;
}

/** A rock's pose this frame; `hitX`/`hitY` is the rock-local unit direction of the last blow. */
export interface RockPose {
  flash: number;
  /** 0..1: the pit the blow burned, cooling. */
  scorch: number;
  turn: number;
  squash: number;
  /** 0..0.075: the body is drawn this share smaller (a squash-and-recoil punch). */
  punch: number;
  hitX: number;
  hitY: number;
  /** World offset, as a share of the radius, the blow knocks the body back by (never past `punch`). */
  knockX: number;
  knockY: number;
}

const PENDING_LIMIT = 48;

export class RockPulses {
  private readonly pulses = new Map<string, Pulse>();
  private readonly pendingImpacts: { x: number; y: number; strength: number }[] = [];
  private pulseCount = 0;
  private lastFrameMs = 0;

  /**
   * A blow landed on `rock` at world point `at` with 0..1 `strength`; it starts
   * on the next frame drawn. Returns the rock-local unit direction of the blow.
   */
  strike(
    rock: RockBody,
    at: Position,
    strength = 1,
    flash = 1,
    scorch = 1
  ): { x: number; y: number } {
    const dx = at.x - rock.position.x;
    const dy = at.y - rock.position.y;
    const length = Math.hypot(dx, dy);
    const cos = Math.cos(-rock.angle);
    const sin = Math.sin(-rock.angle);
    const ux = length > 1e-6 ? dx / length : 1;
    const uy = length > 1e-6 ? dy / length : 0;
    const previous = this.pulses.get(rock.id);
    const carried = previous
      ? previous.startedAt === null
        ? previous.flash
        : this.flashAt(previous, this.lastFrameMs)
      : 0;
    const pulse: Pulse = {
      startedAt: null,
      hitX: cos * ux - sin * uy,
      hitY: sin * ux + cos * uy,
      pushX: -ux,
      pushY: -uy,
      spin: (this.pulseCount++ & 1) === 0 ? 1 : -1,
      strength: Math.min(1, Math.max(strength, carried)),
      flash: Math.min(1, Math.max(flash * strength, carried)),
      scorch,
    };
    this.pulses.set(rock.id, pulse);
    return { x: pulse.hitX, y: pulse.hitY };
  }

  /** Physical contacts near this pilot: each knocks the rocks it touched once they are in view. */
  noteImpacts(impacts: readonly ImpactEvent[]): void {
    for (const impact of impacts) {
      if (this.pendingImpacts.length >= PENDING_LIMIT) {
        return;
      }
      if (impact.meteor || !impact.kinds.includes('rock')) {
        continue;
      }
      this.pendingImpacts.push({
        x: impact.position.x,
        y: impact.position.y,
        // A cargo smash shakes everything it touched at full strength.
        strength: impact.smash
          ? 1
          : Math.min(
              1,
              Math.max(ROCK_WOBBLE.impactMinStrength, impact.speed / ROCK_WOBBLE.impactFullSpeed)
            ),
      });
    }
  }

  /**
   * Once a frame: forget spent pulses and hand queued contacts to the rocks
   * they touched; `rocks` is the drawn set.
   */
  beginFrame(rocks: readonly RockBody[], nowMs: number): void {
    this.lastFrameMs = nowMs;
    for (const impact of this.pendingImpacts) {
      for (const rock of rocks) {
        const reach = rock.r + ROCK_WOBBLE.contactSlack;
        const dx = impact.x - rock.position.x;
        const dy = impact.y - rock.position.y;
        if (dx * dx + dy * dy <= reach * reach) {
          this.strike(rock, impact, impact.strength, ROCK_WOBBLE.impactFlash, 0);
        }
      }
    }
    this.pendingImpacts.length = 0;
    for (const [id, pulse] of this.pulses) {
      if (pulse.startedAt === null) {
        // The blow lands on this frame, at its peak.
        pulse.startedAt = nowMs;
      } else if (nowMs - pulse.startedAt >= ROCK_WOBBLE.lifeMs) {
        this.pulses.delete(id);
      }
    }
  }

  /** Pose of `rock` at `nowMs`; `still` (reduced motion) keeps the flash and drops the wobble. */
  pose(rock: RockBody, nowMs: number, still: boolean, out: RockPose): RockPose {
    out.flash = 0;
    out.scorch = 0;
    out.turn = 0;
    out.squash = 0;
    out.punch = 0;
    out.hitX = 1;
    out.hitY = 0;
    out.knockX = 0;
    out.knockY = 0;
    const pulse = this.pulses.get(rock.id);
    if (!pulse || pulse.startedAt === null) {
      return out;
    }
    const age = nowMs - pulse.startedAt;
    if (age >= ROCK_WOBBLE.lifeMs || age < 0) {
      return out;
    }
    out.hitX = pulse.hitX;
    out.hitY = pulse.hitY;
    out.flash = this.flashAt(pulse, nowMs);
    out.scorch = pulse.scorch * Math.max(0, 1 - age / ROCK_LIGHT.scorchMs);
    if (still) {
      return out;
    }
    const scale = Math.min(
      ROCK_WOBBLE.maxScale,
      Math.max(ROCK_WOBBLE.minScale, ROCK_WOBBLE.referenceRadius / Math.max(rock.r, 1))
    );
    const envelope = Math.exp(-age / ROCK_WOBBLE.decayMs) * pulse.strength * scale;
    const phase = (age / ROCK_WOBBLE.periodMs) * Math.PI * 2;
    // The blow turns the rock away from the struck side at once, then it rocks back and settles.
    out.turn = ROCK_WOBBLE.turn * envelope * Math.sin(phase + ROCK_WOBBLE.turnLead) * pulse.spin;
    const press = 0.5 + 0.5 * Math.cos(phase);
    out.squash = Math.min(0.17, ROCK_WOBBLE.squash * envelope * press);
    out.punch = Math.min(0.075, ROCK_WOBBLE.punch * envelope * press);
    // Knocked back from the blow by no more than the punch shrank it, so it stays in its hit circle.
    const knock = out.punch * ROCK_WOBBLE.knock;
    out.knockX = pulse.pushX * knock;
    out.knockY = pulse.pushY * knock;
    return out;
  }

  clear(): void {
    this.pulses.clear();
    this.pendingImpacts.length = 0;
  }

  private flashAt(pulse: Pulse, nowMs: number): number {
    if (pulse.startedAt === null) {
      return pulse.flash;
    }
    const t = (nowMs - pulse.startedAt) / ROCK_LIGHT.flashMs;
    if (t >= 1 || t < 0) {
      return 0;
    }
    const fade = Math.max(0, t - ROCK_LIGHT.flashHold) / (1 - ROCK_LIGHT.flashHold);
    return pulse.flash * (1 - fade) * (1 - fade);
  }
}
