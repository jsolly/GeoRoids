import { expect, test } from 'vitest';
import { ROID } from '../../../shared/constants/gameplay';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { Roid } from '../../../src/entities/roid/Roid';
import { canDrawAsteroid } from '../../../src/entities/roid/roidRenderer';
import { PARTICLE_KIND, particlePositionAt } from '../../../src/rendering/scene/particles';
import { mineralLook } from '../../../src/rendering/scene/rockMinerals';
import { SceneBuilder } from '../../../src/rendering/scene/sceneBuilder';
import { normalizeRockOffsets, ROCK_MAX_VERTICES } from '../../../src/rendering/scene/sceneFrame';
import { asteroidRow } from '../../support/asteroid-row';
import { buildTestScene, particleRows, rockRows } from '../../support/sceneRows';

// Ported from the retired outline painters: rocks are now lit, faceted scene rows and a
// break is a burst of closed-form particles, so these tests read the draw list.

const f32 = (rgb: readonly number[]) => rgb.map((channel) => Math.fround(channel));

function observer() {
  return createPlayer({
    id: 'observer',
    name: 'Observer',
    type: 'remote',
    position: { x: 20, y: 30 },
  });
}

test('finite asteroid poses, including empty outlines, remain drawable while NaN poses are rejected', () => {
  const pose = { position: { x: 10, y: -4 }, r: 20, angle: 0.2, offsets: [1, 0.9, 1.1] };
  expect(canDrawAsteroid(pose)).toBe(true);
  expect(canDrawAsteroid({ ...pose, offsets: [] })).toBe(true);
  expect(canDrawAsteroid({ ...pose, position: { x: Number.NaN, y: 0 } })).toBe(false);
});

test('a destroyed asteroid bursts into mineral sparks and smoke while a nearby empty-offset rock keeps its lit body', () => {
  const pilot = observer();
  const normal = new Roid(asteroidRow({ x: -100, y: -60 }, 10, 'normal-empty-outline'));
  normal.angle = 0;
  normal.vertices = 4;
  normal.offsets = [];
  const pending = new Roid(asteroidRow({ x: 100, y: 60 }, 14, 'destroyed-shatter'));
  pending.offsets = [1, 1, 1, 1];
  const builder = new SceneBuilder();
  builder.queueRockBreak(pending, false);

  const { frame } = buildTestScene(pilot, { roids: [normal], builder, time: 2 });

  // Only the surviving rock draws a body; the destroyed one never returns as a silhouette.
  const rocks = rockRows(frame);
  expect(rocks).toHaveLength(1);
  expect(rocks[0]).toMatchObject({ x: -100, y: -60, size: 10 });
  const burst = particleRows(frame);
  const sparks = burst.filter((p) => p.kind === PARTICLE_KIND.spark);
  expect(sparks).toHaveLength(Math.min(48, 14 + Math.round(14 * 0.6)));
  expect(burst.filter((p) => p.kind === PARTICLE_KIND.smoke)).toHaveLength(8);
  expect(burst.filter((p) => p.kind === PARTICLE_KIND.ring)).toHaveLength(1);
  expect(burst.filter((p) => p.kind === PARTICLE_KIND.flash)).toHaveLength(1);
  for (const particle of burst) {
    expect([particle.x, particle.y]).toEqual([100, 60]);
    expect(particle.t0).toBe(2);
  }
  for (const spark of sparks) {
    expect(spark.color).toEqual(f32(mineralLook(undefined).identity));
  }

  // The break is spent once: the next frame queues nothing new and still draws one rock.
  const spawned = frame.particles.spawned;
  buildTestScene(pilot, { roids: [normal], builder, frame, time: 2.1 });
  expect(frame.particles.spawned).toBe(spawned);
  expect(rockRows(frame)).toHaveLength(1);
});

