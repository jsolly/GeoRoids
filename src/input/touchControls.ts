import { GAME } from '../../shared/constants/gameplay';
import { PLAYER_SHIELD } from '../../shared/playerShield';
import { playFeedback } from '../audio/feedbackSounds';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { getOpenGameOverlay, subscribeGameOverlay } from '../runtime/overlayState';
import {
  controlSources,
  notifyActionState,
  resetControlSources,
  setActionStateListener,
} from './controlSources';
import { reconcilePlayerInput, togglePlayerContourLock } from './keybindings';
import {
  actionsForTarget,
  chooseObjectAction,
  interactionTargets,
  type ObjectAction,
  type ObjectMenu,
  objectMenuAt,
} from './objectActions';
import { pointerHeadingFromCenter } from './pointerSteering';
import { type OwnedToolSlot, readOwnedToolSlots } from './toolSwitching';
import { readAbilityChrome } from './touchAbility';

export type TouchInputHost = {
  canvas: HTMLCanvasElement;
  readInPlay: () => boolean;
  readTouchMode: () => boolean;
  onActionState: () => void;
};
export type TouchActionElements = {
  ability: HTMLButtonElement;
  contourLock: HTMLButtonElement;
  fire?: HTMLButtonElement;
  brake?: HTMLButtonElement;
  shield?: HTMLButtonElement;
};
export type ActionControlsView = {
  inPlay: boolean;
  touchMode: boolean;
  ability: ReturnType<typeof readAbilityChrome> & { pressed: boolean; disabled: boolean };
  tools?: readonly OwnedToolSlot[];
  contourLock: {
    label: string;
    name: string;
    active: boolean;
    disabled: boolean;
    pressed: boolean;
  };
  status: string;
  braking: boolean;
  shield?: { active: boolean; ratio: number; disabled: boolean; seconds: number };
  menu?: ObjectMenu | null;
};
export type TouchControlDiagnostics = {
  pointerHeading: number | null;
  touchFire: boolean;
  steerPointerHeld: boolean;
  liveTouches: number | null;
};
/** One finger steers the ship toward it; a brisk flick while Contour Locked hops lines. */
type Gesture =
  | {
      kind: 'steer';
      id: number;
      x: number;
      y: number;
      at: number;
      lockVersion: number;
      steeringEpoch: number;
    }
  | { kind: 'shield'; ids: Set<number> };
