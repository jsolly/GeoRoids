/** Every model the title's stage shows: the hangar's hero ships as they are fitted, their pads, the foundry and the rocks. */

import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { gridMetres } from '../hangar/hangarFloor';
import {
  buildHangarModel,
  type HangarModel,
  STAGE_FLOOR_Z,
  type StagePart,
  shipPartNames,
} from '../hangar/hangarModel';
import { type Coarser, coarser } from '../hangar/hero/coarser';
import { compose, type PilotPose, posePilot } from '../hangar/hero/heroCrew';
import type { HeroBody, HeroPart } from '../hangar/hero/heroPass';
import { type HeroShape, joined } from '../hangar/hero/heroShape';
import { type OcclusionGrid, occlusionGrid } from '../hangar/hero/occlusion';
import type { Vec3 } from '../hangar/hero/solid';
import { stageTurntable } from '../hangar/hero/stageSet';
import { stageFoundry } from './stageFoundry';
import type { StageMesh } from './stageGeometry';
import { type StageRockKey, stageRocks } from './stageScene';

export type StageShips = Readonly<Record<ShipKitId, HangarModel>>;

export interface StageModels {
  readonly ships: StageShips;
  readonly pads: Readonly<Record<ShipKitId, HeroPart>>;
  readonly foundry: HeroPart;
  readonly rocks: Readonly<Record<StageRockKey, StageMesh>>;
}

function setPiece(shape: HeroShape): HeroPart & { readonly alone: OcclusionGrid } {
  return { ...shape, seam: [0, 0, 0], alone: occlusionGrid([shape]) };
}

/** Both hulls with `loadout` mounted. */
export function stageShips(loadout: ShipLoadout): StageShips {
  return {
    scout: buildHangarModel('scout', loadout, null),
    hauler: buildHangarModel('hauler', loadout, null),
  };
}

/** The hero parts `stageShips` is built from: all the title has to wait for. */
export function stagePartNames(loadout: ShipLoadout): readonly string[] {
  return [...shipPartNames('scout', loadout, null), ...shipPartNames('hauler', loadout, null)];
}

/** The stage round `ships`, all of which one page builds once. */
export function stageModels(ships: StageShips): StageModels {
  const pad = (kit: ShipKitId) => {
    const { pedestal, names } = stageTurntable(kit, STAGE_FLOOR_Z, gridMetres(kit));
    return setPiece(joined([pedestal, ...names]));
  };
  return {
    ships,
    pads: { scout: pad('scout'), hauler: pad('hauler') },
    foundry: setPiece(stageFoundry(STAGE_FLOOR_Z)),
    rocks: stageRocks(),
  };
}

/** A set piece as a body on its own under the `model` matrix. */
export function setBody(part: HeroPart, model: Float32Array): HeroBody {
  return { parts: [part], poses: [{ model, highlight: 0, flash: 0, out: 1 }], whole: null };
}

/** The parts the launch goes in close on are drawn as modelled: folded, a visor's thin shell would cross itself. */
const CLOSE_UP: ReadonlySet<StagePart['slot']> = new Set(['core', 'crew', 'canopy']);

/**
 * A hull's parts as the title draws them. Seated, a part is shadowed by the
 * whole model alone, so its own grid is never worked out.
 */
export function shipParts(ship: HangarModel, from: Coarser): readonly HeroPart[] {
  return ship.parts.map((part) => ({
    ...(from === 'near' && CLOSE_UP.has(part.slot) ? part : coarser(part, from)),
    seam: part.seam,
    alone: null,
    clear: part.clear,
    seat: part.seat,
  }));
}

/** What moves on a hull that stands on its pad, in radians round each part's own mount. */
export interface HullMoves {
  /** A Scout's dish: to port, and up. */
  readonly dish: readonly [aside: number, up: number];
  /** Engine bells swung up, port and starboard ones apart; the middle one between. */
  readonly bells: readonly [port: number, starboard: number];
  /** The guns' turn to port. */
  readonly guns: number;
  /** The Hauler's winch, nodding on its mount. */
  readonly winch: number;
  /** What each pilot is doing, in the order of `SEATS`. */
  readonly crew: readonly PilotPose[];
}

/** `model` with the part turned to port and tipped nose up round `about`, both in model space. */
function turnedPart(model: Float32Array, about: Vec3, aside: number, up: number): Float32Array {
  if (aside === 0 && up === 0) {
    return model;
  }
  const [ca, sa, cu, su] = [Math.cos(aside), Math.sin(aside), Math.cos(up), Math.sin(up)];
  const axes = [
    [ca * cu, sa * cu, su],
    [-sa, ca, 0],
    [-ca * su, -sa * su, cu],
  ] as const;
  const out = Float32Array.from(model);
  for (let row = 0; row < 3; row++) {
    const at = (column: number) => model[column * 4 + row] as number;
    let origin = at(3);
    for (const [column, axis] of axes.entries()) {
      const turned = at(0) * axis[0] + at(1) * axis[1] + at(2) * axis[2];
      out[column * 4 + row] = turned;
      origin += (about[column] as number) * (at(column) - turned);
    }
    out[12 + row] = origin;
  }
  return out;
}

/**
 * A hull with every module seated, its legs drawn up into it by `stowed` model units and its
 * moving parts where `moves` has them.
 */
export function shipBody(
  ship: HangarModel,
  model: Float32Array,
  { stowed, moves }: { readonly stowed: number; readonly moves: HullMoves },
  from: Coarser
): HeroBody {
  const seated = { model, highlight: 0, flash: 0, out: 0 };
  const raised = Float32Array.from(model);
  for (let k = 0; k < 3; k++) {
    raised[12 + k] = (model[12 + k] as number) + stowed * (model[8 + k] as number);
  }
  const { dish, bells, guns, winch, crew } = moves;
  const placed = ({ slot, side, seam }: StagePart): Float32Array => {
    switch (slot) {
      case 'gear':
        return raised;
      case 'scanner':
        return turnedPart(model, seam, ...dish);
      case 'engine':
        return turnedPart(
          model,
          seam,
          0,
          side === 0 ? (bells[0] + bells[1]) / 2 : side === 1 ? bells[0] : bells[1]
        );
      case 'laser':
        return turnedPart(model, seam, guns, 0);
      case 'towRig':
        return turnedPart(model, seam, 0, winch);
      default:
        return model;
    }
  };
  const pilots: ReturnType<typeof posePilot>[] = [];
  const posed = (part: StagePart) => {
    if (!part.limb) {
      return { ...seated, model: placed(part) };
    }
    const { pilot, name, at, scale } = part.limb;
    pilots[pilot] ??= posePilot(at, scale, crew[pilot] as PilotPose);
    const { turn, toSeat } = (pilots[pilot] as ReturnType<typeof posePilot>)[name];
    return { ...seated, model: compose(model, turn), seat: toSeat };
  };
  return {
    parts: shipParts(ship, from),
    poses: ship.parts.map(posed),
    whole: ship.whole,
  };
}
