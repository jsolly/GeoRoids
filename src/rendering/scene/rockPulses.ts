/**
 * Hit flashes and wobbles of rocks. A laser chip or a physical knock records a
 * pulse in the rock's own frame, so the flash stays on the struck facet while
 * the rock spins. Each frame the scene builder asks a rock's pose: how bright
 * its struck side flashes, how far it rocks about its spin, and how much it is
 * pressed flatter along the blow and punched smaller. Pressing and punching
 * only pull points inward, so a wobbling rock never draws past its hit circle.
 */

import type { ImpactEvent, Position } from '../../../shared-types';
import { ROCK_LIGHT } from './rockMinerals';

const ROCK_WOBBLE = {
  /** A pulse is forgotten after this long. */
  lifeMs: 620,
  /** Wobble cycle and its decay. */
  periodMs: 150,
  decayMs: 150,
  /** Peak turn, press and scale punch of a full-strength hit on a reference-size rock. */
  turn: 0.14,
  squash: 0.1,
  punch: 0.04,
  /** Smaller rocks rock harder: amplitude scales by reference / radius, clamped. */
  referenceRadius: 30,
  minScale: 0.45,
  maxScale: 1.6,
  /** Knocks lighter than a full laser chip: speed change (px per tick) for full strength. */
  impactFullSpeed: 0.9,
  impactMinStrength: 0.25,
  /** A knock lights the rock less than a laser chip. */
  impactFlash: 0.6,
  /** A contact this close to a rock's hit circle belongs to it. */
  contactSlack: 6,
} as const;

interface Pulse {
  startedAt: number;
  hitX: number;
  hitY: number;
  strength: number;
  flash: number;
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
  turn: number;
  squash: number;
  /** 0..~0.06: the body is drawn this share smaller (a squash-and-recoil punch). */
  punch: number;
  hitX: number;
  hitY: number;
}

const PENDING_LIMIT = 48;

export class RockPulses {
  private readonly pulses = new Map<string, Pulse>();
  private readonly pendingImpacts: { x: number; y: number; strength: number }[] = [];

  /** A blow landed on `rock` at world point `at` with 0..1 `strength`. */
  strike(rock: RockBody, at: Position, nowMs: number, strength = 1, flash = 1): void {
    const dx = at.x - rock.position.x;
    const dy = at.y - rock.position.y;
    const length = Math.hypot(dx, dy);
    const cos = Math.cos(-rock.angle);
    const sin = Math.sin(-rock.angle);
    const ux = length > 1e-6 ? dx / length : 1;
    const uy = length > 1e-6 ? dy / length : 0;
    const previous = this.pulses.get(rock.id);
    const carried = previous ? this.flashAt(previous, nowMs) : 0;
    this.pulses.set(rock.id, {
      startedAt: nowMs,
      hitX: cos * ux - sin * uy,
      hitY: sin * ux + cos * uy,
      strength: Math.min(1, Math.max(strength, carried)),
      flash: Math.min(1, Math.max(flash * strength, carried)),
    });
  }

  /** Physical contacts near this pilot: each knocks the rocks it touched once they are in view. */
  noteImpacts(impacts: readonly ImpactEvent[]): void {
    for (const impact of impacts) {
      if (this.pendingImpacts.length >= PENDING_LIMIT) {
        return;
      }
      if (!impact.kinds.includes('rock')) {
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
    for (const [id, pulse] of this.pulses) {
      if (nowMs - pulse.startedAt >= ROCK_WOBBLE.lifeMs) {
        this.pulses.delete(id);
      }
    }
    if (this.pendingImpacts.length === 0) {
      return;
    }
    for (const impact of this.pendingImpacts) {
      for (const rock of rocks) {
        const reach = rock.r + ROCK_WOBBLE.contactSlack;
        const dx = impact.x - rock.position.x;
        const dy = impact.y - rock.position.y;
        if (dx * dx + dy * dy <= reach * reach) {
          this.strike(rock, impact, nowMs, impact.strength, ROCK_WOBBLE.impactFlash);
        }
      }
    }
    this.pendingImpacts.length = 0;
  }

  /** Pose of `rock` at `nowMs`; `still` (reduced motion) keeps the flash and drops the wobble. */
  pose(rock: RockBody, nowMs: number, still: boolean, out: RockPose): RockPose {
    out.flash = 0;
    out.turn = 0;
    out.squash = 0;
    out.punch = 0;
    out.hitX = 1;
    out.hitY = 0;
    const pulse = this.pulses.get(rock.id);
    if (!pulse) {
      return out;
    }
    const age = nowMs - pulse.startedAt;
    if (age >= ROCK_WOBBLE.lifeMs || age < 0) {
      return out;
    }
    out.hitX = pulse.hitX;
    out.hitY = pulse.hitY;
    out.flash = this.flashAt(pulse, nowMs);
    if (still) {
      return out;
    }
    const scale = Math.min(
      ROCK_WOBBLE.maxScale,
      Math.max(ROCK_WOBBLE.minScale, ROCK_WOBBLE.referenceRadius / Math.max(rock.r, 1))
    );
    const envelope = Math.exp(-age / ROCK_WOBBLE.decayMs) * pulse.strength * scale;
    const phase = (age / ROCK_WOBBLE.periodMs) * Math.PI * 2;
    // The blow turns the rock away from the struck side, then it rocks back and settles.
    out.turn = ROCK_WOBBLE.turn * envelope * Math.sin(phase);
    const press = 0.5 + 0.5 * Math.cos(phase);
    out.squash = Math.min(0.2, ROCK_WOBBLE.squash * envelope * press);
    out.punch = Math.min(0.06, ROCK_WOBBLE.punch * envelope * press);
    return out;
  }

  clear(): void {
    this.pulses.clear();
    this.pendingImpacts.length = 0;
  }

  private flashAt(pulse: Pulse, nowMs: number): number {
    const t = (nowMs - pulse.startedAt) / ROCK_LIGHT.flashMs;
    if (t >= 1 || t < 0) {
      return 0;
    }
    const fade = Math.max(0, t - ROCK_LIGHT.flashHold) / (1 - ROCK_LIGHT.flashHold);
    return pulse.flash * (1 - fade) * (1 - fade);
  }
}
