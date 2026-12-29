import { playCue } from '../../audio/soundEngine';
import { hexToRgba } from '../../utils/colorUtils';
import { vividCallsign } from '../crewCallsigns';
import { crewLosses } from '../crewLosses';
import { HULL_CRITICAL } from '../localHit';
import { crackAt, drawWordRing, type RingSpan } from './contourRings';
import type { HudLabels } from './hudLabels';
import type { HudLayout } from './hudLayout';
import { HULL_WORN, type HudModel } from './hudModel';
import { HUD_INK, valueFont } from './hudStyle';

/** The hull's own strike is across the screen, held and gone; a crewmate's stays to read a name. */
const LASTS_MS = { hull: 860, crew: 1700 } as const;
/** The lines run out over this long, and the words land between them just after. */
const WIPE_MS = 90;
const SLAM_AT_MS = 45;
const SLAM_MS = 120;
/** The last stretch, in which the lines close, or the hull's ring gathers round the ship. */
const LEAVE_MS = 200;
/** The hull's ring holds whole until its words have landed, then breaks open over this long. */
const BREAK_AT_MS = 170;
const BREAK_MS = 150;
/** The hull's ring stands this far off its words, across and up. */
const RING_ROOM = { desktop: { x: 40, y: 12 }, phone: { x: 13, y: 7 } } as const;
/** Where the words' middle may stand, in shares of the screen's height: the first clear of every ship. */
const LEVELS = [0.27, 0.35, 0.2] as const;
/** The same across the screen's width: aside, when a ship or a rock is on the middle of it. */
const PLACES = [0.5, 0.36, 0.64, 0.27, 0.73] as const;
/** Half a ship on the screen and the way it drifts while the words are up, in HUD units. */
const SHIP_HALF = 84;
/** The words begin to give way to a ship this far from them. */
const COMING_IN = 124;
const LINE_INK = '#FF4D67';

/** The room between the two lines, and the size of the words that stand in it. */
const LOOK = {
  hull: { desktop: { band: 78, px: 56 }, phone: { band: 46, px: 33 } },
  crew: { desktop: { band: 46, px: 29 }, phone: { band: 34, px: 20 } },
} as const;

