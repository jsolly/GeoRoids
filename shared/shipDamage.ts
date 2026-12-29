import { ECONOMY } from './economy';

/**
 * How a blow of `damage` is shared between the hold and the hull: loose ore is knocked out first,
 * each point of damage costing `ECONOMY.cargoPointsPerHp` of it, and the hull takes what the hold
 * could not. The server charges every hit by this and the pilot's page foretells one by it, so a
 * warning and the blow it warned of name the same figures.
 */
export function shareBlow(damage: number, cargo: number): { ore: number; hull: number } {
  const ore = Math.min(Math.max(0, cargo), Math.ceil(damage * ECONOMY.cargoPointsPerHp));
  return { ore, hull: Math.max(0, damage - ore / ECONOMY.cargoPointsPerHp) };
}
