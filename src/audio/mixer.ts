/**
 * The mix graph every GeoRoids sound passes through.
 *
 *   world/local effects ─ sfx ──┐
 *   interface clicks ──── ui ───┤
 *   score layers ─ layers ─┐    ├─ master ─ bus compressor ─ limiter ─ speakers
 *   stingers ──────────── music ┘
 *
 * Big events duck `music` (the whole score) and stingers duck `layers`, the way
 * a game mix pulls the bed down under an explosion or a fanfare.
 */

/** Overall level into the limiter: a busy co-op scene lands near -15 LUFS, cruising near -19. */
const MASTER_GAIN = 0.9;
const SFX_GAIN = 1;
const UI_GAIN = 0.8;
const MUSIC_GAIN = 0.45;

export interface Mixer {
  readonly context: AudioContext;
  readonly sfx: GainNode;
  readonly ui: GainNode;
  readonly music: GainNode;
  readonly layers: GainNode;
  /** Pull the whole score down under a big moment, then let it breathe back. */
  duckMusic(depthDb: number, holdSeconds: number): void;
  /** Pull only the looping layers down while a stinger speaks. */
  duckLayers(depthDb: number, holdSeconds: number): void;
  /** Close the effect and interface buses at once when Sound Effects turn off. */
  setEffectsOpen(open: boolean): void;
  dispose(): void;
}

function duck(
  param: AudioParam,
  context: AudioContext,
  depthDb: number,
  holdSeconds: number,
  state: { until: number; depth: number }
): void {
  const now = context.currentTime;
  // Overlapping ducks keep the deepest one and extend to the latest release.
  const depth = now < state.until ? Math.max(state.depth, depthDb) : depthDb;
  state.depth = depth;
  state.until = Math.max(state.until, now + holdSeconds);
  const floor = 10 ** (-depth / 20);
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.setTargetAtTime(floor, now, 0.025);
  param.setTargetAtTime(1, state.until, 0.45);
}

export function createMixer(context: AudioContext): Mixer {
  const master = context.createGain();
  master.gain.value = MASTER_GAIN;
  // Gentle glue: a couple of dB on busy moments, like a game's master bus.
  const glue = context.createDynamicsCompressor();
  glue.threshold.value = -12;
  glue.knee.value = 10;
  glue.ratio.value = 2;
  glue.attack.value = 0.012;
  glue.release.value = 0.2;
  // Brick wall: nothing reaches the speakers above roughly -1 dBFS.
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;
  master.connect(glue);
  glue.connect(limiter);
  limiter.connect(context.destination);

  const sfx = context.createGain();
  sfx.gain.value = SFX_GAIN;
  const ui = context.createGain();
  ui.gain.value = UI_GAIN;
  const music = context.createGain();
  music.gain.value = MUSIC_GAIN;
  const musicDuck = context.createGain();
  const layers = context.createGain();
  sfx.connect(master);
  ui.connect(master);
  layers.connect(music);
  music.connect(musicDuck);
  musicDuck.connect(master);

  const musicState = { until: 0, depth: 0 };
  const layerState = { until: 0, depth: 0 };
  const nodes: AudioNode[] = [master, glue, limiter, sfx, ui, music, musicDuck, layers];
  return {
    context,
    sfx,
    ui,
    music,
    layers,
    duckMusic: (depthDb, holdSeconds) =>
      duck(musicDuck.gain, context, depthDb, holdSeconds, musicState),
    duckLayers: (depthDb, holdSeconds) =>
      duck(layers.gain, context, depthDb, holdSeconds, layerState),
    setEffectsOpen: (open) => {
      sfx.gain.value = open ? SFX_GAIN : 0;
      ui.gain.value = open ? UI_GAIN : 0;
    },
    dispose: () => {
      for (const node of nodes) {
        node.disconnect();
      }
    },
  };
}
