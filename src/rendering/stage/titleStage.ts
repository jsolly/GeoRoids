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
  /**
   * Play has painted a frame. Until the landing the stage leads play's camera, so it paints first;
   * from there it follows, dissolving into play's hull on the camera play has just drawn with. A
   * frame behind, the landing's shake would show the ship twice.
   */
  playPainted(): void;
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
 * Two launch frames in a row slower than this drop the stage's resolution a step, down to the floor:
 * the dive is all motion, so it spends its pixels on frames. One slow frame alone is the join's
 * work, which fewer pixels would not speed up. The menu takes the full scale back.
 */
const SLOW_LAUNCH_FRAME_SECONDS = 0.045;
const LAUNCH_SCALE_STEP = 0.7;
const LAUNCH_SCALE_FLOOR = 0.5;
/** Phones, narrow windows and upright tablets stack the stage above the menu. */
const COMPACT_MAX_WIDTH = 760;
/** The start screen's empty window the hero shot frames itself in (`StartScreen.svelte`). */
const HERO_WINDOW_ID = 'title-stage-window';
/** The start screen's name tag for the partner's ship, placed by `--partner-x` and `--partner-y`. */
const PARTNER_TAG_ID = 'title-partner-tag';
/** The start screen's logo, which the tag stays clear of. */
const BRAND_ID = 'title-brand';
/** Room the tag needs inside the hero window: half its longest line, its height with the stem, and its gap from the logo, in CSS pixels. */
const PARTNER_TAG = { half: 130, height: 34, gap: 14 } as const;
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

/** The part of the hero window the partner's tag may use: the logo reaches into its top left corner. */
function tagWindow(hero: StageBox): StageBox {
  const logo = document.querySelector(`#${BRAND_ID}`)?.getBoundingClientRect();
  if (!logo || logo.bottom <= hero.y) {
    return hero;
  }
  const x = Math.max(hero.x, logo.right + PARTNER_TAG.gap);
  return { ...hero, x, width: hero.x + hero.width - x };
}

interface StageBackend {
  /** The bitmap's corner a picture smaller than the bitmap is drawn into. */
  readonly corner: 'bottom left' | 'top left';
  /** The scale a launch starts at: a machine without WebGL2 skips the slow frames that would find it. */
  readonly launchScale: number;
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
    corner: 'top left',
    launchScale: LAUNCH_SCALE_STEP,
    draw: (frame, dpr) => renderer.draw(frame, dpr),
    setShips: (ships) => renderer.setShips(ships),
    dispose() {},
  };
}

/**
 * The title's stage, which starts once the two ships as they are fitted are down: the menu never
 * waits for them, and the modules nobody has fitted yet follow after. Both ship cards get their
 * pictures first, so neither is left a drawing beside the other.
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
  let stage: RunningStage | null = null;
  let cards: ShipKitId[] = [...SHIP_KIT_IDS];
  let workTimer: number | null = null;

  /** A launch is in flight: a card's picture would hold up its frames. */
  let launching = false;

  const open = () => {
    if (stage === null) {
      stage = startTitleStage(canvas, menu.kit, menu.loadout, menu.motion);
      stage.setCrew(menu.crew);
      stage.setCovered(menu.covered);
    }
    return stage;
  };
  /** One card's picture at a time, then the stage: the page answers between them. */
  const work = () => {
    workTimer = null;
    if (!loaded || disposed || !menu.up || launching) {
      return;
    }
    const card = cards.shift();
    if (card !== undefined) {
      const url = shipPortrait(card, menu.loadout);
      if (url !== null) {
        picture?.(card, url);
      }
      start();
    } else {
      open();
    }
  };
  const start = () => {
    workTimer ??= window.setTimeout(work, stage ? PORTRAIT_GAP_MS : 0);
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
    launch() {
      launching = true;
      // A quick pilot does not miss the launch for the sake of the cards.
      if (loaded) {
        open().launch();
      }
    },
    resetLaunch() {
      launching = false;
      stage?.resetLaunch();
      start();
    },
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
    playPainted() {
      stage?.playPainted();
    },
    resume(next) {
      menu.up = true;
      launching = false;
      menu.kit = next;
      canvas.hidden = false;
      stage?.resume(next);
      start();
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
      cards = [...SHIP_KIT_IDS];
      start();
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
      if (workTimer !== null) {
        window.clearTimeout(workTimer);
      }
      stage?.dispose();
    },
  };
}

/** The stage itself: `mountTitleStage` paints the cards. */
type RunningStage = Omit<TitleStage, 'portraits'>;

