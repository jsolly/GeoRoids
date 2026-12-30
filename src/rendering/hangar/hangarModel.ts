/**
 * The hangar's hero models (art canon, "Menu stage"), split at their mounts:
 * the hull a pilot flies with the loadout they chose, each module a part of
 * its own that can fly out along its mount axis, be lifted, and be swapped.
 * The hardware itself comes from `hero/`; this module places it, measures it
 * and keeps every finished part, so swapping back to a module is free.
 *
 * Model space: x forward (fore), y to port, z up; a hull reaches about radius
 * 1. Vertices are `hero/solid.ts` floats.
 */

import {
  kitSlots,
  type LoadoutSlot,
  type ShipLoadout,
  type ShipModuleId,
} from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import { serviceDrone } from './hero/drone';
import { HAULER_MOUNT, HAULER_SCALE, haulerCore } from './hero/haulerHero';
import { type CrewLimb, LIMBS, SEATS, type Seat, seatOf } from './hero/heroCrew';
import { HERO_FLOATS, type HeroShape } from './hero/heroShape';
import { ITEM_BUILDERS, type ItemHeroId } from './hero/items';
import { type OcclusionGrid, occlusionGrid } from './hero/occlusion';
import { SCOUT_MOUNT, scoutCore, scoutWing } from './hero/scoutHero';
import { HERO, Solid, unit, type Vec3 } from './hero/solid';

/** The deck the landing gear stands on. */
export const STAGE_FLOOR_Z = -0.3;

/**
 * `core` is the fixed hull, `gear` its legs, `crew` its cabin and the pilots in it, `canopy` the
 * glass over them and `tool` the Hauler's bay hardware; `traffic` is what goes about the bay behind
 * the ship on its own rounds. The rest are loadout mounts.
 */
type StageSlot = LoadoutSlot | 'core' | 'gear' | 'crew' | 'canopy' | 'tool' | 'traffic';
/** 1 port, -1 starboard, 0 on the centreline. */
type StageSide = -1 | 0 | 1;

/** An engine's throat: the stage lights it and hangs a short plume of light on it. */
interface PartGlow {
  readonly at: Vec3;
  readonly radius: number;
}

export interface StagePart extends HeroShape {
  readonly slot: StageSlot;
  readonly side: StageSide;
  readonly moduleId: ShipModuleId | null;
  /** Nothing shades a part afloat but the sky baked into it. */
  readonly alone: null;
  /** Unit direction the part flies out along when the ship explodes. */
  readonly axis: Vec3;
  /** Distance travelled at full explode, in model units. */
  readonly travel: number;
  /** The part's centre: callouts and framing aim here. */
  readonly anchor: Vec3;
  /** Where the part meets the hull. */
  readonly seam: Vec3;
  /** Farthest vertex from the anchor. */
  readonly radius: number;
  /** The seated part's outermost points: what the camera and the key's shadow must hold. */
  readonly corners: readonly Vec3[];
  readonly glows: readonly PartGlow[];
  /** Glass that shows what is behind it. */
  readonly clear: boolean;
  /** A pilot's moving part: which of the crew's (by their place in `SEATS`), what it is, and the seat it is placed in. */
  readonly limb: {
    readonly pilot: number;
    readonly name: CrewLimb;
    readonly at: Seat;
    readonly scale: number;
  } | null;
  /** The way from model space into its pilot's seat, for the crew and their cabin. */
  readonly seat: Float32Array | null;
}

export interface HangarModel {
  readonly parts: readonly StagePart[];
  /** The parts that shade the rest: all but what sits behind the glass. */
  readonly shading: readonly StagePart[];
  /** Contact shadow of the whole model with every part seated. */
  readonly whole: OcclusionGrid;
  /** The turn it opens at, for what opens: from there no part lies over the hull or another part. */
  readonly openYaw?: number;
}

/**
 * Where each ship is turned to as it opens. These and the mounts' axes and travels below were found
 * together, by drawing every module's outline from here and leaving none across another.
 */
const OPEN_YAW: Readonly<Record<ShipKitId, number>> = { scout: -0.8, hauler: -1.29 };

interface Mount {
  readonly at: Vec3;
  readonly axis: Vec3;
  readonly travel: number;
}

