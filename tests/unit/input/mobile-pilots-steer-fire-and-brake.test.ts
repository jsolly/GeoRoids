import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { WeaponChargeAction } from '../../../shared-types';
import { Player } from '../../../src/entities/player/Player';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { controlSources, resetControlSources } from '../../../src/input/controlSources';

import {
  disposeTouchControls,
  initializeTouchControls,
  mountTouchActionControls,
  readActionControls,
  readTouchControlDiagnostics,
  tickTouchControls,
} from '../../../src/input/touchControls';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import {
  closeGameOverlay,
  getOpenGameOverlay,
  openGameOverlay,
} from '../../../src/runtime/overlayState';

let player: Player;
let canvas: HTMLCanvasElement;
let actions: { ability: HTMLButtonElement; contourLock: HTMLButtonElement };
let brake: HTMLButtonElement;
let disposeActions: () => void;
let touchMode = true;
const sendCharge = vi.fn<(action: WeaponChargeAction) => boolean>(() => true);

beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

beforeEach(() => {
  resetControlSources();
  document.elementFromPoint = vi.fn(() => null);
  sendCharge.mockClear();
  player = new Player({
    id: 'touch-pilot',
    name: 'Pilot',
    type: 'local',
    combatNetwork: {
      isConnected: true,
      sendShoot: () => {},
      sendAbility: () => true,
      sendCharge,
    },
  });
  // Keep ordinary tool scenarios away from contextual furnace actions.
  player.ship.position = { x: 2_000, y: 0 };
  canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => false;
  vi.spyOn(canvasManager, 'getCanvas').mockReturnValue(canvas);
  vi.spyOn(canvasManager, 'getViewportSize').mockReturnValue({ width: 390, height: 844 });
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 844));
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  touchMode = true;
  initializeTouchControls({
    canvas,
    readInPlay: () => true,
    readTouchMode: () => touchMode,
    onActionState: () => {},
    onShipLongPress: () => {},
  });
  actions = {
    ability: document.createElement('button'),
    contourLock: document.createElement('button'),
  };
  document.body.append(actions.ability, actions.contourLock);
  brake = document.createElement('button');
  brake.setPointerCapture = vi.fn();
  document.body.append(brake);
  disposeActions = mountTouchActionControls({ ...actions, brake });
  document.body.classList.add('in-play', 'touch-play');
  tickTouchControls(player);
});

afterEach(() => {
  const overlay = getOpenGameOverlay();
  if (overlay) {
    closeGameOverlay(overlay);
  }
  window.dispatchEvent(new Event('blur'));
  document.body.classList.remove('in-play', 'touch-play');
  disposeActions();
  disposeTouchControls();
  actions.ability.remove();
  actions.contourLock.remove();
  canvas.remove();
  brake.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function pointer(
  type: string,
  id: number,
  time: number,
  x = 60,
  y = 300,
  target: Element = canvas
): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperties(event, {
    pointerId: { value: id },
    pointerType: { value: 'touch' },
    timeStamp: { value: time },
  });
  target.dispatchEvent(event);
}

function touchChange(
  type: 'touchstart' | 'touchend' | 'touchcancel',
  remaining: Array<{ id: number; x?: number; y?: number }>
): void {
  const touches = remaining.map((point) => ({
    identifier: point.id,
    clientX: point.x ?? 60,
    clientY: point.y ?? 300,
    target: canvas,
  }));
  const list = Object.assign(touches, {
    item: (index: number) => touches[index] ?? null,
  });
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    touches: { value: list },
    targetTouches: { value: list },
    changedTouches: { value: list },
  });
  canvas.dispatchEvent(event);
}

function fly(ticks: number): void {
  for (let tick = 0; tick < ticks; tick++) {
    tickTouchControls(player);
    player.ship.update();
  }
}

// The canvas is 390 x 844, so the ship is drawn at (195, 422).
test('a held finger steers the ship toward it under automatic thrust; lifting keeps the heading', () => {
  player.ship.angle = Math.PI / 2;
  pointer('pointerdown', 1, 0, 370, 422);
  expect(controlSources.pointerHeading).toBeCloseTo(0);
  fly(60);
  expect(player.ship.angle).toBeCloseTo(0);
  expect(player.ship.thrusting).toBe(true);
  expect(player.ship.position.x).toBeGreaterThan(2_000);

  pointer('pointerup', 1, 1_000, 370, 422);
  expect(controlSources.pointerHeading).toBeNull();
  fly(20);
  expect(player.ship.angle).toBeCloseTo(0);
  expect(player.ship.thrusting).toBe(true);
});

