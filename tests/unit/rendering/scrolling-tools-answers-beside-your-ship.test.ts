import { afterEach, expect, test, vi } from 'vitest';
import { Player } from '../../../src/entities/player/Player';
import { drawShipAtPosition } from '../../../src/entities/ship/shipRenderer';
import { TOOL_CYCLE_NOTICE_MS } from '../../../src/input/toolCycleNotice';
import { cycleOwnedTool } from '../../../src/input/toolSwitching';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { TestPath2D } from '../../support/TestPath2D';

afterEach(() => {
  canvasManager.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('each scroll names the newly equipped tool under your ship, or says there is nothing else', () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  vi.stubGlobal('Path2D', TestPath2D);
  canvasManager.initialize(canvas);
  const ctx = canvasManager.requireContext();
  const texts: string[] = [];
  vi.spyOn(ctx, 'fillText').mockImplementation((text) => {
    texts.push(text);
  });
  let now = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const player = new Player({ id: 'scroll-pilot', name: 'Pilot', type: 'local' });
  const ship = player.ship;
  ship.isLocalPlayer = true;
  const drawnNotes = (): string[] => {
    texts.length = 0;
    drawShipAtPosition(ship, { x: 0, y: 0 });
    return texts.filter((text) => /equipped|equipment/u.test(text));
  };

  ship.equipment = ['survey_probe'];
  expect(cycleOwnedTool(player, 1)).toBe(true);
  expect(drawnNotes()).toEqual(['Survey Probe equipped']);

  now += TOOL_CYCLE_NOTICE_MS;
  expect(drawnNotes()).toEqual([]);

  ship.equipment = [];
  ship.scoutUtility = 'mineral_scan';
  expect(cycleOwnedTool(player, 1)).toBe(false);
  expect(drawnNotes()).toEqual(['No other equipment available']);

  ship.isLocalPlayer = false;
  expect(drawnNotes()).toEqual([]);
});
