import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { PALETTE } from '../../constants';
import { hexToRgba } from '../../utils/colorUtils';

/**
 * The in-play HUD's visual language. Panels are faceted, lit slabs that share the world's
 * upper-left key light: the upper-left bevel catches it, the lower-right edge carries a rim in
 * the panel's identity color, and each slab casts a short drop shadow down and right. Nothing
 * here uses `shadowBlur`, gradients are cached per context and geometry, and every primitive is
 * a handful of path operations, so a full HUD frame stays a few dozen fills.
 */
export const HUD_INK = {
  text: PALETTE.HUD,
  muted: PALETTE.HUD_MUTED,
  label: '#A9B8CC',
  danger: PALETTE.DANGER,
  warning: '#FDBA74',
  health: PALETTE.HEALTH,
  shield: '#99F6E4',
  local: PALETTE.LOCAL,
  teammate: WIRE_PALETTE.REMOTE,
  cargo: PALETTE.LOOT,
  points: '#FCD34D',
  furnace: '#FDE68A',
  track: 'rgba(148, 163, 184, 0.14)',
  /** Deep navy glass, the Town Square plate seen through the void. */
  bodyTop: '#17243A',
  bodyBottom: '#060A16',
  bevel: 'rgba(226, 232, 240, 0.22)',
  shade: 'rgba(0, 0, 8, 0.55)',
} as const;

/** A downed pilot, wherever the HUD marks them: beacon, roster row and edge marker. */
export const RESCUE_INK = '#FFBD69';

/** The game's own face (`--font-display`), in the two weights it ships; the canvas repaints every
 * frame, so it swaps in by itself once it has loaded. */
const HUD_FONT = '"Chakra Petch", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** A small-caps label: tracked out, muted, upper case. */
export function labelFont(px: number): string {
  return `600 ${px}px ${HUD_FONT}`;
}

/** Values: semibold and slightly condensed spacing. */
export function valueFont(px: number, weight = 600): string {
  return `${weight} ${px}px ${HUD_FONT}`;
}

type Spaced = CanvasRenderingContext2D & { letterSpacing?: string };

/** Track text out where the browser supports it; other contexts draw it untracked. */
function setTracking(ctx: CanvasRenderingContext2D, em: number): void {
  const spaced = ctx as Spaced;
  if ('letterSpacing' in spaced) {
    spaced.letterSpacing = em === 0 ? '0px' : `${em}em`;
  }
}

export interface HudRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a ship can fly behind: a slab, or the disc that fills the rect when it is round. */
export interface HudCover extends HudRect {
  round?: boolean;
}

/**
 * A slab with the top-left and bottom-right corners cut, like a faceted plate, or the other two
 * when it is `flipped`.
 */
function chamferPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
  flipped = false
): void {
  const c = Math.max(0, Math.min(cut, w / 2, h / 2));
  const near = flipped ? 0 : c;
  const far = flipped ? c : 0;
  ctx.beginPath();
  ctx.moveTo(x + near, y);
  ctx.lineTo(x + w - far, y);
  ctx.lineTo(x + w, y + far);
  ctx.lineTo(x + w, y + h - near);
  ctx.lineTo(x + w - near, y + h);
  ctx.lineTo(x + far, y + h);
  ctx.lineTo(x, y + h - far);
  ctx.lineTo(x, y + near);
  ctx.closePath();
}

const gradientCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasGradient>>();

/** Gradients belong to a context; keep one per geometry so steady frames allocate none. */
function cachedGradient(
  ctx: CanvasRenderingContext2D,
  key: string,
  build: () => CanvasGradient
): CanvasGradient {
  let cache = gradientCache.get(ctx);
  if (!cache) {
    cache = new Map();
    gradientCache.set(ctx, cache);
  }
  let gradient = cache.get(key);
  if (gradient === undefined) {
    if (cache.size > 64) {
      cache.clear();
    }
    gradient = build();
    cache.set(key, gradient);
  }
  return gradient;
}

/** The outline of something behind a pane, traced on the HUD's own canvas in its own color. */
export interface Silhouette {
  ink: string;
  trace: (ctx: CanvasRenderingContext2D) => void;
}

