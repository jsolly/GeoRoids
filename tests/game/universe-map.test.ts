import { expect } from 'vitest';
import { type Device, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { buildOrderOnMap, closeMap, joinAs, openGame, openMap } from './game.helpers';

/** What a new settlement asks its crew for, as the Wiki's reference lists it. */
const FIRST_ORDER = ['score 0/2k', 'ice 0/40', 'metal 0/60', 'rubble 0/80', 'crystal 0/20'];

test.for([
  { device: 'desktop', how: 'clicking the radar' },
  { device: 'phone', how: 'holding a finger on the radar' },
] satisfies { device: Device; how: string }[])(
  'A pilot on a $device can open the universe map by $how, read the whole build order beside it and close it again',
  async ({ device }, { game, browser }) => {
    const { context, page, errors } = await openGame(browser, game, device, 3);
    const frames = new Frames([page], game);
    try {
      await frames.act(() => joinAs(page, `Mapper ${device}`));
      const map = await openMap(page, frames, device === 'phone');
      expect(await map.isVisible()).toBe(true);
      expect(await buildOrderOnMap(page)).toEqual(FIRST_ORDER);
      await closeMap(page, frames, device === 'phone');
      expect(await map.isVisible()).toBe(false);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
);
