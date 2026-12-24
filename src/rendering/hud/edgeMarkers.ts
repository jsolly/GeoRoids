import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
import { type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
import type { HudMarker } from './hudModel';
import { chevron, type HudCover, type HudRect, RESCUE_INK } from './hudStyle';

const EDGE = 30;
// Room for the halo and the two-line label beside it, so neither touches a panel.
const OBSTACLE_MARGIN = 22;

/** Two edge markers closer than this along the edge stack instead of overprinting. */
const MARKER_SPACING = 38;

const screen = { x: 0, y: 0 };
const placed: EdgePoint[] = [];

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

export interface EdgePoint {
  x: number;
  y: number;
  edge: 'top' | 'bottom' | 'left' | 'right';
}

/** True when a screen point is far enough inside the viewport for a place to be its own mark. */
function inMarkerView(x: number, y: number, viewport: { width: number; height: number }): boolean {
  return x >= EDGE && x <= viewport.width - EDGE && y >= EDGE && y <= viewport.height - EDGE;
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
 * Slide a marker along its edge past any marker already placed there, so two partners flying
 * together get two readable markers rather than one overprinted blur.
 */
function clearOfMarkers(point: EdgePoint, width: number, height: number): void {
  for (let pass = 0; pass < placed.length + 1; pass++) {
    const blocker = placed.find(
      (other) =>
        Math.abs(other.x - point.x) < MARKER_SPACING && Math.abs(other.y - point.y) < MARKER_SPACING
    );
    if (blocker === undefined) {
      return;
    }
    if (point.edge === 'top' || point.edge === 'bottom') {
      const toward = point.x >= width / 2 ? -1 : 1;
      point.x = blocker.x + toward * MARKER_SPACING;
    } else {
      const toward = point.y >= height / 2 ? -1 : 1;
      point.y = blocker.y + toward * MARKER_SPACING;
    }
  }
}

/** Start a frame's edge: whoever asks for a place first keeps it. */
export function beginEdgeMarkers(): void {
  placed.length = 0;
}

/**
 * Where on the screen's edge a threat out of view is marked, or null while its body shows. It
 * asks before the crew's markers do, so theirs move along for it.
 */
export function threatEdgePoint(
  ship: { x: number; y: number },
  body: { x: number; y: number },
  reach: number,
  viewport: { width: number; height: number },
  panels: readonly HudRect[]
): EdgePoint | null {
  const { width, height } = viewport;
  const inside = reach * 0.3;
  if (body.x > -inside && body.y > -inside && body.x < width + inside && body.y < height + inside) {
    return null;
  }
  const point = edgePoint(ship.x, ship.y, body.x, body.y, width, height);
  clearOfPanels(point, panels, width, height);
  clearOfMarkers(point, width, height);
  placed.push(point);
  return point;
}

/**
 * Off-screen markers: a lit chevron at the screen edge pointing at each partner (and at the
 * furnace a tow is headed for), so the pair always knows where the other one is. A desktop adds the
 * name; how far is said once, in the roster (and the tow's in the pilot panel). A phone's chevron
 * stands alone in its owner's color, for its sky is small, until a partner needs a rescue. A
 * partner hidden under a HUD panel gets one at that panel's edge. Markers slide along
 * the edge to stay clear of the HUD panels.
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
  const px = compact ? 12 : 13;
  ctx.save();
  for (const marker of markers) {
    project(screen, marker.position);
    const hidden =
      marker.kind === 'destination'
        ? inMarkerView(screen.x, screen.y, viewport)
          ? null
          : 'off-screen'
        : partnerHidden(screen.x, screen.y, marker.radius * worldScale, viewport, covers);
    if (hidden === null) {
      continue;
    }
    // A partner flying under a panel is as hidden as one off-screen: beacon at the panel's edge.
    const point =
      hidden === 'off-screen'
        ? edgePoint(originX, originY, screen.x, screen.y, viewport.width, viewport.height)
        : panelEntry(originX, originY, screen.x, screen.y, hidden);
    clearOfPanels(point, panels, viewport.width, viewport.height);
    clearOfMarkers(point, viewport.width, viewport.height);
    placed.push(point);
    const bearing = Math.atan2(screen.y - originY, screen.x - originX);
    const ink = marker.kind === 'downed-partner' ? RESCUE_INK : marker.color;
    const pulse = marker.kind === 'downed-partner' ? 0.5 + 0.5 * Math.sin(now / 150) : 0;
    const size = (compact ? 8 : 9) * (1 + pulse * 0.25);

    // Halo disc, then the chevron with a lit edge.
    ctx.beginPath();
    ctx.arc(point.x, point.y, size + 5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 8, 20, 0.72)';
    ctx.fill();
    ctx.strokeStyle = hexToRgba(ink, 0.55 + 0.4 * pulse);
    ctx.lineWidth = 1.25;
    ctx.stroke();
    if (marker.kind === 'destination') {
      // A furnace destination wears a small flame-gold diamond instead of a crew chevron.
      ctx.beginPath();
      ctx.moveTo(point.x + Math.cos(bearing) * size, point.y + Math.sin(bearing) * size);
      ctx.lineTo(
        point.x + Math.cos(bearing + 2.3) * size * 0.7,
        point.y + Math.sin(bearing + 2.3) * size * 0.7
      );
      ctx.lineTo(
        point.x - Math.cos(bearing) * size * 0.25,
        point.y - Math.sin(bearing) * size * 0.25
      );
      ctx.lineTo(
        point.x + Math.cos(bearing - 2.3) * size * 0.7,
        point.y + Math.sin(bearing - 2.3) * size * 0.7
      );
      ctx.closePath();
      ctx.fillStyle = ink;
      ctx.fill();
    } else {
      chevron(ctx, point.x, point.y, size, bearing, ink);
    }

    labels.reserve(point.x, point.y, (size + 5) * 2, (size + 5) * 2);
    const downed = marker.kind === 'downed-partner';
    if (compact && !downed) {
      continue;
    }
    // The name on a plate: inward from the edge, or along it when something is there.
    const text = downed ? `RESCUE ${marker.label.toUpperCase()}` : marker.label;
    const plate = plateLabel(ctx, [{ text, px, ink }], ink);
    labels.request({
      id: `beacon:${marker.id}`,
      rank: LABEL_RANK.beacon,
      width: plate.width,
      height: plate.height,
      spots: beaconSpots(point, size + 9, plate.width, plate.height),
      paint: plate.paint,
    });
  }
  ctx.restore();
}

/** Beside a beacon, starting on the side away from its edge. */
function beaconSpots(
  point: EdgePoint,
  gap: number,
  width: number,
  height: number
): Array<{ x: number; y: number }> {
  const right = { x: point.x + gap + width / 2, y: point.y };
  const left = { x: point.x - gap - width / 2, y: point.y };
  const under = { x: point.x, y: point.y + gap + height / 2 };
  const over = { x: point.x, y: point.y - gap - height / 2 };
  switch (point.edge) {
    case 'left':
      return [right, under, over];
    case 'right':
      return [left, under, over];
    case 'top':
      return [under, right, left];
    case 'bottom':
      return [over, right, left];
    default:
      throw new Error(`Unknown screen edge: ${point.edge satisfies never}`);
  }
}
