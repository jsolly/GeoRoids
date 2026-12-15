import type { Browser } from 'playwright';
import { it as vitestIt } from 'vitest';
import { launchLoopbackBrowser } from './browser';
import { type GameServer, serveGame } from './game-server';

// The fixtures scenarios share. `game` is the built client and the authoritative server on one
// loopback origin; `browser` is one loopback-only Chromium. Each starts at its first use in a test
// file and closes after that file's last test. The server holds one world per process, so each
// test file runs in its own worker.

export const it = vitestIt
  .extend(
    'game',
    { scope: 'file' },
    // biome-ignore lint/correctness/noEmptyPattern: Vitest reads a fixture's dependencies from this pattern; the game has none.
    async ({}, { onCleanup }): Promise<GameServer> => {
      const game = await serveGame();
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
