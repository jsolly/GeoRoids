/**
 * Mounts the hangar stage in a DOM host: picks the WebGL2 renderer or its
 * Canvas 2D twin, turns the model under a drag, brings the camera closer with
 * the wheel or a pinch, lifts the module under the
 * pointer (a hand cursor on parts, the grab cursor off them), selects one on
 * a click, voices the refit (feel.md, "Hangar exploded view"), and paints the
 * callouts on a transparent 2D layer above the stage (art canon, "HUD layer":
 * text never goes through the GL canvas). Each callout stands against the part
 * it names, on the side that covers least of the ship and none of another module.
 */

import {
  type LoadoutSlot,
  modulesForSlot,
  type ShipLoadout,
  type ShipModuleId,
  sameLoadout,
  shipModule,
  withModule,
} from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import type { CueId } from '../../audio/cues';
import { type LoopVoice, playCue, soundEngine } from '../../audio/soundEngine';
import type { Rgb } from '../scene/shading';
import { CanvasHangarRenderer } from './canvasHangarRenderer';
import { GlHangarRenderer, type StageSet } from './glHangarRenderer';
import { gridMetres, HANGAR_LOOK, type HangarLook } from './hangarFloor';
import {
  buildHangarModel,
  buildItemModel,
  type HangarItemModel,
  type HangarModel,
  mountOf,
  STAGE_FLOOR_Z,
  type StagePart,
} from './hangarModel';
import {
  type HangarFrame,
  HangarStage,
  pickPart,
  projectModelPoint,
  type StageEvent,
  type StageView,
} from './hangarStage';
import { caughtUp, programsLinked } from './hero/glProgram';
import { type OcclusionGrid, workOutGrid } from './hero/occlusion';
import { raiseBay, stageBay, stageTurntable } from './hero/stageSet';

export const SLOT_LABEL: Readonly<Record<LoadoutSlot, string>> = {
  hull: 'Hull plating',
  engine: 'Engines',
  laser: 'Mining laser',
  towRig: 'Tow rig',
  scanner: 'Scanner',
};

export type HangarSubject =
  | { kind: 'ship'; kitId: ShipKitId; loadout: ShipLoadout; utility: HaulerUtilityId | null }
  | { kind: 'item'; model: HangarItemModel; identity: Rgb };

interface HangarStageEvents {
  /** The player clicked a module (or empty space, `null`). */
  select(slot: LoadoutSlot | null): void;
  hover(slot: LoadoutSlot | null): void;
  /** The first picture is up. */
  ready(): void;
  /** Every module seated after a reassembly. */
  seated(): void;
}

interface Renderer {
  setLook(look: HangarLook): void;
  setStage(set: StageSet): void;
  setParts(parts: readonly StagePart[], whole: OcclusionGrid): void;
  draw(frame: HangarFrame, dpr: number, spacing: number): void;
}

interface GlStage {
  readonly gl: WebGL2RenderingContext;
  /** Not everything is on the GPU yet. */
  readonly fresh: boolean;
  readonly renderer: GlHangarRenderer;
}

/**
 * The WebGL2 stage of the last visit, its programs, parts and grids still on the GPU: building them
 * again froze every visit. While the hangar is shut it keeps only the canvas's one flat picture.
 */
let resting: GlStage | null = null;

/** The stage of the last visit in place of `canvas`, or a new one there; null without WebGL2. */
function glStage(canvas: HTMLCanvasElement): GlStage | null {
  const known = resting;
  resting = null;
  if (known && !known.gl.isContextLost()) {
    const { canvas: kept } = known.gl;
    (kept as HTMLCanvasElement).className = canvas.className;
    canvas.replaceWith(kept as HTMLCanvasElement);
    return known;
  }
  const gl = canvas.getContext('webgl2', {
    // The renderer has samples and a depth of its own.
    antialias: false,
    alpha: true,
    powerPreference: 'high-performance',
    premultipliedAlpha: true,
    depth: false,
  });
  return gl && { gl, fresh: true, renderer: new GlHangarRenderer(gl, HANGAR_LOOK) };
}

/**
 * How long one frame may go on fitting out the stage behind its closed doors: this share of the frame
 * before it, within these ends. Short slices of a page that is slow anyway would only be a long wait.
 */
const FIT_SLICE = { share: 0.4, leastMs: 8, mostMs: 40 } as const;
/** Pieces put on the GPU in one frame. */
const FIT_PIECES = 2;
/** Side of the picture each piece is first drawn in: enough to put it on the GPU, and no more. */
const REHEARSAL_PX = 64;

