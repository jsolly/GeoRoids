import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServerInstance } from '../../server/createServer';

// The game as a preview deploys it: the authoritative server on loopback, serving the built
// client from dist/ on its own origin, with a fresh in-memory world for this test file. The world
// runs on the manual loop: it moves only when a scenario steps it, in step with its pages' clocks.

/**
 * The seed of every browser scenario's world: the one a fresh production world takes, so these
 * scenarios meet the rocks, spawns and drops production starts with, the same on every run.
 */
const BROWSER_WORLD_SEED = 0x7ec01d;

/** The repository's built client, as `npm run build` writes it. */
const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

/** A hang bound for waiting on the server; never a speed claim. */
const WAIT_CEILING_MS = 15_000;

export interface GameServer {
  readonly origin: string;
  /** The server's /health body, read the way Railway's health check reads it. */
  health(): Promise<{ status: string; world: { players: number; gameTime: number } }>;
  /** Plays `frames` game ticks of the world; nothing in it moves otherwise. */
  step(frames: number): void;
  /** Waits until the server has seen every page's sockets close. */
  pagesGone(): Promise<void>;
  close(): Promise<void>;
}

export async function serveGame(): Promise<GameServer> {
  await access(path.join(DIST, 'index.html')).catch((cause: unknown) => {
    throw new Error('dist/ has no built client; run npm run build first', { cause });
  });
  const server = createServerInstance({
    port: 0,
    nodeEnv: 'test',
    worldPath: ':memory:',
    loop: 'manual',
    seed: BROWSER_WORLD_SEED,
    serveClientFrom: DIST,
    debugReports: false,
  });
  const origin = `http://127.0.0.1:${await server.listening}`;
  return {
    origin,
    async health() {
      const response = await fetch(`${origin}/health`);
      if (!response.ok) {
        throw new Error(`/health answered ${response.status}`);
      }
      return (await response.json()) as Awaited<ReturnType<GameServer['health']>>;
    },
    step: (frames) => server.step(frames),
    async pagesGone() {
      let hung = false;
      const ceiling = setTimeout(() => {
        hung = true;
      }, WAIT_CEILING_MS);
      try {
        while (server.wss.clients.size > 0) {
          if (hung) {
            throw new Error('Timed out: the server never saw the pages close');
          }
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      } finally {
        clearTimeout(ceiling);
      }
    },
    close: () => server.close(),
  };
}
