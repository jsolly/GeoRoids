import { sampleGradient } from '../../shared/heightfield';
import { getTerrainField } from '../../shared/terrainField';
import { playFeedback } from '../audio/feedbackSounds';
import type { Player } from '../entities/player/Player';
import { canvasManager } from '../rendering/canvasSurface';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { shouldUseTouchControls } from '../ui/viewportChrome';
import { controlSources, notifyActionState } from './controlSources';
import { reconcilePlayerInput } from './keybindings';
import { pointerHeadingFromCenter } from './pointerSteering';
import { cycleOwnedTool } from './toolSwitching';
import { dismissObjectMenu, hasOpenObjectMenu, openObjectMenuAt } from './touchControls';

const CHARGE_HOLD_MS = 220;
const WHEEL_STEP_THRESHOLD = 40;
const WHEEL_RESET_MS = 180;

/** A held left button: a quick release fires one shot, a longer hold charges the mining beam. */
type LeftFire = {
  id: number;
  timer: ReturnType<typeof setTimeout> | null;
  charging: boolean;
  canvas: HTMLCanvasElement;
};

let leftFire: LeftFire | null = null;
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
  if (active.timer !== null) {
    clearTimeout(active.timer);
  }
  releaseCapture(active.canvas, active.id);
  if (!player) {
    return;
  }
  if (active.charging) {
    player.ship.finishWeaponCharge(fire);
  } else if (fire) {
    player.ship.canShoot = true;
    player.ship.shoot();
  } else {
    player.ship.canShoot = true;
  }
}

export function resetDesktopMouse(player?: Player | null): void {
  endLeftFire(player, false);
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

  if (ev.button === 2) {
    ev.preventDefault();
    endLeftFire(player, false);
    openObjectMenuAt(player, ev.clientX, ev.clientY);
    return;
  }

  if (ev.button !== 0 || leftFire !== null) {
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
  const fire: LeftFire = { id, timer: null, charging: false, canvas };
  fire.timer = setTimeout(() => {
    fire.timer = null;
    if (leftFire !== fire || !desktopMouseAllowed(player) || player.ship.furnaceTransit) {
      return;
    }
    fire.charging = true;
    player.ship.beginWeaponCharge();
  }, CHARGE_HOLD_MS);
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
  if (isTouchPointer(ev) || leftFire === null || leftFire.id !== pointerIdOf(ev)) {
    return;
  }
  endLeftFire(player, ev.type === 'pointerup' && desktopMouseAllowed(player));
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
