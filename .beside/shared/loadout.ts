import type { ShipKitId } from '../shared-types';
import { GAME } from './constants/gameplay';
import { insideTownStore } from './townStore';

/**
 * A pilot's refit: one module in each of the ship's mounts. Every module is a
 * trade, never a straight upgrade, so the hangar is a choice of how to fly,
 * not a grind. The server owns the loadout (it validates every refit, saves
 * it with the pilot and sends it on the pilot's snapshot row); the client
 * flies its own ship from the row it receives.
 */
const LOADOUT_SLOTS = ['hull', 'engine', 'laser', 'towRig', 'scanner'] as const;
export type LoadoutSlot = (typeof LOADOUT_SLOTS)[number];

/** Multipliers on the kit's stock numbers; a missing key is 1. */
interface ModuleEffect {
  readonly hull?: number;
  readonly mass?: number;
  readonly thrust?: number;
  readonly turn?: number;
  /** Top speed, in free cruise and on a rail alike. */
  readonly speed?: number;
  /** Time between sustained shots. Above 1 fires slower. */
  readonly fireInterval?: number;
  readonly rockDamage?: number;
  readonly towReach?: number;
  readonly towPull?: number;
  readonly scanReach?: number;
  readonly scanCooldown?: number;
}

interface ShipModule {
  readonly id: string;
  readonly slot: LoadoutSlot;
  readonly name: string;
  /** One line on what it is for. */
  readonly role: string;
  readonly effect: ModuleEffect;
}

const MODULE_LIST = [
  {
    id: 'frame-standard',
    slot: 'hull',
    name: 'Survey Frame',
    role: 'Balanced stock hull.',
    effect: {},
  },
  {
    id: 'frame-bastion',
    slot: 'hull',
    name: 'Bastion Plating',
    role: 'Takes a beating and shoulders rocks aside, but drags on the engines.',
    effect: { hull: 1.4, mass: 1.3, thrust: 0.85 },
  },
  {
    id: 'frame-gossamer',
    slot: 'hull',
    name: 'Gossamer Frame',
    role: 'Light and nimble; one bad ram hurts.',
    effect: { hull: 0.7, mass: 0.75, thrust: 1.12, turn: 1.1 },
  },
  {
    id: 'engine-standard',
    slot: 'engine',
    name: 'Kestrel Drive',
    role: 'Even thrust and turn.',
    effect: {},
  },
  {
    id: 'engine-torch',
    slot: 'engine',
    name: 'Torch Drive',
    role: 'Fast off the mark and on the long run; wide turns.',
    effect: { thrust: 1.35, turn: 0.82, speed: 1.12 },
  },
  {
    id: 'engine-vane',
    slot: 'engine',
    name: 'Vane Thrusters',
    role: 'Pivots on the spot for dogfights and tight fields.',
    effect: { thrust: 0.88, turn: 1.35, speed: 0.95 },
  },
  {
    id: 'laser-standard',
    slot: 'laser',
    name: 'Cutter Laser',
    role: 'Stock mining laser.',
    effect: {},
  },
  {
    id: 'laser-lance',
    slot: 'laser',
    name: 'Lance Laser',
    role: 'Heavy bolts that crack rocks fast, at a slow cadence.',
    effect: { rockDamage: 1.6, fireInterval: 1.45 },
  },
  {
    id: 'laser-stitcher',
    slot: 'laser',
    name: 'Stitcher Laser',
    role: 'Rapid light bolts for chasing spiders.',
    effect: { rockDamage: 0.7, fireInterval: 0.65 },
  },
  {
    id: 'tow-standard',
    slot: 'towRig',
    name: 'Standard Winch',
    role: 'Stock tow cable.',
    effect: {},
  },
  {
    id: 'tow-heavy',
    slot: 'towRig',
    name: 'Heavy Winch',
    role: 'Drags big cargo hard; the line must fly closer to latch.',
    effect: { towPull: 1.6, towReach: 0.8 },
  },
  {
    id: 'tow-longline',
    slot: 'towRig',
    name: 'Longline Reel',
    role: 'Latches from far off; the cargo follows lazily.',
    effect: { towPull: 0.75, towReach: 1.4 },
  },
  {
    id: 'scan-standard',
    slot: 'scanner',
    name: 'Survey Array',
    role: 'Stock Mineral Scan.',
    effect: {},
  },
  {
    id: 'scan-deep',
    slot: 'scanner',
    name: 'Deep Array',
    role: 'Reads rocks far across the field; slow to recharge.',
    effect: { scanReach: 1.4, scanCooldown: 1.5 },
  },
  {
    id: 'scan-quick',
    slot: 'scanner',
    name: 'Quick Array',
    role: 'Pings often over a short reach.',
    effect: { scanReach: 0.75, scanCooldown: 0.55 },
  },
] as const satisfies readonly ShipModule[];

