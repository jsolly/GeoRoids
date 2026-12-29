/**
 * The hulls ships wear in play: the hangar's own hero models (`rendering/hangar/`) seen from straight
 * above, one picture a part, with the detail too small for a hull of 75 to 230 pixels left out.
 * `scripts/models/play/` draws them from the hero's meshes, so the two are always the same ship.
 *
 * All parts come in one small file. `loadPlayHulls.ts` fetches it, `shipBake.ts` puts them together.
 */

import { kitSlots } from '../../../shared/loadout';
import type { CoatName } from './playCoats';
import { HULL_HIGH, HULL_LOW, HULL_MAP, type HullMount, type ShipFit } from './shipPictures';

/**
 * One part, in the axes of the screen with the ship heading right: x forward, y to starboard, z up.
 * Its picture is rows of `columns` texels of the hull's pictures from (`column`, `row`).
 */
export interface PlayPart {
  /** 0..1 of the texel it covers. */
  readonly cover: Float32Array;
  /** Its place in `coats`. */
  readonly coat: Float32Array;
  /** Heights of its highest face and of its underside. */
  readonly top: Float32Array;
  readonly low: Float32Array;
  /** How far the face leans that way, and the tone of its coat: 1 as painted, less in a seam, more where it is rubbed. */
  readonly leanX: Float32Array;
  readonly leanY: Float32Array;
  readonly tone: Float32Array;
  readonly column: number;
  readonly row: number;
  readonly columns: number;
  /** The coats `coat` counts in. */
  readonly coats: readonly CoatName[];
  readonly bells: readonly HullMount[];
  readonly guns: readonly HullMount[];
  /** How far fore it reaches, and how far out at every roll (`rolledReach`). */
  readonly nose: number;
  readonly reach: readonly number[];
}

type MountRow = readonly [x: number, y: number, z: number, radius: number];
interface PartTable {
  readonly levels: {
    readonly lean: number;
    readonly tone: number;
    readonly height: number;
    readonly cover: number;
  };
  readonly coats: readonly CoatName[];
  readonly parts: Readonly<
    Record<
      string,
      {
        readonly surface: readonly [column: number, row: number, columns: number, rows: number];
        readonly bells: readonly MountRow[];
        readonly guns: readonly MountRow[];
        readonly nose: number;
        readonly reach: readonly number[];
      }
    >
  >;
}

/** Each part, opened the first time a ship wears it: a ship wears a handful of the thirty or so. */
const parts = new Map<string, () => PlayPart>();

/** A part's pictures in the order the file holds them. */
const PLANES = ['cover', 'coat', 'top', 'low', 'leanX', 'leanY', 'tone'] as const;

const mountOf = ([x, y, z, radius]: MountRow): HullMount => ({ x, y, z, radius });

/** Undo `stepped` in `scripts/models/play/build.ts`: add each texel to what its neighbours foretell. */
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

/** Take in the file `scripts/models/play/build.ts` writes, already unzipped. */
export function unpackPlayHulls(file: ArrayBuffer): void {
  const headLength = new DataView(file).getUint32(0, true);
  const head = new TextDecoder().decode(new Uint8Array(file, 4, headLength));
  const table = JSON.parse(head) as PartTable;
  let at = 4 + headLength;
  for (const [name, row] of Object.entries(table.parts)) {
    const planes = new Uint8Array(file, at, PLANES.length * row.surface[2] * row.surface[3]);
    at += planes.length;
    let open: PlayPart | undefined;
    parts.set(name, () => {
      open ??= opened(table, row, planes);
      return open;
    });
  }
}

/** One part's pictures at their own scales, whole. */
function opened(
  { levels, coats }: PartTable,
  { surface, bells, guns, nose, reach }: PartTable['parts'][string],
  planes: Uint8Array
): PlayPart {
  const [column, row, columns, rows] = surface;
  // A part that is the same on both sides came as its starboard half.
  const half = row === HULL_MAP / 2;
  const plane = (name: (typeof PLANES)[number], from: number, step: number) => {
    const at = PLANES.indexOf(name) * columns * rows;
    const held = unstepped(planes.subarray(at, at + columns * rows), columns);
    return Float32Array.from(half ? doubled(held, columns) : held, (value) => from + value * step);
  };
  const height = (HULL_HIGH - HULL_LOW) / levels.height;
  const part = {
    cover: plane('cover', 0, 1 / levels.cover),
    coat: plane('coat', 0, 1),
    top: plane('top', HULL_LOW, height),
    low: plane('low', HULL_LOW, height * 4),
    leanX: plane('leanX', -1, 2 / levels.lean),
    leanY: plane('leanY', -1, 2 / levels.lean),
    tone: plane('tone', 0, 2 / levels.tone),
    column,
    row: half ? row - rows : row,
    columns,
    coats,
    bells: bells.map(mountOf),
    guns: guns.map(mountOf),
    nose,
    reach,
  };
  if (half) {
    for (let o = 0; o < part.leanY.length / 2; o++) {
      part.leanY[o] = -(part.leanY[o] as number);
    }
  }
  return part;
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
    return part();
  });
}
