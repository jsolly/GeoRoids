/**
 * Writes `src/rendering/scene/play-hulls.bin`, the hulls ships wear in play: every part of the
 * hangar's hero models seen from straight above, as `surface.ts` draws it. The hero is the only
 * model there is, so what flies is what stands in the hangar.
 *
 *     npx tsx scripts/models/play/build.ts
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { kitSlots, modulesForSlot, type ShipLoadout, STOCK_LOADOUT } from '../../../shared/loadout';
import { HAULER_UTILITY_IDS } from '../../../shared/shipUtilities';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import { buildHangarModel, type StagePart } from '../../../src/rendering/hangar/hangarModel';
import { unpackHeroPart } from '../../../src/rendering/hangar/hero/heroMeshes';
import { HERO_FLOATS } from '../../../src/rendering/hangar/hero/heroShape';
import { HERO } from '../../../src/rendering/hangar/hero/solid';
import { COAT_NAMES } from '../../../src/rendering/scene/playCoats';
import { HULL_MAP, HULL_ROLLS, rolledReach } from '../../../src/rendering/scene/shipPictures';
import { LEVELS, type PartPicture, partPicture } from './surface';

const ROOT = join(import.meta.dirname, '../../..');
const MESHES = join(ROOT, 'src/rendering/hangar/hero/meshes');
const FILE = join(ROOT, 'src/rendering/scene/play-hulls.bin');
/** The file is on the way to the first playable frame. */
const MOST_BYTES = 400_000;

type Row = readonly [number, number, number, number];

const rounded = (value: number) => Math.round(value * 1e4) / 1e4;

/** x, y (to starboard) and z of every corner of a part. */
function* cornersOf({ vertices }: StagePart): Generator<readonly [number, number, number, number]> {
  for (let i = 0; i < vertices.length; i += HERO_FLOATS) {
    yield [
      vertices[i] as number,
      -(vertices[i + 1] as number),
      vertices[i + 2] as number,
      Math.floor((vertices[i + 6] as number) + 0.001),
    ];
  }
}

/** The lip of an engine's bell: where its fire leaves the ship. */
function bellOf(part: StagePart): Row {
  const [glow] = part.glows;
  if (!glow) {
    throw new Error(`${part.moduleId} has no throat`);
  }
  let [aft, wide] = [Infinity, 0];
  for (const [x, y, , material] of cornersOf(part)) {
    if (material === HERO.heat) {
      aft = Math.min(aft, x);
      wide = Math.max(wide, Math.abs(y + glow.at[1]));
    }
  }
  return [aft, -glow.at[1], glow.at[2], wide].map(rounded) as unknown as Row;
}

/** The muzzle of a gun: the middle of its foremost hundredth. */
function gunOf(part: StagePart): Row {
  const corners = [...cornersOf(part)];
  const fore = corners.reduce((most, [x]) => Math.max(most, x), -Infinity);
  const tip = corners.filter(([x]) => x > fore - 0.01);
  const middle = (axis: 1 | 2) => {
    const [least, most] = tip.reduce(
      ([low, high], at) => [Math.min(low, at[axis]), Math.max(high, at[axis])],
      [Infinity, -Infinity]
    );
    return ((least as number) + (most as number)) / 2;
  };
  return [fore, middle(1), middle(2), 0.036].map(rounded) as unknown as Row;
}

/** Undone by `unstepped` in `playHulls.ts`: each texel as its step from what its neighbours foretell. */
function stepped(plane: Uint8Array, columns: number): Uint8Array {
  return plane.map((value, o) => {
    const left = o % columns > 0 ? (plane[o - 1] as number) : 0;
    const above = o >= columns ? (plane[o - columns] as number) : 0;
    const corner = o >= columns && o % columns > 0 ? (plane[o - columns - 1] as number) : 0;
    return (
      value -
      Math.min(Math.max(above, left), Math.max(Math.min(above, left), above + left - corner))
    );
  });
}

/** Mounts that carry the same module on both sides: the starboard half of their picture is enough. */
const PAIRED = new Set<StagePart['slot'] | undefined>(['hull', 'engine', 'laser']);

interface Written {
  readonly head: object;
  readonly planes: readonly Uint8Array[];
}

function written(kitId: ShipKitId, pieces: readonly StagePart[]): Written {
  const slot = pieces[0]?.slot;
  const picture: PartPicture = partPicture(pieces);
  const { columns, rows } = picture;
  const half = PAIRED.has(slot);
  const first = half ? (rows / 2) * columns : 0;
  const reach = new Array<number>(HULL_ROLLS).fill(0);
  let nose = -Infinity;
  for (const part of pieces) {
    for (const [x, y, z] of cornersOf(part)) {
      nose = Math.max(nose, x);
      for (let step = 0; step < HULL_ROLLS; step++) {
        reach[step] = Math.max(reach[step] as number, rolledReach(kitId, step, x, y, z));
      }
    }
  }
  // The one on the spine first, then port and starboard.
  const outward = (rowsOf: Row[]) => rowsOf.sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]));
  return {
    head: {
      surface: [picture.column, half ? HULL_MAP / 2 : picture.row, columns, half ? rows / 2 : rows],
      reach: reach.map(rounded),
      nose: rounded(nose),
      bells: slot === 'engine' ? outward(pieces.map(bellOf)) : [],
      guns: slot === 'laser' ? pieces.map(gunOf) : [],
    },
    planes: picture.planes.map((plane) => stepped(plane.subarray(first), columns)),
  };
}

for (const file of readdirSync(MESHES)) {
  const plain = gunzipSync(readFileSync(join(MESHES, file)));
  unpackHeroPart(
    file.replace('.bin', ''),
    plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer
  );
}

const parts: Record<string, Written> = {};
function add(
  kitId: ShipKitId,
  name: string,
  slot: string,
  loadout: ShipLoadout,
  utility: HaulerUtilityId | null = null
): void {
  const model = buildHangarModel(kitId, loadout, utility);
  // Port first, as `ShipBake` has bells and guns.
  parts[`${kitId}/${name}`] = written(
    kitId,
    model.parts.filter((part) => part.slot === slot)
  );
}
for (const kitId of ['scout', 'hauler'] as const) {
  add(kitId, 'core', 'core', STOCK_LOADOUT);
  for (const slot of kitSlots(kitId)) {
    for (const { id } of modulesForSlot(slot)) {
      add(kitId, id, slot, { ...STOCK_LOADOUT, [slot]: id });
    }
  }
}
for (const utility of HAULER_UTILITY_IDS) {
  add('hauler', utility, 'tool', STOCK_LOADOUT, utility);
}

const heads = Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part.head]));
const head = Buffer.from(JSON.stringify({ levels: LEVELS, coats: COAT_NAMES, parts: heads }));
const length = Buffer.alloc(4);
length.writeUInt32LE(head.length);
const packed = gzipSync(
  Buffer.concat([length, head, ...Object.values(parts).flatMap(({ planes }) => planes)]),
  { level: 9 }
);
if (packed.length > MOST_BYTES) {
  throw new Error(`The hulls of play take ${packed.length} bytes, over ${MOST_BYTES}`);
}
writeFileSync(FILE, packed);
console.info(`${Object.keys(parts).length} parts, ${packed.length} bytes`);
