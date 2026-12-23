import type { WeaponChargeAction } from '../../../shared-types';
import type { Laser } from '../laser/Laser';

export interface ShipCombatNetwork {
  readonly isConnected: boolean;
  /** The id the server knows this browser's pilot by, as a rock's boost crew names them. */
  readonly pilotId: string;
  sendShoot(laser: Laser): void;
  sendAbility(): boolean;
  sendCharge(action: WeaponChargeAction): boolean;
}
