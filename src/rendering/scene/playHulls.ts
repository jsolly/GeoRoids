/**
 * The hulls ships wear in play, modelled for 75 to 230 pixels in `scripts/models/play/`: a few large
 * planes a ship, every fitted part a block with an outline of its own and a sculpted surface. The hangar's hero models
 * (`rendering/hangar/`) are the same ships seen close; their signature blocks sit in the same places.
 *
 * All parts come in one small file. `loadPlayHulls.ts` fetches it, `shipBake.ts` draws it.
 */

import { kitSlots } from '../../../shared/loadout';
import { HULL_MAP, type HullMount, type ShipFit } from './shipPictures';

/** One part, in the axes of the screen with the ship heading right: x forward, y to starboard, z up. */
export interface PlayPart {
  /** x, y, z of every corner. */
  readonly places: Float32Array;
  /** The coat of every corner, as its place in `coats`. */
  readonly coat: Uint8Array;
  readonly coats: readonly string[];
  readonly index: Uint16Array;
  readonly surface: PlaySurface;
  readonly bells: readonly HullMount[];
  readonly guns: readonly HullMount[];
}

/**
 * A part's surface as `scripts/models/play/sculpt.py` made it, on the texels of the hull's pictures:
 * rows of `columns` of them from (`column`, `row`): the lean of the surface toward x and y, none at
 * half of `leanLevels`, and the tone of its coat, as painted at half of `toneLevels`, less in seams
 * and soot, more where it is rubbed.
 */
interface PlaySurface {
  readonly column: number;
  readonly row: number;
  readonly columns: number;
  readonly leanX: Uint8Array;
  readonly leanY: Uint8Array;
  readonly tone: Uint8Array;
  readonly leanLevels: number;
  readonly toneLevels: number;
}

type MountRow = readonly [x: number, y: number, z: number, radius: number];
interface PartTable {
  readonly placeStep: number;
  /** The levels a lean and a tone come in. */
  readonly leanLevels: number;
  readonly toneLevels: number;
  readonly coats: readonly string[];
  readonly parts: Readonly<
    Record<
      string,
      {
        readonly corners: number;
        readonly triangles: number;
        readonly surface: readonly [column: number, row: number, columns: number, rows: number];
        readonly bells: readonly MountRow[];
        readonly guns: readonly MountRow[];
      }
    >
  >;
}

const parts = new Map<string, PlayPart>();

const mountOf = ([x, y, z, radius]: MountRow): HullMount => ({ x, y, z, radius });

/** Three columns of steps woven into x, y, z rows. */
function woven(columns: readonly ArrayLike<number>[], step: number): Float32Array {
  const [first] = columns as [ArrayLike<number>];
  return Float32Array.from(
    { length: first.length * 3 },
    (_, i) => ((columns[i % 3] as ArrayLike<number>)[Math.floor(i / 3)] as number) * step
  );
}

/** Undo `steps` in `scripts/models/play/build.py`: add each texel to what its neighbours foretell. */
function unstepped(steps: Uint8Array, columns: number): Uint8Array {
  for (let o = 0; o < steps.length; o++) {
    const left = o % columns > 0 ? (steps[o - 1] as number) : 0;
    const above = o >= columns ? (steps[o - columns] as number) : 0;
    const corner = o >= columns && o % columns > 0 ? (steps[o - columns - 1] as number) : 0;
    const guess = Math.min(
      Math.max(above, left),
      Math.max(Math.min(above, left), above + left - corner)
    );
    steps[o] = (steps[o] as number) + guess;
  }
  return steps;
}

/** A picture whose first row lies on the spine, given its mirror image to port. */
function doubled(starboard: Uint8Array, columns: number): Uint8Array {
  const whole = new Uint8Array(starboard.length * 2);
  whole.set(starboard, starboard.length);
  for (let at = 0; at < starboard.length; at += columns) {
    whole.set(starboard.subarray(at, at + columns), starboard.length - at - columns);
  }
  return whole;
}

/** Take in the file `scripts/models/play/build.py` writes, already unzipped. */
export function unpackPlayHulls(file: ArrayBuffer): void {
  const headLength = new DataView(file).getUint32(0, true);
  const head = new TextDecoder().decode(new Uint8Array(file, 4, headLength));
  const table = JSON.parse(head) as PartTable;
  let at = 4 + headLength;
  const take = (bytes: number) => {
    at += bytes;
    return file.slice(at - bytes, at);
  };
  const { coats, placeStep, leanLevels, toneLevels } = table;
  for (const [name, { corners, triangles, surface, bells, guns }] of Object.entries(table.parts)) {
    const places = [0, 1, 2].map(() => new Int16Array(take(corners * 2)));
    const coat = new Uint8Array(take(corners));
    const index = new Uint16Array(take(triangles * 3 * 2));
    const [column, row, columns, rows] = surface;
    // A part that is the same on both sides came as its starboard half.
    const half = row === HULL_MAP / 2;
    const picture = () => {
      const held = unstepped(new Uint8Array(take(columns * rows)), columns);
      return half ? doubled(held, columns) : held;
    };
    const [leanX, leanY, tone] = [picture(), picture(), picture()];
    if (half) {
      for (let o = 0; o < leanY.length / 2; o++) {
        leanY[o] = leanLevels - (leanY[o] as number);
      }
    }
    parts.set(name, {
      places: woven(places, placeStep),
      coat,
      coats,
      index,
      surface: {
        column,
        row: half ? row - rows : row,
        columns,
        leanX,
        leanY,
        tone,
        leanLevels,
        toneLevels,
      },
      bells: bells.map(mountOf),
      guns: guns.map(mountOf),
    });
  }
}

/** The parts of a fitted hull: its body, what each mount carries, and a Hauler's bay tool. */
export function playParts({ kitId, utility, loadout }: ShipFit): PlayPart[] {
  const fitted = [
    'core',
    ...kitSlots(kitId).map((slot) => loadout[slot]),
    ...(utility ? [utility] : []),
  ];
  return fitted.map((name) => {
    const part = parts.get(`${kitId}/${name}`);
    if (!part) {
      throw new Error(`There is no play part ${kitId}/${name}: is the file loaded?`);
    }
    return part;
  });
}
