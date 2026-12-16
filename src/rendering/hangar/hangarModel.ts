/**
 * The hangar's hero model (art canon, "Menu stage"): the ship you fly, built
 * by play's own model function (`../scene/shipModels.ts`) with the pilot's
 * loadout mounted, then split at its mounts so each module (wing plating,
 * engines, lasers, scanner, tow rig) can fly out along its mount axis in the
 * exploded view. The stage gives the model full height and an underside; the
 * stock fit's extent sets the scale, so a heavier module never shrinks the
 * ship around it.
 *
 * Model space: x forward (fore), y to port, z up; the stock hull's farthest
 * planar point sits at radius 1. Vertex layout (8 floats): x, y, z, nx, ny,
 * nz, tone (material id plus facet jitter), edge.
 */

import {
  kitSlots,
  type LoadoutSlot,
  type ShipLoadout,
  type ShipModuleId,
  STOCK_LOADOUT,
  withModule,
} from '../../../shared/loadout';
import type { HaulerUtilityId, ScoutUtilityId, ShipKitId } from '../../../shared-types';
import { type MeshId, meshAtlas } from '../scene/meshes';
import {
  addDome,
  addLoft,
  createMeshBuilder,
  LOFT_PROFILE,
  type LoftStation,
  MESH_FLOATS_PER_VERTEX,
  MESH_MATERIAL,
  type MeshBuilder,
  meshPlanarExtent,
} from '../scene/meshGeometry';
import {
  buildShipModel,
  type ShipPartSide,
  type ShipPartSink,
  type ShipPartSlot,
} from '../scene/shipModels';

export const STAGE_FLOATS = 8;

type Vec3 = [number, number, number];

/** A hot spot the stage blooms: an engine core. Part-local, model units. */
interface PartGlow {
  readonly at: Readonly<Vec3>;
  readonly radius: number;
}

export interface StagePart {
  /** `core` is the fixed hull; every other part belongs to a loadout mount. */
  readonly slot: ShipPartSlot;
  readonly side: ShipPartSide;
  readonly moduleId: ShipModuleId | null;
  readonly vertices: Float32Array;
  /** Unit direction the part flies out along when the ship explodes. */
  readonly axis: Readonly<Vec3>;
  /** Distance travelled at full explode, in model units. */
  readonly travel: number;
  /** The part's centre: callouts and framing aim here. */
  readonly anchor: Readonly<Vec3>;
  /** Where the part meets the hull: its seam glows here while it is out. */
  readonly seam: Readonly<Vec3>;
  /** Farthest vertex from the anchor. */
  readonly radius: number;
  readonly glows: readonly PartGlow[];
}

/** The stage's extra height over play's shallow relief (the title stage uses the same). */
const STAGE_RELIEF = 1.5;
/** A part's underside, as a share of its height above its own base. */
const UNDERSIDE = 0.45;
/** The landing pad the model hovers over. */
export const STAGE_FLOOR_Z = -0.3;

/** Mount axes and how far each part flies out, per kit, slot and side. */
function mountAxis(kitId: ShipKitId, slot: ShipPartSlot, side: ShipPartSide): [Vec3, number] {
  const s = side;
  if (kitId === 'scout') {
    switch (slot) {
      case 'hull':
        return [[-0.1, s, 0.55], 0.62];
      case 'engine':
        return side === 0 ? [[-1, 0, 0.12], 0.82] : [[-0.6, s * 0.75, 0.3], 0.7];
      case 'laser':
        return [[0.55, s * 0.55, 0.65], 0.62];
      case 'scanner':
        return [[0.55, 0, 1], 0.66];
      default:
        return [[0, 0, 1], 0];
    }
  }
  switch (slot) {
    case 'hull':
      return [[0, s, 0.4], 0.62];
    case 'engine':
      return [[-1, s * 0.35, 0.18], 0.74];
    case 'laser':
      return [[0.4, s * 0.35, 1], 0.6];
    case 'towRig':
      return [[-0.6, 0, 1], 0.72];
    default:
      return [[0, 0, 1], 0];
  }
}

function unit(v: Readonly<Vec3>): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

interface Range {
  slot: ShipPartSlot;
  side: ShipPartSide;
  from: number;
}

class PartRecorder implements ShipPartSink {
  readonly ranges: Range[] = [];
  part(slot: ShipPartSlot, side: ShipPartSide, firstFloat: number): void {
    this.ranges.push({ slot, side, from: firstFloat });
  }
}

/**
 * Play mesh floats (x, y, z, edge, nx, ny, nz, tone) to stage floats: scaled
 * to the stage, raised to full height, with a squashed mirror of the part as
 * its underside.
 */
