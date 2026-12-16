/**
 * What the title shows about each hull: its role on the crew and a few
 * figures from the shared rules. Every bar is scaled against the larger of the
 * two ships' figures for that stat, so the hulls' differences read at a glance:
 * each wins two stats, and the other ship's figure is marked on the same bar.
 */
import { cargoCapacity } from '../../../shared/economy';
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
  of: (kit: ShipKitId) => number;
  show: (value: number, most: number) => string;
}[] = [
  { label: 'Hull', of: (kit) => getShipKit(kit).maxHealth, show: (v) => `${v}` },
  { label: 'Cargo', of: (kit) => cargoCapacity(kit), show: (v) => `${v}` },
  {
    // Lighter hulls turn and stop faster: agility is the inverse of mass, out of 100.
    label: 'Agility',
    of: (kit) => 1 / getShipKit(kit).mass,
    show: (v, most) => `${Math.round((100 * v) / most)}`,
  },
  {
    label: 'Fire rate',
    of: (kit) => 1000 / getShipKit(kit).shotCooldown,
    show: (v) => `${v.toFixed(1)}/s`,
  },
];

function entry(id: ShipKitId): ShipEntry {
  const rival = SHIP_KIT_IDS.find((other) => other !== id) ?? id;
  const kit = getShipKit(id);
  return {
    id,
    name: kit.name,
    rivalName: getShipKit(rival).name,
    ability: kit.abilityName,
    ...ROLES[id],
    stats: STATS.map((stat) => {
      const most = Math.max(...SHIP_KIT_IDS.map(stat.of));
      const value = stat.of(id);
      return {
        label: stat.label,
        text: stat.show(value, most),
        share: value / most,
        rival: stat.of(rival) / most,
      };
    }),
  };
}

export const SHIP_ROSTER: Record<ShipKitId, ShipEntry> = {
  scout: entry('scout'),
  hauler: entry('hauler'),
};
