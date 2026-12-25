/**
 * The mesh a flying ship is drawn from. A stock hull is a fixed mesh of the
 * atlas. A refitted one is composed here the first time it is flown, all its
 * modules in a single mesh, so a refit costs the renderers no more a frame than
 * a stock hull: one row, one set of baked maps, the same draws.
 *
 * Refits live in a fixed number of slots at the atlas's end. A new one takes
 * the slot unused the longest, never one a hull of this frame is drawn from, and
 * gets a new `MeshEntry`; whatever a renderer keeps for a mesh (its texels,
 * its baked maps, its extremes) is held against the entry, so it is renewed too.
 */

import { kitSlots, type ShipLoadout, STOCK_LOADOUT } from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import {
  FIT_SLOTS,
  FIT_VERTICES,
  fitSilhouette,
  type MeshEntry,
  meshAtlas,
  shipMeshId,
} from './meshes';
import { createMeshBuilder, MESH_FLOATS_PER_VERTEX, meshPlanarExtent } from './meshGeometry';
import { buildShipModel } from './shipModels';

interface FitSlot {
  readonly key: string;
  readonly entry: MeshEntry;
  /** The frame it was last asked for. */
  frame: number;
}

const slots: FitSlot[] = [];
let frame = 0;

/** Start a frame: refits last flown before it may give up their slots. */
export function beginShipFits(): void {
  frame += 1;
}

/** The refitted hulls held now, by slot. */
export function* fittedShips(): Generator<MeshEntry> {
  for (const slot of slots) {
    yield slot.entry;
  }
}

/**
 * The one mesh of a ship as it is fitted. With more distinct refits in one frame
 * than there are slots, the rest are drawn as their stock hull.
 */
export function shipMesh(
  kitId: ShipKitId,
  utility: HaulerUtilityId | null,
  loadout: ShipLoadout
): MeshEntry {
  const stock = meshAtlas().entries[shipMeshId(kitId, utility)];
  const mounts = kitSlots(kitId);
  if (mounts.every((mount) => loadout[mount] === STOCK_LOADOUT[mount])) {
    return stock;
  }
  let key = stock.id;
  for (const mount of mounts) {
    key += `/${loadout[mount]}`;
  }
  const held = slots.find((slot) => slot.key === key);
  if (held !== undefined) {
    held.frame = frame;
    return held.entry;
  }
  let index = slots.length;
  if (index >= FIT_SLOTS) {
    index = 0;
    for (let i = 1; i < FIT_SLOTS; i++) {
      if ((slots[i] as FitSlot).frame < (slots[index] as FitSlot).frame) {
        index = i;
      }
    }
    if ((slots[index] as FitSlot).frame === frame) {
      return stock;
    }
  }
  const entry = compose(index, key, stock, { kitId, utility, loadout });
  slots[index] = { key, entry, frame };
  return entry;
}

/** Build a refit into a slot, at the scale of the stock hull it was modelled on. */
function compose(
  index: number,
  id: string,
  stock: MeshEntry,
  ship: NonNullable<MeshEntry['ship']>
): MeshEntry {
  const builder = createMeshBuilder(stock.base + 1);
  const plan = buildShipModel(builder, ship.kitId, ship.utility, ship.loadout);
  const { vertices } = builder;
  const count = vertices.length / MESH_FLOATS_PER_VERTEX;
  if (count > FIT_VERTICES) {
    throw new Error(`Refit ${id} has ${count} vertices; a slot holds ${FIT_VERTICES}`);
  }
  const scale = stock.sourceScale;
  for (let i = 0; i < vertices.length; i += MESH_FLOATS_PER_VERTEX) {
    for (let axis = i; axis < i + 3; axis++) {
      vertices[axis] = (vertices[axis] as number) * scale;
    }
  }
  const atlas = meshAtlas();
  const base = atlas.fitBase + index * FIT_VERTICES;
  atlas.vertices.set(vertices, base * MESH_FLOATS_PER_VERTEX);
  const extent = meshPlanarExtent(vertices);
  const silhouette = fitSilhouette(plan, scale, extent);
  return { id, base, count, extent, silhouette, sourceScale: scale, ship, stock };
}

let fixed: Map<number, MeshEntry> | null = null;

/** The mesh whose vertices start at `base`: how a renderer finds a frame row's model. */
export function meshAt(base: number): MeshEntry {
  const atlas = meshAtlas();
  fixed ??= new Map(Object.values(atlas.entries).map((mesh) => [mesh.base, mesh]));
  const entry =
    base < atlas.fitBase
      ? fixed.get(base)
      : slots[Math.floor((base - atlas.fitBase) / FIT_VERTICES)]?.entry;
  if (!entry) {
    throw new Error(`No mesh starts at atlas vertex ${base}`);
  }
  return entry;
}
