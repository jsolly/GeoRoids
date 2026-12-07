import { expect, test } from 'vitest';

import { civicLot } from '../../../shared/furnaces';
import { SHIP_ABILITY } from '../../../shared/shipKits';
import { Player } from '../../../src/entities/player/Player';

import { readAbilityChrome, touchAbilityName } from '../../../src/input/touchAbility';
import { triggerTouchAbility } from '../../../src/input/touchControls';
import { resetWorldExploration } from '../../../src/network/worldExploration';

const furnace = civicLot('street-1-0');
if (!furnace) {
  throw new Error('Missing furnace lot');
}

test('each kit names its E action by the equipped tool', () => {
  expect(touchAbilityName('scout')).toBe('Mineral scan');
  expect(touchAbilityName('hauler')).toBe('Tow cable');
  expect(touchAbilityName('hauler', 'resource_tap')).toBe('Resource tap');
  expect(touchAbilityName('hauler', 'boost_coupling')).toBe('Arm asteroid boost');
  expect(touchAbilityName('scout', 'survey_probe')).toBe('Survey probe');
  expect(touchAbilityName('unknown-kit')).toBe('Mineral scan');
});

test('over Town Square each touch ability retains its kit tool and cooldown', () => {
  for (const kitId of ['scout', 'hauler'] as const) {
    const near = readAbilityChrome({
      kitId,
      exploding: false,
      health: 100,
      abilityCooldownFrames: 90,
      abilityActiveFrames: 0,
      position: { x: 0, y: 0 },
    });
    expect(near.name).toBe(kitId === 'scout' ? 'Mineral scan' : 'Tow cable');
    expect(near.ready).toBe(false);
    expect(near.cooling).toBe(true);
    expect(near.energy).toBeLessThan(1);
  }
  const far = readAbilityChrome({
    kitId: 'scout',
    exploding: false,
    health: 100,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
    position: { x: 20_000, y: 0 },
  });
  expect(far.name).toBe('Mineral scan');
});

test('near a dark furnace lot the Scout ability chrome becomes Build', () => {
  resetWorldExploration();
  const near = readAbilityChrome({
    kitId: 'scout',
    scoutUtility: 'mineral_scan',
    exploding: false,
    health: 100,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
    position: { ...furnace.position },
  });
  expect(near.name).toBe('Build furnace');
  const probing = readAbilityChrome({
    kitId: 'scout',
    scoutUtility: 'survey_probe',
    exploding: false,
    health: 100,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
    position: { ...furnace.position },
  });
  expect(probing.name).toBe('Build furnace');
  const far = readAbilityChrome({
    kitId: 'scout',
    scoutUtility: 'mineral_scan',
    exploding: false,
    health: 100,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
    position: { x: 20_000, y: 20_000 },
  });
  expect(far.name).toBe('Mineral scan');
  // Beside the grate but off it: the server would reject a build, so E stays Scan.
  const beside = readAbilityChrome({
    kitId: 'scout',
    scoutUtility: 'mineral_scan',
    exploding: false,
    health: 100,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
    position: {
      x: furnace.position.x + 206,
      y: furnace.position.y,
    },
  });
  expect(beside.name).toBe('Mineral scan');
});

test('Survey Probe changes the ability name and cooldown scale', () => {
  expect(touchAbilityName('scout', 'survey_probe')).toBe('Survey probe');
  const state = readAbilityChrome({
    kitId: 'scout',
    scoutUtility: 'survey_probe',
    exploding: false,
    health: 100,
    abilityCooldownFrames: 90,
    abilityActiveFrames: 0,
  });
  expect(state.name).toBe('Survey probe');
  expect(state.energy).toBeCloseTo(0.5, 5);
});

test('E chrome distinguishes ready, cooldown, and dead', () => {
  const ready = readAbilityChrome({
    kitId: 'scout',
    exploding: false,
    health: 100,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
  });
  expect(ready.ready).toBe(true);
  expect(ready.cooling).toBe(false);
  expect(ready.unavailable).toBe(false);

  const cooling = readAbilityChrome({
    kitId: 'scout',
    exploding: false,
    health: 100,
    abilityCooldownFrames: SHIP_ABILITY.COOLDOWN_FRAMES.scout / 2,
    abilityActiveFrames: 0,
  });
  expect(cooling.ready).toBe(false);
  expect(cooling.cooling).toBe(true);

  const dead = readAbilityChrome({
    kitId: 'scout',
    exploding: true,
    health: 0,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
  });
  expect(dead.ready).toBe(false);
  expect(dead.unavailable).toBe(true);
});