/** A pane as `seeThrough.ts` finds it: what is behind it, and how far that shows, 0..1. */
export interface Glass {
  clear: number;
  behind: readonly Silhouette[];
}

export const SOLID: Glass = { clear: 0, behind: [] };

/** The keys' cut corners and their plate, as `ActionControls.svelte` has them. */
const KEY_CUT = 9;
const KEY_GROUND = '#0A1120';

/** What an outline keeps of its strength behind a pane that has something to say of its own. */
export const BEHIND = 0.5;

/** Draw what is behind a pane over its glass, inside whatever the caller has clipped to. */
export function drawBehind(
  ctx: CanvasRenderingContext2D,
  { clear, behind }: Glass,
  strength: number
): void {
  if (clear <= 0) {
    return;
  }
  ctx.save();
  ctx.globalAlpha *= clear * strength;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const { ink, trace } of behind) {
    ctx.beginPath();
    trace(ctx);
    ctx.strokeStyle = 'rgba(3, 6, 16, 0.85)';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

/** The paints of a slab's own face, one over the other. */
type Ground = readonly CanvasGradient[];

/** The slab being cleared under what is written on it, or null while the writing itself is painted. */
let clearing: Ground | null = null;

/**
 * Write on a pane. While an outline shows on it, the ground under every word, figure, gauge and icon
 * is first painted again in the slab's own paint, wider than the mark: the outline stops short of
 * what is written and never crosses it, and nothing marks where it was cut. `write` runs once for
 * that, painting nothing but ground, and then as it is.
 */
export function writeOn(
  ctx: CanvasRenderingContext2D,
  { clear }: Glass,
  ground: Ground,
  write: () => void
): void {
  if (clear > 0) {
    clearing = ground;
    ctx.save();
    // The slab is solid, so whatever paints behind it leaves no mark; `clearGround` paints over.
    ctx.globalCompositeOperation = 'destination-over';
    try {
      write();
    } finally {
      clearing = null;
      ctx.restore();
    }
  }
  write();
}

/** Whether only the ground is being laid (`writeOn`), so a mark that adds light can wait its turn. */
export function layingGround(): boolean {
  return clearing !== null;
}

/** Paint the slab's face again over the path or the words `paint` lays down, in each of its paints. */
function clearGround(ctx: CanvasRenderingContext2D, paint: (face: CanvasGradient) => void): void {
  if (clearing === null) {
    return;
  }
  const { globalAlpha, globalCompositeOperation } = ctx;
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  for (const face of clearing) {
    paint(face);
  }
  ctx.globalAlpha = globalAlpha;
  ctx.globalCompositeOperation = globalCompositeOperation;
}

/** The ground of an icon `r` across from its middle. */
export function backIcon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  clearGround(ctx, (face) => {
    ctx.beginPath();
    ctx.arc(x, y, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = face;
    ctx.fill();
  });
}

/** The ground of a word in the font and alignment already set. */
function backText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number
): void {
  clearGround(ctx, (face) => {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(9, px * 0.7);
    ctx.strokeStyle = face;
    ctx.strokeText(text, x, y);
  });
}

/**
 * The ground under one of the page's own keys while something passes behind it: as solid as the key,
 * with the outline on it, so the key can open its blank side over this (`ActionControls.svelte`).
 */
export function paintKeyGround(ctx: CanvasRenderingContext2D, key: HudRect, glass: Glass): void {
  if (glass.clear <= 0) {
    return;
  }
  ctx.save();
  chamferPath(ctx, key.x, key.y, key.width, key.height, KEY_CUT);
  ctx.clip();
  ctx.fillStyle = KEY_GROUND;
  ctx.fillRect(key.x, key.y, key.width, key.height);
  drawBehind(ctx, glass, BEHIND);
  ctx.restore();
}

interface PanelOptions {
  /** What is behind it, drawn as an outline on its face (`writeOn` keeps that off the words). */
  glass?: Glass;
  /** Identity color of the lower-right rim. */
  rim: string;
  cut?: number;
  /** Cut the top-right and bottom-left corners instead: a slab at the left of the screen. */
  flipped?: boolean;
  /**
   * 0..1 progress of a light sweep crossing the glass, run when a payout lands, in `sweepInk`; outside 0..1 nothing sweeps.
   */
  sweep?: number;
  sweepInk?: string;
  /** Frame time: a glint drifts along the lit edges, so an idle slab still catches light. */
  now?: number;
}

