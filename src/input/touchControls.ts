import { shipModule } from '../../shared/loadout';
import { playCue } from '../audio/soundEngine';
import { STEERING } from '../constants';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { canvasManager } from '../rendering/canvasSurface';
import { keysSeenThrough } from '../rendering/hud/hud';
import { getOpenGameOverlay, subscribeGameOverlay } from '../runtime/overlayState';
import { readShipToolsView } from '../runtime/shipTools';
import type { ShipToolsView } from '../runtime/uiTypes';
import {
  controlSources,
  notifyActionState,
  resetControlSources,
  setActionStateListener,
} from './controlSources';
import { FirePress } from './firePress';
import { reconcilePlayerInput, togglePlayerContourLock } from './keybindings';
import { takeControls } from './movementLock';
import { pointerHeadingFromCenter } from './pointerSteering';
import { readToolCycleNotice } from './toolCycleNotice';
import { readAbilityChrome } from './touchAbility';

type TouchInputHost = {
  canvas: HTMLCanvasElement;
  readInPlay: () => boolean;
  readTouchMode: () => boolean;
  onActionState: () => void;
  /** A still finger held on the pilot's own ship: the phone tool picker. */
  onShipLongPress: () => void;
};
export type TouchActionElements = {
  ability: HTMLButtonElement;
  contourLock: HTMLButtonElement;
  brake?: HTMLButtonElement;
};
export type ActionControlsView = {
  inPlay: boolean;
  touchMode: boolean;
  ability: ReturnType<typeof readAbilityChrome> & { pressed: boolean; disabled: boolean };
  contourLock: {
    /** What the button would do, or why it does nothing here; its own word never changes. */
    name: string;
    /** Something holds the ship off any line, as opposed to there being no line in reach. */
    blocked: boolean;
    active: boolean;
    disabled: boolean;
    pressed: boolean;
  };
  braking: boolean;
  /** A danger or a goal is behind the keys, so their glass clears for it. */
  seenThrough: boolean;
  /** The latest scroll attempt to switch tools; the desktop dock replays its reaction per attempt. */
  toolCycle: { count: number; changed: boolean };
  /** The kit's tools for the phone Tool chip. */
  tools: ShipToolsView['tools'];
  /** The drive and laser the ship flies with, named on the hangar button. */
  fitted: string;
};
type TouchControlDiagnostics = {
  pointerHeading: number | null;
  touchFire: boolean;
  steerPointerHeld: boolean;
  liveTouches: number | null;
};
/**
 * One finger steers the ship toward it. Lifted quickly where it landed, it is a tap: on the
 * pilot's own ship it uses the equipped tool, anywhere else it fires one shot. While Contour
 * Locked a flick hops lines. A second finger turns the press into a charge that fires the big
 * beam on release.
 */
type Gesture = {
  id: number;
  x: number;
  y: number;
  at: number;
  lockVersion: number;
  steeringEpoch: number;
  /** A second finger joined, so lifting this one is neither a tap nor a flick. */
  twoFinger: boolean;
  /** The finger landed on the pilot's own ship, so a tap uses the tool instead of firing. */
  onShip: boolean;
};
/** A finger lifted within this long, and within TAP_SLOP_PX of where it landed, fires one shot. */
const TAP_MAX_MS = 250;
const TAP_SLOP_PX = 12;
/** A flick, which hops lines while Contour Locked: quick, far enough and fast enough. */
const FLICK_MAX_MS = 220;
const FLICK_MIN_PX = 24;
const FLICK_MIN_PX_PER_MS = 0.25;
/** Hold this long, without dragging, on the ship to open the tool picker. */
const SHIP_LONG_PRESS_MS = 500;
/** A finger that drifts farther than this from where it landed is steering, not holding. */
const SHIP_LONG_PRESS_SLOP_PX = 10;
/**
 * The press must land within the hull's steering rest zone, where a tap never steers, plus
 * this margin for a fingertip that lands just off the hull.
 */
const SHIP_LONG_PRESS_MARGIN_PX = 12;
let host: TouchInputHost | null = null;
let longPress: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null =
  null;
