import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { haulerUtilityOf } from '../../../shared/shipUtilities';
import { GameController } from '../../../src/core/gameController';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { controlSources } from '../../../src/input/controlSources';
import { SHIP_LONG_PRESS_MS, SHIP_LONG_PRESS_SLOP_PX } from '../../../src/input/touchControls';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { createGameRuntime, type GameRuntime } from '../../../src/runtime/gameRuntime';
import { getOpenGameOverlay, openGameOverlay } from '../../../src/runtime/overlayState';
import type { GamePresentation } from '../../../src/runtime/uiTypes';

// Logging transport is external to the overlay and input owners under test.
vi.mock('../../../src/utils/logForwarder', () => ({
  startClientLogForwarder: vi.fn(),
  stopClientLogForwarder: vi.fn(),
  forwardLogToServer: vi.fn(),
}));

let runtime: GameRuntime | undefined;
let scope: AbortController;
let views: GamePresentation[];
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;
const PHONE = { width: 390, height: 844 };
const ship = { x: PHONE.width / 2, y: PHONE.height / 2 };

function canvas(id: string): HTMLCanvasElement {
  const element = document.querySelector(`#${id}`);
  if (!(element instanceof HTMLCanvasElement)) {
    throw new Error(`Missing canvas ${id}`);
  }
  return element;
}

function finger(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  at: { x: number; y: number },
  pointerId = 7
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: at.x,
    clientY: at.y,
  });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    pointerType: { value: 'touch' },
    timeStamp: { value: performance.now() },
  });
  canvas('gameCanvas').dispatchEvent(event);
}

async function join(viewport: { width: number; height: number }): Promise<void> {
  vi.stubGlobal('innerWidth', viewport.width);
  vi.stubGlobal('innerHeight', viewport.height);
  document.body.innerHTML =
    '<main id="gameWrapper"><div id="gameArea"><canvas id="gameCanvas"></canvas><canvas id="spawn-fly-in"></canvas></div><canvas id="title-terrain"></canvas></main>';
  vi.spyOn(canvas('gameCanvas'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, viewport.width, viewport.height)
  );
  scope = new AbortController();
  runtime = createGameRuntime(
    {
      canvas: canvas('gameCanvas'),
      titleCanvas: canvas('title-terrain'),
      spawnCanvas: canvas('spawn-fly-in'),
      placeChrome: vi.fn(),
    },
    scope.signal
  );
  views = [];
  const joined = Promise.withResolvers<void>();
  runtime.subscribe((view) => {
    views.push(view);
    document.body.classList.toggle('in-play', view.inPlay);
    if (view.inPlay && !view.joining) {
      joined.resolve();
    }
  });
  runtime.commands.selectShip('hauler');
  runtime.commands.join('Tool Pilot');
  await joined.promise;
  expect(GameController.getInstance().getIsGameRunning()).toBe(true);
}

function localShip() {
  const player = PlayerManager.getInstance().getLocalPlayer();
  if (!player) {
    throw new Error('Missing joined pilot');
  }
  return player.ship;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem('soundOn', 'false');
  localStorage.setItem('musicOn', 'false');
  frames.clear();
  nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const network = ConnectionManager.getInstance();
  vi.spyOn(network, 'connect').mockResolvedValue();
  vi.spyOn(network, 'joinAndWaitForWorld').mockResolvedValue(true);
  vi.spyOn(network, 'getAllPlayers').mockReturnValue([]);
});

afterEach(() => {
  runtime?.dispose();
  runtime = undefined;
  scope.abort();
  expect(frames.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  document.body.classList.remove('in-play', 'touch-play', 'debug-on');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('a phone pilot holds a finger on the ship to open the tool picker, and picking a tool equips it', async () => {
  await join(PHONE);
  const hull = localShip();
  hull.equipment = ['resource_tap'];

  finger('pointerdown', { x: ship.x + 4, y: ship.y - 3 });
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS - 1);
  expect(getOpenGameOverlay()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(getOpenGameOverlay()).toBe('ship-tools');
  expect(controlSources.pointerHeading).toBeNull();
  expect(hull.movementLocked).toBe(true);
  expect(views.at(-1)?.shipTools).toEqual({
    kitName: 'Hauler',
    tools: [
      expect.objectContaining({
        id: 'tow_cable',
        owned: true,
        available: true,
        selected: true,
      }),
      expect.objectContaining({ id: 'resource_tap', owned: true, available: true }),
      expect.objectContaining({ id: 'boost_coupling', owned: false, available: false }),
    ],
  });
  // Lifting the held finger is neither a steer nor a flick.
  finger('pointerup', { x: ship.x + 4, y: ship.y - 3 });
  expect(getOpenGameOverlay()).toBe('ship-tools');

  runtime?.commands.equipShipTool('boost_coupling');
  expect(haulerUtilityOf(hull)).toBe('tow_cable');
  expect(getOpenGameOverlay()).toBeNull();

  finger('pointerdown', { x: ship.x, y: ship.y });
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS);
  runtime?.commands.equipShipTool('resource_tap');
  expect(haulerUtilityOf(hull)).toBe('resource_tap');
  expect(getOpenGameOverlay()).toBeNull();
  expect(views.at(-1)?.overlay).toBeNull();
  expect(hull.movementLocked).toBe(false);
});

test('a short tap, a drag or a press away from the ship still steers and never opens the picker', async () => {
  await join(PHONE);
  // Tap beside the ship: it steers toward the finger.
  finger('pointerdown', { x: ship.x + 150, y: ship.y });
  expect(controlSources.pointerHeading).toBeCloseTo(0);
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS * 2);
  finger('pointerup', { x: ship.x + 150, y: ship.y });
  expect(getOpenGameOverlay()).toBeNull();

  // A quick tap on the ship releases before the hold time.
  finger('pointerdown', { x: ship.x, y: ship.y });
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS - 100);
  finger('pointerup', { x: ship.x, y: ship.y });
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS);
  expect(getOpenGameOverlay()).toBeNull();

  // A finger that lands on the ship and drags away is steering.
  finger('pointerdown', { x: ship.x, y: ship.y });
  finger('pointermove', { x: ship.x, y: ship.y + SHIP_LONG_PRESS_SLOP_PX + 90 });
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS * 2);
  expect(getOpenGameOverlay()).toBeNull();
  expect(controlSources.pointerHeading).toBeCloseTo(-Math.PI / 2);
  finger('pointerup', { x: ship.x, y: ship.y + SHIP_LONG_PRESS_SLOP_PX + 90 });

  // An overlay already open cancels a pending hold.
  finger('pointerdown', { x: ship.x, y: ship.y });
  openGameOverlay('universe-map');
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS);
  expect(getOpenGameOverlay()).toBe('universe-map');
});

test('desktop never opens the tool picker, even for a held touch on the ship', async () => {
  await join({ width: 1280, height: 800 });
  finger('pointerdown', { x: 640, y: 400 });
  vi.advanceTimersByTime(SHIP_LONG_PRESS_MS * 2);
  finger('pointerup', { x: 640, y: 400 });
  expect(getOpenGameOverlay()).toBeNull();
  expect(views.at(-1)?.shipTools).toBeNull();
});
