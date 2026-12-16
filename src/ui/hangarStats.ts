import { GAME } from '../../shared/constants/gameplay';
import { kitSlots, type LoadoutSlot, type ShipLoadout } from '../../shared/loadout';
import {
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
  readonly sense: StatSense;
  /** The slots whose modules move this stat. */
  readonly slots: readonly LoadoutSlot[];
  /** Full-bar value. */
  readonly scale: number;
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
    sense: 'higher',
    slots: ['hull', 'engine'],
    scale: 280,
    digits: 0,
    value: (host) => loadoutThrust(host) * GAME.FPS,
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
}

function format(value: number, digits: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function compareRow(
  stat: Pick<StatDefinition, 'id' | 'label' | 'unit' | 'sense' | 'scale' | 'digits'>,
  current: number,
  next: number
): HangarStatRow {
  const currentText = format(current, stat.digits);
  const nextText = format(next, stat.digits);
  const same = currentText === nextText;
  const up = next > current;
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
    currentFill: Math.min(1, current / stat.scale),
    nextFill: Math.min(1, next / stat.scale),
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
      stat.value({ kitId, loadout: candidate })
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
