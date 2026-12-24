/**
 * What each drive's exhaust looks like, in flight and in the hangar's test
 * burn: the Torch burns a long, narrow, blue-white jet; the Vane thrusters a
 * short, broad green wash; the Kestrel the stock amber flame.
 */

import type { ShipModuleId } from '../../../shared/loadout';
import type { Rgb } from './shading';

export interface EnginePlume {
  /** Scales on sample life, plume width, exhaust speed and the bell's halo. */
  readonly life: number;
  readonly width: number;
  readonly speed: number;
  readonly halo: number;
  /** The drive's own flame color. */
  readonly flame: Rgb;
  /** Share of it in flight at full thrust; the rest keeps the pilot's callsign color. */
  readonly heat: number;
}

const STOCK: EnginePlume = {
  life: 1,
  width: 1,
  speed: 1,
  halo: 1,
  flame: [1, 0.58, 0.2],
  heat: 0,
};

const PLUMES: Readonly<Partial<Record<ShipModuleId, EnginePlume>>> = {
  'engine-torch': {
    life: 1.55,
    width: 0.7,
    speed: 1.5,
    halo: 1.35,
    flame: [0.58, 0.76, 1],
    heat: 0.6,
  },
  'engine-vane': {
    life: 0.7,
    width: 1.45,
    speed: 0.75,
    halo: 0.85,
    flame: [0.42, 1, 0.7],
    heat: 0.4,
  },
};

/** The fitted drive's plume; a module that is not a drive burns as the stock one. */
export function enginePlume(id: ShipModuleId | null): EnginePlume {
  return (id === null ? undefined : PLUMES[id]) ?? STOCK;
}
