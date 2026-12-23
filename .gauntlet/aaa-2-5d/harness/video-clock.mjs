// When a page recording's first picture was drawn, on the wall clock the audio and cue log use.
// Playwright starts the file at the first picture its screencast delivers, not when the page
// opens. On a machine that is still warming up the two were 2.7 s apart, and the whole clip then
// ran that far ahead of its sound. So the page paints a few marker colours before the game
// loads, and their places in the file give the file's own start.
import { spawnSync } from 'node:child_process';

/** Painted in turn. A page that is still warming up can skip some, so no two are alike. */
const COLORS = [
  [255, 0, 255],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 0],
  [0, 255, 255],
];
/** How far each channel of an encoded marker may be from the painted one. */
const TOLERANCE = 40;
const HOLD_MS = 240;
const SEARCH_S = 20;
const FPS = 25;
const SIDE = 8;

/** Recording file -> wall-clock epochs (ms) at which its page painted each marker. */
const marks = new Map();

/** Paint the markers on a page that is still blank, and remember when. */
export async function markVideo(page) {
  const epochs = await page.evaluate(
    async ([colors, hold]) => {
      const painted = [];
      for (const color of colors) {
        await new Promise((done) => {
          requestAnimationFrame(() => {
            document.documentElement.style.background = color;
            painted.push(performance.timeOrigin + performance.now());
            setTimeout(done, hold);
          });
        });
      }
      return painted;
    },
    [COLORS.map((color) => `rgb(${color.join(' ')})`), HOLD_MS]
  );
  marks.set(await page.video().path(), epochs);
}

/** The epoch of a marked recording's first picture, or null when it holds no marker. */
export function videoStart(file) {
  const epochs = marks.get(file);
  if (epochs === undefined) {
    return null;
  }
  const { stdout } = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-t',
      String(SEARCH_S),
      '-i',
      file,
      '-vf',
      `fps=${FPS},scale=${SIDE}:${SIDE}`,
    ].concat(['-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']),
    { maxBuffer: 64 * 1024 * 1024 }
  );
  const size = SIDE * SIDE * 3;
  const middle = (size / SIDE) * (SIDE / 2) + (SIDE / 2) * 3;
  /** The first marker from `from` on whose colour this frame shows, or -1. */
  const markerIn = (frame, from) => {
    const at = frame * size + middle;
    return COLORS.findIndex(
      (color, index) =>
        index >= from &&
        color.every((level, channel) => Math.abs(stdout[at + channel] - level) <= TOLERANCE)
    );
  };
  const starts = [];
  let next = 0;
  for (let frame = 0; (frame + 1) * size <= stdout.length && next < COLORS.length; frame++) {
    const seen = markerIn(frame, next);
    if (seen >= 0) {
      starts.push(epochs[seen] - (frame * 1000) / FPS);
      next = seen + 1;
    }
  }
  // A page's first paints can reach the screen late, and a frame's place is good to 40 ms.
  return starts.toSorted((a, b) => a - b)[Math.floor(starts.length / 2)] ?? null;
}
