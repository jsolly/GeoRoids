import type { LoadoutHost } from './loadout';
import { loadoutTowPull } from './loadoutStats';
import type { AbilityBody, AbilityHost } from './shipAbilities';
import { hullRadiusForKit } from './shipKits';

/** Clearance a fresh cable keeps between the hull and its cargo's edge. */
export const TOW_HULL_GAP = 16;

function cargoRadius(rock: AbilityBody): number {
  const value = rock.r ?? rock.size;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 20;
}

/**
 * Attaching preserves the rock's position and momentum; thrust makes the cable
 * taut. The cable is written to the host's own row, so it travels in snapshots
 * and survives a reconnect with the hull.
 */
export function attachTowCable(host: AbilityHost, rock: AbilityBody): void {
  host.towCable = {
    targetId: rock.id,
    restLength: Math.max(
      hullRadiusForKit(host.kitId) + cargoRadius(rock) + TOW_HULL_GAP,
      Math.hypot(rock.position.x - host.position.x, rock.position.y - host.position.y)
    ),
  };
}

/** A damped cable only pulls when stretched. It never reels or throws cargo. */
export function tickTowCable(
  host: Pick<
    AbilityHost,
    'towCable' | 'harpoonTargetId' | 'exploding' | 'health' | 'position' | 'velocity'
  >,
  rock: Pick<AbilityBody, 'id' | 'health' | 'position' | 'velocity'> | undefined,
  canHaul = true
): void {
  const cable = host.towCable;
  if (!cable) {
    return;
  }
  if (
    !rock ||
    host.harpoonTargetId == null ||
    host.harpoonTargetId === '' ||
    host.harpoonTargetId !== cable.targetId ||
    rock.id !== cable.targetId ||
    host.exploding ||
    host.health <= 0 ||
    rock.health === 0
  ) {
    host.towCable = null;
    return;
  }
  if (!canHaul) {
    return;
  }
  // Mild cargo drag damps swing while the Hauler supplies towing force.
  rock.velocity.x *= 0.98;
  rock.velocity.y *= 0.98;
  const pull = towCablePull(host, rock, cable.restLength);
  if (!pull) {
    return;
  }
  rock.velocity.x += pull.nx * pull.impulse;
  rock.velocity.y += pull.ny * pull.impulse;
}

/** The most velocity a stock tow rig's stretched cable adds to its cargo in one tick. */
const TOW_CABLE_MAX_PULL = 0.08;

/** The most velocity this host's tow rig adds to its cargo in one tick. */
export function towCableMaxPull(host: LoadoutHost): number {
  return TOW_CABLE_MAX_PULL * loadoutTowPull(host);
}

interface Moving {
  position: { x: number; y: number };
  velocity: { x: number; y: number };
}

/**
 * The pull a cable of `restLength` puts on its cargo this tick: none while
 * slack, then growing with stretch and with how fast hull and cargo separate,
 * up to `towCableMaxPull` along the direction toward the hull.
 */
export function towCablePull(
  host: Moving & LoadoutHost,
  rock: Moving,
  restLength: number
): { nx: number; ny: number; impulse: number } | null {
  const dx = host.position.x - rock.position.x;
  const dy = host.position.y - rock.position.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= restLength) {
    return null;
  }
  const nx = dx / distance;
  const ny = dy / distance;
  const separatingSpeed =
    (host.velocity.x - rock.velocity.x) * nx + (host.velocity.y - rock.velocity.y) * ny;
  // The tow rig scales both the pull and its ceiling (`shared/loadout.ts`).
  const pull = loadoutTowPull(host);
  const impulse = Math.max(
    0,
    Math.min(
      towCableMaxPull(host),
      ((distance - restLength) * 0.015 + separatingSpeed * 0.12) * pull
    )
  );
  return { nx, ny, impulse };
}
