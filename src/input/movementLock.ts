import { PlayerManager } from '../entities/player/PlayerManager';
import { applyLocalOverlayHold } from '../entities/ship/shipUtils';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { isLaunchHoldOn, setLaunchHold } from '../ui/uiUtils';

/** Hold the ship and collisions while a map, tool picker or town store is open, or a new pilot has not flown yet. */
export function updateMovementLock(): void {
  const players = PlayerManager.getInstance();
  const ship = players.getLocalPlayer()?.ship;
  if (!ship) {
    return;
  }
  if (applyLocalOverlayHold(ship, getOpenGameOverlay() !== null || isLaunchHoldOn())) {
    players.updateNetworkState();
  }
}

/**
 * The pilot used the ship or one of its tools. A new pilot's hull, parked and out of harm since the
 * join, is theirs from here on, and the server hears it before what they did: so every control that
 * steers, brakes, fires, locks, acts or changes tools calls this first. Nothing else does, so keys
 * and buttons the ship does not read (Alt+Tab, the map, the menus) leave it parked.
 */
export function takeControls(): void {
  if (isLaunchHoldOn()) {
    setLaunchHold(false);
    updateMovementLock();
  }
}
