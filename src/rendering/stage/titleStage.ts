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

import { type ShipLoadout, sameLoadout } from '../../../shared/loadout';
import { boundedDiagnosticError } from '../../../shared/stateDiagnostics';
import type { ShipKitId } from '../../../shared-types';
import { isShortcut } from '../../input/shortcut';
import { setPlayCovered } from '../../ui/uiUtils';
import { logger } from '../../utils/Logger';
import { releaseBitmap, resizeBitmap } from '../bitmapBudget';
import { watchDevicePixelRatio } from '../devicePixelRatioWatcher';
import { caughtUp } from '../hangar/hero/glProgram';
import { followHeroMeshes } from '../hangar/hero/loadHeroMeshes';
import { fitOf, requestOwnShip, requestStockShips } from '../scene/shipHulls';
import { forcedWorldBackend } from '../worldRenderer';
import { CanvasStageRenderer } from './canvasStageRenderer';
import { GlStageRenderer, releasePrograms, stagePrograms } from './glStageRenderer';
import { type StageKit, takeShips, takeStage } from './stageKit';
import { StageMaker } from './stageMaker';
import type { StageShips } from './stageModels';
import {
  LAUNCH_DONE,
  LAUNCH_HANDOFF,
  REVEAL_AT,
  type StageArrival,
  type StageBox,
  type StageFrame,
  type StageLanding,
  TitleStageScene,
} from './stageScene';

interface TitleStage {
  select(kit: ShipKitId): void;
  /**
   * Enter Universe: the chosen ship lifts off, ignites and flies down into play. `liftOff` runs as it
   * does, which for a stage still being dressed is once it stands, or never if play goes on without
   * it; without motion nothing flies, and it runs at once.
   */
  launch(liftOff: () => void): void;
  /** A failed join: the ship comes back to its pedestal. */
  resetLaunch(): void;
  /**
   * Play has started: `read` says where play shows the pilot (read every frame, since the
   * playfield lays itself out after this call). The launch steers play's camera under its dive
   * (`steer`, null once play's own camera has it) and lands the ship there; without motion, or
   * with no launch running, the stage is gone at once. A launch whose stage is still being dressed
   * holds play back until it stands, unless `LAUNCH_WAIT_MS` pass before it is even drawn, and
   * `waits` says when it starts to and when it stops.
   * `landed` runs once, when the ship is down, saying whether it flew all the way: a launch cut
   * short, or a join with none, did not.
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
  /** The pilot refitted: both hulls and both ship cards take the new modules. */
  refit(loadout: ShipLoadout): void;
  /** Other pilots are flying: the partner's pad lights up and its ship wakes. */
  setCrew(flying: boolean): void;
  setMotion(allowed: boolean): void;
  /** The hangar stands over the whole title: the stage rests, and goes on from there after it. */
  setCovered(covered: boolean): void;
  dispose(): void;
}

interface TitleHooks {
  /** Both ship cards' pictures, each an image URL: at once, and again after a refit. */
  cards(urls: Readonly<Record<ShipKitId, string>>): void;
  /**
   * Once: the graphics card is done with the stage's first picture, or with all it was given for one
   * that play goes on without. Play's world is built from here on: two canvases set up side by side
   * wait for each other's work, on a busy machine for minutes, and the page with them.
   */
  clear(): void;
}

interface LaunchHooks {
  waits(on: boolean): void;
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
/** The longest play waits for the ship to be drawn on its pad, from where it lifts off: less than the launch itself takes. */
const LAUNCH_WAIT_MS = 4000;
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
  /** The scale a launch starts at: without WebGL2 it skips the slow frames that would find it. */
  readonly launchScale: number;
  /**
   * WebGL2 without a graphics card: each picture holds the page, and the name the pilot is typing,
   * for as long as it takes. The menu's stage stands still there but for what the pilot asks of it.
   */
  readonly still: boolean;
  /** Gives way a frame at a time until `draw` can paint without holding the page. */
  ready(): Iterable<false>;
  draw(frame: StageFrame, dpr: number): void;
  setShips(ships: StageShips): void;
  dispose(): void;
}

/** The title canvas, open to draw on before there is anything to draw. */
interface StageSurface {
  /** Set up the stage on it. */
  dress(kit: StageKit): StageBackend;
  /** Gives way a frame at a time until all that was drawn or sent stands on the canvas. */
  settled(): Iterable<false>;
  /** For a surface that was never dressed. */
  dispose(): void;
}

