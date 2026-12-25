import { GAME } from '../../shared/constants/gameplay';
import { SURGE_LIFETIME_FRAMES, surgeRingRadius } from '../../shared/surgeRock';
import type { Position } from '../../shared-types';
import { PALETTE } from '../constants';
import { canvasManager } from './canvasSurface';
import type { DrawingContext } from './drawingContext';

/** Dense isochrons: tight contour lines trailing the authoritative front. */
const RING_LINES = 5;
const RING_SPACING = 9;
const RING_SEGMENTS = 72;
const RING_WOBBLE = 2.5;
const MAX_RINGS = 8;

interface NotedRing {
  origin: Position;
  startedAt: number;
}

let rings: NotedRing[] = [];

/** A server `surgeRing` event: the ring starts expanding when it arrives. */
export function noteSurgeRing(origin: Position, now = performance.now()): void {
  rings.push({ origin: { x: origin.x, y: origin.y }, startedAt: now });
  if (rings.length > MAX_RINGS) {
    rings = rings.slice(-MAX_RINGS);
  }
}

/** A new session or world never inherits an old ring. */
export function clearSurgeRings(): void {
  rings = [];
}

/**
 * Paint one ring at `radius` screen pixels. `progress` runs 0→1 over the
 * ring's life and fades the band; `scale` converts world spacing to pixels.
 */
export function drawSurgeRingArtwork(
  ctx: DrawingContext,
  center: Position,
  radius: number,
  progress: number,
  scale: number
): void {
  if (!(radius > 0) || !Number.isFinite(radius) || !(scale > 0)) {
    return;
  }
  const fade = Math.max(0, Math.min(1, 1 - progress));
  ctx.save();
  ctx.strokeStyle = PALETTE.SURGE;
  ctx.lineWidth = 1.1;
  ctx.lineJoin = 'round';
  for (let line = 0; line < RING_LINES; line++) {
    const lineRadius = radius - line * RING_SPACING * scale;
    if (lineRadius <= 0) {
      break;
    }
    ctx.globalAlpha = fade * (0.85 - (line / RING_LINES) * 0.6);
    ctx.beginPath();
    for (let step = 0; step <= RING_SEGMENTS; step++) {
      const angle = (step / RING_SEGMENTS) * Math.PI * 2;
      const wobble = Math.sin(angle * 5 + line * 1.3) * RING_WOBBLE * scale;
      const x = center.x + Math.cos(angle) * (lineRadius + wobble);
      const y = center.y + Math.sin(angle) * (lineRadius + wobble);
      if (step === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** World-layer painter for every live ring near the viewer. */
export function drawSurgeRings(viewer: Position, now = performance.now()): void {
  if (rings.length === 0) {
    return;
  }
  const lifetimeMs = (SURGE_LIFETIME_FRAMES * 1000) / GAME.FPS;
  rings = rings.filter((ring) => now - ring.startedAt < lifetimeMs);
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }
  const scale = canvasManager.getPlayfieldScale();
  const viewport = canvasManager.getViewportSize();
  for (const ring of rings) {
    const frames = (Math.max(0, now - ring.startedAt) * GAME.FPS) / 1000;
    const radius = surgeRingRadius(frames) * scale;
    const at = canvasManager.worldToScreen(ring.origin, viewer);
    const reach = radius + RING_WOBBLE * scale;
    if (
      at.x + reach < 0 ||
      at.y + reach < 0 ||
      at.x - reach > viewport.width ||
      at.y - reach > viewport.height
    ) {
      continue;
    }
    drawSurgeRingArtwork(ctx, at, radius, frames / SURGE_LIFETIME_FRAMES, scale);
  }
}
