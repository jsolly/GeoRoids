import type {
  ContourLockState,
  Position,
  Velocity,
  WeaponChargeAction,
} from '../../../shared-types';
import type { Laser } from '../laser/Laser';
import type { Ship } from './Ship';

/** Where an unsteered ride ends. */
export interface RideEnd {
  /** Frames from the start of the ride. */
  frames: number;
  /** How far along the rail the hull will have come, in world units. */
  distance: number;
  /** The rock or the crewmate's ship that ends it, or null where the rail itself runs out. */
  blocker: { readonly position: Position; readonly r: number } | null;
}

export interface ShipCombatNetwork {
  readonly isConnected: boolean;
  /** The id the server knows this browser's pilot by, as a rock's boost crew names them. */
  readonly pilotId: string;
  /** What ends an unsteered ride of `rail` that starts at `pose`, `after` frames from now. */
  rideAhead(
    ship: Ship,
    rail: ContourLockState,
    pose: { position: Position; velocity: Velocity },
    after: number
  ): RideEnd | null;
  sendShoot(laser: Laser): void;
  /** Uses the tool; `letsLineGo` says the press has let the ship's cargo go already. */
  sendAbility(letsLineGo: boolean): boolean;
  sendCharge(action: WeaponChargeAction): boolean;
}
