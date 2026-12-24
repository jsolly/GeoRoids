import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
import type { HudLabels } from './hudLabels';
import type { HudMarker } from './hudModel';
import { chevron, type HudCover, type HudRect, RESCUE_INK } from './hudStyle';

const EDGE = 26;
/** Room for the marker's disc, so it never touches a panel. */
const OBSTACLE_MARGIN = 20;
/** The marker's disc, and the least space between it and anything else on the edge. */
const MARKER_R = 15;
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
const HULL_UNDER_PANEL = 0.4;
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

/**
 * Off-screen markers: a lit chevron at the screen's edge toward each partner, in their own color,
 * so the pair always knows which way the other one is. Who they are, how far and how they fare is
 * said once, in the roster. A downed partner's is a medic's cross in rescue amber. A partner hidden
 * under a HUD panel gets one at that panel's edge. Markers slide along the edge to stay clear of the
 * panels, of each other and of a body about to break in.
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
    const hidden = partnerHidden(x, y, marker.radius * worldScale, viewport, covers);
    if (hidden === null) {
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
    const bearing = Math.atan2(y - originY, x - originX);
    const downed = marker.kind === 'downed-partner';
    const ink = downed ? RESCUE_INK : marker.color;
    const pulse = downed ? 0.5 + 0.5 * Math.sin(now / 150) : 0;
    const size = (compact ? 8.5 : 10) * (1 + pulse * 0.12);

    // Dark disc, then the chevron with a lit edge.
    const r = size + 5;
    ctx.beginPath();
    ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 8, 20, 0.88)';
    ctx.fill();
    ctx.strokeStyle = hexToRgba(ink, 0.6 + 0.4 * pulse);
    ctx.lineWidth = downed ? 2 : 1.25;
    ctx.stroke();
    if (downed) {
      const arm = size * 0.62;
      const half = size * 0.22;
      ctx.fillStyle = ink;
      ctx.fillRect(point.x - arm, point.y - half, arm * 2, half * 2);
      ctx.fillRect(point.x - half, point.y - arm, half * 2, arm * 2);
      const out = r + 5;
      chevron(
        ctx,
        point.x + Math.cos(bearing) * out,
        point.y + Math.sin(bearing) * out,
        size * 0.6,
        bearing,
        ink
      );
    } else {
      chevron(ctx, point.x, point.y, size, bearing, ink);
    }
    labels.reserve(point.x, point.y, r * 2, r * 2);
  }
  ctx.restore();
}
