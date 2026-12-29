/**
 * The drums' overheads. A phrase's kit is stored in mono, so on its own it folds the busiest sections into the
 * middle. A few short, uneven echoes of everything over `HIGHS_HZ`, as [ms, level], are added to one side
 * and taken from the other: the hats, the claps and the edge of the snare open out round the pilot, the kick and every
 * body stay centred, and in a mono speaker the two sides cancel and leave the kit as it was written.
 */
const HIGHS_HZ = 700;
const ECHOES: ReadonlyArray<readonly [number, number]> = [
  [5.3, 0.32],
  [11.9, -0.26],
  [19.7, 0.18],
];

/** Play `kit` at `to` with its highs spread to the sides. */
export function connectOverheads(context: BaseAudioContext, kit: AudioNode, to: AudioNode): void {
  const highs = context.createBiquadFilter();
  highs.type = 'highpass';
  highs.frequency.value = HIGHS_HZ;
  highs.channelCount = 1;
  highs.channelCountMode = 'explicit';
  const opposite = context.createGain();
  opposite.gain.value = -1;
  const sides = context.createChannelMerger(2);
  kit.connect(to);
  kit.connect(highs);
  for (const [ms, level] of ECHOES) {
    const delay = context.createDelay(0.05);
    delay.delayTime.value = ms / 1000;
    const echo = context.createGain();
    echo.gain.value = level;
    highs.connect(delay);
    delay.connect(echo);
    echo.connect(sides, 0, 0);
    echo.connect(opposite);
  }
  opposite.connect(sides, 0, 1);
  sides.connect(to);
}
