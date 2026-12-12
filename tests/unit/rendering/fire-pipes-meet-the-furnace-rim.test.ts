import { afterEach, expect, test } from 'vitest';
import { civicLot, pipeHopToParent, TOWN_HEARTH } from '../../../shared/furnaces';
import { PALETTE } from '../../../src/constants';
import { noteFurnacePipePulse, resetFurnacePipePulses } from '../../../src/fx/furnacePipePulse';
import { worldFurnaces } from '../../../src/network/worldExploration';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { buildFurnaceScene, lineRows, sameColor } from '../../support/sceneRows';

afterEach(() => {
  worldFurnaces.replaceLit([]);
  resetFurnacePipePulses();
});

const CONDUIT = hexToRgb('#FB923C');
const HOT = hexToRgb(PALETTE.LASER_LOCAL);

function distanceToSegment(
  point: { x: number; y: number },
  line: { ax: number; ay: number; bx: number; by: number }
): number {
  const dx = line.bx - line.ax;
  const dy = line.by - line.ay;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((point.x - line.ax) * dx + (point.y - line.ay) * dy) / lengthSquared)
        );
  return Math.hypot(point.x - (line.ax + dx * t), point.y - (line.ay + dy * t));
}

test.each([false, true])(
  'fire pipes leave the furnace interior clear with delivery pulse %s',
  (pulsing) => {
    const lot = civicLot('street-1-0');
    if (!lot) {
      throw new Error('Missing furnace');
    }
    worldFurnaces.light(lot.id);
    if (pulsing) {
      expect(noteFurnacePipePulse(lot.id, 0)).toBe(true);
    }
    const hop = pipeHopToParent(lot.id);
    for (const endpoint of [
      { site: lot, neighbor: hop[1] },
      { site: TOWN_HEARTH, neighbor: hop.at(-2) },
    ]) {
      if (!endpoint.neighbor) {
        throw new Error('Missing pipe endpoint');
      }
      // Mid-delivery, so the lit run and its head are both on screen.
      const frame = buildFurnaceScene(endpoint.site.position, { nowMs: pulsing ? 400 : 0 });
      const pipes = lineRows(frame, 'floor').filter(
        (line) => sameColor(line.color, CONDUIT) || sameColor(line.color, HOT)
      );
      expect(pipes.length).toBeGreaterThan(0);
      // No pipe, ember or pulse crosses into the hearth.
      for (const line of pipes) {
        expect(distanceToSegment(endpoint.site.position, line)).toBeGreaterThanOrEqual(
          endpoint.site.radius - 1e-6
        );
      }
      // The pipe meets the rim on the side facing its neighbour.
      const angle = Math.atan2(
        endpoint.neighbor.y - endpoint.site.position.y,
        endpoint.neighbor.x - endpoint.site.position.x
      );
      const rim = {
        x: endpoint.site.position.x + Math.cos(angle) * (endpoint.site.radius + 1),
        y: endpoint.site.position.y + Math.sin(angle) * (endpoint.site.radius + 1),
      };
      expect(
        pipes.some((line) => sameColor(line.color, CONDUIT) && distanceToSegment(rim, line) < 1.5)
      ).toBe(true);
    }
  }
);
