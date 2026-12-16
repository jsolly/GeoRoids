/**
 * The title screen's living hero shot: owns the title canvas's pixels and its
 * animation frames. The runtime tells it which ship is chosen, when the pilot
 * launches, and when play has taken over; it then flies the ship out, sweeps
 * the camera down to the play camera's overhead view, and fades away over the
 * spawn dive. Any key or tap during that fade skips it, as for the dive.
 */

import { boundedDiagnosticError } from '../../../shared/stateDiagnostics';
import type { ShipKitId } from '../../../shared-types';
import { logger } from '../../utils/Logger';
import { releaseBitmap, resizeBitmap } from '../bitmapBudget';
import { watchDevicePixelRatio } from '../devicePixelRatioWatcher';
import { forcedWorldBackend } from '../worldRenderer';
import { CanvasStageRenderer } from './canvasStageRenderer';
import { GlStageRenderer } from './glStageRenderer';
import {
  LAUNCH,
  type StageFrame,
  stageFloorLines,
  stageGridLines,
  stageMeshes,
  stageStars,
  TitleStageScene,
} from './stageScene';

export interface TitleStage {
  select(kit: ShipKitId): void;
  /** Enter Universe: the chosen ship lights its engines and flies off. */
  launch(): void;
  /** A failed join: the ship comes back to its pedestal. */
  resetLaunch(): void;
  /**
   * Play has started: finish the launch, then fade out over the spawn dive's opening chart.
   * Returns the milliseconds until the fade begins, 0 when the stage is gone at once.
   */
  handoff(): number;
  /** Back on the title screen after play. */
  resume(kit: ShipKitId): void;
  setMotion(allowed: boolean): void;
  dispose(): void;
}

const FADE_SECONDS = 0.45;
/** Phones and narrow windows stack the stage above the menu. */
const COMPACT_MAX_WIDTH = 760;

interface StageBackend {
  draw(frame: StageFrame, dpr: number): void;
  dispose(): void;
}

function createBackend(canvas: HTMLCanvasElement): StageBackend | null {
  const meshes = stageMeshes();
  const floor = stageFloorLines();
  const grid = stageGridLines();
  const stars = stageStars();
  if (forcedWorldBackend(window.location.search) !== 'canvas2d') {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      depth: true,
      powerPreference: 'high-performance',
    });
    if (gl) {
      const renderer = new GlStageRenderer(gl, meshes, floor, grid, stars);
      return { draw: (frame, dpr) => renderer.draw(frame, dpr), dispose: () => renderer.dispose() };
    }
  }
  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }
  const renderer = new CanvasStageRenderer(context, meshes, floor, grid, stars);
  return { draw: (frame, dpr) => renderer.draw(frame, dpr), dispose() {} };
}

export function mountTitleStage(
  canvas: HTMLCanvasElement,
  kit: ShipKitId,
  motionAllowed: boolean
): TitleStage {
  releaseBitmap(canvas);
  const scene = new TitleStageScene(kit, motionAllowed);
  let motion = motionAllowed;
  let backend: StageBackend | null = null;
  try {
    backend = createBackend(canvas);
  } catch (error) {
    // The title still works without its hero shot: the menu sits on the dark backdrop.
    logger.error(
      'STATE',
      'Title stage failed to start',
      boundedDiagnosticError(error, 'Unknown title stage failure')
    );
    backend = null;
  }
  let frameRequest: number | null = null;
  let width = 1;
  let height = 1;
  let dpr = 1;
  let handoffAt: number | null = null;
  let visible = true;
  let disposed = false;

  const seconds = (now = performance.now()) => now / 1000;

  const paint = (now: number) => {
    if (!backend || !visible) {
      return;
    }
    const time = seconds(now);
    backend.draw(scene.frame(time, { width, height, compact: width <= COMPACT_MAX_WIDTH }), dpr);
    if (handoffAt !== null) {
      const fade = Math.min(1, Math.max(0, (time - handoffAt) / FADE_SECONDS));
      canvas.style.opacity = String(1 - fade);
      if (fade >= 1) {
        hide();
      }
    }
  };

  const loop = (now: number) => {
    frameRequest = null;
    paint(now);
    if (
      visible &&
      !disposed &&
      (motion || handoffAt !== null || scene.launchElapsed(seconds(now)) !== null)
    ) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  const wake = () => {
    if (frameRequest === null && visible && !disposed && backend) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  const resize = () => {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (visible && backend) {
      resizeBitmap(canvas, Math.round(width * dpr), Math.round(height * dpr), 'title');
      paint(performance.now());
    }
  };

  const skip = () => {
    if (handoffAt !== null) {
      hide();
    }
  };

  function stopListening() {
    window.removeEventListener('keydown', skip, true);
    window.removeEventListener('pointerdown', skip, true);
  }

  function hide() {
    stopListening();
    handoffAt = null;
    visible = false;
    if (frameRequest !== null) {
      window.cancelAnimationFrame(frameRequest);
      frameRequest = null;
    }
    delete canvas.dataset['launching'];
    canvas.style.opacity = '';
    canvas.hidden = true;
  }

  window.addEventListener('resize', resize);
  const stopDpr = watchDevicePixelRatio(resize);
  resize();
  wake();

  return {
    select(next) {
      scene.select(next, seconds());
      wake();
      paint(performance.now());
    },
    launch() {
      scene.launch(seconds());
      wake();
    },
    resetLaunch() {
      scene.resetLaunch();
      paint(performance.now());
      wake();
    },
    handoff() {
      const now = seconds();
      const elapsed = scene.launchElapsed(now);
      if (!motion || elapsed === null || !backend) {
        hide();
        return 0;
      }
      // Let the launch reach the overhead camera before the fade starts.
      const fadeAt = now + Math.max(0, LAUNCH.done - elapsed);
      handoffAt = fadeAt;
      canvas.dataset['launching'] = 'true';
      window.addEventListener('keydown', skip, true);
      window.addEventListener('pointerdown', skip, true);
      wake();
      return (fadeAt - now) * 1000;
    },
    resume(next) {
      stopListening();
      handoffAt = null;
      visible = true;
      canvas.hidden = false;
      canvas.style.opacity = '';
      scene.resetLaunch();
      scene.place(next);
      resize();
      wake();
    },
    setMotion(allowed) {
      motion = allowed;
      scene.setMotion(allowed);
      wake();
      paint(performance.now());
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      hide();
      window.removeEventListener('resize', resize);
      stopDpr();
      backend?.dispose();
      backend = null;
      releaseBitmap(canvas);
      canvas.hidden = false;
    },
  };
}
