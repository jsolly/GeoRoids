import assert from 'node:assert/strict';
import { expect } from 'vitest';
import { startScreen } from '../../scripts/ci-browser-sanity-controls';
import { kitSlots, STOCK_LOADOUT, withModule } from '../../shared/loadout';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import {
  bayOpens,
  cardStat,
  closeHangar,
  doorsPart,
  finishHull,
  fitKey,
  HANGAR_FRAMES,
  hudCalls,
  inPlay,
  inventoryItem,
  inventoryStrip,
  joinAs,
  joinRefitted,
  leaveOnceBuilt,
  moduleCard,
  mountKey,
  openGame,
  openHangar,
  openRefit,
  refitKey,
  seatModules,
  shipSystem,
  showTab,
  spillOver,
  stageName,
  systemChange,
  systemName,
  tapInPlace,
  titleFigure,
} from './game.helpers';

test('A pilot weighs up a Torch Drive in the title hangar, fits it, sees it trade turn for thrust there and on the title, and launches flying it', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 51);
  const frames = new Frames([page], game);
  try {
    const agility = await titleFigure(page, 'Agility');
    await openRefit(page, frames, 'engine');
    const torch = moduleCard(page, 'engine-torch');
    const kestrel = moduleCard(page, 'engine-standard');
    const fitTorch = fitKey(page, 'engine-torch');
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('false');
    expect(await stageName(page).textContent()).toContain('Kestrel Drive');
    const stock = {
      thrust: await cardStat(kestrel, 'thrust'),
      turn: await cardStat(kestrel, 'turn'),
    };

    // Held up over the fitted drive it takes its name; put back, the ship is as it was.
    await frames.act(() => torch.hover());
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('preview');
    await frames.act(() => kestrel.hover());
    expect(await stageName(page).textContent()).toContain('Kestrel Drive');
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('false');

    await frames.act(() => fitTorch.click());
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('fitted');

    // Closed up again, the ship's own figures are the refitted ship's, with what that changed.
    await seatModules(page, frames);
    expect(await shipSystem(page, 'thrust')).toBeGreaterThan(stock.thrust);
    expect(await shipSystem(page, 'turn')).toBeLessThan(stock.turn);
    expect(await systemChange(page, 'thrust').textContent()).toMatch(/^\+\d+%$/u);
    expect(await systemChange(page, 'turn').textContent()).toMatch(/^−\d+%$/u);
    expect(await systemChange(page, 'hull').count()).toBe(0);
    await closeHangar(page, frames);
    expect(await titleFigure(page, 'Agility')).toBeLessThan(agility);

    await joinRefitted(page, frames, 'Ada');
    await frames.play(4);
    await seen.refresh();
    const ship = seen.poses.get(await seen.pilotId());
    expect(ship?.loadout).toEqual(withModule(STOCK_LOADOUT, 'engine-torch'));
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot steps back out of the hangar with Escape: from an engine to the open ship, to the ship closed up, to the title', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'half-desktop', 64);
  const frames = new Frames([page], game);
  const pressEscape = () => frames.act(() => page.keyboard.press('Escape'));
  try {
    await openRefit(page, frames, 'engine');
    const cards = moduleCard(page, 'engine-torch');
    expect(await cards.isVisible()).toBe(true);

    await pressEscape();
    expect(await cards.count()).toBe(0);
    expect(await refitKey(page, 'assemble').isVisible()).toBe(true);

    await pressEscape();
    expect(await refitKey(page, 'assemble').count()).toBe(0);
    expect(await refitKey(page, 'explode').isVisible()).toBe(true);

    await pressEscape();
    const hangar = page.locator('#hangar-dialog');
    await frames.until(async () => !(await hangar.isVisible()), 'the hangar closes', HANGAR_FRAMES);
    expect(await startScreen(page).join.isVisible()).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot who opens the hangar sees its bay doors part on the ship', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'half-desktop', 59);
  const frames = new Frames([page], game);
  try {
    await openHangar(page, frames);
    const doors = page.locator('#hangar-dialog .door');
    expect(await doors.count()).toBe(2);
    await doorsPart(page, frames);
    expect(await stageName(page).textContent()).toContain('Scout');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone taps the engine mount, sees its cards under the ship, holds one up with a tap and fits it with its key', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 53);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    const fitTorch = fitKey(page, 'engine-torch');

    await tapInPlace(page, frames, moduleCard(page, 'engine-torch'));
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('preview');
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('false');

    await tapInPlace(page, frames, fitTorch);
    expect(await fitTorch.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('fitted');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone holds up the Torch Drive, fits the Vane Thrusters instead, and the stage shows the Vane Thrusters fitted', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 54);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    await frames.act(() => moduleCard(page, 'engine-torch').tap());
    expect(await stageName(page).textContent()).toContain('Torch Drive');
    expect(await stageName(page).textContent()).toContain('preview');

    const fitVane = fitKey(page, 'engine-vane');
    await frames.act(() => fitVane.tap());
    expect(await fitVane.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('Vane Thrusters');
    expect(await stageName(page).textContent()).toContain('fitted');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** The narrowest phone the game is laid out for, the usual one and a large one, in CSS pixels. */
const PHONE_WIDTHS = [360, 390, 430] as const;

test('A pilot reads the whole name of whichever engine is fitted on its mount, and of every system the refit changed, on a narrow, a usual and a large phone', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 57);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    for (const [module, name] of [
      ['engine-vane', 'Vane Thrusters'],
      ['engine-standard', 'Kestrel Drive'],
      ['engine-torch', 'Torch Drive'],
    ] as const) {
      await frames.act(() => fitKey(page, module).tap());
      for (const width of PHONE_WIDTHS) {
        await frames.act(() => page.setViewportSize({ width, height: 844 }));
        expect(await mountKey(page, 'engine').textContent()).toContain(name);
        for (const slot of kitSlots('scout')) {
          expect(await spillOver(mountKey(page, slot)), `${slot} at ${width} px`).toEqual([]);
        }
      }
    }
    await seatModules(page, frames);
    for (const width of PHONE_WIDTHS) {
      await frames.act(() => page.setViewportSize({ width, height: 844 }));
      for (const stat of ['thrust', 'speed', 'turn'] as const) {
        expect(await systemChange(page, stat).count()).toBe(1);
        expect(await spillOver(systemName(page, stat)), `${stat} at ${width} px`).toEqual([]);
      }
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** Frames a pilot is watched waiting: far more than either way into play takes when nothing holds it. */
const WAITED_FRAMES = 12;

test('A pilot who launches a refit before its hull is built waits over the pad, and enters play only once it can be drawn', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 61, {
    slowHull: 'engine-torch',
  });
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    await frames.act(() => fitKey(page, 'engine-torch').click());
    await seatModules(page, frames);
    await closeHangar(page, frames);

    const start = startScreen(page);
    await start.pilotName.fill('Ada');
    await frames.act(() => start.join.click());
    await frames.play(WAITED_FRAMES);
    // The server has the pilot, refitted and parked; the page does not show them another ship.
    await seen.refresh();
    const ship = seen.poses.get(await seen.pilotId());
    expect(ship?.loadout).toEqual(withModule(STOCK_LOADOUT, 'engine-torch'));
    expect(await inPlay(page)).toBe(false);

    await frames.act(() => finishHull(page));
    await frames.until(() => inPlay(page), 'the pilot enters play', HANGAR_FRAMES);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** On the Town Square's floor, where ships refit. */
const DOCKED = { x: 0, y: 120 };

test('A docked pilot who leaves the hangar before their refit is built stays in the hangar until it is', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 62, {
    slowHull: 'engine-torch',
  });
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    game.place(await seen.pilotId(), DOCKED);
    await frames.play(4);
    await frames.act(() => page.keyboard.press('KeyH'));
    const hangar = page.locator('#hangar-dialog');
    await frames.until(() => hangar.isVisible(), 'the hangar opens', HANGAR_FRAMES);
    await frames.act(() => mountKey(page, 'engine').click());
    await frames.act(() => fitKey(page, 'engine-torch').click());
    expect(await fitKey(page, 'engine-torch').getAttribute('aria-pressed')).toBe('true');

    await frames.act(() => page.locator('#hangar-close').click());
    await frames.play(WAITED_FRAMES);
    expect(await hangar.isVisible()).toBe(true);

    await frames.act(() => finishHull(page));
    await frames.until(
      async () => !(await hangar.isVisible()),
      'the pilot is back in play',
      HANGAR_FRAMES
    );
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** Open floor far from the Town Square, where nothing can be refitted. */
const FAR_FLOOR = { x: -8_150, y: 8_950 };
/** Pictures of play a refitted pilot is watched for: a loss called out on the first stays up for all of them. */
const BACK_IN_PLAY = 6;
/** Room for a ship to come up to speed before it meets a boulder, and more frames than that run takes. */
const RUN_UP = 320;
const RUN_FRAMES = 200;

test('A docked pilot who trades Bastion Plating for a light Gossamer Frame flies on with no hull called lost, and is told what the next boulder takes', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 63);
  // A device that draws 30 pictures a second: the run at the boulder is a long one to draw.
  const frames = new Frames([page], game, 2);
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    const id = await seen.pilotId();
    game.place(id, DOCKED);
    game.refit(id, 'frame-bastion');
    await frames.play(4);
    await frames.act(() => page.keyboard.press('KeyH'));
    const hangar = page.locator('#hangar-dialog');
    await frames.until(() => hangar.isVisible(), 'the hangar opens', HANGAR_FRAMES);
    await frames.act(() => mountKey(page, 'hull').click());
    await frames.act(() => fitKey(page, 'frame-gossamer').click());
    expect(await fitKey(page, 'frame-gossamer').getAttribute('aria-pressed')).toBe('true');
    await leaveOnceBuilt(page, frames);
    for (let picture = 0; picture < BACK_IN_PLAY; picture++) {
      expect((await hudCalls(page)).loss).toBe('');
      await frames.play(2);
    }

    game.place(id, FAR_FLOOR);
    game.leaveBouldersAt({ x: FAR_FLOOR.x + RUN_UP, y: FAR_FLOOR.y });
    let lost = '';
    await frames.until(
      async () => {
        lost = (await hudCalls(page)).loss;
        return lost !== '';
      },
      'the HUD says what the boulder took',
      RUN_FRAMES
    );
    expect(lost).toMatch(/^Lost \d+ hull$/u);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot far from Town Square is told where refits happen, and can still open an engine up to look at it', async ({
  game,
  browser,
}) => {
  const { context, page, errors, seen } = await openGame(browser, game, 'half-desktop', 58);
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    game.place(await seen.pilotId(), FAR_FLOOR);
    await frames.play(4);
    await frames.act(() => page.keyboard.press('KeyH'));
    const hangar = page.locator('#hangar-dialog');
    await frames.until(() => hangar.isVisible(), 'the hangar opens', HANGAR_FRAMES);
    const refit = hangar.getByRole('button', { name: 'Dock at Town Square to refit' });
    expect(await refit.isDisabled()).toBe(true);
    expect(await spillOver(refit)).toEqual([]);

    await frames.act(() => mountKey(page, 'engine').click());
    expect(await stageName(page).textContent()).toContain('Kestrel Drive');
    expect(await fitKey(page, 'engine-torch').isDisabled()).toBe(true);
    await seatModules(page, frames);
    expect(await refit.isDisabled()).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot turns the phone on its side with the engines open, and still reaches the last one without scrolling', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 56);
  const frames = new Frames([page], game);
  try {
    await openRefit(page, frames, 'engine');
    await frames.act(() => page.setViewportSize({ width: 844, height: 390 }));
    const fitVane = fitKey(page, 'engine-vane');
    await tapInPlace(page, frames, fitVane);
    expect(await fitVane.getAttribute('aria-pressed')).toBe('true');
    expect(await stageName(page).textContent()).toContain('Vane Thrusters');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone looks at the last satellite in the hangar, and the cargo tab still opens on its first pod', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 55);
  const frames = new Frames([page], game);
  try {
    await openHangar(page, frames);
    await showTab(page, frames, 'satellites');
    await frames.act(() => inventoryItem(page, 'field-worldview-3').tap());
    expect(await stageName(page).textContent()).toContain('WorldView-3');

    await showTab(page, frames, 'cargo');
    expect(await stageName(page).textContent()).toContain('Scout ore pod');
    const strip = await inventoryStrip(page).boundingBox();
    const first = await inventoryItem(page, 'ore-scout').boundingBox();
    assert(strip && first, 'The phone shows no cargo');
    expect(first.x).toBeGreaterThanOrEqual(strip.x);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('A pilot on a phone steering with one finger opens the hangar with a tap of another', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 52);
  const frames = new Frames([page], game);
  try {
    await frames.act(() => joinAs(page, 'Ada'));
    await frames.play(4);
    const box = await page.locator('#hangar-chip').boundingBox();
    assert(box, 'The phone shows no Hangar pad in flight');
    const steering = { x: 190, y: 300, id: 0 };
    const tapping = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    const session = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
      frames.act(() => session.send('Input.dispatchTouchEvent', { type, touchPoints }));

    await touch('touchStart', [steering]);
    await frames.play(2);
    await touch('touchStart', [steering, tapping]);
    await touch('touchEnd', [tapping]);
    const hangar = page.locator('#hangar-dialog');
    await frames.until(() => hangar.isVisible(), 'the hangar opens', HANGAR_FRAMES);
    await touch('touchEnd', [steering]);
    expect(await hangar.isVisible()).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

// The slowest of these: each picture of the ship takes seconds without a graphics card, so the phone
// is a small one on its side, whose stage has the fewest pixels to draw, and it draws 30 a second.
test('A pilot on a small phone sees the bay doors part on the ship, and part again on the next visit', async ({
  game,
  browser,
}) => {
  const { context, page, errors } = await openGame(browser, game, 'phone', 57);
  const frames = new Frames([page], game, 2);
  try {
    await frames.act(() => page.setViewportSize({ width: 568, height: 320 }));
    await openHangar(page, frames);
    await bayOpens(page, frames);
    await closeHangar(page, frames);
    // The next visit takes up the stage of the first.
    await openHangar(page, frames);
    await bayOpens(page, frames);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
