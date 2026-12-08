import { expect, test } from 'vitest';

import { computeHudLayout, performanceCollectorSpan } from '../../../src/rendering/hud/hudLayout';

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

// The phone sizes the hosted smoke and pilots use: two portrait phones and two landscape ones.
const phones = [
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
];

test.each(phones)(
  'a %o phone keeps the collector clear of the radar the pilot holds for the map',
  (viewport) => {
    const hud = computeHudLayout(viewport, {
      touchControls: true,
      safeArea: ZERO,
    });
    const collector = performanceCollectorSpan(hud);
    expect(collector.left).toBe(12);
    expect(collector.left + collector.width).toBeLessThanOrEqual(hud.miniMap.x - 12);
    // Start, Stop and Download (about 236 pixels with the panel's padding) still share a row.
    expect(collector.width).toBeGreaterThanOrEqual(240);
  }
);

test('a 390-pixel portrait phone narrows the collector from the full 366 pixels to end before the radar', () => {
  const hud = computeHudLayout(
    { width: 390, height: 844 },
    { touchControls: true, safeArea: ZERO }
  );
  expect(hud.miniMap.x).toBe(298);
  expect(performanceCollectorSpan(hud)).toEqual({ left: 12, width: 274 });
});

test('a notched landscape phone starts the collector inside the safe area and keeps its full width', () => {
  const hud = computeHudLayout(
    { width: 844, height: 390 },
    {
      touchControls: true,
      safeArea: { top: 0, right: 47, bottom: 21, left: 47 },
    }
  );
  const collector = performanceCollectorSpan(hud);
  expect(collector).toEqual({ left: 55, width: 384 });
  expect(collector.left + collector.width).toBeLessThan(hud.miniMap.x);
});
