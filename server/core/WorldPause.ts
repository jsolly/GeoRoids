import { logger } from '../../setup/serverLogger';

interface PauseInputs {
  /** Connected human pilots; AI ships never keep the world awake. */
  readonly humans: () => number;
  /**
   * Run in order when the world pauses. Each step may remove actors and so
   * re-enter `evaluate`, which is then a no-op because the pause is under way.
   */
  readonly pauseSteps: readonly (() => void)[];
  /** Run on every evaluation with at least one human, not only on resume. */
  readonly whileInhabited: () => void;
}

/**
 * Owns whether the shared world is paused. The world starts unpaused, so the
 * first evaluation with nobody connected (server startup) runs the pause
 * steps, including the startup checkpoint. The world is marked paused only
 * once every step has succeeded; a step that throws leaves it unpaused, the
 * error propagates, and the next frame throws a latched failure.
 *
 * A pause takes effect between frames, never inside one. An evaluation that
 * finds the world empty during a frame only records the request; the frame
 * finishes as an ordinary unpaused frame, and the pause runs after the
 * frame's last step, so its final checkpoint saves everything the frame
 * changed. A frame that throws after requesting a pause latches it as a
 * failed pause instead, so the pause does not write the half-run frame; the
 * crash path's shutdown flush still saves memory as that frame left it.
 */
export class WorldPause {
  private state = false;
  private pausing = false;
  private inFrame = false;
  private requested = false;
  /** A pause whose steps failed; the next frame stops the server with it. */
  private failure: Error | undefined;

  constructor(private readonly inputs: PauseInputs) {}

  paused(): boolean {
    return this.state;
  }

  /**
   * Refuse a frame that may not start: one nested inside another frame, or
   * any frame once a pause failure is latched. The engine calls this before
   * reading or advancing either clock, so a refused frame leaves both alone.
   */
  admitFrame(): void {
    if (this.inFrame) {
      throw new Error('A simulation frame cannot start inside another frame');
    }
    if (this.failure) {
      throw this.failure;
    }
  }

  /** True while a frame has asked for a pause that runs after its last step. */
  pending(): boolean {
    return this.requested;
  }

  evaluate(): void {
    const humans = this.inputs.humans();
    if (humans === 0 && !this.state) {
      // A latched failure means a half-cleared world: never pause it again;
      // the next frame stops the server.
      if (this.pausing || this.failure) {
        return;
      }
      if (this.inFrame) {
        this.requested = true;
        return;
      }
      this.pause();
    } else if (humans > 0) {
      // A latched failure leaves a half-cleared world the next frame stops:
      // never seed it. No throw here, because removals reach this branch
      // after they have taken effect, some from socket listeners.
      if (this.failure) {
        return;
      }
      if (this.state) {
        this.state = false;
        logger.info('▶️ Game resumed - players are back online');
      }
      this.inputs.whileInhabited();
    }
  }

  /**
   * Run one simulation frame admitted by `admitFrame`, then apply any pause
   * it requested. Pilots only join between frames, so a requested pause that
   * finds one at the frame's end is a broken invariant, not a reason to skip
   * the pause.
   */
  frame(run: () => void): void {
    this.admitFrame();
    this.inFrame = true;
    try {
      run();
    } catch (error) {
      // Never write a half-run frame through the pause; leave the world
      // unpaused with the failure latched, as a failed pause would.
      if (this.requested) {
        this.requested = false;
        this.failure ??= new Error('The world failed to pause', { cause: error });
      }
      throw error;
    } finally {
      this.inFrame = false;
    }
    if (!this.requested) {
      return;
    }
    this.requested = false;
    if (this.inputs.humans() > 0) {
      const broken = new Error('A pause requested inside a frame found pilots at its end');
      this.failure ??= new Error('The world failed to pause', { cause: broken });
      throw broken;
    }
    this.pause();
  }

  /**
   * World reset: paused without the steps, because the reset already cleared
   * what they spill. The reset world starts over, so no pause failure carries.
   */
  holdForReset(): void {
    this.state = true;
    this.requested = false;
    this.failure = undefined;
  }

  private pause(): void {
    this.pausing = true;
    try {
      for (const step of this.inputs.pauseSteps) {
        step();
      }
    } catch (error) {
      // Earlier steps may already have cleared the AI ships, and a caller
      // such as a message handler may swallow this error, leaving nobody to
      // evaluate again. Latch it so the next frame stops the server instead
      // of running an empty world unpaused. The caller's path logs it.
      this.failure ??= new Error('The world failed to pause', { cause: error });
      throw error;
    } finally {
      this.pausing = false;
    }
    this.state = true;
    logger.info('🔄 Game paused - no players online');
  }
}