function measure(vertices: Float32Array) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const hot = [0, 0, 0];
  let hotCount = 0;
  for (let i = 0; i < vertices.length; i += HERO_FLOATS) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k] as number, vertices[i + k] as number);
      max[k] = Math.max(max[k] as number, vertices[i + k] as number);
    }
    if (Math.floor((vertices[i + 6] as number) + 0.001) === HERO.hot) {
      hotCount++;
      for (let k = 0; k < 3; k++) {
        hot[k] = (hot[k] as number) + (vertices[i + k] as number);
      }
    }
  }
  const middle = (k: number) => ((min[k] as number) + (max[k] as number)) / 2;
  const anchor: Vec3 = [middle(0), middle(1), middle(2)];
  let radius = 0;
  for (let i = 0; i < vertices.length; i += HERO_FLOATS) {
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
    const at: Vec3 = [
      (hot[0] as number) / hotCount,
      (hot[1] as number) / hotCount,
      (hot[2] as number) / hotCount,
    ];
    let spread = 0;
    for (let i = 0; i < vertices.length; i += HERO_FLOATS) {
      if (Math.floor((vertices[i + 6] as number) + 0.001) === HERO.hot) {
        spread = Math.max(
          spread,
          Math.hypot(
            (vertices[i] as number) - at[0],
            (vertices[i + 1] as number) - at[1],
            (vertices[i + 2] as number) - at[2]
          )
        );
      }
    }
    glows.push({ at, radius: spread });
  }
  return { anchor, radius, corners: extremes(vertices), glows };
}

/** The farthest point each way, faces, edges and corners of a cube alike. */
function extremes(vertices: Float32Array): Vec3[] {
  const ways: Vec3[] = [];
  for (let k = 0; k < 27; k++) {
    if (k !== 13) {
      ways.push([(k % 3) - 1, (Math.floor(k / 3) % 3) - 1, Math.floor(k / 9) - 1]);
    }
  }
  return ways.map(([wx, wy, wz]) => {
    let best = -Infinity;
    let at = 0;
    for (let i = 0; i < vertices.length; i += HERO_FLOATS) {
      const reach =
        (vertices[i] as number) * wx +
        (vertices[i + 1] as number) * wy +
        (vertices[i + 2] as number) * wz;
      if (reach > best) {
        best = reach;
        at = i;
      }
    }
    return [vertices[at] as number, vertices[at + 1] as number, vertices[at + 2] as number];
  });
}

const finished = new Map<string, StagePart>();

/** The finished parts of a model by key, for a worker to hand to the page. */
export function finishedParts(model: HangarModel): ReadonlyMap<string, StagePart> {
  const used = new Set(model.parts);
  return new Map([...finished].filter(([, made]) => used.has(made)));
}

/** Take a worker's models as this thread's own; of a part this thread has already, its own stays. */
export function keepModel(model: HangarModel, parts: ReadonlyMap<string, StagePart>): HangarModel {
  const own = new Map<StagePart, StagePart>();
  for (const [key, made] of parts) {
    const kept = finished.get(key) ?? made;
    finished.set(key, kept);
    own.set(made, kept);
  }
  return { ...model, parts: model.parts.map((made) => own.get(made) ?? made) };
}

/** Build a part once and keep it: a module looks the same every time it is fitted. */
function part(
  key: string,
  slot: StageSlot,
  side: StageSide,
  moduleId: ShipModuleId | null,
  mount: Mount,
  seed: number,
  build: (s: Solid) => void,
  crew: Pick<StagePart, 'limb' | 'seat'> = { limb: null, seat: null }
): StagePart {
  const known = finished.get(key);
  if (known) {
    return known;
  }
  const solid = new Solid(seed);
  solid.within(side === -1 ? { scale: [1, -1, 1] } : {}, () => build(solid));
  const shape = solid.finish();
  const mirror = (v: Vec3): Vec3 => (side === -1 ? [v[0], -v[1], v[2]] : v);
  const made: StagePart = {
    slot,
    side,
    moduleId,
    ...shape,
    alone: null,
    axis: unit(mirror(mount.axis)),
    travel: mount.travel,
    seam: mirror(mount.at),
    clear: slot === 'canopy',
    ...crew,
    ...measure(shape.vertices),
  };
  finished.set(key, made);
  return made;
}