function sameSubject(a: HangarSubject, b: HangarSubject): boolean {
  if (a.kind === 'item' || b.kind === 'item') {
    return (
      a.kind === 'item' && b.kind === 'item' && a.model === b.model && a.identity === b.identity
    );
  }
  return a.kitId === b.kitId && a.utility === b.utility && sameLoadout(a.loadout, b.loadout);
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function cssColor(color: Readonly<Rgb>, alpha = 1): string {
  return `rgba(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)},${alpha})`;
}

/** The HUD's own face, so the stage's plates and the panels are one hand. */
const DISPLAY_FONT = '"Chakra Petch", system-ui, sans-serif';
/**
 * A wheel's notch in pixels, a line of one that counts in lines, how much closer a notch brings the
 * camera, and how much more a trackpad's pinch, sent as small turns with Ctrl held, counts for.
 */
const WHEEL = { notch: 100, line: 34, step: 0.24, pinch: 5 } as const;
/** A drag shorter than this many pixels is a click. */
const CLICK_SLOP = 6;
/** Each drive lights on its own note, semitones from the stock one. */
const BURN_NOTE: Readonly<Record<string, number>> = { 'engine-torch': -5, 'engine-vane': 5 };
/** The bay's room tone under the hangar, as a loop level. */
const HUM_LEVEL = 0.1;
const HUM_RETRY_MS = 500;
/** Callout plates: text sizes, spacing, and how firmly one keeps its side of its part. */
const TAG = {
  large: { label: 11, name: 16, height: 46, pad: 13 },
  /** On a phone's open ship. */
  short: { label: 10, name: 12, height: 35, pad: 8 },
  gap: 10,
  inset: 6,
  keep: 0.45,
  easeMs: 90,
  /** Room the camera leaves round the open ship for the plates. */
  margin: { x: 46, y: 34 },
} as const;
/** A plate over another module costs this much more than one over the hull. */
const OVER_ANOTHER = 4;
/** The page's accents, as the callouts use them. */
const LIT: Rgb = [0.37, 0.92, 0.83];
const QUIET: Rgb = [0.72, 0.79, 0.88];
/** Frame intervals watched before the stage gives up pixels for smoothness, and the pace it holds. */
const PACE = {
  window: 24,
  /** A slow machine is judged by the clock instead, once this many ms and frames have passed. */
  windowMs: 1500,
  fewest: 4,
  slowMs: 30,
  /** A frame this quick leaves room to draw a plain screen at twice its pixels. */
  fastMs: 20,
  step: 0.82,
  /** Slower than this, a move is drawn at `briskShare` density so it reads as motion; the still ship is not. */
  crawlMs: 70,
  briskShare: 0.55,
  /** The most one frame may advance the stage's clock. */
  stepMs: 140,
} as const;

/**
 * The stage's size in pixels: the most it draws, and the least it is eased down
 * to. A phone's short stage stays sharp at a share of a desktop's cost.
 */
const PIXELS = { most: 5_200_000, least: 1_000_000, density: 3, fine: 2 } as const;

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Stand {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
  readonly box: Rect;
}

/** A place a plate could take. */
interface Spot {
  readonly stand: Stand;
  readonly side: string;
  readonly x: number;
  readonly y: number;
}

interface Tag {
  readonly slot: LoadoutSlot;
  /** Centre and bounds on screen of each part the module shows; the nearest one first. */
  readonly stands: Stand[];
  /** The one its plate stands by. */
  at: Stand;
  readonly lit: boolean;
  readonly name: string;
  readonly label: string;
  readonly look: (typeof TAG)['large' | 'short'];
  /** 0..1, up from nothing once its part has settled. */
  readonly shown: number;
  plate: Rect;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function contains(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** The area two rects share, `apart` pixels of air counting as touching. */
function overlap(a: Rect, b: Rect, apart: number): number {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + apart;
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + apart;
  return Math.max(0, across) * Math.max(0, down);
}

interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** What a part covers on screen, and the mount it belongs to. */
interface Body {
  readonly slot: LoadoutSlot | null;
  readonly outline: readonly ScreenPoint[];
}

/** Twice the signed area of a turn a → b → c on screen: positive for one side of a → b. */
function turnOf(a: ScreenPoint, b: ScreenPoint, c: ScreenPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** The convex outline of some points, turning one way. */
function outlineOf(points: ScreenPoint[]): ScreenPoint[] {
  const sorted = points.toSorted((a, b) => a.x - b.x || a.y - b.y);
  const half = (from: readonly ScreenPoint[]): ScreenPoint[] => {
    const edge: ScreenPoint[] = [];
    for (const point of from) {
      while (
        edge.length > 1 &&
        turnOf(edge.at(-2) as ScreenPoint, edge.at(-1) as ScreenPoint, point) <= 0
      ) {
        edge.pop();
      }
      edge.push(point);
    }
    return edge.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

/** The share of a plate that lies over an outline, judged at a grid of points on it. */
function covered(plate: Rect, outline: readonly ScreenPoint[]): number {
  let inside = 0;
  for (let k = 0; k < 15; k++) {
    const at = {
      x: plate.x + (plate.width * (k % 5)) / 4,
      y: plate.y + (plate.height * Math.floor(k / 5)) / 2,
    };
    if (outline.every((a, i) => turnOf(a, outline[(i + 1) % outline.length] ?? a, at) >= 0)) {
      inside++;
    }
  }
  return inside / 15;
}

/**
 * A part's bounds and outline on screen, or null while any of it is behind the
 * camera or it is folded away.
 */
function onScreen(
  view: StageView,
  model: Float32Array,
  part: StagePart
): { box: Rect; outline: readonly ScreenPoint[] } | null {
  const points: ScreenPoint[] = [];
  const p = { x: 0, y: 0, depth: 0 };
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const corner of part.corners) {
    if (!projectModelPoint(view, model, ...corner, p)) {
      return null;
    }
    left = Math.min(left, p.x);
    right = Math.max(right, p.x);
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y);
    points.push({ x: p.x, y: p.y });
  }
  if (right - left < 4) {
    return null;
  }
  return {
    box: { x: left, y: top, width: right - left, height: bottom - top },
    outline: outlineOf(points),
  };
}

function gridOf(subject: HangarSubject) {
  return subject.kind === 'ship' ? gridMetres(subject.kitId) : { metres: 1, spacing: 1 / 3 };
}

function turntableOf(subject: HangarSubject): ReturnType<typeof stageTurntable> {
  return stageTurntable(
    subject.kind === 'ship' ? subject.kitId : 'item',
    STAGE_FLOOR_Z,
    gridOf(subject)
  );
}

function modelOf(subject: HangarSubject): HangarModel {
  return subject.kind === 'ship'
    ? buildHangarModel(subject.kitId, subject.loadout, subject.utility)
    : buildItemModel(subject.model);
}

export class HangarStageController {
  private readonly stage = new HangarStage(reducedMotion);
  private readonly renderer: Renderer;
  private readonly gl: GlStage | null;
  private readonly overlay: CanvasRenderingContext2D;
  private readonly scope = new AbortController();
  private frameHandle = 0;
  private subject: HangarSubject | null = null;
  /** What is left to fit out before the doors part; each step says if this frame may go on to the next. */
  private fitting: Iterator<boolean, void> | null = null;
  /** What is left to make of the open mount's modules, a step a frame, so fitting one holds nothing up. */
  private warming: Iterator<void, void> | null = null;
  /** What the page last asked for: a stage still being fitted out catches up with it. */
  private readonly asked: {
    exploded: boolean;
    slot: LoadoutSlot | null;
    compared: ShipModuleId | null;
  } = { exploded: false, slot: null, compared: null };
  private dragging: { x: number; y: number; moved: number } | null = null;
  /** Every finger or button down on the stage; two of them pinch. */
  private readonly fingers = new Map<number, ScreenPoint>();
  private pointer: { x: number; y: number } | null = null;
  private lastFrame: HangarFrame | null = null;
  private grid = { metres: 5, spacing: 1 / 3 };
  private hum: LoopVoice | null = null;
  private humTriedAt = -Infinity;
  private model: HangarModel | null = null;
  private uploaded: readonly StagePart[] | null = null;
  private clear: Rect | null = null;
  /** Where each callout stands, from its part. */
  private readonly plates = new Map<LoadoutSlot, { side: string; x: number; y: number }>();
  private shown = false;
  private lastFrameAt = 0;
  /**
   * The stage's own clock, ms. It follows the page's, but one frame moves it
   * by at most `PACE.stepMs`, so on a machine that draws a few frames a second
   * a module still flies in rather than jumping to its seat.
   */
  private stageTime = 0;
  private shut = false;
  private readonly paces: number[] = [];
  private paceFrom = 0;
  private crawling = false;
  /** Share of the full density drawn, eased down on a machine that cannot hold the pace. */
  private share = 1;
  /** Whether a plain screen's stage is drawn at `PIXELS.fine`: once, if the machine is quick enough. */
  private fine: 'untried' | 'on' | 'off' = 'untried';
  readonly backend: 'webgl2' | 'canvas';

  constructor(
    private readonly host: HTMLElement,
    stageCanvas: HTMLCanvasElement,
    labelCanvas: HTMLCanvasElement,
    private readonly events: HangarStageEvents
  ) {
    const overlay = labelCanvas.getContext('2d');
    if (!overlay) {
      throw new Error('Hangar labels need a 2D canvas');
    }
    this.overlay = overlay;
    this.gl = glStage(stageCanvas);
    if (this.gl) {
      this.renderer = this.gl.renderer;
      this.backend = 'webgl2';
    } else {
      const ctx = stageCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('Hangar stage needs WebGL2 or a 2D canvas');
      }
      this.renderer = new CanvasHangarRenderer(ctx, HANGAR_LOOK);
      this.backend = 'canvas';
    }
    const signal = this.scope.signal;
    host.addEventListener('pointerdown', (event) => this.pointerDown(event), { signal });
    host.addEventListener('pointermove', (event) => this.pointerMove(event), { signal });
    host.addEventListener('pointerup', (event) => this.pointerUp(event), { signal });
    host.addEventListener('pointercancel', (event) => this.pointerGone(event), { signal });
    host.addEventListener('wheel', (event) => this.wheel(event), { signal, passive: false });
    host.addEventListener(
      'pointerleave',
      () => {
        this.pointer = null;
        this.setHovered(null);
      },
      { signal }
    );
    host.style.cursor = 'grab';
    this.frameHandle = requestAnimationFrame((now) => this.frame(now));
  }

  /** The bay doors are closing on the stage for good: it stands as last drawn, and rests behind them. */
  shutDoors(): void {
    this.shut = true;
  }

  /** Show the ship (popping swapped modules in) or an inventory item. */
  show(subject: HangarSubject): void {
    const previous = this.subject;
    if (previous && sameSubject(previous, subject)) {
      return;
    }
    this.subject = subject;
    if (this.shown) {
      this.present(subject, previous);
    } else {
      this.fitting = this.fitOut(subject);
    }
  }

  private present(subject: HangarSubject, previous: HangarSubject | null): void {
    const now = this.stageTime;
    this.model = modelOf(subject);
    if (
      subject.kind === 'item' ||
      previous?.kind !== 'ship' ||
      previous.kitId !== subject.kitId ||
      previous.utility !== subject.utility
    ) {
      this.enter(previous === null);
    }
    const look = this.dress(subject);
    this.stage.identity = look.identity;
    this.stage.glow = look.glow;
    if (this.stage.setModel(this.model, now)) {
      playCue('hangar-swap');
    }
  }

  /** Put up the turntable and bay a subject stands in, in its light. */
  private dress(subject: HangarSubject): HangarLook {
    this.grid = gridOf(subject);
    this.renderer.setStage({ ...turntableOf(subject), bay: stageBay(STAGE_FLOOR_Z) });
    const look =
      subject.kind === 'ship' ? HANGAR_LOOK : { ...HANGAR_LOOK, identity: subject.identity };
    this.renderer.setLook(look);
    return look;
  }

  /**
   * Fit out the stage a piece at a time. Each piece is drawn once behind the closed doors, which
   * puts it on the GPU: all of them in the first picture froze the page for more than a second.
   */
  private *fitOut(subject: HangarSubject): Generator<boolean, void> {
    // The first frame has the page's own layout to do.
    yield false;
    const model = modelOf(subject);
    yield true;
    const shading = workOutGrid(model.shading);
    while (!shading.next().done) {
      yield true;
    }
    // Both are kept once built, so `dress` finds them ready.
    turntableOf(subject);
    yield true;
    const raising = raiseBay(STAGE_FLOOR_Z);
    while (!raising.next().done) {
      yield true;
    }
    while (this.gl && !programsLinked(this.gl.gl)) {
      yield false;
    }
    this.dress(subject);
    yield true;
    if (!this.gl) {
      // The Canvas 2D twin has nothing to put on the GPU.
      return;
    }
    const { gl, fresh, renderer } = this.gl;
    const { spacing } = this.grid;
    const rehearsal = new HangarStage(() => true);
    rehearsal.setModel(model, 0);
    const small = rehearsal.frame(0, REHEARSAL_PX, REHEARSAL_PX);
    // What the last visit left on the GPU needs no rehearsal.
    const pieces = rehearsal.parts.filter((part) => fresh || !renderer.holds(part));
    if (fresh) {
      // The first of each pass has its shader to build, so each has a frame of its own: on the bare
      // stage, and with one piece on it.
      for (const first of [[], pieces.splice(0, 1)]) {
        renderer.rehearse(first, model.whole);
        for (const _ of renderer.passes(small, 1, spacing)) {
          yield* caughtUp(gl);
        }
        yield* caughtUp(gl);
      }
    }
    while (pieces.length > 0) {
      renderer.rehearse(pieces.splice(0, FIT_PIECES), model.whole);
      renderer.draw(small, 1, spacing);
      yield* caughtUp(gl);
    }
    renderer.setParts(rehearsal.parts, model.whole);
    // The full-size pictures are made here too, and not as the doors part.
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    renderer.draw(rehearsal.frame(0, width, height), this.density(width, height, 0), spacing);
    yield* caughtUp(gl);
  }

  /** One frame's worth of fitting out; the last one brings the subject on. */
  private fit(subject: HangarSubject, frameMs: number): void {
    const { share, leastMs, mostMs } = FIT_SLICE;
    const end = performance.now() + Math.min(mostMs, Math.max(leastMs, frameMs * share));
    let step = this.fitting?.next();
    while (step?.value === true && performance.now() < end) {
      step = this.fitting?.next();
    }
    if (step?.done === false) {
      return;
    }
    this.fitting = null;
    this.present(subject, null);
    this.setExploded(this.asked.exploded);
    this.select(this.asked.slot);
    this.compare(this.asked.compared);
  }

  /** Bring a different subject onto the stage; the hangar opening gets the full shot. */
  private enter(opening: boolean): void {
    this.stage.clear();
    this.stage.arrive(opening ? 1 : 0.4);
  }

  setExploded(exploded: boolean): void {
    this.asked.exploded = exploded;
    if (!this.fitting) {
      this.stage.setExploded(exploded, this.stageTime);
    }
  }

  /** The selected module: lit, lifted, turned toward the camera and framed. */
  select(slot: LoadoutSlot | null): void {
    this.asked.slot = slot;
    if (!this.fitting) {
      this.stage.select(slot);
      this.warming = this.warmUp();
    }
  }

  /** Hold a module up on its mount to compare it with what is fitted, or null to put that back. */
  compare(id: ShipModuleId | null): void {
    this.asked.compared = id;
    if (this.fitting) {
      return;
    }
    const { subject } = this;
    const held =
      subject?.kind === 'ship' && id !== null
        ? buildHangarModel(subject.kitId, withModule(subject.loadout, id), subject.utility)
        : null;
    this.stage.compare(held);
    this.warming = this.warmUp();
  }

  /**
   * Build the ship with each module of the open mount, and its shadow: the one held up at once, the
   * rest while nothing moves, as building a part takes a frame of its own.
   */
  private *warmUp(): Generator<void, void> {
    const { subject } = this;
    const { slot, compared } = this.asked;
    if (subject?.kind !== 'ship' || slot === null) {
      return;
    }
    if (compared !== null) {
      yield* this.make(subject, compared);
    }
    for (const { id } of modulesForSlot(slot)) {
      while (!this.stage.atRest(this.stageTime)) {
        yield;
      }
      yield* this.make(subject, id);
    }
  }

  /** The ship with one module changed, and its shadow. */
  private *make(
    { kitId, loadout, utility }: Extract<HangarSubject, { kind: 'ship' }>,
    id: ShipModuleId
  ): Generator<void, void> {
    const { shading } = buildHangarModel(kitId, withModule(loadout, id), utility);
    yield;
    yield* workOutGrid(shading);
  }

  /** Light a module from outside the stage (its row in the list under the pointer). */
  preview(slot: LoadoutSlot | null): void {
    this.stage.hoverSlot = slot;
  }

  /** Frame the model inside the part of the stage the panels leave clear (CSS pixels). */
  setFocus(rect: Rect | null): void {
    this.clear = rect;
  }

  /**
   * Where the camera frames the model: the clear rect, less a margin for the
   * callouts while the whole ship is open.
   */
  private frameRect(clear: Rect): Rect {
    if (!this.stage.exploded || this.stage.selectedSlot !== null || clear.width < 560) {
      return clear;
    }
    const { x, y } = TAG.margin;
    return {
      x: clear.x + x,
      y: clear.y + y,
      width: Math.max(1, clear.width - x * 2),
      height: Math.max(1, clear.height - y * 2),
    };
  }

  /** Turn the model by a keyboard or button nudge. */
  turn(radians: number): void {
    this.stage.turn(radians / 0.009, 0, this.stageTime);
  }

  private local(event: MouseEvent): ScreenPoint {
    const rect = this.host.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private pointerDown(event: PointerEvent): void {
    this.fingers.set(event.pointerId, this.local(event));
    this.host.setPointerCapture?.(event.pointerId);
    // A second finger pinches: the drag is over, and lifting it is no tap.
    this.dragging = this.fingers.size > 1 ? null : { x: event.clientX, y: event.clientY, moved: 0 };
  }

  /** Bring the camera `factor` times closer to, or back from, a point on the stage. */
  private zoomAt(factor: number, at: ScreenPoint): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    const clear = this.stage.focus ?? { x: 0, y: 0, width, height };
    this.setHovered(null);
    this.stage.zoom(
      factor,
      at.x - clear.x - clear.width / 2,
      clear.y + clear.height / 2 - at.y,
      height
    );
  }

  /** A step closer or back by key or button, about the middle of the view. */
  zoom(factor: number): void {
    const { x, y, width, height } = this.stage.focus ?? {
      x: 0,
      y: 0,
      width: this.host.clientWidth,
      height: this.host.clientHeight,
    };
    this.zoomAt(factor, { x: x + width / 2, y: y + height / 2 });
  }

  private wheel(event: WheelEvent): void {
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL.line : 1);
    // One notch of a mouse wheel is one step, however far its driver says it went.
    const turned = clamp(pixels * (event.ctrlKey ? WHEEL.pinch : 1), -WHEEL.notch, WHEEL.notch);
    this.zoomAt(Math.exp((-turned / WHEEL.notch) * WHEEL.step), this.local(event));
  }

  /** Two fingers: how far apart they are sets how close the camera is, and where they meet is held. */
  private pinch(event: PointerEvent): void {
    const other = [...this.fingers].find(([id]) => id !== event.pointerId)?.[1];
    const was = this.fingers.get(event.pointerId);
    if (!(other && was)) {
      return;
    }
    const now = this.local(event);
    const apart = (from: ScreenPoint) =>
      Math.max(12, Math.hypot(from.x - other.x, from.y - other.y));
    this.zoomAt(apart(now) / apart(was), { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
    this.fingers.set(event.pointerId, now);
  }

  private pointerMove(event: PointerEvent): void {
    if (this.fingers.size > 1) {
      this.pinch(event);
      return;
    }
    this.pointer = this.local(event);
    const drag = this.dragging;
    if (!drag) {
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.moved > CLICK_SLOP) {
      this.host.style.cursor = 'grabbing';
      this.setHovered(null);
      this.stage.turn(dx, dy, this.stageTime);
    }
  }

  private pointerGone(event: PointerEvent): void {
    this.fingers.delete(event.pointerId);
    this.dragging = null;
    this.host.style.cursor = this.stage.hovered === null ? 'grab' : 'pointer';
  }

  private pointerUp(event: PointerEvent): void {
    const drag = this.dragging;
    this.pointerGone(event);
    this.host.releasePointerCapture?.(event.pointerId);
    if (!drag || drag.moved > CLICK_SLOP || this.subject?.kind !== 'ship') {
      return;
    }
    const at = this.local(event);
    this.events.select(this.slotAt(at.x, at.y));
  }

  /** The module slot under a point on the stage, or null over the hull or empty space. */
  private slotAt(x: number, y: number): LoadoutSlot | null {
    const index = this.pick(x, y);
    return mountOf(index === null ? undefined : this.stage.parts[index]);
  }

  private pick(x: number, y: number): number | null {
    const frame = this.lastFrame;
    return frame ? pickPart(this.stage.parts, frame.poses, frame.view, x, y) : null;
  }

  private setHovered(index: number | null): void {
    if (this.stage.hovered === index) {
      return;
    }
    const before = this.stage.hovered === null ? null : this.stage.parts[this.stage.hovered]?.slot;
    this.stage.hovered = index;
    const slot = mountOf(index === null ? undefined : this.stage.parts[index]);
    if (!this.dragging) {
      this.host.style.cursor = slot === null ? 'grab' : 'pointer';
    }
    if (slot !== null && slot !== before) {
      playCue('ui-hover');
    }
    this.events.hover(slot);
  }

  private voice(event: StageEvent): void {
    const cues: Readonly<Record<StageEvent['kind'], CueId | null>> = {
      open: 'hangar-explode',
      unlatch: 'hangar-unlatch',
      dock: 'hangar-dock',
      servo: 'hangar-seat',
      ignite: 'hangar-ignite',
      // The modules before the last seat in the hush it lands in.
      seat: event.kind === 'seat' && event.last ? 'hangar-lock' : null,
    };
    const cue = cues[event.kind];
    if (cue) {
      playCue(
        cue,
        event.kind === 'unlatch'
          ? { semitones: -event.order * 0.7 }
          : event.kind === 'ignite'
            ? { semitones: BURN_NOTE[event.engine ?? ''] ?? 0 }
            : undefined
      );
    }
    if (event.kind === 'servo') {
      // The room holds its breath for the weight about to land.
      this.hum?.set(HUM_LEVEL * 0.08, 1, 400, 0.05);
    }
    if (event.kind === 'open' || (event.kind === 'seat' && event.last)) {
      this.hum?.set(HUM_LEVEL, 1, 9000, 0.9);
    }
    if (event.kind === 'seat' && event.last) {
      this.events.seated();
    }
  }

  /** Keep the bay's room tone running while the hangar is open (it may be loading or muted). */
  private keepHum(now: number): void {
    if (this.hum?.alive === true) {
      return;
    }
    if (now - this.humTriedAt < HUM_RETRY_MS) {
      return;
    }
    this.humTriedAt = now;
    this.hum = soundEngine.startLoop('hangar-hum');
    this.hum?.set(HUM_LEVEL, 1, 9000, 0.6);
  }

  private frame(page: number): void {
    this.frameHandle = requestAnimationFrame((next) => this.frame(next));
    this.keepHum(page);
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    if (this.fitting && this.subject) {
      this.fit(this.subject, page - this.lastFrameAt);
      this.lastFrameAt = page;
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const took = Math.max(0, page - this.lastFrameAt);
    const step = Math.min(PACE.stepMs, took);
    const now = this.stageTime + step;
    this.stageTime = now;
    if (this.shut) {
      return;
    }
    this.keepPace(page);
    if (this.pointer && !this.dragging && this.subject?.kind === 'ship') {
      const index = this.pick(this.pointer.x, this.pointer.y);
      const part = index === null ? undefined : this.stage.parts[index];
      this.setHovered(part && part.travel > 0 ? index : null);
    }
    const clear = this.clear ?? { x: 0, y: 0, width, height };
    this.stage.focus = this.frameRect(clear);
    const frame = this.stage.frame(now, width, height);
    this.lastFrame = frame;
    for (const event of this.stage.drain(now, took > 0 ? step / took : 1)) {
      this.voice(event);
    }
    if (this.model && this.uploaded !== this.stage.parts) {
      this.uploaded = this.stage.parts;
      this.renderer.setParts(this.stage.parts, this.model.whole);
    }
    this.renderer.draw(frame, this.density(width, height, now), this.grid.spacing);
    if (this.warming?.next().done === true) {
      this.warming = null;
    }
    this.drawLabels(frame, clear, width, height, dpr, step);
    if (!this.shown && this.model) {
      this.shown = true;
      this.events.ready();
    }
    // What a recording waits on, so it never shoots a half-finished move.
    const motion = this.stage.atRest(now) ? 'still' : 'moving';
    if (this.host.dataset['motion'] !== motion) {
      this.host.dataset['motion'] = motion;
    }
  }

  /** Device pixels per CSS pixel this frame. */
  private density(width: number, height: number, now: number): number {
    const holding = (pixels: number) => Math.max(1, Math.sqrt(pixels / (width * height)));
    const screen = window.devicePixelRatio || 1;
    const device = this.fine === 'on' ? Math.max(screen, PIXELS.fine) : screen;
    const full = Math.min(device, PIXELS.density, holding(PIXELS.most));
    const least = Math.min(full, holding(PIXELS.least));
    const density = Math.max(least, full * this.share);
    return this.crawling && this.stage.moving(now) ? least * PACE.briskShare : density;
  }

  /**
   * Trade pixels for smoothness: when the middle frame of the last window is
   * slow the WebGL stage draws fewer device pixels, never under `PIXELS.least`
   * except while parts move on a machine that would otherwise show the move as
   * two or three stills. A quick machine on a plain screen goes the other way and
   * draws it finer, so thin tubes and edges hold together. The Canvas twin holds
   * its own pixel budget.
   */
  private keepPace(now: number): void {
    const took = now - this.lastFrameAt;
    this.lastFrameAt = now;
    if (this.backend !== 'webgl2' || this.stage.moving(this.stageTime)) {
      return;
    }
    this.paces.push(took);
    const count = this.paces.length;
    if (count < PACE.window && (count < PACE.fewest || now - this.paceFrom < PACE.windowMs)) {
      return;
    }
    this.paces.sort((a, b) => a - b);
    const median = this.paces[count >> 1] as number;
    if (median > PACE.slowMs) {
      if (this.fine === 'on') {
        this.fine = 'off';
      } else {
        this.share *= PACE.step;
      }
    } else if (median < PACE.fastMs && this.fine === 'untried' && this.share === 1) {
      this.fine = 'on';
    }
    this.crawling = median > PACE.crawlMs;
    this.paces.length = 0;
    this.paceFrom = now;
  }

  private drawLabels(
    frame: HangarFrame,
    clear: Rect,
    width: number,
    height: number,
    dpr: number,
    step: number
  ): void {
    const ctx = this.overlay;
    const canvas = ctx.canvas;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (this.subject?.kind !== 'ship') {
      return;
    }
    const { tags, bodies } = this.tags(frame, clear);
    for (const slot of this.plates.keys()) {
      if (!tags.some((tag) => tag.slot === slot)) {
        this.plates.delete(slot);
      }
    }
    this.placeTags(tags, bodies, clear, step);
    for (const tag of tags) {
      ctx.globalAlpha = tag.shown;
      this.drawTag(tag);
    }
    ctx.globalAlpha = 1;
  }

  /**
   * One tag per module: all of them while
   * the whole ship is open, else only the one under the pointer. The screen names
   * the selected module over the stage, so nothing stands on it here.
   */
  private tags(
    { view, poses }: HangarFrame,
    clear: Rect
  ): { tags: Tag[]; bodies: readonly Body[] } {
    const { exploded, selectedSlot, hovered, hoverSlot, parts } = this.stage;
    const hoveredSlot = mountOf(hovered === null ? undefined : parts[hovered]);
    const tags = new Map<LoadoutSlot, Tag>();
    const bodies: Body[] = [];
    const p = { x: 0, y: 0, depth: 0 };
    const small = clear.width < 560;
    for (const [index, part] of parts.entries()) {
      const pose = poses[index];
      if (!pose || part.slot === 'traffic') {
        continue;
      }
      const seen = onScreen(view, pose.model, part);
      const slot = mountOf(part);
      if (seen) {
        bodies.push({ slot, outline: seen.outline });
      }
      if (slot === null || slot === selectedSlot || part.moduleId === null || !seen) {
        continue;
      }
      const lit = hoveredSlot === slot || hoverSlot === slot;
      const shown = this.stage.settled(index, this.stageTime);
      if (
        shown === 0 ||
        ((!exploded || selectedSlot !== null) && !lit) ||
        !projectModelPoint(view, pose.model, ...part.anchor, p) ||
        !contains(clear, p.x, p.y)
      ) {
        continue;
      }
      const stand = { x: p.x, y: p.y, depth: p.depth, box: seen.box };
      const known = tags.get(slot);
      if (known) {
        known.stands.push(stand);
        known.stands.sort((a, b) => a.depth - b.depth);
        known.at = known.stands[0] ?? stand;
        continue;
      }
      const count = parts.filter((other) => other.moduleId === part.moduleId).length;
      tags.set(slot, {
        slot,
        stands: [stand],
        at: stand,
        lit,
        // One plate speaks for every part of its module.
        name: `${shipModule(part.moduleId).name}${count > 1 ? ` ×${count}` : ''}`,
        label: SLOT_LABEL[slot].toUpperCase(),
        look: small ? TAG.short : TAG.large,
        shown,
        plate: seen.box,
      });
    }
    return { tags: [...tags.values()], bodies };
  }

  /**
   * Stand each plate against a part of its own, on whichever side covers the least
   * of the ship and of the other plates. A plate keeps its side until another
   * is clearly better, and eases to a new place rather than jumping there.
   */
  private placeTags(tags: Tag[], bodies: readonly Body[], clear: Rect, step: number): void {
    const ctx = this.overlay;
    const placed: Rect[] = [];
    tags.sort((a, b) => a.at.y - b.at.y);
    for (const tag of tags) {
      const { look, at: home } = tag;
      ctx.font = `700 ${look.label}px ${DISPLAY_FONT}`;
      const labelWidth = ctx.measureText(tag.label).width;
      ctx.font = `650 ${look.name}px ${DISPLAY_FONT}`;
      const width = Math.ceil(Math.max(labelWidth, ctx.measureText(tag.name).width)) + look.pad * 2;
      const { height } = look;
      const known = this.plates.get(tag.slot);
      const spots: Spot[] = [];
      for (const [n, stand] of tag.stands.entries()) {
        const { box } = stand;
        const [midX, midY] = [box.x + box.width / 2, box.y + box.height / 2];
        for (const [k, shift] of [0, -0.5, 0.5].entries()) {
          const x = midX - width / 2 + shift * box.width;
          const y = midY - height / 2 + shift * box.height;
          spots.push(
            { stand, side: `${n}over${k}`, x, y: box.y - TAG.gap - height },
            { stand, side: `${n}under${k}`, x, y: box.y + box.height + TAG.gap },
            { stand, side: `${n}left${k}`, x: box.x - TAG.gap - width, y },
            { stand, side: `${n}right${k}`, x: box.x + box.width + TAG.gap, y }
          );
        }
      }
      let best: Spot | null = null;
      let least = Infinity;
      for (const [rank, spot] of spots.entries()) {
        const x = clamp(spot.x, clear.x + TAG.inset, clear.x + clear.width - TAG.inset - width);
        const y = clamp(spot.y, clear.y + TAG.inset, clear.y + clear.height - TAG.inset - height);
        const plate = { x, y, width, height };
        const area = width * height;
        const cost =
          bodies.reduce(
            (sum, { slot, outline }) =>
              sum +
              covered(plate, outline) * (slot === null || slot === tag.slot ? 1 : OVER_ANOTHER),
            0
          ) +
          (placed.reduce((sum, other) => sum + overlap(plate, other, TAG.gap), 0) / area) * 8 +
          (Math.hypot(x + width / 2 - spot.stand.x, y + height / 2 - spot.stand.y) / width) * 0.35 +
          rank * 0.01 -
          (known?.side === spot.side ? TAG.keep : 0);
        if (cost < least) {
          least = cost;
          best = { stand: spot.stand, side: spot.side, x, y };
        }
      }
      if (!best) {
        continue;
      }
      // Held relative to the part, so a plate rides with it and only a change of side slides.
      const goal = { x: best.x - home.x, y: best.y - home.y };
      const ease = known && !reducedMotion() ? 1 - Math.exp(-step / TAG.easeMs) : 1;
      const from = known ?? goal;
      const at = {
        side: best.side,
        x: from.x + (goal.x - from.x) * ease,
        y: from.y + (goal.y - from.y) * ease,
      };
      this.plates.set(tag.slot, at);
      tag.plate = { x: home.x + at.x, y: home.y + at.y, width, height };
      tag.at = best.stand;
      placed.push({ x: best.x, y: best.y, width, height });
    }
  }

  /** A dark plate with a lit edge, and a short leader to the part it names. */
  private drawTag({ at: { x, y }, lit, name, label, look, plate }: Tag): void {
    const ctx = this.overlay;
    const color = lit ? LIT : QUIET;
    this.drawLeader(x, y, plate, lit, color);
    // The panels' own cut: a bevelled corner and a lit rim.
    const cut = 7;
    ctx.beginPath();
    ctx.moveTo(plate.x + cut, plate.y);
    ctx.lineTo(plate.x + plate.width, plate.y);
    ctx.lineTo(plate.x + plate.width, plate.y + plate.height - cut);
    ctx.lineTo(plate.x + plate.width - cut, plate.y + plate.height);
    ctx.lineTo(plate.x, plate.y + plate.height);
    ctx.lineTo(plate.x, plate.y + cut);
    ctx.closePath();
    ctx.fillStyle = lit ? 'rgba(8,30,38,0.95)' : 'rgba(8,14,28,0.92)';
    ctx.fill();
    ctx.strokeStyle = cssColor(color, lit ? 0.95 : 0.5);
    ctx.lineWidth = lit ? 1.5 : 1;
    ctx.stroke();
    ctx.fillStyle = cssColor(color);
    ctx.fillRect(plate.x, plate.y + cut, 3, plate.height - cut);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const textX = plate.x + look.pad;
    ctx.font = `700 ${look.label}px ${DISPLAY_FONT}`;
    ctx.fillStyle = cssColor(color);
    ctx.fillText(label, textX, plate.y + look.height * 0.3);
    ctx.font = `650 ${look.name}px ${DISPLAY_FONT}`;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(name, textX, plate.y + look.height * 0.68);
  }

  /** The line from a plate to the dot on its part, dark-edged so it reads over any paint. */
  private drawLeader(x: number, y: number, plate: Rect, lit: boolean, color: Rgb): void {
    const ctx = this.overlay;
    const joinX = clamp(x, plate.x + 8, plate.x + plate.width - 8);
    const joinY = clamp(y, plate.y, plate.y + plate.height);
    for (const [ink, wide] of [
      ['rgba(2,6,16,0.75)', lit ? 5 : 4],
      [cssColor(color, 0.95), lit ? 2 : 1.5],
    ] as const) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = wide;
      ctx.beginPath();
      ctx.moveTo(joinX, joinY);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    for (const [ink, radius] of [
      ['rgba(2,6,16,0.85)', lit ? 7 : 6],
      [cssColor(color), lit ? 4.5 : 3.5],
    ] as const) {
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.frameHandle);
    this.scope.abort();
    this.hum?.stop(0.6);
    this.hum = null;
    if (this.gl && !this.gl.gl.isContextLost()) {
      resting = { ...this.gl, fresh: this.gl.fresh && this.fitting !== null };
      this.gl.renderer.rest();
    }
  }
}