function openSurface(canvas: HTMLCanvasElement): StageSurface {
  // At its real size from the start: every new one makes the page wait for the graphics card.
  const { width, height } = windowBitmap();
  resizeBitmap(canvas, width, height, 'title');
  if (forcedWorldBackend(window.location.search) !== 'canvas2d') {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      depth: true,
      powerPreference: 'high-performance',
    });
    if (gl) {
      const programs = stagePrograms(gl);
      return {
        dress: ({ models, floor, grids, stars }) =>
          new GlStageRenderer(gl, models, floor, grids, stars, programs),
        settled: () => caughtUp(gl),
        dispose: () => releasePrograms(gl, programs),
      };
    }
  }
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('The title stage needs a canvas to draw on');
  }
  return {
    dress({ models, floor, grids, stars }) {
      const renderer = new CanvasStageRenderer(context, models, floor, grids, stars);
      return {
        corner: 'top left',
        launchScale: LAUNCH_SCALE_STEP,
        still: false,
        ready: () => [],
        draw: (frame, dpr) => renderer.draw(frame, dpr),
        setShips: (ships) => renderer.setShips(ships),
        dispose() {},
      };
    },
    // The browser puts it on the canvas as the frame it was drawn in ends.
    *settled() {
      const frame = { over: false };
      window.requestAnimationFrame(() => {
        frame.over = true;
      });
      while (!frame.over) {
        yield false;
      }
    },
    dispose() {},
  };
}

/** The size of a bitmap that covers the window, and its pixels to a CSS pixel. */
function windowBitmap() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  return {
    dpr,
    width: Math.round(Math.max(1, window.innerWidth) * dpr),
    height: Math.round(Math.max(1, window.innerHeight) * dpr),
  };
}

/**
 * Whether `event` skips the launch. The key that pressed Enter Universe, still down, repeats: that is
 * no new input. Nor is a browser or system shortcut.
 */
function skipsLaunch(event: Event): boolean {
  return !(event instanceof KeyboardEvent && (event.repeat || isShortcut(event)));
}

/**
 * The title's stage, made in a worker with the ship cards' pictures (`stageKit.worker.ts`), while the
 * browser builds its programs: the menu answers from the moment it shows. Until the stage is there
 * this only keeps what the menu last asked of it; a pilot who launches first sees the ship off as
 * soon as it stands. Play's own hulls (`shipBake.worker.ts`) are baked after it and the cards, or
 * once the pilot launches: side by side they slow each other, and play waits for the pilot's own.
 */
