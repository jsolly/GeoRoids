import { type ShipLoadout, STOCK_LOADOUT, sameLoadout } from './loadout';
import { purchasedHullColor } from './townStore';

/** What a pilot holds that its player would lose with it. */
interface PilotHoldings {
  readonly score: number;
  readonly cargo?: number | undefined;
  readonly purchases?: readonly string[] | undefined;
  /** The hull's color; only a catalog paint bought at Town Square counts. */
  readonly hullColor?: string | undefined;
  readonly silk?: number | undefined;
  readonly equipment?: readonly string[] | undefined;
  readonly loadout?: ShipLoadout | undefined;
}

/**
 * Whether a pilot's holdings are progress: banked points, cargo in the hold,
 * Town Square purchase receipts, a bought hull paint, silk, salvaged
 * equipment, or a refit away from the stock loadout. Its id, key, callsign, ship kit, pose, health and recent flight
 * are not, since a fresh pilot under the same key starts the same way, and
 * neither is its release provenance.
 *
 * A pilot has progress when this holds or when a saved world record names it:
 * a rock's surveyors, boost crew or mining history (a survey or boost is a
 * claim on that rock's delivery points), a launched survey probe, which names
 * its Scout on what it scans, a downing, a hive's contributors, or a civic
 * module's builder. The row cannot show those, so the server saves the pilot
 * the moment one is made (`PilotLedger.retain`). The server saves a new pilot
 * only once it has progress.
 */
export function pilotHasProgress(pilot: PilotHoldings): boolean {
  return (
    pilot.score > 0 ||
    (pilot.cargo ?? 0) > 0 ||
    (pilot.purchases?.length ?? 0) > 0 ||
    (pilot.hullColor !== undefined && purchasedHullColor(pilot.hullColor)) ||
    (pilot.silk ?? 0) > 0 ||
    (pilot.equipment?.length ?? 0) > 0 ||
    (pilot.loadout !== undefined && !sameLoadout(pilot.loadout, STOCK_LOADOUT))
  );
}