/** One glint's trip round a slab's edges, most of it spent out of sight. */
const GLINT_MS = 7200;
const GLINT_SHARE = 0.32;

/**
 * Paints one lit HUD slab: drop shadow, a body lit from the upper left, a bright bevel on the lit
 * edges, and a rim on the shaded edges. It is always solid; a danger, a goal or a crewmate behind it
 * shows as an outline at half strength. Returns the face it was painted with, for `writeOn`.
 */
export function paintPanel(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  options: PanelOptions
): Ground {
  const { x, y, width: w, height: h } = rect;
  const cut = options.cut ?? Math.min(12, h * 0.28);
  const { flipped = false, glass = SOLID } = options;
  const near = flipped ? 0 : cut;
  const far = flipped ? cut : 0;

  ctx.save();
  // A slab sliding in or out fades as one piece.
  // Short shadow down and right, away from the key light.
  chamferPath(ctx, x + 3, y + 4, w, h, cut, flipped);
  ctx.fillStyle = 'rgba(0, 0, 6, 0.42)';
  ctx.fill();

  chamferPath(ctx, x, y, w, h, cut, flipped);
  const body = cachedGradient(ctx, `body:${x}:${y}:${w}:${h}`, () => {
    const gradient = ctx.createLinearGradient(x, y, x + w * 0.35, y + h);
    gradient.addColorStop(0, HUD_INK.bodyTop);
    gradient.addColorStop(1, HUD_INK.bodyBottom);
    return gradient;
  });
  ctx.fillStyle = body;
  ctx.fill();

  // A soft sheen across the upper third, the glass catching the key light.
  ctx.save();
  ctx.clip();
  const sheen = cachedGradient(ctx, `sheen:${x}:${y}:${w}:${h}`, () => {
    const gradient = ctx.createLinearGradient(x, y, x, y + h * 0.55);
    gradient.addColorStop(0, 'rgba(203, 213, 225, 0.10)');
    gradient.addColorStop(1, 'rgba(203, 213, 225, 0)');
    return gradient;
  });
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h * 0.55);
  const sweep = options.sweep ?? -1;
  if (sweep > 0 && sweep < 1) {
    // A slanted band of light crosses the glass left to right, so a change reads as the slab
    // catching light rather than a number swapping.
    const band = Math.max(24, w * 0.18);
    const cx = x - band + (w + band * 2) * sweep;
    const gradient = ctx.createLinearGradient(cx - band, y, cx + band, y + h * 0.4);
    const ink = options.sweepInk ?? '#E2E8F0';
    gradient.addColorStop(0, hexToRgba(ink, 0));
    gradient.addColorStop(0.5, hexToRgba(ink, 0.22 * Math.sin(sweep * Math.PI)));
    gradient.addColorStop(1, hexToRgba(ink, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, w, h);
  }
  drawBehind(ctx, glass, BEHIND);
  ctx.restore();

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // A faint inner frame gives the slab a second, inset edge.
  chamferPath(ctx, x + 3.5, y + 3.5, w - 7, h - 7, Math.max(0, cut - 2.5), flipped);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Lit bevel: the left edge, its upper corner and the top edge.
  ctx.beginPath();
  ctx.moveTo(x + 0.5, y + h - 1 - far);
  ctx.lineTo(x + 0.5, y + near + 0.5);
  ctx.lineTo(x + near + 0.5, y + 0.5);
  ctx.lineTo(x + w - 1 - far, y + 0.5);
  ctx.strokeStyle = HUD_INK.bevel;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Rim: the right edge, its lower corner and the bottom edge, in the panel's identity color.
  ctx.beginPath();
  if (flipped) {
    ctx.moveTo(x + w - cut, y + 0.5);
  }
  ctx.lineTo(x + w - 0.5, y + Math.max(2, far));
  ctx.lineTo(x + w - 0.5, y + h - near - 0.5);
  ctx.lineTo(x + w - near - 0.5, y + h - 0.5);
  ctx.lineTo(x + Math.max(2, far), y + h - 0.5);
  if (flipped) {
    ctx.lineTo(x + 0.5, y + h - cut);
  }
  ctx.strokeStyle = hexToRgba(options.rim, 0.42);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // A brighter accent where the rim turns the lower corner.
  ctx.beginPath();
  ctx.moveTo(x + w - 0.5, y + h - near - Math.min(18, h * 0.4));
  ctx.lineTo(x + w - 0.5, y + h - near - 0.5);
  ctx.lineTo(x + w - near - 0.5, y + h - 0.5);
  ctx.lineTo(x + w - near - Math.min(28, w * 0.2), y + h - 0.5);
  ctx.strokeStyle = hexToRgba(options.rim, 0.95);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (options.now !== undefined) {
    // Slabs further right catch the light a little later, as if one lamp passed over them all.
    const t = ((options.now - x * 1.4 - y * 2.2) / GLINT_MS) % 1;
    const run = t / GLINT_SHARE;
    if (run > 0 && run < 1) {
      const length = Math.min(46, w * 0.22);
      const head = x + near + (w - cut - length) * run;
      const fade = Math.sin(run * Math.PI);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = `rgba(241, 245, 249, ${(0.85 * fade).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(head, y + 0.5);
      ctx.lineTo(head + length, y + 0.5);
      ctx.stroke();
      const foot = x + 2 + far + (w - cut - length - 2) * run;
      ctx.strokeStyle = hexToRgba(options.rim, 0.9 * fade);
      ctx.beginPath();
      ctx.moveTo(foot, y + h - 0.5);
      ctx.lineTo(foot + length, y + h - 0.5);
      ctx.stroke();
    }
  }
  ctx.restore();
  return [body, sheen];
}

/**
 * What is left of a critical hull: a near-white figure on a solid red plate, the same at the ship
 * and in the pilot panel. Nothing shows through it and it never pulses, so the number that decides
 * the next second is the easiest one on the screen to read.
 */
export function drawHullPlate(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  height: number,
  text: string,
  px: number
): void {
  const x = cx - width / 2;
  const y = cy - height / 2;
  const cut = Math.min(7, height * 0.26);
  ctx.save();
  chamferPath(ctx, x - 1.5, y - 1.5, width + 3, height + 3, cut + 0.6);
  ctx.fillStyle = 'rgba(20, 0, 6, 0.92)';
  ctx.fill();
  chamferPath(ctx, x, y, width, height, cut);
  ctx.fillStyle = '#C8102E';
  ctx.fill();
  // Lit along its upper edge like every slab.
  ctx.beginPath();
  ctx.moveTo(x + cut, y + 0.75);
  ctx.lineTo(x + width - 0.5, y + 0.75);
  ctx.strokeStyle = '#FFB4C0';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Centered on its ink: the font's own middle sits high, and a plate this tight shows it.
  ctx.font = valueFont(px, 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const { actualBoundingBoxAscent: rise } = ctx.measureText(text);
  ctx.fillStyle = '#FFF7F8';
  ctx.fillText(text, cx, cy + 0.75 + rise / 2, width - 6);
  ctx.restore();
}

interface BarOptions {
  segments: number;
  /** Where the fill stood a moment ago, as pale slivers beyond it. */
  trail?: number;
  /** For a share just won rather than lost: whole cells in this color. */
  trailInk?: string;
  /**
   * The share a blow on its way would take off the end of the fill: still there, so its cells stay
   * and are only hatched in red, pulsing by `phase` (0..1). A solid red cell is one already lost.
   */
  bite?: { share: number; phase: number } | null;
  /** 0..1 white flash over the filled cells. */
  flash?: number;
  /** 0..1 pulse that breathes the filled cells, for critical states. */
  pulse?: number;
  gap?: number;
}

/**
 * A segmented gauge whose cells are tiny lit tiles: each filled cell has a bright top edge and a
 * darker foot, so the bar reads as a row of raised blocks rather than a flat stripe.
 */
export function segmentedBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  ink: string,
  options: BarOptions
): void {
  const segments = Math.max(1, Math.round(options.segments));
  const gap = options.gap ?? (w / segments > 6 ? 2 : 1);
  const cell = (w - gap * (segments - 1)) / segments;
  const fill = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0)) * segments;
  const trail = Math.max(fill, Math.min(1, options.trail ?? 0) * segments);
  const pulse = options.pulse ?? 0;
  const flash = options.flash ?? 0;
  ctx.save();
  clearGround(ctx, (face) => {
    ctx.fillStyle = face;
    ctx.fillRect(x - 5, y - 5, w + 10, h + 10);
  });
  const presence = ctx.globalAlpha;
  for (let index = 0; index < segments; index++) {
    const cx = x + index * (cell + gap);
    const amount = Math.max(0, Math.min(1, fill - index));
    ctx.fillStyle = HUD_INK.track;
    ctx.fillRect(cx, y, cell, h);
    if (amount <= 0 && trail > index) {
      // Low and pale, so a share that is gone never reads as one that is left.
      const lost = Math.max(0, Math.min(1, trail - index));
      ctx.fillStyle = options.trailInk ?? 'rgba(255, 255, 255, 0.5)';
      const tall = options.trailInk === undefined ? 0.28 : 1;
      ctx.fillRect(cx, y + (h * (1 - tall)) / 2, cell * lost, h * tall);
      continue;
    }
    if (amount <= 0) {
      continue;
    }
    ctx.globalAlpha = presence * (1 - pulse * 0.45);
    ctx.fillStyle = ink;
    ctx.fillRect(cx, y, cell * amount, h);
    // Lit top edge and shaded foot.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.fillRect(cx, y, cell * amount, Math.max(1, h * 0.22));
    ctx.fillStyle = 'rgba(0, 0, 10, 0.32)';
    ctx.fillRect(cx, y + h - Math.max(1, h * 0.25), cell * amount, Math.max(1, h * 0.25));
    if (flash > 0) {
      ctx.globalAlpha = presence * flash;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(cx, y, cell * amount, h);
    }
    ctx.globalAlpha = presence;
    const { bite } = options;
    if (bite) {
      const left = Math.max(0, fill - bite.share * segments);
      const from = Math.max(0, Math.min(amount, left - index));
      if (from < amount) {
        const x0 = cx + cell * from;
        const w0 = cell * (amount - from);
        hatch(ctx, x0, y, w0, h, 0.6 + 0.4 * bite.phase);
      }
    }
  }
  ctx.restore();
}

/** Red slashes over what is only at risk, dimming it without hiding it. */
function hatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  strength: number
): void {
  const stripe = Math.max(2.4, h * 0.26);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = 'rgba(18, 3, 10, 0.5)';
  ctx.fillRect(x, y, w, h);
  ctx.beginPath();
  // Laid out from the screen's own corner, so the slashes run on unbroken from cell to cell.
  const first = Math.floor((x - h - y) / (stripe * 2)) * stripe * 2 + y;
  for (let foot = first; foot < x + w + h; foot += stripe * 2) {
    ctx.moveTo(foot, y + h);
    ctx.lineTo(foot + stripe, y + h);
    ctx.lineTo(foot + stripe + h, y);
    ctx.lineTo(foot + h, y);
    ctx.closePath();
  }
  ctx.fillStyle = hexToRgba(HUD_INK.danger, strength);
  ctx.fill();
  ctx.restore();
}

/** A ring gauge, starting at twelve o'clock and filling clockwise. */
export function ringGauge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  width: number,
  ratio: number,
  ink: string
): void {
  ctx.save();
  ctx.lineWidth = width;
  ctx.strokeStyle = HUD_INK.track;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  const clamped = Math.max(0, Math.min(1, ratio));
  if (clamped > 0) {
    ctx.strokeStyle = ink;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamped);
    ctx.stroke();
  }
  ctx.restore();
}

/** A tracked, upper-case label. */
export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
  ink: string = HUD_INK.label,
  align: CanvasTextAlign = 'left'
): number {
  const caps = text.toUpperCase();
  ctx.font = labelFont(px);
  setTracking(ctx, 0.14);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  backText(ctx, caps, x, y, px);
  ctx.fillStyle = ink;
  ctx.fillText(caps, x, y);
  const width = ctx.measureText(caps).width;
  setTracking(ctx, 0);
  return width;
}

/** A value on a panel: the slab behind it keeps it legible. */
export function drawValue(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
  ink: string = HUD_INK.text,
  align: CanvasTextAlign = 'left',
  weight = 600
): number {
  ctx.font = valueFont(px, weight);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  backText(ctx, text, x, y, px);
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
  return ctx.measureText(text).width;
}

/**
 * A value painted straight over the playfield, such as an edge marker's name: a one-pixel
 * lower-right shade first, so it stays crisp over bright floor lines with no plate behind it.
 */
export function drawFloatingValue(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
  ink: string,
  align: CanvasTextAlign,
  weight: number,
  maxWidth?: number
): void {
  ctx.font = valueFont(px, weight);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  // A canvas paints nothing for a non-finite maxWidth, so an unbounded value passes none.
  if (maxWidth === undefined) {
    ctx.fillStyle = HUD_INK.shade;
    ctx.fillText(text, x + 1, y + 1);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y);
    return;
  }
  ctx.fillStyle = HUD_INK.shade;
  ctx.fillText(text, x + 1, y + 1, maxWidth);
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y, maxWidth);
}

/** Words over the playfield with a dark keyline, centered on a point: legible over rock and flame. */
export function drawKeylined(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
  ink: string,
  weight = 900
): void {
  ctx.font = valueFont(px, weight);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3.5, px * 0.24);
  ctx.strokeStyle = 'rgba(6, 4, 14, 0.9)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
}

const ELLIPSIS = '\u2026';

/**
 * As much of `text` as fits in `maxWidth` at the context's font, cut with an ellipsis rather than
 * squeezed. Array.from keeps surrogate pairs intact.
 */
export function fitText(
  ctx: Pick<CanvasRenderingContext2D, 'measureText'>,
  text: string,
  maxWidth: number
): string {
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) {
    return '';
  }
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  if (ctx.measureText(ELLIPSIS).width > maxWidth) {
    return '';
  }
  const characters = Array.from(text);
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const count = Math.ceil((low + high) / 2);
    const candidate = `${characters.slice(0, count).join('').trimEnd()}${ELLIPSIS}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      low = count;
    } else {
      high = count - 1;
    }
  }
  return `${characters.slice(0, low).join('').trimEnd()}${ELLIPSIS}`;
}

