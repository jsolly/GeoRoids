/**
 * The hero parts modelled in Blender (`scripts/models/hero/`): bevelled, closed
 * and with their soft shadow baked at every corner. Each has a gzipped file of
 * its own in `meshes/`, laid out by `scripts/models/hero/pack.py`.
 * `loadHeroParts` fetches the ones a screen shows, and `Solid.cast` then places
 * a part like any other shape.
 */

import { HERO_FLOATS, type HeroShape, PLATE_FLOATS } from './heroShape';

interface PartTable {
  readonly edgeStep: number;
  readonly placeStep: number;
  readonly plateStep: number;
  readonly normalSteps: number;
  readonly shades: number;
  readonly places: number;
  readonly corners: number;
  readonly triangles: number;
  readonly low: readonly [number, number, number];
}

const meshes = new Map<string, HeroShape>();

/** Undo the packer's steps: byte planes back to folded steps, and steps back to values. */
function unwind(bytes: Uint8Array, at: number, count: number, width: 1 | 2): Uint16Array {
  const out = new Uint16Array(count);
  const mask = width === 1 ? 255 : 65535;
  let value = 0;
  for (let i = 0; i < count; i++) {
    const folded =
      (bytes[at + i] as number) | (width === 2 ? (bytes[at + count + i] as number) << 8 : 0);
    value = (value + (folded & 1 ? -(folded + 1) / 2 : folded / 2)) & mask;
    out[i] = value;
  }
  return out;
}

/** Undo the packer's steps back: what each reference points at, 0 back being one not seen before. */
function referred(bytes: Uint8Array, at: number, count: number): Uint32Array {
  const out = new Uint32Array(count);
  let seen = 0;
  for (let i = 0; i < count; i++) {
    const back =
      (bytes[at + i] as number) |
      ((bytes[at + count + i] as number) << 8) |
      ((bytes[at + count * 2 + i] as number) << 16);
    const reference = seen - back;
    out[i] = reference;
    seen = Math.max(seen, reference + 1);
  }
  return out;
}

/** Take in the part `name` from its file, already unzipped. */
export function unpackHeroPart(name: string, file: ArrayBuffer): void {
  const bytes = new Uint8Array(file);
  const headLength = new DataView(file).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headLength))) as PartTable;
  const { places, corners: count, triangles, low } = head;
  let at = 4 + headLength;
  const stream = (width: 1 | 2, length = count) => {
    const values = unwind(bytes, at, length, width);
    at += length * width;
    return values;
  };
  const [x, y, z] = [stream(2, places), stream(2, places), stream(2, places)];
  const stands = referred(bytes, at, count);
  at += count * 3;
  const [u, v] = [stream(2), stream(2)];
  const [material, tone, open, edge, spill] = [
    stream(1),
    stream(1),
    stream(1),
    stream(1),
    stream(1),
  ];
  const plate = [stream(2), stream(2), stream(2), stream(2)];
  const worn = stream(1);
  const vertices = new Float32Array(count * HERO_FLOATS);
  for (let i = 0, o = 0; i < count; i++, o += HERO_FLOATS) {
    const a = ((u[i] as number) / head.normalSteps) * 2 - 1;
    const b = ((v[i] as number) / head.normalSteps) * 2 - 1;
    const c = 1 - Math.abs(a) - Math.abs(b);
    const fold = Math.max(-c, 0);
    const nx = a + (a >= 0 ? -fold : fold);
    const ny = b + (b >= 0 ? -fold : fold);
    const length = Math.hypot(nx, ny, c);
    const far = (edge[i] as number) === 255;
    const place = stands[i] as number;
    vertices[o] = low[0] + (x[place] as number) * head.placeStep;
    vertices[o + 1] = low[1] + (y[place] as number) * head.placeStep;
    vertices[o + 2] = low[2] + (z[place] as number) * head.placeStep;
    vertices[o + 3] = nx / length;
    vertices[o + 4] = ny / length;
    vertices[o + 5] = c / length;
    vertices[o + 6] = (material[i] as number) + ((tone[i] as number) / head.shades) * 0.98;
    vertices[o + 7] = far ? 1 : (edge[i] as number) * head.edgeStep;
    vertices[o + 8] = (open[i] as number) / head.shades;
    vertices[o + 9] = (spill[i] as number) / head.shades - 1;
    for (const [k, spot] of plate.entries()) {
      vertices[o + PLATE_FLOATS + k] = (spot[i] as number) * head.plateStep;
    }
    vertices[o + PLATE_FLOATS + 4] = (worn[i] as number) / head.shades;
  }
  meshes.set(name, { vertices, index: referred(bytes, at, triangles * 3) });
}

export function heroMesh(name: string): HeroShape {
  const mesh = meshes.get(name);
  if (!mesh) {
    throw new Error(`Hero mesh ${name} is not loaded`);
  }
  return mesh;
}
