/**
 * The hulls ships wear in play, modelled for 75 to 230 pixels in `scripts/models/play/`: a few large
 * planes a ship, every fitted part a block with an outline of its own. The hangar's hero models
 * (`rendering/hangar/`) are the same ships seen close; their signature blocks sit in the same places.
 *
 * All parts come in one small file. `loadPlayHulls.ts` fetches it, `shipBake.ts` draws it.
 */

import { kitSlots } from '../../../shared/loadout';
import type { HullMount, ShipFit } from './shipPictures';

/** One part, in the axes of the screen with the ship heading right: x forward, y to starboard, z up. */
export interface PlayPart {
  /** x, y, z of every corner, and the way its face stands there. */
  readonly places: Float32Array;
  readonly normals: Float32Array;
  /** The coat of every corner, as its place in `coats`. */
  readonly coat: Uint8Array;
  readonly coats: readonly string[];
  readonly index: Uint16Array;
  readonly bells: readonly HullMount[];
  readonly guns: readonly HullMount[];
}

type MountRow = readonly [x: number, y: number, z: number, radius: number];
interface PartTable {
  readonly placeStep: number;
  readonly coats: readonly string[];
  readonly parts: Readonly<
    Record<
      string,
      {
        readonly corners: number;
        readonly triangles: number;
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
  const { coats, placeStep } = table;
  for (const [name, { corners, triangles, bells, guns }] of Object.entries(table.parts)) {
    const places = [0, 1, 2].map(() => new Int16Array(take(corners * 2)));
    const normals = [0, 1, 2].map(() => new Int8Array(take(corners)));
    parts.set(name, {
      places: woven(places, placeStep),
      normals: woven(normals, 1 / 127),
      coat: new Uint8Array(take(corners)),
      coats,
      index: new Uint16Array(take(triangles * 3 * 2)),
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
