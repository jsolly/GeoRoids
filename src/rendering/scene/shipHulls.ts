/**
 * The baked hulls crew ships are drawn from (`shipBake.ts`), one per kit, utility and loadout.
 * A pilot's colour, marking and damage are light, not picture, so ships fitted alike share one.
 *
 * Bakes run one at a time in a worker. The pilot's own hull goes first: it is asked for once the
 * title is dressed, or as they enter, and again with every part they fit, and neither the title nor
 * the hangar lets them into play before it is ready (`ownHullReady`), so the pilot never sees their
 * ship in another. Behind it come a crewmate's hull that is on screen without a picture, then the stock
 * ships. A crewmate flies in the stock hull until their refit is ready, and is not drawn while no
 * hull of their kit is.
 */

import { kitSlots, STOCK_LOADOUT } from '../../../shared/loadout';
import { HAULER_UTILITY_IDS, haulerUtilityOf } from '../../../shared/shipUtilities';
import { boundedDiagnosticError } from '../../../shared/stateDiagnostics';
import type { Ship } from '../../entities/ship/Ship';
import { logger } from '../../utils/Logger';
import type { ShipBake, ShipBakeAnswer, ShipFit } from './shipPictures';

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
/** Hulls that would not bake: no frame asks for one again, only a pilot who wants to fly it. */
const failed = new Map<string, Error>();
/** Who waits for a hull, by its key. */
const awaited = new Map<string, PromiseWithResolvers<void>>();
/** The hull the pilot on this screen flies or has just fitted, and the last one they were drawn in. */
let own: string | null = null;
let worn: ShipHull | null = null;
let baking: string | null = null;
let worker: Worker | null = null;

/** The pilot's own hull could not be built. */
export class ShipHullError extends Error {}

/** What a ship's hull is baked from. */
export function fitOf(
  ship: Pick<Ship, 'kitId' | 'loadout'> & Partial<Pick<Ship, 'haulerUtility'>>
): ShipFit {
  const { kitId, loadout } = ship;
  return { kitId, utility: kitId === 'hauler' ? haulerUtilityOf(ship) : null, loadout };
}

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

function hullOf(key: string): ShipHull | null {
  return stock.get(key) ?? refits.get(key) ?? null;
}

/** Put a finished bake to use. */
function adoptShip(fit: ShipFit, bake: ShipBake): void {
  const key = keyOf(fit);
  (isStock(fit) ? stock : refits).set(key, { fit, bake });
  awaited.get(key)?.resolve();
  awaited.delete(key);
  for (const oldest of refits.keys()) {
    if (refits.size <= REFITS_KEPT) {
      break;
    }
    if (oldest !== own) {
      refits.delete(oldest);
    }
  }
}

function failShip(key: string, cause: unknown): void {
  const reason = boundedDiagnosticError(cause, 'Unknown hull failure').message;
  const error = new ShipHullError(`The ${key} hull could not be built: ${reason}`);
  logger.error('RENDER', 'ship_hull_failed', error, { hull: key });
  failed.set(key, error);
  awaited.get(key)?.reject(error);
  awaited.delete(key);
}

function startWorker(): Worker {
  const started = new Worker(new URL('./shipBake.worker.ts', import.meta.url), { type: 'module' });
  started.onmessage = ({ data }: MessageEvent<ShipBakeAnswer>) => {
    if ('bake' in data) {
      adoptShip(data.fit, data.bake);
    } else {
      failShip(keyOf(data.fit), data.failure);
    }
    baking = null;
    bakeNext();
  };
  // The worker itself did not load or died: nothing that waits for it will come.
  started.onerror = (event) => {
    started.terminate();
    worker = null;
    for (const key of [baking, ...waiting.keys()]) {
      if (key !== null) {
        failShip(key, event.message);
      }
    }
    waiting.clear();
    baking = null;
  };
  return started;
}

function bakeNext(): void {
  const key = own !== null && waiting.has(own) ? own : waiting.keys().next().value;
  const fit = key === undefined ? undefined : waiting.get(key);
  if (baking !== null || key === undefined || !fit) {
    return;
  }
  waiting.delete(key);
  baking = key;
  worker ??= startWorker();
  worker.postMessage(fit);
}

/** Have a ship's hull baked, unless it is ready, on its way or known not to bake. */
export function requestShip(fit: ShipFit): void {
  const key = keyOf(fit);
  if (!(hullOf(key) || failed.has(key) || waiting.has(key) || baking === key)) {
    waiting.set(key, fit);
    bakeNext();
  }
}

/** Have the hull of the pilot on this screen baked before every other. */
export function requestOwnShip(fit: ShipFit): void {
  const key = keyOf(fit);
  if (own !== key) {
    // A part tried and changed again: its hull is no longer wanted, unless someone waits for it.
    if (own !== null && !awaited.has(own)) {
      waiting.delete(own);
    }
    own = key;
  }
  requestShip(fit);
}

export function isHullReady(fit: ShipFit): boolean {
  return hullOf(keyOf(fit)) !== null;
}

/** Resolves once the pilot's own hull is ready to fly; throws `ShipHullError` when it cannot be. */
export function ownHullReady(fit: ShipFit): Promise<void> {
  const key = keyOf(fit);
  if (hullOf(key)) {
    own = key;
    return Promise.resolve();
  }
  failed.delete(key);
  const wait = awaited.get(key) ?? Promise.withResolvers<void>();
  awaited.set(key, wait);
  requestOwnShip(fit);
  return wait.promise;
}

/** Have a hull that is on screen without a picture baked before the others that wait. */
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

/**
 * The hull to draw the pilot on this screen in: their own, or for the moment a tool changed in
 * flight takes to bake, the one they wore until then. Never one they have not flown.
 */
export function ownShipHull(fit: ShipFit): ShipHull | null {
  const ready = hullOf(keyOf(fit));
  if (ready) {
    own = keyOf(fit);
    worn = ready;
  } else {
    requestOwnShip(fit);
  }
  return worn?.fit.kitId === fit.kitId ? worn : null;
}

/** The hull to draw a crewmate from: their own, else its stock hull, else any of its kit, else null. */
export function shipHull(fit: ShipFit): ShipHull | null {
  const key = keyOf(fit);
  const refit = refits.get(key);
  if (refit) {
    refits.delete(key);
    refits.set(key, refit);
    return refit;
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
