import type { RESOURCES } from '../../../shared/economy';
import type { ShipKitId } from '../../../shared-types';
import { getKitHullOutline, projectHullPolyline } from '../../entities/ship/hullOutlines';
import { hexToRgba } from '../../utils/colorUtils';
import type { HudEvent } from './hudModel';
import { HUD_INK } from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

type Resource = (typeof RESOURCES)[number];

/** A four-point star for points. */
export function pointsIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? s : s * 0.38;
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  ctx.fillStyle = HUD_INK.points;
  ctx.fill();
  // The lit upper-left facet.
  ctx.beginPath();
  ctx.moveTo(cx, cy - s);
  ctx.lineTo(cx - s * 0.38 * Math.SQRT1_2, cy - s * 0.38 * Math.SQRT1_2);
  ctx.lineTo(cx - s, cy);
  ctx.lineTo(cx, cy);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.fill();
}

/** Each ore keeps its own silhouette in the color the radar uses for it. */
export function oreIcon(
  ctx: CanvasRenderingContext2D,
  ore: Resource,
  cx: number,
  cy: number,
  s: number
): void {
  const ink = asteroidMapInk(ore);
  ctx.fillStyle = hexToRgba(ink, 0.32);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (ore === 'crystal') {
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s * 0.75, cy - s * 0.2);
    ctx.lineTo(cx, cy + s);
    ctx.lineTo(cx - s * 0.75, cy - s * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.moveTo(cx - s * 0.75, cy - s * 0.2);
    ctx.lineTo(cx + s * 0.75, cy - s * 0.2);
    ctx.stroke();
    return;
  }
  if (ore === 'ice') {
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 2;
      const px = cx + Math.cos(a) * s;
      const py = cy + Math.sin(a) * s;
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.moveTo(cx, cy - s * 0.55);
    ctx.lineTo(cx, cy + s * 0.55);
    ctx.moveTo(cx - s * 0.48, cy - s * 0.28);
    ctx.lineTo(cx + s * 0.48, cy + s * 0.28);
    ctx.moveTo(cx + s * 0.48, cy - s * 0.28);
    ctx.lineTo(cx - s * 0.48, cy + s * 0.28);
    ctx.stroke();
    return;
  }
  if (ore === 'metal') {
    // An ingot seen from the front.
    ctx.moveTo(cx - s * 0.6, cy - s * 0.55);
    ctx.lineTo(cx + s * 0.6, cy - s * 0.55);
    ctx.lineTo(cx + s, cy + s * 0.55);
    ctx.lineTo(cx - s, cy + s * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    return;
  }
  // Rubble: three loose stones.
  for (const [dx, dy, r] of [
    [-0.42, 0.3, 0.5],
    [0.45, 0.35, 0.45],
    [0.02, -0.4, 0.48],
  ] as const) {
    ctx.moveTo(cx + (dx + r) * s, cy + dy * s);
    ctx.arc(cx + dx * s, cy + dy * s, r * s, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
}

/** A check mark for a met requirement. */
export function checkMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  ink: string
) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - s, cy);
  ctx.lineTo(cx - s * 0.25, cy + s * 0.7);
  ctx.lineTo(cx + s, cy - s * 0.7);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

/** The pilot's kit silhouette, nose up, lit from the upper left with a rim in the crew color. */
export function kitGlyph(
  ctx: CanvasRenderingContext2D,
  kitId: ShipKitId,
  cx: number,
  cy: number,
  size: number,
  ink: string,
  heading = Math.PI / 2
): void {
  const outline = getKitHullOutline(kitId);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const hull = projectHullPolyline(cx, cy, size, heading, outline.hull);
  ctx.beginPath();
  hull.forEach((point, index) => {
    if (index === 0) {
      ctx.moveTo(point.x, point.y);
    } else {
      ctx.lineTo(point.x, point.y);
    }
  });
  if (outline.hull.closed) {
    ctx.closePath();
    const gradient = ctx.createLinearGradient(cx - size, cy - size, cx + size * 0.6, cy + size);
    gradient.addColorStop(0, hexToRgba(ink, 0.95));
    gradient.addColorStop(1, hexToRgba(ink, 0.28));
    ctx.fillStyle = gradient;
    ctx.fill();
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1, size * 0.09);
  ctx.stroke();
  for (const extra of outline.extras) {
    const points = projectHullPolyline(cx, cy, size, heading, extra);
    ctx.beginPath();
    points.forEach((point, index) => {
      if (index === 0) {
        ctx.moveTo(point.x, point.y);
      } else {
        ctx.lineTo(point.x, point.y);
      }
    });
    if (extra.closed) {
      ctx.closePath();
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** A faceted hexagonal badge, lit from the upper left, framing a kit glyph. */
export function kitBadge(
  ctx: CanvasRenderingContext2D,
  kitId: ShipKitId,
  cx: number,
  cy: number,
  r: number,
  ink: string,
  alert = 0
): void {
  ctx.save();
  const corners: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 - Math.PI / 2;
    corners.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  // Six facets shaded by how much each faces the upper-left key light.
  for (let i = 0; i < 6; i++) {
    const [ax, ay] = corners[i] ?? [cx, cy];
    const [bx, by] = corners[(i + 1) % 6] ?? [cx, cy];
    const mx = (ax + bx) / 2 - cx;
    const my = (ay + by) / 2 - cy;
    const facing = (-0.55 * mx - 0.62 * my) / Math.max(1e-6, Math.hypot(mx, my));
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.closePath();
    const light = 0.5 + 0.5 * facing;
    ctx.fillStyle = `rgba(${Math.round(18 + light * 30)}, ${Math.round(28 + light * 40)}, ${Math.round(48 + light * 52)}, 0.95)`;
    ctx.fill();
  }
  ctx.beginPath();
  corners.forEach(([x, y], index) => {
    if (index === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.closePath();
  ctx.strokeStyle = hexToRgba(alert > 0.05 ? HUD_INK.danger : ink, 0.85);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Inner glow disc behind the glyph.
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(ink, 0.1);
  ctx.fill();
  ctx.restore();
  kitGlyph(ctx, kitId, cx, cy + r * 0.04, r * 0.56, ink);
}

/** Small event icons for the event line. */
export function eventIcon(
  ctx: CanvasRenderingContext2D,
  icon: HudEvent['icon'] | 'hull',
  cx: number,
  cy: number,
  s: number,
  ink: string
): void {
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (icon === 'meteors') {
    // A burning rock with a trail toward the upper right.
    ctx.beginPath();
    ctx.arc(cx - s * 0.3, cy + s * 0.3, s * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.05, cy + s * 0.0);
    ctx.lineTo(cx + s * 0.9, cy - s * 0.9);
    ctx.moveTo(cx - s * 0.5, cy - s * 0.2);
    ctx.lineTo(cx + s * 0.3, cy - s);
    ctx.moveTo(cx + s * 0.15, cy + s * 0.35);
    ctx.lineTo(cx + s, cy - s * 0.35);
    ctx.stroke();
  } else if (icon === 'swarm') {
    // A spider: body and four leg pairs.
    ctx.beginPath();
    ctx.ellipse(cx, cy, s * 0.32, s * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    for (const side of [-1, 1]) {
      for (const [y0, y1] of [
        [-0.25, -0.85],
        [-0.05, -0.3],
        [0.1, 0.35],
        [0.25, 0.9],
      ] as const) {
        ctx.moveTo(cx + side * s * 0.25, cy + y0 * s);
        ctx.lineTo(cx + side * s * 0.95, cy + y1 * s);
      }
    }
    ctx.stroke();
  } else {
    // Hull: a warning triangle with a bang.
    ctx.beginPath();
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s, cy + s * 0.8);
    ctx.lineTo(cx - s, cy + s * 0.8);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - s * 0.35);
    ctx.lineTo(cx, cy + s * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + s * 0.52, s * 0.09, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A tow-cable glyph: a hook on a short line. */
export function towIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  ink: string
) {
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - s, cy - s * 0.6);
  ctx.lineTo(cx + s * 0.1, cy + s * 0.1);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + s * 0.4, cy + s * 0.4, s * 0.45, Math.PI * 1.15, Math.PI * 0.6, false);
  ctx.stroke();
  ctx.restore();
}

/** A cargo crate glyph. */
export function crateIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  ink: string
) {
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.fillStyle = hexToRgba(ink, 0.3);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.rect(cx - s, cy - s * 0.8, s * 2, s * 1.6);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - s, cy - s * 0.8);
  ctx.lineTo(cx + s, cy + s * 0.8);
  ctx.moveTo(cx + s, cy - s * 0.8);
  ctx.lineTo(cx - s, cy + s * 0.8);
  ctx.stroke();
  ctx.restore();
}
