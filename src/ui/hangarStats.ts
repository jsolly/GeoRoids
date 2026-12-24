import { GAME, SATELLITE_PICKUP } from '../../shared/constants/gameplay';
import { cargoCapacity } from '../../shared/economy';
import type { SatelliteTypeId } from '../../shared/eoSatellites';
import { kitSlots, type LoadoutSlot, type ShipLoadout, STOCK_LOADOUT } from '../../shared/loadout';
import {
  loadoutCruise,
  loadoutMass,
  loadoutMaxHealth,
  loadoutRockDamage,
  loadoutScanCooldownFrames,
  loadoutScanReach,
  loadoutShotCooldown,
  loadoutThrust,
  loadoutTowPull,
  loadoutTowReach,
  loadoutTurnSpeed,
} from '../../shared/loadoutStats';
import { abilityCooldownFramesFor } from '../../shared/shipAbilities';
import { SURVEY_PROBE } from '../../shared/surveyProbe';
import type { HaulerUtilityId, ScoutUtilityId, ShipKitId } from '../../shared-types';

/** Which way a change reads: up is better, down is better, or a trade either way. */
type StatSense = 'higher' | 'lower' | 'neutral';

interface StatDefinition {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  /** What the number does in play, where its name leaves that open. */
  readonly note?: string;
  readonly sense: StatSense;
  /** The slots whose modules move this stat. */
  readonly slots: readonly LoadoutSlot[];
  /** Full-bar value. */
  readonly scale: number;
  /** What an empty bar stands for on a scale of tenfolds; left out, the bar runs evenly from zero. */
  readonly least?: number;
  readonly digits: number;
  value(host: { kitId: ShipKitId; loadout: ShipLoadout }): number;
}

const STATS: readonly StatDefinition[] = [
  {
    id: 'hull',
    label: 'Hull',
    unit: 'HP',
    sense: 'higher',
    slots: ['hull'],
    scale: 220,
    digits: 0,
    value: loadoutMaxHealth,
  },
  {
    id: 'mass',
    label: 'Mass',
    unit: 't',
    note: 'shoves rocks aside',
    sense: 'neutral',
    slots: ['hull'],
    scale: 1600,
    digits: 0,
    value: loadoutMass,
  },
  {
    id: 'thrust',
    label: 'Acceleration',
    unit: 'm/s²',
    note: 'at any mass',
    sense: 'higher',
    slots: ['hull', 'engine'],
    scale: 340,
    digits: 0,
    value: (host) => loadoutThrust(host) * GAME.FPS,
  },
  {
    id: 'speed',
    label: 'Top speed',
    unit: 'm/s',
    sense: 'higher',
    slots: ['engine'],
    scale: 120,
    digits: 0,
    value: (host) => loadoutCruise(host) * GAME.FPS,
  },
  {
    id: 'turn',
    label: 'Turn rate',
    unit: '°/s',
    sense: 'higher',
    slots: ['hull', 'engine'],
    scale: 800,
    digits: 0,
    value: loadoutTurnSpeed,
  },
  {
    id: 'fire',
    label: 'Fire rate',
    unit: '/s',
    sense: 'higher',
    slots: ['laser'],
    scale: 7,
    digits: 1,
    value: (host) => 1000 / loadoutShotCooldown(host),
  },
  {
    id: 'damage',
    label: 'Rock damage',
    unit: '/bolt',
    sense: 'higher',
    slots: ['laser'],
    scale: 90,
    digits: 0,
    value: loadoutRockDamage,
  },
  {
    id: 'towReach',
    label: 'Tow reach',
    unit: 'm',
    sense: 'higher',
    slots: ['towRig'],
    scale: 420,
    digits: 0,
    value: loadoutTowReach,
  },
  {
    id: 'towPull',
    label: 'Tow pull',
    unit: '×',
    sense: 'higher',
    slots: ['towRig'],
    scale: 1.8,
    digits: 2,
    value: loadoutTowPull,
  },
  {
    id: 'scanReach',
    label: 'Scan reach',
    unit: 'm',
    sense: 'higher',
    slots: ['scanner'],
    scale: 1800,
    digits: 0,
    value: loadoutScanReach,
  },
  {
    id: 'scanRecharge',
    label: 'Scan recharge',
    unit: 's',
    sense: 'lower',
    slots: ['scanner'],
    scale: 32,
    digits: 1,
    value: (host) => loadoutScanCooldownFrames(host) / GAME.FPS,
  },
];

