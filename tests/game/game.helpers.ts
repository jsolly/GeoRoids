import assert from 'node:assert/strict';
import type { Browser, CDPSession, Locator, Page } from 'playwright';
import { WebSocket } from 'ws';
import {
  playfield,
  startScreen,
  universeMapControls,
} from '../../scripts/ci-browser-sanity-controls';
import { GAME, LASER, SHIP } from '../../shared/constants/gameplay';
import type { LoadoutSlot, ShipLoadout, ShipModuleId } from '../../shared/loadout';
import { SNAPSHOT_VERSION, SnapshotDecoder } from '../../shared/snapshotProtocol';
import {
  collectErrors,
  type Device,
  Frames,
  heldPage,
  type Kept,
  newVisitor,
  receivedOnGameSockets,
  sentOnGameSockets,
  waitForIslands,
} from '../helpers/browser';
import type { GameServer } from '../helpers/game-server';
import { HANG_GUARD_MS } from '../helpers/hang-guard';
import { WireClient } from '../helpers/wire-client';

// Black-box helpers for the game page: opening it as a new visitor, joining as a named pilot,
// opening the universe map, and reading from the frames the server sends the page (and the poses
// the page sends) who the pilot is and where every ship is heading.

/**
 * The game page's query: its Canvas 2D world renderer, the supported fallback that paints the same
 * scene on every machine, so no scenario depends on the GPU, its driver or WebGL2 support.
 */
export const GAME_QUERY = '?worldRenderer=canvas2d';

/**
 * Opens the game as a new visitor on `device`, or with `route: '/debug'` the same game with its
 * diagnostics, or with what an earlier visitor's browser `keeps`, as that player back again. `seed` is the page's own: its random draws (where it asks to spawn among them)
 * repeat on every run, so give each page in a scenario its own. The file whose address matches `late` is
 * held back on its way to the page, as on a slow line, until `arrive` lets it through and has seen it land.
 * On a machine slow to build a `slowHull`, the hulls that carry that module are not ready until `finishHull`.
 */
export async function openGame(
  browser: Browser,
  game: GameServer,
  device: Device,
  seed: number,
  {
    route = '/',
    keeps,
    late,
    slowHull,
  }: { route?: '/' | '/debug'; keeps?: Kept; late?: string; slowHull?: ShipModuleId } = {}
) {
  const context = await newVisitor(browser, device, keeps);
  const page = await heldPage(context, seed);
  if (slowHull !== undefined) {
    await page.addInitScript(holdHull, slowHull);
  }
  const errors = collectErrors(page);
  const seen = new Seen(page);
  const arrive = await heldBack(page, late);
  const response = await page.goto(`${game.origin}${route}${GAME_QUERY}`);
  if (!response?.ok()) {
    throw new Error(`The game page answered ${response?.status()}`);
  }
  await waitForIslands(page);
  return { context, page, errors, seen, arrive };
}

/** Holds back the file at `address` until the returned function is called, which waits for it to land. */
async function heldBack(page: Page, address: string | undefined): Promise<() => Promise<void>> {
  if (address === undefined) {
    return () => Promise.resolve();
  }
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route(address, async (route) => {
    await released;
    await route.continue();
  });
  const landed = page.waitForEvent('requestfinished', {
    predicate: (request) => new URL(request.url()).pathname.includes(address.replaceAll('*', '')),
    timeout: HANG_GUARD_MS,
  });
  return async () => {
    release();
    const response = await (await landed).response();
    assert.equal(response?.ok(), true, `The page received ${address}`);
  };
}

/**
 * Runs in the page before its own scripts: the hulls that carry `module` leave their worker only
 * once the scenario says so. A hull takes a machine-dependent part of a second to bake, too short
 * to see a pilot wait for one, or not wait.
 */
function holdHull(module: string): void {
  const held: Array<() => void> = [];
  let finished = false;
  class HoldingWorker extends Worker {
    override set onmessage(hear: ((event: MessageEvent) => void) | null) {
      super.onmessage = (event: MessageEvent<{ fit?: { loadout: Record<string, string> } }>) => {
        const fitted = Object.values(event.data.fit?.loadout ?? {});
        if (finished || !fitted.includes(module)) {
          hear?.(event);
        } else {
          held.push(() => hear?.(event));
        }
      };
    }
  }
  window.Worker = HoldingWorker;
  window.addEventListener('finish-hull', () => {
    finished = true;
    for (const arrive of held.splice(0)) {
      arrive();
    }
  });
}

/** The page's machine is done with its `slowHull`. */
export async function finishHull(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('finish-hull')));
}

