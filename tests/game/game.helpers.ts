import { setTimeout as delay } from 'node:timers/promises';
import type { Browser, Page } from 'playwright';
import { enterUniverse, startScreen } from '../../scripts/ci-browser-sanity-controls';
import { SnapshotDecoder } from '../../shared/snapshotProtocol';
import { collectErrors, type Device, newVisitor, waitForIslands } from '../helpers/browser';
import type { GameServer } from '../helpers/game-server';

// Black-box helpers for the game page: opening it as a new visitor, joining as a named pilot, and
// reading from the frames the server sends the page who the pilot is and where every ship is.

export async function openGame(browser: Browser, game: GameServer, device: Device) {
  const context = await newVisitor(browser, device);
  const page = await context.newPage();
  const errors = collectErrors(page);
  // Attached before the page loads, so it sees the game socket from its first frame.
  const seen = watchPoses(page);
  page.setDefaultTimeout(15_000);
  const response = await page.goto(game.origin);
  if (!response?.ok()) {
    throw new Error(`The game page answered ${response?.status()}`);
  }
  await waitForIslands(page);
  return { context, page, errors, seen };
}

/** Types a pilot name on the start screen and flies in. */
export async function joinAs(page: Page, pilot: string): Promise<void> {
  await startScreen(page).pilotName.fill(pilot);
  await enterUniverse(page);
}

/** The player id the server gave the page's pilot when it accepted the join. */
export async function pilotId(seen: Seen): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (seen.pilotId === undefined) {
    if (Date.now() > deadline) {
      throw new Error('The server never accepted the pilot');
    }
    await delay(50);
  }
  return seen.pilotId;
}

/**
 * Whether later frames show a ship's heading turned right (clockwise, the way its angle falls)
 * by more than a few degrees since an earlier frame. Cruise moves a ship without any key, but
 * only steering turns it.
 */
export function turnedRightSince(before: Pose | undefined, after: Pose | undefined): boolean {
  return (
    before !== undefined &&
    after !== undefined &&
    after.sequence > before.sequence &&
    after.turned - before.turned < -0.1
  );
}

interface Pose {
  readonly sequence: number;
  readonly x: number;
  readonly y: number;
  /** The heading the frame shows, in radians. */
  readonly angle: number;
  /** The heading change summed frame by frame since this page first saw the ship. */
  readonly turned: number;
}

/** The signed smallest change from heading `from` to heading `to`, in radians. */
function headingChange(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reads, from the game frames `page` receives, the latest pose of every ship the server shows it.
 * Nothing is sent or changed: the page's own socket carries the frames, and this decodes a copy.
 */
interface Seen {
  readonly poses: ReadonlyMap<string, Pose>;
  readonly failures: readonly string[];
  readonly pilotId: string | undefined;
}

function watchPoses(page: Page): Seen {
  const poses = new Map<string, Pose>();
  const failures: string[] = [];
  const seen = { poses, failures, pilotId: undefined as string | undefined };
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
            seen.pilotId = data['id'];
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
        const previous = poses.get(entity.id);
        poses.set(entity.id, {
          sequence: read.metadata.sequence,
          x: entity.position.x,
          y: entity.position.y,
          angle: entity.angle,
          turned:
            previous === undefined
              ? 0
              : previous.turned + headingChange(previous.angle, entity.angle),
        });
      }
    });
  });
  return seen;
}
