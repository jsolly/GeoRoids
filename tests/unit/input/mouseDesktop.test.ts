import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { SHIP } from '../../../shared/constants/gameplay';
import { contourLockVelocity } from '../../../shared/contourLock';
import { scoutUtilityOf } from '../../../shared/shipUtilities';
import { TERRAIN } from '../../../shared/terrainConfig';
import { ensureTerrain } from '../../../shared/terrainField';
import { WORLD } from '../../../shared/world';
import { LOCAL_STORAGE_KEYS } from '../../../src/constants/user-preferences';
import { Player } from '../../../src/entities/player/Player';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { publishHarpoonField } from '../../../src/entities/ship/harpoonField';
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
  preventMiddleClickDefault,
  resetDesktopMouse,
} from '../../../src/input/mouse';
import { disposeTouchControls, initializeTouchControls } from '../../../src/input/touchControls';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { closeGameOverlay, openGameOverlay } from '../../../src/runtime/overlayState';
import { setSelectedShipKitId } from '../../../src/runtime/shipSelection';

let player: Player;
let testCanvas: HTMLCanvasElement;

function mousePointer(
  type: string,
  options: {
    button?: number;
    buttons?: number;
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
    // A browser's plain pointermove names no button (-1); one that names a button is a chord.
    button: options.button ?? (type === 'pointermove' ? -1 : 0),
    buttons: options.buttons ?? 0,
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
    onShipLongPress: () => {},
  });
  reconcilePlayerInput(player);
});

afterEach(() => {
  closeGameOverlay('universe-map');
  setSelectedShipKitId('scout');
  publishHarpoonField([]);
  disposeTouchControls();
  resetDesktopMouse();
  canvasManager.destroy();
  testCanvas.remove();
  vi.unstubAllGlobals();
  resetControlSources();
  vi.restoreAllMocks();
});

test('the ship turns toward the pointer and holds its heading inside the hull dead zone', () => {
  player.ship.angle = 0;
  // Straight below the ship's screen centre: the pointer heading is south.
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 400, clientY: 500 }), player);
  expect(controlSources.cursorClientPos).toEqual({ x: 400, y: 500 });
  expect(controlSources.pointerHeading).toBeCloseTo(-Math.PI / 2);
  for (let frame = 0; frame < 60; frame++) {
    reconcilePlayerInput(player);
    player.ship.update();
  }
  expect(player.ship.angle).toBeCloseTo(-Math.PI / 2);
  expect(player.ship.thrusting).toBe(true);

  // Resting the pointer on the hull clears the heading, so the ship flies straight on.
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 401, clientY: 301 }), player);
  expect(controlSources.pointerHeading).toBeNull();
  reconcilePlayerInput(player);
  expect(player.ship.angularVelocity).toBe(0);

  handleCanvasPointerLeave();
  expect(controlSources.cursorClientPos).toBeNull();
});

test('turn keys take over from the pointer until it moves again', () => {
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 400, clientY: 500 }), player);
  expect(controlSources.pointerHeading).not.toBeNull();
  keyDown(new KeyboardEvent('keydown', { code: 'KeyA' }), player);
  expect(controlSources.pointerHeading).toBeNull();
  expect(player.ship.angularVelocity).toBeGreaterThan(0);
});

test('a left click fires one shot and a held left button charges and releases a beam', () => {
  vi.useFakeTimers();
  try {
    const shoot = vi.spyOn(player.ship, 'shoot').mockReturnValue(undefined);
    const begin = vi.spyOn(player.ship, 'beginWeaponCharge').mockReturnValue(undefined);
    const finish = vi.spyOn(player.ship, 'finishWeaponCharge').mockReturnValue(undefined);

    handleCanvasPointerDown(mousePointer('pointerdown', { button: 0 }), player);
    vi.advanceTimersByTime(100);
    handleCanvasPointerUp(mousePointer('pointerup', { button: 0 }), player);
    expect(shoot).toHaveBeenCalledTimes(1);
    expect(begin).not.toHaveBeenCalled();

    handleCanvasPointerDown(mousePointer('pointerdown', { button: 0, pointerId: 2 }), player);
    vi.advanceTimersByTime(300);
    expect(begin).toHaveBeenCalledTimes(1);
    handleCanvasPointerUp(mousePointer('pointerup', { button: 0, pointerId: 2 }), player);
    expect(finish).toHaveBeenCalledWith(true);
    expect(shoot).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test('middle click activates the ship ability without firing, ending a held shot or scrolling tools', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  const ability = vi.spyOn(player.ship, 'activateAbility').mockReturnValue(true);
  const finish = vi.spyOn(player.ship, 'finishWeaponCharge');
  const toggle = vi.spyOn(player.ship, 'toggleContourLock');
  player.ship.equipment = ['survey_probe'];
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 0, clientX: 400, clientY: 300 }),
    player
  );
  // A partial wheel step before the press must not complete into a tool switch afterwards.
  handleCanvasWheel(new WheelEvent('wheel', { deltaY: 30, cancelable: true }), player);
  // The left button is already down, so the browser reports the wheel press as a pointermove.
  const middle = mousePointer('pointermove', {
    button: 1,
    buttons: 5,
    clientX: 460,
    clientY: 310,
  });
  handleCanvasPointerMove(middle, player);
  expect(middle.defaultPrevented).toBe(true);
  expect(ability).toHaveBeenCalledOnce();
  expect(toggle).not.toHaveBeenCalled();
  expect(controlSources.cursorClientPos).toEqual({ x: 460, y: 310 });
  expect(finish).not.toHaveBeenCalled();
  handleCanvasWheel(new WheelEvent('wheel', { deltaY: 30, cancelable: true }), player);
  expect(scoutUtilityOf(player.ship)).toBe('mineral_scan');
  handleCanvasWheel(new WheelEvent('wheel', { deltaY: 30, cancelable: true }), player);
  expect(scoutUtilityOf(player.ship)).toBe('survey_probe');
  handleCanvasPointerMove(mousePointer('pointermove', { button: 1, buttons: 1 }), player);
  expect(ability).toHaveBeenCalledOnce();

  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 0, clientX: 400, clientY: 300 }),
    player
  );
  expect(shoot).toHaveBeenCalledOnce();
});

