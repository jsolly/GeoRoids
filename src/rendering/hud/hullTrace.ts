import type { Ship } from '../../entities/ship/Ship';
import { HULL_MAP, HULL_REACH, type ShipBake } from '../scene/shipPictures';
import { drawnHull } from '../scene/shipScene';

/** Texels of a hull's picture to one cell of its trace: about a pixel in play. */
const CELL = 4;
const SIDE = HULL_MAP / CELL;
/** Covered share, spread over the cells round it, that counts as hull: low, so the line stands just clear. */
const EDGE = 0.14;
const SPREAD = 2;

/** The outline of each baked hull as loose segments `x0, y0, x1, y1` in model units. */
const traces = new WeakMap<ShipBake, Float32Array>();

/** Add the outline of the hull `ship` is drawn with, `x`, `y` and `worldScale` in the units of `ctx`. */
export function traceHull(
  ctx: CanvasRenderingContext2D,
  ship: Ship,
  x: number,
  y: number,
  worldScale: number
): void {
  const hull = drawnHull(ship);
  if (!hull) {
    return;
  }
  let segments = traces.get(hull.bake);
  if (!segments) {
    segments = outline(hull.bake);
    traces.set(hull.bake, segments);
  }
  const cos = Math.cos(ship.angle) * hull.scale * worldScale;
  const sin = Math.sin(ship.angle) * hull.scale * worldScale;
  for (let i = 0; i < segments.length; i += 2) {
    const fore = segments[i] as number;
    const across = segments[i + 1] as number;
    const px = x + cos * fore + sin * across;
    const py = y - sin * fore + cos * across;
    if (i % 4 === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
}

/** The line round everything the hull covers, its gaps filled in. */
function outline({ paint }: ShipBake): Float32Array {
  const field = solid(spread(coverage(paint)));
  const segments: number[] = [];
  const at = (cx: number, cy: number) => field[cy * SIDE + cx] as number;
  const place = (cell: number) => ((cell + 0.5) / SIDE) * 2 * HULL_REACH - HULL_REACH;
  for (let cy = 0; cy < SIDE - 1; cy++) {
    for (let cx = 0; cx < SIDE - 1; cx++) {
      const corners = [
        [cx, cy],
        [cx + 1, cy],
        [cx + 1, cy + 1],
        [cx, cy + 1],
      ] as const;
      // Where the edge crosses the sides of this square, in order round it: none, two or four.
      const crossings: number[] = [];
      for (const [side, [ax, ay]] of corners.entries()) {
        const [bx, by] = corners[(side + 1) % 4] as readonly [number, number];
        const a = at(ax, ay) - EDGE;
        const b = at(bx, by) - EDGE;
        if (a > 0 !== b > 0) {
          const t = a / (a - b);
          crossings.push(place(ax + (bx - ax) * t), place(ay + (by - ay) * t));
        }
      }
      segments.push(...crossings);
    }
  }
  return Float32Array.from(segments);
}

/** 0..1 share of each cell the hull covers. */
function coverage(paint: Uint8Array): Float32Array {
  const cells = new Float32Array(SIDE * SIDE);
  for (let y = 0; y < HULL_MAP; y++) {
    for (let x = 0; x < HULL_MAP; x++) {
      const cell = Math.floor(y / CELL) * SIDE + Math.floor(x / CELL);
      const covered = paint[(y * HULL_MAP + x) * 4 + 3] as number;
      cells[cell] = (cells[cell] as number) + covered / (255 * CELL * CELL);
    }
  }
  return cells;
}

/** Each cell the mean of those within `SPREAD` of it, which rounds the small steps of a hull off. */
function spread(cells: Float32Array): Float32Array {
  const out = new Float32Array(cells.length);
  const reach = SPREAD * 2 + 1;
  for (let y = SPREAD; y < SIDE - SPREAD; y++) {
    for (let x = SPREAD; x < SIDE - SPREAD; x++) {
      let sum = 0;
      for (let dy = -SPREAD; dy <= SPREAD; dy++) {
        for (let dx = -SPREAD; dx <= SPREAD; dx++) {
          sum += cells[(y + dy) * SIDE + x + dx] as number;
        }
      }
      out[y * SIDE + x] = sum / (reach * reach);
    }
  }
  return out;
}

/** Fill every gap that open space round the hull does not reach. */
function solid(cells: Float32Array): Float32Array {
  const open = new Uint8Array(cells.length);
  const edge = [0];
  open[0] = 1;
  for (let cell = edge.pop(); cell !== undefined; cell = edge.pop()) {
    const x = cell % SIDE;
    for (const next of [
      x > 0 ? cell - 1 : -1,
      x < SIDE - 1 ? cell + 1 : -1,
      cell - SIDE,
      cell + SIDE,
    ]) {
      if (next >= 0 && next < cells.length && !open[next] && (cells[next] as number) <= EDGE) {
        open[next] = 1;
        edge.push(next);
      }
    }
  }
  return cells.map((covered, cell) => (open[cell] ? covered : Math.max(covered, 2 * EDGE)));
}
