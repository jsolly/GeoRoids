/**
 * The title screen's living hero shot: owns the title canvas's pixels and its
 * animation frames. The runtime tells it which ship is chosen, when the pilot
 * launches, and where play has put the pilot; it then lifts the ship off its
 * pad, ignites the engines with a flash, follows the ship down onto the contour
 * floor into the play camera's overhead view, and dissolves into play. Any key
 * or tap once play is ready skips straight to play.
 */

import { SHIP_KIT_IDS } from '../../../shared/shipKits';
import { boundedDiagnosticError } from '../../../shared/stateDiagnostics';
import type { ShipKitId } from '../../../shared-types';
import { setPlayCovered } from '../../ui/uiUtils';
import { logger } from '../../utils/Logger';
import { releaseBitmap, resizeBitmap } from '../bitmapBudget';
import { watchDevicePixelRatio } from '../devicePixelRatioWatcher';
import { forcedWorldBackend } from '../worldRenderer';
import { CanvasStageRenderer } from './canvasStageRenderer';
import { GlStageRenderer } from './glStageRenderer';
import type { StageMesh } from './stageGeometry';
import {
  LAUNCH_DONE,
  type StageArrival,
  type StageBox,
  type StageFrame,
  type StageMeshKey,
  stageFloorLines,
  stageGridLines,
  stageMeshes,
  stagePortraitFrame,
  stageStars,
  TitleStageScene,
} from './stageScene';

interface TitleStage {
  select(kit: ShipKitId): void;
  /** Enter Universe: the chosen ship lifts off, ignites and flies down into play. */
  launch(): void;
  /** A failed join: the ship comes back to its pedestal. */
  resetLaunch(): void;
  /**
   * Play has started: `read` says where play shows the pilot (read every frame, since the
   * playfield lays itself out after this call). The launch lands there and dissolves into
   * play; without motion, or with no launch running, the stage is gone at once. `landed`
   * runs once, when the ship is down (or the launch is skipped or ends any other way).
   */
  arrive(read: () => StageArrival | null, landed: () => void): void;
  /** Back on the title screen after play. */
  resume(kit: ShipKitId): void;
  /** A lit three-quarter render of each hull as an image URL, for the ship cards. */
  portraits(): Partial<Record<ShipKitId, string>>;
  setMotion(allowed: boolean): void;
  dispose(): void;
}

/**
 * The dissolve into play: it runs over the last stretch of the descent, so the live world
 * (rocks, Town Square, the other pilots) fades in under the camera as it settles overhead,
 * and is complete the moment the ship lands.
 */
const FADE_SECONDS = 1;
/** Phones and narrow windows stack the stage above the menu. */
const COMPACT_MAX_WIDTH = 760;
/** The start screen's empty window the hero shot frames itself in (`StartScreen.svelte`). */
const HERO_WINDOW_ID = 'title-stage-window';
/** Ship card portraits, in pixels: twice the card's picture box on desktop. */
const PORTRAIT_WIDTH = 400;
const PORTRAIT_HEIGHT = 236;

