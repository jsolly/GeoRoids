/**
 * The baked hulls crew ships are drawn from (`shipBake.ts`), one per kit, utility and loadout.
 * A pilot's colour, marking and damage are light, not picture, so ships fitted alike share one.
 *
 * Bakes run one at a time in a worker, a hull on screen before one that is only expected. The
 * stock ships are asked for as soon as the game opens, behind the title, and a pilot's own fit
 * while they are still well off screen. Until a refit is ready its ship flies in the stock hull;
 * a ship is not drawn while no hull of its kit is ready.
 */

import { kitSlots, STOCK_LOADOUT } from '../../../shared/loadout';
import { HAULER_UTILITY_IDS } from '../../../shared/shipUtilities';
import type { ShipBake, ShipFit } from './shipPictures';

export interface ShipHull {
  readonly fit: ShipFit;
  readonly bake: ShipBake;
}

/** Refits kept (4 MB each), the longest unflown dropped first. The stock hulls stay for good. */
const REFITS_KEPT = 16;

const STOCK_FITS: readonly ShipFit[] = [
  { kitId: 'scout', utility: null, loadout: STOCK_LOADOUT },
  ...HAULER_UTILITY_IDS.map((utility) => ({
    kitId: 'hauler' as const,
    utility,
    loadout: STOCK_LOADOUT,
  })),
];

const stock = new Map<string, ShipHull>();
/** Refitted hulls by key, the most recently flown last. */
const refits = new Map<string, ShipHull>();
/** Fits still to bake by key, the next one first; `baking` is the one in the worker. */
const waiting = new Map<string, ShipFit>();
let baking: string | null = null;
let worker: Worker | null = null;

function isStock({ kitId, loadout }: ShipFit): boolean {
  return kitSlots(kitId).every((slot) => loadout[slot] === STOCK_LOADOUT[slot]);
}

function keyOf({ kitId, utility, loadout }: ShipFit): string {
  let key = `${kitId}/${utility}`;
  for (const slot of kitSlots(kitId)) {
    key += `/${loadout[slot]}`;
  }
  return key;
}

/** Put a finished bake to use. */
function adoptShip(fit: ShipFit, bake: ShipBake): void {
  (isStock(fit) ? stock : refits).set(keyOf(fit), { fit, bake });
  for (const oldest of refits.keys()) {
    if (refits.size <= REFITS_KEPT) {
      break;
    }
    refits.delete(oldest);
  }
}

function startWorker(): Worker {
  const started = new Worker(new URL('./shipBake.worker.ts', import.meta.url), { type: 'module' });
  started.onmessage = ({ data }: MessageEvent<{ fit: ShipFit; bake: ShipBake }>) => {
    adoptShip(data.fit, data.bake);
    baking = null;
    bakeNext();
  };
  started.onerror = (event) => {
    throw new Error(`A ship hull could not be baked: ${event.message}`);
  };
  return started;
}

function bakeNext(): void {
  const [next] = waiting;
  if (baking !== null || !next) {
    return;
  }
  const [key, fit] = next;
  waiting.delete(key);
  baking = key;
  worker ??= startWorker();
  worker.postMessage(fit);
}

/** Have a ship's hull baked, unless it is ready or on its way. */
export function requestShip(fit: ShipFit): void {
  const key = keyOf(fit);
  if (!(stock.has(key) || refits.has(key) || waiting.has(key) || baking === key)) {
    waiting.set(key, fit);
    bakeNext();
  }
}

/** Have a hull that is on screen without a picture baked before all others. */
function hurryShip(fit: ShipFit): void {
  const key = keyOf(fit);
  const others = [...waiting].filter(([other]) => other !== key);
  waiting.clear();
  requestShip(fit);
  for (const [other, waits] of others) {
    waiting.set(other, waits);
  }
}

/** Have every kit's stock hull baked. */
export function requestStockShips(): void {
  STOCK_FITS.forEach(requestShip);
}

/** The hull to draw a ship from now: its own, else its stock hull, else any of its kit, else null. */
export function shipHull(fit: ShipFit): ShipHull | null {
  const key = keyOf(fit);
  const own = refits.get(key);
  if (own) {
    refits.delete(key);
    refits.set(key, own);
    return own;
  }
  const plain = { ...fit, loadout: STOCK_LOADOUT };
  const flown = stock.get(keyOf(plain));
  if (!flown) {
    hurryShip(plain);
  } else if (!isStock(fit)) {
    requestShip(fit);
  }
  return flown ?? [...stock.values()].find((hull) => hull.fit.kitId === fit.kitId) ?? null;
}
