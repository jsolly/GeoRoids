import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createServerInstance } from '../../server/createServer';
import { TOWN_HEARTH } from '../../shared/furnaces';
import { type ShipModuleId, withModule } from '../../shared/loadout';
import type { EquipmentId, Position } from '../../shared-types';
import { saveCrewWorld } from './crew-world';
import { HANG_GUARD_MS } from './hang-guard';
import { clearTheSky, rock } from './rocks';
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

/** A rock sent at a pilot: how far off it starts, its radius and how far it drifts each frame. */
const DRIFTING_ROCK = { away: 130, size: 40, speed: 6 } as const;

/** The radius of a boulder a scenario leaves standing. */
const BOULDER_SIZE = 40;

/** How far ahead of a pilot a rock to shoot stands. */
const RUBBLE_AHEAD = 160;

/** More damage than any kit's hull holds. */
const HULL_BREAKING_BLOW = 1000;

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
  /**
   * Lands a rock's blow heavier than any hull on a pilot, through the engine's own damage path, so
   * a crew world downs them where they are. Spawn protection ends first, as a scene staged with
   * `joinProtection: false` has it.
   */
  wreck(pilotId: string): void;
  /**
   * Lets a pilot's spawn shield run out, as it does a few seconds after they join, and sends a
   * boulder drifting along the Town Square's ring straight at them. Returns the frames it takes
   * to stand where they are now.
   */
  driftRockThrough(pilotId: string): number;
  /** Puts ore in a pilot's hold, as collecting it does, and lets their spawn shield run out. */
  load(pilotId: string, ore: number): void;
  /** The ore in a pilot's hold. */
  hold(pilotId: string): number;
  /** Stands a pilot's ship at `position`, still parked if it was. */
  place(pilotId: string, position: Position): void;
  /** Gives a pilot these tools, as taking their equipment drops does. */
  salvage(pilotId: string, ...tools: EquipmentId[]): void;
  /** Clears the sky the pilots see but for one still boulder at each of these places. */
  leaveBouldersAt(...places: Position[]): void;
  /** Puts ore in the Town Square furnace's stock, as a rock delivered there does. */
  stockTownFurnace(): void;
  /** Clears the sky but for one still rubble rock dead ahead of a pilot, close enough to shoot. */
  leaveRubbleAhead(pilotId: string): void;
  /** The rocks the scenario left that still stand. */
  rocksLeft(): string[];
  /** Runs a pilot's recharge out, as waiting for it does. */
  recharge(pilotId: string): void;
  /** Mounts a module on a docked or just launched pilot's ship, as the hangar does. */
  refit(pilotId: string, module: ShipModuleId): void;
  /** Waits until the server has seen every page's sockets close. */
  pagesGone(): Promise<void>;
  /**
   * Stops the server as a deploy does, every page's connection with it, and starts the next one at
   * the same address. Only a game on a saved world (`serveSavedGame`) comes back to it.
   */
  restart(): Promise<void>;
  close(): Promise<void>;
}

/**
 * The same game on a saved world whose crew campaign is on (`saveCrewWorld`): a wrecked pilot is
 * downed and can be rescued, where a world without it kills them outright.
 */
export function serveCrewGame(): Promise<GameServer> {
  return serveSavedGame(saveCrewWorld);
}

/** The same game on a world saved to a file, which outlives its server; `prepare` saves it first. */
export async function serveSavedGame(
  prepare: (worldPath: string) => void = () => {}
): Promise<GameServer> {
  const directory = await mkdtemp(path.join(tmpdir(), 'georoids-world-'));
  const discard = () => rm(directory, { recursive: true, force: true });
  try {
    const worldPath = path.join(directory, 'world.sqlite');
    prepare(worldPath);
    const game = await serveGame(worldPath);
    return {
      ...game,
      close: async () => {
        await game.close();
        await discard();
      },
    };
  } catch (error) {
    await discard();
    throw error;
  }
}

