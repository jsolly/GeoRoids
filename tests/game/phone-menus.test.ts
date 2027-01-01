import { expect } from 'vitest';
import { universeMapControls } from '../../scripts/ci-browser-sanity-controls';
import { type Device, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  boxOf,
  crewmateOverWire,
  Fingers,
  joinAs,
  noseOff,
  openGame,
  reportedHeadings,
  reportedHolds,
  turnedThrough,
} from './game.helpers';

/** Level floor far from the Town Square and everything built there. */
const FAR_FLOOR = { x: -8_150, y: 8_950 };
/** Beside the hearth in the Town Square, in reach of its door. */
const AT_THE_DOOR = { x: -60, y: -40 };
const ONE_SECOND = 60;
/** Frames a dialog, or a pad redrawn ten times a second, takes to follow a tap. */
const SHOWN_FRAMES = 12;
/** Frames the radar is held to open the map: its 500 ms, and the dialog's own. */
const RADAR_HOLD_FRAMES = 40;
/** The few seconds a revive takes, with frames to spare. */
const REVIVED_WITHIN_FRAMES = 6 * ONE_SECOND;
/** How near the nose comes to where the thumb points while the ship flies, in radians. */
const FLIES_THERE = 0.05;
const QUARTER_TURN = Math.PI / 2;
/** Pixels from the ship's middle to a thumb that lands just off its hull. */
const BESIDE_THE_HULL = 36;

/** Pixels a steering thumb slides from side to side ahead of the ship. */
const SLIDE_PX = 60;

const PHONES = [
  { device: 'phone', middle: { x: 195, y: 422 } },
  { device: 'phone on its side', middle: { x: 422, y: 195 } },
] satisfies { device: Device; middle: { x: number; y: number } }[];

test.for(PHONES)(
  'A pilot on a $device can steer from a thumb resting beside the ship, and no menu opens under it',
  async ({ device, middle }, { game, browser }) => {
    const pilot = await openGame(browser, game, device, 61);
    const { page } = pilot;
    // A device that draws 30 pictures a second: seconds of flight are a lot to draw.
    const frames = new Frames([page], game, 2);
    try {
      await frames.act(() => joinAs(page, 'Ada'));
      game.leaveBouldersAt();
      game.place(await pilot.seen.pilotId(), FAR_FLOOR);
      const fingers = await Fingers.on(page, frames);
      // Stopped, the ship stands in the middle of the screen, heading east.
      await fingers.hold('braking thumb', page.locator('.touch-brake'));
      await frames.play(3 * ONE_SECOND);
      const flown = (await reportedHeadings(page)).length;
      const held = (await reportedHolds(page)).length;

      await fingers.press('steering thumb', {
        x: middle.x,
        y: middle.y - BESIDE_THE_HULL,
      });
      await fingers.lift('braking thumb');
      await frames.play(ONE_SECOND);

      expect(await page.getByRole('dialog').count()).toBe(0);
      expect((await reportedHolds(page)).slice(held)).not.toContain(true);
      const turned = turnedThrough((await reportedHeadings(page)).slice(flown));
      expect(turned).toBeGreaterThan(QUARTER_TURN / 2);
      expect(pilot.errors).toEqual([]);
    } finally {
      await pilot.context.close();
    }
  }
);

test.for(PHONES)(
  'A pilot on a $device can open, use and close every menu with a second finger while their steering thumb slides, and still steers with it',
  async ({ device, middle }, { game, browser }) => {
    const pilot = await openGame(browser, game, device, 62);
    const { page } = pilot;
    const frames = new Frames([page], game);
    const menu = (name: string) => page.getByRole('dialog', { name });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    try {
      await frames.act(() => joinAs(page, 'Ada'));
      const id = await pilot.seen.pilotId();
      game.leaveBouldersAt();
      game.salvage(id, 'survey_probe');
      game.place(id, FAR_FLOOR);
      await frames.play(ONE_SECOND);
      const fingers = await Fingers.on(page, frames);
      let thumb = { x: middle.x + SLIDE_PX / 2, y: middle.y - 130 };
      await fingers.press('steering thumb', thumb);
      /** A steering thumb is never still: it slides from side to side under every tap. */
      const tap = (control: ReturnType<typeof button>) => {
        thumb = { x: 2 * middle.x - thumb.x, y: thumb.y };
        return fingers.tapWhileSliding('other thumb', control, 'steering thumb', thumb);
      };
      const opens = (name: string, within = SHOWN_FRAMES) =>
        frames.until(() => menu(name).isVisible(), `${name} opens`, within);
      const closes = (name: string) =>
        frames.until(async () => (await menu(name).count()) === 0, `${name} closes`, SHOWN_FRAMES);

      const tools = page.locator('#equipment-chip');
      await tap(tools);
      await opens('Ship tools');
      await tap(button('Survey Probe'));
      await closes('Ship tools');
      await frames.play(SHOWN_FRAMES);
      expect(await tools.getAttribute('aria-label')).toContain('Survey Probe');
      await tap(tools);
      await opens('Ship tools');
      await tap(button('Close Ship tools'));
      await closes('Ship tools');

      const { radar, close } = universeMapControls(page);
      await fingers.hold('other thumb', radar);
      await opens('Universe map', RADAR_HOLD_FRAMES);
      await fingers.lift('other thumb');
      await tap(close);
      await closes('Universe map');

      await tap(page.locator('#hangar-chip'));
      await opens('Hangar');
      await tap(page.locator('#hangar-close'));
      await closes('Hangar');

      const door = page.locator('#furnace-travel-prompt');
      game.place(id, AT_THE_DOOR);
      await frames.until(() => door.isVisible(), 'the way in is offered', ONE_SECOND);
      await tap(door);
      await opens('Town Square');
      await tap(button('Close Town Square'));
      await closes('Town Square');

      game.place(id, FAR_FLOOR);
      await frames.play(2 * ONE_SECOND);
      expect(await noseOff(page, thumb)).toBeLessThan(FLIES_THERE);
      expect(pilot.errors).toEqual([]);
    } finally {
      await pilot.context.close();
    }
  }
);

