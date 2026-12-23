/**
 * The title screen's living hero shot: owns the title canvas's pixels and its
 * animation frames. The runtime tells it which ship is chosen, when the pilot
 * launches, and where play has put the pilot; it then lifts the ship off its
 * pad, ignites the engines with a flash, and follows the ship up and back onto
 * the play camera's overhead view. Partway through that climb it steers play's
 * own camera to match its own (`steer`), so play's live world (rocks, Town
 * Square, the crew) shows through the stage as its hangar thins out, and the
 * ship lands where play draws the pilot with no cut. Any key or tap once play
 * is ready skips straight to play.
 */

import type { ShipLoadout } from '../../../shared/loadout';
import { SHIP_KIT_IDS } from '../../../shared/shipKits';
import { boundedDiagnosticError } from '../../../shared/stateDiagnostics';
import type { ShipKitId } from '../../../shared-types';
import { isShortcut } from '../../input/shortcut';
import { setPlayCovered } from '../../ui/uiUtils';
import { logger } from '../../utils/Logger';
import { releaseBitmap, resizeBitmap } from '../bitmapBudget';
import { watchDevicePixelRatio } from '../devicePixelRatioWatcher';
import { beginShipFits } from '../scene/shipFits';
import { forcedWorldBackend } from '../worldRenderer';
import { CanvasStageRenderer } from './canvasStageRenderer';
import { GlStageRenderer } from './glStageRenderer';
import type { StageMesh } from './stageGeometry';
import {
  LAUNCH_DONE,
  REVEAL_AT,
  type StageArrival,
  type StageBox,
  type StageFrame,
  type StageLanding,
  type StageLines,
  type StageMeshKey,
  stageFloorLines,
  stageGrids,
  stageMeshes,
  stagePortraitFrame,
  stageShips,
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
   * playfield lays itself out after this call). The launch steers play's camera under its dive
   * (`steer`, null once play's own camera has it) and lands the ship there; without motion, or
   * with no launch running, the stage is gone at once. `landed` runs once, when the ship is
   * down, however the launch ended.
   */
  arrive(read: () => StageArrival | null, hooks: LaunchHooks): void;
  /** Back on the title screen after play. */
  resume(kit: ShipKitId): void;
  /** The pilot refitted: both hulls take the new modules. Call while the title is up. */
  refit(loadout: ShipLoadout): void;
  /** A lit three-quarter render of each hull, as it is fitted, as an image URL for the ship cards. */
  portraits(): Partial<Record<ShipKitId, string>>;
  setMotion(allowed: boolean): void;
  dispose(): void;
}

interface LaunchHooks {
  steer(view: StageLanding | null): void;
  landed(): void;
}

/**
 * Seconds the stage's ship takes to hand over to play's own hull once it has landed on it:
 * the two sit on the same pixels, so this is a breath, not a dissolve.
 */
const HANDOFF_SECONDS = 0.16;
/**
 * The most stage time one painted frame may advance. A frame the browser held up (play's
 * first frames, a busy machine) slows the launch down rather than jumping it ahead, so the
 * camera move stays one continuous shot at any frame rate.
 */
const MAX_FRAME_SECONDS = 0.1;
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
  setShips(ships: Record<ShipKitId, StageMesh>): void;
  /** Whether it draws hulls cut into machined plates. */
  readonly plated: boolean;
  dispose(): void;
}

function createBackend(
  canvas: HTMLCanvasElement,
  plated: Readonly<Record<StageMeshKey, StageMesh>>,
  loadout: ShipLoadout
): StageBackend | null {
  const floor = stageFloorLines();
  const grids = stageGrids();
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
      const renderer = new GlStageRenderer(gl, plated, floor, grids, stars);
      return {
        plated: true,
        draw: (frame, dpr) => renderer.draw(frame, dpr),
        setShips: (ships) => renderer.setShips(ships),
        dispose: () => renderer.dispose(),
      };
    }
  }
  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }
  const renderer = new CanvasStageRenderer(
    context,
    stageMeshes(false, loadout),
    floor,
    grids,
    stars
  );
  return {
    plated: false,
    draw: (frame, dpr) => renderer.draw(frame, dpr),
    setShips: (ships) => renderer.setShips(ships),
    dispose() {},
  };
}

