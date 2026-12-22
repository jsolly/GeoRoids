import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
import { type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
import type { HudMarker } from './hudModel';
import { chevron, formatRange, HUD_INK, type HudRect, RESCUE_INK } from './hudStyle';

const EDGE = 30;
// Room for the halo and the two-line label beside it, so neither touches a panel.
const OBSTACLE_MARGIN = 22;

/** Two edge markers closer than this along the edge stack instead of overprinting. */
const MARKER_SPACING = 38;

const screen = { x: 0, y: 0 };
const placed: EdgePoint[] = [];

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

interface EdgePoint {
  x: number;
  y: number;
  edge: 'top' | 'bottom' | 'left' | 'right';
}

/**
 * True when a screen point is far enough inside the viewport to be drawn where it is. A partner
 * outside it gets an edge marker instead of an in-world tag, never both.
 */
export function inMarkerView(
  x: number,
  y: number,
  viewport: { width: number; height: number }
): boolean {
  return x >= EDGE && x <= viewport.width - EDGE && y >= EDGE && y <= viewport.height - EDGE;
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

const PARTNER_TAG_REACH = { phone: 36, desktop: 48 } as const;
/**
 * How far around a partner's screen point their in-world tag (hull ring, percentage, nameplate)
 * reaches. Within this of a panel the tag would overlap the glass, so the partner gets a beacon at
 * the panel's edge instead; the tags and the markers share it so a partner always has exactly one.
 */
export function partnerTagReach(compact: boolean): number {
  return PARTNER_TAG_REACH[compact ? 'phone' : 'desktop'];
}

/**
 * The HUD panel a screen point (with `reach` around it) sits under, if any. A partner under a
 * panel loses their in-world tag and gets a beacon at the panel's edge instead.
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

/** Slide a marker along its edge until it clears every HUD panel. */
function clearOfPanels(
  point: EdgePoint,
  panels: readonly HudRect[],
  width: number,
  height: number
) {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const panel of panels) {
      const x0 = panel.x - OBSTACLE_MARGIN;
      const x1 = panel.x + panel.width + OBSTACLE_MARGIN;
      const y0 = panel.y - OBSTACLE_MARGIN;
      const y1 = panel.y + panel.height + OBSTACLE_MARGIN;
      if (point.x < x0 || point.x > x1 || point.y < y0 || point.y > y1) {
        continue;
      }
      if (point.edge === 'top' || point.edge === 'bottom') {
        const leftFree = x0 > EDGE;
        const rightFree = x1 < width - EDGE;
        if (!(leftFree || rightFree)) {
          // A band as wide as the screen (the phone's control row): rise above it or drop below.
          point.y = point.edge === 'bottom' ? y0 : y1;
        } else {
          const toLeft = point.x - x0;
          const toRight = x1 - point.x;
          point.x = leftFree && (toLeft < toRight || !rightFree) ? x0 : x1;
        }
      } else {
        const toTop = point.y - y0;
        const toBottom = y1 - point.y;
        point.y = toTop < toBottom && y0 > EDGE ? y0 : y1 < height - EDGE ? y1 : y0;
      }
      moved = true;
    }
    if (!moved) {
      return;
    }
  }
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

/**
 * Off-screen markers: a lit chevron at the screen edge pointing at each partner (and at the
 * furnace a tow is headed for), with a name and range, so the pair always knows where the other
 * one is. A partner hidden under a HUD panel gets one at that panel's edge. Markers slide along
 * the edge to stay clear of the HUD panels.
 */
export function drawEdgeMarkers(
  ctx: CanvasRenderingContext2D,
  labels: HudLabels,
  markers: readonly HudMarker[],
  project: WorldToScreen,
  origin: Position,
  viewport: { width: number; height: number },
  panels: readonly HudRect[],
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
  placed.length = 0;
  ctx.save();
  for (const marker of markers) {
    project(screen, marker.position);
    const onScreen = inMarkerView(screen.x, screen.y, viewport);
    // A partner flying under a panel is as hidden as one off-screen: beacon at the panel's edge.
    const covering =
      onScreen && marker.kind !== 'destination'
        ? panelCovering(screen.x, screen.y, partnerTagReach(compact), panels)
        : null;
    if (onScreen && !covering) {
      continue;
    }
    const point = covering
      ? panelEntry(originX, originY, screen.x, screen.y, covering)
      : edgePoint(originX, originY, screen.x, screen.y, viewport.width, viewport.height);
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

    // Name and range on one plate: inward from the edge, or along it when something is there.
    const plate = plateLabel(
      ctx,
      [
        { text: marker.label, px, ink },
        {
          text:
            marker.kind === 'downed-partner'
              ? `RESCUE, ${formatRange(marker.distance)}`
              : formatRange(marker.distance),
          px: px - 1,
          ink: HUD_INK.text,
        },
      ],
      ink
    );
    labels.reserve(point.x, point.y, (size + 5) * 2, (size + 5) * 2);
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
