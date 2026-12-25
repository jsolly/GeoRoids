/**
 * The pictures on the hangar's module cards and inventory rows. They are painted once each in a
 * worker (`hangarPicture.ts`) and kept, a card on screen before one that is only expected, so a
 * list opens with its pictures up and opening it never stalls the stage.
 */

import type { PictureSubject } from './hangarPicture';

/** The share of a card its picture fills. */
const CARD_FILL = 0.92;

const pictures = new Map<string, ImageBitmap>();
/** Pictures still to paint, the next one first; `painting` is the one in the worker. */
const waiting = new Map<string, PictureSubject>();
let painting: string | null = null;
/** What draws each card on screen that has no picture yet. */
const cards = new Map<string, Set<() => void>>();
/** Up only while there are pictures to paint: it holds its own copy of the ships' parts. */
let worker: Worker | null = null;

/** Both hulls wear the same engines, lasers and scanners; only the plating is cut for one. */
function keyOf(subject: PictureSubject): string {
  if (subject.kind === 'item') {
    return subject.model;
  }
  return subject.slot === 'hull' ? `${subject.kitId}/${subject.id}` : subject.id;
}

function startWorker(): Worker {
  const started = new Worker(new URL('./hangarPicture.worker.ts', import.meta.url), {
    type: 'module',
  });
  started.onmessage = ({ data }: MessageEvent<{ picture: ImageBitmap } | { failure: string }>) => {
    const key = painting as string;
    painting = null;
    if ('picture' in data) {
      pictures.set(key, data.picture);
      for (const draw of cards.get(key) ?? []) {
        draw();
      }
    } else {
      console.error(`Hangar: the picture of ${key} could not be painted: ${data.failure}`);
    }
    cards.delete(key);
    paintNext();
  };
  started.onerror = (event) => {
    throw new Error(`The hangar's pictures could not be painted: ${event.message}`);
  };
  return started;
}

function paintNext(): void {
  if (painting !== null) {
    return;
  }
  const [next] = waiting;
  if (!next) {
    worker?.terminate();
    worker = null;
    return;
  }
  const [key, subject] = next;
  waiting.delete(key);
  painting = key;
  worker ??= startWorker();
  worker.postMessage(subject);
}

/** Have pictures painted before the list that shows them opens; the returned call drops what nobody waits on. */
export function expectPictures(subjects: readonly PictureSubject[]): () => void {
  for (const subject of subjects) {
    const key = keyOf(subject);
    if (!(pictures.has(key) || waiting.has(key) || painting === key)) {
      waiting.set(key, subject);
    }
  }
  paintNext();
  return () => {
    for (const key of waiting.keys()) {
      if (!cards.has(key)) {
        waiting.delete(key);
      }
    }
  };
}

/** Keep `canvas` showing the subject at whatever size its card gives it, until the returned call. */
export function showPicture(canvas: HTMLCanvasElement, subject: PictureSubject): () => void {
  const key = keyOf(subject);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Module pictures need a 2D canvas');
  }
  const draw = () => {
    const picture = pictures.get(key);
    if (!picture) {
      return;
    }
    canvas.setAttribute('data-painted', '');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    const scale =
      CARD_FILL * Math.min(canvas.width / picture.width, canvas.height / picture.height);
    const [width, height] = [picture.width * scale, picture.height * scale];
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  };
  // The first report comes at once: that is the first drawing.
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  if (!pictures.has(key)) {
    cards.set(key, (cards.get(key) ?? new Set()).add(draw));
    if (painting !== key) {
      const others = [...waiting].filter(([other]) => other !== key);
      waiting.clear();
      waiting.set(key, subject);
      for (const [other, waits] of others) {
        waiting.set(other, waits);
      }
      paintNext();
    }
  }
  return () => {
    observer.disconnect();
    const drawing = cards.get(key);
    drawing?.delete(draw);
    if (drawing?.size === 0) {
      cards.delete(key);
    }
  };
}
