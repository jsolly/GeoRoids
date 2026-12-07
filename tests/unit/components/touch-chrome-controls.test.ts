import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import ActionControls from '../../../src/components/game/ActionControls.svelte';
import { GameStateManager } from '../../../src/core/services/GameStateManager';
import { InputManager } from '../../../src/core/services/InputManager';
import { Player } from '../../../src/entities/player/Player';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { getPressedKeysForPlayer } from '../../../src/input/keybindings';

import {
  disposeTouchControls,
  initializeTouchControls,
  mountTouchActionControls,
  readActionControls,
} from '../../../src/input/touchControls';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { resetWorldExploration } from '../../../src/network/worldExploration';
import { setPlayView } from '../../../src/ui/uiUtils';
import { accessibleName } from '../../support/accessibleName';

let panel: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});
afterEach(async () => {
  if (panel) {
    await unmount(panel);
  }
  panel = undefined;
  disposeTouchControls();
  resetWorldExploration();
  target?.remove();
  vi.restoreAllMocks();
  document.body.classList.remove('in-play', 'touch-play');
});

function start(touchMode = true) {
  target = document.createElement('div');
  document.body.append(target);
  const player = new Player({
    id: 'control-pilot',
    name: 'Pilot',
    type: 'local',
  });
  player.ship.position = { x: 2_000, y: 0 };
  vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
  const canvas = document.createElement('canvas');
  target.append(canvas);
  const view = writable(readActionControls(null));
  const state = fromStore(view);
  let inPlay = true;
  initializeTouchControls({
    canvas,
    readInPlay: () => inPlay,
    readTouchMode: () => touchMode,
    onActionState: () => view.set(readActionControls(player)),
    onShipLongPress: () => {},
  });
  panel = mount(ActionControls, {
    target,
    props: {
      get view() {
        return state.current;
      },
      mountActions: mountTouchActionControls,
    },
  });
  flushSync();
  return {
    player,
    refresh: () => {
      view.set(readActionControls(player));
      flushSync();
    },
    leave: () => {
      inPlay = false;
      setPlayView(false);
      flushSync();
    },
  };
}

function ability(): HTMLButtonElement {
  const button = target.querySelector<HTMLButtonElement>('#touch-ability');
  if (!button) {
    throw new Error('Missing ability');
  }
  return button;
}
function abilityBar(): HTMLElement {
  const bar = target.querySelector<HTMLElement>('[role="group"][aria-label="Ship ability"]');
  if (!bar) {
    throw new Error('Missing ability bar');
  }
  return bar;
}
function contour(): HTMLButtonElement {
  const button = target.querySelector<HTMLButtonElement>('#touch-contour-lock');
  if (!button) {
    throw new Error('Missing contour lock');
  }
  return button;
}

test('setPlayView announces play chrome so the overlay can appear', () => {
  const on = vi.fn();
  const off = vi.fn();
  window.addEventListener('playViewOn', on);
  window.addEventListener('playViewOff', off);
  setPlayView(true);
  expect(on).toHaveBeenCalledTimes(1);
  setPlayView(false);
  expect(off).toHaveBeenCalledTimes(1);
  window.removeEventListener('playViewOn', on);
  window.removeEventListener('playViewOff', off);
});

test.each([true, false])(
  'touch mode %s shows its tailored action chrome and leaving play hides all actions',
  (touchMode) => {
    const { player, refresh, leave } = start(touchMode);
    expect(target.querySelector<HTMLElement>('#touch-controls')?.hidden).toBe(false);
    expect(ability().hidden).toBe(!touchMode);
    expect(ability().tagName).toBe('BUTTON');
    expect(ability().type).toBe('button');
    expect(ability().textContent).toContain('SCAN');
    expect(accessibleName(ability(), target)).toMatch(touchMode ? /^SCAN/u : /^$/u);
    expect(ability().getAttribute('aria-keyshortcuts')).toBeNull();
    expect(ability().querySelector('.dock-kbd')).toBeNull();
    expect(contour().querySelector('.dock-kbd')?.textContent ?? null).toBe(
      touchMode ? null : 'Right-click'
    );
    expect(contour().getAttribute('aria-keyshortcuts')).toBe(touchMode ? null : 'Shift');
    expect(contour().tagName).toBe('BUTTON');
    expect(contour().textContent).toContain('CONTOUR LOCK');
    expect(contour().hidden).toBe(false);
    expect(target.querySelector('#touch-stick')).toBeNull();
    expect(target.querySelector<HTMLButtonElement>('.touch-fire')?.hidden).toBe(!touchMode);
    expect(target.querySelector<HTMLButtonElement>('.touch-brake')?.hidden).toBe(false);
    expect(target.querySelector<HTMLButtonElement>('.touch-brake')?.textContent).toContain('BRAKE');
    expect(target.querySelector('[aria-label="Ship ability"]') === null).toBe(touchMode);
    player.ship.equipment = ['survey_probe'];
    refresh();
    expect(target.querySelectorAll('.tool-slot')).toHaveLength(0);
    leave();
    expect(target.querySelector<HTMLElement>('#touch-controls')?.hidden).toBe(true);
  }
);

