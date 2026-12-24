import type { ShipKitId } from '../shared-types';
import { GAME, SHIP } from './constants/gameplay';
import { loadoutFactor, type ShipLoadout } from './loadout';

export const SHIP_KIT_IDS = ['scout', 'hauler'] as const;

export const DEFAULT_SHIP_KIT_ID: ShipKitId = 'scout';

export type ShipAbilityId = 'surveyScan' | 'harpoon';

interface ShipKit {
  id: ShipKitId;
  name: string;
  abilityId: ShipAbilityId;
  abilityName: string;
  maxHealth: number;
  size: number;
  /** Contact mass (`shared/physics/body.ts`): the barge frame outweighs a Scout four to one. */
  mass: number;
  shotCooldown: number;
}

/**
 * Hauler hull length in world units (hit radius 48): about 1.25 times the Scout's `SHIP.SIZE`,
 * so the barge reads larger without dwarfing the Scout.
 */
const HAULER_SIZE = 96;

export const SHIP_ABILITY = {
  HARPOON_RANGE: 280,
  /** Cable separation tolerance before cargo detaches. */
  HARPOON_SLACK: 1.25,
  /** Resource Tap extract completes after this latch duration. */
  TAP_EXTRACT_FRAMES: 90,
  TAP_EXTRACT_BURSTS: 4,
  SCAN_RANGE: 1200,
  /** Mineral Scan fires this many radar pulses, then ends. */
  SCAN_PULSES: 1,
  /** Active classification window: one pulse at the previous per-pulse speed. */
  SCAN_FRAMES: 2 * GAME.FPS,
  ASTEROID_DAMAGE_MULTIPLIER: 2,
  COOLDOWN_FRAMES: {
    /** Time from activation until Mineral Scan can fire again. */
    scout: 20 * GAME.FPS,
    hauler: 180,
  },
} as const;

const KITS: Record<ShipKitId, ShipKit> = {
  scout: {
    id: 'scout',
    name: 'Scout',
    abilityId: 'surveyScan',
    abilityName: 'Mineral scan',
    maxHealth: SHIP.MAX_HEALTH,
    size: SHIP.SIZE,
    mass: 260,
    shotCooldown: 250,
  },
  hauler: {
    id: 'hauler',
    name: 'Hauler',
    abilityId: 'harpoon',
    abilityName: 'Harpoon',
    maxHealth: 140,
    size: HAULER_SIZE,
    mass: 1_100,
    shotCooldown: 280,
  },
};

export function isShipKitId(value: unknown): value is ShipKitId {
  return typeof value === 'string' && (SHIP_KIT_IDS as readonly string[]).includes(value);
}

export function parseShipKitId(value: unknown): ShipKitId {
  return isShipKitId(value) ? value : DEFAULT_SHIP_KIT_ID;
}

export function getShipKit(kitId: unknown): ShipKit {
  return KITS[parseShipKitId(kitId)];
}

export function listShipKits(): ShipKit[] {
  return SHIP_KIT_IDS.map((id) => KITS[id]);
}

interface KitStatTarget {
  kitId: ShipKitId;
  maxHealth: number;
  health: number;
  /** The mounted modules (`./loadout`); missing flies stock. */
  loadout?: ShipLoadout | undefined;
}

interface KitShipTarget extends KitStatTarget {
  r: number;
  shotCooldown: number;
}

/** Draw, collision, latch, and loot all use this kit hull radius. */
export function hullRadiusForKit(kitId: unknown): number {
  return getShipKit(kitId).size / 2;
}

/** Shared kit application with the target's loadout. Does not touch playfield colors. */
export function applyShipKitStats(target: KitStatTarget, kitId: unknown): ShipKit {
  const kit = getShipKit(kitId);
  target.kitId = kit.id;
  target.maxHealth = Math.round(kit.maxHealth * loadoutFactor(target, 'hull'));
  target.health = target.maxHealth;
  return kit;
}

export function applyShipKitToShip(ship: KitShipTarget, kitId: unknown): ShipKit {
  const kit = applyShipKitStats(ship, kitId);
  ship.r = hullRadiusForKit(kit.id);
  ship.shotCooldown = Math.round(kit.shotCooldown * loadoutFactor(ship, 'fireInterval'));
  return kit;
}