/**
 * A crewmate who joins over the real socket with no page of their own, for a scenario that watches
 * only the observer's screen: a second drawn page would double what every frame costs. A crewmate
 * who left comes back as the same pilot with the `resumeToken` of their first join, the private key
 * a real client keeps. A join the server refuses fails with its answer.
 */
export async function crewmateOverWire(
  game: GameServer,
  name: string,
  resumeToken?: string
): Promise<{ id: string; wire: WireClient; resumeToken: string }> {
  const query = `snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`;
  const wire = new WireClient(new WebSocket(`${game.origin.replace('http', 'ws')}/ws?${query}`));
  try {
    await wire.open();
    wire.send({
      type: 'join',
      id: name,
      data: {
        id: name,
        name,
        position: { x: 0, y: 0 },
        kitId: 'scout',
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
        cooperativeVersion: 1,
        ...(resumeToken === undefined ? {} : { resumeToken }),
      },
    });
    const joined = await wire.waitFor(() => {
      const refused = wire.messages.find(
        ({ type }) => type === 'error' || type === 'sessionExpired'
      );
      assert.equal(refused, undefined, `The server let ${name} join: ${JSON.stringify(refused)}`);
      const data = wire.messages.find((message) => message.type === 'joined')?.data;
      return typeof data === 'object' && data !== null && 'id' in data && 'resumeToken' in data
        ? { id: String(data.id), resumeToken: String(data.resumeToken) }
        : undefined;
    }, `${name} joins`);
    return { ...joined, wire };
  } catch (error) {
    await wire.close();
    throw error;
  }
}

/**
 * Waits as a pilot does until the title has drawn the ship it launches. That picture loads in its
 * own time and the title draws on its page's frames, so the page plays until it is up; the world
 * waits, and only the test's own limit bounds a ship that never comes.
 */
export async function titleShipDrawn(page: Page): Promise<void> {
  const title = new Frames([page]);
  const drawn = page.locator('#title-stage[data-painted]');
  while ((await drawn.count()) === 0) {
    await title.play(1);
  }
}

/**
 * Types a pilot name on the start screen and flies in, skipping the title's launch. Any key skips
 * the launch once play has started under it; S, the brake, also hands the pilot their parked ship,
 * and neither fires (Space fires on its release) nor steers it. The playfield shows only once the server
 * has answered the join, and play hands the launch its landing in the same task, so the skip
 * always finds it. A pilot flies the Scout the screen starts on unless they pick a `ship`.
 */
export async function joinAs(page: Page, pilot: string, ship?: 'hauler'): Promise<void> {
  const start = startScreen(page);
  if (ship !== undefined) {
    await start.ship(ship).click();
  }
  await start.pilotName.fill(pilot);
  await start.join.click();
  await skipLaunch(page);
}

/** Frames the server needs to take a refit sent with a join and show it: one for each, and one over. */
const REFIT_FRAMES = 3;

/**
 * Joins in the ship refitted in the title's hangar. The join is done only once the server has shown
 * the refit on the ship, so the world plays on for it; the hull's own bake is waited out by the page.
 */
export async function joinRefitted(page: Page, frames: Frames, pilot: string): Promise<void> {
  const start = startScreen(page);
  await start.pilotName.fill(pilot);
  await frames.act(() => start.join.click());
  await frames.play(REFIT_FRAMES);
  await frames.act(() => skipLaunch(page));
}

async function skipLaunch(page: Page): Promise<void> {
  await playfield(page).waitFor({ state: 'visible' });
  await page.keyboard.press('KeyS');
  await page.locator('#title-stage').waitFor({ state: 'hidden' });
}

/**
 * Frames a phone's held radar needs to open the map: the radar's 500 ms hold
 * (`RADAR_HOLD_MS` in `GameShell.svelte`) is 30, and the dialog shows a frame or two later.
 */
const RADAR_HOLD_FRAMES = 40;

/** Frames the map's close button needs to hide it: the dialog unmounts on its next frames. */
const MAP_CLOSE_FRAMES = 10;

/**
 * Opens the universe map from the radar the way the pilot's device does: a click with a mouse,
 * and on a touch screen a finger held on the radar while frames play until the map appears (a
 * tap leaves it closed). The hold ends in a cancel, so nothing taps the map under the finger.
 */
export async function openMap(page: Page, frames: Frames, touch: boolean): Promise<Locator> {
  const { radar, map } = universeMapControls(page);
  if (!touch) {
    await frames.act(() => radar.click());
    await map.waitFor({ state: 'visible' });
    return map;
  }
  const finger = await touchRadar(page);
  try {
    await frames.act(() => finger.down());
    await frames.until(() => map.isVisible(), 'the held radar opens the map', RADAR_HOLD_FRAMES);
  } finally {
    await frames.act(() => finger.cancel());
  }
  return map;
}

