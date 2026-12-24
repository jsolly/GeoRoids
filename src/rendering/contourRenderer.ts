import type { Position } from '../../shared-types';
import { PALETTE, VISUAL } from '../constants';
import type { ContourSegment } from '../physics/terrain/contourSegments';
import type { ContourLevel } from '../physics/terrain/contours';
import { currentTerrainFloor, getTerrainContours } from '../physics/terrain/terrainSession';
import { hexToRgba } from '../utils/colorUtils';
import { createContourQuery } from './contourSpatialIndex';
import type { PlayfieldSize } from './playfieldCamera';

const contourPathCache = new WeakMap<readonly ContourSegment[], Path2D>();
const playfieldCandidates = createContourQuery();

/**
 * The same local candidate sequence feeds the Canvas and GPU rear layers: the
 * patch's hairlines (half-integer indices, never lockable) first, then its contours.
 */
export function visibleContourLayers(
  shipPosition: Position,
  viewport: Readonly<PlayfieldSize>,
  scale: number
) {
  const pad = 32;
  const viewRadius =
    Math.hypot(viewport.width / 2, viewport.height / 2) / Math.max(scale, Number.EPSILON) +
    pad / Math.max(scale, Number.EPSILON);
  const levels = getTerrainContours(shipPosition, viewRadius);
  const hairlines = currentTerrainFloor()?.hairlines ?? [];
  const view = {
    ...shipPosition,
    width: viewport.width,
    height: viewport.height,
    scale,
    pad,
  };
  const visible = (set: readonly ContourLevel[]) =>
    set.map((level, ordinal) => ({
      index: level.index,
      rails: level.rails,
      segments: playfieldCandidates(set, ordinal, view),
    }));
  return [...visible(hairlines), ...visible(levels)];
}

/** Shared native painter for ordinary Canvas frames and subpixel GPU-frame contours. */
export function drawContourLayers(
  ctx: CanvasRenderingContext2D,
  shipPosition: Position,
  viewport: Readonly<PlayfieldSize>,
  scale: number,
  levels: readonly { index: number; segments: readonly ContourSegment[] }[]
): number {
  if (levels.length === 0) {
    return 0;
  }
  let submittedSegments = 0;

  ctx.save();
  try {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const level of levels) {
      const isIndex = level.index % VISUAL.CONTOUR_INDEX_EVERY === 0;
      ctx.strokeStyle = hexToRgba(
        PALETTE.CONTOUR,
        isIndex ? VISUAL.CONTOUR_INDEX_ALPHA : VISUAL.CONTOUR_ALPHA
      );
      ctx.lineWidth = VISUAL.CONTOUR_STROKE_WIDTH;
      ctx.beginPath();

      const candidates = level.segments;
      if (candidates.length === 0) {
        continue;
      }

      let path = contourPathCache.get(candidates);
      if (!path) {
        path = new Path2D();
        for (const segment of candidates) {
          path.moveTo(segment.ax, segment.ay);
          path.lineTo(segment.bx, segment.by);
        }
        contourPathCache.set(candidates, path);
      }

      ctx.save();
      try {
        ctx.translate(viewport.width / 2, viewport.height / 2);
        ctx.scale(scale, scale);
        ctx.translate(-shipPosition.x, -shipPosition.y);
        ctx.lineWidth = VISUAL.CONTOUR_STROKE_WIDTH / scale;
        ctx.stroke(path);
        submittedSegments += candidates.length;
      } finally {
        ctx.restore();
      }
    }
  } finally {
    ctx.restore();
  }
  return submittedSegments;
}
