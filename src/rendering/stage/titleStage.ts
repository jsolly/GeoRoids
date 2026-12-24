/**
 * The title screen's living hero shot: owns the title canvas's pixels and its
 * animation frames. The runtime tells it which ship is chosen, when the pilot
 * launches, and where play has put the pilot; it then lifts the ship off its
 * pad, ignites the engines with a flash, and follows the ship up and back onto
 * the play camera's overhead view. Partway through that climb it steers play's
 * own camera to match its own (`steer`) and crosses a bank of cloud, which opens on
 * play's live world (rocks, Town Square, the crew), so the ship lands where play
 * draws the pilot with no cut. Any key or tap once play is ready skips straight
 * to play.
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
import { followHeroMeshes, loadHeroParts } from '../hangar/hero/loadHeroMeshes';
import { forcedWorldBackend } from '../worldRenderer';
import { CanvasStageRenderer } from './canvasStageRenderer';
import { GlStageRenderer } from './glStageRenderer';
import { shipPortrait } from './shipPortraits';
import { stageFloorLines, stageGrids } from './stageFloor';
import {
  type StageModels,
  type StageShips,
  stageModels,
  stagePartNames,
  stageShips,
} from './stageModels';
import {
  LAUNCH_DONE,
  LAUNCH_HANDOFF,
  REVEAL_AT,
  type StageArrival,
  type StageBox,
  type StageFrame,
  type StageLanding,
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
   * down, saying whether it flew all the way: a launch cut short, or a join with none, did not.
   */
  arrive(read: () => StageArrival | null, hooks: LaunchHooks): void;
  /** Back on the title screen after play. */
  resume(kit: ShipKitId): void;
  /** The pilot refitted: both hulls take the new modules. Call while the title is up. */
  refit(loadout: ShipLoadout): void;
  /**
   * Paint each hull as it is fitted for the ship cards, one between frames so the stage never
   * stalls; `ready` takes each picture's URL. A later call replaces one still running.
   */
  portraits(ready: (kit: ShipKitId, url: string) => void): void;
  /** Other pilots are flying: the partner's pad lights up and its ship wakes. */
  setCrew(flying: boolean): void;
  setMotion(allowed: boolean): void;
  /** The hangar stands over the whole title: the stage rests, and goes on from there after it. */
  setCovered(covered: boolean): void;
  dispose(): void;
}

interface LaunchHooks {
  steer(view: StageLanding | null): void;
  landed(flown: boolean): void;
}

/**
 * The most stage time one painted frame may advance. A longer stall (play's first frames, a tab
 * left behind) holds the launch where it was rather than jumping past a beat of it, the
 * ignition above all; any machine painting five frames a second or more keeps real time, and
 * with it the launch's sound.
 */
const MAX_FRAME_SECONDS = 0.2;
/**
 * A launch frame slower than this drops the stage's resolution a step, down to the floor: the
 * dive is all motion, so it spends its pixels on frames. The menu takes the full scale back.
 */
const SLOW_LAUNCH_FRAME_SECONDS = 0.045;
const LAUNCH_SCALE_STEP = 0.7;
const LAUNCH_SCALE_FLOOR = 0.5;
/** Phones and narrow windows stack the stage above the menu. */
const COMPACT_MAX_WIDTH = 760;
/** The start screen's empty window the hero shot frames itself in (`StartScreen.svelte`). */
const HERO_WINDOW_ID = 'title-stage-window';
/** The start screen's name tag for the partner's ship, placed by `--partner-x` and `--partner-y`. */
const START_SCREEN_ID = 'start-screen';
/** Room the tag needs inside the hero window: half its width, and its height with the stem, in CSS pixels. */
const PARTNER_TAG = { half: 96, height: 34 } as const;
/** Time between two ship card pictures: a few painted frames. */
const PORTRAIT_GAP_MS = 60;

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
  setShips(ships: StageShips): void;
  dispose(): void;
}

function createBackend(canvas: HTMLCanvasElement, models: StageModels): StageBackend | null {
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
      return new GlStageRenderer(gl, models, floor, grids, stars);
    }
  }
  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }
  const renderer = new CanvasStageRenderer(context, models, floor, grids, stars);
  return {
    draw: (frame, dpr) => renderer.draw(frame, dpr),
    setShips: (ships) => renderer.setShips(ships),
    dispose() {},
  };
}

/**
 * The title's stage, which starts once the two ships as they are fitted are down: the menu never
 * waits for them, and the modules nobody has fitted yet follow after the first picture.
 * Until then it only keeps what the menu last asked of it, and a pilot who launches first goes
 * straight into play.
 */
