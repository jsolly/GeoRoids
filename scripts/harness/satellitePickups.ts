import type { SatellitePickupManager } from '../../server/core/SatellitePickupManager';
import type { Position, SatellitePickupData } from '../../shared-types';

/** A detached public row for one pickup, copied the same way as `getAllPickups`. */
export function satellitePickupRow(
  pickups: Pick<SatellitePickupManager, 'getAllPickups'>,
  pickupId: string
): SatellitePickupData | undefined {
  return pickups.getAllPickups().find((pickup) => pickup.id === pickupId);
}

/** Park live pickups far from a test corridor so they cannot intercept shots. */
export function parkSatellitePickups(
  pickups: Pick<SatellitePickupManager, 'getAllPickups' | 'getPickup'>,
  position: Position = { x: 20_000, y: 20_000 }
): void {
  for (const snapshot of pickups.getAllPickups()) {
    const pickup = pickups.getPickup(snapshot.id);
    if (!pickup || pickup.state === 'broken') {
      continue;
    }
    pickup.position = { ...position };
    pickup.velocity = { x: 0, y: 0 };
    pickup.ownerId = null;
    if (pickup.state === 'orbiting' || pickup.state === 'stored') {
      pickup.state = 'loose';
    }
  }
}
