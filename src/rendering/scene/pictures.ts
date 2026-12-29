/** The pictures the world is drawn with, and how a renderer unpacks one that has landed (`pictureDownloads.ts`). */

export interface Picture {
  /** What the log calls it. */
  readonly name: string;
  readonly url: URL;
  readonly width: number;
  readonly height: number;
}

/** Unpacked, a picture is up to a hundred times the size of its file, so nobody keeps it who need not. */
export async function unpackPicture(picture: Picture, file: Blob): Promise<ImageBitmap> {
  const bitmap = await createImageBitmap(file, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  if (bitmap.width !== picture.width || bitmap.height !== picture.height) {
    throw new Error(
      `${picture.name} is ${bitmap.width}x${bitmap.height}, not ${picture.width}x${picture.height}`
    );
  }
  return bitmap;
}
