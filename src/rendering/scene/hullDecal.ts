/**
 * The painted plating of `shipLivery.ts` for the Canvas 2D twin: one picture per fitted hull,
 * laid over its lit facets with a single `drawImage`. It holds the shade of every plate, cut and
 * vent as black of varying strength, and the cream, steel, amber and black coats; the pilot's own
 * colour under it is the facets'. The WebGL2 hero pass lights the same drawing per pixel instead.
 */

import type { MeshEntry } from './meshes';
import { MESH_FLOATS_PER_VERTEX, MESH_MATERIAL } from './meshGeometry';
import { paintShipDetail, SHIP_DETAIL_REACH } from './shipDetail';
import { SHIP_LIGHT } from './shipLight';

/** Pixels across the picture: a hull is about a quarter of this in play. */
const SIZE = 384;
/** How much of the light under it a coat covers; the rest keeps the hull's shading showing through. */
const COAT_COVER = 0.72;
const SHADE_DEPTH = 0.85;

/** Parts the plating is painted around, never over. */
const UNPAINTED: ReadonlySet<number> = new Set([
  MESH_MATERIAL.glass,
  MESH_MATERIAL.emissive,
  MESH_MATERIAL.trim,
  MESH_MATERIAL.beacon,
  MESH_MATERIAL.cargo,
]);

const decals = new WeakMap<MeshEntry, HTMLCanvasElement>();

/** The picture for `entry`, `SHIP_DETAIL_REACH` model units from its middle to each edge. */
export function hullDecal(entry: MeshEntry, vertices: Float32Array): HTMLCanvasElement {
  let decal = decals.get(entry);
  if (!decal) {
    decal = paint(entry, vertices);
    decals.set(entry, decal);
  }
  return decal;
}

function paint(entry: MeshEntry, vertices: Float32Array): HTMLCanvasElement {
  const { detail, coats } = paintShipDetail(entry, SIZE);
  const picture = new ImageData(SIZE, SIZE);
  const colors = [SHIP_LIGHT.cream, SHIP_LIGHT.steel, SHIP_LIGHT.amber, SHIP_LIGHT.black];
  for (let i = 0; i < picture.data.length; i += 4) {
    const tone = (detail.data[i] as number) / 128;
    let alpha = SHADE_DEPTH * Math.max(0, 1 - tone);
    const color = [0, 0, 0];
    for (const [k, coat] of colors.entries()) {
      const cover = ((coats.data[i + k] as number) / 255) * COAT_COVER;
      for (const c of [0, 1, 2] as const) {
        color[c] = (color[c] as number) * (1 - cover) + coat[c] * Math.min(1.2, tone) * cover;
      }
      alpha = alpha * (1 - cover) + cover;
    }
    for (const c of [0, 1, 2] as const) {
      picture.data[i + c] = alpha > 0 ? (255 * (color[c] as number)) / alpha : 0;
    }
    picture.data[i + 3] = 255 * alpha;
  }
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const c = canvas.getContext('2d');
  if (!c) {
    throw new Error('Hull decals need a 2D canvas');
  }
  // Only the hull's own silhouette is painted, and never its glass or lamps.
  const scale = SIZE / (2 * SHIP_DETAIL_REACH);
  c.setTransform(scale, 0, 0, scale, SIZE / 2, SIZE / 2);
  fillParts(c, entry, vertices, (material) => !UNPAINTED.has(material));
  c.globalCompositeOperation = 'source-in';
  c.setTransform(1, 0, 0, 1, 0, 0);
  const sheet = document.createElement('canvas');
  sheet.width = SIZE;
  sheet.height = SIZE;
  sheet.getContext('2d')?.putImageData(picture, 0, 0);
  c.drawImage(sheet, 0, 0);
  c.globalCompositeOperation = 'destination-out';
  c.setTransform(scale, 0, 0, scale, SIZE / 2, SIZE / 2);
  fillParts(c, entry, vertices, (material) => UNPAINTED.has(material));
  return canvas;
}

function fillParts(
  c: CanvasRenderingContext2D,
  entry: MeshEntry,
  vertices: Float32Array,
  wants: (material: number) => boolean
): void {
  c.fillStyle = '#000';
  c.beginPath();
  for (let v = 0; v < entry.count; v += 3) {
    const at = (entry.base + v) * MESH_FLOATS_PER_VERTEX;
    if (!wants(Math.floor((vertices[at + 7] as number) + 0.001))) {
      continue;
    }
    const x = (k: number) => vertices[at + k * MESH_FLOATS_PER_VERTEX] as number;
    const y = (k: number) => vertices[at + k * MESH_FLOATS_PER_VERTEX + 1] as number;
    // Every triangle wound the same way, so the nonzero fill joins them without holes.
    const turned = (x(1) - x(0)) * (y(2) - y(0)) - (x(2) - x(0)) * (y(1) - y(0)) < 0;
    c.moveTo(x(0), y(0));
    c.lineTo(x(turned ? 2 : 1), y(turned ? 2 : 1));
    c.lineTo(x(turned ? 1 : 2), y(turned ? 1 : 2));
    c.closePath();
  }
  c.fill();
}
