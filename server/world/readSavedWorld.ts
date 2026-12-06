import { logger } from '../../setup/serverLogger';
import { WORLD } from '../../shared/world';
import type { LoadedWorld, WorldPersistence } from './worldPersistence';

/**
 * Read the saved world exactly once, at startup, before the loop starts.
 * A world saved under a different `WORLD.generation` is wiped and the
 * server starts a fresh expedition, so callers restore nothing from it.
 */
export function readSavedWorld(persistence: WorldPersistence | undefined): LoadedWorld | undefined {
  const loaded = persistence?.load();
  const saved = loaded?.world;
  if (persistence && saved && saved.generation !== WORLD.generation) {
    logger.warn('WORLD', 'Saved world generation does not match; resetting world', {
      savedGeneration: saved.generation,
      currentGeneration: WORLD.generation,
    });
    persistence.reset();
    return undefined;
  }
  return loaded;
}
