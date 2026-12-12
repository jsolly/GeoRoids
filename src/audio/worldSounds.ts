/**
 * Multi-cue moments: one game event that the mix voices as several layers.
 */
import { ROID } from '../../shared/constants/gameplay';
import type { AsteroidMaterial, Position } from '../../shared-types';
import { playStinger } from './music';
import { playCue } from './soundEngine';

/** Rocks at least this big also throw the full explosion layer. */
const BIG_ROCK_SIZE = 80;

export interface RockDestruction {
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
  playCue('rock-break', { at, ...(material ? { material } : {}), intensity });
  if (event.tow === 'struck') {
    playCue('tow-smash', { at, intensity });
  } else if (event.size >= BIG_ROCK_SIZE) {
    playCue('big-explosion', { at, intensity });
  }
  if (event.tow === 'cargo') {
    playCue('tow-snap', { at });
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
