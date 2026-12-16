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
  /** `cargo`: it was on a tow line, which snaps; `struck`: a towed rock was swung into it. */
  tow?: 'cargo' | 'struck';
}

interface Body {
  id: string;
  position: Position;
  r: number;
}

/** How close a towed rock must pass a breaking one, beyond touching, to have smashed it. */
const SMASH_REACH = 30;

/**
 * Whether a breaking rock was a pilot's tow cargo (its cable snaps) or was
 * struck by a towed rock swinging into it (the heavy smash).
 */
export function towRoleOf(
  rock: Body,
  towedIds: readonly string[],
  findRock: (id: string) => Body | undefined
): Pick<RockDestruction, 'tow'> {
  if (towedIds.includes(rock.id)) {
    return { tow: 'cargo' };
  }
  const struck = towedIds.some((id) => {
    const towed = findRock(id);
    return (
      towed !== undefined &&
      Math.hypot(towed.position.x - rock.position.x, towed.position.y - rock.position.y) <=
        towed.r + rock.r + SMASH_REACH
    );
  });
  return struck ? { tow: 'struck' } : {};
}

export function playRockDestroyed(event: RockDestruction): void {
  const { at, material } = event;
  if (event.consumedBy === 'furnace') {
    playCue('furnace-swallow', { at });
    return;
  }
  const intensity = Math.min(1, event.size / ROID.COLOSSAL_MIN_SIZE);
  // A smash carries every layer of a break, heavier, so it replaces it.
  playCue(event.tow === 'struck' ? 'tow-smash' : 'rock-break', {
    at,
    ...(material ? { material } : {}),
    intensity,
  });
  if (event.tow === 'cargo') {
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
 * The local hull took a hit; `remaining` is the share of health left. Called
 * on the frame the hit is drawn, so the crunch lands with the red flash.
 */
export function playHullDamage(remaining: number): void {
  const left = Math.min(1, Math.max(0, remaining));
  if (left >= (HULL_ALARM_LINES[0] ?? 1)) {
    alarmedBelow = 1;
  }
  playCue('hull-damage', { intensity: 1 - left * 0.5 });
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