export function mountTitleStage(
  canvas: HTMLCanvasElement,
  kit: ShipKitId,
  fitted: ShipLoadout,
  motionAllowed: boolean
): TitleStage {
  const menu = {
    kit,
    loadout: fitted,
    motion: motionAllowed,
    crew: false,
    covered: false,
    up: true,
  };
  let picture: ((kit: ShipKitId, url: string) => void) | null = null;
  /** The latest refit asked for: a slower one before it must not land on top. */
  let wanted = fitted;
  let loaded = false;
  let disposed = false;
  let stage: TitleStage | null = null;

  const start = () => {
    if (!loaded || disposed || stage !== null || !menu.up) {
      return;
    }
    stage = startTitleStage(canvas, menu.kit, menu.loadout, menu.motion);
    stage.setCrew(menu.crew);
    stage.setCovered(menu.covered);
    if (picture) {
      stage.portraits(picture);
    }
  };
  const missing = (error: unknown) => {
    // The title still works without its hero shot: the menu sits on the dark backdrop.
    logger.error(
      'STATE',
      'Title stage models failed to load',
      boundedDiagnosticError(error, 'Unknown title stage load failure')
    );
  };
  loadHeroParts(stagePartNames(fitted))
    .then(() => {
      loaded = true;
      start();
      return followHeroMeshes();
    })
    .catch(missing);

  return {
    select(next) {
      menu.kit = next;
      stage?.select(next);
    },
    launch: () => stage?.launch(),
    resetLaunch: () => stage?.resetLaunch(),
    arrive(read, hooks) {
      menu.up = false;
      if (stage) {
        stage.arrive(read, hooks);
        return;
      }
      canvas.hidden = true;
      hooks.steer(null);
      hooks.landed(false);
    },
    resume(next) {
      menu.up = true;
      menu.kit = next;
      canvas.hidden = false;
      if (stage) {
        stage.resume(next);
      } else {
        start();
      }
    },
    refit(loadout) {
      wanted = loadout;
      loadHeroParts(stagePartNames(loadout))
        .then(() => {
          if (wanted === loadout) {
            menu.loadout = loadout;
            stage?.refit(loadout);
          }
        })
        .catch(missing);
    },
    portraits(ready) {
      picture = ready;
      stage?.portraits(ready);
    },
    setCrew(flying) {
      menu.crew = flying;
      stage?.setCrew(flying);
    },
    setMotion(allowed) {
      menu.motion = allowed;
      stage?.setMotion(allowed);
    },
    setCovered(covered) {
      menu.covered = covered;
      stage?.setCovered(covered);
    },
    dispose() {
      disposed = true;
      stage?.dispose();
    },
  };
}

