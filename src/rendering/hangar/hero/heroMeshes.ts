/**
 * The hero parts modelled in Blender (`scripts/models/hero/`): bevelled, closed
 * and with their soft shadow baked at every corner. One gzipped file holds them
 * all; `scripts/models/hero/pack.py` owns its layout. The game loads it once,
 * before the first screen that shows a hero model, and `Solid.cast` then places
 * a part like any other shape.
 */

import meshesUrl from './hero-meshes.bin?url';

export interface HeroMesh {
  /** One corner each: x, y, z, normal, material plus tone, distance to an outer edge, open sky, lamps' spill. */
  readonly corners: Float32Array;
  /** Three corners a triangle. */
  readonly index: Uint32Array;
}

/** Floats a corner takes. */
export const MESH_FLOATS = 10;

interface PartEntry {
  readonly name: string;
  readonly corners: number;
  readonly triangles: number;
  readonly low: readonly [number, number, number];
}

const meshes = new Map<string, HeroMesh>();
let loading: Promise<void> | null = null;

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

function unpack(file: ArrayBuffer): void {
  const bytes = new Uint8Array(file);
  const headLength = new DataView(file).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headLength))) as {
    readonly edgeStep: number;
    readonly placeStep: number;
    readonly normalSteps: number;
    readonly shades: number;
    readonly parts: readonly PartEntry[];
  };
  let at = 4 + headLength;
  const stream = (count: number, width: 1 | 2) => {
    const values = unwind(bytes, at, count, width);
    at += count * width;
    return values;
  };
  for (const { name, corners: count, triangles, low } of head.parts) {
    const [x, y, z] = [stream(count, 2), stream(count, 2), stream(count, 2)];
    const [u, v] = [stream(count, 2), stream(count, 2)];
    const [material, tone] = [stream(count, 1), stream(count, 1)];
    const [open, edge] = [stream(count, 1), stream(count, 1)];
    const spill = stream(count, 1);
    const corners = new Float32Array(count * MESH_FLOATS);
    for (let i = 0; i < count; i++) {
      const a = ((u[i] as number) / head.normalSteps) * 2 - 1;
      const b = ((v[i] as number) / head.normalSteps) * 2 - 1;
      const c = 1 - Math.abs(a) - Math.abs(b);
      const fold = Math.max(-c, 0);
      const [nx, ny] = [a + (a >= 0 ? -fold : fold), b + (b >= 0 ? -fold : fold)];
      const length = Math.hypot(nx, ny, c);
      const far = (edge[i] as number) === 255;
      corners.set(
        [
          low[0] + (x[i] as number) * head.placeStep,
          low[1] + (y[i] as number) * head.placeStep,
          low[2] + (z[i] as number) * head.placeStep,
          nx / length,
          ny / length,
          c / length,
          (material[i] as number) + ((tone[i] as number) / head.shades) * 0.98,
          far ? 1 : (edge[i] as number) * head.edgeStep,
          (open[i] as number) / head.shades,
          (spill[i] as number) / head.shades - 1,
        ],
        i * MESH_FLOATS
      );
    }
    const size = triangles * 3;
    const index = new Uint32Array(size);
    let seen = 0;
    for (let i = 0; i < size; i++) {
      const back =
        (bytes[at + i] as number) |
        ((bytes[at + size + i] as number) << 8) |
        ((bytes[at + size * 2 + i] as number) << 16);
      index[i] = seen - back;
      seen = Math.max(seen, (index[i] as number) + 1);
    }
    at += size * 3;
    meshes.set(name, { corners, index });
  }
}

/** Fetch and unpack the hero parts; later calls share the first one's work. */
export function loadHeroMeshes(): Promise<void> {
  loading ??= (async () => {
    const response = await fetch(meshesUrl);
    if (!response.ok || !response.body) {
      throw new Error(`Hero meshes failed to load (HTTP ${response.status})`);
    }
    const plain = response.body.pipeThrough(new DecompressionStream('gzip'));
    unpack(await new Response(plain).arrayBuffer());
  })().catch((error: unknown) => {
    // A dropped connection may heal: let the next screen that needs them ask again.
    loading = null;
    throw error;
  });
  return loading;
}

export function heroMesh(name: string): HeroMesh {
  const mesh = meshes.get(name);
  if (!mesh) {
    throw new Error(`Hero mesh ${name} is not loaded`);
  }
  return mesh;
}
