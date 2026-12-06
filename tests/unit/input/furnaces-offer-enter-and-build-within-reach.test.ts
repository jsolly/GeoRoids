import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { civicLot, TOWN_HEARTH } from '../../../shared/furnaces';
import { Player } from '../../../src/entities/player/Player';
import {
  actionsForTarget,
  chooseFurnaceAction,
  nearbyFurnaceTarget,
} from '../../../src/input/furnaceActions';
import { resetWorldExploration, worldFurnaces } from '../../../src/network/worldExploration';
import * as townStore from '../../../src/runtime/townStore';

let pilot: Player;
beforeEach(() => {
  pilot = new Player({ id: 'pilot', name: 'Pilot', type: 'local' });
});
afterEach(() => {
  resetWorldExploration();
  vi.restoreAllMocks();
});

function streetLot() {
  const lot = civicLot('street-1-0');
  if (!lot) {
    throw new Error('Missing civic fixture');
  }
  return lot;
}

test('Town Square offers Enter only once the ship is within reach of its footprint', () => {
  const open = vi.spyOn(townStore, 'openTownStore').mockReturnValue(true);
  vi.spyOn(townStore, 'canEnterTownStore').mockReturnValue(true);
  const hearth = { ...TOWN_HEARTH, kind: 'furnace' as const, detail: TOWN_HEARTH.name };

  pilot.ship.position = { x: 300, y: 0 };
  expect(actionsForTarget(pilot, hearth)).toEqual([
    { action: 'enter', label: 'Enter · fly closer', disabled: true },
  ]);
  expect(chooseFurnaceAction(pilot, hearth, 'enter')).toBe('Enter · fly closer');
  expect(open).not.toHaveBeenCalled();

  pilot.ship.position = { x: 40, y: 0 };
  expect(nearbyFurnaceTarget(pilot)?.id).toBe(TOWN_HEARTH.id);
  chooseFurnaceAction(pilot, hearth, 'enter');
  expect(open).toHaveBeenCalledOnce();
});

test('a funded Scout builds on a civic foundation once within its reach', () => {
  const lot = streetLot();
  pilot.score = lot.cost;
  const build = vi.spyOn(pilot.ship, 'activateAbility').mockReturnValue(true);
  const foundation = { ...lot, kind: 'foundation' as const, detail: lot.name };

  pilot.ship.position = { x: lot.position.x + 300, y: lot.position.y };
  expect(actionsForTarget(pilot, foundation)).toEqual([
    { action: 'build', label: 'Build · fly closer', disabled: true },
  ]);
  chooseFurnaceAction(pilot, foundation, 'build');
  expect(build).not.toHaveBeenCalled();

  // Off the 85-unit foundation but inside its 120-unit reach, Build is offered.
  pilot.ship.position = { x: lot.position.x + 145, y: lot.position.y };
  expect(actionsForTarget(pilot, foundation)[0]?.disabled).toBe(false);
  chooseFurnaceAction(pilot, foundation, 'build');
  expect(build).toHaveBeenCalledOnce();
});

test('a nearby civic prompt reaches its lit furnace using the canonical ID', () => {
  const lot = streetLot();
  worldFurnaces.replaceLit([{ id: lot.id, builderName: 'Crew' }]);
  pilot.ship.position = { ...lot.position };
  const target = nearbyFurnaceTarget(pilot);
  expect(target).toMatchObject({ id: lot.id, kind: 'furnace' });
  const open = vi.spyOn(townStore, 'openTownStore').mockReturnValue(true);
  vi.spyOn(townStore, 'canEnterTownStore').mockReturnValue(true);
  if (target) {
    chooseFurnaceAction(pilot, target, 'enter');
  }
  expect(open).toHaveBeenCalledOnce();
});
