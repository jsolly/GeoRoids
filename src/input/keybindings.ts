import { GAME, SHIP } from '../../shared/constants/gameplay';
import { playFeedback } from '../audio/feedbackSounds';
import type { Player } from '../entities/player/Player';
import { stopNavigation } from '../entities/ship/navigation';
import { worldFurnaces } from '../network/worldExploration';
import { canvasManager } from '../rendering/canvasSurface';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { controlSources, notifyActionState } from './controlSources';
import { pointerHeadingFromCenter, steeringTurn } from './pointerSteering';

const CHARGE_HOLD_MS = 220;

// Track pressed keys per-player to avoid cross-player/global interference (e.g., parallel tests)
const playerPressedKeys = new WeakMap<Player, Set<string>>();

type SpaceFireState = {
  timer: ReturnType<typeof setTimeout> | null;
  pressed: boolean;
  charging: boolean;
};

const playerSpaceFire = new WeakMap<Player, SpaceFireState>();

function getSpaceFireState(player: Player): SpaceFireState {
  let state = playerSpaceFire.get(player);
  if (!state) {
    state = { timer: null, pressed: false, charging: false };
    playerSpaceFire.set(player, state);
  }
  return state;
}

function clearSpaceTimer(state: SpaceFireState): void {
  if (state.timer !== null) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

export function getPressedKeysForPlayer(player: Player): Set<string> {
  let set = playerPressedKeys.get(player);
  if (!set) {
    set = new Set<string>();
    playerPressedKeys.set(player, set);
  }
  return set;
}

const TURN_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD']);

function cursorHeadingForPlayer(player: Player): number | null {
  const pos = controlSources.cursorClientPos;
  const canvas = canvasManager.getCanvas();
  if (!pos || !canvas) {
    return null;
  }
  const rect = canvas.getBoundingClientRect();
  const dx = pos.x - rect.left - rect.width / 2;
  const dy = pos.y - rect.top - rect.height / 2;
  return pointerHeadingFromCenter(dx, dy, player.ship.r);
}

/** True while Space is held long enough to charge the mining beam outside Contour Lock. */
export function isSpaceChargeAiming(player: Player): boolean {
  const state = playerSpaceFire.get(player);
  return state?.charging === true && !player.ship.contourLocked;
}

/** Cancel any pending Space hold timer or active beam charge without firing. */
export function resetKeyboardCharge(player: Player): void {
  const state = playerSpaceFire.get(player);
  if (!state) {
    return;
  }
  clearSpaceTimer(state);
  state.pressed = false;
  state.charging = false;
  player.ship.finishWeaponCharge(false);
}

/** Hop left/right or reverse along a locked contour relative to current ship heading. */
function hopContourRelative(player: Player, kind: 'left' | 'right' | 'reverse'): boolean {
  if (!player.ship.contourLock) {
    return false;
  }
  const fx = Math.cos(player.ship.angle);
  const fy = -Math.sin(player.ship.angle);
  const vector =
    kind === 'reverse'
      ? { x: -fx, y: -fy }
      : kind === 'left'
        ? { x: fy, y: -fx }
        : { x: -fy, y: fx };
  const hopped = player.ship.hopContour(vector, kind !== 'reverse');
  playFeedback(hopped ? 'contourFlickSuccess' : 'contourFlickBlocked');
  return hopped;
}

/** Explicit lock controls discard steering that predates the new flight mode. */
export function togglePlayerContourLock(player: Player): boolean {
  const wasLocked = player.ship.contourLocked;
  const active = player.ship.toggleContourLock();
  if (active) {
    player.ship.navigation = null;
    player.ship.pendingObjectAction = null;
  }
  if (wasLocked !== active) {
    controlSources.pointerHeading = null;
    controlSources.steeringEpoch++;
    const pressed = getPressedKeysForPlayer(player);
    for (const code of TURN_KEYS) {
      pressed.delete(code);
    }
    player.ship.angularVelocity = 0;
  }
  return active;
}

const cargoHoverSessions = new WeakMap<Player, { furnaceId: string; released: boolean }>();

/** Cargo catches a lit intake rim; fresh steering releases the current visit. */
function updateCruise(player: Player): void {
  const alive = player.ship.health > 0 && !player.ship.exploding;
  const furnace =
    alive && player.cargo > 0
      ? worldFurnaces.intakeAt(player.ship.position, player.ship.r)
      : undefined;
  if (!furnace) {
    cargoHoverSessions.delete(player);
    player.ship.cargoHover = false;
  } else {
    let visit = cargoHoverSessions.get(player);
    if (!visit || visit.furnaceId !== furnace.id) {
      visit = { furnaceId: furnace.id, released: false };
      cargoHoverSessions.set(player, visit);
      // Discard the approach heading so an unfinished mouse/touch turn cannot
      // defeat docking. Held keys and subsequent steering still release it.
      controlSources.pointerHeading = null;
      player.ship.angularVelocity = 0;
    }
    const steering =
      getPressedKeysForPlayer(player).has('KeyW') ||
      getPressedKeysForPlayer(player).has('ArrowUp') ||
      player.ship.navigation !== null ||
      player.ship.angularVelocity !== 0 ||
      [...getPressedKeysForPlayer(player)].some((code) => TURN_KEYS.has(code));
    if (steering) {
      visit.released = true;
    }
    player.ship.cargoHover = !visit.released;
  }
  const pressed = getPressedKeysForPlayer(player);
  player.ship.thrusting =
    alive &&
    !player.ship.movementLocked &&
    !player.ship.cargoHover &&
    (pressed.has('KeyW') || pressed.has('ArrowUp') || player.ship.navigation !== null);
  if (player.ship.navigation) {
    player.ship.cargoHover = false;
  }
  if (!alive) {
    player.ship.releaseContourLock();
    resetKeyboardCharge(player);
  }
}

// Set angular velocity from the aggregate turn-key state. Supports
// both arrow keys (ArrowLeft/ArrowRight) and WASD (KeyA/KeyD); opposing keys
// held together cancel out. Using the per-player pressed set rather than
// another player's state keeps combinations correct across arrow/WASD mixes.
function updateTurnFromKeys(player: Player): void {
  if (player.ship.movementLocked || player.ship.health <= 0 || player.ship.exploding) {
    player.ship.angularVelocity = 0;
    return;
  }
  if (player.ship.contourLocked) {
    player.ship.angularVelocity = 0;
    return;
  }
  const pressed = getPressedKeysForPlayer(player);
  const turningLeft = pressed.has('ArrowLeft') || pressed.has('KeyA');
  const turningRight = pressed.has('ArrowRight') || pressed.has('KeyD');
  const turnSpeed = (SHIP.TURN_SPEED * Math.PI) / (180 * GAME.FPS);

  if (turningLeft && !turningRight) {
    player.ship.angularVelocity = turnSpeed;
  } else if (turningRight && !turningLeft) {
    player.ship.angularVelocity = -turnSpeed;
  } else {
    // Neither held, or both held (opposing turns cancel).
    player.ship.angularVelocity = 0;
  }

  if (!turningLeft && !turningRight) {
    const heading =
      controlSources.pointerHeading ??
      (isSpaceChargeAiming(player) ? cursorHeadingForPlayer(player) : null);
    player.ship.angularVelocity =
      heading === null ? 0 : steeringTurn(player.ship.angle, heading, turnSpeed);
  }
}

/** Reconcile steering and cruise once per simulation step, also after input changes. */
export function reconcilePlayerInput(player: Player): void {
  updateTurnFromKeys(player);
  updateCruise(player);
}

export function keyDown(ev: KeyboardEvent, player: Player): void {
  if (getOpenGameOverlay() !== null) {
    return;
  }

  if (player.ship.health <= 0 || player.ship.exploding) {
    return;
  }

  if (player.ship.contourLocked) {
    if (ev.code === 'ArrowLeft' || ev.code === 'KeyA') {
      if (!ev.repeat) {
        hopContourRelative(player, 'left');
      }
      return;
    }
    if (ev.code === 'ArrowRight' || ev.code === 'KeyD') {
      if (!ev.repeat) {
        hopContourRelative(player, 'right');
      }
      return;
    }
    if (ev.code === 'ArrowDown' || ev.code === 'KeyS') {
      if (!ev.repeat) {
        hopContourRelative(player, 'reverse');
      }
      return;
    }
  }

  if (TURN_KEYS.has(ev.code) && ev.repeat && !getPressedKeysForPlayer(player).has(ev.code)) {
    return;
  }

  getPressedKeysForPlayer(player).add(ev.code);
  switch (ev.code) {
    case 'KeyQ':
      if (!ev.repeat) {
        player.ship.activateShield();
      }
      break;
    case 'Space': {
      ev.preventDefault();
      if (ev.repeat) {
        break;
      }
      const state = getSpaceFireState(player);
      clearSpaceTimer(state);
      state.pressed = true;
      state.charging = false;
      state.timer = setTimeout(() => {
        state.timer = null;
        if (
          !state.pressed ||
          getOpenGameOverlay() !== null ||
          player.ship.health <= 0 ||
          player.ship.exploding ||
          player.ship.furnaceTransit
        ) {
          return;
        }
        state.charging = true;
        if (player.ship.navigation) {
          stopNavigation(player.ship);
          notifyActionState();
        }
        player.ship.beginWeaponCharge();
        reconcilePlayerInput(player);
      }, CHARGE_HOLD_MS);
      break;
    }
    case 'KeyE':
      if (!ev.repeat) {
        player.ship.activateAbility();
      }
      break;
    case 'ShiftLeft':
    case 'ShiftRight':
      if (!ev.repeat) {
        togglePlayerContourLock(player);
      }
      break;
    case 'KeyW':
    case 'ArrowUp':
      if (!ev.repeat) {
        stopNavigation(player.ship);
      }
      reconcilePlayerInput(player);
      break;
    case 'KeyS':
    case 'ArrowDown':
      if (!ev.repeat) {
        stopNavigation(player.ship);
        player.ship.navigationStatus = '';
        controlSources.actionStatus = '';
        controlSources.pointerHeading = null;
        reconcilePlayerInput(player);
        notifyActionState();
      }
      break;
    case 'ArrowLeft':
    case 'KeyA':
    case 'ArrowRight':
    case 'KeyD':
      controlSources.pointerHeading = null;
      reconcilePlayerInput(player);
      break;
    default:
      break;
  }
}

export function keyUp(ev: KeyboardEvent, player: Player): void {
  // Update per-player pressed keys set
  getPressedKeysForPlayer(player).delete(ev.code);

  // Unified Space mining laser: quick tap fires one pulse; hold (>=220ms) releases charged beam.
  if (ev.code === 'Space') {
    const state = getSpaceFireState(player);
    clearSpaceTimer(state);
    const wasPressed = state.pressed;
    const wasCharging = state.charging;
    state.pressed = false;
    state.charging = false;
    if (wasCharging) {
      player.ship.finishWeaponCharge(getOpenGameOverlay() === null);
      reconcilePlayerInput(player);
    } else if (
      wasPressed &&
      getOpenGameOverlay() === null &&
      player.ship.health > 0 &&
      !player.ship.exploding
    ) {
      player.ship.canShoot = true;
      player.ship.shoot();
    } else {
      player.ship.canShoot = true;
    }
    return;
  }

  // Reconcile cruise/turn from the remaining held keys. Done regardless of
  // health/exploding so releasing a key never leaves a dead ship stuck
  // thrusting or spinning. Both arrows and WASD funnel through the same
  // aggregate helpers.
  switch (ev.code) {
    case 'KeyW':
    case 'ArrowUp':
    case 'ArrowLeft':
    case 'KeyA':
    case 'ArrowRight':
    case 'KeyD':
      reconcilePlayerInput(player);
      break;
    default:
      break;
  }
}
