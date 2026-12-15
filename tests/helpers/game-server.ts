import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServerInstance } from '../../server/createServer';

// The game as a preview deploys it: the authoritative server on loopback, serving the built
// client from dist/ on its own origin, with a fresh in-memory world for this test file.

/**
 * The seed of every browser scenario's world: the one a fresh production world takes, so these
 * scenarios meet the rocks, spawns and drops production starts with, the same on every run.
 */
const BROWSER_WORLD_SEED = 0x7ec01d;

/** The repository's built client, as `npm run build` writes it. */
const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

export interface GameServer {
  readonly origin: string;
  /** The server's /health body, read the way Railway's health check reads it. */
  health(): Promise<{ status: string; world: { players: number } }>;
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
      return (await response.json()) as { status: string; world: { players: number } };
    },
    close: () => server.close(),
  };
}
