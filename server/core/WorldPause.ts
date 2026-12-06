import { logger } from '../../setup/serverLogger';

interface PauseInputs {
  /** Connected human pilots; AI ships never keep the world awake. */
  readonly humans: () => number;
  /**
   * Run in order when the last human leaves, after the flag is set. Each
   * step may remove actors and so re-enter `evaluate`, which is then a
   * no-op because the world is already paused.
   */
  readonly pauseSteps: readonly (() => void)[];
  /** Run on every evaluation with at least one human, not only on resume. */
  readonly whileInhabited: () => void;
}

/**
 * Owns whether the shared world is paused. The world starts unpaused, so the
 * first evaluation with nobody connected (server startup) runs the pause
 * steps, including the startup checkpoint. A removal inside a frame can
 * pause the world mid-frame; the frame's remaining steps still run and the
 * owners that read `paused()` skip their work.
 */
export class WorldPause {
  private state = false;

  constructor(private readonly inputs: PauseInputs) {}

  paused(): boolean {
    return this.state;
  }

  evaluate(): void {
    const humans = this.inputs.humans();
    if (humans === 0 && !this.state) {
      this.state = true;
      logger.info('🔄 Game paused - no players online');
      for (const step of this.inputs.pauseSteps) {
        step();
      }
    } else if (humans > 0) {
      if (this.state) {
        this.state = false;
        logger.info('▶️ Game resumed - players are back online');
      }
      this.inputs.whileInhabited();
    }
  }

  /** World reset: paused without the steps, because the reset already cleared what they spill. */
  holdForReset(): void {
    this.state = true;
  }
}