/** A finger over the middle of the radar, to press, lift or have taken away by the browser. */
export async function touchRadar(
  page: Page
): Promise<{ down(): Promise<void>; up(): Promise<void>; cancel(): Promise<void> }> {
  const { radar } = universeMapControls(page);
  await radar.tap({ trial: true });
  const box = await radar.boundingBox();
  assert(box, 'The radar has no on-screen box to hold');
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const session = await page.context().newCDPSession(page);
  const lift = async (type: 'touchEnd' | 'touchCancel') => {
    await session.send('Input.dispatchTouchEvent', { type, touchPoints: [] });
    await session.detach();
  };
  return {
    async down() {
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    },
    up: () => lift('touchEnd'),
    cancel: () => lift('touchCancel'),
  };
}

/** What the radar says it opens, on the dial. */
export function radarTag(page: Page): Locator {
  return page.locator('.radar-map-toggle').getByText('Open map', { exact: true });
}

/** How far, in radians, `page`'s ship last reported its nose from the way to a point of the page. */
export async function noseOff(page: Page, point: { x: number; y: number }): Promise<number> {
  const nose = (await reportedHeadings(page)).at(-1);
  assert(nose !== undefined, 'The page has reported no heading');
  const field = await boxOf(playfield(page));
  // A braked ship stands in the middle of the playfield; headings count up from east, anticlockwise.
  const bearing = Math.atan2(
    field.y + field.height / 2 - point.y,
    point.x - field.x - field.width / 2
  );
  return Math.abs(headingChange(nose, bearing));
}

/** A point of the page straight below its ship, which is south of it. */
export async function southOf(page: Page): Promise<{ x: number; y: number }> {
  const field = await boxOf(playfield(page));
  return { x: field.x + field.width / 2, y: field.y + field.height };
}

/** Fingers held on a phone's screen, each down until it is lifted, whatever the others do. */
export class Fingers {
  private readonly down = new Map<string, { x: number; y: number; id: number }>();
  private pressed = 0;

  private constructor(
    private readonly session: CDPSession,
    private readonly frames: Frames
  ) {}

  static async on(page: Page, frames: Frames): Promise<Fingers> {
    return new Fingers(await page.context().newCDPSession(page), frames);
  }

  /** Puts `finger` down at a point of the page, where it stays. */
  async press(finger: string, point: { x: number; y: number }): Promise<void> {
    this.down.set(finger, { ...point, id: ++this.pressed });
    await this.send('touchStart', [...this.down.values()]);
  }