let scope: AbortController | null = null;
let actionsScope: AbortController | null = null;
let unsubscribe: (() => void) | null = null;
let gesture: Gesture | null = null;
let firing: { id: number; press: FirePress } | null = null;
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
  firing?.press.end(false);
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
function cancelLongPress(): void {
  if (longPress) {
    clearTimeout(longPress.timer);
    longPress = null;
  }
}
function reset(): void {
  cancelLongPress();
  clearFire();
  const captured = [...captures.entries()];
  captures.clear();
  player()?.ship.finishWeaponCharge(false);
  gesture = null;
  firing = null;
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
function setTouchHeading(p: Player, heading: number | null): void {
  controlSources.pointerHeading = p.ship.contourLocked ? null : heading;
  reconcilePlayerInput(p);
}
function triggerTouchAbility(p: Player): boolean {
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
/** Why the Lock pad does nothing now, as its name ends; null when a tap locks on or releases. */
function contourLockIssue(p: Player | null): { why: string; blocked: boolean } | null {
  const obstacle = p?.ship.contourLockObstacle() ?? null;
  if (p === null || obstacle === 'destroyed') {
    return { why: ' while the ship is destroyed', blocked: false };
  }
  if (getOpenGameOverlay() !== null) {
    return { why: ' while a menu is open', blocked: false };
  }
  if (p.ship.contourLocked || obstacle === null) {
    return null;
  }
  if (obstacle === 'rock') {
    return { why: ' until the ship is clear of a rock', blocked: true };
  }
  return obstacle === 'not-free'
    ? { why: ' until the ship flies freely', blocked: true }
    : { why: ': approach a contour', blocked: false };
}
type LockIssue = ReturnType<typeof contourLockIssue>;
/** How long the Lock key goes on showing a line, or an obstacle, that has just gone. */
const LOCK_SHOWN_MS = 500;
let lockShown: { issue: LockIssue; trueAt: number } = { issue: null, trueAt: 0 };
/**
 * What the Lock key shows. Lines come and go under a ship in flight several times a second, so a line
 * in reach lights the key at once and it stays lit until every line has been out of reach for half a
 * second; an obstacle is held the same way. The press itself always asks the ship (`togglePlayerContourLock`).
 */
function shownLockIssue(p: Player | null, now: number): LockIssue {
  const issue = contourLockIssue(p);
  if (
    issue === null ||
    issue.why === lockShown.issue?.why ||
    now - lockShown.trueAt >= LOCK_SHOWN_MS ||
    now < lockShown.trueAt ||
    !flightActionActive()
  ) {
    lockShown = { issue, trueAt: now };
  }
  return lockShown.issue;
}
export function readActionControls(p: Player | null): ActionControlsView {
  const ability = p
    ? readAbilityChrome(p.ship)
    : {
        name: 'Ability',
        ready: false,
        active: false,
        cooling: false,
        unavailable: true,
        contextual: false,
        energy: 0,
      };
  const locked = Boolean(p?.ship.contourLocked);
  const lockIssue = shownLockIssue(p, performance.now());
  const actionsLive = flightActionActive();
  const toolCycle = readToolCycleNotice();
  return {
    inPlay: host?.readInPlay() ?? false,
    touchMode: host?.readTouchMode() ?? false,
    ability: {
      ...ability,
      pressed: abilityPressed,
      disabled: !actionsLive || !ability.ready,
    },
    contourLock: {
      name:
        lockIssue !== null
          ? `Contour Lock unavailable${lockIssue.why}`
          : locked
            ? 'Release lock'
            : 'Contour Lock: lock onto the nearest contour',
      blocked: lockIssue?.blocked ?? false,
      active: locked,
      disabled: lockIssue !== null,
      pressed: contourPressed,
    },
    braking: controlSources.brakeHeld,
    seenThrough: keysSeenThrough(),
    toolCycle: { count: toolCycle.count, changed: toolCycle.changed },
    tools: p ? readShipToolsView().tools : [],
    fitted: p
      ? [p.ship.loadout.engine, p.ship.loadout.laser].map((id) => shipModule(id).name).join(' · ')
      : '',
  };
}
function steerToward(p: Player, clientX: number, clientY: number): void {
  if (!host) {
    return;
  }
  const rect = host.canvas.getBoundingClientRect();
  // CSS pixels keep the resting zone the same physical size at every device DPR.
  // The camera may frame the ship off-centre; steering is measured from the ship.
  const offset = canvasManager.shipScreenOffset();
  const dx = clientX - rect.left - rect.width / 2 - offset.x;
  const dy = clientY - rect.top - rect.height / 2 - offset.y;
  setTouchHeading(p, pointerHeadingFromCenter(dx, dy, p.ship.r));
}
/** A second finger on the playfield charges the beam; lifting either finger fires it. */
function beginTwoFingerCharge(p: Player, g: Gesture, id: number): void {
  cancelLongPress();
  g.twoFinger = true;
  const charge: { id: number; press: FirePress } = {
    id,
    press: new FirePress(p, () => firing === charge && touchInputActive()),
  };
  firing = charge;
}
function down(ev: PointerEvent): void {
  if (!touchInputActive() || ev.pointerType !== 'touch' || ev.target !== host?.canvas) {
    return;
  }
  const p = player();
  if (!p || p.ship.health <= 0 || p.ship.exploding) {
    return;
  }
  takeControls();
  ev.preventDefault();
  live.add(ev.pointerId);
  capture(host.canvas, ev.pointerId);
  // Only the first finger steers; a second one charges, and any more are ignored.
  if (gesture) {
    if (!firing) {
      beginTwoFingerCharge(p, gesture, ev.pointerId);
      notify();
    }
    return;
  }
  gesture = {
    id: ev.pointerId,
    x: ev.clientX,
    y: ev.clientY,
    at: ev.timeStamp,
    lockVersion: p.ship.contourLockInputVersion,
    steeringEpoch: controlSources.steeringEpoch,
    twoFinger: false,
    onShip: onOwnShip(p, ev.clientX, ev.clientY),
  };
  steerToward(p, ev.clientX, ev.clientY);
  armShipLongPress(p, ev);
  notify();
}
/** The local ship sits at the playfield's centre plus the camera's framing offset. */
function onOwnShip(p: Player, clientX: number, clientY: number): boolean {
  if (!host) {
    return false;
  }
  const rect = host.canvas.getBoundingClientRect();
  // The camera may frame the ship off-centre; steering is measured from the ship.
  const offset = canvasManager.shipScreenOffset();
  const dx = clientX - rect.left - rect.width / 2 - offset.x;
  const dy = clientY - rect.top - rect.height / 2 - offset.y;
  const restZone = Math.max(STEERING.DEAD_ZONE_PX, p.ship.r * canvasManager.presentedWorldScale());
  return Math.hypot(dx, dy) <= restZone + SHIP_LONG_PRESS_MARGIN_PX;
}
function armShipLongPress(p: Player, ev: PointerEvent): void {
  cancelLongPress();
  if (!onOwnShip(p, ev.clientX, ev.clientY)) {
    return;
  }
  const id = ev.pointerId;
  longPress = {
    id,
    x: ev.clientX,
    y: ev.clientY,
    timer: setTimeout(() => {
      longPress = null;
      const pilot = player();
      if (
        gesture?.id !== id ||
        !touchInputActive() ||
        !pilot ||
        pilot.ship.health <= 0 ||
        pilot.ship.exploding
      ) {
        return;
      }
      // The hold becomes the picker, not a steer or a flick when the finger lifts.
      gesture = null;
      setTouchHeading(pilot, null);
      host?.onShipLongPress();
    }, SHIP_LONG_PRESS_MS),
  };
}
function move(ev: PointerEvent): void {
  if (
    longPress?.id === ev.pointerId &&
    Math.hypot(ev.clientX - longPress.x, ev.clientY - longPress.y) > SHIP_LONG_PRESS_SLOP_PX
  ) {
    cancelLongPress();
  }
  const p = player();
  const g = gesture;
  if (!p || !g || g.id !== ev.pointerId) {
    return;
  }
  // A Contour Lock toggle retires the finger's steering until it lifts.
  if (g.steeringEpoch === controlSources.steeringEpoch) {
    steerToward(p, ev.clientX, ev.clientY);
  }
}
function up(ev: PointerEvent): void {
  live.delete(ev.pointerId);
  if (longPress?.id === ev.pointerId) {
    cancelLongPress();
  }
  // Release capture after state transitions to avoid replaying pointer completion.
  queueMicrotask(() => release(ev.pointerId));
  // Lifting either finger of a two-finger press ends the charge: a held charge fires the beam,
  // a quick two-finger tap fires one ordinary shot.
  if (firing && (firing.id === ev.pointerId || gesture?.id === ev.pointerId)) {
    const f = firing;
    firing = null;
    const tapped = f.press.end(ev.type === 'pointerup' && touchInputActive());
    if (tapped && ev.type === 'pointerup') {
      shootIfFlying();
    }
    if (f.id === ev.pointerId) {
      notify();
      return;
    }
  }
  const g = gesture;
  if (!g) {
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
  if (ev.type !== 'pointerup' || !touchInputActive() || g.twoFinger) {
    notify();
    return;
  }
  const duration = ev.timeStamp - g.at;
  const dx = ev.clientX - g.x,
    dy = ev.clientY - g.y;
  const distance = Math.hypot(dx, dy);
  const flicked =
    duration > 0 &&
    duration <= FLICK_MAX_MS &&
    distance >= FLICK_MIN_PX &&
    distance / duration >= FLICK_MIN_PX_PER_MS;
  if (flicked && p.ship.contourLocked) {
    if (p.ship.contourLockInputVersion === g.lockVersion) {
      const hopped = p.ship.hopContour({ x: dx, y: dy });
      playCue(hopped ? 'contour-flick' : 'contour-blocked');
    }
  } else if (!flicked && duration <= TAP_MAX_MS && distance <= TAP_SLOP_PX) {
    if (g.onShip) {
      triggerTouchAbility(p);
    } else {
      shootIfFlying();
    }
  }
  notify();
}
function shootIfFlying(): void {
  const p = player();
  if (p && touchInputActive() && p.ship.health > 0 && !p.ship.exploding) {
    p.ship.shoot();
  }
}
export function initializeTouchControls(input: TouchInputHost): void {
  disposeTouchControls();
  host = input;
  setActionStateListener(input.onActionState);
  scope = new AbortController();
  const signal = scope.signal;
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
        cancelLongPress();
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
          clearFire();
          firing = null;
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
        if (element !== elements.contourLock && element.getAttribute('aria-disabled') === 'true') {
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
        takeControls();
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
      // With no menu in the way, a press that cannot lock still says so at the ship.
      if (p && getOpenGameOverlay() === null) {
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
    () => {},
    (v) => {
      if (v) {
        takeControls();
      }
      controlSources.brakeHeld = v;
      const p = player();
      if (p) {
        reconcilePlayerInput(p);
      }
    }
  );
  return () => {
    owner.abort();
    if (actionsScope === owner) {
      reset();
      actionsScope = null;
    }
  };
}