test('dragging the steering finger redirects the ship', () => {
  player.ship.angle = 0;
  pointer('pointerdown', 1, 0, 370, 422);
  pointer('pointermove', 1, 50, 195, 122);
  expect(controlSources.pointerHeading).toBeCloseTo(Math.PI / 2);
  fly(60);
  expect(player.ship.angle).toBeCloseTo(Math.PI / 2);
});

test('a quick playfield tap fires one shot along the current heading', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0, 370, 422);
  pointer('pointerup', 1, 120, 370, 422);
  expect(shoot).toHaveBeenCalledTimes(1);
  expect(sendCharge).not.toHaveBeenCalled();
});

test('a second finger tapped while the first steers fires one shot and keeps steering', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0, 370, 422);
  pointer('pointerdown', 2, 400, 250, 500);
  pointer('pointerup', 2, 480, 250, 500);
  expect(shoot).toHaveBeenCalledTimes(1);
  expect(controlSources.pointerHeading).toBeCloseTo(0);
  pointer('pointerup', 1, 900, 370, 422);
  expect(shoot).toHaveBeenCalledTimes(1);
});

test('a finger held on the playfield steers without firing', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  vi.useFakeTimers();
  pointer('pointerdown', 1, 0);
  vi.advanceTimersByTime(600);
  pointer('pointerup', 1, 600);
  expect(shoot).not.toHaveBeenCalled();
  expect(sendCharge).not.toHaveBeenCalled();
});

test('holding Brake slows the ship to rest and releasing it resumes cruise', () => {
  fly(30);
  pointer('pointerdown', 9, 0, 20, 20, brake);
  expect(readActionControls(player).braking).toBe(true);
  fly(90);
  expect(player.ship.velocity).toEqual({ x: 0, y: 0 });
  pointer('pointerup', 9, 100, 20, 20, brake);
  expect(readActionControls(player).braking).toBe(false);
  fly(10);
  expect(player.ship.thrusting).toBe(true);
  expect(Math.hypot(player.ship.velocity.x, player.ship.velocity.y)).toBeGreaterThan(0);
});

test('a quick two-finger tap fires one ordinary shot without charging', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0);
  pointer('pointerdown', 2, 20, 250, 500);
  pointer('pointerup', 2, 100, 250, 500);
  pointer('pointerup', 1, 120);
  expect(shoot).toHaveBeenCalledTimes(1);
  expect(sendCharge).not.toHaveBeenCalled();
});

test.each([
  ['second', 2],
  ['steering', 1],
])(
  'holding two fingers charges, and lifting the %s finger fires the beam without a normal shot',
  (_finger, lifted) => {
    vi.useFakeTimers();
    const shoot = vi.spyOn(player.ship, 'shoot');
    pointer('pointerdown', 1, 0, 370, 422);
    pointer('pointerdown', 2, 20, 250, 500);
    vi.advanceTimersByTime(220);
    expect(sendCharge).toHaveBeenCalledWith('start');
    expect(controlSources.pointerHeading).toBeCloseTo(0);
    pointer('pointerup', lifted, 500, lifted === 1 ? 370 : 250, lifted === 1 ? 422 : 500);
    expect(sendCharge.mock.calls.map((c) => c[0])).toEqual(['start', 'release']);
    const other = lifted === 1 ? 2 : 1;
    pointer('pointerup', other, 600, other === 1 ? 370 : 250, other === 1 ? 422 : 500);
    expect(shoot).not.toHaveBeenCalled();
    expect(sendCharge).toHaveBeenCalledTimes(2);
  }
);

test('a one-finger hold never charges the beam', () => {
  vi.useFakeTimers();
  pointer('pointerdown', 1, 0);
  vi.advanceTimersByTime(1_000);
  pointer('pointerup', 1, 1_000);
  expect(sendCharge).not.toHaveBeenCalled();
});

test('a second playfield finger leaves the first finger steering until it lifts', () => {
  pointer('pointerdown', 2, 200);
  const heading = controlSources.pointerHeading;
  expect(heading).not.toBeNull();
  pointer('pointerdown', 3, 220, 250, 500);
  expect(controlSources.pointerHeading).toBe(heading);
  pointer('pointerup', 3, 260, 250, 500);
  expect(controlSources.pointerHeading).toBe(heading);
  pointer('pointerup', 2, 300);
  expect(controlSources.pointerHeading).toBeNull();
  pointer('pointerdown', 4, 400, 250, 500);
  expect(controlSources.pointerHeading).not.toBeNull();
  expect(controlSources.pointerHeading).not.toBe(heading);
});

