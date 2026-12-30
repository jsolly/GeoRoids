import { createHeightGrid, type Heightfield } from '../../shared/heightfield';
import { TERRAIN } from '../../shared/terrainConfig';
import { getTerrainField } from '../../shared/terrainField';
import type { Position } from '../../shared-types';
import { type ContourLevel, marchHeightGrid } from '../physics/terrain/contours';

/** The chart's floor is marched one square of ground at a time, as the window first shows it. */
const TILE = 4000;
const TILE_CELLS = 72;
/** Tiles marched in one frame: opening the chart fills it over a few frames without a stall. */
const TILES_PER_FRAME = 2;
/** Tiles kept; the widest window that still shows contours needs fewer. */
const MAX_TILES = 48;
/** Every fourth level is drawn brighter, as on a survey sheet. */
const INDEX_EVERY = 4;
/** Contours fade in between these scales (pixels per world unit): closer together they are mush. */
const FADE_FROM = 0.05;
const FADE_FULL = 0.11;
const INK = '148, 205, 240';

interface Tile {
  levels: ContourLevel[];
  /** The lines inside charted ground, in world units; null until drawn on the current chart. */
  paths: { fine: Path2D; index: Path2D } | null;
  usedAt: number;
}

/**
 * The contour floor as the crew has charted it. The chart shows the same rails the playfield
 * does, so a pilot recognises ground they have flown and sees where the next rail leads; ground
 * nobody has charted stays dark.
 */
export class MapContours {
  private readonly tiles = new Map<string, Tile>();
  private field: Heightfield | null = null;
  private frame = 0;

  /** Forget which lines are charted; the marched ground itself is kept. */
  rechart(): void {
    for (const tile of this.tiles.values()) {
      tile.paths = null;
    }
  }

  draw(
    ctx: CanvasRenderingContext2D,
    view: { width: number; height: number; scale: number; center: Position },
    charted: (x: number, y: number) => boolean
  ): void {
    const strength = Math.min(1, (view.scale - FADE_FROM) / (FADE_FULL - FADE_FROM));
    if (strength <= 0) {
      return;
    }
    const field = getTerrainField();
    if (this.field !== field) {
      this.tiles.clear();
      this.field = field;
    }
    this.frame += 1;
    const halfWidth = view.width / 2 / view.scale;
    const halfHeight = view.height / 2 / view.scale;
    let budget = TILES_PER_FRAME;
    ctx.save();
    ctx.translate(view.width / 2, view.height / 2);
    ctx.scale(view.scale, view.scale);
    ctx.translate(-view.center.x, -view.center.y);
    for (
      let row = Math.floor((view.center.y - halfHeight) / TILE);
      row * TILE < view.center.y + halfHeight;
      row += 1
    ) {
      for (
        let column = Math.floor((view.center.x - halfWidth) / TILE);
        column * TILE < view.center.x + halfWidth;
        column += 1
      ) {
        const key = `${column}:${row}`;
        let tile = this.tiles.get(key);
        if (tile === undefined) {
          if (budget === 0 || !tileCharted(column, row, charted)) {
            continue;
          }
          budget -= 1;
          tile = { levels: march(field, column, row), paths: null, usedAt: 0 };
          this.tiles.set(key, tile);
        }
        tile.usedAt = this.frame;
        tile.paths ??= chartedPaths(tile.levels, charted);
        ctx.strokeStyle = `rgba(${INK}, ${0.17 * strength})`;
        ctx.lineWidth = 1 / view.scale;
        ctx.stroke(tile.paths.fine);
        ctx.strokeStyle = `rgba(${INK}, ${0.38 * strength})`;
        ctx.lineWidth = 1.3 / view.scale;
        ctx.stroke(tile.paths.index);
      }
    }
    ctx.restore();
    this.trim();
  }

  private trim(): void {
    if (this.tiles.size <= MAX_TILES) {
      return;
    }
    for (const [key, tile] of this.tiles) {
      if (tile.usedAt !== this.frame) {
        this.tiles.delete(key);
      }
    }
  }
}

/** Whether any of a tile's ground is charted, looked up on a coarse lattice. */
function tileCharted(
  column: number,
  row: number,
  charted: (x: number, y: number) => boolean
): boolean {
  const step = TILE / 32;
  for (let y = 0; y <= TILE; y += step) {
    for (let x = 0; x <= TILE; x += step) {
      if (charted(column * TILE + x, row * TILE + y)) {
        return true;
      }
    }
  }
  return false;
}

function march(field: Heightfield, column: number, row: number): ContourLevel[] {
  const bounds = {
    cx: (column + 0.5) * TILE,
    cy: (row + 0.5) * TILE,
    radius: TILE / 2,
  };
  return marchHeightGrid(
    field,
    createHeightGrid(field, TILE_CELLS, bounds),
    TILE_CELLS,
    TERRAIN.CONTOUR_INTERVAL,
    bounds
  );
}

function chartedPaths(
  levels: readonly ContourLevel[],
  charted: (x: number, y: number) => boolean
): { fine: Path2D; index: Path2D } {
  const paths = { fine: new Path2D(), index: new Path2D() };
  for (const level of levels) {
    const path = level.index % INDEX_EVERY === 0 ? paths.index : paths.fine;
    for (const segment of level.segments) {
      if (charted(segment.ax, segment.ay)) {
        path.moveTo(segment.ax, segment.ay);
        path.lineTo(segment.bx, segment.by);
      }
    }
  }
  return paths;
}