/** The loadout mount a part fills, or null for what a refit never moves. */
export function mountOf(piece: Pick<StagePart, 'slot'> | undefined): LoadoutSlot | null {
  const slot = piece?.slot;
  return slot === undefined ||
    slot === 'core' ||
    slot === 'gear' ||
    slot === 'crew' ||
    slot === 'canopy' ||
    slot === 'tool' ||
    slot === 'traffic'
    ? null
    : slot;
}

const FIXED: Mount = { at: [0, 0, 0], axis: [0, 0, 1], travel: 0 };
const PAIR = [1, -1] as const;

/** The cabin a hull was opened for, the pilots in it at rest, and the glass over them. */
function crewParts(kitId: ShipKitId, scale: number): StagePart[] {
  const { cabin, canopy } = CABIN[kitId];
  const parts: StagePart[] = cabin.map((side) =>
    part(
      `${kitId}:cabin:${side}`,
      'crew',
      side,
      null,
      FIXED,
      41,
      (s) => s.within({ scale }, () => s.cast(`${kitId}-cabin`)),
      { limb: null, seat: seatOf(SEATS[kitId][0] as Seat, scale) }
    )
  );
  for (const [pilot, seat] of SEATS[kitId].entries()) {
    const { at, side } = seat;
    for (const name of LIMBS) {
      parts.push(
        part(
          `${kitId}:pilot ${pilot}:${name}`,
          'crew',
          0,
          null,
          FIXED,
          43,
          (s) =>
            s.within(
              {
                at: [at[0] * scale, at[1] * scale, at[2] * scale],
                scale: [scale, scale * side, scale],
              },
              () => s.cast(`crew-${name}`)
            ),
          { limb: { pilot, name, at: seat, scale }, seat: seatOf(seat, scale) }
        )
      );
    }
  }
  parts.push(
    part(`${kitId}:canopy`, 'canopy', 0, null, FIXED, 47, (s) =>
      s.within({ scale }, () => s.cast(canopy))
    )
  );
  return parts;
}
/** Which halves of a cabin its file is cast on: the Hauler's crew sit side by side in mirrored ones. */
const CABIN = {
  scout: { cabin: [0], canopy: 'scout-canopy' },
  hauler: { cabin: [1, -1], canopy: 'hauler-canopy' },
} as const;

function scoutParts(loadout: ShipLoadout): StagePart[] {
  const parts = [
    part('scout', 'core', 0, null, FIXED, 3, scoutCore),
    part('scout:gear', 'gear', 0, null, FIXED, 3, (s) => s.cast('scout-gear')),
    ...crewParts('scout', 1),
  ];
  const { wing, mainEngine, nacelle: pod, laser: gun, scanner: nose } = SCOUT_MOUNT;
  for (const side of PAIR) {
    parts.push(
      part(
        `scout:${loadout.hull}:${side}`,
        'hull',
        side,
        loadout.hull,
        { at: wing, axis: [0.05, 0.98, 0.18], travel: 0.37 },
        11,
        (s) => scoutWing(s, loadout.hull)
      )
    );
  }
  parts.push(
    part(
      `scout:${loadout.engine}:0`,
      'engine',
      0,
      loadout.engine,
      { at: mainEngine, axis: [-0.98, 0, -0.18], travel: 0.28 },
      17,
      (s) => s.within({ at: mainEngine }, () => s.cast(loadout.engine))
    )
  );
  for (const side of PAIR) {
    parts.push(
      part(
        `scout:${loadout.engine}:${side}`,
        'engine',
        side,
        loadout.engine,
        { at: [pod[0], pod[1] - 0.077, pod[2]], axis: [-0.57, -0.06, 0.82], travel: 0.61 },
        19,
        (s) => s.within({ at: pod }, () => s.cast(loadout.engine.replace('engine-', 'nacelle-')))
      )
    );
  }
  for (const side of PAIR) {
    parts.push(
      part(
        `scout:${loadout.laser}:${side}`,
        'laser',
        side,
        loadout.laser,
        { at: gun, axis: [0.1, 0.45, 0.84], travel: 0.76 },
        23,
        (s) => s.within({ at: gun }, () => s.cast(loadout.laser))
      )
    );
  }
  parts.push(
    part(
      `scout:${loadout.scanner}`,
      'scanner',
      0,
      loadout.scanner,
      { at: nose, axis: [0.93, 0, 0.36], travel: 0.28 },
      29,
      (s) => s.within({ at: nose, scale: 0.9 }, () => s.cast(loadout.scanner))
    )
  );
  return parts;
}

