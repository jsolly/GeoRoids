/** The floor Town Square covers, for light that lies on the ground and must not shine through it. */

import { DOCK_ARM, TOWN_DECK_RADIUS, TOWN_HEARTH, townDockArms } from '../../../shared/furnaces';
import { getSettlement } from '../../network/worldExploration';

/** Half the breadth a docking arm's sleeve covers, in intake radii. */
const ARM_HALF = 0.28;

/** Whether Town Square's deck or one of its arms lies over the floor at a point. */
export function underTownSquare(x: number, y: number): boolean {
  const { position, radius } = TOWN_HEARTH;
  const dx = x - position.x;
  const dy = y - position.y;
  const out = Math.hypot(dx, dy);
  const deck = TOWN_DECK_RADIUS * Math.cos(Math.PI / 8);
  if (out < deck) {
    return true;
  }
  const { count: arms, modules } = townDockArms(getSettlement().level);
  if (out > deck + DOCK_ARM.length * modules) {
    return false;
  }
  const between = (Math.PI * 2) / arms;
  const off = Math.atan2(dy, dx);
  return Math.abs(Math.sin(off - Math.round(off / between) * between)) * out < radius * ARM_HALF;
}
