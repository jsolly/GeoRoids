import { logger } from '../../setup/serverLogger';
import { boundedDiagnosticError } from '../../shared/stateDiagnostics';

interface PauseInputs {
  /** Connected human pilots; AI ships never keep the world awake. */
  readonly humans: () => number;
  /**
   * Run in order when the world pauses, after the flag is set. Each step may
   * remove actors and so re-enter `evaluate`, which is then a no-op because
   * the world is already paused.
   */
  readonly pauseSteps: readonly (() => void)[];
  /** Run on every evaluation with at least one human, not only on resume. */
  readonly whileInhabited: () => void;
}

/** Neither error masks the other: the frame's comes first, the pause's is also the cause. */
function bothFailed(frameError: unknown, pauseError: unknown): AggregateError {
  return new AggregateError(
    [frameError, pauseError],
    'A simulation frame failed and so did the pause it requested',
    { cause: pauseError }
  );
}

/**
 * Owns whether the shared world is paused. The world starts unpaused, so the
 * first evaluation with nobody connected (server startup) runs the pause
 * steps, including the startup checkpoint.
 *
 * A pause takes effect between frames, never inside one. An evaluation that
 * finds the world empty during a frame only records the request; the frame
 * finishes as an ordinary unpaused frame, and the pause and its steps run
 * after the frame's last step. So the pause's final checkpoint saves
 * everything that frame changed, and nothing changes after it.
 */
export class WorldPause {
  private state = false;
  private inFrame = false;
  private requested = false;

  constructor(private readonly inputs: PauseInputs) {}

  paused(): boolean {
    return this.state;
  }

  evaluate(): void {
    const humans = this.inputs.humans();
    if (humans === 0 && !this.state) {
      if (this.inFrame) {
        this.requested = true;
        return;
      }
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

  /** True while a frame has asked for a pause that runs after its last step. */
  pending(): boolean {
    return this.requested;
  }

  /**
   * Run one simulation frame, then apply any pause it requested. The request
   * is re-evaluated rather than trusted, so it pauses only a world that is
   * still empty when the frame ends. A frame that throws still applies its
   * pause, so the departure's capture and spilled cargo reach the writer, and
   * the frame's own error propagates. If the pause fails too, both errors do.
   */
  frame(run: () => void): void {
    if (this.inFrame) {
      throw new Error('A simulation frame cannot start inside another frame');
    }
    this.inFrame = true;
    try {
      run();
    } catch (frameError) {
      this.inFrame = false;
      try {
        this.applyRequest();
      } catch (pauseError) {
        logger.error('WORLD', 'world_pause_failed', {
          error: boundedDiagnosticError(pauseError, 'Unknown pause failure'),
        });
        throw bothFailed(frameError, pauseError);
      }
      throw frameError;
    }
    this.inFrame = false;
    this.applyRequest();
  }

  /** World reset: paused without the steps, because the reset already cleared what they spill. */
  holdForReset(): void {
    this.state = true;
  }

  /** Clear the request before evaluating it, so a failing pause never leaves one behind. */
  private applyRequest(): void {
    if (!this.requested) {
      return;
    }
    this.requested = false;
    this.evaluate();
  }
}
