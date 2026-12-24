import type { Position, Velocity, WeaponChargeAction } from '../../../shared-types';
import type { Laser } from '../laser/Laser';
import type { Ship } from './Ship';

export interface ShipCombatNetwork {
  readonly isConnected: boolean;
  /** The id the server knows this browser's pilot by, as a rock's boost crew names them. */
  readonly pilotId: string;
  /** Whether a rock this page predicts would end `ship`'s ride at `pose`, `frames` from now. */
  rockEndsRideAt(
    ship: Ship,
    pose: { position: Position; velocity: Velocity },
    frames: number
  ): boolean;
  sendShoot(laser: Laser): void;
  /** Uses the tool; `letsLineGo` says the press has let the ship's cargo go already. */
  sendAbility(letsLineGo: boolean): boolean;
  sendCharge(action: WeaponChargeAction): boolean;
}
