import {
  FRAGMENT,
  fragmentCount,
  fragmentRow,
  fragmentSizeAt,
} from '../../shared/physics/fragments';
import { sectorAt } from '../../shared/world';
import type { AsteroidData } from '../../shared-types';

/**
 * The live break fragments: transient rock rows the manager holds beside the
 * deposits, tracked here so the frame reaches them without walking the belt.
 * The set is bounded by `FRAGMENT.WORLD_CAP` and pruned as rows leave, so its
 * per-frame walk and each break's sector count stay small however busy the
 * belt is. Fragments are named by this owner's own counter (`fragment-N`), like
 * every short-lived entity: none is ever saved, so a restart starts again at 1.
 */
export class RockFragments {
  private readonly live = new Map<string, AsteroidData>();
  private named = 0;
  /** Rows expiring this frame, gathered before any is removed. */
  private readonly expired: AsteroidData[] = [];

  /** `frame` reads the world's current simulation tick. */
  constructor(private readonly frame: () => number) {}

  /**
   * The fragments a break of `parent` throws, within the caps: the parent's
   * sector holds at most `FRAGMENT.SECTOR_CAP` live fragments and the world
   * `FRAGMENT.WORLD_CAP`, so a burst of breaks throws fewer pieces, then none,
   * and its dust and sparks stay the browser's. A fragment never breaks into
   * more. The caller adds the rows to the belt.
   */
  spawn(parent: AsteroidData): AsteroidData[] {
    if (parent.fragment) {
      return [];
    }
    const wanted = fragmentCount(parent.size);
    if (wanted === 0) {
      return [];
    }
    const sector = sectorAt(parent.position).id;
    let inSector = 0;
    for (const fragment of this.live.values()) {
      if (sectorAt(fragment.position).id === sector) {
        inSector++;
      }
    }
    const allowed = Math.min(
      wanted,
      FRAGMENT.SECTOR_CAP - inSector,
      FRAGMENT.WORLD_CAP - this.live.size
    );
    const expiresAt = this.frame() + FRAGMENT.LIFETIME_FRAMES;
    const rows: AsteroidData[] = [];
    for (let index = 0; index < allowed; index++) {
      const row = fragmentRow(parent, index, wanted, `fragment-${++this.named}`, expiresAt);
      this.live.set(row.id, row);
      rows.push(row);
    }
    return rows;
  }

  /** A fragment left the belt, by expiry, a laser, a ram or its sector sleeping. */
  forget(id: string): void {
    this.live.delete(id);
  }

  /**
   * One frame of the fragments' own lifetimes: each one in its last frames
   * shrinks (`fragmentSizeAt`), and `resize` re-files it; each one whose time is
   * up goes to `expire`, which removes it from the belt. Visits only the live
   * fragments.
   */
  advance(resize: (rock: AsteroidData) => void, expire: (rock: AsteroidData) => void): void {
    if (this.live.size === 0) {
      return;
    }
    const frame = this.frame();
    for (const rock of this.live.values()) {
      const fragment = rock.fragment;
      if (!fragment) {
        throw new Error(`Live fragment ${rock.id} lost its fragment marker`);
      }
      if (frame >= fragment.expiresAt) {
        this.expired.push(rock);
        continue;
      }
      const size = fragmentSizeAt(fragment, frame);
      if (size !== rock.size) {
        rock.size = size;
        resize(rock);
      }
    }
    for (const rock of this.expired) {
      expire(rock);
    }
    this.expired.length = 0;
  }

  /** A new world: no fragments, named from 1 again. */
  clear(): void {
    this.live.clear();
    this.named = 0;
  }
}