test('touch E routes through the live ship action', () => {
  const scout = new Player({
    id: 'touch-scout',
    name: 'Touch Scout',
    type: 'local',

    kitId: 'scout',
  });
  expect(triggerTouchAbility(scout)).toBe(true);
  expect(scout.ship.abilityCooldownFrames).toBeGreaterThan(0);
});

test('Hauler ability name follows the equipped utility', () => {
  const host = {
    kitId: 'hauler' as const,
    exploding: false,
    health: 140,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,
    harpoonTargetId: null,
  };
  expect(readAbilityChrome(host).name).toBe('Tow cable');
  expect(readAbilityChrome({ ...host, haulerUtility: 'tow_cable' }).name).toBe('Tow cable');
  expect(readAbilityChrome({ ...host, haulerUtility: 'resource_tap' }).name).toBe('Resource tap');
});

test('a Hauler can release cargo while the attachment cooldown is running', () => {
  const host = {
    kitId: 'hauler',
    exploding: false,
    health: 140,
    abilityCooldownFrames: SHIP_ABILITY.COOLDOWN_FRAMES.hauler - 1,
    abilityActiveFrames: 0,
    harpoonTargetId: 'cargo',
  };
  const attached = readAbilityChrome(host);
  expect(attached.ready).toBe(true);
  expect(attached.active).toBe(true);
  expect(attached.name).toBe('Release asteroid');
  expect(readAbilityChrome({ ...host, harpoonTargetId: null }).ready).toBe(false);
  expect(readAbilityChrome({ ...host, health: 0 }).ready).toBe(false);
});

test('a Scout can build an escape furnace while its scan or probe is cooling down', () => {
  resetWorldExploration();
  for (const scoutUtility of ['mineral_scan', 'survey_probe'] as const) {
    const chrome = readAbilityChrome({
      kitId: 'scout',
      scoutUtility,
      exploding: false,
      health: 100,
      abilityCooldownFrames: 120,
      abilityActiveFrames: 60,
      position: furnace.position,
    });
    expect(chrome.name).toBe('Build furnace');
    expect(chrome.ready).toBe(true);
    expect(chrome.cooling).toBe(false);
  }
});

test('a launched tow keeps a ready recall button during cooldown', () => {
  const chrome = readAbilityChrome({
    kitId: 'hauler',
    health: 140,
    exploding: false,
    abilityCooldownFrames: 170,
    abilityActiveFrames: 0,
    harpoonTargetId: null,
    utilityFlight: {
      kind: 'tow',
      phase: 'outbound',
      position: { x: 100, y: 0 },
      velocity: { x: 8, y: 0 },
      remainingDistance: 200,
    },
  });
  expect(chrome.name).toBe('Recall tow line');
  expect(chrome.ready).toBe(true);
});

test('the ability charge drains through a scan, refills over the cooldown and stays full for contextual actions', () => {
  const pose = { exploding: false, health: 100, position: { x: 20_000, y: 0 } };
  const scan = SHIP_ABILITY.SCAN_FRAMES;
  const scoutCooldown = SHIP_ABILITY.COOLDOWN_FRAMES.scout;
  const energy = (
    kitId: 'scout' | 'hauler',
    abilityActiveFrames: number,
    abilityCooldownFrames: number,
    extra: { harpoonTargetId?: string } = {}
  ) =>
    readAbilityChrome({
      kitId,
      ...pose,
      ...extra,
      abilityActiveFrames,
      abilityCooldownFrames,
    }).energy;
  expect(energy('scout', 0, 0)).toBe(1);
  expect(energy('scout', scan, scoutCooldown)).toBe(1);
  expect(energy('scout', scan / 2, scoutCooldown - scan / 2)).toBe(0.5);
  expect(energy('scout', 0, scoutCooldown - scan)).toBe(0);
  expect(energy('scout', 0, (scoutCooldown - scan) / 2)).toBe(0.5);
  const haulerCooldown = SHIP_ABILITY.COOLDOWN_FRAMES.hauler;
  expect(energy('hauler', 0, haulerCooldown)).toBe(0);
  expect(energy('hauler', 0, haulerCooldown / 4)).toBe(0.75);
  const towing = readAbilityChrome({
    kitId: 'hauler',
    ...pose,
    harpoonTargetId: 'rock',
    abilityActiveFrames: 0,
    abilityCooldownFrames: haulerCooldown,
  });
  expect(towing).toMatchObject({ contextual: true, energy: 1 });
});