function toStage(source: readonly number[], scale: number): Float32Array {
  let base = Infinity;
  for (let i = 0; i < source.length; i += MESH_FLOATS_PER_VERTEX) {
    base = Math.min(base, source[i + 2] as number);
  }
  const out = new Float32Array((source.length / MESH_FLOATS_PER_VERTEX) * 2 * STAGE_FLOATS);
  let o = 0;
  for (const under of [false, true]) {
    for (let i = 0; i < source.length; i += MESH_FLOATS_PER_VERTEX) {
      const z = source[i + 2] as number;
      const lifted = under ? base - (z - base) * UNDERSIDE : z;
      let nx = source[i + 4] as number;
      let ny = source[i + 5] as number;
      let nz = (source[i + 6] as number) / (STAGE_RELIEF * (under ? -UNDERSIDE : 1));
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      out[o++] = (source[i] as number) * scale;
      out[o++] = (source[i + 1] as number) * scale;
      out[o++] = lifted * scale * STAGE_RELIEF;
      out[o++] = nx;
      out[o++] = ny;
      out[o++] = nz;
      out[o++] = source[i + 7] as number;
      out[o++] = source[i + 3] as number;
    }
  }
  return out;
}

function isEmissive(vertices: Float32Array, i: number): boolean {
  return Math.floor((vertices[i + 6] as number) + 0.001) === MESH_MATERIAL.emissive;
}

/** Centre, seam (centre of the base), radius and hot spot of stage floats. */
function measure(vertices: Float32Array): {
  anchor: Vec3;
  seam: Vec3;
  radius: number;
  glows: PartGlow[];
} {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const hot: Vec3 = [0, 0, 0];
  let hotCount = 0;
  let hotTop = -Infinity;
  for (let i = 0; i < vertices.length; i += STAGE_FLOATS) {
    for (const k of [0, 1, 2] as const) {
      const value = vertices[i + k] as number;
      min[k] = Math.min(min[k], value);
      max[k] = Math.max(max[k], value);
    }
    if (isEmissive(vertices, i)) {
      hot[0] += vertices[i] as number;
      hot[1] += vertices[i + 1] as number;
      hot[2] += vertices[i + 2] as number;
      hotTop = Math.max(hotTop, vertices[i + 2] as number);
      hotCount++;
    }
  }
  const anchor: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  let radius = 0;
  for (let i = 0; i < vertices.length; i += STAGE_FLOATS) {
    radius = Math.max(
      radius,
      Math.hypot(
        (vertices[i] as number) - anchor[0],
        (vertices[i + 1] as number) - anchor[1],
        (vertices[i + 2] as number) - anchor[2]
      )
    );
  }
  const glows: PartGlow[] = [];
  if (hotCount > 0) {
    const at: Vec3 = [hot[0] / hotCount, hot[1] / hotCount, (hot[2] / hotCount + hotTop) / 2];
    let spread = 0;
    for (let i = 0; i < vertices.length; i += STAGE_FLOATS) {
      if (isEmissive(vertices, i)) {
        spread = Math.max(
          spread,
          Math.hypot((vertices[i] as number) - at[0], (vertices[i + 1] as number) - at[1])
        );
      }
    }
    glows.push({ at, radius: Math.max(0.05, spread) });
  }
  return { anchor, seam: [anchor[0], anchor[1], min[2]], radius, glows };
}

/** Every mount's travel scales by this: far enough that each module stands clear of the hull. */
const EXPLODE_SPREAD = 1.35;

const stockExtent = new Map<string, number>();

/** Stage units per outline unit for a kit: the stock fit's farthest point lands on 1. */
function stageScale(kitId: ShipKitId, utility: HaulerUtilityId | null): number {
  const key = `${kitId}:${utility ?? ''}`;
  let extent = stockExtent.get(key);
  if (extent === undefined) {
    const builder = createMeshBuilder(1);
    buildShipModel(builder, kitId, utility, STOCK_LOADOUT);
    extent = meshPlanarExtent(builder.vertices);
    stockExtent.set(key, extent);
  }
  return 1 / extent;
}

function makePart(
  slot: ShipPartSlot,
  side: ShipPartSide,
  moduleId: ShipModuleId | null,
  vertices: Float32Array,
  axis: Readonly<Vec3>,
  travel: number
): StagePart {
  const { anchor, seam, radius, glows } = measure(vertices);
  return { slot, side, moduleId, vertices, axis: unit(axis), travel, anchor, seam, radius, glows };
}

