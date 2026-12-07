import { afterEach, expect, test, vi } from 'vitest';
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

test('a recharging tool rings your ship on a phone, while desktop leaves the ring to the dock button', () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  vi.stubGlobal('Path2D', TestPath2D);
  canvasManager.initialize(canvas);
  const ctx = canvasManager.requireContext();
  const probe = document.createElement('canvas').getContext('2d');
  if (!probe) {
    throw new Error('A probe context is required to normalize the ring ink');
  }
  probe.strokeStyle = hexToRgba(PALETTE.LOCAL, 0.85);
  const ringInk = probe.strokeStyle;
  let rings = 0;
  vi.spyOn(ctx, 'stroke').mockImplementation(() => {
    if (ctx.strokeStyle === ringInk && ctx.lineWidth === VISUAL.HEALTH_CAPSULE_HEIGHT) {
      rings += 1;
    }
  });
  const touch = vi.spyOn(canvasManager, 'usesTouchControls');
  const ship = new Ship({ position: { x: 0, y: 0 }, color: '#fff' });
  ship.isLocalPlayer = true;
  const ringsDrawn = (touchControls: boolean) => {
    touch.mockReturnValue(touchControls);
    rings = 0;
    drawShipAtPosition(ship, { x: 0, y: 0 });
    return rings;
  };

  ship.abilityCooldownFrames = 0;
  const readyOnPhone = ringsDrawn(true);
  const readyOnDesktop = ringsDrawn(false);
  expect(readyOnPhone).toBe(readyOnDesktop);

  ship.abilityCooldownFrames = 10;
  expect(ringsDrawn(true)).toBe(readyOnPhone + 1);
  expect(ringsDrawn(false)).toBe(readyOnDesktop);

  ship.isLocalPlayer = false;
  expect(ringsDrawn(true)).toBe(readyOnPhone);
});