export interface HangarStatRow {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly current: number;
  readonly next: number;
  readonly currentText: string;
  readonly nextText: string;
  /** Signed change as a percent of current, rounded. */
  readonly percent: number;
  /** better, worse, trade (neutral stat changed) or same. */
  readonly verdict: 'better' | 'worse' | 'trade' | 'same';
  /** Bar fills, 0..1. */
  readonly currentFill: number;
  readonly nextFill: number;
  readonly note: string;
  /** Where the bar stood as the ship was built, 0..1, or null for a stat no refit moves. */
  readonly stockFill: number | null;
}

function format(value: number, digits: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function compareRow(
  stat: Omit<StatDefinition, 'slots' | 'value'>,
  current: number,
  next: number,
  stock: number | null = null
): HangarStatRow {
  const currentText = format(current, stat.digits);
  const nextText = format(next, stat.digits);
  const same = currentText === nextText;
  const up = next > current;
  const { least, scale } = stat;
  const fill = (value: number) =>
    Math.min(
      1,
      least === undefined ? value / scale : Math.log(value / least) / Math.log(scale / least)
    );
  const verdict = same
    ? 'same'
    : stat.sense === 'neutral'
      ? 'trade'
      : (stat.sense === 'higher') === up
        ? 'better'
        : 'worse';
  return {
    id: stat.id,
    label: stat.label,
    unit: stat.unit,
    current,
    next,
    currentText,
    nextText,
    percent: same || current === 0 ? 0 : Math.round(((next - current) / current) * 100),
    verdict,
    currentFill: fill(current),
    nextFill: fill(next),
    note: stat.note ?? '',
    stockFill: stock === null ? null : fill(stock),
  };
}

/**
 * The stats a kit flies with, comparing `equipped` against `candidate`. With a
 * slot, only the stats that slot's modules move; without, every stat the kit
 * has, so the systems panel and the compare panel read one table.
 */
export function hangarStatRows(
  kitId: ShipKitId,
  equipped: ShipLoadout,
  candidate: ShipLoadout,
  slot: LoadoutSlot | null
): HangarStatRow[] {
  const mounts = kitSlots(kitId);
  return STATS.filter(
    (stat) =>
      stat.slots.some((s) => mounts.includes(s)) && (slot === null || stat.slots.includes(slot))
  ).map((stat) =>
    compareRow(
      stat,
      stat.value({ kitId, loadout: equipped }),
      stat.value({ kitId, loadout: candidate }),
      stat.value({ kitId, loadout: STOCK_LOADOUT })
    )
  );
}

type ToolId = HaulerUtilityId | ScoutUtilityId;

/** What a tool reaches, in metres, or null for a tool that reaches nothing. */
function toolReach(kitId: ShipKitId, loadout: ShipLoadout, tool: ToolId) {
  if (tool === 'survey_probe') {
    return SURVEY_PROBE.RANGE;
  }
  if (tool === 'mineral_scan') {
    return loadoutScanReach({ kitId, loadout });
  }
  if (tool === 'boost_coupling') {
    return null;
  }
  return loadoutTowReach({ kitId, loadout });
}

function toolRecharge(kitId: ShipKitId, loadout: ShipLoadout, tool: ToolId): number {
  return (
    abilityCooldownFramesFor({
      kitId,
      loadout,
      ...(kitId === 'scout' ? { scoutUtility: tool } : {}),
    }) / GAME.FPS
  );
}

/** A tool against the one the ship has equipped: recharge, and reach where both reach. */
export function toolStatRows(
  kitId: ShipKitId,
  loadout: ShipLoadout,
  equipped: ToolId,
  candidate: ToolId
): HangarStatRow[] {
  const rows = [
    compareRow(
      { id: 'recharge', label: 'Recharge', unit: 's', sense: 'lower', scale: 32, digits: 1 },
      toolRecharge(kitId, loadout, equipped),
      toolRecharge(kitId, loadout, candidate)
    ),
  ];
  const reach = toolReach(kitId, loadout, equipped);
  const nextReach = toolReach(kitId, loadout, candidate);
  if (reach !== null && nextReach !== null) {
    rows.push(
      compareRow(
        { id: 'reach', label: 'Reach', unit: 'm', sense: 'higher', scale: 1800, digits: 0 },
        reach,
        nextReach
      )
    );
  }
  return rows;
}

/** What each satellite really is up there: the widest strip it sees in one pass and its orbit height in km, its sharpest pixel in metres, mass in t. */
const SATELLITE_MISSION: Readonly<
  Record<
    SatelliteTypeId,
    { readonly view: number; readonly pixel: number; readonly height: number; readonly mass: number }
  >
> = {
  'landsat-7': { view: 185, pixel: 15, height: 705, mass: 2.2 },
  terra: { view: 2330, pixel: 15, height: 705, mass: 5.2 },
  aqua: { view: 2330, pixel: 250, height: 705, mass: 3.1 },
  'goes-16': { view: 12_742, pixel: 500, height: 35_786, mass: 5.2 },
  envisat: { view: 1150, pixel: 30, height: 790, mass: 8.2 },
  'worldview-3': { view: 13, pixel: 0.31, height: 617, mass: 2.8 },
};

/** One satellite to weigh up: its type, and its health as a share of a new one's. */
export interface SatelliteShape {
  readonly typeId: SatelliteTypeId;
  readonly health: number;
}

/**
 * A satellite against another: first what is left of a worn one, the time it will last and the hull
 * that sets it, then what sets the real missions apart. Every new satellite flies, lasts and
 * scans alike, so between two of those there is nothing to read in the first two rows, and they
 * are left out.
 */
export function satelliteStatRows(from: SatelliteShape, to: SatelliteShape): HangarStatRow[] {
  const full = SATELLITE_PICKUP.LIFETIME_FRAMES / GAME.FPS;
  const worn = from.health < 1 || to.health < 1;
  const [was, next] = [SATELLITE_MISSION[from.typeId], SATELLITE_MISSION[to.typeId]];
  return [
    ...(worn
      ? [
          compareRow(
            {
              id: 'orbitTime',
              label: 'Time left in orbit',
              unit: 's',
              sense: 'higher',
              scale: full,
              digits: 0,
            },
            from.health * full,
            to.health * full
          ),
          compareRow(
            {
              id: 'orbitHull',
              label: 'Hull',
              unit: 'HP',
              sense: 'higher',
              scale: SATELLITE_PICKUP.HEALTH,
              digits: 0,
            },
            from.health * SATELLITE_PICKUP.HEALTH,
            to.health * SATELLITE_PICKUP.HEALTH
          ),
        ]
      : []),
    compareRow(
      {
        id: 'orbitView',
        label: 'Widest view',
        unit: 'km',
        sense: 'higher',
        scale: 13_000,
        least: 5,
        digits: 0,
      },
      was.view,
      next.view
    ),
    compareRow(
      {
        id: 'orbitPixel',
        label: 'Sharpest pixel',
        unit: 'm',
        sense: 'lower',
        scale: 1000,
        least: 0.1,
        digits: was.pixel < 1 || next.pixel < 1 ? 2 : 0,
      },
      was.pixel,
      next.pixel
    ),
    compareRow(
      {
        id: 'orbitHeight',
        label: 'Orbit height',
        unit: 'km',
        sense: 'neutral',
        scale: 40_000,
        least: 200,
        digits: 0,
      },
      was.height,
      next.height
    ),
    compareRow(
      { id: 'orbitMass', label: 'Mass', unit: 't', sense: 'neutral', scale: 9, digits: 1 },
      was.mass,
      next.mass
    ),
  ];
}

/** An ore pod against another hull's: how much it carries, and how much of that is aboard. */
export function holdStatRows(kitId: ShipKitId, podKitId: ShipKitId, ore: number): HangarStatRow[] {
  const most = Math.max(cargoCapacity('scout'), cargoCapacity('hauler'));
  return [
    compareRow(
      { id: 'holdSize', label: 'Hold', unit: 'ore', sense: 'higher', scale: most, digits: 0 },
      cargoCapacity(kitId),
      cargoCapacity(podKitId)
    ),
    compareRow(
      { id: 'holdOre', label: 'Aboard', unit: 'ore', sense: 'higher', scale: most, digits: 0 },
      Math.min(ore, cargoCapacity(kitId)),
      Math.min(ore, cargoCapacity(podKitId))
    ),
  ];
}

/** Silk in the pilot's ledger. */
export function silkStatRows(silk: number): HangarStatRow[] {
  return [
    compareRow(
      {
        id: 'silk',
        label: 'Stored',
        unit: 'silk',
        sense: 'higher',
        scale: Math.max(10, silk),
        digits: 0,
      },
      silk,
      silk
    ),
  ];
}
