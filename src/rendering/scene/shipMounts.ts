/**
 * Where a fitted ship's engines burn and its guns fire, in the kit outline's
 * units. The models (`shipModels.ts`), the light baked onto their plating
 * (`shipDetail.ts`) and the exhaust and muzzle fire (`shipScene.ts`) all read
 * these places, so a refitted drive or gun lights up where its hardware is.
 */

import type { ShipLoadout, ShipModuleId } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';

/** A place on the hull: `f` forward, `p` across it. */
interface ShipMount {
  readonly f: number;
  readonly p: number;
}

interface KitMounts {
  /** Engine bells: a kit has the same number whatever drive is fitted. */
  readonly bells: readonly ShipMount[];
  /** The port side's muzzle; its twin mirrors it. */
  readonly gun: ShipMount;
}

const STOCK: Readonly<Record<ShipKitId, KitMounts>> = {
  scout: { bells: twin(0.38, -0.86, -0.86), gun: { f: 0.37, p: 0.265 } },
  hauler: { bells: twin(0.83, -0.86), gun: { f: 0.88, p: 0.775 } },
};

/** The mounts a module moves. */
const MOVED: Readonly<Record<ShipKitId, Partial<Record<ShipModuleId, Partial<KitMounts>>>>> = {
  scout: {
    'engine-torch': { bells: twin(0.365, -0.84, -0.94) },
    'laser-lance': { gun: { f: 0.78, p: 0.262 } },
    'laser-stitcher': { gun: { f: 0.45, p: 0.27 } },
  },
  hauler: {
    // The Torch's broad bells sit inboard, inside the stock ship's reach.
    'engine-torch': { bells: twin(0.785, -0.85) },
    'laser-lance': { gun: { f: 0.94, p: 0.875 } },
    'laser-stitcher': { gun: { f: 0.94, p: 0.79 } },
  },
};

/** A bell on each side at `p`, after the one on the spine when the kit has it. */
function twin(p: number, f: number, spine?: number): ShipMount[] {
  const pair = [
    { f, p },
    { f, p: -p },
  ];
  return spine === undefined ? pair : [{ f: spine, p: 0 }, ...pair];
}

export function shipBells(kitId: ShipKitId, loadout: ShipLoadout): readonly ShipMount[] {
  return MOVED[kitId][loadout.engine]?.bells ?? STOCK[kitId].bells;
}

/** The port muzzle: where its barrel ends. */
export function shipGun(kitId: ShipKitId, loadout: ShipLoadout): ShipMount {
  return MOVED[kitId][loadout.laser]?.gun ?? STOCK[kitId].gun;
}
