import type { AsteroidMaterial, LootData, Position } from '../../../shared-types';

interface LootBlast {
  position: Position;
  radius: number;
  /** The mineral of the pickup that blew, when it had one. */
  mineral: AsteroidMaterial | undefined;
  /** 0 to 1 as its shock front runs out. */
  age: number;
}

/** Client snapshot of server-authoritative loot. */
export class LootField {
  private static instance: LootField;
  private loot: LootData[] = [];
  private blast: (LootBlast & { until: number; lasts: number }) | null = null;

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

  /** A shot pickup blows: it leaves the field, and its blast keeps its mineral. */
  explode(lootId: string, position: Position, radius: number, durationMs = 280): void {
    const mineral = this.loot.find((drop) => drop.id === lootId)?.mineral;
    this.remove(lootId);
    this.blast = {
      position: { x: position.x, y: position.y },
      radius,
      mineral,
      age: 0,
      until: performance.now() + durationMs,
      lasts: durationMs,
    };
  }

  /** The shot drop's blast while its shock front runs: one object from its first frame to its last. */
  getBlast(): LootBlast | null {
    if (!this.blast) {
      return null;
    }
    const left = this.blast.until - performance.now();
    if (left < 0) {
      this.blast = null;
      return null;
    }
    this.blast.age = 1 - left / this.blast.lasts;
    return this.blast;
  }

  clear(): void {
    this.loot = [];
    this.blast = null;
  }
}