test('a contour flick hops lines and a locked finger does not steer', () => {
  player.ship.contourLock = { height: 0, direction: 1 };
  const hop = vi.spyOn(player.ship, 'hopContour').mockReturnValue(true);
  const ability = vi.spyOn(player.ship, 'activateAbility');
  pointer('pointerdown', 1, 0);
  expect(controlSources.pointerHeading).toBeNull();
  pointer('pointermove', 1, 70, 140, 300);
  pointer('pointerup', 1, 100, 140, 300);
  expect(hop).toHaveBeenCalledWith({ x: 80, y: 0 });
  expect(ability).not.toHaveBeenCalled();
});

test('a quick tap on your own ship uses the equipped tool instead of firing', () => {
  const ability = vi.spyOn(player.ship, 'activateAbility').mockReturnValue(true);
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0, 195, 422);
  pointer('pointerup', 1, 120, 195, 422);
  expect(ability).toHaveBeenCalledOnce();
  expect(shoot).not.toHaveBeenCalled();
});

test('a free-flight flick only steers: it neither fires nor uses the tool', () => {
  const ability = vi.spyOn(player.ship, 'activateAbility');
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0);
  pointer('pointermove', 1, 70, 140, 300);
  pointer('pointerup', 1, 100, 140, 300);
  expect(ability).not.toHaveBeenCalled();
  expect(shoot).not.toHaveBeenCalled();
});

test('a slow free-flight drag only steers', () => {
  const ability = vi.spyOn(player.ship, 'activateAbility');
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0);
  pointer('pointermove', 1, 400, 140, 300);
  pointer('pointerup', 1, 800, 140, 300);
  expect(ability).not.toHaveBeenCalled();
  expect(shoot).not.toHaveBeenCalled();
});

test('the active Contour Lock button releases a capturable rail instead of reacquiring it', () => {
  player.ship.contourLock = { height: 0.1, direction: 1 };
  vi.spyOn(player.ship, 'toggleContourLock').mockImplementation(() => {
    player.ship.contourLock = player.ship.contourLocked ? null : { height: 0.1, direction: 1 };
    return player.ship.contourLocked;
  });
  actions.contourLock.click();
  expect(player.ship.contourLocked).toBe(false);
});

test.each([
  'blur',
  'pagehide',
  'hidden',
  'overlay',
  'death',
  'desktop',
  'detach',
  'dispose',
  'touchcancel',
])('%s releases steering, brake and charges without firing', (reason) => {
  vi.useFakeTimers();
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0);
  pointer('pointerdown', 9, 100, 20, 20, brake);
  expect(controlSources.brakeHeld).toBe(true);
  pointer('pointerdown', 2, 200, 250, 500);
  vi.advanceTimersByTime(220);
  expect(sendCharge).toHaveBeenLastCalledWith('start');
  if (reason === 'hidden') {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
  } else if (reason === 'overlay') {
    openGameOverlay('universe-map');
  } else if (reason === 'death') {
    player.ship.health = 0;
    tickTouchControls(player);
  } else if (reason === 'desktop') {
    touchMode = false;
    tickTouchControls(player);
  } else if (reason === 'detach') {
    disposeActions();
  } else if (reason === 'dispose') {
    disposeTouchControls();
  } else if (reason === 'touchcancel') {
    touchChange('touchcancel', []);
  } else {
    window.dispatchEvent(new Event(reason));
  }
  expect(sendCharge).toHaveBeenLastCalledWith('cancel');
  expect(shoot).not.toHaveBeenCalled();
  expect(controlSources.pointerHeading).toBeNull();
  expect(controlSources.brakeHeld).toBe(false);
  expect(readTouchControlDiagnostics().steerPointerHeld).toBe(false);
});

test('pointer cancellation discards a two-finger charge and cannot fire a normal shot', () => {
  vi.useFakeTimers();
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0);
  pointer('pointerdown', 2, 20, 250, 500);
  vi.advanceTimersByTime(220);
  pointer('pointercancel', 2, 300, 250, 500);
  pointer('pointerup', 1, 400);
  expect(sendCharge).toHaveBeenLastCalledWith('cancel');
  expect(shoot).not.toHaveBeenCalled();
});
