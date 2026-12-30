import type { Position } from '../../../shared-types';
import { VISUAL } from '../../constants';
import { hexToRgba } from '../../utils/colorUtils';
import type { CrewPulse } from '../ownLoss';
import { type CrewWork, crewWorkIcon } from './crewWork';
import { aroundSpots, type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
import { HULL_FAILING, type HudMarker } from './hudModel';
import {
  chevron,
  drawHullPlate,
  drawValue,
  formatRange,
  HUD_INK,
  type HudCover,
  type HudRect,
  RESCUE_INK,
  valueFont,
} from './hudStyle';
import { drawHullWreck } from './mapGlyphs';

/** A block keeps this far off the screen's edge, off a panel and off the next block. */
const EDGE_MARGIN = 6;
const PANEL_MARGIN = 6;
const BLOCK_GAP = 5;
/** The screen's edge is searched for a free place in steps this long, in HUD units. */
const STRIDE = 3;
/** A block goes on round a panel the way it first went, unless the other way is this much shorter. */
const TURN_BACK = 48;

const screen = { x: 0, y: 0 };
/** Ground no marker may stand on this frame: what is about to strike, and the crew's own hulls. */
const held: { x: number; y: number; r: number }[] = [];
/** The blocks standing on the edge this frame, the most important first. */
const blocks: HudRect[] = [];
/** Which way round each marker last slid from its true bearing, so it never flits between two gaps. */
const turned = new Map<string, -1 | 1>();

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** How far a marker's block reaches from its disc's center. */
interface Reach {
  left: number;
  right: number;
  up: number;
  down: number;
}

/** A hull this far past an edge, in shares of its radius, is out of sight. */
const HULL_OFF_SCREEN = 0.8;
/** Points round a hull that say how much of it shows, and how far out they lie in shares of its radius. */
const HULL_POINTS = 8;
const HULL_POINTS_OUT = 0.7;
/** The bare strip between a corner panel and the screen's edge: a hull showing only there is hidden. */
const PANEL_STRIP = VISUAL.HUD_INSET + 4;
/** Half the gap between stacked panels or keys: a hull that only shows through it is out of sight too. */
const PANEL_GAP = 4.5;
/** Fewer of its points than this in sight, and a hull is lost to the eye. */
const LEAST_SHOWN = 3;

/**
 * Why a crewmate's hull cannot be seen: it is past the screen's edge, or under a panel or caught
 * between one and the edge (the panel is returned). Null while enough of the hull shows. A partner in sight wears the in-world
 * tag and a hidden one gets an edge marker; the tags and the markers both ask here, so a partner
 * always has exactly one and no marker ever covers a hull the pilot can see.
 */
export function partnerHidden(
  x: number,
  y: number,
  hull: number,
  viewport: { width: number; height: number },
  covers: readonly HudCover[]
): 'off-screen' | HudCover | null {
  const past = hull * HULL_OFF_SCREEN;
  if (x < -past || y < -past || x > viewport.width + past || y > viewport.height + past) {
    return 'off-screen';
  }
  return hiddenBehind(x, y, hull, viewport, covers);
}

/** The panel that, with the screen's edge, leaves next to nothing of a hull in sight, if one does. */
function hiddenBehind(
  x: number,
  y: number,
  hull: number,
  viewport: { width: number; height: number },
  covers: readonly HudCover[]
): HudCover | null {
  let shown = 0;
  let behind: HudCover | null = null;
  for (let turn = 0; turn < HULL_POINTS; turn++) {
    const angle = (turn / HULL_POINTS) * Math.PI * 2;
    const px = x + Math.cos(angle) * hull * HULL_POINTS_OUT;
    const py = y + Math.sin(angle) * hull * HULL_POINTS_OUT;
    // A point out in the strip, or off the screen beside it, belongs to the panel it runs along.
    const inX = Math.max(PANEL_STRIP, Math.min(viewport.width - PANEL_STRIP, px));
    const inY = Math.max(PANEL_STRIP, Math.min(viewport.height - PANEL_STRIP, py));
    const cover = covers.find((each) => coverTouches(each, inX, inY, PANEL_GAP));
    behind ??= cover ?? null;
    if (!cover && px >= 0 && py >= 0 && px <= viewport.width && py <= viewport.height) {
      shown += 1;
    }
  }
  return shown < LEAST_SHOWN ? behind : null;
}

/**
 * The HUD panel a screen point, with `reach` around it, touches, if any. A negative `reach` asks
 * for a point that deep inside the panel.
 */
export function panelCovering(
  x: number,
  y: number,
  reach: number,
  panels: readonly HudRect[]
): HudRect | null {
  for (const panel of panels) {
    if (
      x + reach > panel.x &&
      x - reach < panel.x + panel.width &&
      y + reach > panel.y &&
      y - reach < panel.y + panel.height
    ) {
      return panel;
    }
  }
  return null;
}

/** Whether a point, with `reach` around it, touches a piece of glass; a round one by its disc. */
export function coverTouches(cover: HudCover, x: number, y: number, reach: number): boolean {
  if (cover.round !== true) {
    return panelCovering(x, y, reach, [cover]) !== null;
  }
  const radius = cover.width / 2;
  return Math.hypot(x - cover.x - radius, y - cover.y - radius) < radius + reach;
}

/**
 * The line a block's center can stand on: the screen's rectangle, less the block itself, walked
 * clockwise from its upper left corner.
 */
class Rail {
  private readonly left: number;
  private readonly top: number;
  private readonly width: number;
  private readonly height: number;
  readonly length: number;

  constructor(reach: Reach, viewport: { width: number; height: number }, margin: EdgeMargin) {
    this.left = margin.side + reach.left;
    this.top = margin.top + reach.up;
    this.width = Math.max(1, viewport.width - margin.side - reach.right - this.left);
    this.height = Math.max(1, viewport.height - EDGE_MARGIN - reach.down - this.top);
    this.length = (this.width + this.height) * 2;
  }

  at(along: number): { x: number; y: number } {
    const { left, top, width, height, length } = this;
    let s = ((along % length) + length) % length;
    if (s < width) {
      return { x: left + s, y: top };
    }
    s -= width;
    if (s < height) {
      return { x: left + width, y: top + s };
    }
    s -= height;
    return s < width
      ? { x: left + width - s, y: top + height }
      : { x: left, y: top + height - (s - width) };
  }

  /** Where the way from the ship along `bearing` meets the line. */
  toward(ship: { x: number; y: number }, bearing: number): number {
    const { left, top, width, height } = this;
    const x = Math.max(left, Math.min(left + width, ship.x));
    const y = Math.max(top, Math.min(top + height, ship.y));
    const cos = Math.cos(bearing);
    const sin = Math.sin(bearing);
    const across = ((cos > 0 ? left + width : left) - x) / (Math.abs(cos) < 1e-6 ? 1e-6 : cos);
    const down = ((sin > 0 ? top + height : top) - y) / (Math.abs(sin) < 1e-6 ? 1e-6 : sin);
    if (Math.abs(across) < Math.abs(down)) {
      const meets = Math.max(0, Math.min(height, y + sin * Math.abs(across) - top));
      return cos > 0 ? width + meets : width * 2 + height + (height - meets);
    }
    const meets = Math.max(0, Math.min(width, x + cos * Math.abs(down) - left));
    return sin > 0 ? width + height + (width - meets) : meets;
  }
}

/** What the screen's own edge takes: a phone's notch pushes every marker in with the panels. */
interface EdgeMargin {
  side: number;
  top: number;
}

function blockAt(at: { x: number; y: number }, reach: Reach): HudRect {
  return {
    x: at.x - reach.left,
    y: at.y - reach.up,
    width: reach.left + reach.right,
    height: reach.up + reach.down,
  };
}

function rectsTouch(a: HudRect, b: HudRect, gap: number): boolean {
  return (
    a.x < b.x + b.width + gap &&
    b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap &&
    b.y < a.y + a.height + gap
  );
}

function discTouches(rect: HudRect, disc: { x: number; y: number; r: number }): boolean {
  const dx = disc.x - Math.max(rect.x, Math.min(rect.x + rect.width, disc.x));
  const dy = disc.y - Math.max(rect.y, Math.min(rect.y + rect.height, disc.y));
  return Math.hypot(dx, dy) < disc.r + BLOCK_GAP;
}

/**
 * The nearest place to a marker's true bearing, along the screen's edge and round its corners, where
 * its whole block clears the panels, the blocks already standing and the held ground. A screen with
 * no such place left costs the marker the held ground first, and then the panels: two markers never
 * touch.
 */
function placeBlock(
  id: string,
  rail: Rail,
  ideal: number,
  reach: Reach,
  panels: readonly HudRect[]
): { x: number; y: number } {
  const clearOf = (panelled: boolean, struck: boolean) => (along: number) => {
    const block = blockAt(rail.at(along), reach);
    return !(
      blocks.some((other) => rectsTouch(block, other, BLOCK_GAP)) ||
      (panelled && panels.some((panel) => rectsTouch(block, panel, PANEL_MARGIN))) ||
      (struck && held.some((disc) => discTouches(block, disc)))
    );
  };
  for (const clear of [clearOf(true, true), clearOf(true, false), clearOf(false, false)]) {
    if (clear(ideal)) {
      turned.delete(id);
      return rail.at(ideal);
    }
    const slide = (way: -1 | 1) => {
      for (let away = STRIDE; away <= rail.length / 2; away += STRIDE) {
        if (clear(ideal + way * away)) {
          return away;
        }
      }
      return Number.POSITIVE_INFINITY;
    };
    const back = slide(-1);
    const on = slide(1);
    if (!Number.isFinite(Math.min(back, on))) {
      continue;
    }
    const last = turned.get(id);
    const side = back - (last === -1 ? TURN_BACK : 0) < on - (last === 1 ? TURN_BACK : 0) ? -1 : 1;
    turned.set(id, side);
    return rail.at(ideal + (side < 0 ? -back : on));
  }
  return rail.at(ideal);
}

/** Start a frame's edge: whoever asks for a place first keeps it. */
export function beginEdgeMarkers(): void {
  held.length = 0;
  blocks.length = 0;
}

/** Keep a disc of ground clear of edge markers for the rest of the frame. */
export function holdEdge(x: number, y: number, r: number): void {
  held.push({ x, y, r });
}

/** Forget which way each marker slid when a session ends. */
export function resetEdgeMarkers(): void {
  turned.clear();
}

/** A marker's measures: its disc, the arrow outside it, the distress ring and the plates under it. */
const LOOK = {
  desktop: { disc: 14, wreck: 9.5, arrow: 7.5, range: 14, hull: 15, gap: 3 },
  phone: { disc: 12.5, wreck: 8.5, arrow: 6.5, range: 14, hull: 14, gap: 2 },
} as const;
/** The distress ring's farthest reach past the disc, on the top of its beat. */
const RING_OUT = 9;
/** How far past the disc the ring of a returning pilot's pulse runs out. */
const PULSE_OUT = 18;

/** Who gives way to whom: a partner who needs help keeps their bearing, a wreck takes what is left. */
function importance({ kind, health }: HudMarker) {
  if (kind === 'downed-partner' || (kind === 'partner' && health < HULL_FAILING)) {
    return 0;
  }
  return kind === 'fallen-partner' ? 2 : 1;
}

/** One marker as it will be drawn: measured whole before it is given a place. */
interface Block {
  marker: HudMarker;
  look: (typeof LOOK)['desktop' | 'phone'];
  /** The disc's radius, and the width of the plates under it. */
  r: number;
  width: number;
  bearing: number;
  /** What its plate says: how far, or for a partner whose row says that already, a name or nothing. */
  words: string;
  /** Their work, on the plate in place of the words. */
  work: CrewWork | null;
  hull: string | null;
  /** The plates hang over the disc instead of under it, out of a downward arrow's way. */
  over: boolean;
  reach: Reach;
}

function measure(
  ctx: CanvasRenderingContext2D,
  marker: HudMarker,
  bearing: number,
  /** The roster already says how far this one is. */
  listed: boolean,
  compact: boolean
): Block {
  const look = compact ? LOOK.phone : LOOK.desktop;
  const wreck = marker.kind === 'fallen-partner';
  const downed = marker.kind === 'downed-partner';
  const failing = marker.kind === 'partner' && marker.health < HULL_FAILING;
  const r = wreck ? look.wreck : look.disc;
  // A medic's cross has taken the letters' place, so they lead the range instead.
  const far = listed ? '' : formatRange(marker.distance);
  const words = `${downed ? shortName(marker.name) : ''} ${far}`.trim();
  // A failing hull's own plate says help louder than a mark could.
  const work = words === '' && !failing ? marker.work : null;
  ctx.font = valueFont(look.range, 700);
  const hull = failing ? `${marker.percent}%` : null;
  const width =
    Math.max(
      work === null ? ctx.measureText(words).width : look.range,
      hull === null ? 0 : ctx.measureText(hull).width
    ) + 10;
  const plates =
    (words !== '' || work !== null ? look.range + 5 : 0) + (failing ? look.hull + 5 : 0);
  const ring = r + (failing ? RING_OUT : 2);
  const tip = r + look.arrow * 1.9;
  const arrow = (share: number) => Math.max(0, share) * tip;
  const over = Math.sin(bearing) > 0.4;
  const reach = {
    left: Math.max(width / 2, ring, arrow(-Math.cos(bearing))),
    right: Math.max(width / 2, ring, arrow(Math.cos(bearing))),
    up: Math.max(ring, arrow(-Math.sin(bearing))),
    down: Math.max(ring, arrow(Math.sin(bearing))),
  };
  if (plates > 0) {
    reach[over ? 'up' : 'down'] = ring + look.gap + plates;
  }
  return {
    marker,
    look,
    r,
    width,
    bearing,
    words,
    work,
    hull,
    over,
    reach,
  };
}

/**
 * Off-screen markers: a disc at the screen's edge for each partner, in their own color, with two
 * letters of their name in it, an arrow toward them and what they are doing, or how far off they are
 * when no row of the roster says it, so the pair always knows which way the other one is. A partner about to go down beats
 * red in a distress ring and carries what is left of their hull on a red plate; a downed one's is a
 * medic's cross in rescue amber. The place one was destroyed is a smaller mark, the two halves of a
 * hull. Each marker is one block, plates and arrow included: it stands at the edge in its true
 * direction, or slides along the edge and round its corners to the nearest place where all of it is
 * clear of the panels, of every more important marker and of a body about to break in.
 */
export function drawEdgeMarkers(
  ctx: CanvasRenderingContext2D,
  labels: HudLabels,
  markers: readonly HudMarker[],
  project: WorldToScreen,
  origin: Position,
  viewport: { width: number; height: number },
  /** HUD units per world unit. */
  worldScale: number,
  panels: readonly HudRect[],
  covers: readonly HudCover[],
  /** The HUD's upper left corner: the panels keep off a notch, and the markers with them. */
  corner: { x: number; y: number },
  /** The partners with a row in the roster, which already says how far each is. */
  listed: ReadonlySet<string>,
  compact: boolean,
  /** The arrows' one pulse for a pilot back in a new ship, or null. */
  pulse: CrewPulse | null,
  now: number
): void {
  if (markers.length === 0) {
    return;
  }
  project(screen, origin);
  const ship = { x: screen.x, y: screen.y };
  const margin = {
    side: compact ? Math.max(EDGE_MARGIN, corner.x - EDGE_MARGIN) : EDGE_MARGIN,
    top: compact ? Math.max(EDGE_MARGIN, corner.y - EDGE_MARGIN) : EDGE_MARGIN,
  };
  const away: Block[] = [];
  ctx.save();
  for (const marker of markers) {
    project(screen, marker.position);
    const { x, y } = screen;
    const radius = marker.radius * worldScale;
    if (partnerHidden(x, y, radius, viewport, covers) === null) {
      if (marker.kind === 'fallen-partner') {
        drawFallenPlace(ctx, labels, marker, x, y, compact);
      } else {
        holdEdge(x, y, radius);
      }
      continue;
    }
    away.push(
      measure(ctx, marker, Math.atan2(y - ship.y, x - ship.x), listed.has(marker.id), compact)
    );
  }
  away.sort(
    (a, b) => importance(a.marker) - importance(b.marker) || a.marker.id.localeCompare(b.marker.id)
  );
  for (const block of away) {
    const { reach, bearing, marker } = block;
    const rail = new Rail(reach, viewport, margin);
    const at = placeBlock(marker.id, rail, rail.toward(ship, bearing), reach, panels);
    const rect = blockAt(at, reach);
    blocks.push(rect);
    labels.reserve(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width, rect.height);
    drawBlock(ctx, block, at, marker.kind === 'fallen-partner' ? null : pulse, now);
  }
  ctx.restore();
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  { marker, look, r, width, bearing, words, work, hull, over, reach }: Block,
  { x, y }: { x: number; y: number },
  pulse: CrewPulse | null,
  now: number
): void {
  const downed = marker.kind === 'downed-partner';
  const wreck = marker.kind === 'fallen-partner';
  const failing = hull !== null;
  const ink = downed ? RESCUE_INK : marker.color;
  const ring = failing ? HUD_INK.danger : ink;
  const beat = downed || failing ? 0.5 + 0.5 * Math.sin(now / 150) : 0;

  if (failing) {
    // The distress ring runs out from the disc on every beat.
    ctx.beginPath();
    ctx.arc(x, y, r + 2.5 + (RING_OUT - 4) * beat, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(HUD_INK.danger, 0.95 - 0.7 * beat);
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  if (pulse !== null) {
    drawPulseRing(ctx, x, y, r, ring, pulse);
  }
  const arrow = look.arrow * (1 + 0.5 * (pulse?.swell ?? 0));
  const out = r + arrow * 0.87;
  chevron(ctx, x + Math.cos(bearing) * out, y + Math.sin(bearing) * out, arrow, bearing, ring);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = failing ? `rgb(${Math.round(60 + 60 * beat)}, 4, 18)` : 'rgb(4, 8, 20)';
  ctx.fill();
  if (wreck) {
    drawHullWreck(ctx, x, y, r * 0.86, ink);
  } else {
    ctx.strokeStyle = ring;
    ctx.lineWidth = failing ? 2.5 : 2;
    ctx.stroke();
    if (downed) {
      const arm = r * 0.56;
      const half = r * 0.2;
      ctx.fillStyle = ink;
      ctx.fillRect(x - arm, y - half, arm * 2, half * 2);
      ctx.fillRect(x - half, y - arm, half * 2, arm * 2);
    } else {
      drawValue(ctx, shortName(marker.name), x, y + 1, r * 1.12, ink, 'center', 800);
    }
  }

  // The plates: what is left of a failing hull, then the words, at the block's own foot.
  const rangeH = words !== '' || work !== null ? look.range + 5 : 0;
  const hullH = failing ? look.hull + 5 : 0;
  const top = over ? y - reach.up : y + reach.down - rangeH - hullH;
  if (hull !== null) {
    drawHullPlate(ctx, x, top + hullH / 2 - 1, width, hullH - 2, hull, look.hull);
  }
  if (rangeH === 0) {
    return;
  }
  ctx.beginPath();
  ctx.roundRect(x - width / 2, top + hullH, width, rangeH, 4);
  ctx.fillStyle = 'rgba(3, 8, 20, 0.86)';
  ctx.fill();
  const middle = top + hullH + rangeH / 2;
  if (work === null) {
    drawValue(ctx, words, x, middle + 0.5, look.range, ink, 'center', 700);
  } else {
    crewWorkIcon(ctx, work, x, middle, look.range * 0.46, ink);
  }
}

/** The ring that runs out once from a crewmate's disc: this way back to them. */
export function drawPulseRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  ink: string,
  { light, out }: CrewPulse
): void {
  ctx.beginPath();
  ctx.arc(x, y, r + 4 + PULSE_OUT * out, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(ink, 0.95 * light);
  ctx.lineWidth = 3;
  ctx.stroke();
}

/** Where a partner fell, on the open field: large enough to steer by, and named. */
function drawFallenPlace(
  ctx: CanvasRenderingContext2D,
  labels: HudLabels,
  marker: HudMarker,
  x: number,
  y: number,
  compact: boolean
): void {
  const r = compact ? 13 : 16;
  ctx.beginPath();
  ctx.arc(x, y, r + 6, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20, 0, 6, 0.55)';
  ctx.fill();
  ctx.strokeStyle = hexToRgba(marker.color, 0.6);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  drawHullWreck(ctx, x, y, r, marker.color);
  labels.reserve(x, y, r * 2 + 14, r * 2 + 14);
  const plate = plateLabel(
    ctx,
    [{ text: `${marker.name} fell here`, px: compact ? 13 : 14, ink: marker.color }],
    HUD_INK.danger
  );
  labels.request({
    id: `name:${marker.id}`,
    rank: LABEL_RANK.crewName - 1,
    width: plate.width,
    height: plate.height,
    spots: aroundSpots(x, y, r + 9, plate.width, plate.height),
    paint: plate.paint,
  });
}

/** What a partner is known by at the edge: two letters of their name, as one O reads as a zero. */
function shortName(name: string): string {
  const [first = '?', second = ''] = Array.from(name.trim());
  return first.toUpperCase() + second.toLowerCase();
}
