import { afterEach, expect, test } from 'vitest';
import { civicLot, TOWN_HEARTH } from '../../../shared/furnaces';
import { PALETTE } from '../../../src/constants';
import {
  activeFurnacePipePulses,
  FURNACE_PIPE_FADE_MS,
  furnacePipeFrame,
  noteFurnacePipePulse,
  resetFurnacePipePulses,
} from '../../../src/fx/furnacePipePulse';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { buildFurnaceScene, lineRows, sameColor } from '../../support/sceneRows';

const HOT = hexToRgb(PALETTE.LASER_LOCAL);

afterEach(() => {
  resetFurnacePipePulses();
});

test('a furnace delivery lights the whole pipe and the head runs to Town Square', () => {
  const furnace = civicLot('street-1-0');
  if (!furnace) {
    throw new Error('Missing East Furnace');
  }
  expect(noteFurnacePipePulse(TOWN_HEARTH.id, 0)).toBe(false);
  expect(noteFurnacePipePulse(furnace.id, 1_000)).toBe(true);
  const pulse = activeFurnacePipePulses(1_000)[0];
  if (!pulse) {
    throw new Error('Missing pipe pulse');
  }
  expect(furnacePipeFrame(pulse, 1_000)?.head).toEqual(furnace.position);
  expect(pulse.points.length).toBeGreaterThan(2);
  const midway = furnacePipeFrame(pulse, 1_000 + pulse.travelMs / 2)?.head;
  if (!midway) {
    throw new Error('Missing midway head');
  }
  let length = 0;
  for (let index = 1; index < pulse.points.length; index += 1) {
    const start = pulse.points[index - 1];
    const end = pulse.points[index];
    if (start && end) {
      length += Math.hypot(end.x - start.x, end.y - start.y);
    }
  }
  let remaining = length / 2;
  let expected = pulse.points[0] ?? furnace.position;
  for (let index = 1; index < pulse.points.length; index += 1) {
    const start = pulse.points[index - 1];
    const end = pulse.points[index];
    if (!start || !end) {
      continue;
    }
    const span = Math.hypot(end.x - start.x, end.y - start.y);
    if (remaining <= span || index === pulse.points.length - 1) {
      const t = span === 0 ? 1 : Math.min(1, remaining / span);
      expected = { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
      break;
    }
    remaining -= span;
  }
  expect(midway.x).toBeCloseTo(expected.x, 4);
  expect(midway.y).toBeCloseTo(expected.y, 4);
  const chordOffset = Math.max(
    ...pulse.points.map((point) => {
      const abx = -furnace.position.x;
      const aby = -furnace.position.y;
      const lengthSquared = abx * abx + aby * aby;
      const t =
        lengthSquared === 0
          ? 0
          : Math.max(
              0,
              Math.min(
                1,
                ((point.x - furnace.position.x) * abx + (point.y - furnace.position.y) * aby) /
                  lengthSquared
              )
            );
      return Math.hypot(
        point.x - (furnace.position.x + abx * t),
        point.y - (furnace.position.y + aby * t)
      );
    })
  );
  expect(chordOffset).toBeGreaterThan(40);
  expect(furnacePipeFrame(pulse, 1_000 + pulse.travelMs)?.head).toEqual(TOWN_HEARTH.position);
  expect(furnacePipeFrame(pulse, 1_000 + pulse.travelMs + FURNACE_PIPE_FADE_MS)).toMatchObject({
    alpha: 0,
    head: TOWN_HEARTH.position,
  });
  expect(
    furnacePipeFrame(pulse, 1_000 + pulse.travelMs + FURNACE_PIPE_FADE_MS + 1)
  ).toBeUndefined();

  // Midway the lit run shows every segment back to Town Square, cut at each hearth rim.
  const midwayAt = 1_000 + pulse.travelMs / 2;
  const frame = buildFurnaceScene(furnace.position, { nowMs: midwayAt, width: 4000, height: 4000 });
  const lit = lineRows(frame, 'floor').filter((line) => sameColor(line.color, HOT));
  const run = lit.filter((line) => line.ax !== line.bx || line.ay !== line.by);
  const head = lit.filter((line) => line.ax === line.bx && line.ay === line.by);
  expect(run).toHaveLength(pulse.points.length - 1);
  expect(
    Math.hypot((run[0]?.ax ?? 0) - furnace.position.x, (run[0]?.ay ?? 0) - furnace.position.y)
  ).toBeCloseTo(furnace.radius, 4);
  const last = run.at(-1);
  expect(
    Math.hypot((last?.bx ?? 0) - TOWN_HEARTH.position.x, (last?.by ?? 0) - TOWN_HEARTH.position.y)
  ).toBeCloseTo(TOWN_HEARTH.radius, 4);
  for (const line of run) {
    expect(Math.abs(line.ax - line.bx) < 0.001 || Math.abs(line.ay - line.by) < 0.001).toBe(true);
  }
  expect(head).toHaveLength(1);
  expect(head[0]?.ax).toBeCloseTo(midway.x, 4);
  expect(head[0]?.ay).toBeCloseTo(midway.y, 4);
});
