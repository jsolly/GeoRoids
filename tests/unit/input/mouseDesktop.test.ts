import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { SHIP } from '../../../shared/constants/gameplay';
import { contourLockVelocity } from '../../../shared/contourLock';
import { ensureTerrain } from '../../../shared/terrainField';
import { LOCAL_STORAGE_KEYS } from '../../../src/constants/user-preferences';
import { Player } from '../../../src/entities/player/Player';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { controlSources, resetControlSources } from '../../../src/input/controlSources';
import {
  keyDown,
  reconcilePlayerInput,
  togglePlayerContourLock,
} from '../../../src/input/keybindings';
import {
  handleCanvasPointerDown,
  handleCanvasPointerLeave,
  handleCanvasPointerMove,
  handleCanvasPointerUp,
  handleCanvasWheel,
  preventContextMenu,
  resetDesktopMouse,
} from '../../../src/input/mouse';
import {
  activateObjectMenuAction,
  dismissObjectMenu,
  disposeTouchControls,
  initializeTouchControls,
  readActionControls,
  tickTouchControls,
} from '../../../src/input/touchControls';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { closeGameOverlay, openGameOverlay } from '../../../src/runtime/overlayState';

let player: Player;
let testCanvas: HTMLCanvasElement;

function mousePointer(
  type: string,
  options: {
    button?: number;
    clientX?: number;
    clientY?: number;
    pointerId?: number;
    pointerType?: string;
    timeStamp?: number;
    firesTouchEvents?: boolean;
  } = {}
): PointerEvent {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: options.button ?? 0,
    clientX: options.clientX ?? 400,
    clientY: options.clientY ?? 300,
  });
  Object.defineProperties(ev, {
    pointerId: { value: options.pointerId ?? 1 },
    pointerType: { value: options.pointerType ?? 'mouse' },
    timeStamp: { value: options.timeStamp ?? 100 },
  });
  if (options.firesTouchEvents === true) {
    Object.defineProperty(ev, 'sourceCapabilities', {
      value: { firesTouchEvents: true },
    });
  }
  return ev as PointerEvent;
}

beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

beforeEach(() => {
  resetControlSources();
  resetDesktopMouse();
  localStorage.setItem(LOCAL_STORAGE_KEYS.soundOn, 'true');
  vi.stubGlobal('innerWidth', 1200);
  vi.stubGlobal('innerHeight', 800);
  testCanvas = document.createElement('canvas');
  testCanvas.setPointerCapture = vi.fn();
  testCanvas.hasPointerCapture = () => false;
  testCanvas.releasePointerCapture = vi.fn();
  document.body.appendChild(testCanvas);
  canvasManager.initialize(testCanvas);
  vi.spyOn(testCanvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
  vi.spyOn(canvasManager, 'getViewportSize').mockReturnValue({ width: 800, height: 600 });
  vi.spyOn(canvasManager, 'readInputScale').mockReturnValue(1);
  player = new Player({
    id: 'mouse-desktop',
    name: 'Desk',
    type: 'local',
  });
  player.ship.position = { x: 2_000, y: 0 };
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  initializeTouchControls({
    canvas: testCanvas,
    readInPlay: () => true,
    readTouchMode: () => false,
    onActionState: () => {},
  });
  reconcilePlayerInput(player);
});

afterEach(() => {
  closeGameOverlay('inventory');
  dismissObjectMenu();
  disposeTouchControls();
  resetDesktopMouse();
  canvasManager.destroy();
  testCanvas.remove();
  vi.unstubAllGlobals();
  resetControlSources();
  vi.restoreAllMocks();
});

test('passive mouse movement tracks cursor without spinning the ship or breaking cargo hover', () => {
  player.ship.position = { x: 0, y: 0 };
  player.cargo = 100;
  reconcilePlayerInput(player);
  expect(player.ship.cargoHover).toBe(true);
  const startAngle = player.ship.angle;

  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 650, clientY: 300 }), player);
  expect(controlSources.cursorClientPos).toEqual({ x: 650, y: 300 });
  expect(controlSources.pointerHeading).toBeNull();
  for (let frame = 0; frame < 10; frame++) {
    reconcilePlayerInput(player);
    player.ship.update();
  }
  expect(player.ship.angle).toBeCloseTo(startAngle);
  expect(player.ship.cargoHover).toBe(true);

  handleCanvasPointerLeave();
  expect(controlSources.cursorClientPos).toBeNull();
});

test('left click orders hands-free travel to the clicked world point without firing', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 520, clientY: 300, timeStamp: 10 }),
    player
  );
  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 523, clientY: 302, timeStamp: 90 }),
    player
  );
  expect(shoot).not.toHaveBeenCalled();
  expect(player.ship.navigation?.destination).toEqual({ x: 2123, y: 2 });
});