  /** Puts `finger` down on the middle of a control. */
  async hold(finger: string, control: Locator): Promise<void> {
    const box = await boxOf(control);
    await this.press(finger, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }

  /** Drags `finger`, without lifting it, to a point of the page in one move. */
  async drag(finger: string, point: { x: number; y: number }): Promise<void> {
    this.down.set(finger, { ...point, id: this.held(finger).id });
    await this.send('touchMove', [...this.down.values()]);
  }

  async lift(finger: string): Promise<void> {
    const point = this.held(finger);
    this.down.delete(finger);
    await this.send('touchEnd', [point]);
  }

  /** Presses a control and lifts at once, with the other fingers still down. */
  async tap(finger: string, control: Locator): Promise<void> {
    await this.hold(finger, control);
    await this.lift(finger);
  }

  /** Taps a control while another finger, held down, slides to a point of the page. */
  async tapWhileSliding(
    finger: string,
    control: Locator,
    sliding: string,
    to: { x: number; y: number }
  ): Promise<void> {
    const from = this.held(sliding);
    const halfway = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    await this.drag(sliding, halfway);
    await this.hold(finger, control);
    await this.drag(sliding, to);
    await this.lift(finger);
  }

  private held(finger: string): { x: number; y: number; id: number } {
    const point = this.down.get(finger);
    assert(point, `The ${finger} is not on the screen`);
    return point;
  }

  private send(
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    touchPoints: { x: number; y: number }[]
  ) {
    return this.frames.act(() =>
      this.session.send('Input.dispatchTouchEvent', { type, touchPoints })
    );
  }
}

/** Every goal of the crew's build order beside the open map, each as its name and count. */
export async function buildOrderOnMap(page: Page): Promise<string[]> {
  const goals = page.getByRole('region', { name: 'Build order' }).getByRole('listitem');
  await goals.first().waitFor();
  return (await goals.allTextContents()).map((goal) =>
    goal.trim().replace(/\s+/gu, ' ').toLowerCase()
  );
}

/** Closes the universe map with its close button; its closing animation plays out in frames. */
export async function closeMap(page: Page, frames: Frames, touch: boolean): Promise<void> {
  const { close, map } = universeMapControls(page);
  await frames.act(() => (touch ? close.tap() : close.click()));
  await frames.until(async () => !(await map.isVisible()), 'the map closes', MAP_CLOSE_FRAMES);
}

/** Frames the hangar needs to show or hide: its dialog mounts and unmounts on its next frames. */
export const HANGAR_FRAMES = 10;

/** Opens the hangar from the title. */
export async function openHangar(page: Page, frames: Frames): Promise<void> {
  await frames.act(() => page.locator('#open-hangar').click());
  const hangar = page.locator('#hangar-dialog');
  await frames.until(() => hangar.isVisible(), 'the hangar opens', HANGAR_FRAMES);
}

/** Plays the opened hangar until both its bay doors have parted, which they do once the ship stands behind them. */
export async function doorsPart(page: Page, frames: Frames): Promise<void> {
  const doors = page.locator('#hangar-dialog .door');
  let hung = false;
  const ceiling = setTimeout(() => {
    hung = true;
  }, HANG_GUARD_MS);
  try {
    while ((await doors.filter({ visible: true }).count()) > 0) {
      if (hung) {
        throw new Error('Timed out: the bay doors part');
      }
      await frames.play(1);
    }
  } finally {
    clearTimeout(ceiling);
  }
}

/** Opens the hangar from the title and its refit at `slot`, so that slot's module cards stand. */
export async function openRefit(page: Page, frames: Frames, slot: LoadoutSlot): Promise<void> {
  await openHangar(page, frames);
  await frames.act(() => mountKey(page, slot).click());
}

/** The key of one mount in the hangar's strip: it names the module fitted there and opens its cards. */
export function mountKey(page: Page, slot: LoadoutSlot): Locator {
  return page.locator(`#hangar-dialog [data-hangar-slot="${slot}"]`);
}

/**
 * The lines of text on `key` that run past its left or right edge, by more than a pixel's rounding,
 * once the page's own fonts are in: until then a stand-in of another width holds their place.
 */
export async function spillOver(key: Locator): Promise<string[]> {
  return await key.evaluate(async (host) => {
    await document.fonts.ready;
    const { left, right } = host.getBoundingClientRect();
    const spilled: string[] = [];
    const texts = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const line = document.createRange();
      line.selectNodeContents(texts.currentNode);
      for (const box of line.getClientRects()) {
        if (box.left < left - 1 || box.right > right + 1) {
          spilled.push(texts.currentNode.textContent ?? '');
        }
      }
    }
    return spilled;
  });
}

/** Turns the open hangar to one of its inventory tabs. */
export async function showTab(
  page: Page,
  frames: Frames,
  tab: 'equipment' | 'satellites' | 'cargo'
): Promise<void> {
  await frames.act(() => page.locator(`#hangar-dialog [data-hangar-tab="${tab}"]`).click());
}

/** The inventory's list of what the open tab holds: on a phone, a strip that scrolls sideways. */
export function inventoryStrip(page: Page): Locator {
  return page.locator('#hangar-dialog .item-list');
}

/** One thing in that list, by the inventory's name for it. */
export function inventoryItem(page: Page, item: string): Locator {
  return page.locator(`#hangar-dialog [data-hangar-item="${item}"]`);
}

/** Closes the refit: the modules fly home and the ship's own systems stand again. */
export async function seatModules(page: Page, frames: Frames): Promise<void> {
  await frames.act(() => refitKey(page, 'assemble').click());
}

/** The hangar's refit key: it opens the ship up, or seats its modules again. */
export function refitKey(page: Page, does: 'explode' | 'assemble'): Locator {
  return page.locator(`#hangar-dialog [data-hangar-action="${does}"]`);
}

/** What the hangar names over its stage: the module in hand, and whether it is fitted. */
export function stageName(page: Page): Locator {
  return page.locator('#hangar-dialog [data-hangar-plate]');
}

/** The card of one module in the open refit: holding it up to compare is a hover or a tap on it. */
export function moduleCard(page: Page, module: ShipModuleId): Locator {
  return page.locator(`#hangar-dialog [data-hangar-card="${module}"]`);
}

/** The key across a module's card that fits it; it is pressed once that module is fitted. */
export function fitKey(page: Page, module: ShipModuleId): Locator {
  return page.locator(`#hangar-dialog [data-hangar-module="${module}"]`);
}

/** A finger on the middle of `target` where it stands on the glass: no scrolling brings it there. */
export async function tapInPlace(page: Page, frames: Frames, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  assert(box, 'The phone does not show what the finger reaches for');
  await frames.act(() => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2));
}

