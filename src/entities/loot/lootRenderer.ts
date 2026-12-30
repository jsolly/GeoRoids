import { isEquipmentId } from '../../../shared/equipment';
import type { LootData } from '../../../shared-types';
import { VISUAL } from '../../constants';

/**
 * Loot bodies, the blast ring and their bob are lit scene rows (the scene
 * builder). This module owns their size, bob and pulse; the HUD's world labels
 * name them.
 */

/** Positive screen-space pickup radius; malformed snapshots are ignored. */
export function lootScreenRadius(worldRadius: number, scale: number): number | null {
  if (!Number.isFinite(worldRadius) || worldRadius <= 0 || !Number.isFinite(scale) || scale <= 0) {
    return null;
  }
  const scaled = worldRadius * scale;
  if (!Number.isFinite(scaled) || scaled <= 0) {
    return null;
  }
  return Math.max(VISUAL.LOOT_MIN_SCREEN_PX, scaled);
}

/** Equipment and tap canisters float and carry a name; ordinary drops never animate. */
export function isProminentLoot(drop: LootData): boolean {
  return isEquipmentId(drop.kind) || drop.kind === 'tap';
}

/** World-space float of a rare pickup at `now`; zero when motion is off. */
export function lootBob(drop: LootData, now: number, still: boolean): number {
  return still ? 0 : Math.sin(now / 450 + drop.position.x * 0.01) * 6;
}

/** Breath of a rare pickup's glow at `now`; 1 when motion is off. */
export function lootPulse(now: number, still: boolean): number {
  return still ? 1 : 1 + 0.08 * Math.sin((now / VISUAL.TAP_LOOT_PULSE_MS) * Math.PI * 2);
}
