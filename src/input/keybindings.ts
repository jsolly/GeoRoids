import { GAME } from '../../shared/constants/gameplay';
import { loadoutTurnSpeed } from '../../shared/loadoutStats';
import { playCue } from '../audio/soundEngine';
import type { Player } from '../entities/player/Player';
import { worldFurnaces } from '../network/worldExploration';
import { canvasManager } from '../rendering/canvasSurface';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { isLaunchHoldOn } from '../ui/uiUtils';
import { controlSources } from './controlSources';
import { FirePress } from './firePress';
import { takeControls } from './movementLock';
import { pointerHeadingFromCenter, steeringTurn } from './pointerSteering';

// Track pressed keys per-player to avoid cross-player/global interference (e.g., parallel tests)
const playerPressedKeys = new WeakMap<Player, Set<string>>();

/** A held Space key per player: a tap fires one pulse, a longer hold charges the beam. */
const playerSpaceFire = new WeakMap<Player, FirePress>();

/** A brake key back up within this long of going down on a contour was a tap: it reverses the ride. */
const REVERSE_TAP_MS = 220;

/** The brake key a player pressed on a contour, when, and on which ride. */
const playerRailBrake = new WeakMap<Player, { code: string; at: number; ride: number }>();

export function getPressedKeysForPlayer(player: Player): Set<string> {
  let set = playerPressedKeys.get(player);
  if (!set) {
    set = new Set<string>();
    playerPressedKeys.set(player, set);
  }
  return set;
}

const TURN_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD']);
const BRAKE_KEYS = new Set(['ArrowDown', 'KeyS']);
const CONTOUR_LOCK_KEYS = new Set(['ShiftLeft', 'ShiftRight']);
/** Every key the ship reads the moment it goes down: steering, brake, fire and the equipped tool. */
const SHIP_KEYS = new Set([...TURN_KEYS, ...BRAKE_KEYS, 'Space', 'KeyE']);
/**
 * A pilot whose ship is still parked holds Shift, and has pressed nothing with it. Shift is also
 * half of Shift+Tab and other shortcuts, so there it is Contour Lock only once it comes back up on
 * its own; in flight it locks the moment it goes down.
 */
let loneShift = false;

/** Every key pressed anywhere on the page comes here first: another key makes Shift its shortcut. */
export function noteKeyPressed(ev: KeyboardEvent): void {
  if (!CONTOUR_LOCK_KEYS.has(ev.code)) {
    loneShift = false;
  }
}

function isBraking(player: Player): boolean {
  if (controlSources.brakeHeld) {
    return true;
  }
  const pressed = getPressedKeysForPlayer(player);
  for (const code of BRAKE_KEYS) {
    if (pressed.has(code)) {
      return true;
    }
  }
  return false;
}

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
function isSpaceChargeAiming(player: Player): boolean {
  return playerSpaceFire.get(player)?.charging === true && !player.ship.contourLocked;
}

/** Cancel any pending Space hold timer or active beam charge without firing. */
export function resetKeyboardCharge(player: Player): void {
  const press = playerSpaceFire.get(player);
  if (!press) {
    return;
  }
  playerSpaceFire.delete(player);
  press.end(false);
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
  playCue(hopped ? 'contour-flick' : 'contour-blocked');
  return hopped;
}

/**
 * Every Contour Lock control (Shift, a right-click, the phone's Lock pad) ends here. One that can
 * catch a contour lets a new pilot's parked ship go and locks on; one that cannot leaves it parked.
 * One whose line is just ahead holds until the ship is in reach of it.
 */
export function togglePlayerContourLock(player: Player): boolean {
  const wasLocked = player.ship.contourLocked;
  if (!wasLocked) {
    const obstacle = player.ship.contourLockObstacle();
    if (obstacle !== null) {
      if (obstacle !== 'destroyed') {
        player.ship.refuseContourLock();
      }
      return false;
    }
    takeControls();
  }
  const active = player.ship.toggleContourLock();
  if (wasLocked !== active) {
    dropSteering(player);
  } else if (!wasLocked) {
    player.ship.holdContourPress(() => dropSteering(player));
  }
  return active;
}

/**
 * Locking and releasing both discard steering that predates the new flight mode. A finger still down
 * on the playfield steers again once the ship is off the line (`steer` in `touchControls.ts`).
 */
function dropSteering(player: Player): void {
  controlSources.pointerHeading = null;
  const pressed = getPressedKeysForPlayer(player);
  for (const code of TURN_KEYS) {
    pressed.delete(code);
  }
  player.ship.angularVelocity = 0;
}

