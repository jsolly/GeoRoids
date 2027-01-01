import { expect } from 'vitest';
import { universeMapControls } from '../../scripts/ci-browser-sanity-controls';
import { type Device, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  buildOrderOnMap,
  closeMap,
  HANGAR_FRAMES,
  joinAs,
  openGame,
  openMap,
  radarTag,
  reportedHeadings,
  touchRadar,
  turnedThrough,
} from './game.helpers';

/** What a new settlement asks its crew for, as the Wiki's reference lists it. */
const FIRST_ORDER = ['score 0/2k', 'ice 0/40', 'metal 0/60', 'rubble 0/80', 'crystal 0/20'];

/** Frames the radar is held to open the map: its 500 ms, and the dialog's own. */
const RADAR_HOLD_FRAMES = 40;
/** Frames a turn key is held: long enough for the page to report the turn. */
const STEER_FRAMES = 6;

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

test('A pilot on a desktop who clicks the radar or the Hangar key and closes what it opened flies on with the keys at once, and one who reached the radar with the keyboard still steers', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'half-desktop', 6);
  const frames = new Frames([page], game);
  const { radar, map } = universeMapControls(page);
  const hangar = page.locator('#hangar-dialog');
  /** Holding D for a moment turns the ship right. */
  const steers = async () => {
    const from = (await reportedHeadings(page)).length - 1;
    await frames.act(() => page.keyboard.down('KeyD'));
    await frames.play(STEER_FRAMES);
    await frames.act(() => page.keyboard.up('KeyD'));
    expect(turnedThrough((await reportedHeadings(page)).slice(from))).toBeLessThan(0);
  };
  try {
    await frames.act(() => joinAs(page, 'Mapper'));
    await openMap(page, frames, false);
    await closeMap(page, frames, false);
    await steers();

    await frames.act(() => page.locator('#hangar-dock').click());
    await frames.until(() => hangar.isVisible(), 'the hangar opens', HANGAR_FRAMES);
    await frames.act(() => page.keyboard.press('Escape'));
    await frames.until(async () => !(await hangar.isVisible()), 'the hangar closes', HANGAR_FRAMES);
    await steers();
    // Space fires; it does not press the key they clicked last.
    await frames.act(() => page.keyboard.press('Space'));
    await frames.play(HANGAR_FRAMES);
    expect(await hangar.isVisible()).toBe(false);

    await frames.act(() => radar.focus());
    await steers();
    // On the radar itself Enter presses it, and the keyboard finds its place again after.
    await frames.act(() => page.keyboard.press('Enter'));
    await frames.until(() => map.isVisible(), 'the map opens', HANGAR_FRAMES);
    await frames.act(() => page.keyboard.press('Escape'));
    await frames.until(async () => !(await map.isVisible()), 'the map closes', HANGAR_FRAMES);
    expect(await radar.evaluate((button) => button === document.activeElement)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone on its side who lifts the finger that opened the map finds the map alone, with no list opened under it', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone on its side', 5);
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Mapper'));
    const finger = await touchRadar(page);
    await frames.act(() => finger.down());
    const list = page.getByRole('button', { name: 'Locations', exact: true });
    await frames.until(() => list.isVisible(), 'the held radar opens the map', RADAR_HOLD_FRAMES);
    await frames.act(() => finger.up());
    await frames.play(2);
    expect(await list.getAttribute('aria-expanded')).toBe('false');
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
