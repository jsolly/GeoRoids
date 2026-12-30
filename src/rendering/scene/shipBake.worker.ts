// Bakes hulls off the main thread, so that no frame waits for one. `shipHulls.ts` asks.
import { loadPlayHulls } from './loadPlayHulls';
import { bakeShip } from './shipBake';
import type { ShipBakeAnswer, ShipFit } from './shipPictures';

function answer(message: ShipBakeAnswer, transfer: ArrayBuffer[] = []): void {
  self.postMessage(message, { transfer });
}

self.onmessage = async ({ data }: MessageEvent<ShipFit>) => {
  try {
    await loadPlayHulls();
    const bake = bakeShip(data);
    const pictures = [bake.paint, bake.finish, bake.relief, bake.light];
    answer(
      { fit: data, bake },
      pictures.map((picture) => picture.buffer as ArrayBuffer)
    );
  } catch (error) {
    // An error thrown here reaches no page: the pilot who waits for this hull hears of it so.
    answer({ fit: data, failure: String(error) });
  }
};