test('a desktop pilot finds each dock control named by its visible label', async () => {
  const { player, refresh } = start(false);
  player.ship.equipment = ['survey_probe'];
  vi.spyOn(player.ship, 'canLockContour').mockReturnValue(false);
  refresh();
  expect(target.querySelectorAll('.tool-slot')).toHaveLength(0);
  expect(abilityBar().querySelector('kbd')?.textContent).toBe('Middle-click');
  expect(accessibleName(contour(), target)).toMatch(/^CONTOUR LOCK\s*Right-click$/u);
  expect(target.querySelector<HTMLButtonElement>('.touch-brake')?.hidden).toBe(false);
  expect(contour().disabled).toBe(true);
  const { violations, incomplete } = await axe.run(target, {
    runOnly: { type: 'rule', values: ['label-content-name-mismatch'] },
  });
  expect(
    [...violations, ...incomplete].flatMap((result) => result.nodes.map((node) => node.html))
  ).toEqual([]);
});

test('Contour Lock explains unavailable, ready and releasable states through the mounted Button', () => {
  const { player, refresh } = start();
  const eligible = vi.spyOn(player.ship, 'canLockContour').mockReturnValue(false);
  refresh();
  expect(contour().disabled).toBe(true);
  expect(contour().title).toContain('approach a contour');
  eligible.mockReturnValue(true);
  refresh();
  expect(contour().disabled).toBe(false);
  player.ship.contourLock = { height: 0.16, direction: 1 };
  eligible.mockReturnValue(false);
  refresh();
  expect(contour().textContent).toBe('RELEASE LOCK');
  expect(contour().getAttribute('aria-pressed')).toBe('true');
  expect(contour().disabled).toBe(false);
  player.ship.releaseContourLock();
  refresh();
  expect(contour().getAttribute('aria-pressed')).toBe('false');
  expect(contour().disabled).toBe(true);
});

test('ability cooldown, immediate pointer press and semantic clicks update the same mounted button', () => {
  const { player, refresh } = start();
  const button = ability();
  const captures = new Set<number>();
  button.setPointerCapture = (id) => {
    captures.add(id);
  };
  button.hasPointerCapture = (id) => captures.has(id);
  button.releasePointerCapture = (id) => {
    captures.delete(id);
  };
  const activate = vi.spyOn(player.ship, 'activateAbility').mockReturnValue(true);
  const press = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
  Object.defineProperty(press, 'pointerId', { value: 1 });
  button.dispatchEvent(press);
  flushSync();
  expect(button.classList.contains('is-pressed')).toBe(true);
  expect(activate).toHaveBeenCalledTimes(1);
  const release = new MouseEvent('pointerup', { bubbles: true, cancelable: true });
  Object.defineProperty(release, 'pointerId', { value: 1 });
  button.dispatchEvent(release);
  flushSync();
  expect(button.classList.contains('is-pressed')).toBe(false);
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  expect(activate).toHaveBeenCalledTimes(1);
  button.click();
  expect(activate).toHaveBeenCalledTimes(2);
  player.ship.abilityCooldownFrames = 90;
  refresh();
  expect(button.classList.contains('is-cooling')).toBe(true);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(Number(button.style.getPropertyValue('--action-cool'))).toBeGreaterThan(0);
  expect(ability()).toBe(button);
});

