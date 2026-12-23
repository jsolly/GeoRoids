// When a page recording's first picture was drawn, on the wall clock the audio and cue log use.
// Playwright starts the file at the first picture its screencast delivers, not when the page
// opens. On a machine that is still warming up that was 2.7 s later, and the whole clip then ran
// that far ahead of its sound. So the page paints one marker colour before the game loads, and
// the marker's place in the file gives the file's own start.
import { spawnSync } from 'node:child_process';

const MARK = [255, 0, 255];
/** How far each channel of the encoded marker may be from the painted one. */
const TOLERANCE = 40;
const HOLD_MS = 300;
const SEARCH_S = 20;
const FPS = 25;
const SIDE = 8;

/** Recording file -> wall-clock epoch (ms) at which its page painted the marker. */
const marks = new Map();

/** Paint the marker on a page that is still blank, and remember when. */
export async function markVideo(page) {
  const epoch = await page.evaluate(
    ([color, hold]) =>
      new Promise((done) => {
        requestAnimationFrame(() => {
          document.documentElement.style.background = color;
          const painted = performance.timeOrigin + performance.now();
          requestAnimationFrame(() => setTimeout(() => done(painted), hold));
        });
      }),
    [`rgb(${MARK.join(' ')})`, HOLD_MS]
  );
  marks.set(await page.video().path(), epoch);
}

/** The epoch of a marked recording's first picture, or null when it holds no marker. */
export function videoStart(file) {
  const epoch = marks.get(file);
  if (epoch === undefined) {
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
  for (let frame = 0; (frame + 1) * size <= stdout.length; frame++) {
    const at = frame * size + middle;
    if (MARK.every((level, channel) => Math.abs(stdout[at + channel] - level) <= TOLERANCE)) {
      return epoch - (frame * 1000) / FPS;
    }
  }
  return null;
}
