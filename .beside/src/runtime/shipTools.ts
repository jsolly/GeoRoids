import { canEquipUtility } from '../../shared/equipment';
import { setHaulerUtilityOnHost, setScoutUtilityOnHost } from '../../shared/shipAbilities';
import { getShipKit } from '../../shared/shipKits';
import {
  HAULER_UTILITY_IDS,
  haulerUtilityOf,
  isHaulerUtilityId,
  isScoutUtilityId,
  SCOUT_UTILITY_IDS,
  scoutUtilityOf,
} from '../../shared/shipUtilities';
import type { HaulerUtilityId, ScoutUtilityId } from '../../shared-types';
import { playCue } from '../audio/soundEngine';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { HAULER_UTILITY } from '../entities/ship/haulerUtility';
import { SCOUT_UTILITY } from '../entities/ship/scoutUtility';
import { takeControls } from '../input/movementLock';
import { ConnectionManager } from '../network/services/ConnectionManager';
import { shouldUseTouchControls } from '../ui/viewportChrome';
import { openGameOverlay } from './overlayState';
import type { ShipToolsView } from './uiTypes';

function canChooseTools(player: Player | null): player is Player {
  const ship = player?.ship;
  return ship !== undefined && ship.health > 0 && !ship.exploding && !ship.furnaceTransit;
}

/** The phone tool picker: the kit's tools, which one is selected and which are still locked. */
export function readShipToolsView(): ShipToolsView {
  const player = PlayerManager.getInstance().getLocalPlayer();
  const ship = player?.ship;
  const kitId = ship?.kitId ?? 'hauler';
  const choosable = canChooseTools(player);
  const tools: ShipToolsView['tools'] =
    kitId === 'hauler'
      ? HAULER_UTILITY_IDS.map((id) =>
          Object.freeze({
            id,
            name: HAULER_UTILITY[id].name,
            copy: HAULER_UTILITY[id].copy,
            selected: ship !== undefined && haulerUtilityOf(ship) === id,
            owned: ship !== undefined && canEquipUtility(ship, id),
            available: choosable && canEquipUtility(player.ship, id),
          })
        )
      : SCOUT_UTILITY_IDS.map((id) =>
          Object.freeze({
            id,
            name: SCOUT_UTILITY[id].name,
            copy: SCOUT_UTILITY[id].copy,
            selected: ship !== undefined && scoutUtilityOf(ship) === id,
            owned: ship !== undefined && canEquipUtility(ship, id),
            available: choosable && canEquipUtility(player.ship, id),
          })
        );
  return Object.freeze({ kitName: getShipKit(kitId).name, tools: Object.freeze(tools) });
}

/** A long press on the pilot's own ship opens the picker; phones also have the Tool chip, which steps to the next tool. */
export function openShipTools(inPlay: boolean): boolean {
  if (
    !inPlay ||
    !shouldUseTouchControls() ||
    !canChooseTools(PlayerManager.getInstance().getLocalPlayer())
  ) {
    return false;
  }
  openGameOverlay('ship-tools');
  return true;
}

export function equipShipTool(
  id: HaulerUtilityId | ScoutUtilityId,
  targetPlayer: Player | null = PlayerManager.getInstance().getLocalPlayer()
): boolean {
  const player = targetPlayer;
  const ship = player?.ship;
  if (!canChooseTools(player) || !ship || !canEquipUtility(ship, id)) {
    return false;
  }
  const network = ConnectionManager.getInstance();
  if (ship.kitId === 'hauler' && isHaulerUtilityId(id)) {
    const changed = haulerUtilityOf(ship) !== id;
    if (changed) {
      takeControls();
      playCue('ui-tick');
      ship.unansweredTools = null;
    }
    setHaulerUtilityOnHost(ship, id);
    if (network.isConnected) {
      network.sendTool(
        (toolSequence) => ({
          type: 'setHaulerUtility',
          id: network.getLocalPlayerId() || player.id,
          data: { utilityId: id, toolSequence },
        }),
        changed
      );
    }
    return changed;
  }
  if (ship.kitId === 'scout' && isScoutUtilityId(id)) {
    const changed = scoutUtilityOf(ship) !== id;
    if (changed) {
      takeControls();
      playCue('ui-tick');
      ship.unansweredTools = null;
    }
    setScoutUtilityOnHost(ship, id);
    if (network.isConnected) {
      network.sendTool(
        (toolSequence) => ({
          type: 'setScoutUtility',
          id: network.getLocalPlayerId() || player.id,
          data: { utilityId: id, toolSequence },
        }),
        changed
      );
    }
    return changed;
  }
  return false;
}
