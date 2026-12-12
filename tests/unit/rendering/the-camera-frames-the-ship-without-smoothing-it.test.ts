import { beforeAll, expect, test } from 'vitest';
import { SHIP } from '../../../shared/constants/gameplay';
import { ensureTerrain } from '../../../shared/terrainField';
import { Player } from '../../../src/entities/player/Player';
import { CAMERA_TUNING, PresentationCamera } from '../../../src/rendering/camera';
import { buildTestScene, meshRows } from '../../support/sceneRows';

const WIDTH = 390;
const HEIGHT = 844;

beforeAll(() => {
  ensureTerrain();
});

function target(x: number, y: number, vx = 0, vy = 0) {
  return { x, y, vx, vy, cruiseSpeed: SHIP.MAX_VELOCITY };
}

/** Where the ship lands on screen, relative to the screen centre, in CSS pixels. */
function shipOnScreen(camera: PresentationCamera, x: number, y: number) {
  const frame = camera.frame();
  return { x: (x - frame.centerX) * frame.zoom, y: (y - frame.centerY) * frame.zoom };
}

test('the local ship mesh is drawn at its exact simulated pose whatever the camera does', () => {
  const pilot = new Player({ id: 'pose', name: 'Vega', type: 'local' });
  pilot.ship.health = 100;
  pilot.ship.position = { x: 1234.5, y: -987.25 };
  pilot.ship.angle = 0.83;
  const camera = new PresentationCamera();
  camera.snapTo(target(0, 0));
  camera.shake(20, 400, 1, 0);
  // The camera lags far behind; the ship row must not inherit any of that lag.
  const view = camera.update(
    target(pilot.ship.position.x, pilot.ship.position.y, 1, 0),
    16,
    WIDTH,
    HEIGHT,
    1
  );
  const { frame } = buildTestScene(pilot, { width: WIDTH, height: HEIGHT });
  const [row] = meshRows(frame);
  expect(row?.x).toBe(pilot.ship.position.x);
  expect(row?.y).toBe(pilot.ship.position.y);
  // Instance rows are float32: the pose is exact to that precision, never smoothed.
  expect(row?.angle).toBe(Math.fround(-pilot.ship.angle));
  expect(view.centerX).not.toBe(pilot.ship.position.x);
});

test('the ship stays inside the central 30% of the screen through lead, lag and shake', () => {
  const camera = new PresentationCamera();
  camera.snapTo(target(0, 0));
  let x = 0;
  const speed = SHIP.MAX_VELOCITY * 40;
  for (let frame = 0; frame < 240; frame++) {
    x += speed;
    if (frame % 30 === 0) {
      camera.shake(30, 300, 0, 1);
    }
    camera.update(target(x, 0, SHIP.MAX_VELOCITY, 0), 16.7, WIDTH, HEIGHT, 1);
    const onScreen = shipOnScreen(camera, x, 0);
    expect(Math.abs(onScreen.x)).toBeLessThanOrEqual(WIDTH * CAMERA_TUNING.centralBox + 1e-6);
    expect(Math.abs(onScreen.y)).toBeLessThanOrEqual(HEIGHT * CAMERA_TUNING.centralBox + 1e-6);
  }
});

test('cruising leads the view along the flight path', () => {
  const camera = new PresentationCamera();
  camera.snapTo(target(0, 0));
  for (let frame = 0; frame < 120; frame++) {
    camera.update(target(0, 0, SHIP.MAX_VELOCITY, 0), 16.7, WIDTH, HEIGHT, 1);
  }
  // The view centre moves ahead of the ship, so the ship sits behind centre.
  expect(camera.frame().centerX).toBeGreaterThan(10);
  expect(camera.shipScreenOffset().x).toBeLessThan(-10);
});

test('reduced motion turns off shake, speed zoom pulses and hit-stop', () => {
  const camera = new PresentationCamera();
  camera.setMotionAllowed(false);
  camera.snapTo(target(0, 0));
  camera.shake(30, 500, 1, 0);
  camera.hitStop(200);
  camera.slowEffects(400);
  const before = camera.frame().effectsTime;
  for (let frame = 0; frame < 30; frame++) {
    camera.update(target(0, 0, SHIP.MAX_VELOCITY, 0), 16, WIDTH, HEIGHT, 1);
  }
  const frame = camera.frame();
  expect(frame.zoom).toBe(1);
  // Effects keep real time: no hold and no slow motion.
  expect(frame.effectsTime - before).toBeCloseTo((30 * 16) / 1000, 6);
  // No shake: the lead alone moves the view, and only along the flight path.
  expect(frame.centerY).toBe(0);
});

test('with motion allowed, a shake moves the view and hit-stop holds the effects clock', () => {
  const camera = new PresentationCamera();
  camera.snapTo(target(0, 0));
  camera.update(target(0, 0), 16, WIDTH, HEIGHT, 1);
  camera.shake(20, 400, 0, 1);
  camera.hitStop(100);
  const held = camera.frame().effectsTime;
  let moved = 0;
  for (let frame = 0; frame < 5; frame++) {
    camera.update(target(0, 0), 16, WIDTH, HEIGHT, 1);
    moved = Math.max(moved, Math.abs(camera.frame().centerY));
  }
  expect(moved).toBeGreaterThan(1);
  expect(camera.frame().effectsTime).toBe(held);
});

test('turning motion off mid-shake stops it at once', () => {
  const camera = new PresentationCamera();
  camera.snapTo(target(0, 0));
  camera.shake(25, 1000, 1, 0);
  camera.update(target(0, 0), 16, WIDTH, HEIGHT, 1);
  camera.setMotionAllowed(false);
  camera.update(target(0, 0), 16, WIDTH, HEIGHT, 1);
  expect(camera.frame().centerX).toBeCloseTo(0, 6);
  expect(camera.frame().centerY).toBeCloseTo(0, 6);
});
