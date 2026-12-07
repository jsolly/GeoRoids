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
import { getOpenGameOverlay } from '../runtime/overlayState';
import { equipShipTool } from '../runtime/shipTools';
import { notifyActionState } from './controlSources';
import { noteToolCycle } from './toolCycleNotice';

type OwnedToolSlot = {
  readonly id: HaulerUtilityId | ScoutUtilityId;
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
function readOwnedToolSlots(
  ship: Pick<Ship, 'kitId' | 'equipment' | 'haulerUtility' | 'scoutUtility'> | null | undefined
): readonly OwnedToolSlot[] {
  if (!ship) {
    return Object.freeze([]);
  }
  if (ship.kitId === 'hauler') {
    const active = haulerUtilityOf(ship);
    return Object.freeze(
      HAULER_UTILITY_IDS.filter((id) => canEquipUtility(ship, id)).map((id) =>
        Object.freeze({
          id,
          name: HAULER_UTILITY[id].name,
          selected: active === id,
        })
      )
    );
  }
  const active = scoutUtilityOf(ship);
  return Object.freeze(
    SCOUT_UTILITY_IDS.filter((id) => canEquipUtility(ship, id)).map((id) =>
      Object.freeze({
        id,
        name: SCOUT_UTILITY[id].name,
        selected: active === id,
      })
    )
  );
}

function nextOwnedTool(player: Player, delta: 1 | -1): OwnedToolSlot | null {
  const slots = readOwnedToolSlots(player.ship);
  if (slots.length < 2) {
    return null;
  }
  const start = Math.max(
    slots.findIndex((slot) => slot.selected),
    0
  );
  return slots[(start + delta + slots.length) % slots.length] ?? null;
}

/**
 * Cycle forward (+1) or backward (-1) across owned tools live in flight. Every
 * attempt is recorded, including one with nothing to switch to, so the dock
 * button and a note beside the ship answer it either way.
 */
export function cycleOwnedTool(player: Player, delta: 1 | -1): boolean {
  if (!canSwitchTools(player)) {
    return false;
  }
  const next = nextOwnedTool(player, delta);
  const changed = next !== null && equipShipTool(next.id, player);
  noteToolCycle(changed && next ? next.name : null);
  notifyActionState();
  return changed;
}

/** Directly equip one owned tool by zero-based slot index (desktop keys 1-3). */
export function selectOwnedToolSlot(player: Player, slotIndex: number): boolean {
  if (!canSwitchTools(player)) {
    return false;
  }
  const target = readOwnedToolSlots(player.ship)[slotIndex];
  if (!target) {
    return false;
  }
  const changed = equipShipTool(target.id, player);
  if (changed) {
    notifyActionState();
  }
  return changed;
}