test('middle click preserves the joined Scout when the title menu has a stale Hauler selection', () => {
  setSelectedShipKitId('hauler');
  publishHarpoonField([{ id: 'rock-1', position: { x: 80, y: 0 }, velocity: { x: 0, y: 0 } }]);
  expect(player.ship.kitId).toBe('scout');
  const health = player.ship.health;
  handleCanvasPointerDown(mousePointer('pointerdown', { button: 1 }), player);
  expect(player.ship.kitId).toBe('scout');
  expect(player.ship.health).toBe(health);
  expect(player.ship.harpoonTargetId).toBeNull();
});

test.each(['dead', 'exploding', 'on the map'])(
  'mouse buttons cannot use the ability or Contour Lock while the pilot is %s',
  (state) => {
    const ability = vi.spyOn(player.ship, 'activateAbility');
    const toggle = vi.spyOn(player.ship, 'toggleContourLock');
    if (state === 'dead') {
      player.ship.health = 0;
    }
    if (state === 'exploding') {
      player.ship.exploding = true;
    }
    if (state === 'on the map') {
      openGameOverlay('universe-map');
    }
    handleCanvasPointerDown(mousePointer('pointerdown', { button: 1 }), player);
    handleCanvasPointerDown(mousePointer('pointerdown', { button: 2 }), player);
    expect(ability).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
  }
);

function besideALockableContour(): void {
  ensureTerrain(TERRAIN.DEFAULT_SEED, { cx: 0, cy: 0, radius: WORLD.radius });
  player.ship.position = { x: 1680, y: 3600 };
  while (!player.ship.canLockContour() && player.ship.position.x < 1720) {
    player.ship.position.x += 4;
  }
  expect(player.ship.canLockContour()).toBe(true);
}

test('a quick right click locks onto a nearby contour like Shift, and a second one releases it', () => {
  besideALockableContour();
  const ability = vi.spyOn(player.ship, 'activateAbility');
  const shoot = vi.spyOn(player.ship, 'shoot');
  controlSources.pointerHeading = 1;

  const press = mousePointer('pointerdown', { button: 2 });
  handleCanvasPointerDown(press, player);
  expect(press.defaultPrevented).toBe(true);
  // The toggle waits for the release, because a held right button may become a surf.
  expect(player.ship.contourLocked).toBe(false);
  handleCanvasPointerUp(mousePointer('pointerup', { button: 2 }), player);
  expect(player.ship.contourLocked).toBe(true);
  // Locking retires pointer steering, exactly as the Shift toggle does.
  expect(controlSources.pointerHeading).toBeNull();

  handleCanvasPointerDown(mousePointer('pointerdown', { button: 2 }), player);
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 410, clientY: 305 }), player);
  handleCanvasPointerUp(mousePointer('pointerup', { button: 2, clientX: 410 }), player);
  expect(player.ship.contourLocked).toBe(false);
  expect(ability).not.toHaveBeenCalled();
  expect(shoot).not.toHaveBeenCalled();
});