/** Split one build into stage parts, merging every range of the same slot and side. */
function splitBuild(
  kitId: ShipKitId,
  utility: HaulerUtilityId | null,
  loadout: ShipLoadout,
  keep: (slot: ShipPartSlot) => boolean = () => true
): StagePart[] {
  const builder = createMeshBuilder(kitId === 'scout' ? 1 : 2);
  const recorder = new PartRecorder();
  buildShipModel(builder, kitId, utility, loadout, recorder);
  const groups = new Map<string, { slot: ShipPartSlot; side: ShipPartSide; floats: number[] }>();
  const ranges = recorder.ranges;
  for (const [index, range] of ranges.entries()) {
    if (!keep(range.slot)) {
      continue;
    }
    const end = ranges[index + 1]?.from ?? builder.vertices.length;
    const side = range.slot === 'core' || range.slot === 'utility' ? 0 : range.side;
    const key = `${range.slot}:${side}`;
    let group = groups.get(key);
    if (!group) {
      group = { slot: range.slot, side, floats: [] };
      groups.set(key, group);
    }
    for (let i = range.from; i < end; i++) {
      group.floats.push(builder.vertices[i] as number);
    }
  }
  const scale = stageScale(kitId, utility);
  const parts: StagePart[] = [];
  for (const group of groups.values()) {
    const [axis, travel] = mountAxis(kitId, group.slot, group.side);
    const moduleId = group.slot === 'core' || group.slot === 'utility' ? null : loadout[group.slot];
    parts.push(
      makePart(
        group.slot,
        group.side,
        moduleId,
        toStage(group.floats, scale),
        axis,
        travel * EXPLODE_SPREAD
      )
    );
  }
  return parts;
}

/** The hero model for `kitId` with `loadout` mounted: the hull first, then each mount's parts. */
export function buildHangarModel(
  kitId: ShipKitId,
  loadout: ShipLoadout,
  utility: HaulerUtilityId | null
): StagePart[] {
  const slots = kitSlots(kitId) as readonly ShipPartSlot[];
  const order = (part: StagePart) => (part.travel === 0 ? -1 : slots.indexOf(part.slot));
  return splitBuild(kitId, utility, loadout).sort((a, b) => order(a) - order(b) || b.side - a.side);
}

/** Move parts so they hover centred over the pad and their farthest point reaches `size`. */
function recentre(parts: readonly StagePart[], size: number): StagePart[] {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    const v = part.vertices;
    for (let i = 0; i < v.length; i += STAGE_FLOATS) {
      for (const k of [0, 1, 2] as const) {
        min[k] = Math.min(min[k], v[i + k] as number);
        max[k] = Math.max(max[k], v[i + k] as number);
      }
    }
  }
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const cz = (min[2] + max[2]) / 2;
  let reach = 0;
  for (const part of parts) {
    const v = part.vertices;
    for (let i = 0; i < v.length; i += STAGE_FLOATS) {
      reach = Math.max(
        reach,
        Math.hypot((v[i] as number) - cx, (v[i + 1] as number) - cy, (v[i + 2] as number) - cz)
      );
    }
  }
  const scale = reach > 0 ? size / reach : 1;
  return parts.map((part) => {
    const v = Float32Array.from(part.vertices);
    for (let i = 0; i < v.length; i += STAGE_FLOATS) {
      v[i] = ((v[i] as number) - cx) * scale;
      v[i + 1] = ((v[i + 1] as number) - cy) * scale;
      v[i + 2] = ((v[i + 2] as number) - min[2]) * scale + STAGE_FLOOR_Z + 0.14;
    }
    return makePart('core', 0, part.moduleId, v, [0, 0, 1], 0);
  });
}

/** One module alone, centred on the origin at a fixed size: the compare cards' renders. */
export function buildModuleModel(
  kitId: ShipKitId,
  id: ShipModuleId,
  slot: LoadoutSlot
): StagePart[] {
  return recentre(
    splitBuild(kitId, null, withModule(STOCK_LOADOUT, id), (part) => part === slot),
    0.9
  );
}

/** Inventory previews: atlas meshes, a tool's own hardware, and the hold's cargo. */
export type HangarItemModel =
  | MeshId
  | 'ore-pod'
  | 'silk-spool'
  | `tool-${HaulerUtilityId | ScoutUtilityId}`;

const { panel, glass, emissive, metal, trim, paint } = MESH_MATERIAL;

function along(x: number, halfWidth: number, height: number, base = 0): LoftStation {
  return { x, y: 0, halfWidth, height, base };
}

function sideways(y: number, halfWidth: number, height: number, base = 0): LoftStation {
  return { x: 0, y, halfWidth, height, base };
}