export function mountTitleStage(
  canvas: HTMLCanvasElement,
  kit: ShipKitId,
  fitted: ShipLoadout,
  motionAllowed: boolean,
  hooks: TitleHooks
): TitleStage {
  const menu = {
    kit,
    loadout: fitted,
    motion: motionAllowed,
    crew: false,
    covered: false,
    up: true,
  };
  let surface: StageSurface | null = null;
  let stage: RunningStage | null = null;
  /** The stage as it came from the worker, until it opens. */
  let made: StageKit | null = null;
  /** There will be no stage. */
  let failed = false;
  /** The loadout last ordered from the worker, and the last one it has delivered whole. */
  let ordered: ShipLoadout | null = null;
  let delivered: ShipLoadout | null = null;
  /** The ships of the latest order have still to come: the pilot would fly off without their refit. */
  let shipsDue = false;
  /** The pilot has entered, and no failed join has brought them back. */
  let leaving = false;
  /** A launch asked for before the stage could fly it. */
  let liftOff: (() => void) | null = null;
  /** Play, held back for that launch. */
  let held: Parameters<TitleStage['arrive']> | null = null;
  let heldTimer = 0;
  /** Play's world has the graphics card, or is about to. */
  let cleared = false;

  /** Have play's hulls baked, the pilot's own first. */
  const bakeHulls = () => {
    requestOwnShip(fitOf({ kitId: menu.kit, loadout: menu.loadout }));
    requestStockShips();
  };
  const makeWay = () => {
    if (cleared) {
      return;
    }
    cleared = true;
    const left = surface?.settled()[Symbol.iterator]();
    const step = () => {
      if (left?.next().done === false) {
        window.requestAnimationFrame(step);
      } else {
        hooks.clear();
      }
    };
    step();
  };
  const fail = (error: unknown) => {
    failed = true;
    // The title still works without its hero shot: the menu sits on the dark backdrop.
    logger.error(
      'STATE',
      'Title stage failed to start',
      boundedDiagnosticError(error, 'Unknown title stage failure')
    );
    goOn();
    makeWay();
  };
  const prepare = () => {
    if (surface === null && !failed && (menu.up || held)) {
      try {
        surface = openSurface(canvas);
      } catch (error) {
        fail(error);
      }
    }
  };
  const open = () => {
    prepare();
    if (made === null || surface === null || !(menu.up || held)) {
      return;
    }
    const dressed = made;
    made = null;
    try {
      stage = startTitleStage(canvas, surface, menu.kit, dressed, menu.motion, () => {
        takeOff();
        makeWay();
      });
    } catch (error) {
      fail(error);
      return;
    }
    stage.setCrew(menu.crew);
    stage.setCovered(menu.covered);
  };

  /** Fly the launch that waits, once its stage stands. */
  function takeOff() {
    const lift = liftOff;
    if (lift === null || stage === null || !stage.stands()) {
      return;
    }
    liftOff = null;
    stage.launch();
    lift();
    const play = release();
    if (play) {
      stage.arrive(...play);
    }
  }
  /** Play goes on, or will once it is there, without the launch it was held back for. */
  function goOn() {
    liftOff = null;
    const play = release();
    if (play) {
      enterPlay(...play);
    }
  }
  const skip = (event: Event) => {
    if (skipsLaunch(event)) {
      goOn();
    }
  };
  function hold(...play: Parameters<TitleStage['arrive']>) {
    held = play;
    heldTimer = window.setTimeout(() => {
      // A ship that is drawn stands in a moment, and lifts off: the wait for it is not thrown away.
      if (stage?.drawn() !== true) {
        goOn();
      }
    }, LAUNCH_WAIT_MS);
    // Not before play is there to skip to: a double click on Enter Universe is one wish to launch.
    window.addEventListener('keydown', skip, true);
    window.addEventListener('pointerdown', skip, true);
    setPlayCovered(true);
    play[1].waits(true);
  }
  function release() {
    const play = held;
    if (play) {
      held = null;
      window.clearTimeout(heldTimer);
      window.removeEventListener('keydown', skip, true);
      window.removeEventListener('pointerdown', skip, true);
      setPlayCovered(false);
      play[1].waits(false);
    }
    return play;
  }
  const enterPlay: TitleStage['arrive'] = (read, launch) => {
    stopMaking();
    if (stage) {
      stage.arrive(read, launch);
    } else {
      canvas.hidden = true;
      launch.steer(null);
      launch.landed(false);
    }
    makeWay();
  };

  const maker = new StageMaker({
    made(delivery) {
      // Until the cards follow, they and the stage show different fits.
      delivered = null;
      shipsDue = false;
      const ships = takeShips(delivery);
      if (delivery.setting) {
        made = takeStage(delivery.setting, ships);
        // Taking it over and starting on it are each a step of their own.
        window.requestAnimationFrame(open);
      } else {
        stage?.refit(ships);
      }
      if (leaving) {
        stopMaking();
      }
    },
    cards(urls) {
      delivered = ordered;
      hooks.cards(urls);
      bakeHulls();
      // The hangar shows every module: what no ship here wears follows once the title is whole.
      followHeroMeshes().catch(missing);
    },
    failed(reason) {
      // The next visit to the title asks again.
      ordered = delivered;
      shipsDue = false;
      missing(reason);
      bakeHulls();
      goOn();
      makeWay();
    },
  });
  function missing(error: unknown) {
    logger.error(
      'STATE',
      'Title stage models failed to load',
      boundedDiagnosticError(error, 'Unknown title stage load failure')
    );
  }
  /** Have made whatever the title does not show yet. */
  const order = () => {
    if (menu.up && !(ordered && sameLoadout(ordered, menu.loadout))) {
      ordered = menu.loadout;
      shipsDue = true;
      maker.order(ordered, stage === null && made === null);
    }
  };
  /** Leave the machine to the launch and to play; the next visit to the title asks for the rest. */
  function stopMaking() {
    maker.stop();
    ordered = delivered;
    shipsDue = false;
  }
  order();
  window.requestAnimationFrame(prepare);

  return {
    select(next) {
      menu.kit = next;
      stage?.select(next);
    },
    launch(lift) {
      leaving = true;
      bakeHulls();
      if (!(shipsDue && menu.motion)) {
        stopMaking();
      }
      if (!menu.motion) {
        lift();
        return;
      }
      liftOff = lift;
      takeOff();
    },
    resetLaunch() {
      leaving = false;
      liftOff = null;
      stage?.resetLaunch();
      order();
    },
    arrive(read, launch) {
      menu.up = false;
      if (liftOff && !failed && (stage || made || ordered)) {
        hold(read, launch);
      } else {
        enterPlay(read, launch);
      }
    },
    playPainted() {
      stage?.playPainted();
    },
    resume(next) {
      release();
      liftOff = null;
      menu.up = true;
      leaving = false;
      menu.kit = next;
      canvas.hidden = false;
      stage?.resume(next);
      open();
      order();
    },
    refit(loadout) {
      menu.loadout = loadout;
      order();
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
      menu.up = false;
      liftOff = null;
      release();
      maker.dispose();
      if (stage) {
        stage.dispose();
      } else {
        surface?.dispose();
      }
    },
  };
}

