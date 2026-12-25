// Bakes hulls off the main thread, so that no frame waits for one. `shipHulls.ts` asks.
import { loadPlayHulls } from './loadPlayHulls';
import { bakeShip } from './shipBake';
import type { ShipFit } from './shipPictures';

self.onmessage = async ({ data }: MessageEvent<ShipFit>) => {
  await loadPlayHulls();
  const bake = bakeShip(data);
  const pictures = [bake.paint, bake.finish, bake.relief, bake.light];
  self.postMessage(
    { fit: data, bake },
    { transfer: pictures.map((picture) => picture.buffer as ArrayBuffer) }
  );
};
