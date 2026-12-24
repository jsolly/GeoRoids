import type { Position, TerrainSpider } from '../../shared-types';
import type { ContourLevel } from '../physics/terrain/contours';
import { nearestContourPoint } from './contourSpatialIndex';

const SIDES = [-1, 1] as const;

/** Feet are projected onto the very same line segments drawn as terrain. */
export function spiderFootContacts(
  spider: Pick<TerrainSpider, 'position' | 'angle'>,
  levels: readonly ContourLevel[],
  time: number,
  reach = 1
): Position[] {
  const cosine = Math.cos(spider.angle);
  const sine = Math.sin(spider.angle);
  const { x, y } = spider.position;
  const feet: Position[] = [];
  for (const side of SIDES) {
    // Prefer the leg's own side so left and right legs do not cross through the abdomen.
    const crossing = (footX: number, footY: number) =>
      (-(footX - x) * sine + (footY - y) * cosine) * side < 0 ? 16000 : 0;
    for (let leg = 0; leg < 4; leg++) {
      const gait = Math.sin(time * 8 + leg * Math.PI + side) * 9;
      const localX = ((1.5 - leg) * 30 + gait) * reach;
      const localY = side * (48 + Math.abs(gait)) * reach;
      const foot = nearestContourPoint(
        levels,
        x + localX * cosine - localY * sine,
        y + localX * sine + localY * cosine,
        crossing
      );
      if (foot) {
        feet.push(foot);
      }
    }
  }
  return feet;
}