/** One figure on a module's card: what the ship would do with it fitted. */
export async function cardStat(card: Locator, stat: 'thrust' | 'turn'): Promise<number> {
  const value = card.locator(`[data-stat="${stat}"] strong`);
  return Number((await value.textContent())?.replaceAll(',', ''));
}

/** What the hangar's Systems panel says the ship does now, as a number. */
export async function shipSystem(page: Page, stat: 'thrust' | 'turn'): Promise<number> {
  const value = page.locator(`#hangar-dialog .systems [data-stat="${stat}"] strong`);
  return Number((await value.textContent())?.replaceAll(',', ''));
}

/** How far the refits have moved one of those figures from the stock ship's; nothing where they have not. */
export function systemChange(page: Page, stat: 'hull' | 'thrust' | 'speed' | 'turn'): Locator {
  return page.locator(`#hangar-dialog .systems [data-stat="${stat}"] .delta`);
}

/** The name of one of those figures, in the room it has beside its value. */
export function systemName(page: Page, stat: 'thrust' | 'speed' | 'turn'): Locator {
  return page.locator(`#hangar-dialog .systems [data-stat="${stat}"] dt`);
}

/** One of the chosen ship's figures on the title, as a number. */
export async function titleFigure(page: Page, label: 'Agility'): Promise<number> {
  const row = page.locator('.ship-spec .spec-stat').filter({ hasText: label });
  return Number((await row.locator('.spec-value').textContent())?.replaceAll(',', ''));
}

/** Leaves the hangar with its close button. */
export async function closeHangar(page: Page, frames: Frames): Promise<void> {
  await frames.act(() => page.locator('#hangar-close').click());
  const hangar = page.locator('#hangar-dialog');
  await frames.until(async () => !(await hangar.isVisible()), 'the hangar closes', HANGAR_FRAMES);
}

/**
 * Leaves the hangar for play and plays on until it has closed. It waits there until the refit's hull
 * is built, which takes the machine as long as it takes, so no count of frames bounds the wait.
 */
export async function leaveOnceBuilt(page: Page, frames: Frames): Promise<void> {
  await frames.act(() => page.locator('#hangar-close').click());
  const hung = Date.now() + HANG_GUARD_MS;
  while (await page.locator('#hangar-dialog').isVisible()) {
    if (Date.now() > hung) {
      throw new Error('Timed out: the hangar closes on a refit');
    }
    await frames.play(2);
  }
}

/**
 * Plays on until the open hangar has its ship ready, then waits for the bay doors to slide clear of
 * it. The ship's parts load and the graphics card draws each of them first, so no count of frames
 * bounds the first wait; the doors slide without the game's frames.
 */
export async function bayOpens(page: Page, frames: Frames): Promise<void> {
  const stage = page.locator('#hangar-dialog .hangar-stage');
  const rollingOut = stage.getByText('Rolling out');
  const hung = Date.now() + HANG_GUARD_MS;
  while ((await rollingOut.count()) > 0) {
    if (Date.now() > hung) {
      throw new Error('Timed out: the ship rolls out in the hangar');
    }
    await frames.play(2);
  }
  await page.waitForFunction(
    () => {
      const bay = document.querySelector('#hangar-dialog .hangar-stage')?.getBoundingClientRect();
      const doors = [...document.querySelectorAll('#hangar-dialog .door')];
      return (
        bay !== undefined &&
        doors.length === 2 &&
        doors.every((door) => {
          const { left, right } = door.getBoundingClientRect();
          return right <= bay.left || left >= bay.right;
        })
      );
    },
    undefined,
    { polling: 50, timeout: HANG_GUARD_MS }
  );
}

/** A ship's latest pose in the frames a page received. */
interface Pose {
  readonly sequence: number;
  /** The heading the frame shows, in radians. */
  readonly angle: number;
  /** Where the frame shows the ship, in world units (y grows south). */
  readonly position: { readonly x: number; readonly y: number };
  /** The share of its hull the frame shows the ship holding, 0 to 1. */
  readonly hull: number;
  /** The modules the frame shows mounted on the ship. */
  readonly loadout: ShipLoadout | undefined;
  /** Counts the times the server took the ship from its pilot's browser and moved it itself. */
  readonly takeovers: number;
}