function startTitleStage(
  canvas: HTMLCanvasElement,
  kit: ShipKitId,
  fitted: ShipLoadout,
  motionAllowed: boolean
): RunningStage {
  releaseBitmap(canvas);
  let loadout = fitted;
  const models = stageModels(loadout);
  const scene = new TitleStageScene(kit, models.ships, motionAllowed);
  let motion = motionAllowed;
  let backend: StageBackend | null = null;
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
  let lastFrameSlow = false;
  /** The menu's window for the hero shot; held still while a launch is in flight. */
  let hero: StageBox = { x: 0, y: 0, width: 1, height: 1 };
  let tagBox: StageBox = hero;
  /** Where play shows the pilot, once play has started under the launch. */
  let readArrival: (() => StageArrival | null) | null = null;
  /** Play's hooks for the launch: its camera under the dive, and the landing. */
  let hooks: LaunchHooks | null = null;
  /** Stage time the ship landed on play's hull, handing it over. */
  let handoffAt: number | null = null;
  /** This frame's picture already stands: the landing's own, painted before play's. */
  let landedThisFrame = false;
  let visible = true;
  let covered = false;
  let disposed = false;

  /**
   * One clock for every stage event, advanced by each painted frame's real time but never by
   * more than `MAX_FRAME_SECONDS`, so the launch is a continuous move however the frames come.
   * It starts with the stage, so the title opens on the ship's best side however long it loaded.
   */
  let clock = 0;
  let clockAt = performance.now();
  const advance = () => {
    const now = performance.now();
    const passed = Math.max(0, (now - clockAt) / 1000);
    clock += Math.min(MAX_FRAME_SECONDS, passed);
    clockAt = now;
    const slow = passed > SLOW_LAUNCH_FRAME_SECONDS && (scene.launchElapsed(clock) ?? 0) > passed;
    if (slow && lastFrameSlow) {
      setScale(Math.max(LAUNCH_SCALE_FLOOR, launchScale * LAUNCH_SCALE_STEP));
    }
    lastFrameSlow = slow && !lastFrameSlow;
    return clock;
  };
  const seconds = () => clock;

  /** The start screen's tag follows the partner's ship as the camera drifts. */
  const placePartnerTag = ({ x, y, settled }: StageFrame['partner']) => {
    // On the tag alone: a variable on the whole menu would restyle every part of it each frame.
    const tag = document.querySelector<HTMLElement>(`#${PARTNER_TAG_ID}`);
    // Inside its own window, whatever the camera does: never over the logo or the ship bay.
    const inside = (at: number, from: number, size: number, before: number, after: number) =>
      Math.max(from + before, Math.min(from + size - after, at));
    const left = inside(x, tagBox.x, tagBox.width, PARTNER_TAG.half, PARTNER_TAG.half);
    const top = inside(y, tagBox.y, tagBox.height, PARTNER_TAG.height, 0);
    tag?.style.setProperty('--partner-x', `${left.toFixed(1)}px`);
    tag?.style.setProperty('--partner-y', `${top.toFixed(1)}px`);
    tag?.style.setProperty('--partner-shown', settled.toFixed(2));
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
      compact: width <= COMPACT_MAX_WIDTH || width < height,
      hero,
    });
    backend.draw(frame, dpr * launchScale);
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
      landedThisFrame = true;
      scene.handOver(time);
      land(true);
    }
  };

  const loop = () => {
    frameRequest = null;
    paint();
    if (
      visible &&
      !covered &&
      !disposed &&
      handoffAt === null &&
      (motion || scene.launchElapsed(seconds()) !== null)
    ) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  const wake = () => {
    if (frameRequest === null && visible && !covered && !disposed && backend) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  function fitCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    resizeBitmap(canvas, Math.round(width * dpr), Math.round(height * dpr), 'title');
  }

  /**
   * Draw the stage into this share of its bitmap and stretch that corner over the screen. The bitmap
   * itself keeps its size: a new one makes the page wait hundreds of milliseconds for the GPU.
   */
  function setScale(next: number) {
    if (next === launchScale || !backend) {
      return;
    }
    launchScale = next;
    canvas.style.transformOrigin = backend.corner;
    canvas.style.transform = next === 1 ? '' : `scale(${1 / next})`;
  }

  const resize = () => {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    if (scene.launchElapsed(seconds()) === null) {
      hero = heroWindow(width, height);
      tagBox = tagWindow(hero);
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
      setScale(backend.launchScale);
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
    playPainted() {
      if (handoffAt === null) {
        return;
      }
      if (landedThisFrame) {
        landedThisFrame = false;
        return;
      }
      paint();
    },
    resume(next) {
      endLaunch();
      visible = true;
      canvas.hidden = false;
      scene.resetLaunch();
      setScale(1);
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
      stopDpr();
      backend?.dispose();
      backend = null;
      releaseBitmap(canvas);
      canvas.hidden = false;
    },
  };
}
