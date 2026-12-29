/**
 * Hit flashes and wobbles of rocks. A laser chip or a physical knock records a
 * pulse in the rock's own body axes, so the flash stays on the struck facet
 * while the rock rolls. A pulse starts on the first frame that draws it, not when its
 * event arrived, so that frame always shows the blow at its peak however long
 * frames are. Each frame the scene asks a rock's pose: how bright its struck
 * side flashes, how far it tips over from the blow and rocks back, how far it is
 * wrenched round, how much it is pressed flatter along the blow and punched smaller,
 * and how far it is thrown back from it and springs through. Pressing and punching only
 * pull points inward, and the body never moves farther than the punch shrank it, so a
 * shaken rock never draws past its hit circle. Two bodies that meet are pressed against
 * the point they meet at instead (`pin`), so no gap opens between them as they give, and a
 * hard knock leaves a scar that cools and fades.
 */

import type { ImpactEvent, Position } from '../../../shared-types';
import { rockTurn, unturned, type Vec3 } from './rockBodies';
import { ROCK_LIGHT } from './rockMinerals';

const ROCK_WOBBLE = {
  /** The tip starts this far (radians) into its cycle, so the first frame already shows it. */
  tipLead: 0.9,
  /** Share of the punch the body is knocked back by, and then swings through. */
  knock: 0.96,
  /** A pulse is forgotten after this long. */
  lifeMs: 900,
  /** Wobble cycle of a reference-size rock and its decay: a sharp shove, then two or three swings. */
  periodMs: 150,
  decayMs: 170,
  /** Peak tip and wrench (radians), press and scale punch of a full-strength hit on a reference-size rock. */
  tip: 0.34,
  wrench: 0.17,
  squash: 0.15,
  punch: 0.11,
  /** No blow presses or punches a rock past these. */
  mostSquash: 0.2,
  mostPunch: 0.15,
  /** Smaller rocks rock harder and faster: amplitude and pace follow reference / radius, clamped. */
  referenceRadius: 30,
  minScale: 0.85,
  maxScale: 1.5,
  /** Knocks lighter than a full laser chip: speed change (px per tick) for full strength. */
  impactFullSpeed: 0.6,
  impactMinStrength: 0.35,
  /** How long a knocked body stays pressed to what it met, and the speed (share of full) that scars it. */
  pinMs: 110,
  scarFrom: 0.35,
  scarMs: 4200,
  /** How dark a scar still is once it has cooled, and how fast it cools. */
  scarStays: 0.72,
  scarCoolMs: 1100,
  /** A knock lights a body this share as much as a bolt: its flare is in the joint between the two. */
  impactFlash: 0.4,
  /** A contact this close to a rock's hit circle belongs to it. */
  contactSlack: 6,
} as const;

interface Pulse {
  /** Null until the first frame draws it. */
  startedAt: number | null;
  /** Body direction of the blow. */
  hit: Vec3;
  /** World unit direction from the blow to the rock's centre: the way it is knocked. */
  pushX: number;
  pushY: number;
  strength: number;
  flash: number;
  scorch: number;
  /** It met another body here, rather than a bolt. */
  met: boolean;
  /** 1 or -1: which way round the blow wrenches it, by where on its own body it landed. */
  way: number;
}

interface PosedRock {
  id: string;
  position: Position;
  angle: number;
  r: number;
}

/** A rock's pose this frame. */
export interface RockPose {
  flash: number;
  /** 0..1: the pit the blow burned, cooling. Under zero: the dent a knock left, -1 when fresh. */
  scorch: number;
  /** How far (radians) the blow tips the rock over, away from the side it struck. */
  tip: number;
  squash: number;
  /** How far (radians) the blow has wrenched the rock round where it floats. */
  wrench: number;
  /** The body is drawn this share smaller (a squash-and-recoil punch). */
  punch: number;
  /** Body direction of the last blow, and the world unit direction it pushed. */
  hit: Vec3;
  pushX: number;
  pushY: number;
  /** 0..1: how firmly the body is still pressed to what it met, on the side of the blow. */
  pin: number;
  /** World offset, as a share of the radius, the blow knocks the body back by (never past `punch`). */
  knockX: number;
  knockY: number;
}

const PENDING_LIMIT = 48;

function outlived({ met, scorch }: Pulse, ageMs: number): boolean {
  return ageMs >= (met && scorch > 0 ? ROCK_WOBBLE.scarMs : ROCK_WOBBLE.lifeMs);
}

/** What is left of the scar of a knock: it cools at once to a dark dent, which fades slowly. */
function scarAt(ageMs: number): number {
  const { scarStays, scarCoolMs, scarMs } = ROCK_WOBBLE;
  const hot = Math.exp(-ageMs / scarCoolMs);
  return (scarStays + (1 - scarStays) * hot) * Math.max(0, 1 - ageMs / scarMs);
}

