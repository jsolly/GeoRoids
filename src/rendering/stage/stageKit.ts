/**
 * The title's two ships as they are fitted, worked out whole in `stageKit.worker.ts`: on the page's
 * own thread they held it still for most of a second, at every refit. The page takes them over as if
 * it had made them itself, so both renderers, and the hangar after them, find every part and fold ready.
 */

import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { finishedParts, type HangarModel, keepModel, type StagePart } from '../hangar/hangarModel';
import { type Folds, foldsOf, keepFolds } from '../hangar/hero/coarser';
import { type StageShips, shipParts, stageShips } from './stageModels';

interface ShipMade {
  readonly model: HangarModel;
  readonly parts: ReadonlyMap<string, StagePart>;
  readonly folds: ReadonlyMap<StagePart, Folds>;
}

/** As they cross from the worker. */
export type ShipsMade = Readonly<Record<ShipKitId, ShipMade>>;

function shipMade(model: HangarModel): ShipMade {
  // Asked for once, a fold is kept: these are the two the renderers draw a hull from.
  shipParts(model, 'near');
  shipParts(model, 'far');
  return {
    model,
    parts: finishedParts(model),
    folds: new Map(model.parts.map((part) => [part, foldsOf(part)])),
  };
}

/** In the worker: both hulls with `loadout` mounted. */
export function makeShips(loadout: ShipLoadout): ShipsMade {
  const { scout, hauler } = stageShips(loadout);
  return { scout: shipMade(scout), hauler: shipMade(hauler) };
}

/** On the page: the hulls a worker made. */
export function takeShips(ships: ShipsMade): StageShips {
  const take = ({ model, parts, folds }: ShipMade) => {
    const kept = keepModel(model, parts);
    for (const [index, part] of model.parts.entries()) {
      // A part the page has already, from the hangar, stays its own; so does a fold of it whose mesh
      // the graphics card holds.
      const own = kept.parts[index] ?? part;
      keepFolds(own, { ...folds.get(part), ...foldsOf(own) });
    }
    return kept;
  };
  return { scout: take(ships.scout), hauler: take(ships.hauler) };
}
