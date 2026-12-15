import { afterEach, expect, test, vi } from 'vitest';
import { playHullDamage } from '../../../src/audio/worldSounds';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { RoidBelt } from '../../../src/entities/roid/Roid';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { drawGame, resetWorldScene } from '../../../src/rendering/canvas';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import type { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { TestPath2D } from '../../support/TestPath2D';
import { setWindowViewport } from '../../support/viewport';

// Observe the hull crunch without opening audio: it must leave with the flash.
vi.mock('../../../src/audio/worldSounds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/audio/worldSounds')>()),
  playHullDamage: vi.fn(),
}));

let restoreViewport = () => {};

afterEach(() => {
  vi.mocked(playHullDamage).mockClear();
  resetWorldScene();
  canvasManager.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreViewport();
});

function flight() {
  vi.stubGlobal('Path2D', TestPath2D);
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
  restoreViewport = setWindowViewport(800, 600);
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
  resetWorldScene();
  const pilot = createPlayer({
    id: 'hit-pilot',
    name: 'Hit',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  let frame: SceneFrame | null = null;
  const begin = canvasManager.beginScene.bind(canvasManager);
  vi.spyOn(canvasManager, 'beginScene').mockImplementation((target, now) => {
    frame = begin(target, now);
    return frame;
  });
  const clock = vi.spyOn(performance, 'now');
  const draw = (nowMs: number) => {
    clock.mockReturnValue(nowMs);
    drawGame(pilot, new RoidBelt(), [pilot]);
    if (!frame) {
      throw new Error('The world scene did not begin');
    }
    return frame.damagePulse;
  };
  return { pilot, draw, ctx: canvasManager.requireContext() };
}

test('a pilot who takes a hit sees the screen edge flash red and hears the hull crunch on that frame, then the flash fades within half a second', () => {
  const { pilot, draw } = flight();
  expect(draw(1000)).toBe(0);
  expect(playHullDamage).not.toHaveBeenCalled();
  pilot.ship.health -= 20;
  const flash = draw(1016);
  expect(flash).toBeGreaterThan(0.5);
  expect(playHullDamage).toHaveBeenCalledTimes(1);
  expect(playHullDamage).toHaveBeenCalledWith(pilot.ship.health / pilot.ship.maxHealth);
  const fading = draw(1200);
  expect(fading).toBeGreaterThan(0);
  expect(fading).toBeLessThan(flash);
  expect(draw(1500)).toBe(0);
  // One hit, one crunch: later frames of the same flash stay quiet.
  expect(playHullDamage).toHaveBeenCalledTimes(1);
});

test('the heading caret rides on the ship where the camera frames it, not at the screen centre', () => {
  const { pilot, draw, ctx } = flight();
  draw(1000);
  pilot.ship.velocity = { x: 9, y: 0 };
  // The caret is the only 7 px dark under-stroke: record where its origin sits.
  const carets: Array<[number, number]> = [];
  const stroke = ctx.stroke.bind(ctx);
  vi.spyOn(ctx, 'stroke').mockImplementation((...args: [Path2D?]) => {
    if (ctx.lineWidth === 7) {
      const matrix = ctx.getTransform();
      carets.push([matrix.e, matrix.f]);
    }
    stroke(...(args as []));
  });
  // Fly fast for a while so the camera leads the ship off centre.
  for (let step = 1; step <= 40; step++) {
    pilot.ship.position = { x: step * 9, y: 0 };
    carets.length = 0;
    draw(1000 + step * 16);
  }
  // Where steering input reads the ship: the screen centre plus the camera's framing offset.
  const offset = canvasManager.shipScreenOffset();
  expect(Math.abs(offset.x)).toBeGreaterThan(1);
  expect(carets).toHaveLength(1);
  expect(carets[0]?.[0]).toBeCloseTo(400 + offset.x, 3);
  expect(carets[0]?.[1]).toBeCloseTo(300 + offset.y, 3);
});
