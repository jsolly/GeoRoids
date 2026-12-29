import { hexToRgba } from '../../utils/colorUtils';
import { HULL_CRITICAL } from '../localHit';
import { HUD_INK } from './hudStyle';

/**
 * The HUD's own mark: a ring of contour line, as the ground is drawn with, uneven the way a hill is
 * and cut into pieces. It says one thing in two places. Broken and red it is what holds a hull
 * together, and every blow snaps pieces off; whole and gold it is a payout, closing round what was
 * earned. Nothing is ever filled in, so the field behind it stays in sight.
 */

/** Alarm red, hotter than the ink of a danger, with a pale core. */
const ALARM = { line: '#FF4D67', core: '#FFE4E8', under: '#140006' } as const;
const GOLD = { line: HUD_INK.points, core: '#FFF8E1', under: '#281200' } as const;
type RingInk = typeof ALARM | typeof GOLD;

const TURN = Math.PI * 2;
/** Steps in one piece of line: a contour bends, so a piece is never one arc. */
const STEPS = 12;

/** How far out the line runs at `angle`, as a share of its mean: one hill, whatever the ring's size. */
function rise(angle: number): number {
  return (
    1 +
    0.05 * Math.sin(2 * angle + 0.6) +
    0.04 * Math.sin(3 * angle + 2.1) +
    0.022 * Math.sin(5 * angle + 4)
  );
}