interface Strike {
  kind: 'hull' | 'crew';
  since: number;
  /** The crewmate it is about, in their own color. */
  name: string;
  ink: string;
  /** Where its words stand, and its lines round them: chosen on its first frame and kept while the screen keeps its size. */
  at: { x: number; y: number; width: number; height: number } | null;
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
 * The HUD's two loudest calls, each made once as it happens. Your own hull turning critical is a ring
 * of contour line (`contourRings.ts`) that closes on the words, breaks with them and gathers round
 * your ship, where the same broken rings then say what is left. A crewmate destroyed is smaller:
 * their name between two thin lines. Nothing is filled in behind either, so the field they cross
 * stays in sight. One hull strike stands for the whole scare:
 * there is no second until the hull has recovered. The hull's always takes the place of a crewmate's.
 * It lies under the marks of a coming blow.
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
    /** Every crewmate and called danger on the screen: the words keep clear of them all the way. */
    bodies: readonly { x: number; y: number }[],
    /** The pilot's own hull: a low screen leaves no room over it, so the words open to one side. */
    own: { x: number; y: number; r: number },
    /** The rocks in view, asked for once as the words open: they stand where they cross the least of them. */
    rocks: () => readonly { x: number; y: number; r: number }[],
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
    const fit = Math.min(
      1,
      (viewport.width - 28 - (strike.kind === 'hull' ? RING_ROOM.phone.x * 2 : 0)) / wide
    );
    const wordHalf = (wide * fit) / 2;
    const room = RING_ROOM[layout.compact ? 'phone' : 'desktop'];
    const ringed = strike.kind === 'hull';
    const half = wordHalf + (ringed ? room.x : 0);
    const tall = band / 2 + (ringed ? room.y : 0);
    const { width, height } = viewport;
    if (strike.at?.width !== width || strike.at.height !== height) {
      const place = clearPlace(
        PLACES.flatMap((across) =>
          LEVELS.map((level) => ({
            x: Math.max(half + 14, Math.min(width - half - 14, width * across)),
            y: Math.max(under, height * level),
          }))
        ),
        [...bodies, own],
        rocks(),
        half,
        tall
      );
      strike.at = { ...place, width, height };
      strike.side = null;
    }
    const { y } = strike.at;
    const gap = layout.compact ? 34 : 44;
    const x = giveWay(strike, strike.at, bodies, half, tall, gap, viewport.width);
    const line = { words, x, y, wide, fit, size: px };
    const leaving = Math.max(0, (age - (LASTS_MS[strike.kind] - LEAVE_MS)) / LEAVE_MS);
    labels.reserve(x, y, half * 2, tall * 2);
    ctx.save();
    if (ringed) {
      const span = { x, y, rx: half, ry: tall };
      this.breakRing(ctx, line, span, own, layout.compact ? 2 : 2.8, moves, age, leaving);
      ctx.restore();
      return;
    }
    // The lines end a little past the words, and on a narrow screen short of the marks at its edges.
    const reach = half + Math.min(40, (viewport.width / 2 - half) * 0.25);
    const thick = 2;
    if (moves) {
      const wiped = Math.min(1, age / WIPE_MS);
      const run = reach * (1 - (1 - wiped) ** 2);
      ctx.save();
      ctx.globalAlpha *= 1 - leaving;
      drawStrikeLines(ctx, x, y, run, band * (1 - leaving ** 2), thick);
      ctx.restore();
      paintWords(ctx, line, age, leaving);
    } else {
      ctx.globalAlpha = Math.min(1, age / WIPE_MS) * (1 - leaving);
      drawStrikeLines(ctx, x, y, reach, band, thick);
      paintWords(ctx, line, Number.POSITIVE_INFINITY, 0);
    }
    ctx.restore();
  }

  /** The hull's ring: it closes on the words, snaps with them and goes to the ship it is about. */
  private breakRing(
    ctx: CanvasRenderingContext2D,
    line: StrikeLine,
    { x, y, rx, ry }: RingSpan,
    own: { x: number; y: number; r: number },
    width: number,
    moves: boolean,
    age: number,
    leaving: number
  ): void {
    if (!moves) {
      ctx.globalAlpha = Math.min(1, age / WIPE_MS) * (1 - leaving);
      drawWordRing(ctx, { x, y, rx, ry }, 1, 'alarm', width);
      paintWords(ctx, line, Number.POSITIVE_INFINITY, 0, 1);
      return;
    }
    const closing = Math.min(1, age / BREAK_AT_MS);
    const size = 1.5 - 0.5 * (1 - (1 - closing) ** 3);
    const broken = Math.max(0, Math.min(1, (age - BREAK_AT_MS) / BREAK_MS));
    const open = 1 - (1 - broken) ** 3;
    const gone = leaving * leaving;
    const span = {
      x: x + (own.x - x) * gone,
      y: y + (own.y - y) * gone,
      rx: rx * size + (own.r - rx * size) * gone,
      ry: ry * size + (own.r - ry * size) * gone,
    };
    ctx.save();
    ctx.globalAlpha *= Math.min(1, age / WIPE_MS) * (1 - leaving ** 4);
    drawWordRing(ctx, span, open * (1 - gone), 'alarm', width, 1 - 0.4 * open);
    ctx.restore();
    paintWords(ctx, line, age, leaving, open);
  }

  reset(): void {
    this.strike = null;
    this.armed = false;
  }
}

