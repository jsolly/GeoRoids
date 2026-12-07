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
import { cycleOwnedTool } from '../../../src/input/toolSwitching';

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

function start(touchMode = true, onequip: (toolId: string) => void = () => {}) {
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
      onequip,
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
    // Phones tap their own ship to use the tool, so only desktop shows the ability button.
    expect(ability().hidden).toBe(touchMode);
    expect(ability().tagName).toBe('BUTTON');
    expect(ability().type).toBe('button');
    expect(ability().textContent).toContain('MINERAL SCAN');
    expect(ability().getAttribute('aria-keyshortcuts')).toBe('E');
    // Desktop pilots toggle Contour Lock with right-click or Shift; only phones get the button.
    expect(contour().tagName).toBe('BUTTON');
    expect(contour().textContent).toContain('CONTOUR LOCK');
    expect(contour().hidden).toBe(!touchMode);
    expect(target.querySelector('#touch-stick')).toBeNull();
    // Phones fire by tapping the playfield, so neither layout has a Fire button.
    expect(target.querySelector('.touch-fire')).toBeNull();
    expect(target.textContent).not.toContain('FIRE');
    expect(target.querySelector('#equipment-select') !== null).toBe(touchMode);
    expect(target.querySelector<HTMLButtonElement>('.touch-brake')?.hidden).toBe(false);
    expect(target.querySelector<HTMLButtonElement>('.touch-brake')?.textContent).toContain('BRAKE');
    expect(target.textContent).not.toContain('Middle-click');
    expect(target.textContent).not.toContain('Right-click');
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
  expect(accessibleName(ability(), target)).toMatch(/^MINERAL SCAN\s*E$/u);
  expect(ability().title).toBe('Mineral scan (E). Scroll to switch tools.');
  // Scrolling the wheel cycles the owned tools, and the button names the new one.
  expect(cycleOwnedTool(player, 1)).toBe(true);
  flushSync();
  expect(accessibleName(ability(), target)).toMatch(/^SURVEY PROBE\s*E$/u);
  expect(ability().title).toBe('Survey probe (E). Scroll to switch tools.');
  expect(ability().querySelector('.tool-name')?.classList.contains('is-switched')).toBe(true);
  // With a single tool there is nothing to switch to, and the button still answers.
  player.ship.equipment = [];
  player.ship.scoutUtility = 'mineral_scan';
  refresh();
  expect(cycleOwnedTool(player, 1)).toBe(false);
  flushSync();
  expect(accessibleName(ability(), target)).toMatch(/^MINERAL SCAN\s*E$/u);
  expect(ability().querySelector('.tool-name')?.classList.contains('is-switch-blocked')).toBe(true);
  expect(target.querySelector<HTMLButtonElement>('.touch-brake')?.hidden).toBe(false);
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
  const { player, refresh } = start(false);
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
  expect(ability()).toBe(button);
});

test('a phone pilot picks equipment from the menu, and locked tools cannot be chosen', () => {
  const onequip = vi.fn();
  const { player, refresh } = start(true, onequip);
  const select = () => {
    const found = target.querySelector<HTMLSelectElement>('#equipment-select');
    if (!found) {
      throw new Error('Missing equipment menu');
    }
    return found;
  };
  const option = (value: string) => {
    const found = select().querySelector<HTMLOptionElement>(`option[value="${value}"]`);
    if (!found) {
      throw new Error(`Missing ${value}`);
    }
    return found;
  };
  expect(accessibleName(select(), target)).toBe('Equipment');
  expect(select().value).toBe('mineral_scan');
  expect(option('survey_probe').disabled).toBe(true);
  expect(option('survey_probe').textContent).toBe('Survey Probe (locked)');
  player.ship.equipment = ['survey_probe'];
  refresh();
  expect(option('survey_probe').disabled).toBe(false);
  expect(option('survey_probe').textContent).toBe('Survey Probe');
  select().value = 'survey_probe';
  select().dispatchEvent(new Event('change', { bubbles: true }));
  expect(onequip).toHaveBeenCalledExactlyOnceWith('survey_probe');
  // The menu keeps naming the equipped tool until the ship confirms the switch.
  flushSync();
  expect(select().value).toBe('mineral_scan');
  player.ship.scoutUtility = 'survey_probe';
  refresh();
  expect(select().value).toBe('survey_probe');
});

test('on desktop a ring around the ability button refills while the tool recharges', () => {
  const { player, refresh } = start(false);
  const ring = () => ability().querySelector('.recharge-ring');
  const energy = () => Number(ability().style.getPropertyValue('--action-energy'));
  expect(ring()).toBeNull();
  expect(energy()).toBe(1);
  player.ship.abilityCooldownFrames = 30;
  refresh();
  expect(ring()).not.toBeNull();
  const early = energy();
  expect(early).toBeGreaterThan(0);
  expect(early).toBeLessThan(1);
  player.ship.abilityCooldownFrames = 10;
  refresh();
  expect(energy()).toBeGreaterThan(early);
  player.ship.abilityCooldownFrames = 0;
  refresh();
  expect(ring()).toBeNull();
});

test('phones keep the ring by the ship, since the ability button stays hidden', () => {
  const { player, refresh } = start(true);
  player.ship.abilityCooldownFrames = 30;
  refresh();
  expect(ability().hidden).toBe(true);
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
      const brake = target.querySelector<HTMLButtonElement>('.touch-brake');
      if (!brake) {
        throw new Error('Missing brake button');
      }
      const focused = control === 'action button' ? brake : summary;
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
