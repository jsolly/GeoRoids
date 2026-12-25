import { playCue } from '../../audio/soundEngine';
import { hexToRgba } from '../../utils/colorUtils';
import { vividCallsign } from '../crewCallsigns';
import { crewLosses } from '../crewLosses';
import { HULL_CRITICAL } from '../localHit';
import type { HudLabels } from './hudLabels';
import type { HudLayout } from './hudLayout';
import { HULL_WORN, type HudModel } from './hudModel';
import { HUD_INK, valueFont } from './hudStyle';

/** The hull's own strike is across the screen, held and gone; a crewmate's stays to read a name. */
const LASTS_MS = { hull: 860, crew: 1700 } as const;
/** The band wipes in over this long, and the words land on it just after. */
const WIPE_MS = 90;
const SLAM_AT_MS = 45;
const SLAM_MS = 120;
/** The last stretch, in which the band closes and the hull's words fly to the panel. */
const LEAVE_MS = 200;
/** Where the band's middle may stand, in shares of the screen's height: the first clear of every ship. */
const LEVELS = [0.27, 0.35, 0.2] as const;
/** Where the words' middle may stand along the band: aside, when a ship is on the middle of it. */
const PLACES = [0.5, 0.36, 0.64, 0.27, 0.73] as const;
/** Half a ship on the screen and the way it drifts while a band is up, in HUD units. */
const SHIP_HALF = 84;
/** The words begin to give way to a ship this far from the band. */
const COMING_IN = 124;
const BAND_INK = '#B00C28';

/** The band's height and its words' size. */
const LOOK = {
  hull: { desktop: { band: 92, px: 66 }, phone: { band: 52, px: 38 } },
  crew: { desktop: { band: 46, px: 29 }, phone: { band: 34, px: 20 } },
} as const;

interface Strike {
  kind: 'hull' | 'crew';
  since: number;
  /** The crewmate it is about, in their own color. */
  name: string;
  ink: string;
  /** Where its words stand, and its band behind them: chosen on its first frame and kept. */
  at: { x: number; y: number } | null;
  /** The side its words give way to once a ship comes in on them, kept so they never cross it. */
  side: -1 | 1 | null;
}

interface StrikeWord {
  text: string;
  ink: string;
}

/** The words as they stand: their middle, their width at `size`, and how far they shrink to fit. */
interface StrikeLine {
  words: readonly StrikeWord[];
  x: number;
  y: number;
  wide: number;
  fit: number;
  size: number;
}

/** The space between two words, in shares of their size. */
const WORD_GAP = 0.32;

/**
 * The HUD's two loudest calls, each made once as it happens: your own hull turning critical, struck
 * across the whole upper third for under a second before the warning goes back to its corner, and a
 * crewmate destroyed, on a smaller band with their name. One hull strike stands for the whole scare:
 * there is no second until the hull has recovered. The hull's always takes the place of a crewmate's.
 * It lies under the marks of a coming blow and holds no ground of its own under the ship.
 */
export class HudStrike {
  private strike: Strike | null = null;
  /** Whether the hull has been sound since the last strike. */
  private armed = false;

  observe(model: HudModel, now: number): void {
    const { pilot } = model;
    const hull = pilot.health / pilot.maxHealth;
    if (!pilot.alive || hull >= HULL_WORN) {
      this.armed = true;
    } else if (hull < HULL_CRITICAL && this.armed) {
      // The blow's own frame sounds the hull alarm (`playHullDamage`), so the two land together.
      this.armed = false;
      this.strike = {
        kind: 'hull',
        since: now,
        name: '',
        ink: HUD_INK.danger,
        at: null,
        side: null,
      };
    }
    if (this.strike !== null && now - this.strike.since >= LASTS_MS[this.strike.kind]) {
      this.strike = null;
    }
    const lost = crewLosses.fresh(now);
    if (lost !== undefined) {
      playCue('hud-partner-down');
      if (this.strike?.kind !== 'hull') {
        const color = model.crew.find((member) => member.id === lost.id)?.color;
        this.strike = {
          kind: 'crew',
          since: now,
          name: lost.name,
          ink: vividCallsign(color ?? HUD_INK.teammate),
          at: null,
          side: null,
        };
      }
    }
  }

