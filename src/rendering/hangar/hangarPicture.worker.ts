// Paints the hangar's card pictures off the main thread: one takes longer than a frame.
// `hangarThumbnail.ts` asks, one at a time.
import { type PictureSubject, paintPicture } from './hangarPicture';
import { loadHeroMeshes } from './hero/loadHeroMeshes';

async function paint(subject: PictureSubject): Promise<void> {
  await loadHeroMeshes();
  const picture = paintPicture(subject);
  self.postMessage({ picture }, { transfer: [picture] });
}

self.onmessage = ({ data }: MessageEvent<PictureSubject>) => {
  // A rejection in a worker reaches no one, so the page is told.
  paint(data).catch((error: unknown) => self.postMessage({ failure: String(error) }));
};
