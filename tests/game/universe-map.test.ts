import { expect } from 'vitest';
import { type Device, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { closeMap, joinAs, openGame, openMap } from './game.helpers';

test.for([
  { device: 'desktop', how: 'clicking the radar' },
  { device: 'phone', how: 'holding a finger on the radar' },
] satisfies { device: Device; how: string }[])(
  'A pilot on a $device can open the universe map by $how and close it again',
  async ({ device }, { game, browser }) => {
    const { context, page, errors } = await openGame(browser, game, device, 3);
    const frames = new Frames([page], game);
    try {
      await frames.act(() => joinAs(page, `Mapper ${device}`));
      const map = await openMap(page, frames, device === 'phone');
      expect(await map.isVisible()).toBe(true);
      await closeMap(page, frames, device === 'phone');
      expect(await map.isVisible()).toBe(false);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
);