function haulerParts(loadout: ShipLoadout, utility: HaulerUtilityId | null): StagePart[] {
  const scale = HAULER_SCALE;
  const seat = (v: Vec3): Vec3 => [v[0] * scale, v[1] * scale, v[2] * scale];
  const { sponson, engine: stern, laser: gun, towRig: rig } = HAULER_MOUNT;
  const parts = [
    part('hauler', 'core', 0, null, FIXED, 5, (s) => s.within({ scale }, () => haulerCore(s))),
    part('hauler:gear', 'gear', 0, null, FIXED, 5, (s) =>
      s.within({ scale }, () => s.cast('hauler-gear'))
    ),
    ...crewParts('hauler', scale),
  ];
  if (utility) {
    parts.push(
      part(`hauler:${utility}`, 'tool', 0, null, FIXED, 31, (s) =>
        s.within({ scale }, () => s.cast(`tool-${utility}`))
      )
    );
  }
  for (const side of PAIR) {
    parts.push(
      part(
        `hauler:${loadout.hull}:${side}`,
        'hull',
        side,
        loadout.hull,
        { at: seat(sponson), axis: [-0.02, 1, 0.02], travel: 0.28 },
        11,
        (s) => s.within({ at: seat(sponson), scale }, () => s.cast(`hauler-${loadout.hull}`))
      )
    );
  }
  for (const side of PAIR) {
    parts.push(
      part(
        `hauler:${loadout.engine}:${side}`,
        'engine',
        side,
        loadout.engine,
        { at: seat(stern), axis: [-0.9, 0.45, 0.06], travel: 0.36 },
        17,
        (s) => s.within({ at: seat(stern), scale: scale * 1.16 }, () => s.cast(loadout.engine))
      )
    );
  }
  for (const side of PAIR) {
    parts.push(
      part(
        `hauler:${loadout.laser}:${side}`,
        'laser',
        side,
        loadout.laser,
        { at: seat(gun), axis: [-0.08, 0.05, 0.98], travel: 0.6 },
        23,
        (s) => s.within({ at: seat(gun), scale: scale * 1.45 }, () => s.cast(loadout.laser))
      )
    );
  }
  parts.push(
    part(
      `hauler:${loadout.towRig}`,
      'towRig',
      0,
      loadout.towRig,
      { at: seat(rig), axis: [-0.94, 0, 0.33], travel: 0.28 },
      37,
      (s) => s.within({ at: seat(rig), scale: scale * 1.15 }, () => s.cast(loadout.towRig))
    )
  );
  return parts;
}

/** The hero parts `buildHangarModel` places for this hull, by the names of their files: fetch these first. */
export function shipPartNames(
  kitId: ShipKitId,
  { hull, engine, laser, scanner, towRig }: ShipLoadout,
  utility: HaulerUtilityId | null
): readonly string[] {
  return [
    `${kitId}-core`,
    `${kitId}-gear`,
    `${kitId}-cabin`,
    `${kitId}-canopy`,
    ...LIMBS.map((limb) => `crew-${limb}`),
    `${kitId}-${hull}`,
    engine,
    laser,
    ...(kitId === 'scout'
      ? [engine.replace('engine-', 'nacelle-'), scanner]
      : [towRig, ...(utility ? [`tool-${utility}`] : [])]),
  ];
}

/** The hero model for `kitId` with `loadout` mounted: the hull first, then each mount in slot order. */
export function buildHangarModel(
  kitId: ShipKitId,
  loadout: ShipLoadout,
  utility: HaulerUtilityId | null
): HangarModel {
  const slots: readonly StageSlot[] = kitSlots(kitId);
  const parts = kitId === 'scout' ? scoutParts(loadout) : haulerParts(loadout, utility);
  parts.sort((a, b) => slots.indexOf(a.slot) - slots.indexOf(b.slot));
  // The crew sit inside the hull: the shadow baked into them already has it over them.
  const shading = parts.filter(({ slot }) => !INSIDE.has(slot));
  return {
    parts,
    shading,
    openYaw: OPEN_YAW[kitId],
    /** Worked out when first asked for: the stage does it in steps, ahead of its first picture. */
    get whole() {
      return occlusionGrid(shading);
    },
  };
}
const INSIDE: ReadonlySet<StageSlot> = new Set(['crew', 'canopy']);