/** Hover steering jitters; only a deliberate pointer turn past this angle leaves a cargo stop. */
const CARGO_RELEASE_TURN = (20 * Math.PI) / 180;

function pointerSteersAway(player: Player): boolean {
  const heading = controlSources.pointerHeading;
  if (heading === null) {
    return false;
  }
  const delta = heading - player.ship.angle;
  return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) > CARGO_RELEASE_TURN;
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
      // defeat docking. Held turn keys or a pointer turn past CARGO_RELEASE_TURN release it.
      controlSources.pointerHeading = null;
      player.ship.angularVelocity = 0;
    }
    const steering =
      [...getPressedKeysForPlayer(player)].some((code) => TURN_KEYS.has(code)) ||
      pointerSteersAway(player);
    if (steering) {
      visit.released = true;
    }
    player.ship.cargoHover = !visit.released;
  }
  // Thrust is automatic; only a held brake (S, Down or the Brake button) or a cargo stop holds it.
  player.ship.thrusting =
    alive && !player.ship.movementLocked && !player.ship.cargoHover && !isBraking(player);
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
  const turnSpeed = (loadoutTurnSpeed(player.ship) * Math.PI) / (180 * GAME.FPS);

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

  // A key held down since before play is no move of the pilot's.
  if (SHIP_KEYS.has(ev.code) && !ev.repeat) {
    takeControls();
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
    if (BRAKE_KEYS.has(ev.code) && !ev.repeat) {
      playerRailBrake.set(player, {
        code: ev.code,
        at: performance.now(),
        ride: player.ship.contourLockInputVersion,
      });
    }
  }

  if (TURN_KEYS.has(ev.code) && ev.repeat && !getPressedKeysForPlayer(player).has(ev.code)) {
    return;
  }

  getPressedKeysForPlayer(player).add(ev.code);
  switch (ev.code) {
    case 'Space': {
      ev.preventDefault();
      if (ev.repeat) {
        break;
      }
      playerSpaceFire.get(player)?.end(false);
      const press: FirePress = new FirePress(
        player,
        () =>
          playerSpaceFire.get(player) === press &&
          getOpenGameOverlay() === null &&
          player.ship.health > 0 &&
          !player.ship.exploding &&
          !player.ship.furnaceTransit,
        () => reconcilePlayerInput(player)
      );
      playerSpaceFire.set(player, press);
      break;
    }
    case 'ShiftLeft':
    case 'ShiftRight':
      if (ev.repeat) {
        break;
      }
      if (isLaunchHoldOn()) {
        loneShift = true;
      } else {
        togglePlayerContourLock(player);
      }
      break;
    case 'KeyE':
      // E is the keyboard route beside middle-click; the dock names E.
      if (!ev.repeat) {
        player.ship.activateAbility();
      }
      break;
    case 'KeyS':
    case 'ArrowDown':
      reconcilePlayerInput(player);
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

  if (CONTOUR_LOCK_KEYS.has(ev.code)) {
    const alone = loneShift;
    loneShift = false;
    if (alone && isLaunchHoldOn() && player.ship.health > 0 && !player.ship.exploding) {
      togglePlayerContourLock(player);
    }
    return;
  }

  const braked = playerRailBrake.get(player);
  if (braked?.code === ev.code) {
    playerRailBrake.delete(player);
    if (
      performance.now() - braked.at < REVERSE_TAP_MS &&
      braked.ride === player.ship.contourLockInputVersion
    ) {
      hopContourRelative(player, 'reverse');
    }
  }

  // Unified Space mining laser: quick tap fires one pulse; hold (>=220ms) releases charged beam.
  if (ev.code === 'Space') {
    const press = playerSpaceFire.get(player);
    playerSpaceFire.delete(player);
    const overlayClosed = getOpenGameOverlay() === null;
    if (!press) {
      player.ship.canShoot = true;
      return;
    }
    if (!press.end(overlayClosed)) {
      // The release fired (or discarded) a charged beam.
      reconcilePlayerInput(player);
      return;
    }
    player.ship.canShoot = true;
    if (overlayClosed && player.ship.health > 0 && !player.ship.exploding) {
      player.ship.shoot();
    }
    return;
  }

  // Reconcile cruise/turn from the remaining held keys. Done regardless of
  // health/exploding so releasing a key never leaves a dead ship braking or
  // spinning. Both arrows and WASD funnel through the same aggregate helpers.
  switch (ev.code) {
    case 'KeyS':
    case 'ArrowDown':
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
