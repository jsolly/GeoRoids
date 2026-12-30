/**
 * What the title's stage is built from, worked out whole in `stageKit.worker.ts`: on the page's own
 * thread it held the menu still for seconds. The page takes it over as if it had made it itself, so
 * both renderers, and the hangar after them, find every part, fold and picture ready.
 */

import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { finishedParts, type HangarModel, keepModel, type StagePart } from '../hangar/hangarModel';
import { type Folds, foldsOf, keepFolds } from '../hangar/hero/coarser';
import { fireNoise, keepFireNoise } from './stageFire';
import { type StageFloor, type StageGrids, stageFloorLines, stageGrids } from './stageFloor';
import {
  type StageModels,
  type StageShips,
  shipParts,
  stageModels,
  stageShips,
} from './stageModels';
import { type StageStreak, stageStars } from './stageScene';
import { keepSky, type StageSky, stageSky } from './stageSky';
import { cloudTile, keepCloudTile } from './stageVeil';

/** Everything round the ships, which no refit changes. */
interface StageSetting {
  readonly models: Omit<StageModels, 'ships'>;
  readonly floor: StageFloor;
  readonly grids: StageGrids;
  readonly stars: readonly StageStreak[];
  readonly sky: StageSky;
  readonly clouds: Uint8Array;
  readonly noise: Uint8Array;
}

interface ShipMade {
  readonly model: HangarModel;
  readonly parts: ReadonlyMap<string, StagePart>;
  readonly folds: ReadonlyMap<StagePart, Folds>;
}

/** As it crosses from the worker. */
export interface StageMade {
  readonly ships: Readonly<Record<ShipKitId, ShipMade>>;
  /** Null for a refit of a stage that stands already. */
  readonly setting: StageSetting | null;
}

/** All a stage renderer and the scene start from. */
export interface StageKit extends Pick<StageSetting, 'floor' | 'grids' | 'stars'> {
  readonly models: StageModels;
}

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

/** In the worker: both hulls with `loadout` mounted, and with `whole` the stage they stand on. */
export function makeStage(loadout: ShipLoadout, whole: boolean): StageMade {
  const ships = stageShips(loadout);
  let setting: StageSetting | null = null;
  if (whole) {
    const { ships: _, ...models } = stageModels(ships);
    setting = {
      models,
      floor: stageFloorLines(),
      grids: stageGrids(),
      stars: stageStars(),
      sky: stageSky(),
      clouds: cloudTile(),
      noise: fireNoise(),
    };
  }
  return { ships: { scout: shipMade(ships.scout), hauler: shipMade(ships.hauler) }, setting };
}

/** On the page: the hulls a worker made. */
export function takeShips({ ships }: StageMade): StageShips {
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

/** On the page: the stage a worker made round `ships`. */
export function takeStage(setting: StageSetting, ships: StageShips): StageKit {
  keepSky(setting.sky);
  keepCloudTile(setting.clouds);
  keepFireNoise(setting.noise);
  const { floor, grids, stars, models } = setting;
  return { floor, grids, stars, models: { ...models, ships } };
}