/**
 * One finished object on its own: centred over the deck, its farthest point
 * `size` from the centre, standing on the deck or hovering `hover` above it.
 * The camera leaves room for an object `room` times as large.
 */
function display(
  key: string,
  size: number,
  hover: number,
  turn: number,
  build: (s: Solid) => void,
  room = 1
): HangarModel {
  const draft = new Solid(7);
  draft.within({ turn: [turn, 0, 0] }, () => build(draft));
  const { anchor, radius, corners } = measure(draft.finish().vertices);
  const low = Math.min(...corners.map((corner) => corner[2]));
  const scale = size / radius;
  const made = part(key, 'core', 0, null, FIXED, 7, (s) =>
    s.within(
      {
        at: [-anchor[0] * scale, -anchor[1] * scale, STAGE_FLOOR_Z + hover - low * scale],
        scale,
      },
      () => s.within({ turn: [turn, 0, 0] }, () => build(s))
    )
  );
  const framed: StagePart = {
    ...made,
    corners: made.corners.map((corner) => scaledFrom(made.anchor, corner, room)),
  };
  return { parts: [framed], shading: [made], whole: occlusionGrid([made]) };
}

function scaledFrom(from: Vec3, to: Vec3, scale: number): Vec3 {
  return [
    from[0] + (to[0] - from[0]) * scale,
    from[1] + (to[1] - from[1]) * scale,
    from[2] + (to[2] - from[2]) * scale,
  ];
}

/** The bay's drone, built round its own origin: the stage flies it. */
export function buildDrone(): StagePart {
  return part('drone', 'traffic', 0, null, FIXED, 53, serviceDrone);
}

/** The bay's tug with its driver, its wheels on z = 0: the stage drives it. */
export function buildTug(): StagePart {
  return part('tug', 'traffic', 0, null, FIXED, 59, (s) => {
    s.cast('bay-tug');
    // The dark under it: it drives facing the viewer's left, away from the key.
    s.shade([-0.012, 0.02, 0.004], [0.215, 0.12], HERO.rubber);
  });
}

/** One module alone, turned to its telling side: the compare cards' renders. */
export function buildModuleModel(
  kitId: ShipKitId,
  id: ShipModuleId,
  slot: LoadoutSlot
): HangarModel {
  const build: Readonly<Record<LoadoutSlot, (s: Solid) => void>> = {
    hull: (s) => (kitId === 'scout' ? scoutWing(s, id) : s.cast(`hauler-${id}`)),
    engine: (s) => s.cast(id),
    laser: (s) => s.cast(id),
    towRig: (s) => s.cast(id),
    scanner: (s) => s.cast(id),
  };
  const turn = {
    hull: kitId === 'scout' ? 155 : 170,
    engine: 58,
    laser: 0,
    towRig: -110,
    scanner: 0,
  }[slot];
  return display(`card:${kitId}:${id}`, 0.9, 0, turn, build[slot]);
}

/** What the inventory shows: a hero item, or one of the Hauler's bay tools. */
export type HangarItemModel = ItemHeroId | `tool-${HaulerUtilityId}`;

function isHeroItem(model: HangarItemModel): model is ItemHeroId {
  return model in ITEM_BUILDERS;
}

/** The Scout's pod beside the Hauler's: the stage shows both at one scale. */
const SCOUT_POD_SIZE = 0.68;

/** One inventory item as a stage model. Satellites hover; everything else stands on the deck. */
export function buildItemModel(model: HangarItemModel): HangarModel {
  if (isHeroItem(model)) {
    if (model.startsWith('ore-pod-scout')) {
      const [size, room] = [0.8 * SCOUT_POD_SIZE, 1 / SCOUT_POD_SIZE];
      return display(model, size, 0, 0, ITEM_BUILDERS[model], room);
    }
    const satellite = model.startsWith('eo-');
    return display(model, 0.8, satellite ? 0.3 : 0, satellite ? 4 : 0, ITEM_BUILDERS[model]);
  }
  return display(model, 0.8, 0.02, 0, (s) => s.cast(model));
}