/** The stage itself: `mountTitleStage` has the ships made that it is refitted with. */
interface RunningStage extends Omit<TitleStage, 'refit' | 'launch'> {
  refit(ships: StageShips): void;
  /** Its first picture is on its way to the screen. */
  drawn(): boolean;
  /** That picture is up, so a launch would be seen. */
  stands(): boolean;
  launch(): void;
}

function startTitleStage(
  canvas: HTMLCanvasElement,
  surface: StageSurface,
  kit: ShipKitId,
  made: StageKit,
  motionAllowed: boolean,
  standing: () => void
): RunningStage {
  const drawnBy = surface.dress(made);
  const scene = new TitleStageScene(kit, made.models.ships, motionAllowed);
  let motion = motionAllowed;
  let backend: StageBackend | null = drawnBy;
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
  /** The first picture has been drawn, and then: it is up. */
  let drawn = false;
  let painted = false;
  /** The picture last drawn will not do: a resize has wiped it, or it shows what the pilot has changed since. */
  let outdated = false;
  /** The stage moves on its own. */
  const lively = !drawnBy.still;
  const animate = () => scene.setMotion(motion && lively);
  const picture = (time: number) =>
    scene.frame(time, {
      width,
      height,
      compact: width <= COMPACT_MAX_WIDTH || width < height,
      hero,
    });
  /** Draws the first picture, a step each frame so the page is never held, and again for as long as it is outdated. */
  function* drawFirst(): Generator<false, void> {
    yield* drawnBy.ready();
    do {
      outdated = false;
      drawnBy.draw(picture(clock), dpr);
      drawn = true;
      yield* surface.settled();
    } while (outdated);
  }
  const firstPicture = drawFirst();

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
    if (!painted) {
      // Till then the start screen's stand-in shows and the canvas is out of the page (`index.css`):
      // in it, each frame would hold the page until the graphics card had drawn this one.
      if (firstPicture.next().done !== true) {
        return;
      }
      painted = true;
      canvas.dataset['painted'] = 'true';
      standing();
      if (!lively && scene.launchElapsed(clock) === null) {
        // The picture just drawn is the one shown.
        placePartnerTag(picture(clock).partner);
        return;
      }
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
    const frame = picture(time);
    backend.draw(frame, dpr * launchScale);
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

  /** The pilot has changed what the stage shows. A stage that moves shows it with its next picture. */
  const repaint = () => {
    outdated ||= !lively;
    paint();
  };

  const loop = () => {
    frameRequest = null;
    paint();
    if (
      visible &&
      !covered &&
      !disposed &&
      handoffAt === null &&
      ((motion && lively) || !painted || scene.launchElapsed(seconds()) !== null)
    ) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  const wake = () => {
    if (frameRequest === null && visible && !covered && !disposed && backend) {
      frameRequest = window.requestAnimationFrame(loop);
    }
  };

  /** Give the canvas the window's size; true if it had another, and is now blank. */
  function fitCanvas(): boolean {
    const next = windowBitmap();
    dpr = next.dpr;
    const changed = canvas.width !== next.width || canvas.height !== next.height;
    outdated ||= changed;
    resizeBitmap(canvas, next.width, next.height, 'title');
    return changed;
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
    if (readArrival !== null && skipsLaunch(event)) {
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
      if (!(motion && lively)) {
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
  animate();
  resize();
  wake();

  return {
    drawn: () => drawn,
    stands: () => painted,
    select(next) {
      scene.select(next, seconds());
      wake();
      repaint();
    },
    launch() {
      if (!motion || !backend) {
        return;
      }
      scene.setMotion(true);
      scene.launch(seconds());
      setScale(backend.launchScale);
      // The stage stays over the playfield until it has landed the ship in play.
      canvas.dataset['launching'] = 'true';
      wake();
    },
    resetLaunch() {
      endLaunch();
      scene.resetLaunch();
      animate();
      setScale(1);
      paint();
      wake();
    },
    arrive(read, launchHooks) {
      hooks = launchHooks;
      if (!motion || scene.launchElapsed(seconds()) === null) {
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
      animate();
      setScale(1);
      scene.place(next);
      watchWindow();
      resize();
      wake();
    },
    refit(ships) {
      backend?.setShips(ships);
      scene.refit(ships);
      repaint();
    },
    setCrew(flying) {
      scene.setCrew(flying);
      repaint();
    },
    setMotion(allowed) {
      motion = allowed;
      animate();
      wake();
      paint();
    },
    setCovered(over) {
      if (covered !== over) {
        covered = over;
        // The window may have changed size under the cover, which leaves the canvas blank. If not, the
        // last picture stands for this frame, which has the cover to take away.
        if (!over && visible && backend && fitCanvas()) {
          paint();
        }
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
