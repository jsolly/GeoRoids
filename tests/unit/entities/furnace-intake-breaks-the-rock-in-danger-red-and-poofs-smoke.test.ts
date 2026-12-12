import { afterEach, expect, test, vi } from 'vitest';
import { PALETTE } from '../../../src/constants';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { Roid, RoidBelt } from '../../../src/entities/roid/Roid';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { drawGame, presentRockBreak, resetWorldScene } from '../../../src/rendering/canvas';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { PARTICLE_KIND } from '../../../src/rendering/scene/particles';
import { SceneBuilder } from '../../../src/rendering/scene/sceneBuilder';
import type { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { asteroidRow } from '../../support/asteroid-row';
import { buildTestScene, type ParticleRow, particleRows, rockRows } from '../../support/sceneRows';
import { TestPath2D } from '../../support/TestPath2D';
import { setWindowViewport } from '../../support/viewport';

// Ported from the retired outline painter: a furnace intake is now a burst of scene
// particles, danger-red sparks and a rising smoke poof, with no shot ring or flash.

let restoreViewport = () => {};

afterEach(() => {
  resetWorldScene();
  canvasManager.destroy();
  document.querySelector('#gameCanvas')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreViewport();
});

function observer() {
  return createPlayer({
    id: 'observer',
    name: 'Observer',
    type: 'remote',
    position: { x: 20, y: 30 },
  });
}

function consumedRock() {
  const rock = new Roid(asteroidRow({ x: 100, y: 60 }, 14, 'furnace-consumed'));
  rock.offsets = [1, 1, 1, 1];
  return rock;
}

const danger = hexToRgb(PALETTE.DANGER).map((channel) => Math.fround(channel));

function expectFurnacePoof(burst: readonly ParticleRow[]) {
  const sparks = burst.filter((p) => p.kind === PARTICLE_KIND.spark);
  const smoke = burst.filter((p) => p.kind === PARTICLE_KIND.smoke);
  expect(sparks.length).toBeGreaterThan(0);
  expect(sparks.every((p) => p.x === 100 && p.y === 60)).toBe(true);
  expect(sparks.map((p) => p.color)).toEqual(sparks.map(() => danger));
  expect(smoke).toHaveLength(14);
  // The poof rises: every wisp leaves with an upward (negative y) push on average.
  const meanRise = smoke.reduce((sum, p) => sum + p.vy, 0) / smoke.length;
  expect(meanRise).toBeLessThan(0);
  // No shot ring or flash: a furnace swallows the rock rather than blasting it.
  expect(
    burst.filter((p) => p.kind === PARTICLE_KIND.ring || p.kind === PARTICLE_KIND.flash)
  ).toEqual([]);
}

test('furnace intake breaks the rock in danger-red with a rising smoke poof instead of a shot ring', () => {
  const builder = new SceneBuilder();
  builder.queueRockBreak(consumedRock(), true);
  const { frame } = buildTestScene(observer(), { builder, time: 2 });
  expect(rockRows(frame)).toEqual([]);
  expectFurnacePoof(particleRows(frame));
});

test('the playfield still presents a furnace poof after the last rock leaves the belt', () => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
  vi.stubGlobal('Path2D', TestPath2D);
  vi.spyOn(performance, 'now').mockReturnValue(2000);
  restoreViewport = setWindowViewport(800, 600);
  const canvas = document.createElement('canvas');
  canvas.id = 'gameCanvas';
  document.body.append(canvas);
  canvasManager.initialize(canvas);
  const begin = vi.spyOn(canvasManager, 'beginScene');
  const pilot = observer();
  presentRockBreak(consumedRock(), true);

  drawGame(pilot, new RoidBelt(), [pilot]);

  const frame = begin.mock.results.at(-1)?.value as SceneFrame | null | undefined;
  if (!frame) {
    throw new Error('The playfield opened no scene frame');
  }
  expect(rockRows(frame)).toEqual([]);
  expectFurnacePoof(particleRows(frame));
});

test('the scene hides an unlit glow crystal and draws its charged body beside ordinary rock', () => {
  const pilot = observer();
  const ordinary = new Roid(asteroidRow({ x: 100, y: 60 }, 14, 'visible-control'));
  const crystal = new Roid(asteroidRow({ x: 200, y: 90 }, 14, 'glow-visibility'));
  crystal.glowtoy = { charge: 0, cachePosition: { x: 220, y: 90 }, cacheRevealed: true };
  const positions = (rocks: Roid[]) =>
    rockRows(buildTestScene(pilot, { roids: rocks }).frame).map((row) => [row.x, row.y]);
  expect(positions([ordinary])).toEqual([[100, 60]]);
  expect(positions([ordinary, crystal])).toEqual([[100, 60]]);
  crystal.glowtoy.charge = 0.8;
  expect(positions([ordinary, crystal])).toEqual([
    [100, 60],
    [200, 90],
  ]);
});