/** The ore hold's pod: a steel-framed canister whose glass band shows the glowing ore inside. */
function orePod(builder: MeshBuilder): void {
  addLoft(
    builder,
    [
      along(-0.7, 0.36, 0.42),
      along(-0.6, 0.46, 0.5),
      along(0.6, 0.46, 0.5),
      along(0.7, 0.36, 0.42),
    ],
    { profile: LOFT_PROFILE.armor, material: [metal, panel, panel, panel, panel, metal] }
  );
  addLoft(builder, [along(-0.45, 0.47, 0.1, 0.3), along(0.45, 0.47, 0.1, 0.3)], {
    profile: LOFT_PROFILE.box,
    material: glass,
    outlineEdge: 0.4,
  });
  for (const x of [-0.62, -0.2, 0.2, 0.62]) {
    addLoft(builder, [along(x - 0.03, 0.49, 0.52), along(x + 0.03, 0.49, 0.52)], {
      profile: LOFT_PROFILE.box,
      material: metal,
      outlineEdge: 0.5,
    });
  }
  for (const [x, y, r] of [
    [-0.28, 0.12, 0.09],
    [0.05, -0.1, 0.12],
    [0.3, 0.14, 0.08],
  ] as const) {
    addDome(builder, x, y, r, r, 0.5, 0.14, emissive, 6);
  }
  addLoft(builder, [along(-0.5, 0.05, 0.02, 0.52), along(0.5, 0.05, 0.02, 0.52)], {
    profile: LOFT_PROFILE.box,
    material: trim,
    outlineEdge: 0.1,
  });
}

/** A spool of spider silk on a steel axle between painted flanges. */
function silkSpool(builder: MeshBuilder): void {
  addLoft(builder, [sideways(-0.4, 0.3, 0.6), sideways(0.4, 0.3, 0.6)], {
    profile: LOFT_PROFILE.tube,
    across: [1, 0],
    material: emissive,
  });
  for (const y of [-0.5, 0.42]) {
    addLoft(builder, [sideways(y, 0.42, 0.84), sideways(y + 0.08, 0.42, 0.84)], {
      profile: LOFT_PROFILE.tube,
      across: [1, 0],
      material: [metal, metal, paint, paint, metal, metal],
    });
  }
  addLoft(builder, [sideways(-0.62, 0.08, 0.5, 0.17), sideways(0.62, 0.08, 0.5, 0.17)], {
    profile: LOFT_PROFILE.tube,
    across: [1, 0],
    material: metal,
  });
}

/** The Survey Probe: a finned capsule with a lit sensor nose and a hot tail. */
function surveyProbe(builder: MeshBuilder): void {
  addLoft(
    builder,
    [
      along(-0.7, 0.12, 0.2),
      along(-0.5, 0.2, 0.34),
      along(0.3, 0.2, 0.34),
      along(0.6, 0.1, 0.2),
      along(0.72, 0.02, 0.08),
    ],
    { profile: LOFT_PROFILE.tube, material: [metal, metal, paint, paint, metal, metal] }
  );
  addLoft(builder, [along(0, 0.21, 0.05, 0.3), along(0.2, 0.21, 0.05, 0.3)], {
    profile: LOFT_PROFILE.tube,
    material: glass,
  });
  for (const side of [1, -1]) {
    addLoft(
      builder,
      [
        { x: -0.6, y: 0.18 * side, halfWidth: 0.012, height: 0.18, base: 0.04 },
        { x: -0.78, y: 0.42 * side, halfWidth: 0.01, height: 0.1, base: 0.02 },
      ],
      { profile: LOFT_PROFILE.box, material: [metal, metal, trim, metal, metal], outlineEdge: 0.5 }
    );
  }
  addDome(builder, 0.66, 0, 0.05, 0.05, 0.14, 0.06, trim, 6);
  addDome(builder, -0.72, 0, 0.06, 0.1, 0.06, 0.08, emissive, 8);
}

function itemPart(floats: readonly number[]): StagePart[] {
  const extent = meshPlanarExtent(floats) || 1;
  const vertices = toStage(floats, 1 / extent);
  return recentre([makePart('core', 0, null, vertices, [0, 0, 1], 0)], 0.95);
}

/** One inventory item as a stage preview. */
export function buildItemModel(model: HangarItemModel): StagePart[] {
  if (model === 'ore-pod' || model === 'silk-spool' || model === 'tool-survey_probe') {
    const builder = createMeshBuilder(model.length);
    if (model === 'ore-pod') {
      orePod(builder);
    } else if (model === 'silk-spool') {
      silkSpool(builder);
    } else {
      surveyProbe(builder);
    }
    return itemPart(builder.vertices);
  }
  if (model === 'tool-mineral_scan') {
    return buildModuleModel('scout', STOCK_LOADOUT.scanner, 'scanner');
  }
  if (model.startsWith('tool-')) {
    // A Hauler tool: the bay hardware alone, lifted out of the hull it rides in.
    const utility = model.slice('tool-'.length) as HaulerUtilityId;
    return recentre(
      splitBuild('hauler', utility, STOCK_LOADOUT, (slot) => slot === 'utility'),
      0.95
    );
  }
  const atlas = meshAtlas();
  const entry = atlas.entries[model as MeshId];
  return itemPart(
    Array.from(
      atlas.vertices.subarray(
        entry.base * MESH_FLOATS_PER_VERTEX,
        (entry.base + entry.count) * MESH_FLOATS_PER_VERTEX
      )
    )
  );
}