export type ShipModuleId = (typeof MODULE_LIST)[number]['id'];
export type ShipLoadout = { readonly [Slot in LoadoutSlot]: ShipModuleId };

const MODULES: ReadonlyMap<string, ShipModule> = new Map(
  MODULE_LIST.map((module) => [module.id, module])
);

export const STOCK_LOADOUT: ShipLoadout = Object.freeze({
  hull: 'frame-standard',
  engine: 'engine-standard',
  laser: 'laser-standard',
  towRig: 'tow-standard',
  scanner: 'scan-standard',
});

/** The mounts each kit carries: a Scout has no tow rig, a Hauler no scanner. */
const KIT_SLOTS: Readonly<Record<ShipKitId, readonly LoadoutSlot[]>> = {
  scout: ['hull', 'engine', 'laser', 'scanner'],
  hauler: ['hull', 'engine', 'laser', 'towRig'],
};

export const LOADOUT_REFIT = {
  /** After a join, a refit is accepted this long, so the title hangar's choice flies with the pilot. */
  LAUNCH_WINDOW_FRAMES: 10 * GAME.FPS,
  AWAY: 'Dock at Town Square to refit',
} as const;

export function kitSlots(kitId: ShipKitId): readonly LoadoutSlot[] {
  return KIT_SLOTS[kitId];
}

export function shipModule(id: ShipModuleId): ShipModule {
  const module = MODULES.get(id);
  if (!module) {
    throw new Error(`Unknown ship module ${id}`);
  }
  return module;
}

type ListedModule = (typeof MODULE_LIST)[number];

export function modulesForSlot(slot: LoadoutSlot): readonly ListedModule[] {
  return MODULE_LIST.filter((module) => module.slot === slot);
}

export function isShipLoadout(value: unknown): value is ShipLoadout {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === LOADOUT_SLOTS.length &&
    LOADOUT_SLOTS.every((slot) => {
      const id = record[slot];
      return typeof id === 'string' && MODULES.get(id)?.slot === slot;
    })
  );
}

export function sameLoadout(a: ShipLoadout, b: ShipLoadout): boolean {
  return LOADOUT_SLOTS.every((slot) => a[slot] === b[slot]);
}

/** A loadout with one mount swapped. */
export function withModule(loadout: ShipLoadout, id: ShipModuleId): ShipLoadout {
  return { ...loadout, [shipModule(id).slot]: id };
}

/** Whether a pilot at `position`, `framesSinceLaunch` frames after joining, may refit. */
export function canRefitAt(position: { x: number; y: number }, framesSinceLaunch: number): boolean {
  return framesSinceLaunch <= LOADOUT_REFIT.LAUNCH_WINDOW_FRAMES || insideTownStore(position);
}

export interface LoadoutHost {
  readonly kitId?: ShipKitId | string | undefined;
  readonly loadout?: ShipLoadout | undefined;
}

/** The product of every mounted module's multiplier for `key` on this kit. */
export function loadoutFactor(host: LoadoutHost, key: keyof ModuleEffect): number {
  const loadout = host.loadout ?? STOCK_LOADOUT;
  let value = 1;
  for (const slot of KIT_SLOTS[host.kitId === 'hauler' ? 'hauler' : 'scout']) {
    value *= shipModule(loadout[slot]).effect[key] ?? 1;
  }
  return value;
}
