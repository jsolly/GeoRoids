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
import { reconcilePlayerInput, togglePlayerContourLock, turnsAwayFrom } from './keybindings';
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
    /** Whether it looks ready, which outlasts a lost line by half a second (`lockKeyLit`). */
    lit: boolean;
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
 * One finger steers the ship toward it for as long as it is down (`steer`). Lifted quickly where it
 * landed, it is a tap: on the pilot's own ship it uses the equipped tool, anywhere else it fires
 * one shot. While Contour Locked a flick hops lines. A second finger turns the press into a charge
 * that fires the big beam on release.
 */
type Gesture = {
  id: number;
  x: number;
  y: number;
  at: number;
  /** Where the finger is now, in client pixels. */
  now: { x: number; y: number };
  lockVersion: number;
  /** A second finger, a menu or a wreck came in between: lifting this one is no tap or flick. */
  steersOnly: boolean;
  /**
   * Where the finger was when cargo stopped the ship at a furnace, until it moves to turn the ship
   * or the stop ends: the turn it was still making must not take the ship off again.
   */
  dockedAt: { x: number; y: number } | null;
  /** Whether the ship was at a cargo stop when this finger was last asked. */
  stopped: boolean;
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
/** A finger still down that is not steering, as after the phone turned: it steers once it moves. */
let idleFinger: number | null = null;
let firing: { id: number; press: FirePress } | null = null;
const captures = new Map<number, HTMLElement>();
let abilityPressed = false;
let contourPressed = false;
/** The fingers down on the playfield. */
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
/** Ends what the held fingers do; one that steers goes on steering once the ship may turn again. */
function endHeldActions(): void {
  cancelLongPress();
  clearFire();
  player()?.ship.finishWeaponCharge(false);
  firing = null;
  abilityPressed = false;
  contourPressed = false;
  if (gesture) {
    gesture.steersOnly = true;
  }
  resetControlSources();
  for (const id of [...captures.keys()]) {
    if (id !== gesture?.id) {
      release(id);
    }
  }
  notify();
}
/** The finger stops steering although it is still down. */
function idleGesture(): void {
  if (gesture) {
    idleFinger = gesture.id;
    gesture = null;
  }
}
/** Lets go of everything: a finger may have been lifted unseen, so none steers until it moves. */
function reset(): void {
  idleGesture();
  endHeldActions();
}
function stopSteering(p: Player): void {
  controlSources.pointerHeading = null;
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
    endHeldActions();
    return;
  }
  if (host && !host.readInPlay()) {
    reset();
  } else if (host && !host.readTouchMode() && (gesture || firing)) {
    reset();
  }
  steer(p);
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
/** How long the Lock key stays lit after the line it was lit for has gone. */
const LOCK_LIT_MS = 500;
let lockLitAt = Number.NEGATIVE_INFINITY;
/**
 * Whether the Lock key looks ready. Lines come and go under a ship in flight several times a second,
 * so a line in reach lights the key at once and it stays lit until every line has been out of reach
 * for half a second. Only its look waits: its words and the press always ask the ship.
 */
function lockKeyLit(ready: boolean, now: number): boolean {
  if (ready) {
    lockLitAt = now;
  } else if (!flightActionActive()) {
    lockLitAt = Number.NEGATIVE_INFINITY;
  }
  const since = now - lockLitAt;
  return since >= 0 && since < LOCK_LIT_MS;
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
  const lockIssue = contourLockIssue(p);
  const lockLit = lockKeyLit(lockIssue === null, performance.now());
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
      blocked: !lockLit && (lockIssue?.blocked ?? false),
      lit: lockLit,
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
/** A client point as seen from the ship, in CSS pixels: the camera may frame the ship off-centre. */
function fromShip({ x, y }: { x: number; y: number }): { x: number; y: number } | null {
  if (!host) {
    return null;
  }
  const rect = host.canvas.getBoundingClientRect();
  const offset = canvasManager.shipScreenOffset();
  return {
    x: x - rect.left - rect.width / 2 - offset.x,
    y: y - rect.top - rect.height / 2 - offset.y,
  };
}
/** The way a finger at a client point points the ship; null too close to the hull to tell. */
function headingTo(p: Player, finger: { x: number; y: number }): number | null {
  const point = fromShip(finger);
  return point && pointerHeadingFromCenter(point.x, point.y, p.ship.r);
}
/**
 * Every step the ship turns toward the finger that is down, moving or still, until it points there.
 * A caught line or a cargo stop only holds that back: the same finger steers again after it.
 */
function steer(p: Player): void {
  const g = gesture;
  if (!g || !touchInputActive()) {
    reconcilePlayerInput(p);
    return;
  }
  // A ship the server moved can be stopped before its finger is asked.
  noteCargoStop(p, g);
  const heading = p.ship.contourLocked ? null : headingTo(p, g.now);
  if (g.dockedAt && steersOffDock(p, g.dockedAt, heading)) {
    g.dockedAt = null;
  }
  controlSources.pointerHeading = g.dockedAt ? null : heading;
  reconcilePlayerInput(p);
  noteCargoStop(p, g);
}
function noteCargoStop(p: Player, g: Gesture): void {
  if (!p.ship.cargoHover) {
    g.dockedAt = null;
  } else if (!g.stopped) {
    g.dockedAt = { ...g.now };
  }
  g.stopped = p.ship.cargoHover;
}
/**
 * Whether the finger has moved to turn the ship since a cargo stop caught it at `dockedAt`. Both
 * places are read from the ship as the camera shows it now, which swings back over a ship that stops.
 */
function steersOffDock(
  p: Player,
  dockedAt: { x: number; y: number },
  heading: number | null
): boolean {
  const before = headingTo(p, dockedAt);
  return before !== null && turnsAwayFrom(before, heading);
}
/** A second finger on the playfield charges the beam; lifting either finger fires it. */
function beginTwoFingerCharge(p: Player, g: Gesture, id: number): void {
  cancelLongPress();
  g.steersOnly = true;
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
  if (!p) {
    return;
  }
  // A finger put down on a wreck waits for the next ship, and does nothing else.
  const wrecked = p.ship.health <= 0 || p.ship.exploding;
  takeControls();
  ev.preventDefault();
  live.add(ev.pointerId);
  capture(host.canvas, ev.pointerId);
  // Only the first finger steers; a second one charges, and any more are ignored.
  if (gesture) {
    if (!firing && !wrecked) {
      beginTwoFingerCharge(p, gesture, ev.pointerId);
      notify();
    }
    return;
  }
  gesture = { ...beginGesture(p, ev), steersOnly: wrecked };
  steer(p);
  if (!wrecked) {
    armShipLongPress(p, ev);
  }
  notify();
}
function beginGesture(p: Player, ev: PointerEvent): Gesture {
  idleFinger = null;
  return {
    id: ev.pointerId,
    x: ev.clientX,
    y: ev.clientY,
    at: ev.timeStamp,
    now: { x: ev.clientX, y: ev.clientY },
    lockVersion: p.ship.contourLockInputVersion,
    steersOnly: false,
    dockedAt: null,
    stopped: p.ship.cargoHover,
    onShip: onOwnShip(p, ev.clientX, ev.clientY),
  };
}
function onOwnShip(p: Player, clientX: number, clientY: number): boolean {
  const point = fromShip({ x: clientX, y: clientY });
  const restZone = Math.max(STEERING.DEAD_ZONE_PX, p.ship.r * canvasManager.presentedWorldScale());
  return point !== null && Math.hypot(point.x, point.y) <= restZone + SHIP_LONG_PRESS_MARGIN_PX;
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
      idleGesture();
      stopSteering(pilot);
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
  if (!p) {
    return;
  }
  if (ev.pointerId === idleFinger && touchInputActive() && host) {
    capture(host.canvas, ev.pointerId);
    gesture = { ...beginGesture(p, ev), steersOnly: true };
  }
  if (gesture?.id === ev.pointerId) {
    gesture.now = { x: ev.clientX, y: ev.clientY };
    steer(p);
  }
}
function up(ev: PointerEvent): void {
  live.delete(ev.pointerId);
  if (idleFinger === ev.pointerId) {
    idleFinger = null;
  }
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
  // The finger that stays down of a two-finger press takes over the steering.
  idleFinger = live.values().next().value ?? null;
  const p = player();
  if (!p) {
    return;
  }
  // Lifting the finger keeps the current heading; cruise carries on.
  stopSteering(p);
  if (ev.type !== 'pointerup' || !touchInputActive() || g.steersOnly) {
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
        const p = player();
        if (gesture && p) {
          stopSteering(p);
        }
        gesture = null;
        idleFinger = null;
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
      endHeldActions();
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
  idleFinger = null;
  live.clear();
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