test('left drag cancels travel and rotates the ship in place toward the cursor', () => {
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 600, clientY: 300, timeStamp: 10 }),
    player
  );
  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 600, clientY: 300, timeStamp: 60 }),
    player
  );
  expect(player.ship.navigation).not.toBeNull();

  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 400, clientY: 300, timeStamp: 100 }),
    player
  );
  handleCanvasPointerMove(
    mousePointer('pointermove', { button: 0, clientX: 500, clientY: 300, timeStamp: 140 }),
    player
  );
  expect(player.ship.navigation).toBeNull();
  for (let frame = 0; frame < 20; frame++) {
    reconcilePlayerInput(player);
    player.ship.update();
  }
  expect(Math.abs(player.ship.angle)).toBeLessThan(1e-6);

  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 500, clientY: 300, timeStamp: 200 }),
    player
  );
  expect(controlSources.pointerHeading).toBeNull();
  expect(player.ship.navigation).toBeNull();
  expect(player.ship.angularVelocity).toBe(0);
});

test('right click opens the object action menu and a left click outside dismisses it without flying', () => {
  player.ship.position = { x: 250, y: 0 };
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 2, clientX: 150, clientY: 300 }),
    player
  );
  const menu = readActionControls(player).menu;
  expect(menu?.target.id).toBe('town-square');
  expect(menu?.actions.map((a) => a.action)).toContain('enter');

  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 600, clientY: 300 }),
    player
  );
  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 600, clientY: 300 }),
    player
  );
  expect(readActionControls(player).menu).toBeNull();
  expect(player.ship.navigation).toBeNull();
});

test.each(['dead', 'exploding', 'schematic'])(
  'right click cannot open object actions while the pilot is %s',
  (state) => {
    if (state === 'dead') {
      player.ship.health = 0;
    }
    if (state === 'exploding') {
      player.ship.exploding = true;
    }
    if (state === 'schematic') {
      openGameOverlay('inventory');
    }
    handleCanvasPointerDown(mousePointer('pointerdown', { button: 2 }), player);
    expect(readActionControls(player).menu).toBeNull();
  }
);

test('synthetic touch-mouse and touch pointer events do not trigger desktop bindings', () => {
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 2, firesTouchEvents: true }),
    player
  );
  expect(readActionControls(player).menu).toBeNull();

  handleCanvasPointerDown(mousePointer('pointerdown', { button: 0, pointerType: 'touch' }), player);
  handleCanvasPointerUp(mousePointer('pointerup', { button: 0, pointerType: 'touch' }), player);
  expect(player.ship.navigation).toBeNull();
});

test('left-drag flick while Contour Locked hops in the flick direction without breaking lock', () => {
  player.ship.contourLock = { height: 0.1, direction: 1 };
  const hop = vi.spyOn(player.ship, 'hopContour').mockReturnValue(true);

  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 400, clientY: 300, timeStamp: 100 }),
    player
  );
  handleCanvasPointerMove(
    mousePointer('pointermove', { button: 0, clientX: 480, clientY: 300, timeStamp: 150 }),
    player
  );
  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 480, clientY: 300, timeStamp: 180 }),
    player
  );
  expect(hop).toHaveBeenCalledWith({ x: 80, y: 0 });
  expect(player.ship.contourLocked).toBe(true);
});

test('scroll wheel cycles owned tools in free flight and hops elevation contours while locked', () => {
  player = new Player({
    id: 'hauler-wheel',
    name: 'Hauler',
    type: 'local',
    kitId: 'hauler',
  });
  player.ship.position = { x: 2_000, y: 0 };
  player.ship.equipment = ['resource_tap', 'boost_coupling'];
  const network = ConnectionManager.getInstance();
  vi.spyOn(network, 'isConnected', 'get').mockReturnValue(true);
  vi.spyOn(network, 'getLocalPlayerId').mockReturnValue(player.id);
  const send = vi.spyOn(network, 'sendMessage').mockReturnValue(true);
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  expect(player.ship.haulerUtility).toBeUndefined();

  // Small sub-threshold trackpad delta does not flip immediately.
  handleCanvasWheel(new WheelEvent('wheel', { deltaY: 15, cancelable: true }), player);
  expect(player.ship.haulerUtility).toBeUndefined();
  expect(send).not.toHaveBeenCalled();

  // Crossing threshold advances to the next owned tool and notifies the server.
  const down = new WheelEvent('wheel', { deltaY: 35, cancelable: true });
  handleCanvasWheel(down, player);
  expect(down.defaultPrevented).toBe(true);
  expect(player.ship.haulerUtility).toBe('resource_tap');
  expect(send).toHaveBeenLastCalledWith({
    type: 'setHaulerUtility',
    id: 'hauler-wheel',
    data: { utilityId: 'resource_tap' },
  });

  handleCanvasWheel(new WheelEvent('wheel', { deltaY: 60, cancelable: true }), player);
  expect(player.ship.haulerUtility).toBe('boost_coupling');

  // Scrolling up wraps backward.
  handleCanvasWheel(new WheelEvent('wheel', { deltaY: -60, cancelable: true }), player);
  expect(player.ship.haulerUtility).toBe('resource_tap');

  // While Contour Locked, scroll wheel climbs/descends contour elevation instead of swapping tools.
  ensureTerrain();
  const ship = player.ship;
  ship.position = { x: -4995.842222553734, y: -4996.116910407352 };
  ship.contourLock = { height: 0.08, direction: 1 };
  ship.velocity = contourLockVelocity(ship.position, ship.contourLock, SHIP.MAX_VELOCITY) ?? {
    x: 0,
    y: 0,
  };
  ship.angle = Math.atan2(-ship.velocity.y, ship.velocity.x);
  for (let frame = 0; frame < 2; frame++) {
    ship.update();
  }
  handleCanvasWheel(new WheelEvent('wheel', { deltaY: 60, cancelable: true }), player);
  expect(ship.contourLock).toEqual({ height: 0, direction: 1 });
  expect(ship.haulerUtility).toBe('resource_tap');
});