test('every asteroid size draws a faceted rock row from its own outline, coloured by its mineral', () => {
  const pilot = observer();
  const large = new Roid(asteroidRow({ x: -220, y: -120 }, ROID.SIZE, 'large-plain'));
  const medium = new Roid(asteroidRow({ x: -60, y: -120 }, ROID.SIZE * 0.5, 'medium-plain'));
  const pebble = new Roid(asteroidRow({ x: 80, y: -120 }, ROID.SIZE * 0.2, 'pebble-plain'));
  const ice = new Roid(asteroidRow({ x: 240, y: -120 }, ROID.SIZE, 'large-ice'));
  ice.material = 'ice';
  const offsets = [1.1, 0.8, 1.05, 0.9, 1.2, 0.85];
  for (const rock of [large, medium, pebble, ice]) {
    rock.angle = 0.3;
    rock.vertices = offsets.length;
    rock.offsets = [...offsets];
  }

  const { frame } = buildTestScene(pilot, { roids: [large, medium, pebble, ice] });

  const rows = rockRows(frame);
  // Big rocks cut twice as many facets from the same outline, so size reads as mass.
  expect(rows.map((row) => [row.size, row.vertices])).toEqual([
    [ROID.SIZE, 12],
    [ROID.SIZE * 0.5, 6],
    [ROID.SIZE * 0.2, 6],
    [ROID.SIZE, 12],
  ]);
  // The outline is normalised to its peak, so the drawn extent equals the hit size.
  const normalized = new Float32Array(ROCK_MAX_VERTICES);
  normalizeRockOffsets(offsets, normalized);
  const own = Array.from(normalized.subarray(0, offsets.length));
  for (const row of rows) {
    // A finer outline keeps every original vertex in its place, with a
    // midpoint between each pair.
    const step = row.vertices / offsets.length;
    expect(row.offsets.filter((_, i) => i % step === 0)).toEqual(own);
    expect(Math.max(...row.offsets)).toBe(1);
    // Each vertex keeps its own place in the outline's order.
    expect(row.offsets.indexOf(1)).toBe(offsets.indexOf(Math.max(...offsets)) * step);
    expect(row.angle).toBe(Math.fround(0.3));
  }
  expect(rows.slice(0, 3).map((row) => row.identity)).toEqual(
    Array(3).fill(f32(mineralLook(undefined).identity))
  );
  expect(rows[3]?.identity).toEqual(f32(mineralLook('ice').identity));
});

test('rubble breaks in its mineral colour and its sparks follow one closed-form path until they expire', () => {
  const pilot = observer();
  const rock = new Roid(asteroidRow({ x: 100, y: 60 }, 14, 'rubble-shatter'));
  rock.material = 'rubble';
  const builder = new SceneBuilder();
  builder.queueRockBreak(rock, false);
  const { frame } = buildTestScene(pilot, { builder, time: 2 });
  const sparks = particleRows(frame).filter((p) => p.kind === PARTICLE_KIND.spark);
  expect(sparks.length).toBeGreaterThan(0);
  const ring = particleRows(frame).find((p) => p.kind === PARTICLE_KIND.ring);
  expect(ring?.color).toEqual(f32(mineralLook('rubble').identity));

  for (const spark of sparks) {
    expect(spark.color).toEqual(f32(mineralLook('rubble').identity));
    // Halfway through its life the spark has moved outward along its own velocity.
    const age = spark.life / 2;
    const x = particlePositionAt(spark.x, spark.vx, spark.drag, age);
    const y = particlePositionAt(spark.y, spark.vy, spark.drag, age);
    const travelled = Math.hypot(x - 100, y - 60);
    expect(travelled).toBeGreaterThan(0);
    expect(travelled).toBeLessThan(Math.hypot(spark.vx, spark.vy) * age + 1e-6);
    expect(Math.atan2(y - 60, x - 100)).toBeCloseTo(Math.atan2(spark.vy, spark.vx), 4);
  }

  // Past the longest life every row has retired from the ring.
  const longest = Math.max(...particleRows(frame).map((p) => p.life));
  buildTestScene(pilot, { builder, frame, time: 2 + longest + 0.01 });
  expect(frame.particles.liveCount(2 + longest + 0.01)).toBe(0);
  expect(particleRows(frame)).toEqual([]);
});
