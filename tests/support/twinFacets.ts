import { CanvasSceneRenderer } from '../../src/rendering/scene/canvasSceneRenderer';
import type { SceneFrame } from '../../src/rendering/scene/sceneFrame';

interface Point {
  x: number;
  y: number;
}

/**
 * Paint `frame` through the Canvas 2D twin's real paint path and return every
 * corner it drew for lit rocks and meshes, in world units. Drop shadows and
 * every other layer are left out.
 */
export function twinFacetCorners(frame: SceneFrame): Point[] {
  const canvas = document.createElement('canvas');
  canvas.width = frame.view.width;
  canvas.height = frame.view.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Missing twin canvas');
  }
  const twin = new CanvasSceneRenderer();
  const painters = twin as unknown as Record<
    'paintRocks' | 'paintMeshes',
    (...args: unknown[]) => void
  >;
  const state = { recording: false };
  const record =
    (paint: (...args: unknown[]) => void) =>
    (...args: unknown[]): void => {
      state.recording = true;
      try {
        paint(...args);
      } finally {
        state.recording = false;
      }
    };
  painters.paintRocks = record(painters.paintRocks.bind(twin));
  painters.paintMeshes = record(painters.paintMeshes.bind(twin));
  const corners: Point[] = [];
  const moveTo = ctx.moveTo.bind(ctx);
  const lineTo = ctx.lineTo.bind(ctx);
  ctx.moveTo = (x, y) => {
    if (state.recording) {
      corners.push({ x, y });
    }
    moveTo(x, y);
  };
  ctx.lineTo = (x, y) => {
    if (state.recording) {
      corners.push({ x, y });
    }
    lineTo(x, y);
  };
  twin.render(ctx, frame, 1);
  return corners;
}

/** Farthest drawn corner within `window` world units of a centre. */
export function drawnReach(
  corners: readonly Point[],
  centre: Point,
  window: number
): { reach: number; corners: number } {
  let reach = 0;
  let count = 0;
  for (const corner of corners) {
    const distance = Math.hypot(corner.x - centre.x, corner.y - centre.y);
    if (distance <= window) {
      reach = Math.max(reach, distance);
      count += 1;
    }
  }
  return { reach, corners: count };
}