let host: TouchInputHost | null = null;
let scope: AbortController | null = null;
let actionsScope: AbortController | null = null;
let unsubscribe: (() => void) | null = null;
let gesture: Gesture | null = null;
let fireTimer: ReturnType<typeof setTimeout> | null = null;
let firing: { id: number; charging: boolean } | null = null;
let menu: ObjectMenu | null = null;
const captures = new Map<number, HTMLElement>();
let abilityPressed = false;
let contourPressed = false;
const live = new Set<number>();
const notify = () => notifyActionState();
const player = () => PlayerManager.getInstance().getLocalPlayer();
function flightActionActive(): boolean {
  return Boolean(host?.readInPlay() && getOpenGameOverlay() === null);
}
function touchInputActive(): boolean {
  return Boolean(flightActionActive() && host?.readTouchMode());
}
function clearFire(): void {
  if (fireTimer !== null) {
    clearTimeout(fireTimer);
  }
  fireTimer = null;
}
function release(id: number): void {
  const element = captures.get(id);
  captures.delete(id);
  if (element?.hasPointerCapture?.(id)) {
    element.releasePointerCapture(id);
  }
}
function capture(element: HTMLElement, id: number): void {
  captures.set(id, element);
  element.setPointerCapture?.(id);
}
function reset(): void {
  clearFire();
  const captured = [...captures.entries()];
  captures.clear();
  player()?.ship.finishWeaponCharge(false);
  gesture = null;
  firing = null;
  menu = null;
  live.clear();
  abilityPressed = false;
  contourPressed = false;
  resetControlSources();
  for (const [id, element] of captured) {
    if (element.hasPointerCapture?.(id)) {
      element.releasePointerCapture(id);
    }
  }
  notify();
}
export function setTouchHeading(p: Player, heading: number | null): void {
  controlSources.pointerHeading = p.ship.contourLocked ? null : heading;
  reconcilePlayerInput(p);
}
export function setTouchFire(p: Player, held: boolean): void {
  controlSources.touchFire =
    held && p.ship.health > 0 && !p.ship.exploding && getOpenGameOverlay() === null;
  if (controlSources.touchFire) {
    p.ship.shoot();
  } else {
    p.ship.canShoot = true;
  }
}
export function triggerTouchAbility(p: Player): boolean {
  return (
    getOpenGameOverlay() === null &&
    p.ship.health > 0 &&
    !p.ship.exploding &&
    p.ship.activateAbility()
  );
}
export function tickTouchControls(p: Player): void {
  if (p.ship.health <= 0 || p.ship.exploding) {
    reset();
    return;
  }
  if (host && !host.readInPlay()) {
    reset();
  } else if (host && !host.readTouchMode() && (gesture || firing)) {
    reset();
  }
  reconcilePlayerInput(p);
}
export function readTouchControlDiagnostics(): TouchControlDiagnostics {
  return {
    pointerHeading: controlSources.pointerHeading,
    touchFire: controlSources.touchFire,
    steerPointerHeld: gesture !== null,
    liveTouches: live.size,
  };
}
export function readActionControls(p: Player | null): ActionControlsView {
  const alive = p !== null && p.ship.health > 0 && !p.ship.exploding;
  const ability = p
    ? readAbilityChrome(p.ship)
    : {
        label: 'Ability',
        name: 'Ability',
        ready: false,
        active: false,
        cooling: false,
        unavailable: true,
        cooldownRatio: 0,
      };
  const locked = Boolean(p?.ship.contourLocked);
  const actionsLive = flightActionActive();
  return {
    inPlay: host?.readInPlay() ?? false,
    touchMode: host?.readTouchMode() ?? false,
    ability: {
      ...ability,
      pressed: abilityPressed,
      disabled: !actionsLive || !ability.ready,
    },
    tools: readOwnedToolSlots(p?.ship),
    contourLock: {
      label: locked ? 'RELEASE LOCK' : 'CONTOUR LOCK',
      name: locked
        ? 'Release lock'
        : !alive
          ? 'Contour Lock unavailable while the ship is destroyed'
          : (p?.ship.canLockContour() ?? false) === false
            ? 'Contour Lock unavailable: approach a contour'
            : 'Contour Lock: lock onto the nearest contour',
      active: locked,
      disabled:
        !alive || getOpenGameOverlay() !== null || !(locked || (p?.ship.canLockContour() ?? false)),
      pressed: contourPressed,
    },
    status: controlSources.actionStatus,
    braking: controlSources.brakeHeld,
    shield: {
      active: (p?.ship.shieldFrames ?? 0) > 0,
      seconds: Math.ceil(
        ((p?.ship.shieldFrames ?? 0) > 0
          ? (p?.ship.shieldFrames ?? 0)
          : (p?.ship.shieldCooldownFrames ?? 0)) / GAME.FPS
      ),
      ratio: (p?.ship.shieldCooldownFrames ?? 0) / PLAYER_SHIELD.cooldownFrames,
      disabled: !actionsLive || !alive || (p?.ship.shieldCooldownFrames ?? 0) > 0,
    },
    menu,
  };
}
export function activateObjectMenuAction(action: ObjectAction): void {
  const p = player();
  const selected = menu;
  if (!p || !selected?.actions.some((a) => a.action === action && !a.disabled)) {
    return;
  }
  controlSources.actionStatus = chooseObjectAction(p, selected.target, action);
  menu = null;
  notify();
}
export function openObjectMenuAt(p: Player, clientX: number, clientY: number): boolean {
  if (getOpenGameOverlay() !== null || p.ship.health <= 0 || p.ship.exploding) {
    return false;
  }
  controlSources.actionStatus = '';
  menu = objectMenuAt(p, clientX, clientY);
  notify();
  return true;
}
export function hasOpenObjectMenu(): boolean {
  return menu !== null;
}
export function dismissObjectMenu(): void {
  if (menu === null) {
    return;
  }
  menu = null;
  notify();
}
/** Keyboard pilots can inspect and cycle the same visible targets as a desktop right-click. */
export function cycleObjectMenuTarget(): void {
  const p = player();
  if (
    !p ||
    p.ship.health <= 0 ||
    p.ship.exploding ||
    !host?.readInPlay() ||
    getOpenGameOverlay() !== null
  ) {
    return;
  }
  const targets = interactionTargets(p);
  const index = targets.findIndex((candidate) => candidate.id === menu?.target.id);
  const target = targets[index + 1] ?? targets[0];
  if (!target) {
    controlSources.actionStatus = 'No visible objects';
    menu = null;
  } else {
    const rect = host.canvas.getBoundingClientRect();
    menu = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      target,
      actions: actionsForTarget(p, target),
    };
  }
  notify();
}
function steerToward(p: Player, clientX: number, clientY: number): void {
  if (!host) {
    return;
  }
  const rect = host.canvas.getBoundingClientRect();
  // CSS pixels keep the resting zone the same physical size at every device DPR.
  const dx = clientX - rect.left - rect.width / 2;
  const dy = clientY - rect.top - rect.height / 2;
  setTouchHeading(p, pointerHeadingFromCenter(dx, dy, p.ship.r));
}
function down(ev: PointerEvent): void {
  if (!touchInputActive() || ev.pointerType !== 'touch' || ev.target !== host?.canvas) {
    return;
  }
  const p = player();
  if (!p || p.ship.health <= 0 || p.ship.exploding) {
    return;
  }
  ev.preventDefault();
  live.add(ev.pointerId);
  capture(host.canvas, ev.pointerId);
  if (gesture) {
    const ids = gesture.kind === 'shield' ? gesture.ids : new Set([gesture.id]);
    ids.add(ev.pointerId);
    if (gesture.kind !== 'shield') {
      setTouchHeading(p, null);
      p.ship.activateShield();
    }
    gesture = { kind: 'shield', ids };
    notify();
    return;
  }
  controlSources.actionStatus = '';
  gesture = {
    kind: 'steer',
    id: ev.pointerId,
    x: ev.clientX,
    y: ev.clientY,
    at: ev.timeStamp,
    lockVersion: p.ship.contourLockInputVersion,
    steeringEpoch: controlSources.steeringEpoch,
  };
  steerToward(p, ev.clientX, ev.clientY);
  notify();
}
function move(ev: PointerEvent): void {
  const p = player();
  const g = gesture;
  if (!p || !g || g.kind !== 'steer' || g.id !== ev.pointerId) {
    return;
  }
  // A Contour Lock toggle retires the finger's steering until it lifts.
  if (g.steeringEpoch === controlSources.steeringEpoch) {
    steerToward(p, ev.clientX, ev.clientY);
  }
}
function up(ev: PointerEvent): void {
  live.delete(ev.pointerId);
  // Release capture after state transitions to avoid replaying pointer completion.
  queueMicrotask(() => release(ev.pointerId));
  if (firing?.id === ev.pointerId) {
    const f = firing;
    firing = null;
    clearFire();
    const p = player();
    if (p) {
      if (f.charging) {
        p.ship.finishWeaponCharge(ev.type === 'pointerup');
      } else if (
        ev.type === 'pointerup' &&
        touchInputActive() &&
        p.ship.health > 0 &&
        !p.ship.exploding
      ) {
        p.ship.shoot();
      }
    }
    notify();
    return;
  }
  const g = gesture;
  if (!g) {
    return;
  }
  if (g.kind === 'shield') {
    g.ids.delete(ev.pointerId);
    if (!g.ids.size) {
      gesture = null;
    }
    return;
  }
  if (g.id !== ev.pointerId) {
    return;
  }
  gesture = null;
  const p = player();
  if (!p) {
    return;
  }
  // Lifting the finger keeps the current heading; cruise carries on.
  setTouchHeading(p, null);
  if (ev.type !== 'pointerup' || !touchInputActive()) {
    notify();
    return;
  }
  const duration = ev.timeStamp - g.at;
  const dx = ev.clientX - g.x,
    dy = ev.clientY - g.y;
  const distance = Math.hypot(dx, dy);
  if (
    p.ship.contourLocked &&
    p.ship.contourLockInputVersion === g.lockVersion &&
    duration > 0 &&
    duration <= 220 &&
    distance >= 24 &&
    distance / duration >= 0.25
  ) {
    const hopped = p.ship.hopContour({ x: dx, y: dy });
    playFeedback(hopped ? 'contourFlickSuccess' : 'contourFlickBlocked');
  }
  notify();
}
export function initializeTouchControls(input: TouchInputHost): void {
  disposeTouchControls();
  host = input;
  setActionStateListener(input.onActionState);
  scope = new AbortController();
  const signal = scope.signal;
  document.addEventListener(
    'keydown',
    (ev) => {
      if (!host?.readInPlay() || getOpenGameOverlay() !== null) {
        return;
      }
      if (ev.code === 'Escape' && menu) {
        ev.preventDefault();
        dismissObjectMenu();
      } else if (
        ev.code === 'KeyO' &&
        !ev.repeat &&
        !(
          ev.target instanceof Element &&
          ev.target.closest('input, textarea, select, button, summary, a[href], [contenteditable]')
        )
      ) {
        ev.preventDefault();
        cycleObjectMenuTarget();
      }
    },
    { signal }
  );
  document.addEventListener('pointerdown', down, { capture: true, passive: false, signal });
  document.addEventListener('pointermove', move, { passive: false, signal });
  document.addEventListener('pointerup', up, { signal });
  document.addEventListener('pointercancel', up, { signal });
  document.addEventListener(
    'lostpointercapture',
    (ev) => {
      if (live.has(ev.pointerId)) {
        return;
      }
      up(ev);
    },
    { signal }
  );
  document.addEventListener(
    'touchend',
    (ev) => {
      if (ev.touches.length === 0) {
        if (gesture) {
          const p = player();
          if (p) {
            setTouchHeading(p, null);
          }
        }
        gesture = null;
        live.clear();
        if (firing) {
          const id = firing.id;
          firing = null;
          clearFire();
          player()?.ship.finishWeaponCharge(false);
          release(id);
        }
        for (const id of [...captures.keys()]) {
          release(id);
        }
      }
    },
    { signal }
  );
  document.addEventListener('touchcancel', () => reset(), { signal });
  for (const event of ['blur', 'pagehide', 'playViewOff', 'orientationchange']) {
    window.addEventListener(event, () => reset(), { signal });
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        reset();
      }
    },
    { signal }
  );
  unsubscribe = subscribeGameOverlay((overlay) => {
    if (overlay !== null) {
      reset();
    }
  });
  notify();
}
export function disposeTouchControls(): void {
  scope?.abort();
  actionsScope?.abort();
  unsubscribe?.();
  unsubscribe = null;
  if (host) {
    reset();
  }
  setActionStateListener(null);
  host = null;
  scope = null;
  actionsScope = null;
}
export function mountTouchActionControls(elements: TouchActionElements): () => void {
  actionsScope?.abort();
  const owner = new AbortController();
  actionsScope = owner;
  const signal = owner.signal;
  const bindButton = (
    element: HTMLButtonElement | undefined,
    run: () => void,
    pressed: (value: boolean) => void
  ) => {
    let held: number | null = null;
    element?.addEventListener(
      'pointerdown',
      (ev) => {
        if (ev.pointerType !== 'touch' && ev.button !== 0) {
          return;
        }
        if (!flightActionActive() && element !== elements.contourLock) {
          return;
        }
        if (element.disabled || element.getAttribute('aria-disabled') === 'true') {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        held = ev.pointerId;
        capture(element, ev.pointerId);
        pressed(true);
        run();
        notify();
      },
      { signal }
    );
    const finish = (ev: PointerEvent) => {
      if (held !== ev.pointerId) {
        return;
      }
      held = null;
      pressed(false);
      release(ev.pointerId);
      notify();
    };
    element?.addEventListener('pointerup', finish, { signal });
    element?.addEventListener('pointercancel', finish, { signal });
    element?.addEventListener('lostpointercapture', finish, { signal });
    element?.addEventListener(
      'click',
      (ev) => {
        ev.stopPropagation();
        if (ev.detail === 0 && (flightActionActive() || element === elements.contourLock)) {
          run();
          notify();
        }
      },
      { signal }
    );
  };
  bindButton(
    elements.ability,
    () => {
      const p = player();
      if (p) {
        triggerTouchAbility(p);
      }
    },
    (v) => {
      abilityPressed = v;
    }
  );
  bindButton(
    elements.contourLock,
    () => {
      const p = player();
      if (p && !readActionControls(p).contourLock.disabled) {
        togglePlayerContourLock(p);
      }
    },
    (v) => {
      contourPressed = v;
    }
  );
  // Brake holds only while pressed: auto-thrust resumes the moment it is released.
  bindButton(
    elements.brake,
    () => {
      controlSources.actionStatus = '';
    },
    (v) => {
      controlSources.brakeHeld = v;
      const p = player();
      if (p) {
        reconcilePlayerInput(p);
      }
    }
  );
  bindButton(
    elements.shield,
    () => player()?.ship.activateShield(),
    () => {}
  );
  elements.fire?.addEventListener(
    'pointerdown',
    (ev) => {
      if (!touchInputActive() || firing) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      const p = player();
      if (!p || p.ship.health <= 0) {
        return;
      }
      if (elements.fire) {
        capture(elements.fire, ev.pointerId);
      }
      firing = { id: ev.pointerId, charging: false };
      fireTimer = setTimeout(() => {
        if (firing) {
          firing.charging = true;
          p.ship.beginWeaponCharge();
        }
      }, 220);
    },
    { signal }
  );
  elements.fire?.addEventListener(
    'lostpointercapture',
    (ev) => {
      if (firing?.id === ev.pointerId) {
        clearFire();
        firing = null;
        player()?.ship.finishWeaponCharge(false);
      }
    },
    { signal }
  );
  elements.fire?.addEventListener(
    'click',
    (ev) => {
      if (ev.detail === 0 && touchInputActive()) {
        player()?.ship.shoot();
      }
    },
    { signal }
  );
  return () => {
    owner.abort();
    if (actionsScope === owner) {
      reset();
      actionsScope = null;
    }
  };
}

export function selectedObjectId(): string | null {
  return menu?.target.id ?? null;
}
