/** What a run of play measured about local motion; see `MotionDiagnostics`. */
export interface MotionReport {
  /** Repaints measured. */
  renders: number;
  /** Largest gap, in px, between how far the drawn hull moved in one repaint and how far its velocity carried it. */
  maxDrawnDeviationPx: number;
  /**
   * That gap spread over the simulation frames the repaint covered, at its
   * largest: the per-frame jump a pilot sees when repaints are slower than 60 Hz.
   */
  maxDeviationPerFramePx: number;
  /** Mean of that gap over every measured repaint. */
  meanDrawnDeviationPx: number;
  /** Repaints whose gap exceeded 2 px. */
  deviationsOver2Px: number;
  /**
   * The repaint with the largest gap: how far the drawn and the simulated
   * hull moved, how far velocity carried it, and over how many frames.
   */
  worst: {
    render: number;
    frames: number;
    drawnStep: Step;
    simulatedStep: Step;
    expectedStep: Step;
  } | null;
  /** Server corrections of the living local hull shown as a jump. */
  hardCorrections: number;
  /** Server corrections of the living local hull eased in as a decaying offset. */
  blendedCorrections: number;
  /** Teleports shown at once: respawns, rides, rescues, travel. */
  teleports: number;
  /** Predicted rocks a snapshot moved further than the snap limit. */
  rockSnaps: number;
  /** Predicted rocks a snapshot nudged, eased away. */
  rockBlends: number;
  /** Contacts the local hull resolved against predicted rocks. */
  localContacts: number;
  /** Kicks the server sent (hull bumps, surge rings) applied to the local hull. */
  kicks: number;
  /** Motion epochs the server opened while the local hull was flying: rejections and takeovers. */
  serverEpochs: number;
}

interface Step {
  x: number;
  y: number;
}

const DEVIATION_REPORT_PX = 2;

/**
 * Counts how the local ship and the rocks around it are corrected, and how
 * far the drawn hull strays from its own velocity between repaints. Play
 * never reads it; `window.gameController.motionReport()` exposes it so a
 * scripted run under injected latency can prove the local ship never snaps.
 */
export class MotionDiagnostics {
  private expectedX = 0;
  private expectedY = 0;
  private frames = 0;
  private lastDrawnX: number | undefined;
  private lastDrawnY: number | undefined;
  private lastSimulatedX = 0;
  private lastSimulatedY = 0;
  private renders = 0;
  private deviationSum = 0;
  private maxDeviation = 0;
  private maxPerFrame = 0;
  private deviationsOver = 0;
  private worst: MotionReport['worst'] = null;
  private hardCorrections = 0;
  private blendedCorrections = 0;
  private teleports = 0;
  private rockSnaps = 0;
  private rockBlends = 0;
  private localContacts = 0;
  private kicks = 0;
  private serverEpochs = 0;

  /** One simulation frame moved the local hull by `velocity`. */
  noteSimulatedStep(velocity: { x: number; y: number }): void {
    this.frames += 1;
    this.expectedX += velocity.x;
    this.expectedY += velocity.y;
  }

  /** The hull was drawn at `x, y` while simulated at `simulatedX, simulatedY`. */
  noteDrawn(x: number, y: number, simulatedX: number, simulatedY: number): void {
    if (this.lastDrawnX !== undefined && this.lastDrawnY !== undefined) {
      const deviation = Math.hypot(
        x - this.lastDrawnX - this.expectedX,
        y - this.lastDrawnY - this.expectedY
      );
      this.renders += 1;
      this.deviationSum += deviation;
      this.maxPerFrame = Math.max(this.maxPerFrame, deviation / Math.max(1, this.frames));
      if (deviation > this.maxDeviation) {
        this.maxDeviation = deviation;
        this.worst = {
          render: this.renders,
          frames: this.frames,
          drawnStep: { x: x - this.lastDrawnX, y: y - this.lastDrawnY },
          simulatedStep: {
            x: simulatedX - this.lastSimulatedX,
            y: simulatedY - this.lastSimulatedY,
          },
          expectedStep: { x: this.expectedX, y: this.expectedY },
        };
      }
      if (deviation > DEVIATION_REPORT_PX) {
        this.deviationsOver += 1;
      }
    }
    this.lastDrawnX = x;
    this.lastDrawnY = y;
    this.lastSimulatedX = simulatedX;
    this.lastSimulatedY = simulatedY;
    this.frames = 0;
    this.expectedX = 0;
    this.expectedY = 0;
  }

  /** The drawn hull jumped on purpose (a teleport); the next repaint starts a new baseline. */
  noteTeleport(): void {
    this.teleports += 1;
    this.noteOutOfFlight();
  }

  /**
   * The hull is not flying this frame (a wreck, a ride, a server-carried
   * hull): snapshots place it, so the frame is not measured.
   */
  noteOutOfFlight(): void {
    this.frames = 0;
    this.expectedX = 0;
    this.expectedY = 0;
    this.lastDrawnX = undefined;
    this.lastDrawnY = undefined;
  }

  noteCorrection(kind: 'hard' | 'blend'): void {
    if (kind === 'hard') {
      this.hardCorrections += 1;
    } else {
      this.blendedCorrections += 1;
    }
  }

  noteRockCorrection(kind: 'snap' | 'blend'): void {
    if (kind === 'snap') {
      this.rockSnaps += 1;
    } else {
      this.rockBlends += 1;
    }
  }

  noteLocalContact(): void {
    this.localContacts += 1;
  }

  noteKick(): void {
    this.kicks += 1;
  }

  noteServerEpoch(): void {
    this.serverEpochs += 1;
  }

  report(): MotionReport {
    return {
      renders: this.renders,
      maxDrawnDeviationPx: this.maxDeviation,
      maxDeviationPerFramePx: this.maxPerFrame,
      meanDrawnDeviationPx: this.renders === 0 ? 0 : this.deviationSum / this.renders,
      deviationsOver2Px: this.deviationsOver,
      worst: this.worst,
      hardCorrections: this.hardCorrections,
      blendedCorrections: this.blendedCorrections,
      teleports: this.teleports,
      rockSnaps: this.rockSnaps,
      rockBlends: this.rockBlends,
      localContacts: this.localContacts,
      kicks: this.kicks,
      serverEpochs: this.serverEpochs,
    };
  }

  /** Start a new measurement. */
  reset(): void {
    this.frames = 0;
    this.expectedX = 0;
    this.expectedY = 0;
    this.lastDrawnX = undefined;
    this.lastDrawnY = undefined;
    this.renders = 0;
    this.deviationSum = 0;
    this.maxDeviation = 0;
    this.maxPerFrame = 0;
    this.deviationsOver = 0;
    this.worst = null;
    this.hardCorrections = 0;
    this.blendedCorrections = 0;
    this.teleports = 0;
    this.rockSnaps = 0;
    this.rockBlends = 0;
    this.localContacts = 0;
    this.kicks = 0;
    this.serverEpochs = 0;
  }
}
