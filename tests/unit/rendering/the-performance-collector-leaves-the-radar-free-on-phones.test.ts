import { expect, test } from 'vitest';

import { computeHudLayout, performanceCollectorSpan } from '../../../src/rendering/hud/hudLayout';

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

// Portrait phones from 390 down to 320 pixels wide, and two landscape phones, with the room each
// leaves the collector between the HUD's left edge and 12 pixels short of the radar.
const phones = [
  { width: 390, height: 844, room: 274 },
  { width: 375, height: 667, room: 259 },
  { width: 360, height: 740, room: 244 },
  { width: 320, height: 568, room: 204 },
  { width: 844, height: 390, room: 744 },
  { width: 667, height: 375, room: 567 },
];

test.each(phones)(
  'a $width x $height phone gives the collector $room pixels, clear of the radar the pilot holds for the map',
  ({ width, height, room }) => {
    const hud = computeHudLayout({ width, height }, { touchControls: true, safeArea: ZERO });
    const collector = performanceCollectorSpan(hud);
    expect(collector).toEqual({ left: 12, room });
    expect(collector.left + collector.room).toBe(hud.miniMap.x - 12);
  }
);

test('a notched landscape phone starts the collector inside the safe area and still stops short of the radar', () => {
  const hud = computeHudLayout(
    { width: 844, height: 390 },
    {
      touchControls: true,
      safeArea: { top: 0, right: 47, bottom: 21, left: 47 },
    }
  );
  expect(hud.miniMap.x).toBe(725);
  expect(performanceCollectorSpan(hud)).toEqual({ left: 55, room: 658 });
});

test('a screen too narrow to leave any room beside the radar gives the collector none, never a negative width', () => {
  const hud = computeHudLayout({ width: 80, height: 600 }, { touchControls: true, safeArea: ZERO });
  expect(hud.miniMap.x).toBe(-12);
  expect(performanceCollectorSpan(hud)).toEqual({ left: 12, room: 0 });
});
