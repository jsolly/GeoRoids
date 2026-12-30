import { DatabaseSync } from 'node:sqlite';
import { legacyWorldDigest, migrateCooperativeWorld } from '../../server/world/cooperativeSchema';
import { WorldStore } from '../../server/world/WorldStore';

/**
 * Saves a fresh world at `worldPath` whose crew campaign an operator has turned on
 * (`scripts/migrate-cooperative-world.ts`), as production's is: it has world hazards, and a
 * wrecked pilot is downed and can be rescued.
 */
export function saveCrewWorld(worldPath: string): void {
  new WorldStore(worldPath).close();
  const db = new DatabaseSync(worldPath);
  try {
    migrateCooperativeWorld(db, legacyWorldDigest(db));
    db.exec('UPDATE cooperative_schema SET activated=1 WHERE version=1');
  } finally {
    db.close();
  }
}
