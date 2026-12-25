// Bakes hulls off the main thread: a bake takes a good part of a second. `shipHulls.ts` asks.
import { shipPartNames } from '../hangar/hangarModel';
import { loadHeroParts } from '../hangar/hero/loadHeroMeshes';
import { bakeShip } from './shipBake';
import type { ShipFit } from './shipPictures';

self.onmessage = async ({ data }: MessageEvent<ShipFit>) => {
  await loadHeroParts(shipPartNames(data.kitId, data.loadout, data.utility));
  const bake = bakeShip(data);
  const pictures = [bake.paint, bake.finish, bake.relief, bake.light];
  self.postMessage(
    { fit: data, bake },
    { transfer: pictures.map((picture) => picture.buffer as ArrayBuffer) }
  );
};
