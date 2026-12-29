import { exploredCells } from '../../shared/exploration';
import { WORLD } from '../../shared/world';
import type { ExplorationTile, Position } from '../../shared-types';
import { releaseBitmap, resizeBitmap } from '../rendering/bitmapBudget';

/** World units per charted cell; the server reveals ground a cell at a time. */
const CELL = 125;
const GRID = (WORLD.radius * 2) / CELL;
/** Screen pixels per fog texel: the browser's smoothing carries the soft edge between them. */
const TEXEL = 4;
/** Charted ground, and the brighter shore where it meets the dark. */
const GROUND = [20, 41, 68] as const;
const SHORE = [66, 122, 164] as const;

/** The blurred chart's value where the shoreline runs. */
const SHORELINE = 0.5;

export interface MapFogView {
  width: number;
  height: number;
  scale: number;
  center: Position;
}

function smoothstep(low: number, high: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

/**
 * The charted ground as one smooth lit shape. The server's square cells are blurred once per
 * chart change, and the window on screen is cut out of that field along a single soft shoreline,
 * so the map shows a coast at every zoom and never a staircase of cells.
 */
export class MapFog {
  private field: Uint8Array | null = null;
  private source: readonly ExplorationTile[] | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private image: ImageData | null = null;
  private baked = '';

  /** Paints the chart; true when it covers other ground than the last one drawn. */
  draw(
    ctx: CanvasRenderingContext2D,
    tiles: readonly ExplorationTile[],
    view: MapFogView
  ): boolean {
    const recharted = this.source !== tiles;
    if (recharted) {
      this.field = blurredField(tiles);
      this.source = tiles;
      this.baked = '';
    }
    const columns = Math.ceil(view.width / TEXEL) + 1;
    const rows = Math.ceil(view.height / TEXEL) + 1;
    this.canvas ??= document.createElement('canvas');
    if (!resizeBitmap(this.canvas, columns, rows, 'map-fog', 'cache')) {
      return recharted;
    }
    const key = `${columns}x${rows}:${view.scale}:${view.center.x},${view.center.y}`;
    if (key !== this.baked) {
      this.bake(columns, rows, view);
      this.baked = key;
    }
    // Plain smoothing looks the same here. 'high' asks the browser for a cubic shader nothing else
    // in play uses, and building it froze the first map a pilot opened for half a second.
    ctx.drawImage(this.canvas, 0, 0, columns * TEXEL, rows * TEXEL);
    return recharted;
  }

  /** Whether a world point is on charted ground, inside the shoreline as it is painted. */
  charted(x: number, y: number): boolean {
    const { field } = this;
    return (
      field !== null &&
      sample(field, (x + WORLD.radius) / CELL - 0.5, (y + WORLD.radius) / CELL - 0.5) > SHORELINE
    );
  }

  private bake(columns: number, rows: number, view: MapFogView): void {
    const context = this.canvas?.getContext('2d');
    const { field } = this;
    if (!context || !field) {
      return;
    }
    if (this.image?.width !== columns || this.image.height !== rows) {
      this.image = context.createImageData(columns, rows);
    }
    const { data } = this.image;
    const step = TEXEL / view.scale / CELL;
    const left = (view.center.x - view.width / 2 / view.scale + WORLD.radius) / CELL - 0.5;
    const top = (view.center.y - view.height / 2 / view.scale + WORLD.radius) / CELL - 0.5;
    let at = 0;
    for (let row = 0; row < rows; row += 1) {
      const y = top + (row + 0.5) * step;
      for (let column = 0; column < columns; column += 1) {
        const value = sample(field, left + (column + 0.5) * step, y);
        const ground = smoothstep(0.34, SHORELINE, value);
        // The shore glows just inside the edge and settles into the ground.
        const shore = ground * (1 - smoothstep(0.46, 0.68, value));
        data[at] = GROUND[0] + (SHORE[0] - GROUND[0]) * shore;
        data[at + 1] = GROUND[1] + (SHORE[1] - GROUND[1]) * shore;
        data[at + 2] = GROUND[2] + (SHORE[2] - GROUND[2]) * shore;
        data[at + 3] = 235 * ground;
        at += 4;
      }
    }
    context.putImageData(this.image, 0, 0);
  }

  dispose(): void {
    if (this.canvas) {
      releaseBitmap(this.canvas);
    }
    this.canvas = null;
    this.image = null;
    this.field = null;
    this.source = null;
    this.baked = '';
  }
}

/** Bilinear read of the field, 0..1; outside the grid is dark. */
function sample(field: Uint8Array, x: number, y: number): number {
  const column = Math.floor(x);
  const row = Math.floor(y);
  if (column < 0 || row < 0 || column >= GRID - 1 || row >= GRID - 1) {
    return 0;
  }
  const fx = x - column;
  const fy = y - row;
  const at = row * GRID + column;
  const upper = (field[at] ?? 0) * (1 - fx) + (field[at + 1] ?? 0) * fx;
  const lower = (field[at + GRID] ?? 0) * (1 - fx) + (field[at + GRID + 1] ?? 0) * fx;
  return (upper * (1 - fy) + lower * fy) / 255;
}

/** One byte per cell, blurred twice over a 3x3 box, inside the charted bounds only. */
function blurredField(tiles: readonly ExplorationTile[]): Uint8Array {
  let field = new Uint8Array(GRID * GRID);
  let minColumn = GRID;
  let maxColumn = 0;
  let minRow = GRID;
  let maxRow = 0;
  for (const cell of exploredCells(tiles)) {
    field[cell] = 255;
    const column = cell % GRID;
    const row = Math.floor(cell / GRID);
    minColumn = Math.min(minColumn, column);
    maxColumn = Math.max(maxColumn, column);
    minRow = Math.min(minRow, row);
    maxRow = Math.max(maxRow, row);
  }
  for (let pass = 0; pass < 2; pass += 1) {
    const out = new Uint8Array(GRID * GRID);
    for (let row = Math.max(1, minRow - 2); row <= Math.min(GRID - 2, maxRow + 2); row += 1) {
      for (
        let column = Math.max(1, minColumn - 2);
        column <= Math.min(GRID - 2, maxColumn + 2);
        column += 1
      ) {
        const at = row * GRID + column;
        let sum = 0;
        for (const line of [at - GRID, at, at + GRID]) {
          sum += (field[line - 1] ?? 0) + (field[line] ?? 0) + (field[line + 1] ?? 0);
        }
        out[at] = sum / 9;
      }
    }
    field = out;
  }
  return field;
}
