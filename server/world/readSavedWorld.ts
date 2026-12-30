import { logger } from '../../setup/serverLogger';
import { WORLD } from '../../shared/world';
import type { LoadedWorld, WorldPersistence } from './worldPersistence';

/**
 * Read the saved world exactly once, at startup, before the loop starts.
 * Opening the store already erased a world saved under a different
 * `WORLD.generation`, before validating any of its rows, so a reset world
 * arrives here empty and the server starts a fresh expedition.
 */
export function readSavedWorld(persistence: WorldPersistence | undefined): LoadedWorld | undefined {
  const loaded = persistence?.load();
  if (loaded?.discarded) {
    logger.warn('WORLD', 'Saved world generation does not match; reset world', {
      savedGeneration: loaded.discarded.generation,
      currentGeneration: WORLD.generation,
    });
    return undefined;
  }
  return loaded;
}
