import { afterEach, expect, test, vi } from 'vitest';
import { setMotionPreference } from '../../../src/constants/user-preferences';
import { Player } from '../../../src/entities/player/Player';
import { MESH_VERTEX } from '../../../src/rendering/gl/glShaders';
import { PLACEMENT_GLSL } from '../../../src/rendering/scene/meshPlacement';
import { HULL_ASSEMBLY } from '../../../src/rendering/scene/sceneBuilder';
import { buildTestScene } from '../../support/sceneRows';
import { drawnReach, twinFacetCorners } from '../../support/twinFacets';

afterEach(() => {
  setMotionPreference(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function deployingPilot(): Player {
  const pilot = new Player({ id: 'deploying', name: 'Pilot', type: 'local', kitId: 'scout' });
  pilot.ship.health = 100;
  pilot.ship.exploding = false;
  pilot.ship.hullAssemblyStartedAt = 100;
  return pilot;
}

/** The lit hull's assembly spread and how far its painted facets reach. */
function deployment(pilot: Player, nowMs: number): { spread: number; reach: number } {
  const { frame } = buildTestScene(pilot, { nowMs });
  const spread = frame.meshes[17] as number;
  expect(frame.meshCount).toBeGreaterThan(0);
  const { reach } = drawnReach(twinFacetCorners(frame), pilot.ship.position, pilot.ship.r * 4);
  return { spread, reach };
}

test('deployment facets of the lit hull converge and finish without touching flight state', () => {
  const pilot = deployingPilot();
  const start = { ...pilot.ship.position };
  const early = deployment(pilot, 100);
  const late = deployment(pilot, 100 + HULL_ASSEMBLY.durationMs - 10);
  const done = deployment(pilot, 100 + HULL_ASSEMBLY.durationMs);
  expect(early.spread).toBeCloseTo(HULL_ASSEMBLY.spread, 6);
  expect(late.spread).toBeGreaterThan(0);
  expect(late.spread).toBeLessThan(early.spread / 100);
  expect(done.spread).toBe(0);
  // Facets start well outside the hull and land exactly on it.
  expect(early.reach).toBeGreaterThan(pilot.ship.r * 2.5);
  expect(early.reach).toBeGreaterThan(late.reach + 15);
  expect(Math.abs(done.reach - pilot.ship.r)).toBeLessThan(1e-3);
  expect(pilot.ship.position).toEqual(start);
  // WebGL2 spreads the same facets with the shared assembly step, from the row's spread slot.
  expect(MESH_VERTEX).toContain(PLACEMENT_GLSL);
  expect(MESH_VERTEX).toContain(
    'local = assembleVertex(local, reach > 1e-4 ? middle / reach : vec2(0.0), i_e.y);'
  );
});

test('Motion off or an operating-system reduced-motion request shows the finished hull at once', () => {
  const pilot = deployingPilot();
  setMotionPreference(false);
  expect(deployment(pilot, 100).spread).toBe(0);
  setMotionPreference(true);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const reduced = deployment(pilot, 100);
  expect(reduced.spread).toBe(0);
  expect(Math.abs(reduced.reach - pilot.ship.r)).toBeLessThan(1e-3);
});

test('accepted respawn starts assembly once and healthy snapshot repeats do not restart it', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(100);
  const player = new Player({
    id: 'pilot',
    name: 'Pilot',
    type: 'remote',
  });
  player.updateFromServer(
    { position: { x: 0, y: 0 }, health: 100, spawnProtectionTimer: 120 },
    { tick: 1, renderTick: 0 }
  );
  expect(player.ship.hullAssemblyStartedAt).toBe(100);
  now.mockReturnValue(300);
  player.updateFromServer(
    { position: { x: 0, y: 0 }, health: 100, spawnProtectionTimer: 100 },
    { tick: 2, renderTick: 0 }
  );
  expect(player.ship.hullAssemblyStartedAt).toBe(100);
  player.updateFromServer({ health: 0, exploding: true });
  now.mockReturnValue(1000);
  player.updateFromServer(
    {
      position: { x: 180, y: 0 },
      health: 100,
      exploding: false,
      respawnTimer: 0,
      spawnProtectionTimer: 120,
    },
    { tick: 3, renderTick: 0 }
  );
  expect(player.ship.hullAssemblyStartedAt).toBe(1000);
});
