/**
 * What the title shows about each hull: what it does for the crew and a few
 * figures from the shared rules, with the loadout the next launch flies. Every
 * bar is scaled against the largest figure either ship has for that stat, as
 * built or refitted, so the hulls' differences read at a glance and a refit
 * moves the bars: each hull wins two stats, and the other ship's figure is
 * marked on the same bar.
 */
import { cargoCapacity } from '../../../shared/economy';
import { type ShipLoadout, STOCK_LOADOUT } from '../../../shared/loadout';
import {
  loadoutMass,
  loadoutMaxHealth,
  loadoutShotCooldown,
  loadoutTurnSpeed,
} from '../../../shared/loadoutStats';
import { getShipKit, SHIP_KIT_IDS } from '../../../shared/shipKits';
import type { ShipKitId } from '../../../shared-types';

interface ShipStat {
  readonly label: string;
  readonly text: string;
  /** This ship's figure as a share of the largest there is. */
  readonly share: number;
  /** The other ship's figure on the same scale. */
  readonly rival: number;
}

interface ShipEntry {
  readonly id: ShipKitId;
  readonly name: string;
  readonly rivalName: string;
  /** What it does, for a pilot who has never flown one. */
  readonly job: string;
  readonly ability: string;
  readonly stats: readonly ShipStat[];
}

const JOBS: Record<ShipKitId, string> = {
  scout: 'Finds minerals',
  hauler: 'Tows asteroids',
};

const STATS: readonly {
  label: string;
  of: (ship: { kitId: ShipKitId; loadout: ShipLoadout }) => number;
  /** `best` is the better hull's figure as built. */
  show: (value: number, best: number) => string;
}[] = [
  { label: 'Hull', of: loadoutMaxHealth, show: (v) => `${v}` },
  { label: 'Cargo', of: (ship) => cargoCapacity(ship.kitId), show: (v) => `${v}` },
  {
    // How fast the hull comes round for its weight, against the nimbler hull as built: 100.
    label: 'Agility',
    of: (ship) => loadoutTurnSpeed(ship) / loadoutMass(ship),
    show: (v, best) => `${Math.round((100 * v) / best)}`,
  },
  {
    label: 'Fire rate',
    of: (ship) => 1000 / loadoutShotCooldown(ship),
    show: (v) => `${v.toFixed(1)}/s`,
  },
];

/** A hull as it would launch now, against the other hull with the same modules. */
export function shipEntry(id: ShipKitId, loadout: ShipLoadout): ShipEntry {
  const rival = SHIP_KIT_IDS.find((other) => other !== id) ?? id;
  const kit = getShipKit(id);
  return {
    id,
    name: kit.name,
    rivalName: getShipKit(rival).name,
    ability: kit.abilityName,
    job: JOBS[id],
    stats: STATS.map((stat) => {
      const best = (fitted: ShipLoadout) =>
        Math.max(...SHIP_KIT_IDS.map((kitId) => stat.of({ kitId, loadout: fitted })));
      const most = Math.max(best(STOCK_LOADOUT), best(loadout));
      const value = stat.of({ kitId: id, loadout });
      return {
        label: stat.label,
        text: stat.show(value, best(STOCK_LOADOUT)),
        share: value / most,
        rival: stat.of({ kitId: rival, loadout }) / most,
      };
    }),
  };
}
