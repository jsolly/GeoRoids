import { afterEach, expect, test, vi } from 'vitest';
import { SPIDER, spiderHitRadius } from '../../../shared/terrainSpider';
import type { TerrainSpider } from '../../../shared-types';
import type { ContourLevel } from '../../../src/physics/terrain/contours';
import { setSpiderField } from '../../../src/physics/terrain/spiderSession';
import * as terrain from '../../../src/physics/terrain/terrainSession';
import { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { emitTerrainSpiders, spiderLook } from '../../../src/rendering/scene/spiderScene';
import * as feet from '../../../src/rendering/spiderFootContacts';
import { lineRows, meshRows, sameColor } from '../../support/sceneRows';

const work = vi.hoisted(() => ({ queries: 0 }));
vi.mock('../../../src/rendering/contourSpatialIndex', async (original) => {
  const actual = await original<typeof import('../../../src/rendering/contourSpatialIndex')>();
  return {
    ...actual,
    createContourQuery() {
      const query = actual.createContourQuery();
      const previous = new Map<number, ReturnType<typeof query>>();
      return (...args: Parameters<typeof query>) => {
        const result = query(...args);
        if (result !== previous.get(args[1])) {
          work.queries++;
          previous.set(args[1], result);
        }
        return result;
      };
    },
  };
});

afterEach(() => {
  setSpiderField(undefined);
  vi.restoreAllMocks();
});

const INFESTED = hexToRgb('#EC3A53');
const LEG_SHADOW = hexToRgb('#170D19');

function scene() {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const levels: ContourLevel[] = [
    {
      index: 0,
      height: 0,
      segments: [
        { ax: -1200, ay: -60, bx: 1200, by: -60 },
        { ax: -1200, ay: 60, bx: 1200, by: 60 },
      ],
    },
  ];
  const terrainQuery = vi.spyOn(terrain, 'getTerrainContours').mockReturnValue(levels);
  // Each body lies inside the other 280-radius infestation disc, while their query rectangles differ.
  const spiders: TerrainSpider[] = [-200, 0].map((x, index) => ({
    id: `guard-${index}`,
    position: { x, y: 0 },
    angle: 0,
    health: 75,
    maxHealth: 75,
    phase: 'scuttling',
    targetId: null,
  }));
  const contacts = vi.spyOn(feet, 'spiderFootContacts');
  const frame = new SceneFrame({ meshes: 16, rocks: 1, floorLines: 512, lines: 1, particles: 1 });
  return {
    spiders,
    levels,
    terrainQuery,
    move() {
      for (const spider of spiders) {
        spider.position.x += 1;
        spider.position.y += 1;
        spider.angle = Math.PI / 2;
      }
      clock.mockReturnValue(125);
    },
    draw() {
      work.queries = 0;
      contacts.mockClear();
      setSpiderField({ spiders, nests: [] });
      frame.begin({ centerX: 0, centerY: 0, zoom: 1, width: 1600, height: 800 }, 0);
      emitTerrainSpiders(frame);
      const floor = lineRows(frame, 'floor');
      const shadows = floor.filter((line) => sameColor(line.color, LEG_SHADOW));
      return {
        queries: work.queries,
        infested: floor.filter((line) => sameColor(line.color, INFESTED)),
        // Each leg is a root→knee then knee→toe stroke; the second ends on the toe.
        toes: shadows
          .filter((_, index) => index % 2 === 1)
          .map((line) => ({ x: line.bx, y: line.by })),
        knees: shadows
          .filter((_, index) => index % 2 === 1)
          .map((line) => ({ x: line.ax, y: line.ay })),
        bodies: meshRows(frame),
      };
    },
  };
}

type Drawn = ReturnType<ReturnType<typeof scene>['draw']>;

/** Every infested isoline stays inside some guard's influence disc, and each guard's disc is filled. */
function expectClippedInfestation(drawn: Drawn, spiders: readonly TerrainSpider[]) {
  expect(drawn.infested.length).toBeGreaterThan(0);
  for (const line of drawn.infested) {
    expect(
      spiders.some(
        (spider) =>
          Math.hypot(line.ax - spider.position.x, line.ay - spider.position.y) <=
            SPIDER.INFLUENCE_RADIUS + 1e-3 &&
          Math.hypot(line.bx - spider.position.x, line.by - spider.position.y) <=
            SPIDER.INFLUENCE_RADIUS + 1e-3
      )
    ).toBe(true);
  }
  for (const spider of spiders) {
    // The chord of each isoline across this guard's disc is drawn whole.
    const chord = 2 * Math.sqrt(SPIDER.INFLUENCE_RADIUS ** 2 - 60 ** 2);
    const own = drawn.infested.filter(
      (line) =>
        Math.abs(
          Math.hypot(line.ax - spider.position.x, line.ay - spider.position.y) -
            SPIDER.INFLUENCE_RADIUS
        ) < 1e-3
    );
    expect(own.length).toBeGreaterThanOrEqual(2);
    expect(
      Math.max(...own.map((line) => Math.hypot(line.bx - line.ax, line.by - line.ay)))
    ).toBeGreaterThan(chord * 0.9);
  }
  expect(drawn.bodies.map((body) => [body.x, body.y, body.radius])).toEqual(
    spiders.map((spider) => [
      spider.position.x,
      spider.position.y,
      expect.closeTo(spiderHitRadius(spider.id), 4),
    ])
  );
}

function expectLiveToes(drawn: Drawn, spiders: readonly TerrainSpider[], rotated: boolean) {
  expect(drawn.toes).toHaveLength(16);
  for (const [ordinal, spider] of spiders.entries()) {
    const toes = drawn.toes.slice(ordinal * 8, ordinal * 8 + 8);
    const knees = drawn.knees.slice(ordinal * 8, ordinal * 8 + 8);
    const reach = spiderLook(spider.id).scale * spiderLook(spider.id).legSpan;
    const expectedRows = rotated
      ? [60, 60, -60, -60, 60, 60, -60, -60]
      : [-60, -60, -60, -60, 60, 60, 60, 60];
    for (const [foot, toe] of toes.entries()) {
      // Toes stand on the very isolines drawn as terrain.
      expect(toe.y).toBeCloseTo(expectedRows[foot] ?? NaN, 3);
      const side = foot < 4 ? -1 : 1;
      const gait = Math.sin((rotated ? 1 : 0) + (foot % 4) * Math.PI + side) * 9;
      const x = rotated
        ? spider.position.x - side * (48 + Math.abs(gait)) * reach
        : spider.position.x + ((1.5 - (foot % 4)) * 30 + gait) * reach;
      expect(toe.x).toBeCloseTo(x, 3);
      expect(knees[foot]).not.toEqual(toe);
    }
  }
}

test('overlapping nest guards retain contour queries while clipped infestation, bodies and terrain toes stay live', () => {
  const view = scene();
  const [left, right] = view.spiders;
  if (!left || !right) {
    throw new Error('Missing overlapping guards');
  }
  expect(
    Math.hypot(left.position.x - right.position.x, left.position.y - right.position.y)
  ).toBeLessThan(SPIDER.INFLUENCE_RADIUS);
  const first = view.draw();
  expect(first.queries).toBe(4);
  expectClippedInfestation(first, view.spiders);
  expectLiveToes(first, view.spiders, false);
  const repeated = view.draw();
  expect(repeated.queries).toBe(0);
  expect(repeated.toes).toEqual(first.toes);
  expect(repeated.infested).toEqual(first.infested);
  view.move();
  const moved = view.draw();
  expect(moved.queries).toBe(0);
  expectClippedInfestation(moved, view.spiders);
  expectLiveToes(moved, view.spiders, true);
  expect(moved.infested).not.toEqual(first.infested);
  expect(first.toes[0]?.y).toBeCloseTo(-60, 3);
  expect(moved.toes[0]?.y).toBeCloseTo(60, 3);
});

test('terrain replacement and despawn invalidate retained spider queries', () => {
  const view = scene();
  view.draw();
  view.terrainQuery.mockReturnValue([
    { index: 0, height: 0, segments: [{ ax: -1200, ay: 70, bx: 1200, by: 70 }] },
  ]);
  const replacement = view.draw();
  expect(replacement.queries).toBe(4);
  expect(replacement.infested.every((line) => line.ay === 70 && line.by === 70)).toBe(true);
  const removed = view.spiders.splice(0, 1);
  view.draw();
  view.spiders.push(...removed);
  const returned = view.draw();
  expect(returned.queries).toBe(2);
});

test('crossing contour cells re-queries only that guard and a replacement snapshot retains the other guard', () => {
  const view = scene();
  const segments = [-500, 500].flatMap((x) =>
    [-60, 60].map((y) => ({
      ax: x - 120,
      ay: y,
      bx: x + 150,
      by: y,
    }))
  );
  view.terrainQuery.mockReturnValue([{ index: 0, height: 0, segments }]);
  view.draw();
  const guard = view.spiders[0];
  if (!guard) {
    throw new Error('Missing moving guard');
  }
  guard.position.x = 112;
  // Network snapshots replace objects, while query ownership follows stable IDs.
  view.spiders.splice(0, view.spiders.length, ...structuredClone(view.spiders));
  const crossed = view.draw();
  expect(crossed.queries).toBe(2);
});
