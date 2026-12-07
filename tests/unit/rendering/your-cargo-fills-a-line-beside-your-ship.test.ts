import { afterEach, expect, test, vi } from 'vitest';
import { cargoCapacity } from '../../../shared/economy';
import { PALETTE, VISUAL } from '../../../src/constants';
import { Ship } from '../../../src/entities/ship/Ship';
import { drawShipAtPosition } from '../../../src/entities/ship/shipRenderer';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { hexToRgba } from '../../../src/utils/colorUtils';
import { TestPath2D } from '../../support/TestPath2D';

afterEach(() => {
  canvasManager.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('your hold fills a line beside your ship as you mine, and other ships show none', () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  vi.stubGlobal('Path2D', TestPath2D);
  canvasManager.initialize(canvas);
  const ctx = canvasManager.requireContext();
  const probe = document.createElement('canvas').getContext('2d');
  if (!probe) {
    throw new Error('A probe context is required to normalize the cargo ink');
  }
  probe.strokeStyle = hexToRgba(PALETTE.LOOT, 0.85);
  const cargoInk = probe.strokeStyle;
  const ship = new Ship({ position: { x: 0, y: 0 }, color: '#fff' });
  ship.isLocalPlayer = true;
  const fills: number[] = [];
  let start = 0;
  let end = 0;
  vi.spyOn(ctx, 'moveTo').mockImplementation((x) => {
    start = x;
  });
  vi.spyOn(ctx, 'lineTo').mockImplementation((x) => {
    end = x;
  });
  vi.spyOn(ctx, 'stroke').mockImplementation(() => {
    if (ctx.strokeStyle === cargoInk && ctx.lineWidth === VISUAL.HEALTH_CAPSULE_HEIGHT) {
      fills.push(end - start);
    }
  });
  const capacity = cargoCapacity(ship.kitId);

  ship.cargo = 0;
  drawShipAtPosition(ship, { x: 0, y: 0 });
  expect(fills).toEqual([]);

  for (const cargo of [capacity / 4, capacity / 2, capacity]) {
    ship.cargo = cargo;
    drawShipAtPosition(ship, { x: 0, y: 0 });
  }
  expect(fills).toHaveLength(3);
  expect(fills[1]).toBeCloseTo((fills[0] ?? 0) * 2);
  expect(fills[2]).toBeCloseTo((fills[0] ?? 0) * 4);

  ship.isLocalPlayer = false;
  drawShipAtPosition(ship, { x: 0, y: 0 });
  expect(fills).toHaveLength(3);
});