test('A pilot on a phone on its side can scroll a long menu with one finger while the other steers', async ({
  game,
  browser,
}) => {
  const pilot = await openGame(browser, game, 'phone on its side', 65);
  const { page } = pilot;
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    game.leaveBouldersAt();
    game.place(await pilot.seen.pilotId(), AT_THE_DOOR);
    const door = page.locator('#furnace-travel-prompt');
    await frames.until(() => door.isVisible(), 'the way in is offered', ONE_SECOND);
    const fingers = await Fingers.on(page, frames);
    await fingers.press('steering thumb', { x: 300, y: 60 });
    await fingers.tap('other thumb', door);
    const menu = page.getByRole('dialog', { name: 'Town Square' });
    await frames.until(() => menu.isVisible(), 'Town Square opens', SHOWN_FRAMES);

    const last = menu.getByRole('button', { name: 'Return to flight' });
    const foot = () => last.evaluate((button) => button.getBoundingClientRect().bottom);
    const before = await foot();
    const store = await boxOf(menu.getByRole('button', { name: 'Store' }));
    const from = { x: store.x + store.width / 2, y: store.y + store.height / 2 };
    await fingers.press('other thumb', from);
    await fingers.drag('other thumb', { x: from.x, y: from.y - 25 });
    await fingers.drag('other thumb', { x: from.x, y: from.y - 50 });
    await fingers.lift('other thumb');
    expect(before - (await foot())).toBeCloseTo(50, 0);
    // The finger was scrolling, not pressing what it landed on.
    expect(await menu.getByRole('button', { name: 'Store' }).isVisible()).toBe(true);
    expect(pilot.errors).toEqual([]);
  } finally {
    await pilot.context.close();
  }
});

test.for(PHONES)(
  'A pilot on a $device can revive a crewmate while their steering thumb lifts, and leave their own wreck with it down',
  async ({ device, middle }, { crewGame: game, browser }) => {
    const partner = await crewmateOverWire(game, 'Lyra');
    const pilot = await openGame(browser, game, device, 63);
    const { page } = pilot;
    const frames = new Frames([page], game);
    const thumb = { x: middle.x + 20, y: middle.y - 130 };
    /** Whether the page's newest frame shows this pilot's hull whole enough to fly. */
    const flies = async (id: string) => {
      await pilot.seen.refresh();
      return (pilot.seen.poses.get(id)?.hull ?? 0) > 0;
    };
    try {
      await frames.act(() => joinAs(page, 'Ada'));
      const id = await pilot.seen.pilotId();
      game.leaveBouldersAt();
      game.place(partner.id, FAR_FLOOR);
      game.wreck(partner.id);
      game.place(id, { x: FAR_FLOOR.x - 60, y: FAR_FLOOR.y });
      const revive = page.locator('[data-revive]');
      await frames.until(() => revive.isVisible(), 'Revive is offered', ONE_SECOND);
      const fingers = await Fingers.on(page, frames);
      await fingers.press('steering thumb', thumb);
      await fingers.hold('other thumb', revive);
      await fingers.lift('steering thumb');
      await frames.until(
        () => flies(partner.id),
        'the crewmate flies again',
        REVIVED_WITHIN_FRAMES
      );
      await fingers.lift('other thumb');

      await fingers.press('steering thumb', thumb);
      game.wreck(id);
      const leave = page.getByRole('button', { name: 'Give up and respawn' });
      await frames.until(() => leave.isVisible(), 'the pilot is down', ONE_SECOND);
      await fingers.tap('other thumb', leave);
      await frames.until(() => flies(id), 'the pilot flies again', 5 * ONE_SECOND);
      partner.wire.assertHealthy();
      expect(pilot.errors).toEqual([]);
    } finally {
      await partner.wire.close();
      await pilot.context.close();
    }
  }
);
