import { DAMAGE, SHIP } from './constants/gameplay';
import { type LoadoutHost, loadoutFactor, type ShipLoadout } from './loadout';
import { getShipKit, SHIP_ABILITY } from './shipKits';

/**
 * The numbers a loadout flies with, from the kit's stock numbers and the
 * mounted modules' multipliers (`./loadout`). Server and client read the same
 * functions, so the hangar's figures are the ones the game uses.
 */

export function loadoutMaxHealth(host: LoadoutHost): number {
  return Math.round(getShipKit(host.kitId).maxHealth * loadoutFactor(host, 'hull'));
}

/** Contact mass (`shared/physics/body.ts`). */
export function loadoutMass(host: LoadoutHost): number {
  return getShipKit(host.kitId).mass * loadoutFactor(host, 'mass');
}

/** Cruise acceleration, in world units per second per frame (`SHIP.THRUST` units). */
export function loadoutThrust(host: LoadoutHost): number {
  return SHIP.THRUST * loadoutFactor(host, 'thrust');
}

/** Top speed in free cruise, in world units per frame: contours and rails add their share to it. */
export function loadoutCruise(host: LoadoutHost): number {
  return SHIP.MAX_VELOCITY * loadoutFactor(host, 'speed');
}

/** Turn rate in degrees per second. */
export function loadoutTurnSpeed(host: LoadoutHost): number {
  return SHIP.TURN_SPEED * loadoutFactor(host, 'turn');
}

/** Milliseconds between sustained shots. */
export function loadoutShotCooldown(host: LoadoutHost): number {
  return Math.round(getShipKit(host.kitId).shotCooldown * loadoutFactor(host, 'fireInterval'));
}

/** Damage one bolt deals to a rock. */
export function loadoutRockDamage(host: LoadoutHost): number {
  const kit = getShipKit(host.kitId);
  const base =
    DAMAGE.LASER_HIT * (kit.id === 'hauler' ? SHIP_ABILITY.ASTEROID_DAMAGE_MULTIPLIER : 1);
  return Math.round(base * loadoutFactor(host, 'rockDamage'));
}

/** How far the tow line flies to latch. */
export function loadoutTowReach(host: LoadoutHost): number {
  return Math.round(SHIP_ABILITY.HARPOON_RANGE * loadoutFactor(host, 'towReach'));
}

/** Scale on the tow cable's pull; 1 is stock. */
export function loadoutTowPull(host: LoadoutHost): number {
  return loadoutFactor(host, 'towPull');
}

/** Mineral Scan reach in world units. */
export function loadoutScanReach(host: LoadoutHost): number {
  return Math.round(SHIP_ABILITY.SCAN_RANGE * loadoutFactor(host, 'scanReach'));
}

/** Mineral Scan recharge in frames. */
export function loadoutScanCooldownFrames(host: LoadoutHost): number {
  return Math.round(SHIP_ABILITY.COOLDOWN_FRAMES.scout * loadoutFactor(host, 'scanCooldown'));
}

interface RefitTarget {
  kitId: LoadoutHost['kitId'];
  loadout?: ShipLoadout | undefined;
  maxHealth: number;
  health: number;
}

/**
 * Mount `loadout`. The hull keeps its share of health, so a refit never heals
 * and never wrecks a ship.
 */
export function refitShip(target: RefitTarget, loadout: ShipLoadout): void {
  const share = target.maxHealth > 0 ? target.health / target.maxHealth : 1;
  target.loadout = loadout;
  target.maxHealth = loadoutMaxHealth(target);
  target.health = target.health > 0 ? Math.max(1, Math.round(share * target.maxHealth)) : 0;
}
