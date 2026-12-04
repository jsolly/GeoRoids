import { sampleGradient } from '../../shared/heightfield';
import { getTerrainField } from '../../shared/terrainField';
import { playFeedback } from '../audio/feedbackSounds';
import type { Player } from '../entities/player/Player';
import { beginNavigation, stopNavigation } from '../entities/ship/navigation';
import { canvasManager } from '../rendering/canvasSurface';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { shouldUseTouchControls } from '../ui/viewportChrome';
import { controlSources, notifyActionState } from './controlSources';
import { isSpaceChargeAiming, reconcilePlayerInput } from './keybindings';
import { worldPoint } from './objectActions';
import { pointerHeadingFromCenter } from './pointerSteering';
import { cycleOwnedTool } from './toolSwitching';
import { dismissObjectMenu, hasOpenObjectMenu, openObjectMenuAt } from './touchControls';

const DRAG_THRESHOLD_PX = 12;
const FLICK_MAX_MS = 220;
const FLICK_MIN_PX = 24;
const FLICK_MIN_SPEED = 0.25;
const WHEEL_STEP_THRESHOLD = 40;
const WHEEL_RESET_MS = 180;

type LeftGesture = {
  id: number;
  x: number;
  y: number;
  at: number;
  kind: 'pending' | 'aiming' | 'flick';
  lockVersion: number;
  canvas: HTMLCanvasElement;
};

let leftGesture: LeftGesture | null = null;
let wheelAccum = 0;
let lastWheelAt = -Infinity;

function isSyntheticTouchMouse(ev: MouseEvent): boolean {
  return Boolean(
    (ev as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities
      ?.firesTouchEvents
  );
}

function isTouchPointer(ev: MouseEvent | PointerEvent): boolean {
  return (
    isSyntheticTouchMouse(ev) ||
    ('pointerType' in ev && typeof ev.pointerType === 'string' && ev.pointerType === 'touch')
  );
}

function desktopMouseAllowed(player: Player): boolean {
  return (
    !shouldUseTouchControls() &&
    getOpenGameOverlay() === null &&
    player.ship.health > 0 &&
    !player.ship.exploding
  );
}

function headingFromClientPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  hullRadius: number
): number | null {
  const rect = canvas.getBoundingClientRect();
  const dx = clientX - rect.left - rect.width / 2;
  const dy = clientY - rect.top - rect.height / 2;
  return pointerHeadingFromCenter(dx, dy, hullRadius);
}

function pointerIdOf(ev: MouseEvent | PointerEvent): number {
  return 'pointerId' in ev && typeof ev.pointerId === 'number' ? ev.pointerId : 0;
}

function releaseCapture(canvas: HTMLCanvasElement, id: number): void {
  if (canvas.hasPointerCapture?.(id)) {
    canvas.releasePointerCapture(id);
  }
}

export function resetDesktopMouse(player?: Player | null): void {
  const active = leftGesture;
  leftGesture = null;
  wheelAccum = 0;
  lastWheelAt = -Infinity;
  controlSources.cursorClientPos = null;
  if (active) {
    releaseCapture(active.canvas, active.id);
    if (active.kind === 'aiming') {
      controlSources.pointerHeading = null;
      if (player) {
        reconcilePlayerInput(player);
      }
    }
  }
}

export function handleCanvasPointerDown(ev: PointerEvent, player: Player): void {
  if (isTouchPointer(ev) || !desktopMouseAllowed(player)) {
    return;
  }
  const canvas = canvasManager.getCanvas();
  if (!canvas) {
    return;
  }
  controlSources.cursorClientPos = { x: ev.clientX, y: ev.clientY };

  if (ev.button === 2) {
    ev.preventDefault();
    if (leftGesture !== null) {
      resetDesktopMouse(player);
      controlSources.cursorClientPos = { x: ev.clientX, y: ev.clientY };
    }
    openObjectMenuAt(player, ev.clientX, ev.clientY);
    return;
  }

  if (ev.button !== 0) {
    return;
  }

  if (hasOpenObjectMenu()) {
    dismissObjectMenu();
    return;
  }

  if (controlSources.actionStatus.length > 0) {
    controlSources.actionStatus = '';
    notifyActionState();
  }

  const id = pointerIdOf(ev);
  leftGesture = {
    id,
    x: ev.clientX,
    y: ev.clientY,
    at: ev.timeStamp,
    kind: 'pending',
    lockVersion: player.ship.contourLockInputVersion,
    canvas,
  };
  canvas.setPointerCapture?.(id);
}

