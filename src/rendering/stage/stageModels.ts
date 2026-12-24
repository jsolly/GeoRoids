/** Every model the title's stage shows: the hangar's hero ships as they are fitted, their pads, the foundry and the rocks. */

import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { gridMetres } from '../hangar/hangarFloor';
import {
  buildHangarModel,
  type HangarModel,
  STAGE_FLOOR_Z,
  shipPartNames,
} from '../hangar/hangarModel';
import { type Coarser, coarser } from '../hangar/hero/coarser';
import type { HeroBody, HeroPart } from '../hangar/hero/heroPass';
import { type HeroShape, joined } from '../hangar/hero/heroShape';
import { type OcclusionGrid, occlusionGrid } from '../hangar/hero/occlusion';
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

export function stageModels(loadout: ShipLoadout): StageModels {
  const pad = (kit: ShipKitId) => {
    const { pedestal, names } = stageTurntable(kit, STAGE_FLOOR_Z, gridMetres(kit));
    return setPiece(joined([pedestal, ...names]));
  };
  return {
    ships: stageShips(loadout),
    pads: { scout: pad('scout'), hauler: pad('hauler') },
    foundry: setPiece(stageFoundry(STAGE_FLOOR_Z)),
    rocks: stageRocks(),
  };
}

/** A set piece as a body on its own under the `model` matrix. */
export function setBody(part: HeroPart, model: Float32Array): HeroBody {
  return { parts: [part], poses: [{ model, highlight: 0, flash: 0, out: 1 }], whole: null };
}

/**
 * A hull's parts as the title draws them. Seated, a part is shadowed by the
 * whole model alone, so its own grid is never worked out.
 */
export function shipParts(ship: HangarModel, from: Coarser): readonly HeroPart[] {
  return ship.parts.map((part) => ({ ...coarser(part, from), seam: part.seam, alone: null }));
}

/** A hull with every module seated, its legs drawn up into it by `stowed` model units. */
export function shipBody(
  ship: HangarModel,
  model: Float32Array,
  stowed: number,
  from: Coarser
): HeroBody {
  const seated = { model, highlight: 0, flash: 0, out: 0 };
  const raised = Float32Array.from(model);
  for (let k = 0; k < 3; k++) {
    raised[12 + k] = (model[12 + k] as number) + stowed * (model[8 + k] as number);
  }
  return {
    parts: shipParts(ship, from),
    poses: ship.parts.map((part) => (part.slot === 'gear' ? { ...seated, model: raised } : seated)),
    whole: ship.whole,
  };
}