test('locked steering keys are discarded until explicit release and a new press', () => {
  controlSources.pointerHeading = 1;
  player.ship.contourLock = { height: 0.1, direction: 1 };
  reconcilePlayerInput(player);
  expect(player.ship.angularVelocity).toBe(0);
  keyDown(new KeyboardEvent('keydown', { code: 'ArrowLeft', repeat: true }), player);
  keyDown(new KeyboardEvent('keydown', { code: 'ArrowRight' }), player);
  expect(player.ship.contourLocked).toBe(true);
  togglePlayerContourLock(player);
  reconcilePlayerInput(player);
  expect(player.ship.contourLocked).toBe(false);
  expect(controlSources.pointerHeading).toBeNull();
  expect(player.ship.angularVelocity).toBe(0);
  keyDown(new KeyboardEvent('keydown', { code: 'ArrowRight', repeat: true }), player);
  reconcilePlayerInput(player);
  expect(player.ship.angularVelocity).toBe(0);
  keyDown(new KeyboardEvent('keydown', { code: 'ArrowRight' }), player);
  expect(player.ship.angularVelocity).not.toBe(0);
});

test('preventContextMenu prevents default on right click', () => {
  const ev = new MouseEvent('contextmenu');
  const preventDefault = vi.fn();
  ev.preventDefault = preventDefault;
  preventContextMenu(ev);
  expect(preventDefault).toHaveBeenCalled();
});

test('desktop inspect status clears on left-click travel, S stop, and ship death reset', () => {
  player.ship.position = { x: 0, y: 0 };

  // Right-click Town Square to open the object menu; Inspect sets a transient status readout.
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 2, clientX: 400, clientY: 300 }),
    player
  );
  expect(readActionControls(player).menu?.target.name).toBe('Town Square');
  activateObjectMenuAction('inspect');
  expect(readActionControls(player).navigation?.status).toContain('Town Square');

  // Starting a left-click/drag flight clears the stale inspect status readout.
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 560, clientY: 300 }),
    player
  );
  expect(readActionControls(player).navigation?.status).toBe('');
  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 560, clientY: 300 }),
    player
  );

  // Inspect again, then press S to clear the readout cleanly.
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 2, clientX: 400, clientY: 300 }),
    player
  );
  activateObjectMenuAction('inspect');
  expect(readActionControls(player).navigation?.status).toContain('Town Square');
  keyDown(new KeyboardEvent('keydown', { code: 'KeyS' }), player);
  expect(readActionControls(player).navigation?.status).toBe('');

  // Inspect again, then die: reset clears the status readout.
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 2, clientX: 400, clientY: 300 }),
    player
  );
  activateObjectMenuAction('inspect');
  expect(readActionControls(player).navigation?.status).toContain('Town Square');
  player.ship.health = 0;
  tickTouchControls(player);
  expect(readActionControls(player).navigation?.status).toBe('');
});

test('chorded right-click cancels an active left-drag gesture before opening the object menu', () => {
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 400, clientY: 300 }),
    player
  );
  handleCanvasPointerMove(
    mousePointer('pointermove', { button: 0, clientX: 450, clientY: 300 }),
    player
  );
  expect(controlSources.pointerHeading).not.toBeNull();

  // Chorded right-click cancels aiming and opens the menu instead of spinning or launching travel.
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 2, clientX: 460, clientY: 310 }),
    player
  );
  expect(controlSources.pointerHeading).toBeNull();
  expect(controlSources.cursorClientPos).toEqual({ x: 460, y: 310 });
  expect(readActionControls(player).menu).not.toBeNull();

  handleCanvasPointerMove(
    mousePointer('pointermove', { button: 0, clientX: 500, clientY: 360 }),
    player
  );
  expect(controlSources.pointerHeading).toBeNull();
  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 500, clientY: 360 }),
    player
  );
  expect(player.ship.navigation).toBeNull();
});