export function handleCanvasPointerMove(ev: PointerEvent, player: Player): void {
  if (isTouchPointer(ev)) {
    return;
  }
  if (!desktopMouseAllowed(player)) {
    if (leftGesture) {
      resetDesktopMouse(player);
    }
    return;
  }

  controlSources.cursorClientPos = { x: ev.clientX, y: ev.clientY };

  const g = leftGesture;
  if (g && g.id === pointerIdOf(ev)) {
    const distance = Math.hypot(ev.clientX - g.x, ev.clientY - g.y);
    if (g.kind === 'pending' && distance > DRAG_THRESHOLD_PX) {
      if (player.ship.contourLocked) {
        g.kind = 'flick';
      } else {
        g.kind = 'aiming';
        if (player.ship.navigation) {
          stopNavigation(player.ship);
          notifyActionState();
        }
      }
    }
    if (g.kind === 'aiming') {
      controlSources.pointerHeading = headingFromClientPoint(
        g.canvas,
        ev.clientX,
        ev.clientY,
        player.ship.r
      );
      reconcilePlayerInput(player);
    }
    return;
  }

  // Calm & explicit: passive hover never spins the ship; active Space-charge aiming
  // reads cursorClientPos directly inside reconcilePlayerInput without mutating pointerHeading.
  if (isSpaceChargeAiming(player)) {
    reconcilePlayerInput(player);
  }
}

export function handleCanvasPointerUp(ev: PointerEvent, player: Player): void {
  if (isTouchPointer(ev)) {
    return;
  }
  const g = leftGesture;
  const id = pointerIdOf(ev);
  if (!g || g.id !== id) {
    return;
  }
  leftGesture = null;
  releaseCapture(g.canvas, id);

  if (g.kind === 'aiming') {
    controlSources.pointerHeading = null;
    reconcilePlayerInput(player);
    return;
  }

  if (
    ev.type !== 'pointerup' ||
    !desktopMouseAllowed(player) ||
    player.ship.contourLockInputVersion !== g.lockVersion
  ) {
    return;
  }

  const dx = ev.clientX - g.x;
  const dy = ev.clientY - g.y;
  const distance = Math.hypot(dx, dy);
  const duration = ev.timeStamp - g.at;

  if (g.kind === 'pending' && distance <= DRAG_THRESHOLD_PX) {
    stopNavigation(player.ship);
    beginNavigation(player.ship, worldPoint(player, ev.clientX, ev.clientY));
    notifyActionState();
  } else if (
    g.kind === 'flick' &&
    player.ship.contourLocked &&
    duration > 0 &&
    duration <= FLICK_MAX_MS &&
    distance >= FLICK_MIN_PX &&
    distance / duration >= FLICK_MIN_SPEED
  ) {
    const hopped = player.ship.hopContour({ x: dx, y: dy });
    playFeedback(hopped ? 'contourFlickSuccess' : 'contourFlickBlocked');
  }
}

export function handleCanvasPointerLeave(): void {
  controlSources.cursorClientPos = null;
}

export function handleCanvasWheel(ev: WheelEvent, player: Player): void {
  if (!desktopMouseAllowed(player) || ev.deltaY === 0) {
    return;
  }
  ev.preventDefault();
  const normalized =
    ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaMode === 2 ? ev.deltaY * 100 : ev.deltaY;
  if (
    ev.timeStamp - lastWheelAt > WHEEL_RESET_MS ||
    (wheelAccum !== 0 && Math.sign(normalized) !== Math.sign(wheelAccum))
  ) {
    wheelAccum = 0;
  }
  lastWheelAt = ev.timeStamp;
  wheelAccum += normalized;
  if (Math.abs(wheelAccum) < WHEEL_STEP_THRESHOLD) {
    return;
  }
  const scrollDown = wheelAccum > 0;
  wheelAccum = 0;

  if (player.ship.contourLocked) {
    const gradient = sampleGradient(
      getTerrainField(),
      player.ship.position.x,
      player.ship.position.y
    );
    const elevationDir = scrollDown ? -1 : 1;
    const hopped = player.ship.hopContour(
      { x: gradient.x * elevationDir, y: gradient.y * elevationDir },
      true
    );
    playFeedback(hopped ? 'contourFlickSuccess' : 'contourFlickBlocked');
  } else {
    cycleOwnedTool(player, scrollDown ? 1 : -1);
  }
}

export function preventContextMenu(ev: MouseEvent): void {
  ev.preventDefault();
}