test.each(['action button', 'details summary'])(
  'Space on %s does not fire the ship and keyup still clears held input',
  (control) => {
    const { player, refresh } = start(false);
    vi.spyOn(player.ship, 'canLockContour').mockReturnValue(true);
    refresh();
    const shoot = vi.spyOn(player.ship, 'shoot').mockImplementation(() => undefined);
    GameStateManager.getInstance().setIsGameRunning(true);
    const manager = InputManager.getInstance();
    const inputCanvas = document.querySelector<HTMLCanvasElement>('#gameCanvas');
    if (!inputCanvas) {
      throw new Error('Input fixture requires its canvas');
    }
    manager.initializeListeners(inputCanvas);
    try {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Device and conditions';
      details.append(summary);
      target.append(details);
      const focused = control === 'action button' ? contour() : summary;
      focused.focus();
      const key = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
      focused.dispatchEvent(key);
      expect(shoot).not.toHaveBeenCalled();
      expect(getPressedKeysForPlayer(player).has('Space')).toBe(false);
      expect(key.defaultPrevented).toBe(false);
      getPressedKeysForPlayer(player).add('Space');
      focused.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
      expect(getPressedKeysForPlayer(player).has('Space')).toBe(false);
    } finally {
      manager.detachRuntime();
      GameStateManager.getInstance().setIsGameRunning(false);
    }
  }
);

test('the desktop ability bar names the tool and drains and refills its charge with the ability', () => {
  const { player, refresh } = start(false);
  player.ship.equipment = ['survey_probe'];
  refresh();
  const bar = abilityBar();
  const meter = bar.querySelector<HTMLElement>('[role="meter"]');
  if (!meter) {
    throw new Error('Missing ability meter');
  }
  const reading = () => ({
    name: bar.querySelector('.ability-bar-name')?.textContent,
    status: meter.getAttribute('aria-valuetext'),
    charge: Number(meter.getAttribute('aria-valuenow')),
  });
  expect(reading()).toEqual({ name: 'Mineral Scan', status: 'Ready', charge: 100 });
  expect(bar.textContent).toContain('▾ Survey Probe');

  player.ship.abilityActiveFrames = 1;
  refresh();
  const active = reading();
  expect(active.status).toBe('Active');
  expect(active.charge).toBeLessThan(100);

  player.ship.abilityActiveFrames = 0;
  player.ship.abilityCooldownFrames = 90;
  refresh();
  const cooling = reading();
  expect(cooling.status).toBe('Recharging');
  expect(cooling.charge).toBeGreaterThan(0);
  expect(cooling.charge).toBeLessThan(100);
  player.ship.abilityCooldownFrames = 30;
  refresh();
  expect(reading().charge).toBeGreaterThan(cooling.charge);

  player.ship.abilityCooldownFrames = 0;
  player.ship.health = 0;
  refresh();
  expect(reading().status).toBe('Unavailable');
  expect(abilityBar()).toBe(bar);
});

test('desktop dock buttons ignore right-click and a primary press holds Brake', () => {
  const { player } = start(false);

  const brakeButton = target.querySelector<HTMLButtonElement>('.touch-brake');
  if (!brakeButton) {
    throw new Error('Missing brake button');
  }
  const rightBrake = new MouseEvent('pointerdown', { button: 2, bubbles: true, cancelable: true });
  Object.defineProperties(rightBrake, {
    pointerId: { value: 2 },
    pointerType: { value: 'mouse' },
  });
  brakeButton.dispatchEvent(rightBrake);
  expect(rightBrake.defaultPrevented).toBe(false);
  expect(readActionControls(player).braking).toBe(false);

  // A primary press holds Brake until the pointer lifts.
  const leftBrake = new MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true });
  Object.defineProperties(leftBrake, { pointerId: { value: 3 }, pointerType: { value: 'mouse' } });
  brakeButton.dispatchEvent(leftBrake);
  expect(readActionControls(player).braking).toBe(true);
  const liftBrake = new MouseEvent('pointerup', { button: 0, bubbles: true });
  Object.defineProperties(liftBrake, { pointerId: { value: 3 }, pointerType: { value: 'mouse' } });
  brakeButton.dispatchEvent(liftBrake);
  expect(readActionControls(player).braking).toBe(false);
});
