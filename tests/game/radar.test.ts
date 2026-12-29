import { expect } from 'vitest';
import { type Device, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame, radarReadout } from './game.helpers';

/** Open sky, clear of every furnace. */
const LOOKOUT = { x: 1500, y: 300 };
const from = (x: number, y: number) => ({ x: LOOKOUT.x + x, y: LOOKOUT.y + y });
/** Three boulders in the middle of any screen, round the ship and clear of its hull. */
const IN_VIEW = [from(110, -130), from(-110, -130), from(0, 170)];
/** Two past the edges of any screen, inside a lone pilot's kilometre of radar, and one past that. */
const ON_RADAR = [from(-800, 0), from(560, -560)];
const OUT_OF_RANGE = [from(1400, 0)];
/** Two seconds: ample for the boulders to reach the page and for the dial to count them. */
const SEEN_WITHIN_FRAMES = 120;

test.for([{ device: 'desktop' }, { device: 'phone' }] satisfies { device: Device }[])(
  'A pilot on a $device finds every rock they can see on the radar too, with the ones beyond the screen and none from out of range, and one that is gone leaves both',
  async ({ device }, { game, browser }) => {
    const pilot = await openGame(browser, game, device, 41);
    const frames = new Frames([pilot.page], game);
    const reads = (count: string) =>
      frames.until(
        async () => (await radarReadout(pilot.page)) === `Radar 1.0 km: ${count}`,
        `the radar shows ${count}`,
        SEEN_WITHIN_FRAMES
      );
    try {
      await frames.act(() => joinAs(pilot.page, 'Ada'));
      // The brake stays on, so the ship holds still in the middle of the scene.
      await frames.act(() => pilot.page.keyboard.down('KeyS'));
      game.place(await pilot.seen.pilotId(), LOOKOUT);

      game.leaveBouldersAt(...IN_VIEW, ...ON_RADAR, ...OUT_OF_RANGE);
      await reads('5 rocks, 3 on screen');

      game.leaveBouldersAt(...IN_VIEW.slice(1), ...ON_RADAR);
      await reads('4 rocks, 2 on screen');
      expect(pilot.errors).toEqual([]);
    } finally {
      await pilot.context.close();
    }
  }
);
