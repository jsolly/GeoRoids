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
  /** A towed rock was swung into it, or it was the towed rock. */
  smashed: boolean;
}

export function playRockDestroyed(event: RockDestruction): void {
  const { at, material } = event;
  if (event.consumedBy === 'furnace') {
    playCue('furnace-swallow', { at });
    return;
  }
  const intensity = Math.min(1, event.size / ROID.COLOSSAL_MIN_SIZE);
  playCue('rock-break', { at, ...(material ? { material } : {}), intensity });
  if (event.smashed) {
    playCue('tow-smash', { at, intensity });
  } else if (event.size >= BIG_ROCK_SIZE) {
    playCue('big-explosion', { at, intensity });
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