export function mountTitleStage(
  canvas: HTMLCanvasElement,
  kit: ShipKitId,
  fitted: ShipLoadout,
  motionAllowed: boolean
): TitleStage {
  releaseBitmap(canvas);
  const scene = new TitleStageScene(kit, fitted, motionAllowed);
  let loadout = fitted;
  let motion = motionAllowed;
  let backend: StageBackend | null = null;
  let plated = stageMeshes(true, loadout);
  try {
    backend = createBackend(canvas, plated, loadout);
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
  /** Play's hooks for the launch: its camera under the dive, and the landing. */
  let hooks: LaunchHooks | null = null;
  /** Stage time the ship landed on play's hull, handing it over. */
  let handoffAt: number | null = null;
  let veil = 1;
  let visible = true;
  let disposed = false;

  /**
   * One clock for every stage event, advanced by each painted frame's real time but never by
   * more than `MAX_FRAME_SECONDS`, so the launch is a continuous move however the frames come.
   */
  let clock = performance.now() / 1000;
  let clockAt = performance.now();
  const advance = () => {
    const now = performance.now();
    clock += Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - clockAt) / 1000));
    clockAt = now;
    return clock;
  };
  const seconds = () => clock;

  const setVeil = (next: number) => {
    if (next !== veil) {
      veil = next;
      // The deep-space backdrop behind the stage thins with the stage's own world.
      canvas.style.setProperty('--stage-veil', next.toFixed(3));
    }
  };

  const paint = () => {
    if (!backend || !visible) {
      return;
    }
    const time = advance();
    const arrival = readArrival?.() ?? null;
    if (arrival) {
      scene.arrive(arrival);
    } else {
      // The world cannot show through before play knows where the pilot is: the launch waits
      // over the floor until the join is answered.
      scene.holdLaunch(time, REVEAL_AT);
    }
    const frame = scene.frame(time, {
      width,
      height,
      compact: width <= COMPACT_MAX_WIDTH,
      hero,
    });
    backend.draw(frame, dpr);
    setVeil(frame.veil);
    if (!arrival) {
      return;
    }
    if (handoffAt !== null) {
      // Landed: play draws its own hull now, and the stage's fades off it.
      const fade = Math.min(1, Math.max(0, (time - handoffAt) / HANDOFF_SECONDS));
      canvas.style.opacity = String(1 - fade);
      if (fade >= 1) {
        hide();
      }
      return;
    }
    if (frame.veil < 1) {
      // Play shows through from here on the stage's camera, so it paints again.
      setPlayCovered(false);
      hooks?.steer(frame.landing);
    }
    if ((scene.launchElapsed(time) ?? 0) >= LAUNCH_DONE) {
      handoffAt = time;
      land();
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

  const skip = (event: Event) => {
    // The key that pressed Enter Universe, still down, repeats: that is no new input. Nor is a
    // browser or system shortcut.
    if (
      readArrival !== null &&
      !(event instanceof KeyboardEvent && (event.repeat || isShortcut(event)))
    ) {
      hide();
    }
  };

  function stopListening() {
    window.removeEventListener('keydown', skip, true);
    window.removeEventListener('pointerdown', skip, true);
  }

  /** Tell play the launch has set the pilot down, once per arrival. */
  function land() {
    const launch = hooks;
    hooks = null;
    launch?.steer(null);
    launch?.landed();
  }

  function endLaunch() {
    stopListening();
    setPlayCovered(false);
    land();
    readArrival = null;
    handoffAt = null;
    setVeil(1);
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
    arrive(read, launchHooks) {
      hooks = launchHooks;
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
    refit(next) {
      loadout = next;
      beginShipFits();
      const ships = stageShips(true, next);
      plated = { ...plated, ...ships };
      backend?.setShips(backend.plated ? ships : stageShips(false, next));
      scene.refit(next);
      paint();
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
      const bare: StageLines = { segments: new Float32Array(0), index: new Uint8Array(0) };
      const painter = new CanvasStageRenderer(
        context,
        plated,
        { segments: bare.segments, ink: new Float32Array(0) },
        { deck: bare, scout: bare, hauler: bare },
        []
      );
      for (const id of SHIP_KIT_IDS) {
        painter.draw(stagePortraitFrame(id, loadout, PORTRAIT_WIDTH, PORTRAIT_HEIGHT), 1);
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