test('holding right click and dragging surfs: it locks on, then each drag step hops toward the drag', () => {
  besideALockableContour();
  const hop = vi.spyOn(player.ship, 'hopContour');

  handleCanvasPointerDown(mousePointer('pointerdown', { button: 2 }), player);
  // The first full step from a free flight catches the nearest line.
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 400, clientY: 250 }), player);
  expect(player.ship.contourLocked).toBe(true);
  expect(hop).not.toHaveBeenCalled();
  // Short wiggles are not steps.
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 420, clientY: 250 }), player);
  expect(hop).not.toHaveBeenCalled();
  // Each later step asks for one hop in the drag's screen direction.
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 470, clientY: 250 }), player);
  expect(hop).toHaveBeenCalledTimes(1);
  expect(hop).toHaveBeenLastCalledWith({ x: 70, y: 0 });
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 470, clientY: 200 }), player);
  expect(hop).toHaveBeenCalledTimes(2);
  expect(hop).toHaveBeenLastCalledWith({ x: 0, y: -50 });

  // Letting go after a surf keeps the lock instead of toggling it off.
  handleCanvasPointerUp(
    mousePointer('pointerup', { button: 2, clientX: 470, clientY: 200 }),
    player
  );
  expect(player.ship.contourLocked).toBe(true);
  // Once released, moving the mouse no longer surfs.
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 600, clientY: 200 }), player);
  expect(hop).toHaveBeenCalledTimes(2);
});

test('a right click during a held left shot toggles Contour Lock and keeps the shot', () => {
  besideALockableContour();
  const fire = vi.spyOn(player.ship, 'shoot');
  const release = vi.spyOn(testCanvas, 'releasePointerCapture');
  testCanvas.hasPointerCapture = () => true;
  handleCanvasPointerDown(mousePointer('pointerdown', { button: 0 }), player);
  // Browsers report a second button's press and release as pointermoves naming it.
  handleCanvasPointerMove(mousePointer('pointermove', { button: 2, buttons: 3 }), player);
  handleCanvasPointerMove(mousePointer('pointermove', { button: 2, buttons: 1 }), player);
  expect(player.ship.contourLocked).toBe(true);
  // The mouse keeps its capture while the left button is still down.
  expect(release).not.toHaveBeenCalled();
  expect(fire).not.toHaveBeenCalled();
  handleCanvasPointerUp(mousePointer('pointerup', { button: 0 }), player);
  expect(fire).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledOnce();
});

test('a left click while the right button is held for a surf still fires', () => {
  const fire = vi.spyOn(player.ship, 'shoot');
  handleCanvasPointerDown(mousePointer('pointerdown', { button: 2 }), player);
  handleCanvasPointerMove(mousePointer('pointermove', { button: 0, buttons: 3 }), player);
  handleCanvasPointerMove(mousePointer('pointermove', { button: 0, buttons: 2 }), player);
  expect(fire).toHaveBeenCalledTimes(1);
  handleCanvasPointerUp(mousePointer('pointerup', { button: 2 }), player);
});

test('the wheel button never starts autoscroll or a selection paste on the playfield', () => {
  const middle = new MouseEvent('mousedown', { button: 1, cancelable: true });
  preventMiddleClickDefault(middle);
  expect(middle.defaultPrevented).toBe(true);
  const aux = new MouseEvent('auxclick', { button: 1, cancelable: true });
  preventMiddleClickDefault(aux);
  expect(aux.defaultPrevented).toBe(true);
  const left = new MouseEvent('mousedown', { button: 0, cancelable: true });
  preventMiddleClickDefault(left);
  expect(left.defaultPrevented).toBe(false);
});

test('synthetic touch-mouse and touch pointer events do not trigger desktop bindings', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  const ability = vi.spyOn(player.ship, 'activateAbility');
  const toggle = vi.spyOn(player.ship, 'toggleContourLock');
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 1, firesTouchEvents: true }),
    player
  );
  handleCanvasPointerDown(
    mousePointer('pointerdown', { button: 2, firesTouchEvents: true }),
    player
  );
  expect(ability).not.toHaveBeenCalled();
  expect(toggle).not.toHaveBeenCalled();

  handleCanvasPointerDown(mousePointer('pointerdown', { button: 0, pointerType: 'touch' }), player);
  handleCanvasPointerUp(mousePointer('pointerup', { button: 0, pointerType: 'touch' }), player);
  handleCanvasPointerMove(
    mousePointer('pointermove', { clientX: 400, clientY: 500, pointerType: 'touch' }),
    player
  );
  expect(shoot).not.toHaveBeenCalled();
  expect(controlSources.pointerHeading).toBeNull();
});

test('pointer movement does not steer while Contour Locked', () => {
  player.ship.contourLock = { height: 0.1, direction: 1 };
  handleCanvasPointerMove(mousePointer('pointermove', { clientX: 400, clientY: 500 }), player);
  expect(controlSources.cursorClientPos).toEqual({ x: 400, y: 500 });
  expect(controlSources.pointerHeading).toBeNull();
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
