import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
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
import { drawFallenMark } from './mapGlyphs';

const EDGE = 28;
/** Room for the marker's disc, so it never touches a panel. */
const OBSTACLE_MARGIN = 20;
/** The marker's disc, and the least space between it and anything else on the edge. */
const MARKER_R = 19;
const MARKER_GAP = 6;

const screen = { x: 0, y: 0 };
/** The ground already taken near the edges this frame, as discs. */
const placed: { x: number; y: number; r: number }[] = [];

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

interface EdgePoint {
  x: number;
  y: number;
  edge: 'top' | 'bottom' | 'left' | 'right';
}

/** A hull this far past an edge, in shares of its radius, is out of sight. */
const HULL_OFF_SCREEN = 0.8;
/** A hull this deep under a panel, in shares of its radius, is out of sight. */
const HULL_UNDER_PANEL = 0.15;
/** Half the gap between stacked panels: a hull that only shows through it is out of sight too. */
const PANEL_GAP = 5;

/**
 * Why a crewmate's hull cannot be seen: it is past the screen's edge, or under a panel (the
 * panel is returned). Null while enough of the hull shows. A partner in sight wears the in-world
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
  const reach = PANEL_GAP - hull * HULL_UNDER_PANEL;
  return covers.find((cover) => coverTouches(cover, x, y, reach)) ?? null;
}

/** Where the ray from the ship toward an off-screen point leaves the inset screen rectangle. */
function edgePoint(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  width: number,
  height: number
): EdgePoint {
  const dx = targetX - originX;
  const dy = targetY - originY;
  const left = EDGE;
  const right = width - EDGE;
  const top = EDGE;
  const bottom = height - EDGE;
  let t = Number.POSITIVE_INFINITY;
  let edge: EdgePoint['edge'] = 'right';
  if (dx > 1e-6) {
    const tx = (right - originX) / dx;
    if (tx < t) {
      t = tx;
      edge = 'right';
    }
  } else if (dx < -1e-6) {
    const tx = (left - originX) / dx;
    if (tx < t) {
      t = tx;
      edge = 'left';
    }
  }
  if (dy > 1e-6) {
    const ty = (bottom - originY) / dy;
    if (ty < t) {
      t = ty;
      edge = 'bottom';
    }
  } else if (dy < -1e-6) {
    const ty = (top - originY) / dy;
    if (ty < t) {
      t = ty;
      edge = 'top';
    }
  }
  if (!Number.isFinite(t)) {
    return { x: right, y: originY, edge: 'right' };
  }
  return {
    x: Math.max(left, Math.min(right, originX + dx * t)),
    y: Math.max(top, Math.min(bottom, originY + dy * t)),
    edge,
  };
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
 * Where the ray from the ship toward a point under `panel` meets the panel's margin, with the
 * label facing away from the panel, as if that side of the panel were a screen edge.
 */
function panelEntry(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  panel: HudRect
): EdgePoint {
  const x0 = panel.x - OBSTACLE_MARGIN;
  const x1 = panel.x + panel.width + OBSTACLE_MARGIN;
  const y0 = panel.y - OBSTACLE_MARGIN;
  const y1 = panel.y + panel.height + OBSTACLE_MARGIN;
  const dx = targetX - originX;
  const dy = targetY - originY;
  const tx = Math.abs(dx) < 1e-6 ? Number.NEGATIVE_INFINITY : ((dx > 0 ? x0 : x1) - originX) / dx;
  const ty = Math.abs(dy) < 1e-6 ? Number.NEGATIVE_INFINITY : ((dy > 0 ? y0 : y1) - originY) / dy;
  const t = Math.max(0, Math.min(1, Math.max(tx, ty)));
  const x = originX + dx * t;
  const y = originY + dy * t;
  if (tx >= ty) {
    return { x, y, edge: dx > 0 ? 'right' : 'left' };
  }
  return { x, y, edge: dy > 0 ? 'bottom' : 'top' };
}

/**
 * Where a point ends up when it slides one way along one axis until no panel, margin included, is
 * under it. Panels stack, so sliding off one can land on the next; the direction never turns back.
 */
function slideClear(
  point: { x: number; y: number },
  axis: 'x' | 'y',
  toward: -1 | 1,
  panels: readonly HudRect[]
): number {
  const at = { x: point.x, y: point.y };
  for (let pass = 0; pass <= panels.length; pass++) {
    const covering = panelCovering(at.x, at.y, OBSTACLE_MARGIN, panels);
    if (!covering) {
      break;
    }
    const length = axis === 'x' ? covering.width : covering.height;
    at[axis] =
      toward < 0 ? covering[axis] - OBSTACLE_MARGIN : covering[axis] + length + OBSTACLE_MARGIN;
  }
  return at[axis];
}

/**
 * Slide a marker along its edge, the shorter way that stays on screen, until it clears every HUD
 * panel. Where panels take the whole edge (the phone's control row) it moves inward past them.
 */
function clearOfPanels(
  point: EdgePoint,
  panels: readonly HudRect[],
  width: number,
  height: number
): void {
  const level = point.edge === 'top' || point.edge === 'bottom';
  const along = level ? 'x' : 'y';
  const limit = (level ? width : height) - EDGE;
  const before = slideClear(point, along, -1, panels);
  const after = slideClear(point, along, 1, panels);
  const toBefore = before >= EDGE ? point[along] - before : Number.POSITIVE_INFINITY;
  const toAfter = after <= limit ? after - point[along] : Number.POSITIVE_INFINITY;
  if (Number.isFinite(Math.min(toBefore, toAfter))) {
    point[along] = toBefore < toAfter ? before : after;
    return;
  }
  const inward = point.edge === 'top' || point.edge === 'left' ? 1 : -1;
  const across = level ? 'y' : 'x';
  point[across] = slideClear(point, across, inward, panels);
}

/**
 * Slide a marker along its edge past anything already standing there: another partner's marker, the
 * mark of a blow that is coming, or the place where that body will break in over the edge.
 */
function clearOfMarkers(point: EdgePoint, width: number, height: number): void {
  const level = point.edge === 'top' || point.edge === 'bottom';
  const along = level ? 'x' : 'y';
  const toward = point[along] >= (level ? width : height) / 2 ? -1 : 1;
  for (let pass = 0; pass < placed.length + 1; pass++) {
    const blocker = placed.find(
      (other) => Math.hypot(other.x - point.x, other.y - point.y) < other.r + MARKER_R
    );
    if (blocker === undefined) {
      return;
    }
    point[along] = blocker[along] + toward * (blocker.r + MARKER_R + MARKER_GAP);
  }
}

/** Start a frame's edge: whoever asks for a place first keeps it. */
export function beginEdgeMarkers(): void {
  placed.length = 0;
}

/** Keep a disc of ground clear of edge markers for the rest of the frame. */
export function holdEdge(x: number, y: number, r: number): void {
  placed.push({ x, y, r });
}

/** What stands under a marker's disc, toward the middle of the screen: the range, and a failing hull. */
const FOOT = {
  desktop: { range: 14, hull: 15, gap: 3 },
  phone: { range: 14, hull: 14, gap: 2 },
} as const;
/** The disc a marker's letters fill. */
const DISC_R = { desktop: 14, phone: 12.5 } as const;

/**
 * Off-screen markers: a disc at the screen's edge for each partner, in their own color, with two
 * letters of their name in it, an arrow toward them and how far off they are, so the pair always knows which way
 * the other one is without a look at the roster. A partner about to go down beats red in a distress
 * ring and carries what is left of their hull on a red plate; a downed one's is a medic's cross in
 * rescue amber. The place one was destroyed keeps a mark of its own, a red cross in a ring of their
 * color, at the edge or where it lies. A partner hidden under a HUD panel gets one at that panel's edge. Markers slide
 * along the edge to stay clear of the panels, of each other and of a body about to break in.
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
  compact: boolean,
  now: number
): void {
  if (markers.length === 0) {
    return;
  }
  project(screen, origin);
  const originX = screen.x;
  const originY = screen.y;
  ctx.save();
  for (const marker of markers) {
    project(screen, marker.position);
    const { x, y } = screen;
    const fallen = marker.kind === 'fallen-partner';
    const hidden = partnerHidden(x, y, marker.radius * worldScale, viewport, covers);
    if (hidden === null) {
      if (fallen) {
        drawFallenPlace(ctx, labels, marker, x, y, compact);
      }
      continue;
    }
    // A partner flying under a panel is as hidden as one off-screen: beacon at the panel's edge.
    const point =
      hidden === 'off-screen'
        ? edgePoint(originX, originY, x, y, viewport.width, viewport.height)
        : panelEntry(originX, originY, x, y, hidden);
    clearOfPanels(point, panels, viewport.width, viewport.height);
    clearOfMarkers(point, viewport.width, viewport.height);
    holdEdge(point.x, point.y, MARKER_R);
    drawMarker(
      ctx,
      labels,
      marker,
      point,
      Math.atan2(y - originY, x - originX),
      viewport,
      panels,
      compact,
      now
    );
  }
  ctx.restore();
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  labels: HudLabels,
  marker: HudMarker,
  point: { x: number; y: number },
  bearing: number,
  viewport: { width: number; height: number },
  panels: readonly HudRect[],
  compact: boolean,
  now: number
): void {
  const downed = marker.kind === 'downed-partner';
  const failing = marker.kind === 'partner' && marker.health < HULL_FAILING;
  const ink = downed ? RESCUE_INK : marker.color;
  const ring = failing || marker.kind === 'fallen-partner' ? HUD_INK.danger : ink;
  const fallen = marker.kind === 'fallen-partner';
  const beat = downed || failing ? 0.5 + 0.5 * Math.sin(now / 150) : 0;
  const r = compact ? DISC_R.phone : DISC_R.desktop;
  const { x, y } = point;

  if (failing) {
    // The distress ring runs out from the disc on every beat.
    ctx.beginPath();
    ctx.arc(x, y, r + 3 + 7 * beat, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(HUD_INK.danger, 0.95 - 0.7 * beat);
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  const out = r + (compact ? 5.5 : 6.5);
  chevron(
    ctx,
    x + Math.cos(bearing) * out,
    y + Math.sin(bearing) * out,
    compact ? 6.5 : 7.5,
    bearing,
    ring
  );
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = failing ? `rgb(${Math.round(60 + 60 * beat)}, 4, 18)` : 'rgb(4, 8, 20)';
  ctx.fill();
  ctx.strokeStyle = ring;
  ctx.lineWidth = failing ? 2.5 : 2;
  ctx.stroke();
  if (fallen) {
    drawFallenMark(ctx, x, y, r - 3.5, ink);
  } else if (downed) {
    const arm = r * 0.56;
    const half = r * 0.2;
    ctx.fillStyle = ink;
    ctx.fillRect(x - arm, y - half, arm * 2, half * 2);
    ctx.fillRect(x - half, y - arm, half * 2, arm * 2);
  } else {
    drawValue(ctx, shortName(marker.name), x, y + 1, r * 1.12, ink, 'center', 800);
  }
  labels.reserve(x, y, r * 2 + 6, r * 2 + 6);
  drawFoot(
    ctx,
    labels,
    marker,
    { x, y, r, ink, bearing, glyph: downed || fallen, failing },
    viewport,
    panels,
    compact
  );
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
  const r = compact ? 17 : 22;
  ctx.beginPath();
  ctx.arc(x, y, r + 3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20, 0, 6, 0.55)';
  ctx.fill();
  drawFallenMark(ctx, x, y, r, marker.color);
  labels.reserve(x, y, r * 2 + 8, r * 2 + 8);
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
    spots: aroundSpots(x, y, r + 6, plate.width, plate.height),
    paint: plate.paint,
  });
}

/** What a partner is known by at the edge: two letters of their name, as one O reads as a zero. */
function shortName(name: string): string {
  const [first = '?', second = ''] = Array.from(name.trim());
  return first.toUpperCase() + second.toLowerCase();
}

/** The range, and a failing hull over it, on a dark plate under the disc, or over it. */
function drawFoot(
  ctx: CanvasRenderingContext2D,
  labels: HudLabels,
  marker: HudMarker,
  disc: {
    x: number;
    y: number;
    r: number;
    ink: string;
    /** The way its arrow points, which the plate keeps out of. */
    bearing: number;
    /** A cross stands in for the letters. */
    glyph: boolean;
    failing: boolean;
  },
  viewport: { width: number; height: number },
  panels: readonly HudRect[],
  compact: boolean
): void {
  const foot = compact ? FOOT.phone : FOOT.desktop;
  // A cross has taken the letters' place, so it leads the range instead.
  const range = `${disc.glyph ? `${shortName(marker.name)} ` : ''}${formatRange(marker.distance)}`;
  ctx.font = valueFont(foot.range, 700);
  const width = ctx.measureText(range).width + 10;
  const rangeH = foot.range + 5;
  const hullH = disc.failing ? foot.hull + 5 : 0;
  const height = rangeH + hullH;
  const x = Math.max(width / 2 + 3, Math.min(viewport.width - width / 2 - 3, disc.x));
  const drop = disc.r + foot.gap + (disc.failing ? 4 : 0) + height / 2;
  const fits = (middle: number) =>
    middle - height / 2 > 2 &&
    middle + height / 2 < viewport.height - 2 &&
    !panels.some(
      (panel) =>
        x + width / 2 > panel.x &&
        x - width / 2 < panel.x + panel.width &&
        middle + height / 2 > panel.y &&
        middle - height / 2 < panel.y + panel.height
    );
  const under = Math.sin(disc.bearing) > 0.4 ? -1 : 1;
  const y = [disc.y + drop * under, disc.y - drop * under].find(fits);
  if (y === undefined) {
    return;
  }
  const top = y - height / 2;
  if (disc.failing) {
    const hull = `${Math.ceil(marker.health * 100)}%`;
    drawHullPlate(ctx, x, top + hullH / 2 - 1, width, hullH - 2, hull, foot.hull);
  }
  ctx.beginPath();
  ctx.roundRect(x - width / 2, top + hullH, width, rangeH, 4);
  ctx.fillStyle = 'rgba(3, 8, 20, 0.86)';
  ctx.fill();
  drawValue(ctx, range, x, top + hullH + rangeH / 2 + 0.5, foot.range, disc.ink, 'center', 700);
  labels.reserve(x, y, width, height);
}