export async function serveGame(worldPath = ':memory:'): Promise<GameServer> {
  await access(path.join(DIST, 'index.html')).catch((cause: unknown) => {
    throw new Error('dist/ has no built client; run npm run build first', { cause });
  });
  const serve = (port: number) =>
    createServerInstance({
      port,
      nodeEnv: 'test',
      worldPath,
      loop: 'manual',
      seed: BROWSER_WORLD_SEED,
      serveClientFrom: DIST,
      debugReports: false,
    });
  let server = serve(0);
  const port = await server.listening;
  const origin = `http://127.0.0.1:${port}`;
  let boulders = 0;
  // Counts what each held page's game sockets carried on the server's side, keyed by the tag the
  // page's sockets name (`heldPage` in browser.ts). Prepended, so it wraps a socket's `send`
  // before the server's own connection handler sends it anything.
  const wires = new Map<string, { read: number; sent: number }>();
  const wireOf = (tag: string) => {
    const counts = wires.get(tag) ?? { read: 0, sent: 0 };
    wires.set(tag, counts);
    return counts;
  };
  const countWires = () =>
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
  countWires();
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
      }, HANG_GUARD_MS);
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
    wreck(pilotId) {
      server.gameEngine.updatePlayer(pilotId, { spawnProtectionTimer: 0 });
      if (!server.gameEngine.shipDamage.apply(pilotId, 'asteroid', HULL_BREAKING_BLOW).applied) {
        throw new Error(`${pilotId} took no damage`);
      }
    },
    driftRockThrough(pilotId) {
      const pilot = server.gameEngine.getPlayer(pilotId);
      if (!pilot) {
        throw new Error(`No pilot ${pilotId} to send a rock at`);
      }
      server.gameEngine.updatePlayer(pilotId, { spawnProtectionTimer: 0 });
      const { x, y } = pilot.position;
      const out = Math.hypot(x, y);
      // Across the line to the hearth, so nothing in the square stands in its way.
      const along = { x: -y / out, y: x / out };
      const { away, size, speed } = DRIFTING_ROCK;
      server.gameEngine.asteroidLifecycle.insert(
        rock(
          'drifting-boulder',
          'metal',
          size,
          { x: x - along.x * away, y: y - along.y * away },
          { x: along.x * speed, y: along.y * speed }
        )
      );
      return Math.ceil(away / speed);
    },
    load(pilotId, ore) {
      server.gameEngine.updatePlayer(pilotId, { cargo: ore, spawnProtectionTimer: 0 });
    },
    hold(pilotId) {
      const pilot = server.gameEngine.getPlayer(pilotId);
      if (!pilot) {
        throw new Error(`No pilot ${pilotId} to look into`);
      }
      return pilot.cargo;
    },
    place(pilotId, position) {
      const { playerMotion } = server.gameEngine;
      if (
        !playerMotion.placeActorForTesting(pilotId, position, server.gameEngine.getServerTime())
      ) {
        throw new Error(`No pilot ${pilotId} to place`);
      }
    },
    salvage(pilotId, ...tools) {
      server.gameEngine.updatePlayer(pilotId, { equipment: tools });
    },
    leaveBouldersAt(...places) {
      clearTheSky(server.gameEngine);
      for (const place of places) {
        // A new rock each time, as the world never gives one's name to another.
        boulders += 1;
        server.gameEngine.asteroidLifecycle.insert(
          rock(`boulder-${boulders}`, 'metal', BOULDER_SIZE, place)
        );
      }
    },
    stockTownFurnace() {
      server.gameEngine.supplyRestoration.recordDelivery(
        rock('delivered', 'metal', BOULDER_SIZE, TOWN_HEARTH.position),
        TOWN_HEARTH.id,
        []
      );
    },
    leaveRubbleAhead(pilotId) {
      const pilot = server.gameEngine.getPlayer(pilotId);
      if (!pilot) {
        throw new Error(`No pilot ${pilotId} to leave a rock ahead of`);
      }
      clearTheSky(server.gameEngine);
      const { angle, position } = pilot;
      server.gameEngine.asteroidLifecycle.insert(
        rock('rubble-ahead', 'rubble', BOULDER_SIZE, {
          x: position.x + Math.cos(angle) * RUBBLE_AHEAD,
          y: position.y - Math.sin(angle) * RUBBLE_AHEAD,
        })
      );
    },
    rocksLeft: () =>
      server.gameEngine.asteroidManager
        .getAllAsteroids()
        .map(({ id }) => id)
        .filter((id) => id === 'rubble-ahead'),
    recharge(pilotId) {
      server.gameEngine.updatePlayer(pilotId, { abilityCooldownFrames: 0 });
    },
    refit(pilotId, module) {
      const pilot = server.gameEngine.getPlayer(pilotId);
      const refused = pilot
        ? server.gameEngine.refit(pilotId, withModule(pilot.loadout, module))
        : `No pilot ${pilotId}`;
      if (refused !== undefined) {
        throw new Error(refused);
      }
    },
    async pagesGone() {
      let hung = false;
      const ceiling = setTimeout(() => {
        hung = true;
      }, HANG_GUARD_MS);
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
    async restart() {
      await server.close();
      server = serve(port);
      countWires();
      await server.listening;
    },
    close: () => server.close(),
  };
}