export class RockPulses {
  private readonly pulses = new Map<string, Pulse>();
  private readonly pendingImpacts: { x: number; y: number; strength: number }[] = [];
  private lastFrameMs = 0;

  /**
   * A blow landed on `rock` at world point `at` with 0..1 `strength`; it starts
   * on the next frame drawn. Returns the body direction of the blow.
   */
  strike(rock: PosedRock, at: Position, strength = 1, met = false): Vec3 {
    const dx = at.x - rock.position.x;
    const dy = at.y - rock.position.y;
    const length = Math.hypot(dx, dy);
    const ux = length > 1e-6 ? dx / length : 1;
    const uy = length > 1e-6 ? dy / length : 0;
    const previous = this.pulses.get(rock.id);
    const carried = previous
      ? previous.startedAt === null
        ? previous.flash
        : this.flashAt(previous, this.lastFrameMs)
      : 0;
    const hit = unturned(rockTurn(rock), ux, uy, 0);
    const pulse: Pulse = {
      startedAt: null,
      hit,
      way: hit[0] * hit[1] < 0 ? -1 : 1,
      pushX: -ux,
      pushY: -uy,
      strength: Math.min(1, Math.max(strength, carried)),
      flash: Math.min(1, Math.max(met ? strength * ROCK_WOBBLE.impactFlash : strength, carried)),
      scorch: met && strength < ROCK_WOBBLE.scarFrom ? 0 : 1,
      met,
    };
    this.pulses.set(rock.id, pulse);
    return pulse.hit;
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
  beginFrame(rocks: readonly PosedRock[], nowMs: number): void {
    this.lastFrameMs = nowMs;
    for (const impact of this.pendingImpacts) {
      for (const rock of rocks) {
        const reach = rock.r + ROCK_WOBBLE.contactSlack;
        const dx = impact.x - rock.position.x;
        const dy = impact.y - rock.position.y;
        if (dx * dx + dy * dy <= reach * reach) {
          this.strike(rock, impact, impact.strength, true);
        }
      }
    }
    this.pendingImpacts.length = 0;
    for (const [id, pulse] of this.pulses) {
      if (pulse.startedAt === null) {
        // The blow lands on this frame, at its peak.
        pulse.startedAt = nowMs;
      } else if (outlived(pulse, nowMs - pulse.startedAt)) {
        this.pulses.delete(id);
      }
    }
  }

  /** Pose of `rock` at `nowMs`; `still` (reduced motion) keeps the flash and drops the wobble. */
  pose(rock: PosedRock, nowMs: number, still: boolean, out: RockPose): RockPose {
    out.flash = 0;
    out.scorch = 0;
    out.tip = 0;
    out.wrench = 0;
    out.squash = 0;
    out.punch = 0;
    out.pin = 0;
    out.knockX = 0;
    out.knockY = 0;
    const pulse = this.pulses.get(rock.id);
    if (!pulse || pulse.startedAt === null) {
      return out;
    }
    const age = nowMs - pulse.startedAt;
    if (outlived(pulse, age) || age < 0) {
      return out;
    }
    out.hit = pulse.hit;
    out.pushX = pulse.pushX;
    out.pushY = pulse.pushY;
    out.flash = this.flashAt(pulse, nowMs);
    out.scorch = pulse.met
      ? -pulse.scorch * scarAt(age)
      : Math.max(0, 1 - age / ROCK_LIGHT.scorchMs);
    if (still) {
      return out;
    }
    const scale = Math.min(
      ROCK_WOBBLE.maxScale,
      Math.max(ROCK_WOBBLE.minScale, ROCK_WOBBLE.referenceRadius / Math.max(rock.r, 1))
    );
    const envelope = Math.exp(-age / ROCK_WOBBLE.decayMs) * pulse.strength * scale;
    const phase = (age / (ROCK_WOBBLE.periodMs / Math.sqrt(scale))) * Math.PI * 2;
    // The blow tips the rock over from the struck side at once, then it rocks back and settles.
    out.tip = ROCK_WOBBLE.tip * envelope * Math.sin(phase + ROCK_WOBBLE.tipLead);
    const press = 0.5 + 0.5 * Math.cos(phase);
    out.wrench = pulse.way * ROCK_WOBBLE.wrench * envelope * Math.cos(phase * 0.8);
    out.squash = Math.min(ROCK_WOBBLE.mostSquash, ROCK_WOBBLE.squash * envelope * press);
    out.punch = Math.min(ROCK_WOBBLE.mostPunch, ROCK_WOBBLE.punch * envelope);
    if (pulse.met) {
      out.pin = Math.exp(-age / ROCK_WOBBLE.pinMs);
      return out;
    }
    // Thrown back from the blow, then forward through its place and back again, never by more than
    // the punch shrank it: it stays in its hit circle.
    const knock = out.punch * ROCK_WOBBLE.knock * Math.cos(phase);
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
