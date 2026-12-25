import { PALETTE } from '../constants';
import type { Player } from '../entities/player/Player';
import { hexToRgb, type Rgb } from './scene/shading';
import { PILOT_MARKS } from './scene/shipLight';

/**
 * Partner callsign colors, in the order partners take them. The first is the canon teammate sky
 * blue, so the two-pilot game the art canon describes looks exactly as written; a third and
 * fourth pilot take pink, lime and periwinkle, hues no mineral, danger, health or satellite mark
 * uses, so every partner on one screen reads apart from every other at a glance.
 */
const PARTNER_CALLSIGNS = ['#7DD3FC', '#F9A8D4', '#BEF264', '#A5B4FC'] as const;

/** The same hues at full strength, for marks a few pixels wide, where the pale ones wash out. */
const VIVID_CALLSIGNS: Readonly<Record<string, string>> = {
  '#7DD3FC': '#38BDF8',
  '#F9A8D4': '#FF6FC0',
  '#BEF264': '#A3E635',
  '#A5B4FC': '#818CF8',
};

/** A callsign color as a small mark wears it; any other color is returned as it is. */
export function vividCallsign(color: string): string {
  return VIVID_CALLSIGNS[color] ?? color;
}

/** The callsign colors in words, for the screen-reader crew readout. */
const CALLSIGN_NAMES: Readonly<Record<string, string>> = {
  [PALETTE.LOCAL]: 'teal',
  '#7DD3FC': 'sky blue',
  '#F9A8D4': 'pink',
  '#BEF264': 'lime',
  '#A5B4FC': 'periwinkle',
};

/**
 * Each pilot's identity color on this screen, read once a frame. The local pilot is always teal;
 * partners (human pilots, not AI workers) take the callsign palette in join order. A color belongs
 * to its pilot for the whole session: nobody else's color moves when a pilot leaves, and one who
 * comes back under the same name gets theirs back. Each color goes with a wing marking of its own,
 * so two pilots tell apart by shape as well. One color carries a pilot through their hull's
 * livery and engine trail, world nameplate and hull arc, roster row, radar arrow and screen-edge
 * beacon.
 */
class CrewCallsigns {
  private readonly hex = new Map<string, string>();
  private readonly rgb = new Map<string, Rgb>();
  /** Palette slots by pilot id, and by name for a pilot who rejoins under a new id. */
  private readonly slots = new Map<string, number>();
  private readonly slotByName = new Map<string, number>();
  private readonly present: Player[] = [];

  update(localId: string, players: readonly Player[]): void {
    if (!this.hex.has(localId)) {
      this.hex.set(localId, PALETTE.LOCAL);
      this.rgb.set(localId, hexToRgb(PALETTE.LOCAL));
    }
    const { present } = this;
    present.length = 0;
    let newcomer = false;
    for (const player of players) {
      if (player.id !== localId && player.botRole === undefined) {
        present.push(player);
        newcomer ||= !this.slots.has(player.id);
      }
    }
    if (!newcomer) {
      return;
    }
    present.sort((a, b) => joinOrder(a.id, b.id));
    for (const player of present) {
      if (this.slots.has(player.id)) {
        continue;
      }
      const slot = this.freeSlot(player.name);
      this.slots.set(player.id, slot);
      this.slotByName.set(player.name, slot);
      const color = PARTNER_CALLSIGNS[slot] ?? PARTNER_CALLSIGNS[0];
      this.hex.set(player.id, color);
      this.rgb.set(player.id, hexToRgb(color));
    }
  }

  /**
   * The slot a newcomer takes: their own from earlier in the session, else the first no pilot has
   * worn, else the first no present pilot is wearing. A crew larger than the palette shares.
   */
  private freeSlot(name: string): number {
    const worn = new Set<number>();
    for (const player of this.present) {
      const slot = this.slots.get(player.id);
      if (slot !== undefined) {
        worn.add(slot);
      }
    }
    const own = this.slotByName.get(name);
    if (own !== undefined && !worn.has(own)) {
      return own;
    }
    const reserved = new Set(this.slotByName.values());
    const palette = PARTNER_CALLSIGNS.map((_, slot) => slot);
    return (
      palette.find((slot) => !(worn.has(slot) || reserved.has(slot))) ??
      palette.find((slot) => !worn.has(slot)) ??
      this.present.length % PARTNER_CALLSIGNS.length
    );
  }

  /** The pilot's callsign color, or `fallback` for a hull that is not crew (an AI worker). */
  colorOf(id: string, fallback: string): string {
    return this.hex.get(id) ?? fallback;
  }

  /** The pilot's callsign color in words, such as `pink`, or null for a hull that is not crew. */
  nameOf(id: string): string | null {
    const hex = this.hex.get(id);
    return hex === undefined ? null : (CALLSIGN_NAMES[hex] ?? null);
  }

  /** The pilot's wing marking (`PILOT_MARKS`), or -1 for a hull that is not crew. */
  markOf(id: string): number {
    const slot = this.slots.get(id);
    if (slot !== undefined) {
      return 1 + (slot % (PILOT_MARKS.count - 1));
    }
    return this.hex.has(id) ? 0 : -1;
  }

  /** The callsign as 0..1 channels for the lit scene, or null for a hull that is not crew. */
  rgbOf(id: string): Readonly<Rgb> | null {
    return this.rgb.get(id) ?? null;
  }

  reset(): void {
    this.hex.clear();
    this.rgb.clear();
    this.slots.clear();
    this.slotByName.clear();
  }
}

/** Server ids carry a join counter (`pilot-7`); compare it numerically so pilot-10 follows pilot-9. */
function joinOrder(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

export const crewCallsigns = new CrewCallsigns();
