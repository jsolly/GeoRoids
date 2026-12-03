import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { SHIP } from '../../../shared/constants/gameplay';
import { contourLockVelocity } from '../../../shared/contourLock';
import { ensureTerrain } from '../../../shared/terrainField';
import type { WeaponChargeAction } from '../../../shared-types';
import { GameStateManager } from '../../../src/core/services/GameStateManager';
import { InputManager } from '../../../src/core/services/InputManager';
import { Player } from '../../../src/entities/player/Player';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { beginNavigation } from '../../../src/entities/ship/navigation';
import { controlSources, resetControlSources } from '../../../src/input/controlSources';
import { keyDown, keyUp, resetKeyboardCharge } from '../../../src/input/keybindings';
import { handleCanvasPointerMove } from '../../../src/input/mouse';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { canvasManager } from '../../../src/rendering/canvasSurface';

beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

afterEach(() => {
  vi.useRealTimers();
  resetControlSources();
  vi.restoreAllMocks();
});

test('tapping Space fires one shot; holding Space charges, cancels travel, aims at cursor without leaking pointerHeading, and releases; death and cancel clear cleanly', () => {
  vi.useFakeTimers();
  const sendCharge = vi.fn<(action: WeaponChargeAction) => boolean>(() => true);
  const sendShoot = vi.fn();
  const canvas = document.createElement('canvas');
  vi.spyOn(canvasManager, 'getCanvas').mockReturnValue(canvas);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
  const player = new Player({
    id: 'pilot',
    name: 'Pilot',
    type: 'local',
    combatNetwork: { isConnected: true, sendCharge, sendShoot, sendAbility: () => true },
  });

  // Quick tap fires once without charging.
  keyDown(new KeyboardEvent('keydown', { code: 'Space' }), player);
  vi.advanceTimersByTime(80);
  keyUp(new KeyboardEvent('keyup', { code: 'Space' }), player);
  expect(sendShoot).toHaveBeenCalledTimes(1);
  expect(sendCharge).not.toHaveBeenCalled();

  // Cancelling a pending quick tap before release prevents an accidental shot.
  keyDown(new KeyboardEvent('keydown', { code: 'Space' }), player);
  vi.advanceTimersByTime(80);
  resetKeyboardCharge(player);
  keyUp(new KeyboardEvent('keyup', { code: 'Space' }), player);
  expect(sendShoot).toHaveBeenCalledTimes(1);

  // Hold >= 220 ms starting inside the center dead zone, then move cursor right:
  // ship rotates toward cursor without leaking controlSources.pointerHeading.
  beginNavigation(player.ship, { x: 500, y: 0 });
  controlSources.cursorClientPos = { x: 400, y: 300 };
  keyDown(new KeyboardEvent('keydown', { code: 'Space' }), player);
  keyDown(new KeyboardEvent('keydown', { code: 'Space', repeat: true }), player);
  vi.advanceTimersByTime(220);
  expect(player.ship.navigation).toBeNull();
  expect(sendCharge.mock.calls).toEqual([['start']]);
  expect(sendShoot).toHaveBeenCalledTimes(1);
  expect(controlSources.pointerHeading).toBeNull();
  const move = new MouseEvent('pointermove', { clientX: 600, clientY: 300 });
  Object.defineProperties(move, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
  handleCanvasPointerMove(move as PointerEvent, player);
  expect(controlSources.pointerHeading).toBeNull();
  expect(player.ship.angularVelocity).toBeLessThan(0);

  // Manual A/D steering overrides cursor aim while holding Space.
  keyDown(new KeyboardEvent('keydown', { code: 'KeyA' }), player);
  expect(player.ship.angularVelocity).toBeGreaterThan(0);
  keyUp(new KeyboardEvent('keyup', { code: 'KeyA' }), player);
  expect(player.ship.angularVelocity).toBeLessThan(0);

  keyUp(new KeyboardEvent('keyup', { code: 'Space' }), player);
  keyUp(new KeyboardEvent('keyup', { code: 'Space' }), player);
  expect(sendCharge.mock.calls).toEqual([['start'], ['release']]);
  expect(controlSources.pointerHeading).toBeNull();
  expect(player.ship.angularVelocity).toBe(0);

  // Death while charging cancels cleanly without releasing a beam.
  keyDown(new KeyboardEvent('keydown', { code: 'Space' }), player);
  vi.advanceTimersByTime(220);
  player.ship.explode();
  resetKeyboardCharge(player);
  keyUp(new KeyboardEvent('keyup', { code: 'Space' }), player);
  expect(sendCharge.mock.calls).toEqual([['start'], ['release'], ['start'], ['cancel']]);
  expect(sendShoot).toHaveBeenCalledTimes(1);
});

test('A/D hop adjacent contours, S reverses on a locked contour, and S brakes in free flight', () => {
  const player = new Player({
    id: 'pilot',
    name: 'Pilot',
    type: 'local',
    combatNetwork: {
      isConnected: true,
      sendCharge: () => true,
      sendShoot: () => undefined,
      sendAbility: () => true,
    },
  });
  ensureTerrain();
  const ship = player.ship;
  ship.position = { x: -4995.842222553734, y: -4996.116910407352 };
  ship.contourLock = { height: 0.08, direction: 1 };
  ship.velocity = contourLockVelocity(ship.position, ship.contourLock, SHIP.MAX_VELOCITY) ?? {
    x: 0,
    y: 0,
  };
  ship.angle = Math.atan2(-ship.velocity.y, ship.velocity.x);
  ship.abilityCooldownFrames = 100;
  // This known rail needs two guided steps before its lower neighbor is reachable.
  for (let frame = 0; frame < 2; frame++) {
    ship.update();
  }
  // Hop port (KeyA) onto the left neighbor without refilling tool cooldowns, then ignore repeats.
  keyDown(new KeyboardEvent('keydown', { code: 'KeyA' }), player);
  expect(ship.contourLock).toEqual({ height: 0.16, direction: 1 });
  const afterLeft = { ...ship.contourLock };
  keyDown(new KeyboardEvent('keydown', { code: 'KeyA', repeat: true }), player);
  expect(ship.contourLock).toEqual(afterLeft);
  expect(ship.abilityCooldownFrames).toBe(98);

  // Let the ship settle onto the new 0.16 rail, then hop starboard (KeyD) back and reverse (KeyS).
  for (let frame = 0; frame < 40; frame++) {
    ship.update();
  }
  keyDown(new KeyboardEvent('keydown', { code: 'KeyD' }), player);
  expect(ship.contourLock).toEqual({ height: 0.08, direction: 1 });
  for (let frame = 0; frame < 40; frame++) {
    ship.update();
  }
  keyDown(new KeyboardEvent('keydown', { code: 'KeyS' }), player);
  expect(ship.contourLock).toEqual({ height: 0.08, direction: -1 });

  // Outside Contour Lock, S cancels active auto-travel.
  ship.releaseContourLock();
  beginNavigation(ship, { x: 0, y: 0 });
  expect(ship.navigation).not.toBeNull();
  keyDown(new KeyboardEvent('keydown', { code: 'KeyS' }), player);
  expect(ship.navigation).toBeNull();
});

test('number keys 1-3 switch owned tools live via InputManager and send networked utility updates', () => {
  const player = new Player({ id: 'hauler', name: 'Hauler', type: 'local', kitId: 'hauler' });
  player.ship.equipment = ['resource_tap', 'boost_coupling'];
  const network = ConnectionManager.getInstance();
  vi.spyOn(network, 'isConnected', 'get').mockReturnValue(true);
  vi.spyOn(network, 'getLocalPlayerId').mockReturnValue(player.id);
  const send = vi.spyOn(network, 'sendMessage').mockReturnValue(true);
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const gameState = GameStateManager.getInstance();
  const wasRunning = gameState.getIsGameRunning();
  const manager = InputManager.getInstance();
  gameState.setIsGameRunning(true);
  manager.initializeListeners(canvas);
  try {
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', bubbles: true }));
    expect(player.ship.haulerUtility).toBe('resource_tap');
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', bubbles: true }));
    expect(player.ship.haulerUtility).toBe('boost_coupling');
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', bubbles: true }));
    expect(player.ship.haulerUtility).toBe('tow_cable');
    // Browser tab shortcuts with modifiers must not switch equipped tools.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Digit2', metaKey: true, bubbles: true })
    );
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Digit3', ctrlKey: true, bubbles: true })
    );
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Digit2', altKey: true, bubbles: true })
    );
    expect(player.ship.haulerUtility).toBe('tow_cable');
    expect(send.mock.calls.map((call) => call[0])).toEqual([
      { type: 'setHaulerUtility', id: 'hauler', data: { utilityId: 'resource_tap' } },
      { type: 'setHaulerUtility', id: 'hauler', data: { utilityId: 'boost_coupling' } },
      { type: 'setHaulerUtility', id: 'hauler', data: { utilityId: 'tow_cable' } },
    ]);
  } finally {
    manager.detachRuntime();
    gameState.setIsGameRunning(wasRunning);
    canvas.remove();
  }
});
