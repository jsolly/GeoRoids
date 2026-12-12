import { afterEach, expect, test } from 'vitest';
import { SHIP } from '../../../shared/constants/gameplay';
import { TERRAIN } from '../../../shared/terrainConfig';
import { ensureTerrain } from '../../../shared/terrainField';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import type { Player } from '../../../src/entities/player/Player';
import { SceneBuilder } from '../../../src/rendering/scene/sceneBuilder';
import { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { CREW_LOOK, type Rgb } from '../../../src/rendering/scene/shading';
import { STREAMLINE } from '../../../src/rendering/scene/streamlines';
import { buildTestScene, type LineRow, lineRows, sameColor } from '../../support/sceneRows';

const BOUNDS = { cx: 0, cy: 0, radius: 3100 };

afterEach(() => {
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
});

function wakeColor(identity: Readonly<Rgb>): Rgb {
  const white = STREAMLINE.whiteMix;
  return identity.map((value) => value + (1 - value) * white) as Rgb;
}

function wakes(frame: SceneFrame, identity: Readonly<Rgb>): LineRow[] {
  const color = wakeColor(identity);
  return lineRows(frame, 'floor').filter((row) => sameColor(row.color, color));
}

/** Fly `pilots` east at `speed` per frame for `frames` frames of 1/60 s from `start` seconds. */
function fly(
  local: Player,
  pilots: readonly Player[],
  speed: number,
  frames: number,
  start: number,
  context: { builder: SceneBuilder; frame: SceneFrame }
): number {
  let time = start;
  for (let step = 0; step < frames; step++) {
    for (const pilot of pilots) {
      pilot.ship.velocity.x = speed;
      pilot.ship.velocity.y = 0;
      pilot.ship.angle = 0;
      pilot.ship.position.x += speed;
    }
    time += 1 / 60;
    buildTestScene(local, { players: pilots, time, ...context });
  }
  return time;
}

test('pilots riding the contour current trail fading wakes in their crew colors; cruising leaves none', () => {
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
  const local = createPlayer({
    id: 'rider',
    name: 'Rider',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  const mate = createPlayer({
    id: 'mate',
    name: 'Mate',
    type: 'remote',
    position: { x: 0, y: 120 },
  });
  const context = {
    builder: new SceneBuilder(),
    frame: new SceneFrame({ meshes: 64, rocks: 16, floorLines: 4096, lines: 64, particles: 600 }),
  };
  const pilots = [local, mate];

  // Ordinary cruise is no contour speed: no wake.
  let time = fly(local, pilots, SHIP.MAX_VELOCITY, 12, 0, context);
  expect(wakes(context.frame, CREW_LOOK.local.identity)).toHaveLength(0);
  expect(wakes(context.frame, CREW_LOOK.teammate.identity)).toHaveLength(0);

  // Running with the grain at contour speed: both pilots trail wakes.
  const contourSpeed = SHIP.MAX_VELOCITY * (1 + TERRAIN.CONTOUR_SPEED_BONUS);
  time = fly(local, pilots, contourSpeed, 20, time, context);
  const own = wakes(context.frame, CREW_LOOK.local.identity);
  const theirs = wakes(context.frame, CREW_LOOK.teammate.identity);
  expect(own.length).toBeGreaterThan(20);
  expect(theirs.length).toBeGreaterThan(20);
  // The wake lies behind the ship (west of it as it flies east) on both wings.
  const ship = local.ship.position;
  expect(own.every((row) => Math.max(row.ax, row.bx) < ship.x)).toBe(true);
  expect(own.some((row) => row.ay < ship.y)).toBe(true);
  expect(own.some((row) => row.ay > ship.y)).toBe(true);
  // Newer segments are brighter than older ones.
  const nearest = own.reduce((best, row) => (row.ax > best.ax ? row : best));
  const farthest = own.reduce((best, row) => (row.ax < best.ax ? row : best));
  expect(nearest.alpha).toBeGreaterThan(farthest.alpha);

  // Back to cruise: the wakes fade but are still there part way through their life ...
  time = fly(local, pilots, SHIP.MAX_VELOCITY, 12, time, context);
  const fading = wakes(context.frame, CREW_LOOK.local.identity);
  expect(fading.length).toBeGreaterThan(0);
  expect(Math.max(...fading.map((row) => row.alpha))).toBeLessThan(
    Math.max(...own.map((row) => row.alpha))
  );
  // ... and gone once a whole life (300-600 ms) has passed.
  expect(STREAMLINE.lifeSeconds).toBeGreaterThanOrEqual(0.3);
  expect(STREAMLINE.lifeSeconds).toBeLessThanOrEqual(0.6);
  fly(local, pilots, SHIP.MAX_VELOCITY, Math.ceil(STREAMLINE.lifeSeconds * 60) + 2, time, context);
  expect(wakes(context.frame, CREW_LOOK.local.identity)).toHaveLength(0);
  expect(wakes(context.frame, CREW_LOOK.teammate.identity)).toHaveLength(0);
});

test('a respawn far away starts a new wake instead of drawing a streak across the map', () => {
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
  const local = createPlayer({
    id: 'jumper',
    name: 'Jumper',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  const context = {
    builder: new SceneBuilder(),
    frame: new SceneFrame({ meshes: 64, rocks: 16, floorLines: 4096, lines: 64, particles: 600 }),
  };
  const contourSpeed = SHIP.MAX_VELOCITY * (1 + TERRAIN.CONTOUR_SPEED_BONUS);
  let time = fly(local, [local], contourSpeed, 10, 0, context);
  local.ship.position.x += 900;
  time = fly(local, [local], contourSpeed, 2, time, context);
  for (const row of wakes(context.frame, CREW_LOOK.local.identity)) {
    expect(Math.hypot(row.bx - row.ax, row.by - row.ay)).toBeLessThan(STREAMLINE.breakDistance);
  }
});
