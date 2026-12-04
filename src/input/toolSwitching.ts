import { canEquipUtility } from '../../shared/equipment';
import {
  HAULER_UTILITY_IDS,
  haulerUtilityOf,
  SCOUT_UTILITY_IDS,
  scoutUtilityOf,
} from '../../shared/shipUtilities';
import type { HaulerUtilityId, ScoutUtilityId } from '../../shared-types';
import type { Player } from '../entities/player/Player';
import { HAULER_UTILITY } from '../entities/ship/haulerUtility';
import type { Ship } from '../entities/ship/Ship';
import { SCOUT_UTILITY } from '../entities/ship/scoutUtility';
import { equipInventoryUtility } from '../runtime/inventory';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { notifyActionState } from './controlSources';
import { utilityShortLabel } from './touchAbility';

export type OwnedToolSlot = {
  readonly id: HaulerUtilityId | ScoutUtilityId;
  readonly slot: number;
  readonly label: string;
  readonly name: string;
  readonly selected: boolean;
};

function canSwitchTools(player: Player): boolean {
  const ship = player.ship;
  return (
    getOpenGameOverlay() === null && ship.health > 0 && !ship.exploding && !ship.furnaceTransit
  );
}

/** Ordered list of tools the pilot currently owns and can equip live in flight. */
export function readOwnedToolSlots(
  ship: Pick<Ship, 'kitId' | 'equipment' | 'haulerUtility' | 'scoutUtility'> | null | undefined
): readonly OwnedToolSlot[] {
  if (!ship) {
    return Object.freeze([]);
  }
  if (ship.kitId === 'hauler') {
    const active = haulerUtilityOf(ship);
    return Object.freeze(
      HAULER_UTILITY_IDS.filter((id) => canEquipUtility(ship, id)).map((id, index) =>
        Object.freeze({
          id,
          slot: index + 1,
          label: utilityShortLabel(id),
          name: HAULER_UTILITY[id].name,
          selected: active === id,
        })
      )
    );
  }
  const active = scoutUtilityOf(ship);
  return Object.freeze(
    SCOUT_UTILITY_IDS.filter((id) => canEquipUtility(ship, id)).map((id, index) =>
      Object.freeze({
        id,
        slot: index + 1,
        label: utilityShortLabel(id),
        name: SCOUT_UTILITY[id].name,
        selected: active === id,
      })
    )
  );
}

/** Cycle forward (+1) or backward (-1) across owned tools live in flight. */
export function cycleOwnedTool(player: Player, delta: 1 | -1): boolean {
  if (!canSwitchTools(player)) {
    return false;
  }
  const slots = readOwnedToolSlots(player.ship);
  if (slots.length < 2) {
    return false;
  }
  const current = slots.findIndex((slot) => slot.selected);
  const start = Math.max(current, 0);
  const next = slots[(start + delta + slots.length) % slots.length];
  if (!next) {
    return false;
  }
  const changed = equipInventoryUtility(next.id, player);
  if (changed) {
    notifyActionState();
  }
  return changed;
}

/** Directly equip one owned tool by zero-based slot index (keys 1-3 or desktop dock chips). */
export function selectOwnedToolSlot(player: Player, slotIndex: number): boolean {
  if (!canSwitchTools(player)) {
    return false;
  }
  const target = readOwnedToolSlots(player.ship)[slotIndex];
  if (!target) {
    return false;
  }
  const changed = equipInventoryUtility(target.id, player);
  if (changed) {
    notifyActionState();
  }
  return changed;
}
