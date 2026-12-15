import assert from 'node:assert/strict';
import type { Browser, Locator, Page } from 'playwright';
import {
  enterUniverse,
  startScreen,
  universeMapControls,
} from '../../scripts/ci-browser-sanity-controls';
import { SnapshotDecoder } from '../../shared/snapshotProtocol';
import {
  collectErrors,
  type Device,
  type Frames,
  heldPage,
  newVisitor,
  sentOnGameSockets,
  waitForIslands,
} from '../helpers/browser';
import type { GameServer } from '../helpers/game-server';

// Black-box helpers for the game page: opening it as a new visitor, joining as a named pilot,
// opening the universe map, and reading from the frames the server sends the page (and the poses
// the page sends) who the pilot is and where every ship is heading.

/**
 * The game page on its Canvas 2D world renderer: the supported fallback paints the same scene on
 * every machine, so no scenario depends on the GPU, its driver or WebGL2 support.
 */
const GAME_PAGE = '/?worldRenderer=canvas2d';

/**
 * Opens the game as a new visitor on `device`. `seed` is the page's own: its random draws (where
 * it asks to spawn among them) repeat on every run, so give each page in a scenario its own.
 */
export async function openGame(browser: Browser, game: GameServer, device: Device, seed: number) {
  const context = await newVisitor(browser, device);
  const page = await heldPage(context, seed);
  const errors = collectErrors(page);
  // Attached before the page loads, so it sees the game socket from its first frame.
  const seen = watchPoses(page);
  const response = await page.goto(`${game.origin}${GAME_PAGE}`);
  if (!response?.ok()) {
    throw new Error(`The game page answered ${response?.status()}`);
  }
  await waitForIslands(page);
  return { context, page, errors, seen };
}

/** Types a pilot name on the start screen and flies in, skipping the spawn fly-in. */
export async function joinAs(page: Page, pilot: string): Promise<void> {
  await startScreen(page).pilotName.fill(pilot);
  await enterUniverse(page);
}

/**
 * Opens the universe map from the radar the way the pilot's device does: a click with a mouse,
 * and on a touch screen a finger held on the radar while frames play until the map appears (a
 * tap leaves it closed). The hold ends in a cancel, so nothing taps the map under the finger.
 */
export async function openMap(page: Page, frames: Frames, touch: boolean): Promise<Locator> {
  const { radar, map } = universeMapControls(page);
  if (!touch) {
    await radar.click();
    await map.waitFor({ state: 'visible' });
    return map;
  }
  await radar.tap({ trial: true });
  const box = await radar.boundingBox();
  assert(box, 'The radar has no on-screen box to hold');
  const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    await frames.until(() => map.isVisible(), 'the held radar opens the map');
  } finally {
    await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await session.detach();
  }
  return map;
}

/** Closes the universe map with its close button; its closing animation plays out in frames. */
export async function closeMap(page: Page, frames: Frames, touch: boolean): Promise<void> {
  const { close, map } = universeMapControls(page);
  await (touch ? close.tap() : close.click());
  await frames.until(async () => !(await map.isVisible()), 'the map closes');
}

/** A ship's latest pose in the frames a page received. */
interface Pose {
  readonly sequence: number;
  /** The heading the frame shows, in radians. */
  readonly angle: number;
}

/** The signed smallest change from heading `from` to heading `to`, in radians. */
function headingChange(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/**
 * Every heading `page`'s client reported for its own ship, in the order it sent them: read from
 * the page's own count of what it sent, so none is still on its way to this process.
 */
export async function reportedHeadings(page: Page): Promise<number[]> {
  return (await sentOnGameSockets(page)).flatMap((text) => {
    const message: unknown = text === '' ? undefined : JSON.parse(text);
    if (record(message) && message['type'] === 'update' && record(message['data'])) {
      const angle = message['data']['angle'];
      return typeof angle === 'number' ? [angle] : [];
    }
    return [];
  });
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
 * What a page's game socket carries, decoded from copies of its frames: the pilot id the server
 * gave it and the latest pose of every ship the server shows it. Nothing is sent or changed.
 */
interface Seen {
  /** Settles with the pilot id once the server accepts the page's join. */
  readonly pilotId: Promise<string>;
  readonly poses: ReadonlyMap<string, Pose>;
  readonly failures: readonly string[];
}

function watchPoses(page: Page): Seen {
  const poses = new Map<string, Pose>();
  const failures: string[] = [];
  let accept: (id: string) => void = () => undefined;
  const pilotId = new Promise<string>((resolve) => {
    accept = resolve;
  });
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/ws') {
      return;
    }
    const decoder = new SnapshotDecoder('live');
    let joined = false;
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') {
        return;
      }
      const read = decoder.readMessage(payload, { acceptSnapshots: joined });
      if (read.kind === 'message') {
        if (record(read.message) && read.message['type'] === 'joined') {
          const data = read.message['data'];
          if (record(data) && typeof data['id'] === 'string') {
            accept(data['id']);
          } else {
            failures.push('The joined message carried no pilot id');
          }
          decoder.reset();
          joined = true;
        }
        return;
      }
      if (read.kind !== 'snapshot') {
        failures.push(read.error.message);
        return;
      }
      for (const entity of read.state.entities) {
        poses.set(entity.id, { sequence: read.metadata.sequence, angle: entity.angle });
      }
    });
  });
  return { pilotId, poses, failures };
}

/**
 * Whether `observer`'s latest frame shows `ship` at the last of the headings its pilot's client
 * `reported`, after at least `after` reports: the server has taken those reports and shown them
 * to the observer.
 */
export function showsLatestHeading(
  observer: Seen,
  ship: string,
  reported: readonly number[],
  after = 0
): boolean {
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
