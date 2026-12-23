import type { LootData, Position } from '../../../shared-types';

/** Client snapshot of server-authoritative loot. */
export class LootField {
  private static instance: LootField;
  private loot: LootData[] = [];
  private blast: { position: Position; radius: number; until: number; lasts: number } | null = null;

  static getInstance(): LootField {
    if (LootField.instance == null) {
      LootField.instance = new LootField();
    }
    return LootField.instance;
  }

  applySnapshot(loot: LootData[]): void {
    this.loot = loot.map((drop) => ({
      id: drop.id,
      position: { x: drop.position.x, y: drop.position.y },
      mass: drop.mass,
      radius: drop.radius,
      kind: drop.kind,
      ...(drop.salvage ? { salvage: drop.salvage } : {}),
      ...(drop.mineral ? { mineral: drop.mineral } : {}),
      ...(drop.points !== undefined ? { points: drop.points } : {}),
    }));
  }

  getAll(): LootData[] {
    return this.loot;
  }

  remove(lootId: string): void {
    this.loot = this.loot.filter((drop) => drop.id !== lootId);
  }

  noteBlast(position: Position, radius: number, durationMs = 280): void {
    this.blast = {
      position: { x: position.x, y: position.y },
      radius,
      until: performance.now() + durationMs,
      lasts: durationMs,
    };
  }

  /** The shot drop's blast while its shock front runs, `age` going 0 to 1. */
  getBlast(): { position: Position; radius: number; age: number } | null {
    if (!this.blast) {
      return null;
    }
    const { position, radius, until, lasts } = this.blast;
    const left = until - performance.now();
    if (left < 0) {
      this.blast = null;
      return null;
    }
    return { position, radius, age: 1 - left / lasts };
  }

  clear(): void {
    this.loot = [];
    this.blast = null;
  }
}
