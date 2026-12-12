import { afterEach, expect, test } from 'vitest';
import { PALETTE } from '../../../src/constants';
import { Player } from '../../../src/entities/player/Player';
import { publishHarpoonField } from '../../../src/entities/ship/harpoonField';
import { harpoonTetherStyle } from '../../../src/entities/ship/shipRenderer';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { buildTestScene, type LineRow, lineRows, sameColor } from '../../support/sceneRows';

afterEach(() => {
  publishHarpoonField([]);
});

test('tethers stay solid and hairline in screen space at every zoom', () => {
  expect(harpoonTetherStyle().dash).toEqual([]);
  expect(harpoonTetherStyle().lineWidth).toBe(1.5);
  expect(harpoonTetherStyle().tipRadius).toBe(3.5);
});

const CREAM = hexToRgb(PALETTE.LOOT);
const AMBER = hexToRgb(PALETTE.LASER_LOCAL);

function hauler(kitId: 'hauler' | 'scout' = 'hauler'): Player {
  const player = new Player({ id: `tow-${kitId}`, name: 'Tow', type: 'local' });
  player.ship.kitId = kitId;
  player.ship.position = { x: 7, y: 9 };
  return player;
}

function tether(player: Player): { cable: LineRow[]; tips: LineRow[] } {
  const air = lineRows(buildTestScene(player).frame, 'air');
  return {
    cable: air.filter(
      (line) => sameColor(line.color, CREAM) && (line.ax !== line.bx || line.ay !== line.by)
    ),
    tips: air.filter(
      (line) => sameColor(line.color, AMBER) && line.ax === line.bx && line.ay === line.by
    ),
  };
}

test('tether VFX resolves the exact server asteroid id', () => {
  const distractor = { id: 'other-rock', position: { x: -40, y: 70 }, velocity: { x: 0, y: 0 } };
  const target = {
    id: 'server-asteroid-10',
    position: { x: 140, y: -60 },
    velocity: { x: 0, y: 0 },
  };
  publishHarpoonField([distractor, target]);
  const pilot = hauler();
  pilot.ship.harpoonTargetId = 'server-asteroid-10';
  pilot.ship.harpoonLatchPos = { x: 900, y: 900 };
  const first = tether(pilot);
  expect(first.cable.map((line) => [line.ax, line.ay, line.bx, line.by])).toEqual([
    [7, 9, 140, -60],
  ]);
  expect(first.cable[0]?.halfWidth).toBeCloseTo(harpoonTetherStyle().lineWidth / 2, 5);
  expect(first.tips.map((line) => [line.ax, line.ay, line.halfWidth])).toEqual([[140, -60, 3.5]]);
  expect(pilot.ship.harpoonLatchPos).toEqual({ x: 140, y: -60 });

  publishHarpoonField([distractor, { ...target, position: { x: -60, y: 120 } }]);
  const refreshed = tether(pilot);
  expect(refreshed.cable.map((line) => [line.ax, line.ay, line.bx, line.by])).toEqual([
    [7, 9, -60, 120],
  ]);
  expect(pilot.ship.harpoonLatchPos).toEqual({ x: -60, y: 120 });
});

test('tether VFX still paints from a stored latch pose when the field id is stale', () => {
  publishHarpoonField([]);
  const pilot = hauler();
  pilot.ship.harpoonTargetId = 'server-asteroid-0';
  pilot.ship.harpoonLatchPos = { x: 40, y: 0 };
  const drawn = tether(pilot);
  expect(drawn.cable).toHaveLength(1);
  expect(drawn.cable.every((line) => line.halfWidth * 2 <= 2)).toBe(true);
  expect(drawn.tips.map((line) => [line.ax, line.ay])).toEqual([[40, 0]]);
});

test('cream cable still paints while the Hauler hull is exploding', () => {
  publishHarpoonField([{ id: 'rock-1', position: { x: 40, y: 0 }, velocity: { x: 0, y: 0 } }]);
  const pilot = hauler();
  pilot.ship.harpoonTargetId = 'rock-1';
  pilot.ship.exploding = true;
  pilot.ship.health = 0;
  const drawn = tether(pilot);
  expect(drawn.cable).toHaveLength(1);
  expect(drawn.tips).toHaveLength(1);
});

test.each(['scout', 'unlatched'] as const)('%s never paints a tow cable', (kind) => {
  publishHarpoonField([{ id: 'rock', position: { x: 40, y: 0 }, velocity: { x: 0, y: 0 } }]);
  const pilot = hauler(kind === 'scout' ? 'scout' : 'hauler');
  pilot.ship.harpoonTargetId = kind === 'scout' ? 'rock' : null;
  pilot.ship.harpoonLatchPos = { x: 40, y: 0 };
  const drawn = tether(pilot);
  expect(drawn.cable).toEqual([]);
  expect(drawn.tips).toEqual([]);
});
