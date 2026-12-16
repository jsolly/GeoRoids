import { PALETTE } from '../constants';
import type { Player } from '../entities/player/Player';
import { hexToRgb, type Rgb } from './scene/shading';

/**
 * Partner callsign colors, in the order partners take them. The first is the canon teammate sky
 * blue, so the two-pilot game the art canon describes looks exactly as written; a third and
 * fourth pilot take pink, lime and periwinkle, hues no mineral, danger, health or satellite mark
 * uses, so every partner on one screen reads apart from every other at a glance.
 */
const PARTNER_CALLSIGNS = ['#7DD3FC', '#F9A8D4', '#BEF264', '#A5B4FC'] as const;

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
 * partners (human pilots, not AI workers) take the callsign palette in join order, so the colors
 * stay put while the crew flies around. One color carries a pilot through their engine trail,
 * world nameplate and hull arc, roster row, radar chevron and screen-edge beacon.
 */
class CrewCallsigns {
  private readonly hex = new Map<string, string>();
  private readonly rgb = new Map<string, Rgb>();
  private signature = '';
  private readonly ids: string[] = [];

  update(localId: string, players: readonly Player[]): void {
    const ids = this.ids;
    ids.length = 0;
    for (const player of players) {
      if (player.id !== localId && player.botRole === undefined) {
        ids.push(player.id);
      }
    }
    ids.sort(joinOrder);
    let signature = localId;
    for (const id of ids) {
      signature += `|${id}`;
    }
    if (signature === this.signature) {
      return;
    }
    this.signature = signature;
    this.hex.clear();
    this.rgb.clear();
    this.hex.set(localId, PALETTE.LOCAL);
    this.rgb.set(localId, hexToRgb(PALETTE.LOCAL));
    ids.forEach((id, index) => {
      const color = PARTNER_CALLSIGNS[index % PARTNER_CALLSIGNS.length] ?? PARTNER_CALLSIGNS[0];
      this.hex.set(id, color);
      this.rgb.set(id, hexToRgb(color));
    });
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

  /** The callsign as 0..1 channels for the lit scene, or null for a hull that is not crew. */
  rgbOf(id: string): Readonly<Rgb> | null {
    return this.rgb.get(id) ?? null;
  }

  reset(): void {
    this.signature = '';
    this.hex.clear();
    this.rgb.clear();
  }
}

/** Server ids carry a join counter (`pilot-7`); compare it numerically so pilot-10 follows pilot-9. */
function joinOrder(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

export const crewCallsigns = new CrewCallsigns();