  draw(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    layout: HudLayout,
    viewport: { width: number; height: number },
    /** Where the hull's figure stands on the pilot panel. */
    corner: { x: number; y: number },
    /** Every crewmate and called danger on the screen: the band stands clear of them, or parts round them. */
    bodies: readonly { x: number; y: number }[],
    /** Off with the Motion switch or the system's reduced motion: it only lights and fades. */
    moves: boolean,
    now: number
  ): void {
    const { strike } = this;
    if (strike === null) {
      return;
    }
    const age = now - strike.since;
    const { band, px } = LOOK[strike.kind][layout.compact ? 'phone' : 'desktop'];
    const under = layout.compact ? layout.topClusterBottom + 8 + band / 2 : 0;
    const words = strikeWords(strike);
    ctx.font = valueFont(px, 900);
    const wide = wordsWidth(ctx, words, px);
    const fit = Math.min(1, (viewport.width - 28) / wide);
    const half = (wide * fit) / 2;
    strike.at ??= clearPlace(
      PLACES.flatMap((place) =>
        LEVELS.map((level) => ({
          x: Math.max(half + 14, Math.min(viewport.width - half - 14, viewport.width * place)),
          y: Math.max(under, viewport.height * level),
        }))
      ),
      bodies,
      half,
      band / 2
    );
    const { y } = strike.at;
    const gap = layout.compact ? 34 : 44;
    const x = giveWay(strike, strike.at, bodies, half, band / 2, gap, viewport.width);
    const line = { words, x, y, wide, fit, size: px };
    const leaving = Math.max(0, (age - (LASTS_MS[strike.kind] - LEAVE_MS)) / LEAVE_MS);
    labels.reserve(viewport.width / 2, y, viewport.width, band);
    ctx.save();
    this.part(ctx, bodies, viewport, y, gap, band);
    if (moves) {
      const wiped = Math.min(1, age / WIPE_MS);
      this.band(ctx, strike, viewport.width, y, band * (1 - leaving ** 2), wiped, 1 - leaving, age);
      this.words(ctx, strike.kind, line, corner, age, leaving);
    } else {
      ctx.globalAlpha = Math.min(1, age / WIPE_MS) * (1 - leaving);
      this.band(ctx, strike, viewport.width, y, band, 1, 1, 0);
      this.words(ctx, strike.kind, line, null, Number.POSITIVE_INFINITY, 0);
    }
    ctx.restore();
  }

  /** Leave a round gap in the band for each body that has flown into it, so it never hides one. */
  private part(
    ctx: CanvasRenderingContext2D,
    bodies: readonly { x: number; y: number }[],
    viewport: { width: number; height: number },
    level: number,
    radius: number,
    band: number
  ): void {
    for (const { x, y } of bodies) {
      if (Math.abs(y - level) < radius + band / 2) {
        ctx.beginPath();
        ctx.rect(0, 0, viewport.width, viewport.height);
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.clip('evenodd');
      }
    }
  }

  /** A red band between two hot lines, cut on the slant, its ends out past the screen or faded. */
  private band(
    ctx: CanvasRenderingContext2D,
    { kind }: Strike,
    width: number,
    y: number,
    height: number,
    wiped: number,
    alpha: number,
    age: number
  ): void {
    if (height < 1) {
      return;
    }
    const top = y - height / 2;
    const slant = height * 0.5;
    const head = (width + slant * 2) * wiped - slant;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.beginPath();
    ctx.moveTo(-slant, top);
    ctx.lineTo(head + slant, top);
    ctx.lineTo(head, top + height);
    ctx.lineTo(-slant, top + height);
    ctx.closePath();
    ctx.clip();
    // Solid behind the words and thinner toward the sides, so what flies there still shows.
    const fill = ctx.createLinearGradient(0, 0, width, 0);
    const [middle, ends] = kind === 'hull' ? [0.9, 0.55] : [0.86, 0];
    fill.addColorStop(0, hexToRgba(BAND_INK, ends));
    fill.addColorStop(0.22, hexToRgba(BAND_INK, kind === 'hull' ? 0.8 : middle * 0.7));
    fill.addColorStop(0.5, hexToRgba(BAND_INK, middle));
    fill.addColorStop(0.78, hexToRgba(BAND_INK, kind === 'hull' ? 0.8 : middle * 0.7));
    fill.addColorStop(1, hexToRgba(BAND_INK, ends));
    ctx.fillStyle = fill;
    ctx.fillRect(0, top, width, height);
    if (kind === 'hull') {
      // Hazard slashes run outward along both sides.
      const step = height * 0.62;
      const run = ((age / 420) % 1) * step;
      ctx.fillStyle = 'rgba(20, 0, 6, 0.42)';
      ctx.beginPath();
      for (const side of [-1, 1]) {
        for (let from = width * 0.42 + run; from < width / 2 + slant * 2; from += step) {
          const x = width / 2 + side * from;
          ctx.moveTo(x + slant / 2, top);
          ctx.lineTo(x + slant / 2 + step * 0.46, top);
          ctx.lineTo(x - slant / 2 + step * 0.46, top + height);
          ctx.lineTo(x - slant / 2, top + height);
          ctx.closePath();
        }
      }
      ctx.fill();
    }
    const edge = ctx.createLinearGradient(0, 0, width, 0);
    edge.addColorStop(0, `rgba(255, 214, 220, ${kind === 'hull' ? 0.7 : 0})`);
    edge.addColorStop(0.5, 'rgba(255, 244, 245, 1)');
    edge.addColorStop(1, `rgba(255, 214, 220, ${kind === 'hull' ? 0.7 : 0})`);
    ctx.fillStyle = edge;
    const line = kind === 'hull' ? 3 : 2;
    ctx.fillRect(0, top, width, line);
    ctx.fillRect(0, top + height - line, width, line);
    ctx.restore();
  }