/** A short count: 18,000 reads 18k and 2,500 reads 2.5k so a chip stays one width. */
export function shortCount(value: number): string {
  if (value < 1000) {
    return String(Math.max(0, Math.floor(value)));
  }
  const thousands = Math.floor(value / 100) / 10;
  return `${value >= 10_000 ? Math.floor(thousands) : thousands}k`;
}

/** A countdown as minutes and seconds: 22 reads 0:22. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** World distance as a pilot reads it: metres under a kilometre, then kilometres. */
export function formatRange(distance: number): string {
  if (!Number.isFinite(distance) || distance < 0) {
    return '';
  }
  const metres = Math.round(distance / 10) * 10;
  if (metres < 1000) {
    return `${metres} m`;
  }
  return `${(distance / 1000).toFixed(distance < 10_000 ? 1 : 0)} km`;
}

/** A filled chevron pointing along `angle` (canvas radians, 0 = right, y down). */
export function chevron(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  angle: number,
  ink: string
): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const point = (fx: number, fy: number): [number, number] => [
    cx + fx * cos * size - fy * sin * size,
    cy + fx * sin * size + fy * cos * size,
  ];
  ctx.beginPath();
  ctx.moveTo(...point(1, 0));
  ctx.lineTo(...point(-0.7, 0.75));
  ctx.lineTo(...point(-0.3, 0));
  ctx.lineTo(...point(-0.7, -0.75));
  ctx.closePath();
  clearGround(ctx, (face) => {
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = face;
    ctx.stroke();
  });
  ctx.fillStyle = ink;
  ctx.fill();
}
