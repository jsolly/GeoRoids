/**
 * What the title shows about each hull: its role on the crew and a few
 * figures from the shared rules, with the loadout the next launch flies. Every bar is scaled against the larger of the
 * two ships' figures for that stat, so the hulls' differences read at a glance:
 * each wins two stats, and the other ship's figure is marked on the same bar.
 */
import { cargoCapacity } from '../../../shared/economy';
import type { ShipLoadout } from '../../../shared/loadout';
import { loadoutMass, loadoutMaxHealth, loadoutShotCooldown } from '../../../shared/loadoutStats';
import { getShipKit, SHIP_KIT_IDS } from '../../../shared/shipKits';
import type { ShipKitId } from '../../../shared-types';

interface ShipStat {
  readonly label: string;
  readonly text: string;
  /** This ship's figure as a share of the larger of the two. */
  readonly share: number;
  /** The other ship's figure on the same scale. */
  readonly rival: number;
}

interface ShipEntry {
  readonly id: ShipKitId;
  readonly name: string;
  readonly rivalName: string;
  readonly role: string;
  readonly description: string;
  readonly ability: string;
  readonly stats: readonly ShipStat[];
}

const ROLES: Record<ShipKitId, { role: string; description: string }> = {
  scout: {
    role: 'The strategist',
    description: 'Quick and light. Reads the belt and picks where the crew strikes next.',
  },
  hauler: {
    role: 'The muscle',
    description: 'Heavy and armoured. Drags the biggest rock home to the furnace.',
  },
};

const STATS: readonly {
  label: string;
  of: (ship: { kitId: ShipKitId; loadout: ShipLoadout }) => number;
  show: (value: number, most: number) => string;
}[] = [
  { label: 'Hull', of: loadoutMaxHealth, show: (v) => `${v}` },
  { label: 'Cargo', of: (ship) => cargoCapacity(ship.kitId), show: (v) => `${v}` },
  {
    // Lighter hulls turn and stop faster: agility is the inverse of mass, out of 100.
    label: 'Agility',
    of: (ship) => 1 / loadoutMass(ship),
    show: (v, most) => `${Math.round((100 * v) / most)}`,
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
    ...ROLES[id],
    stats: STATS.map((stat) => {
      const most = Math.max(...SHIP_KIT_IDS.map((kitId) => stat.of({ kitId, loadout })));
      const value = stat.of({ kitId: id, loadout });
      return {
        label: stat.label,
        text: stat.show(value, most),
        share: value / most,
        rival: stat.of({ kitId: rival, loadout }) / most,
      };
    }),
  };
}