/** The signed smallest change from heading `from` to heading `to`, in radians. */
function headingChange(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** Every pose `page`'s client reported for its own ship, in the order it sent them. */
async function reportedUpdates(page: Page): Promise<Record<string, unknown>[]> {
  return (await sentOnGameSockets(page)).flatMap((text) => {
    const message: unknown = text === '' ? undefined : JSON.parse(text);
    if (record(message) && message['type'] === 'update' && record(message['data'])) {
      return [message['data']];
    }
    return [];
  });
}

/**
 * Every heading `page`'s client reported for its own ship, in the order it sent them: read from
 * the page's own count of what it sent, so none is still on its way to this process.
 */
export async function reportedHeadings(page: Page): Promise<number[]> {
  return (await reportedUpdates(page)).flatMap((data) =>
    typeof data['angle'] === 'number' ? [data['angle']] : []
  );
}

/**
 * How `page`'s client last reported its own ship flying: how fast, in px a frame, and which way along
 * a contour, or null off one.
 */
export async function reportedRide(
  page: Page
): Promise<{ readonly speed: number; readonly way: number | null }> {
  const report = (await reportedUpdates(page)).at(-1);
  const velocity = report?.['velocity'];
  if (!record(velocity)) {
    throw new Error('The page has reported no pose');
  }
  const lock = report?.['contourLock'];
  return {
    speed: Math.hypot(Number(velocity['x']), Number(velocity['y'])),
    way: record(lock) ? Number(lock['direction']) : null,
  };
}

/** The server tick `page`'s client flew its latest reported pose for. */
export async function latestFlownTick(page: Page): Promise<number> {
  const tick = (await reportedUpdates(page)).at(-1)?.['motionTick'];
  if (typeof tick !== 'number') {
    throw new Error('The page has reported no pose flown for a server tick');
  }
  return tick;
}

/**
 * Whether each pose `page`'s client reported asked the server to hold its hull still and out of
 * collisions (an open map, or the title's launch still flying the pilot in), in the order sent.
 */
export async function reportedHolds(page: Page): Promise<boolean[]> {
  return (await reportedUpdates(page)).map((data) => data['overlayHold'] === true);
}

/**
 * How far a run of reported headings turned, summed report by report. A client turns at most a
 * few degrees between two reports, so no step can wrap; a negative total is clockwise.
 */
export function turnedThrough(headings: readonly number[]): number {
  let turned = 0;
  for (let index = 1; index < headings.length; index++) {
    turned += headingChange(headings[index - 1] ?? 0, headings[index] ?? 0);
  }
  return turned;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * What a page's game sockets delivered to it, decoded from the page's own log of the frames it
 * received (`receivedOnGameSockets`): the pilot id the server gave it and the latest pose of every
 * ship the server shows it. Nothing is sent or changed. It reads the log only when asked
 * (`refresh`), after `Frames` has confirmed the page received everything the server sent, so a
 * read stops on the same frame on every run.
 */
export class Seen {
  readonly poses = new Map<string, Pose>();
  /** The server tick of the latest frame read. */
  tick = 0;
  readonly failures: string[] = [];
  private id: string | undefined;
  private readCount = 0;
  private socket = -1;
  private decoder = new SnapshotDecoder('live');
  private joined = false;

  constructor(private readonly page: Page) {}

  /** Decodes every frame the page has received since the last refresh. */
  async refresh(): Promise<void> {
    const received = await receivedOnGameSockets(this.page, this.readCount);
    this.readCount += received.length;
    for (const { socket, data } of received) {
      if (socket !== this.socket) {
        // A new game socket starts a new snapshot session.
        this.socket = socket;
        this.decoder = new SnapshotDecoder('live');
        this.joined = false;
      }
      if (data !== '') {
        this.read(data);
      }
    }
  }

  /** The pilot id the server gave the page, once the page has received its joined message. */
  async pilotId(): Promise<string> {
    let hung = false;
    const ceiling = setTimeout(() => {
      hung = true;
    }, HANG_GUARD_MS);
    try {
      for (;;) {
        await this.refresh();
        if (this.id !== undefined) {
          return this.id;
        }
        if (hung) {
          throw new Error('Timed out: the page receives its joined message');
        }
      }
    } finally {
      clearTimeout(ceiling);
    }
  }

  /** Everything the page has received that failed to decode, read up to now. */
  async decodeFailures(): Promise<readonly string[]> {
    await this.refresh();
    return this.failures;
  }

  private read(payload: string): void {
    const read = this.decoder.readMessage(payload, { acceptSnapshots: this.joined });
    if (read.kind === 'message') {
      if (record(read.message) && read.message['type'] === 'joined') {
        const data = read.message['data'];
        if (record(data) && typeof data['id'] === 'string') {
          this.id = data['id'];
        } else {
          this.failures.push('The joined message carried no pilot id');
        }
        this.decoder.reset();
        this.joined = true;
      }
      return;
    }
    if (read.kind !== 'snapshot') {
      this.failures.push(read.error.message);
      return;
    }
    this.tick = read.state.gameTime;
    for (const entity of read.state.entities) {
      this.poses.set(entity.id, {
        sequence: read.metadata.sequence,
        angle: entity.angle,
        position: { x: entity.position.x, y: entity.position.y },
        hull: entity.health / Math.max(1, entity.maxHealth),
        loadout: entity.loadout,
        takeovers: entity.playerMotion?.epoch ?? 0,
      });
    }
  }
}

/**
 * Stops `page` painting, as a busy machine or a long screenshot does: its timers and sockets run
 * on, but no animation frame is served until the returned function lets them through again.
 */
export async function stopPainting(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const serve = window.requestAnimationFrame.bind(window);
    const owed: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => owed.push(callback);
    Object.assign(window, {
      __paintAgain: () => {
        window.requestAnimationFrame = serve;
        for (const callback of owed) {
          serve(callback);
        }
      },
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __paintAgain: () => void }).__paintAgain());
}

/**
 * Whether `observer`'s latest frame shows `ship` at the last of the headings its pilot's client
 * `reported`, after at least `after` reports: the server has taken those reports and shown them
 * to the observer.
 */
export async function showsLatestHeading(
  observer: Seen,
  ship: string,
  reported: readonly number[],
  after = 0
): Promise<boolean> {
  await observer.refresh();
  const latest = reported.at(-1);
  const shown = observer.poses.get(ship)?.angle;
  return (
    reported.length > after &&
    latest !== undefined &&
    shown !== undefined &&
    // The wire carries a heading to a thousandth of a radian at best; a turn is far larger.
    Math.abs(headingChange(shown, latest)) < 1e-3
  );
}

/** Frames the world plays after a crew's volley; the shots are in flight for all of them. */
const VOLLEY_FRAMES = 30;
/** World frames to each picture of it: pages that draw 30 a second halve what four of them paint. */
const VOLLEY_PICTURE = 2;

/**
 * Two pilots join `game` in two desktop windows seeded 7 and 8 and fly two frames without firing. Then
 * each taps fire between the same two frames, the first page first: `Frames.act` waits until the
 * server has read the first page's shot before the second page's key goes down. Returns the
 * shots in flight before the volley and after its first picture, the world's digest after every
 * picture from the volley on, and the pages' console errors.
 */
export async function crewVolley(browser: Browser, game: GameServer) {
  const first = await openGame(browser, game, 'half-desktop', 7);
  const second = await openGame(browser, game, 'half-desktop', 8);
  try {
    // Each join settles before the next page joins, so the first page's acknowledgement of its
    // join frame and the second page's join reach the server in the same order on every run.
    const frames = new Frames([first.page, second.page], game, VOLLEY_PICTURE);
    await frames.act(() => joinAs(first.page, 'First'));
    await frames.act(() => joinAs(second.page, 'Second'));
    const pilots = [await first.seen.pilotId(), await second.seen.pilotId()];
    await frames.play(2);
    const before = game.shots();
    for (const { page } of [first, second]) {
      await frames.act(async () => {
        await playfield(page).focus();
        await page.keyboard.press('Space');
      });
    }
    const hashes: string[] = [];
    let shots: Array<{ id: string; ownerId: string }> = [];
    for (let frame = 0; frame < VOLLEY_FRAMES; frame += VOLLEY_PICTURE) {
      await frames.play(VOLLEY_PICTURE);
      hashes.push(game.worldHash());
      if (frame === 0) {
        shots = game.shots();
      }
    }
    return { pilots, before, shots, hashes, errors: [...first.errors, ...second.errors] };
  } finally {
    await Promise.all([first.context.close(), second.context.close()]);
  }
}

/**
 * How the page drew its own ship since the last reset (the game's own motion report,
 * `src/network/prediction/motionDiagnostics.ts`): how far the drawn hull strayed from the step its
 * velocity explains, and how many server corrections it eased in or showed as a jump. Pass
 * `reset` to start a new measurement after reading.
 */
export async function drawnFlight(
  page: Page,
  reset = false
): Promise<{
  renders: number;
  maxDrawnDeviationPx: number;
  hardCorrections: number;
  blendedCorrections: number;
}> {
  const report = await page.evaluate(
    (fresh) =>
      (window as Window & { gameController?: GameControllerPeek }).gameController?.motionReport(
        fresh
      ),
    reset
  );
  assert.ok(report, 'The game page has no motion report');
  return report;
}

interface GameControllerPeek {
  motionReport(reset: boolean): {
    renders: number;
    maxDrawnDeviationPx: number;
    hardCorrections: number;
    blendedCorrections: number;
  };
}

/**
 * Each change between consecutive reported headings, in radians, wrapped to the smallest turn:
 * a ship that answers its key at once turns the same amount every frame from the first one.
 */
export function headingSteps(headings: readonly number[]): number[] {
  const steps: number[] = [];
  for (let index = 1; index < headings.length; index++) {
    steps.push(headingChange(headings[index - 1] ?? 0, headings[index] ?? 0));
  }
  return steps;
}

/** A crewmate at `from` fires one bolt due east, and the server has taken the shot when this returns. */
export async function fireEast(
  { id, wire }: { id: string; wire: WireClient },
  from: { x: number; y: number }
): Promise<void> {
  wire.send({
    type: 'shoot',
    id,
    data: {
      laserStart: { x: from.x + SHIP.SIZE / 2, y: from.y },
      laserDirection: { x: LASER.SPEED / GAME.FPS, y: 0 },
      requestId: 'one-bolt',
    },
  });
  await wire.barrier();
}

/**
 * The crew roster the HUD paints, as the page words it for screen readers: one line per
 * crewmate, nearest first, such as `Ash, 600 m north-east`.
 */
export function crewReadout(page: Page): Promise<string[]> {
  return page.locator('#crew-readout li').allTextContents();
}

/** What the radar has marked, such as `Radar 1.0 km: 5 rocks, 3 on screen`. */
export async function radarReadout(page: Page): Promise<string> {
  return (await page.locator('#radar-readout').textContent()) ?? '';
}

/** What the HUD calls out right now: a blow on its way and what it would take, and what the last one took. */
export async function hudCalls(page: Page): Promise<{ incoming: string; loss: string }> {
  const [incoming, loss] = await Promise.all(
    ['#incoming-readout', '#loss-readout'].map((id) => page.locator(id).textContent())
  );
  return { incoming: incoming ?? '', loss: loss ?? '' };
}

const COMPASS = [
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
  'north',
  'north-east',
];

/**
 * Where `observer`'s latest frame shows ship `to` from ship `from`: the range in world units
 * (one a metre) and every compass point a pilot would call that bearing. A bearing within a few
 * degrees of the line between two points could fairly be called either.
 */
export async function crewmateFrom(
  observer: { refresh(): Promise<void>; readonly poses: ReadonlyMap<string, Pose> },
  from: string,
  to: string
): Promise<{ range: number; compass: string[]; hull: number }> {
  await observer.refresh();
  const a = observer.poses.get(from)?.position;
  const target = observer.poses.get(to);
  const b = target?.position;
  assert(a && b, `The observer's frames show no ship ${a ? to : from}`);
  const bearing = Math.atan2(b.y - a.y, b.x - a.x);
  const eighth = Math.PI / 4;
  const compass = new Set<string>();
  for (const lean of [-0.1, 0, 0.1]) {
    const step = Math.round((bearing + lean) / eighth);
    compass.add(COMPASS[((step % 8) + 8) % 8] ?? 'east');
  }
  return {
    range: Math.hypot(b.x - a.x, b.y - a.y),
    compass: [...compass],
    hull: target?.hull ?? 0,
  };
}

/**
 * What the desktop ability button shows: the equipped tool it names, and how far its recharge
 * ring has closed, from 0 to 1 (1 with the tool ready).
 */
export function toolButton(page: Page): Promise<{ tool: string; charge: number }> {
  return page.locator('#touch-ability').evaluate((button) => ({
    tool: button.querySelector('.tool-name')?.textContent?.trim() ?? '',
    charge: Number((button as HTMLElement).style.getPropertyValue('--action-energy')),
  }));
}

/** Whether the page shows the world to its pilot, rather than the title. */
export function inPlay(page: Page): Promise<boolean> {
  return page.locator('body').evaluate((body) => body.classList.contains('in-play'));
}

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

/** Where `part` is drawn on the page. */
export async function boxOf(part: Locator): Promise<Box> {
  const box = await part.boundingBox();
  assert.ok(box, `${part} is not drawn`);
  return box;
}

/** Whether no part of one box lies over the other. */
export function apart(a: Box, b: Box): boolean {
  return (
    a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height
  );
}

/** Whether `inner` lies inside `outer`, to half a pixel. */
export function within(inner: Box, outer: Box): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  );
}

/**
 * Lets a held page's timers run, a millisecond at a time, until `part` shows: for what follows a
 * download, which the page's own clock does not hold. The suite's hang guard is the only ceiling.
 */
export async function runUntilVisible(page: Page, part: Locator): Promise<void> {
  while (!(await part.isVisible())) {
    await page.clock.runFor(1);
  }
}
