import type { Browser } from 'playwright';
import { it as vitestIt } from 'vitest';
import { launchLoopbackBrowser } from './browser';
import { type GameServer, serveCrewGame, serveGame, serveSavedGame } from './game-server';

// The fixtures scenarios share. `game` is the built client and the authoritative server on one
// loopback origin, started fresh for each test and closed after it, so every test plays in a new
// world from the same seed whatever ran before it; `replayGame` is a second such world, started
// only for a test that names it, to play the same inputs again and compare. `crewGame` is that game
// with the crew campaign on, so a wrecked pilot is downed and can be rescued, and
// `savedGame` is `game` on a world saved to a file, which a scenario can restart. `browser` is one
// loopback-only Chromium, started at its first use in a test file and closed after that file's
// last test; each test opens its own browser context. The server holds one world per process, so
// each test file runs in its own worker.

export const it = vitestIt
  .extend(
    'game',
    { scope: 'test' },
    // biome-ignore lint/correctness/noEmptyPattern: Vitest reads a fixture's dependencies from this pattern; the game has none.
    async ({}, { onCleanup }): Promise<GameServer> => {
      const game = await serveGame();
      onCleanup(() => game.close());
      return game;
    }
  )
  .extend(
    'replayGame',
    { scope: 'test' },
    // biome-ignore lint/correctness/noEmptyPattern: Vitest reads a fixture's dependencies from this pattern; the game has none.
    async ({}, { onCleanup }): Promise<GameServer> => {
      const game = await serveGame();
      onCleanup(() => game.close());
      return game;
    }
  )
  .extend(
    'crewGame',
    { scope: 'test' },
    // biome-ignore lint/correctness/noEmptyPattern: Vitest reads a fixture's dependencies from this pattern; the game has none.
    async ({}, { onCleanup }): Promise<GameServer> => {
      const game = await serveCrewGame();
      onCleanup(() => game.close());
      return game;
    }
  )
  .extend(
    'savedGame',
    { scope: 'test' },
    // biome-ignore lint/correctness/noEmptyPattern: Vitest reads a fixture's dependencies from this pattern; the game has none.
    async ({}, { onCleanup }): Promise<GameServer> => {
      const game = await serveSavedGame();
      onCleanup(() => game.close());
      return game;
    }
  )
  .extend(
    'browser',
    { scope: 'file' },
    // biome-ignore lint/correctness/noEmptyPattern: Vitest reads a fixture's dependencies from this pattern; the browser has none.
    async ({}, { onCleanup }): Promise<Browser> => {
      const browser = await launchLoopbackBrowser();
      onCleanup(() => browser.close());
      return browser;
    }
  );
