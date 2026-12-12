import { afterEach, expect, test } from 'vitest';
import { frontierSite } from '../../../shared/frontier';
import { civicLot, TOWN_HEARTH } from '../../../shared/furnaces';
import { worldFurnaces } from '../../../src/network/worldExploration';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { buildFurnaceScene, type LineRow, lineRows, sameColor } from '../../support/sceneRows';

afterEach(() => {
  worldFurnaces.replaceLit([]);
  worldFurnaces.replaceFrontier([]);
});

const CONDUIT = hexToRgb('#FB923C');

function conduits(frame: ReturnType<typeof buildFurnaceScene>): LineRow[] {
  return lineRows(frame, 'floor').filter(
    (line) => sameColor(line.color, CONDUIT) && (line.ax !== line.bx || line.ay !== line.by)
  );
}

test('a dark furnace draws no pipeline back to Town Square', () => {
  const furnace = civicLot('street-1-0');
  if (!furnace) {
    throw new Error('Missing furnace lot');
  }
  worldFurnaces.replaceLit([]);
  expect(conduits(buildFurnaceScene(furnace.position, { nowMs: 1_000 }))).toHaveLength(0);
});

test('a lit furnace draws a right-angle fire trail from its rim to the Town Square rim', () => {
  const furnace = civicLot('street-1-0');
  if (!furnace) {
    throw new Error('Missing furnace lot');
  }
  worldFurnaces.light(furnace.id, 'Ada');
  // Wide enough that the whole run back to Town Square is near the view.
  const frame = buildFurnaceScene(furnace.position, { nowMs: 1_000, width: 4000, height: 4000 });
  const trail = conduits(frame);
  expect(trail.length).toBeGreaterThanOrEqual(3);
  for (const line of trail) {
    expect(Math.abs(line.ax - line.bx) < 0.001 || Math.abs(line.ay - line.by) < 0.001).toBe(true);
  }
  const start = trail[0];
  const end = trail.at(-1);
  if (!start || !end) {
    throw new Error('Missing fire trail');
  }
  expect(Math.hypot(start.ax - furnace.position.x, start.ay - furnace.position.y)).toBeCloseTo(
    furnace.radius,
    4
  );
  expect(Math.hypot(end.bx - TOWN_HEARTH.position.x, end.by - TOWN_HEARTH.position.y)).toBeCloseTo(
    TOWN_HEARTH.radius,
    4
  );
  // Glow and hot core run together, so each run appears twice; the glow runs chain end to end.
  const glow = trail.filter((line) => line.halfWidth > 1.5);
  let corners = 0;
  for (let index = 1; index < glow.length; index += 1) {
    const previous = glow[index - 1];
    const line = glow[index];
    if (!previous || !line) {
      continue;
    }
    expect(line.ax).toBeCloseTo(previous.bx, 4);
    expect(line.ay).toBeCloseTo(previous.by, 4);
    const enteredHorizontally = Math.abs(previous.ay - previous.by) < 0.001;
    const leavesHorizontally = Math.abs(line.ay - line.by) < 0.001;
    if (enteredHorizontally !== leavesHorizontally) {
      corners += 1;
    }
  }
  expect(corners).toBeGreaterThanOrEqual(3);
  // Embers ride the lit pipe.
  const embers = lineRows(frame, 'floor').filter(
    (line) => line.ax === line.bx && line.ay === line.by && line.halfWidth === 2
  );
  expect(embers.length).toBeGreaterThan(3);
});

test('a commissioned outer furnace emits only nearby pipe segments, not fifty thousand units of embers', () => {
  const site = frontierSite('frontier:10,0');
  if (!site) {
    throw new Error('Missing frontier site');
  }
  worldFurnaces.replaceFrontier([site.id]);
  const frame = buildFurnaceScene(site.position, { nowMs: 1000 });
  const trail = conduits(frame);
  expect(trail.length).toBeGreaterThan(0);
  const points = trail.flatMap((line) => [
    { x: line.ax, y: line.ay },
    { x: line.bx, y: line.by },
  ]);
  expect(points.some((point) => point.x < site.position.x - 400)).toBe(true);
  expect(
    points.every(
      (point) =>
        Math.abs(point.x - site.position.x) < 2000 && Math.abs(point.y - site.position.y) < 2000
    )
  ).toBe(true);
});
