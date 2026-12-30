/**
 * The kinds of entity whose names can outlive the process: rocks saved in their sectors, points
 * saved as loose loot, bots whose held cargo is saved as loose loot under the bot's name, and
 * pilots saved in the ledger.
 */
export const SAVED_ENTITY_KINDS = ['rock', 'points', 'bot', 'pilot'] as const;

type SavedEntityKind = (typeof SAVED_ENTITY_KINDS)[number];

/** The last number the world gave each kind; a kind it has never named is absent. */
export type SavedEntityIds = Partial<Record<SavedEntityKind, number>>;

/**
 * Names the world's saved kinds of entity from one counter per kind (`rock-17`, `points-4`,
 * `bot-2`, `pilot-3`), so a world started from the same seed and the same inputs names the same
 * entities on every run. The counters are saved in the economy row, the small row each checkpoint
 * rewrites when it changes, and continue from there after a restart, so no name is given twice
 * while anything saved may still carry it. Short-lived entities (lasers, probes, pickups, loot
 * shards) are named by their own manager's counter and start again with the process.
 */
export class WorldIds {
  private readonly last = new Map<SavedEntityKind, number>();
  /** Counts the names given; the checkpoint saves the counters when it moves. */
  private given = 0;

  constructor(saved: SavedEntityIds = {}) {
    for (const kind of SAVED_ENTITY_KINDS) {
      const value = saved[kind];
      if (value !== undefined) {
        this.last.set(kind, value);
      }
    }
  }

  /** The next name for `kind`. */
  next(kind: SavedEntityKind): string {
    const number = (this.last.get(kind) ?? 0) + 1;
    this.last.set(kind, number);
    this.given++;
    return `${kind}-${number}`;
  }

  /** How many names this world has given since it started; it only grows. */
  revision(): number {
    return this.given;
  }

  /** The counters as the world row saves them. */
  saved(): SavedEntityIds {
    return Object.fromEntries(this.last);
  }
}