/** One stretch of the ring round (`x`, `y`), `rx` by `ry`, from `from` to `to`. */
function piece(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  from: number,
  to: number
): void {
  // A long ring runs straighter along its sides, so its corners hold the ends of its words.
  const power = 1 - 0.45 * Math.max(0, Math.min(1, Math.abs(rx / ry - 1) / 2));
  for (let step = 0; step <= STEPS; step++) {
    const angle = from + ((to - from) * step) / STEPS;
    const out = rise(angle);
    const px = x + bent(Math.cos(angle), power) * rx * out;
    const py = y + bent(Math.sin(angle), power) * ry * out;
    if (step === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
}

function bent(value: number, power: number): number {
  return Math.sign(value) * Math.abs(value) ** power;
}

/** The path as a dark line, a bright one and a hot core: it reads over rock and flame, unfilled. */
function strokeRing(
  ctx: CanvasRenderingContext2D,
  ink: RingInk,
  width: number,
  heat: number
): void {
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = hexToRgba(ink.under, 0.6);
  ctx.lineWidth = width + 2;
  ctx.stroke();
  ctx.strokeStyle = ink.line;
  ctx.lineWidth = width;
  ctx.stroke();
  if (heat > 0) {
    ctx.strokeStyle = hexToRgba(ink.core, heat);
    ctx.lineWidth = width * 0.4;
    ctx.stroke();
  }
}

/** The rings round a critical hull: where each stands from the innermost, and how many pieces each has. */
const HULL_RINGS = [1, 1.34, 1.7] as const;
const PIECES = 5;
const MOST = HULL_RINGS.length * PIECES;
/** The room between two pieces of one ring, in units along the line. */
const CUT = 5;
/** The outermost ring as a share of the innermost: nothing at the ship may stand on it. */
export const HULL_RING_REACH = 1.7 * 1.08;
/** The rings close in on the hull over this long, from this much further out. */
const CLOSE_MS = 420;
const CLOSE_FROM = 1.35;
/** A piece snapped off flies this far, turning, and is gone. */
const SNAP_MS = 560;
const SNAP_OUT = 26;
/** Between two beats the rings ease out by this share. */
const BEAT_MS = 900;
const BEAT = 0.03;

/**
 * What is left of a critical hull, as broken rings of contour line round the ship: as many pieces as
 * there is hull, lost from the outside in, and each blow snaps off what it took.
 */
export class HullRings {
  private left = 0;
  private closedAt = Number.NEGATIVE_INFINITY;
  private readonly snapped: { index: number; at: number }[] = [];

  /** `share` is the hull left, 0..1; `r` the innermost ring's radius. */
  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    share: number,
    compact: boolean,
    /** Off with the Motion switch or the system's reduced motion: the rings stand still. */
    moves: boolean,
    now: number
  ): void {
    const critical = share > 0 && share < HULL_CRITICAL;
    const left = critical ? Math.max(1, Math.ceil((share / HULL_CRITICAL) * MOST)) : 0;
    if (critical && this.left === 0) {
      this.closedAt = now;
      this.snapped.length = 0;
    }
    if (share < HULL_CRITICAL) {
      for (let index = left; index < this.left; index++) {
        this.snapped.push({ index, at: now });
      }
    }
    this.left = left;
    // The fewer are left, the heavier each stands: the alarm grows as the rings go.
    const width = (compact ? 1.7 : 2.1) * (1 + 0.7 * (1 - left / MOST));
    if (left > 0) {
      const t = moves ? Math.min(1, (now - this.closedAt) / CLOSE_MS) : 1;
      const eased = 1 - (1 - t) ** 3;
      // A quick squeeze and a slow release, like a pulse.
      const beat = moves && t >= 1 ? ((now - this.closedAt - CLOSE_MS) % BEAT_MS) / BEAT_MS : 0;
      const size =
        r * (CLOSE_FROM + (1 - CLOSE_FROM) * eased) * (1 + BEAT * Math.sin(beat * Math.PI));
      ctx.save();
      ctx.globalAlpha *= eased;
      ctx.beginPath();
      for (let index = 0; index < left; index++) {
        hullPiece(ctx, x, y, size, index);
      }
      strokeRing(ctx, ALARM, width, 0.9 - 0.45 * Math.sin(beat * Math.PI));
      ctx.restore();
    }
    for (let at = this.snapped.length - 1; at >= 0; at--) {
      const lost = this.snapped[at];
      const t = lost === undefined ? 1 : (now - lost.at) / SNAP_MS;
      if (lost === undefined || t >= 1 || !moves) {
        this.snapped.splice(at, 1);
        continue;
      }
      const out = SNAP_OUT * (1 - (1 - t) ** 2);
      const bearing = pieceStart(lost.index) + TURN / PIECES / 2;
      ctx.save();
      ctx.globalAlpha *= 1 - t * t;
      ctx.translate(x + Math.cos(bearing) * out, y + Math.sin(bearing) * out);
      ctx.rotate((lost.index % 2 === 0 ? 0.5 : -0.5) * t);
      ctx.beginPath();
      hullPiece(ctx, 0, 0, r, lost.index);
      strokeRing(ctx, ALARM, width, 1 - t);
      ctx.restore();
    }
  }

  /** How far under the ship the outermost ring left runs: where its number is set into the line. */
  foot(r: number): number {
    const ring = Math.max(0, Math.ceil(this.left / PIECES) - 1);
    return r * (HULL_RINGS[ring] ?? 1) * rise(Math.PI / 2);
  }

  reset(): void {
    this.left = 0;
    this.snapped.length = 0;
  }
}

/** Where a piece begins: each ring is turned against the one inside it, so no two cuts line up. */
function pieceStart(index: number): number {
  const ring = Math.floor(index / PIECES);
  // Two apart, so what is left of a ring stands on both sides of the ship.
  return Math.PI / 2 + ring * 0.45 + ((((index % PIECES) * 2) % PIECES) * TURN) / PIECES;
}

function hullPiece(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  index: number
): void {
  const size = r * (HULL_RINGS[Math.floor(index / PIECES)] ?? 1);
  const cut = CUT / size;
  const from = pieceStart(index);
  piece(ctx, x, y, size, size, from + cut / 2, from + TURN / PIECES - cut / 2);
}

/** A ring round words: how far it reaches each way from its middle. */
export interface RingSpan {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

/** The pieces a ring round words breaks into, and closes from. */
const WORD_PIECES = 8;
/** The second line stands this far outside the first. */
const OUTER = 7;
/** Up to this size the ring is a coin, one line alone. */
const COIN_RX = 16;

/**
 * The ring round words, `open` from 0, one unbroken line, to 1, its pieces thrown apart: those over
 * and under the words hang on, and those at its ends fly off and are gone.
 */
export function drawWordRing(
  ctx: CanvasRenderingContext2D,
  span: RingSpan,
  open: number,
  mood: 'alarm' | 'gold',
  width: number,
  heat = 0.9
): void {
  const { x, y, rx, ry } = span;
  if (rx < 1 || ry < 1) {
    return;
  }
  const ink = mood === 'alarm' ? ALARM : GOLD;
  const reach = TURN / WORD_PIECES;
  const presence = ctx.globalAlpha;
  for (let index = 0; index < WORD_PIECES; index++) {
    // Pieces are cut round their middles, one of them straight over the words.
    const middle = -Math.PI / 2 + index * reach;
    const end = Math.abs(Math.cos(middle)) > 0.9 ? 1 : 0;
    const half = (reach / 2) * (1 - 0.22 * open);
    const out = open * (end === 1 ? 34 : 7);
    ctx.save();
    ctx.globalAlpha = presence * (1 - end * open);
    ctx.translate(x + Math.cos(middle) * out, y + Math.sin(middle) * out * (end === 1 ? 1 : 0.8));
    if (ctx.globalAlpha > 0) {
      ctx.beginPath();
      piece(ctx, 0, 0, rx, ry, middle - half, middle + half);
      strokeRing(ctx, ink, width, heat);
      if (index % 2 === 0 && rx > COIN_RX) {
        // The next line out, in every other piece: it is a slope, not a frame.
        ctx.beginPath();
        piece(ctx, 0, 0, rx + OUTER, ry + OUTER, middle - half * 0.8, middle + half * 0.8);
        ctx.globalAlpha *= 0.6;
        strokeRing(ctx, ink, width * 0.7, 0);
      }
    }
    ctx.restore();
  }
}

/**
 * The line a ring's words snapped along, `at` from their middle: `half` to each side, high to low, so
 * the two halves of a word still read as one.
 */
export function crackAt(at: number, half: number, size: number): number {
  const across = at / Math.max(1, half);
  return (
    size * (0.03 - 0.11 * across + 0.06 * Math.sin(across * 9 + 1) + 0.03 * Math.sin(across * 23))
  );
}
