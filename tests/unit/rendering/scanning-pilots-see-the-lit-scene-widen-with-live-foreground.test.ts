import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { RoidBelt } from '../../../src/entities/roid/Roid';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import type { ContourLevel } from '../../../src/physics/terrain/contours';
import * as terrain from '../../../src/physics/terrain/terrainSession';
import { drawGame } from '../../../src/rendering/canvas';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { setWindowViewport } from '../../support/viewport';

// A wide Mineral Scan widens the one lit scene rather than blitting a cached
// rear, and the foreground stays live.
const levels: ContourLevel[] = [
  { index: 0, height: 0, segments: [{ ax: -90, ay: 40, bx: -30, by: 70 }] },
  { index: 1, height: 1, segments: [{ ax: 900, ay: 0, bx: 960, by: 20 }] },
];
let restoreViewport = () => {};

beforeEach(() => {
  restoreViewport = setWindowViewport(800, 600);
  const canvas = document.createElement('canvas');
  canvas.id = 'gameCanvas';
  document.querySelector('#gameCanvas')?.remove();
  document.body.append(canvas);
});

afterEach(() => {
  canvasManager.destroy();
  document.querySelector('#gameCanvas')?.remove();
  restoreViewport();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

function scanningPilot() {
  const network = ConnectionManager.getInstance();
  const players = PlayerManager.getInstance({
    networkPort: network,
    combatNetwork: network.combatNetwork,
  });
  const pilot = players.createLocalPlayer('scout');
  pilot.id = 'scan-pilot';
  pilot.ship.abilityActiveFrames = 120;
  pilot.ship.position = { x: 0, y: 0 };
  return pilot;
}

test('a wide scan widens the lit scene while firing, the ship and the HUD stay live every frame', () => {
  const contours = vi.spyOn(terrain, 'getTerrainContours').mockReturnValue(levels);
  const pilot = scanningPilot();
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
  const hud = vi.spyOn(canvasManager.requireContext(), 'fillText');
  const now = vi.spyOn(performance, 'now');
  const belt = new RoidBelt();
  for (let tick = 0; tick < 20; tick++) {
    now.mockReturnValue(tick * 100);
    drawGame(pilot, belt, [pilot]);
  }
  const diagnostics = canvasManager.readWorldDiagnostics();
  expect(diagnostics?.backend).toBe('canvas2d');
  // The camera eased out to the scan view; the ship's own pose is untouched.
  expect(canvasManager.readInputScale()).toBeLessThan(1);
  expect(pilot.ship.position).toEqual({ x: 0, y: 0 });
  // Contours were requested for the widened view, never the whole world.
  const radius = contours.mock.calls.at(-1)?.[1] ?? Number.POSITIVE_INFINITY;
  expect(radius).toBeGreaterThan(500);
  expect(radius).toBeLessThan(20_000);
  expect(hud.mock.calls.filter(([text]) => String(text).startsWith('Settlement '))).toHaveLength(
    20
  );
});

test('returning to flight restores the flight scale', () => {
  vi.spyOn(terrain, 'getTerrainContours').mockReturnValue(levels);
  const pilot = scanningPilot();
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
  const now = vi.spyOn(performance, 'now');
  const belt = new RoidBelt();
  now.mockReturnValue(0);
  drawGame(pilot, belt, [pilot]);
  pilot.ship.abilityActiveFrames = 0;
  for (let tick = 1; tick <= 40; tick++) {
    now.mockReturnValue(tick * 100);
    drawGame(pilot, belt, [pilot]);
  }
  expect(canvasManager.isFlightView()).toBe(true);
  expect(canvasManager.readInputScale()).toBeCloseTo(1, 6);
  expect(canvasManager.getViewportSize()).toEqual({ width: 800, height: 600 });
});
