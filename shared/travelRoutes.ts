import type { Position } from '../shared-types';
import type { Heightfield } from './heightfield';
import { passageStrength } from './passages';

/** Reuse the terrain generator's two warped corridor families, with no world-sized route list. */
export function onTravelRoute(field: Heightfield, position: Position): boolean {
  return passageStrength(field, position.x, position.y) >= 0.45;
}
