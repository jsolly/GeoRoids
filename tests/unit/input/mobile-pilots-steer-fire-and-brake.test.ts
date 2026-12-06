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
let fire: HTMLButtonElement;
let brake: HTMLButtonElement;
let disposeActions: () => void;
let touchMode = true;
const sendCharge = vi.fn<(action: WeaponChargeAction) => boolean>(() => true);
const sendShield = vi.fn(() => true);

beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

beforeEach(() => {
  resetControlSources();
  document.elementFromPoint = vi.fn(() => null);
  sendCharge.mockClear();
  sendShield.mockClear();
  player = new Player({
    id: 'touch-pilot',
    name: 'Pilot',
    type: 'local',
    combatNetwork: {
      isConnected: true,
      sendShoot: () => {},
      sendAbility: () => true,
      sendCharge,
      sendShield,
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
  });
  actions = {
    ability: document.createElement('button'),
    contourLock: document.createElement('button'),
  };
  document.body.append(actions.ability, actions.contourLock);
  fire = document.createElement('button');
  fire.setPointerCapture = vi.fn();
  brake = document.createElement('button');
  brake.setPointerCapture = vi.fn();
  document.body.append(fire, brake);
  disposeActions = mountTouchActionControls({ ...actions, fire, brake });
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
  fire.remove();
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

test('a playfield tap neither fires nor opens object actions', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  vi.useFakeTimers();
  pointer('pointerdown', 1, 0);
  vi.advanceTimersByTime(600);
  pointer('pointerup', 1, 600);
  expect(shoot).not.toHaveBeenCalled();
  expect(readActionControls(player).menu).toBeNull();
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

test('a quick Fire tap shoots once and never sets a destination', () => {
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0, 20, 20, fire);
  pointer('pointerup', 1, 100, 20, 20, fire);
  expect(shoot).toHaveBeenCalledTimes(1);
  expect(sendCharge).not.toHaveBeenCalled();
});

test('holding Fire charges and release fires the charged beam without a normal shot', () => {
  vi.useFakeTimers();
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0, 20, 20, fire);
  vi.advanceTimersByTime(220);
  expect(sendCharge).toHaveBeenCalledWith('start');
  expect(shoot).not.toHaveBeenCalled();
  pointer('pointerup', 1, 500, 20, 20, fire);
  expect(sendCharge.mock.calls.map((c) => c[0])).toEqual(['start', 'release']);
});

test('two playfield fingers activate one shield and drop the steering heading', () => {
  const shield = vi.spyOn(player.ship, 'activateShield');
  pointer('pointerdown', 2, 200);
  expect(controlSources.pointerHeading).not.toBeNull();
  pointer('pointerdown', 3, 220, 250, 500);
  pointer('pointerup', 2, 250);
  pointer('pointerup', 3, 260, 250, 500);
  expect(shield).toHaveBeenCalledTimes(1);
  expect(shield).toHaveReturnedWith(true);
  expect(sendShield).toHaveBeenCalledTimes(1);
  expect(controlSources.pointerHeading).toBeNull();
});

test('a Fire finger plus a steering finger fires and steers without a shield', () => {
  const shield = vi.spyOn(player.ship, 'activateShield');
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0, 20, 20, fire);
  pointer('pointerdown', 2, 20, 370, 422);
  expect(controlSources.pointerHeading).toBeCloseTo(0);
  pointer('pointerup', 1, 120, 20, 20, fire);
  expect(shoot).toHaveBeenCalledTimes(1);
  expect(controlSources.pointerHeading).toBeCloseTo(0);
  pointer('pointerup', 2, 200, 370, 422);
  expect(shield).not.toHaveBeenCalled();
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

test('a free-flight swipe steers rather than using the equipped ability', () => {
  const ability = vi.spyOn(player.ship, 'activateAbility');
  pointer('pointerdown', 1, 0);
  pointer('pointermove', 1, 70, 140, 300);
  pointer('pointerup', 1, 100, 140, 300);
  expect(ability).not.toHaveBeenCalled();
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
  pointer('pointerdown', 2, 200, 20, 20, fire);
  vi.advanceTimersByTime(220);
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

test('pointer cancellation discards a charge and cannot fire a normal shot', () => {
  vi.useFakeTimers();
  const shoot = vi.spyOn(player.ship, 'shoot');
  pointer('pointerdown', 1, 0, 20, 20, fire);
  vi.advanceTimersByTime(220);
  pointer('pointercancel', 1, 300, 20, 20, fire);
  expect(sendCharge).toHaveBeenLastCalledWith('cancel');
  expect(shoot).not.toHaveBeenCalled();
});