function startTitleStage(
  canvas: HTMLCanvasElement,
  kit: ShipKitId,
  fitted: ShipLoadout,
  motionAllowed: boolean
): TitleStage {
  releaseBitmap(canvas);
  let loadout = fitted;
  const models = stageModels(loadout);
  const scene = new TitleStageScene(kit, models.ships, motionAllowed);
  let motion = motionAllowed;
  let backend: StageBackend | null = null;
  let portraitTimer: number | null = null;
  try {
    backend = createBackend(canvas, models);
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
  /** The launch's share of the full resolution; 1 on the menu. */
  let launchScale = 1;
  /** The menu's window for the hero shot; held still while a launch is in flight. */
  let hero: StageBox = { x: 0, y: 0, width: 1, height: 1 };
  /** Where play shows the pilot, once play has started under the launch. */
  let readArrival: (() => StageArrival | null) | null = null;
  /** Play's hooks for the launch: its camera under the dive, and the landing. */
  let hooks: LaunchHooks | null = null;
  /** Stage time the ship landed on play's hull, handing it over. */
  let handoffAt: number | null = null;
  let visible = true;
  let covered = false;
  let disposed = false;

  /**
   * One clock for every stage event, advanced by each painted frame's real time but never by
   * more than `MAX_FRAME_SECONDS`, so the launch is a continuous move however the frames come.
   */
  let clock = performance.now() / 1000;
  let clockAt = performance.now();
  const advance = () => {
    const now = performance.now();
    const passed = Math.max(0, (now - clockAt) / 1000);
    clock += Math.min(MAX_FRAME_SECONDS, passed);
    clockAt = now;
    if (passed > SLOW_LAUNCH_FRAME_SECONDS && (scene.launchElapsed(clock) ?? 0) > passed) {
      setScale(Math.max(LAUNCH_SCALE_FLOOR, launchScale * LAUNCH_SCALE_STEP));
    }
    return clock;
  };
  const seconds = () => clock;

  /** The start screen's tag follows the partner's ship as the camera drifts. */
  const placePartnerTag = ({ x, y, settled }: StageFrame['partner']) => {
    const screen = document.querySelector<HTMLElement>(`#${START_SCREEN_ID}`);
    // Inside the hero window, whatever the camera does: never over the logo or the ship bay.
    const inside = (at: number, from: number, size: number, before: number, after: number) =>
      Math.max(from + before, Math.min(from + size - after, at));
    const left = inside(x, hero.x, hero.width, PARTNER_TAG.half, PARTNER_TAG.half);
    const top = inside(y, hero.y, hero.height, PARTNER_TAG.height, 0);
    screen?.style.setProperty('--partner-x', `${left.toFixed(1)}px`);
    screen?.style.setProperty('--partner-y', `${top.toFixed(1)}px`);
    screen?.style.setProperty('--partner-shown', settled.toFixed(2));
  };

  const paint = () => {
    if (!backend || !visible || covered) {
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
    // The start screen's lit pad stands in until the first picture is up (`index.css`).
    canvas.dataset['painted'] = 'true';
    placePartnerTag(frame.partner);
    if (!arrival) {
      return;
    }
    if (handoffAt !== null) {
      if (time - handoffAt >= LAUNCH_HANDOFF) {
        hide();
      }
      return;
    }
    if (frame.veil || frame.crossed) {
      // Play paints again under the closing cloud, on the stage's camera, ready for it to open.
      setPlayCovered(false);
      hooks?.steer(frame.landing);
    }
    if ((scene.launchElapsed(time) ?? 0) >= LAUNCH_DONE) {
      handoffAt = time;
      scene.handOver();
      land(true);
    }
  };

  const loop = () => {
    frameRequest = null;
    paint();
    if (visible && !covered && !disposed && (motion || scene.launchElapsed(seconds()) !== null)) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  const wake = () => {
    if (frameRequest === null && visible && !covered && !disposed && backend) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  function fitCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2) * launchScale;
    resizeBitmap(canvas, Math.round(width * dpr), Math.round(height * dpr), 'title');
  }

  function setScale(next: number) {
    if (next !== launchScale) {
      launchScale = next;
      fitCanvas();
    }
  }

  const resize = () => {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    if (scene.launchElapsed(seconds()) === null) {
      hero = heroWindow(width, height);
    }
    if (visible && !covered && backend) {
      fitCanvas();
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
  function land(flown: boolean) {
    const launch = hooks;
    hooks = null;
    launch?.steer(null);
    launch?.landed(flown);
  }

  function endLaunch() {
    stopListening();
    setPlayCovered(false);
    land(false);
    readArrival = null;
    handoffAt = null;
    delete canvas.dataset['launching'];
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
  /** A finger or the mouse on the hero window turns the ship; let go, it coasts to a stop. */
  let dragAt: { x: number; time: number } | null = null;
  const grab = (event: PointerEvent) => {
    if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragAt = { x: event.clientX, time: event.timeStamp };
    scene.hold(true);
  };
  const drag = (event: PointerEvent) => {
    if (dragAt) {
      scene.turn(event.clientX - dragAt.x, (event.timeStamp - dragAt.time) / 1000);
      dragAt = { x: event.clientX, time: event.timeStamp };
      if (!motion) {
        paint();
      }
    }
  };
  const letGo = () => {
    dragAt = null;
    scene.hold(false);
  };
  let dragging = new AbortController();
  const watchWindow = () => {
    const element = document.querySelector<HTMLElement>(`#${HERO_WINDOW_ID}`);
    if (element) {
      windowWatch.observe(element);
      dragging.abort();
      dragging = new AbortController();
      const { signal } = dragging;
      element.addEventListener('pointerdown', grab, { signal });
      element.addEventListener('pointermove', drag, { signal });
      element.addEventListener('pointerup', letGo, { signal });
      element.addEventListener('pointercancel', letGo, { signal });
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
      setScale(1);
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
      launchScale = 1;
      scene.place(next);
      watchWindow();
      resize();
      wake();
    },
    refit(next) {
      loadout = next;
      const ships = stageShips(next);
      backend?.setShips(ships);
      scene.refit(ships);
      paint();
    },
    portraits(ready) {
      if (portraitTimer !== null) {
        window.clearTimeout(portraitTimer);
      }
      const waiting = [...SHIP_KIT_IDS];
      const next = () => {
        portraitTimer = null;
        const id = waiting.shift();
        if (id === undefined || disposed) {
          return;
        }
        const url = shipPortrait(id, loadout);
        if (url !== null) {
          ready(id, url);
        }
        portraitTimer = window.setTimeout(next, PORTRAIT_GAP_MS);
      };
      portraitTimer = window.setTimeout(next, PORTRAIT_GAP_MS);
    },
    setCrew(flying) {
      scene.setCrew(flying);
      paint();
    },
    setMotion(allowed) {
      motion = allowed;
      scene.setMotion(allowed);
      wake();
      paint();
    },
    setCovered(over) {
      if (covered !== over) {
        covered = over;
        // The window may have changed size under the cover.
        resize();
        wake();
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      hide();
      window.removeEventListener('resize', resize);
      windowWatch.disconnect();
      dragging.abort();
      if (portraitTimer !== null) {
        window.clearTimeout(portraitTimer);
      }
      stopDpr();
      backend?.dispose();
      backend = null;
      releaseBitmap(canvas);
      canvas.hidden = false;
    },
  };
}
