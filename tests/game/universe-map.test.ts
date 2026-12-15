import { expect } from 'vitest';
import { closeUniverseMap, openUniverseMap } from '../../scripts/ci-browser-sanity-controls';
import type { Device } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame } from './game.helpers';

test.for([
  { device: 'desktop', how: 'clicking the radar' },
  { device: 'phone', how: 'holding a finger on the radar' },
] satisfies { device: Device; how: string }[])(
  'A pilot on a $device can open the universe map by $how and close it again',
  async ({ device }, { game, browser }) => {
    const { context, page, errors } = await openGame(browser, game, device);
    try {
      await joinAs(page, `Mapper ${device}`);
      const map = await openUniverseMap(page, device === 'phone');
      expect(await map.isVisible()).toBe(true);
      await closeUniverseMap(page, device === 'phone');
      expect(await map.isVisible()).toBe(false);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
);
