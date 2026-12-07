import { sampleGradient } from '../../shared/heightfield';
import { getTerrainField } from '../../shared/terrainField';
import { playFeedback } from '../audio/feedbackSounds';
import type { Player } from '../entities/player/Player';
import { canvasManager } from '../rendering/canvasSurface';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { shouldUseTouchControls } from '../ui/viewportChrome';
import { controlSources } from './controlSources';
import { FirePress } from './firePress';
import { reconcilePlayerInput, togglePlayerContourLock } from './keybindings';
import { pointerHeadingFromCenter } from './pointerSteering';
import { cycleOwnedTool } from './toolSwitching';

const WHEEL_STEP_THRESHOLD = 40;
const WHEEL_RESET_MS = 180;

/** A held left button: a quick release fires one shot, a longer hold charges the mining beam. */
type LeftFire = {
  id: number;
  press: FirePress;
  canvas: HTMLCanvasElement;
};

/**
 * A held right button. A release that never travelled a surf step toggles Contour Lock;
 * dragging while held surfs instead: each step locks on if free, or hops one line toward
 * the drag, the way a phone pilot flicks.
 */
type RightPress = {
  id: number;
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  surfed: boolean;
};

/** Screen pixels of right-button drag that make one surf step. */
const SURF_STEP_PX = 40;

let leftFire: LeftFire | null = null;
let rightPress: RightPress | null = null;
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

function endLeftFire(player: Player | null | undefined, fire: boolean): void {
  const active = leftFire;
  leftFire = null;
  if (!active) {
    return;
  }
  releaseCapture(active.canvas, active.id);
  if (!active.press.end(fire) || !player) {
    return;
  }
  player.ship.canShoot = true;
  if (fire) {
    player.ship.shoot();
  }
}

function endRightPress(): RightPress | null {
  const active = rightPress;
  rightPress = null;
  if (active) {
    releaseCapture(active.canvas, active.id);
  }
  return active;
}

function surfStep(ev: PointerEvent, player: Player, press: RightPress): void {
  const dx = ev.clientX - press.x;
  const dy = ev.clientY - press.y;
  if (Math.hypot(dx, dy) < SURF_STEP_PX) {
    return;
  }
  press.x = ev.clientX;
  press.y = ev.clientY;
  press.surfed = true;
  if (!player.ship.contourLocked) {
    togglePlayerContourLock(player);
    return;
  }
  const hopped = player.ship.hopContour({ x: dx, y: dy });
  playFeedback(hopped ? 'contourFlickSuccess' : 'contourFlickBlocked');
}

export function resetDesktopMouse(player?: Player | null): void {
  endLeftFire(player, false);
  endRightPress();
  wheelAccum = 0;
  lastWheelAt = -Infinity;
  controlSources.cursorClientPos = null;
  controlSources.pointerHeading = null;
  if (player) {
    reconcilePlayerInput(player);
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

  // A quick right-click toggles Contour Lock exactly as Shift does, on release; holding it
  // and dragging surfs between lines. Middle-click (the wheel button) is the ship's ability.
  // Neither starts nor ends a left-button shot.
  if (ev.button === 2) {
    ev.preventDefault();
    endRightPress();
    const id = pointerIdOf(ev);
    rightPress = { id, canvas, x: ev.clientX, y: ev.clientY, surfed: false };
    canvas.setPointerCapture?.(id);
    return;
  }
  if (ev.button === 1) {
    ev.preventDefault();
    // A wheel press is not a scroll: drop any partial wheel step it interrupted.
    wheelAccum = 0;
    lastWheelAt = -Infinity;
    player.ship.activateAbility();
    return;
  }

  if (ev.button !== 0 || leftFire !== null) {
    return;
  }

  const id = pointerIdOf(ev);
  const fire: LeftFire = {
    id,
    canvas,
    press: new FirePress(
      player,
      () => leftFire === fire && desktopMouseAllowed(player) && !player.ship.furnaceTransit
    ),
  };
  leftFire = fire;
  canvas.setPointerCapture?.(id);
}

/** The ship turns toward the pointer, as on touch; A/D steering holds until the pointer moves again. */
export function handleCanvasPointerMove(ev: PointerEvent, player: Player): void {
  if (isTouchPointer(ev)) {
    return;
  }
  if (!desktopMouseAllowed(player)) {
    if (leftFire) {
      endLeftFire(player, false);
    }
    return;
  }
  controlSources.cursorClientPos = { x: ev.clientX, y: ev.clientY };
  if (rightPress && rightPress.id === pointerIdOf(ev)) {
    surfStep(ev, player, rightPress);
  }
  if (player.ship.contourLocked) {
    return;
  }
  const canvas = canvasManager.getCanvas();
  if (!canvas) {
    return;
  }
  controlSources.pointerHeading = headingFromClientPoint(
    canvas,
    ev.clientX,
    ev.clientY,
    player.ship.r
  );
  reconcilePlayerInput(player);
}

export function handleCanvasPointerUp(ev: PointerEvent, player: Player): void {
  if (isTouchPointer(ev)) {
    return;
  }
  const released = ev.type === 'pointerup';
  // A pointerup names the button that lifted; a cancel or lost capture ends every press.
  if (rightPress?.id === pointerIdOf(ev) && (!released || ev.button === 2)) {
    const press = endRightPress();
    if (released && press && !press.surfed && desktopMouseAllowed(player)) {
      togglePlayerContourLock(player);
    }
  }
  if (leftFire?.id !== pointerIdOf(ev) || (released && ev.button === 2)) {
    return;
  }
  endLeftFire(player, released && desktopMouseAllowed(player));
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

/** The wheel button fires the ability; it must never start autoscroll or paste a selection. */
export function preventMiddleClickDefault(ev: MouseEvent): void {
  if (ev.button === 1) {
    ev.preventDefault();
  }
}