/** The hero window's box, or the whole viewport while the menu is hidden or not laid out. */
function heroWindow(width: number, height: number): StageBox {
  const rect = document.querySelector(`#${HERO_WINDOW_ID}`)?.getBoundingClientRect();
  if (!rect || rect.width < 40 || rect.height < 40) {
    return { x: 0, y: 0, width, height };
  }
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

interface StageBackend {
  draw(frame: StageFrame, dpr: number): void;
  dispose(): void;
}

function createBackend(
  canvas: HTMLCanvasElement,
  meshes: Readonly<Record<StageMeshKey, StageMesh>>
): StageBackend | null {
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
  const meshes = stageMeshes();
  try {
    backend = createBackend(canvas, meshes);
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
  /** The menu's window for the hero shot; held still while a launch is in flight. */
  let hero: StageBox = { x: 0, y: 0, width: 1, height: 1 };
  /** Where play shows the pilot, once play has started under the launch. */
  let readArrival: (() => StageArrival | null) | null = null;
  let fadeAt: number | null = null;
  /** Play's callback for the moment the launch hands the pilot the controls. */
  let onLanded: (() => void) | null = null;
  let visible = true;
  let disposed = false;

  /** One clock for every stage event: the launch is timed on it, never on a frame's timestamp. */
  const seconds = () => performance.now() / 1000;

  const paint = () => {
    if (!backend || !visible) {
      return;
    }
    const time = seconds();
    const arrival = readArrival?.();
    if (arrival) {
      scene.arrive(arrival);
    }
    backend.draw(
      scene.frame(time, { width, height, compact: width <= COMPACT_MAX_WIDTH, hero }),
      dpr
    );
    const elapsed = scene.launchElapsed(time);
    if (
      readArrival !== null &&
      fadeAt === null &&
      elapsed !== null &&
      elapsed >= LAUNCH_DONE - FADE_SECONDS
    ) {
      // On time, the fade ends as the ship lands; a join answered after that fades from now.
      fadeAt = elapsed <= LAUNCH_DONE ? time - (elapsed - (LAUNCH_DONE - FADE_SECONDS)) : time;
      // Play shows through from here, so it paints again.
      setPlayCovered(false);
    }
    if (fadeAt !== null) {
      const fade = Math.min(1, Math.max(0, (time - fadeAt) / FADE_SECONDS));
      canvas.style.opacity = String(1 - fade);
      if (fade >= 1) {
        hide();
      }
    }
  };

  const loop = () => {
    frameRequest = null;
    paint();
    if (visible && !disposed && (motion || scene.launchElapsed(seconds()) !== null)) {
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
    if (scene.launchElapsed(seconds()) === null) {
      hero = heroWindow(width, height);
    }
    if (visible && backend) {
      resizeBitmap(canvas, Math.round(width * dpr), Math.round(height * dpr), 'title');
      paint();
    }
  };

  const skip = () => {
    if (readArrival !== null) {
      hide();
    }
  };

  function stopListening() {
    window.removeEventListener('keydown', skip, true);
    window.removeEventListener('pointerdown', skip, true);
  }

  /** Tell play the launch has set the pilot down, once per arrival. */
  function land() {
    const landed = onLanded;
    onLanded = null;
    landed?.();
  }

  function endLaunch() {
    stopListening();
    setPlayCovered(false);
    land();
    readArrival = null;
    fadeAt = null;
    delete canvas.dataset['launching'];
    canvas.style.opacity = '';
  }

  function hide() {
    endLaunch();
    visible = false;
    if (frameRequest !== null) {
      window.cancelAnimationFrame(frameRequest);
      frameRequest = null;
    }
    canvas.hidden = true;
  }

  window.addEventListener('resize', resize);
  const stopDpr = watchDevicePixelRatio(resize);
  // The menu lays itself out after the stage mounts, and its fonts settle later still.
  const windowWatch = new ResizeObserver(resize);
  const watchWindow = () => {
    const element = document.querySelector(`#${HERO_WINDOW_ID}`);
    if (element) {
      windowWatch.observe(element);
    }
  };
  watchWindow();
  resize();
  wake();

  return {
    select(next) {
      scene.select(next, seconds());
      wake();
      paint();
    },
    launch() {
      if (!motion || !backend) {
        return;
      }
      scene.launch(seconds());
      // The stage stays over the playfield until it has landed the ship in play.
      canvas.dataset['launching'] = 'true';
      wake();
    },
    resetLaunch() {
      endLaunch();
      scene.resetLaunch();
      paint();
      wake();
    },
    arrive(read, landed) {
      onLanded = landed;
      if (!motion || !backend || scene.launchElapsed(seconds()) === null) {
        hide();
        return;
      }
      readArrival = read;
      setPlayCovered(true);
      window.addEventListener('keydown', skip, true);
      window.addEventListener('pointerdown', skip, true);
      wake();
    },
    resume(next) {
      endLaunch();
      visible = true;
      canvas.hidden = false;
      scene.resetLaunch();
      scene.place(next);
      watchWindow();
      resize();
      wake();
    },
    portraits() {
      const out: Partial<Record<ShipKitId, string>> = {};
      const bitmap = document.createElement('canvas');
      bitmap.width = PORTRAIT_WIDTH;
      bitmap.height = PORTRAIT_HEIGHT;
      const context = bitmap.getContext('2d');
      if (!context) {
        return out;
      }
      const empty = { segments: new Float32Array(0), index: new Uint8Array(0) };
      const painter = new CanvasStageRenderer(
        context,
        meshes,
        { segments: empty.segments, ink: new Float32Array(0) },
        empty,
        []
      );
      for (const id of SHIP_KIT_IDS) {
        painter.draw(stagePortraitFrame(id, PORTRAIT_WIDTH, PORTRAIT_HEIGHT), 1);
        out[id] = bitmap.toDataURL('image/png');
      }
      bitmap.width = 0;
      bitmap.height = 0;
      return out;
    },
    setMotion(allowed) {
      motion = allowed;
      scene.setMotion(allowed);
      wake();
      paint();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      hide();
      window.removeEventListener('resize', resize);
      windowWatch.disconnect();
      stopDpr();
      backend?.dispose();
      backend = null;
      releaseBitmap(canvas);
      canvas.hidden = false;
    },
  };
}
