// Bakes hulls off the main thread: a bake takes a good part of a second. `shipHulls.ts` asks.
import { STOCK_LOADOUT } from '../../../shared/loadout';
import { shipPartNames } from '../hangar/hangarModel';
import { loadHeroParts } from '../hangar/hero/loadHeroMeshes';
import { bakeShip } from './shipBake';
import type { ShipFit } from './shipPictures';

self.onmessage = async ({ data }: MessageEvent<ShipFit>) => {
  // A refit is measured beside its stock hull, so both kits of parts are needed.
  const fitted = [data.loadout, STOCK_LOADOUT];
  await loadHeroParts(
    fitted.flatMap((loadout) => [...shipPartNames(data.kitId, loadout, data.utility)])
  );
  const bake = bakeShip(data);
  const pictures = [bake.paint, bake.finish, bake.relief, bake.light];
  self.postMessage(
    { fit: data, bake },
    { transfer: pictures.map((picture) => picture.buffer as ArrayBuffer) }
  );
};
