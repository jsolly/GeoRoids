import type { AsteroidMaterial, LootData, Position } from '../../../shared-types';

interface LootBlast {
  position: Position;
  radius: number;
  /** The mineral of the pickup that blew, when it had one. */
  mineral: AsteroidMaterial | undefined;
}

/** Client snapshot of server-authoritative loot. */
export class LootField {
  private static instance: LootField;
  private loot: LootData[] = [];
  private blast: (LootBlast & { until: number }) | null = null;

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
  explode(lootId: string, position: Position, radius: number, durationMs = 220): void {
    const mineral = this.loot.find((drop) => drop.id === lootId)?.mineral;
    this.remove(lootId);
    this.blast = {
      position: { x: position.x, y: position.y },
      radius,
      mineral,
      until: performance.now() + durationMs,
    };
  }

  getBlast(): LootBlast | null {
    if (!this.blast) {
      return null;
    }
    if (performance.now() > this.blast.until) {
      this.blast = null;
      return null;
    }
    return this.blast;
  }

  clear(): void {
    this.loot = [];
    this.blast = null;
  }
}