  private words(
    ctx: CanvasRenderingContext2D,
    kind: Strike['kind'],
    { words, x, y, wide, fit, size }: StrikeLine,
    corner: { x: number; y: number } | null,
    age: number,
    leaving: number
  ): void {
    const landed = Math.max(0, Math.min(1, (age - SLAM_AT_MS) / SLAM_MS));
    if (landed <= 0) {
      return;
    }
    // The hull's words end in the corner that keeps the warning; a crewmate's just go.
    const flown = kind === 'hull' && corner !== null ? leaving ** 2 : 0;
    const scale = fit * (1 + 0.7 * (1 - landed) ** 2) * (1 - 0.72 * flown);
    ctx.save();
    ctx.font = valueFont(size, 900);
    ctx.globalAlpha *= landed * (1 - (flown > 0 ? leaving ** 4 : leaving));
    ctx.translate(x + ((corner?.x ?? x) - x) * flown, y + ((corner?.y ?? y) - y) * flown);
    ctx.scale(scale, scale);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.16;
    ctx.strokeStyle = 'rgba(20, 0, 6, 0.85)';
    let left = -wide / 2;
    for (const word of words) {
      ctx.strokeText(word.text, left, size * 0.04);
      ctx.fillStyle = word.ink;
      ctx.fillText(word.text, left, size * 0.04);
      left += ctx.measureText(word.text).width + size * WORD_GAP;
    }
    ctx.restore();
  }

  reset(): void {
    this.strike = null;
    this.armed = false;
  }
}

/**
 * Where the words' middle stands with a ship coming in on them: they slide out of the `gap` the band
 * leaves for it, as far as it has come, so they are clear by the time the gap opens.
 */
function giveWay(
  strike: Strike,
  from: { x: number; y: number },
  bodies: readonly { x: number; y: number }[],
  half: number,
  tall: number,
  gap: number,
  width: number
): number {
  let slid = from.x;
  for (const body of bodies) {
    const reach = half + gap + 8;
    const off = from.x - body.x;
    const near = Math.abs(body.y - from.y) - tall;
    if (Math.abs(off) >= reach || near >= COMING_IN) {
      continue;
    }
    const fits = (side: number) =>
      side > 0 ? body.x + reach + half < width : body.x - reach - half > 0;
    const closer = off < 0 ? -1 : 1;
    strike.side ??= fits(closer) || !fits(-closer) ? closer : closer === 1 ? -1 : 1;
    const come = Math.min(1, (COMING_IN - near) / (COMING_IN - gap));
    const clear = body.x + strike.side * reach;
    const x = from.x + (clear - from.x) * come * come * (3 - 2 * come);
    slid = strike.side > 0 ? Math.max(slid, x) : Math.min(slid, x);
  }
  return Math.max(half + 14, Math.min(width - half - 14, slid));
}

function strikeWords({ kind, name, ink }: Strike): StrikeWord[] {
  return kind === 'hull'
    ? [{ text: 'HULL CRITICAL', ink: '#FFFFFF' }]
    : [
        { text: name.toUpperCase(), ink },
        { text: 'DESTROYED', ink: '#FFFFFF' },
      ];
}

/** How wide the words stand in the font already set on `ctx`. */
function wordsWidth(
  ctx: CanvasRenderingContext2D,
  words: readonly StrikeWord[],
  size: number
): number {
  return words.reduce(
    (sum, { text }) => sum + ctx.measureText(text).width,
    size * WORD_GAP * (words.length - 1)
  );
}

/**
 * The first of `places` whose words, `half` wide and `tall` high from their middle, leave every body
 * its room, else the one that leaves the nearest body the most: a gap in the band never cuts a name.
 */
function clearPlace(
  places: readonly { x: number; y: number }[],
  bodies: readonly { x: number; y: number }[],
  half: number,
  tall: number
): { x: number; y: number } {
  const room = (place: { x: number; y: number }) =>
    Math.min(
      SHIP_HALF,
      ...bodies.map(({ x, y }) =>
        Math.hypot(
          Math.max(0, Math.abs(x - place.x) - half),
          Math.max(0, Math.abs(y - place.y) - tall)
        )
      )
    );
  return places.reduce((best, place) => (room(place) > room(best) ? place : best));
}