/** The call's words, slammed in `age` ms after it was made and fading by `leaving`. */
export function paintWords(
  ctx: CanvasRenderingContext2D,
  { words, x, y, wide, fit, size }: StrikeLine,
  age: number,
  leaving: number,
  /** 0..1 how far the words have snapped along the ring's own line; -1 for words that stay whole. */
  snapped = -1
): void {
  const landed = Math.max(0, Math.min(1, (age - SLAM_AT_MS) / SLAM_MS));
  if (landed <= 0) {
    return;
  }
  const scale = fit * (1 + 0.7 * (1 - landed) ** 2);
  ctx.save();
  ctx.font = valueFont(size, 900);
  ctx.globalAlpha *= landed * (1 - leaving);
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.16;
  ctx.strokeStyle = 'rgba(20, 0, 6, 0.85)';
  const write = () => {
    let left = -wide / 2;
    for (const word of words) {
      ctx.strokeText(word.text, left, size * 0.04);
      ctx.fillStyle = word.ink;
      ctx.fillText(word.text, left, size * 0.04);
      left += ctx.measureText(word.text).width + size * WORD_GAP;
    }
  };
  if (snapped <= 0) {
    write();
  } else {
    for (const side of [-1, 1] as const) {
      ctx.save();
      clipToCrack(ctx, wide / 2, size, side);
      ctx.translate(side * size * 0.045 * snapped, side * size * 0.035 * snapped);
      write();
      ctx.restore();
    }
  }
  ctx.restore();
}

/**
 * Where the words' middle stands with a ship coming in on them: they slide out of its way, `gap` to
 * each side of it, as far as it has come, so they are clear by the time it is among them.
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

/** Keeps what is painted next to one side of the crack: over it (-1) or under it (1). */
function clipToCrack(
  ctx: CanvasRenderingContext2D,
  half: number,
  size: number,
  side: -1 | 1
): void {
  const end = half + size;
  ctx.beginPath();
  ctx.moveTo(-end, side * size * 1.2);
  for (let step = 0; step <= 40; step++) {
    const at = -end + (end * 2 * step) / 40;
    ctx.lineTo(at, crackAt(at, half, size));
  }
  ctx.lineTo(end, side * size * 1.2);
  ctx.closePath();
  ctx.clip();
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
 * The place whose words, `half` wide and `tall` high from their middle, leave every body its room and
 * cross the least rock; the first of `places` when several are as good.
 */
function clearPlace(
  places: readonly { x: number; y: number }[],
  bodies: readonly { x: number; y: number }[],
  rocks: readonly { x: number; y: number; r: number }[],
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
  const crossed = (place: { x: number; y: number }) => {
    let across = 0;
    for (const { x, y, r } of rocks) {
      // How deep into it the words would stand, so of two places on one large body the outer wins.
      const deep = Math.min(half + r - Math.abs(x - place.x), tall + r - Math.abs(y - place.y));
      across += Math.max(0, Math.min(r, deep));
    }
    return across;
  };
  const worth = (place: { x: number; y: number }) => room(place) - crossed(place);
  return places.reduce((best, place) => (worth(place) > worth(best) ? place : best));
}

/**
 * Two hot lines over and under the words, run `reach` out from their middle and faded toward the
 * sides, with nothing filled in between them.
 */
export function drawStrikeLines(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  reach: number,
  height: number,
  thick: number
): void {
  if (height < 1 || reach < 1) {
    return;
  }
  for (const side of [-1, 1]) {
    const middle = x - side * height * 0.25;
    const top = y + (side * height) / 2 - thick / 2;
    // A dark line under the hot one, so it reads over bright rock.
    for (const { ink, core, grow } of [
      { ink: '#140006', core: '#140006', grow: 1.5 },
      { ink: LINE_INK, core: '#FFE4E8', grow: 0 },
    ]) {
      const line = ctx.createLinearGradient(middle - reach, 0, middle + reach, 0);
      line.addColorStop(0, hexToRgba(ink, 0));
      line.addColorStop(0.25, hexToRgba(ink, 0.8));
      line.addColorStop(0.5, core);
      line.addColorStop(0.75, hexToRgba(ink, 0.8));
      line.addColorStop(1, hexToRgba(ink, 0));
      ctx.fillStyle = line;
      ctx.fillRect(middle - reach, top - grow, reach * 2, thick + grow * 2);
    }
  }
}
