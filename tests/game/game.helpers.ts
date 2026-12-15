import type { Browser, Page } from 'playwright';
import { enterUniverse, startScreen } from '../../scripts/ci-browser-sanity-controls';
import { SnapshotDecoder } from '../../shared/snapshotProtocol';
import { collectErrors, type Device, newVisitor } from '../helpers/browser';
import type { GameServer } from '../helpers/game-server';

// Black-box helpers for the game page: opening it as a new visitor, joining as a named pilot,
// reading the pilot's identity from the diagnostics panel, and watching the poses the server sends.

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
  return { context, page, errors, seen };
}

/** Types a pilot name on the start screen and flies in. */
export async function joinAs(page: Page, pilot: string): Promise<void> {
  await startScreen(page).pilotName.fill(pilot);
  await enterUniverse(page);
}

/** The player id the diagnostics panel shows once the server has accepted the pilot. */
export async function pilotId(page: Page): Promise<string> {
  const toggle = page.locator('#debug-hud-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  const id = page.locator('#debug-hud-player-id');
  await id.filter({ hasNotText: 'Not joined' }).waitFor();
  return (await id.textContent())?.trim() ?? '';
}

interface Pose {
  readonly sequence: number;
  readonly x: number;
  readonly y: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reads, from the game frames `page` receives, the latest pose of every ship the server shows it.
 * Nothing is sent or changed: the page's own socket carries the frames, and this decodes a copy.
 */
function watchPoses(page: Page): {
  readonly poses: ReadonlyMap<string, Pose>;
  readonly failures: readonly string[];
} {
  const poses = new Map<string, Pose>();
  const failures: string[] = [];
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
        poses.set(entity.id, {
          sequence: read.metadata.sequence,
          x: entity.position.x,
          y: entity.position.y,
        });
      }
    });
  });
  return { poses, failures };
}
