import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { EventLoop } from '../../../../src/core/eventLoop';
import { GameController } from '../../../../src/core/gameController';
import { GameStateManager } from '../../../../src/core/services/GameStateManager';
import { InputManager } from '../../../../src/core/services/InputManager';
import { PlayerManager } from '../../../../src/entities/player/PlayerManager';
import { controlSources } from '../../../../src/input/controlSources';
import { getPressedKeysForPlayer } from '../../../../src/input/keybindings';
import { ConnectionManager } from '../../../../src/network/services/ConnectionManager';
import { canvasManager } from '../../../../src/rendering/canvasSurface';

let eventLoop: EventLoop | undefined;

beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

afterEach(() => {
  eventLoop?.dispose();
  eventLoop = undefined;
  canvasManager.destroy();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'requestAnimationFrame');
});

test('hiding a pilot with held movement releases the controls and resumes without stale steps', () => {
  const player = PlayerManager.getInstance().createLocalPlayer();
  GameStateManager.getInstance().setIsGameRunning(true);
  const inputCanvas = document.querySelector<HTMLCanvasElement>('#gameCanvas');
  if (!inputCanvas) {
    throw new Error('Input fixture requires its canvas');
  }
  InputManager.getInstance().initializeListeners(inputCanvas);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'KeyS', bubbles: true }));
  document.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'ArrowLeft', bubbles: true }));
  expect(player.ship.thrusting).toBe(false);
  expect(player.ship.angularVelocity).not.toBe(0);
  controlSources.pointerHeading = 1;
  const visible = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const frames: FrameRequestCallback[] = [];
  Object.defineProperty(window, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    },
  });
  const controller = GameController.getInstance();
  const updates = vi.spyOn(controller, 'updateGame').mockImplementation(() => undefined);
  vi.spyOn(controller, 'renderGame').mockImplementation(() => undefined);
  vi.spyOn(ConnectionManager.getInstance(), 'isConnected', 'get').mockReturnValue(false);
  eventLoop = new EventLoop(controller, {
    window,
    document,
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
    cancelAnimationFrame: (id) => window.cancelAnimationFrame(id),
    now: () => performance.now(),
    reportFailure: (error) => {
      throw error;
    },
  });
  window.dispatchEvent(new Event('gameStart'));
  const initial = performance.now();
  frames.shift()?.(initial);
  visible.mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  // The held brake and turn are released; automatic thrust resumes as the world keeps moving.
  expect(player.ship.thrusting).toBe(true);
  expect(player.ship.angularVelocity).toBe(0);
  expect(getPressedKeysForPlayer(player).size).toBe(0);
  expect(controlSources.pointerHeading).toBeNull();
  frames.shift()?.(initial + 60_000);
  expect(updates).toHaveBeenCalledTimes(1);
  visible.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  frames.shift()?.(initial + 60_017);
  expect(updates).toHaveBeenLastCalledWith(0);
});
