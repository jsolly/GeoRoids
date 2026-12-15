import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createServerInstance } from '../../server/createServer';
import { worldHash } from './world-state';

// The game as a preview deploys it: the authoritative server on loopback, serving the built
// client from dist/ on its own origin, with a fresh in-memory world for each test. The world runs
// on the manual loop: it moves only when a scenario steps it, in step with its pages' clocks.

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
  /** Waits until the server has read `count` messages from the held page tagged `tag`. */
  read(tag: string, count: number): Promise<void>;
  /** Messages the server has sent the held page tagged `tag`. */
  sent(tag: string): number;
  /** The digest of the whole world as the determinism scenarios compare it (`world-state.ts`). */
  worldHash(): string;
  /** Who owns each laser in flight, by laser id, in the order the server made them. */
  shots(): Array<{ id: string; ownerId: string }>;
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
  // Counts what each held page's game sockets carried on the server's side, keyed by the tag the
  // page's sockets name (`heldPage` in browser.ts). Prepended, so it wraps a socket's `send`
  // before the server's own connection handler sends it anything.
  const wires = new Map<string, { read: number; sent: number }>();
  const wireOf = (tag: string) => {
    const counts = wires.get(tag) ?? { read: 0, sent: 0 };
    wires.set(tag, counts);
    return counts;
  };
  server.wss.prependListener('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', origin);
    const tag = url.searchParams.get('wire');
    if (url.pathname !== '/ws' || tag === null) {
      return;
    }
    const counts = wireOf(tag);
    ws.on('message', () => {
      counts.read++;
    });
    const send = ws.send.bind(ws) as (...args: unknown[]) => void;
    ws.send = ((...args: unknown[]) => {
      if (ws.readyState === WebSocket.OPEN) {
        counts.sent++;
      }
      send(...args);
    }) as WebSocket['send'];
  });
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
    async read(tag, count) {
      const counts = wireOf(tag);
      let hung = false;
      const ceiling = setTimeout(() => {
        hung = true;
      }, WAIT_CEILING_MS);
      try {
        while (counts.read < count) {
          if (hung) {
            throw new Error(`Timed out: the server reads what page ${tag} sent`);
          }
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      } finally {
        clearTimeout(ceiling);
      }
    },
    sent: (tag) => wireOf(tag).sent,
    worldHash: () => worldHash(server.gameEngine),
    shots: () => server.gameEngine.laserCombat.shots().map(({ id, ownerId }) => ({ id, ownerId })),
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
