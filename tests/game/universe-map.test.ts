import { expect } from 'vitest';
import { type Device, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  buildOrderOnMap,
  closeMap,
  joinAs,
  openGame,
  openMap,
  radarTag,
  touchRadar,
} from './game.helpers';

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

test('The radar says "Open map" to a pilot on a desktop only while the mouse is on it, and not again once the map has closed and they fly on', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'desktop', 4);
  const frames = new Frames([page], game);
  const tag = radarTag(page);
  try {
    await frames.act(() => joinAs(page, 'Mapper'));
    expect(await tag.isVisible()).toBe(false);
    await frames.act(() => page.getByRole('button', { name: /^Open universe map/u }).hover());
    expect(await tag.isVisible()).toBe(true);

    await openMap(page, frames, false);
    await closeMap(page, frames, false);
    await frames.act(() => page.mouse.move(640, 300));
    // A key pressed after a click is when a browser starts to show where its focus was left.
    await frames.act(() => page.keyboard.press('KeyA'));
    expect(await tag.isVisible()).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('The radar says "Open map" to a pilot on a phone only while their finger is on it', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 4);
  const frames = new Frames([page], game);
  const tag = radarTag(page);
  try {
    await frames.act(() => joinAs(page, 'Mapper'));
    const finger = await touchRadar(page);
    await frames.act(() => finger.down());
    expect(await tag.isVisible()).toBe(true);
    await frames.act(() => finger.up());
    expect(await tag.isVisible()).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
