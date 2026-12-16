/**
 * Multi-cue moments: one game event that the mix voices as several layers.
 */
import { ROID } from '../../shared/constants/gameplay';
import { IMPACT } from '../../shared/physics/impact';
import type { AsteroidMaterial, ImpactEvent, Position } from '../../shared-types';
import { playStinger } from './music';
import { playCue } from './soundEngine';

interface RockDestruction {
  at: Position;
  material?: AsteroidMaterial;
  size: number;
  consumedBy?: 'furnace';
  /** The server broke it in a towed-cargo smash (`AsteroidDestroyEvent.cause`). */
  smash?: boolean;
  /** It was on some pilot's tow line, which parts with it. */
  towed?: boolean;
}

export function playRockDestroyed(event: RockDestruction): void {
  const { at, material } = event;
  if (event.consumedBy === 'furnace') {
    playCue('furnace-swallow', { at });
    return;
  }
  // Square root, so an ordinary mining break still lands with most of a big one's weight.
  const intensity = Math.sqrt(Math.min(1, event.size / ROID.COLOSSAL_MIN_SIZE));
  // A smash carries every layer of a break, heavier, so it replaces it. Both
  // rocks of a smash arrive in one broadcast; the cue's flam guard voices the pair once.
  playCue(event.smash === true ? 'tow-smash' : 'rock-break', {
    at,
    ...(material ? { material } : {}),
    intensity,
  });
  if (event.towed === true) {
    playCue('tow-snap', { at });
  }
  // The band answers a break near the pilot on the next eighth note.
  playStinger('break', { at });
}

/** Shares of health at which the hull alarm sounds once, as the hull falls past them. */
const HULL_ALARM_LINES = [0.4, 0.2] as const;
/**
 * The lowest warning line the hull has fallen past since it was last above
 * the first; a hit on a repaired or respawned hull re-arms every line.
 */
let alarmedBelow = 1;
/**
 * A hull ground against a rock takes a hit on every contact; after the first
 * blow, the next ones within this long crunch a layer back, so the pilot hears
 * one heavy hit and then the scrape, not a wall of equal blows.
 */
const HULL_REPEAT_MS = 900;
const HULL_REPEAT_DB = -9;
let lastHullHitAt = Number.NEGATIVE_INFINITY;

/**
 * The local hull took a hit; `remaining` is the share of health left. Called
 * on the frame the hit is drawn, so the crunch lands with the red flash.
 */
export function playHullDamage(remaining: number, now: number): void {
  const left = Math.min(1, Math.max(0, remaining));
  if (left >= (HULL_ALARM_LINES[0] ?? 1)) {
    alarmedBelow = 1;
  }
  const repeat = now - lastHullHitAt < HULL_REPEAT_MS;
  lastHullHitAt = now;
  playCue('hull-damage', {
    intensity: 1 - left * 0.5,
    ...(repeat ? { levelDb: HULL_REPEAT_DB } : {}),
  });
  const crossed = HULL_ALARM_LINES.filter((line) => left > 0 && left < line && line < alarmedBelow);
  const lowest = crossed.at(-1);
  if (lowest !== undefined) {
    alarmedBelow = lowest;
    playCue('hull-alarm', { progress: lowest === HULL_ALARM_LINES[1] ? 1 : 0 });
  }
}

/** A furnace accepted a delivery that rewarded the local pilot. */
export function playDeliveryReward(): void {
  playCue('furnace-reward');
  playStinger('delivery');
}

/** Town Square grew a level. */
export function playSettlementMilestone(): void {
  playCue('furnace-reward');
  playStinger('milestone');
}

/** A ship broke apart; the local pilot also hears the score fall away. */
export function playShipDestroyed(at: Position, local: boolean): void {
  playCue('ship-death', local ? {} : { at });
  if (local) {
    playStinger('death');
  }
}

/** Rock-on-rock contacts gentler than this (speed change, px per tick) stay silent. */
const ROCK_KNOCK_SPEED = 0.3;

/**
 * Physical contacts the server saw near the pilot since its last broadcast.
 * The hardest blow to a hull or towed cargo knocks by its force (a crushing
 * blow at full weight) and the hardest clash between loose rocks clatters
 * quietly; the rest of the batch is left to the picture.
 */
export function playImpacts(impacts: readonly ImpactEvent[]): void {
  let knock: ImpactEvent | undefined;
  let clatter: ImpactEvent | undefined;
  for (const impact of impacts) {
    if (impact.kinds.some((kind) => kind !== 'rock')) {
      knock =
        knock && (knock.smash || (!impact.smash && knock.speed >= impact.speed)) ? knock : impact;
    } else if (impact.speed >= ROCK_KNOCK_SPEED) {
      clatter = clatter && clatter.speed >= impact.speed ? clatter : impact;
    }
  }
  for (const [cue, impact] of [
    ['impact', knock],
    ['rock-knock', clatter],
  ] as const) {
    if (impact) {
      playCue(cue, {
        at: impact.position,
        // A cargo smash lands at full weight however the speed split.
        intensity: impact.smash ? 1 : Math.min(1, impact.speed / IMPACT.HULL_CRUSH),
      });
    }
  }
}
