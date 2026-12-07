import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { haulerUtilityOf, scoutUtilityOf } from '../../../shared/shipUtilities';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { equipShipTool, readShipToolsView } from '../../../src/runtime/shipTools';
import { resetSafeStorage } from '../../../src/utils/safeStorage';

const network = ConnectionManager.getInstance();

function localPlayer() {
  const player = PlayerManager.getInstance().getLocalPlayer();
  if (!player) {
    throw new Error('The test pilot must exist');
  }
  return player;
}

beforeAll(() => {
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

beforeEach(() => {
  localStorage.clear();
  resetSafeStorage();
  PlayerManager.getInstance().createLocalPlayer('hauler');
  vi.spyOn(network, 'isConnected', 'get').mockReturnValue(true);
  vi.spyOn(network, 'getLocalPlayerId').mockReturnValue('wire-pilot');
  vi.spyOn(network, 'sendMessage').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  resetSafeStorage();
});

test('the tool picker lists the kit tools, marks locked ones and freezes its snapshot', () => {
  const pilot = localPlayer();
  const view = readShipToolsView();
  expect(view.kitName).toBe('Hauler');
  expect(
    view.tools.map(({ id, selected, owned, available }) => ({ id, selected, owned, available }))
  ).toEqual([
    { id: 'tow_cable', selected: true, owned: true, available: true },
    { id: 'resource_tap', selected: false, owned: false, available: false },
    { id: 'boost_coupling', selected: false, owned: false, available: false },
  ]);
  expect(Object.isFrozen(view)).toBe(true);
  expect(Object.isFrozen(view.tools)).toBe(true);
  expect(Object.isFrozen(view.tools[0])).toBe(true);
  pilot.ship.equipment = ['resource_tap'];
  expect(view.tools[1]?.owned).toBe(false);
  expect(readShipToolsView().tools[1]).toMatchObject({ owned: true, available: true });
  pilot.ship.exploding = true;
  expect(readShipToolsView().tools[1]).toMatchObject({ owned: true, available: false });
});

test('a Hauler swaps only available matching tools and keeps prediction and wire command aligned', () => {
  const pilot = localPlayer();
  expect(equipShipTool('survey_probe')).toBe(false);
  expect(equipShipTool('resource_tap')).toBe(false);
  expect(network.sendMessage).not.toHaveBeenCalled();
  pilot.ship.equipment = ['resource_tap'];
  pilot.ship.harpoonTargetId = 'rock';
  pilot.ship.furnaceTransit = { sourceId: 'a', destinationId: 'b', startedAt: 0, durationMs: 500 };
  expect(equipShipTool('resource_tap')).toBe(false);
  expect(network.sendMessage).not.toHaveBeenCalled();
  pilot.ship.furnaceTransit = null;
  expect(equipShipTool('resource_tap')).toBe(true);
  expect(haulerUtilityOf(pilot.ship)).toBe('resource_tap');
  expect(pilot.ship.harpoonTargetId).toBeNull();
  expect(readShipToolsView().tools.find(({ selected }) => selected)?.id).toBe('resource_tap');
  expect(network.sendMessage).toHaveBeenCalledExactlyOnceWith({
    type: 'setHaulerUtility',
    id: 'wire-pilot',
    data: { utilityId: 'resource_tap' },
  });
});

test('a Scout tool swap stops predicted scanning and preserves the current offline selection without sending', () => {
  const pilot = PlayerManager.getInstance().createLocalPlayer('scout');
  pilot.ship.equipment = ['survey_probe'];
  pilot.ship.abilityActiveFrames = 80;
  pilot.ship.abilityCooldownFrames = 120;
  expect(equipShipTool('tow_cable')).toBe(false);
  expect(network.sendMessage).not.toHaveBeenCalled();
  expect(equipShipTool('survey_probe')).toBe(true);
  expect(pilot.ship.abilityActiveFrames).toBe(0);
  expect(pilot.ship.abilityCooldownFrames).toBe(120);
  expect(network.sendMessage).toHaveBeenCalledExactlyOnceWith({
    type: 'setScoutUtility',
    id: 'wire-pilot',
    data: { utilityId: 'survey_probe' },
  });
  vi.mocked(network.sendMessage).mockClear();
  vi.spyOn(network, 'isConnected', 'get').mockReturnValue(false);
  equipShipTool('mineral_scan');
  expect(scoutUtilityOf(pilot.ship)).toBe('mineral_scan');
  expect(network.sendMessage).not.toHaveBeenCalled();
});
