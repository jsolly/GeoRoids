import {
  isShipLoadout,
  kitSlots,
  type LoadoutSlot,
  type ShipLoadout,
  STOCK_LOADOUT,
  shipModule,
} from '../../shared/loadout';
import type { ShipKitId } from '../../shared-types';
import { getStoredItem, setStoredItem } from '../utils/safeStorage';

const LOADOUT_STORAGE_KEY = 'georoids.shipLoadout';

function readStored(): ShipLoadout | null {
  const raw = getStoredItem(LOADOUT_STORAGE_KEY);
  if (raw === null || raw === '') {
    return null;
  }
  try {
    const value: unknown = JSON.parse(raw);
    return isShipLoadout(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * The loadout this browser last fitted: chosen in the title hangar before a
 * flight, or the server's answer to an in-game refit. A join sends it, so the
 * title's choice flies with the pilot (`LOADOUT_REFIT.LAUNCH_WINDOW_FRAMES`).
 * `null` means this browser never refitted and the pilot keeps its saved loadout.
 */
let preferred: ShipLoadout | null = readStored();

export function getPreferredLoadout(): ShipLoadout | null {
  return preferred;
}

export function preferredOrStockLoadout(): ShipLoadout {
  return preferred ?? STOCK_LOADOUT;
}

export function setPreferredLoadout(loadout: ShipLoadout): void {
  preferred = loadout;
  setStoredItem(LOADOUT_STORAGE_KEY, JSON.stringify(loadout));
}

/** The mounts that carry something else than they did in `before`. */
export function changedSlots(
  kitId: ShipKitId,
  loadout: ShipLoadout,
  before: ShipLoadout = STOCK_LOADOUT
): LoadoutSlot[] {
  return kitSlots(kitId).filter((slot) => loadout[slot] !== before[slot]);
}

/**
 * The launch notice: what this flight is fitted with, so a refit chosen in the
 * hangar is named the moment the ship appears ("Refit: Torch Drive · Lance").
 */
export function launchNotice(kitId: ShipKitId, loadout: ShipLoadout): string {
  const refits = changedSlots(kitId, loadout).map((slot) => shipModule(loadout[slot]).name);
  return refits.length > 0
    ? `Refit: ${refits.join(' · ')}`
    : `Stock fit · ${shipModule(loadout.engine).name}`;
}
