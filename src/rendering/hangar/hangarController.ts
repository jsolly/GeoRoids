/**
 * Mounts the hangar stage in a DOM host: picks the WebGL2 renderer or its
 * Canvas 2D twin, turns the model under a drag, lifts the module under the
 * pointer (a hand cursor on parts, the grab cursor off them), selects one on
 * a click, voices the refit (feel.md, "Hangar exploded view"), and paints the
 * callouts on a transparent 2D layer above the stage (art canon, "HUD layer":
 * text never goes through the GL canvas). Callouts stand in rows the camera
 * keeps clear of the model, so a name never covers what it names.
 */

import { type LoadoutSlot, type ShipLoadout, shipModule } from '../../../shared/loadout';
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
  STAGE_FLOOR_Z,
  type StagePart,
} from './hangarModel';
import {
  type HangarFrame,
  HangarStage,
  pickPart,
  projectModelPoint,
  type StageEvent,
} from './hangarStage';
import type { OcclusionGrid } from './hero/occlusion';
import { stageBay, stagePedestal } from './hero/stageSet';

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
  /** Every module seated after a reassembly. */
  seated(): void;
}

interface Renderer {
  setLook(look: HangarLook): void;
  setStage(set: StageSet): void;
  setParts(parts: readonly StagePart[], whole: OcclusionGrid): void;
  draw(frame: HangarFrame, dpr: number, spacing: number): void;
  dispose?(): void;
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function cssColor(color: Readonly<Rgb>, alpha = 1): string {
  return `rgba(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)},${alpha})`;
}

/** The HUD's own face, so the stage's plates and the panels are one hand. */
const DISPLAY_FONT = '"Chakra Petch", system-ui, sans-serif';
/** A drag shorter than this many pixels is a click. */
const CLICK_SLOP = 6;
/** The bay's room tone under the hangar, as a loop level. */
const HUM_LEVEL = 0.1;
/** How far the score steps back while the hangar is open, dB, so the refit's own sounds lead. */
const SCORE_DEPTH_DB = 7;
const HUM_RETRY_MS = 500;
/** Callout plates: their size, the gap between them and their inset from the clear rect. */
const CALLOUT = { width: 156, height: 38, gap: 10, inset: 10 } as const;
/** The page's accents, as the callouts use them. */
const LIT: Rgb = [0.37, 0.92, 0.83];
const QUIET: Rgb = [0.58, 0.64, 0.72];
/** Frame intervals watched before the stage gives up pixels for smoothness, and the pace it holds. */
const PACE = {
  window: 24,
  /** A slow machine is judged by the clock instead, once this many ms and frames have passed. */
  windowMs: 1500,
  fewest: 4,
  slowMs: 30,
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
const PIXELS = { most: 5_200_000, least: 1_000_000, density: 3 } as const;

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Callout {
  slot: LoadoutSlot;
  /** The part, on screen. */
  x: number;
  y: number;
  lit: boolean;
  name: string;
  /** The plate. */
  left: number;
  top: number;
  width: number;
}

/** The module slot a part fills, or null for the fixed hull. */
function moduleSlot(part: StagePart | undefined): LoadoutSlot | null {
  return part && part.slot !== 'core' && part.slot !== 'tool' ? part.slot : null;
}

export class HangarStageController {
  private readonly stage = new HangarStage(reducedMotion);
  private readonly renderer: Renderer;
  private readonly overlay: CanvasRenderingContext2D;
  private readonly scope = new AbortController();
  private frameHandle = 0;
  private subject: HangarSubject | null = null;
  private dragging: { x: number; y: number; moved: number } | null = null;
  private pointer: { x: number; y: number } | null = null;
  private lastFrame: HangarFrame | null = null;
  private grid = { metres: 5, spacing: 1 / 3 };
  private hum: LoopVoice | null = null;
  private humTriedAt = -Infinity;
  private model: HangarModel | null = null;
  private uploaded: readonly StagePart[] | null = null;
  private clear: Rect | null = null;
  private lastFrameAt = 0;
  /**
   * The stage's own clock, ms. It follows the page's, but one frame moves it
   * by at most `PACE.stepMs`, so on a machine that draws a few frames a second
   * a module still flies in rather than jumping to its seat.
   */
  private stageTime = 0;
  private readonly paces: number[] = [];
  private paceFrom = 0;
  private crawling = false;
  /** Share of the full density drawn, eased down on a machine that cannot hold the pace. */
  private share = 1;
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
    const gl = stageCanvas.getContext('webgl2', {
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
      depth: true,
    });
    if (gl) {
      this.renderer = new GlHangarRenderer(gl, HANGAR_LOOK);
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
    host.addEventListener('pointercancel', () => this.endDrag(), { signal });
    host.addEventListener(
      'pointerleave',
      () => {
        this.pointer = null;
        this.setHovered(null);
      },
      { signal }
    );
    host.style.cursor = 'grab';
    soundEngine.settleScore(SCORE_DEPTH_DB);
    this.frameHandle = requestAnimationFrame((now) => this.frame(now));
  }

  /** Show the ship (popping swapped modules in) or an inventory item. */
  show(subject: HangarSubject): void {
    const previous = this.subject;
    this.subject = subject;
    const now = this.stageTime;
    let look = HANGAR_LOOK;
    if (subject.kind === 'ship') {
      this.model = buildHangarModel(subject.kitId, subject.loadout, subject.utility);
      this.grid = gridMetres(subject.kitId);
      if (
        previous?.kind !== 'ship' ||
        previous.kitId !== subject.kitId ||
        previous.utility !== subject.utility
      ) {
        this.enter(previous === null);
      }
    } else {
      this.model = buildItemModel(subject.model);
      look = { ...HANGAR_LOOK, identity: subject.identity };
      this.grid = { metres: 1, spacing: 1 / 3 };
      this.enter(previous === null);
    }
    this.renderer.setStage({
      pedestal: stagePedestal(
        subject.kind === 'ship' ? subject.kitId : 'item',
        STAGE_FLOOR_Z,
        this.grid
      ),
      bay: stageBay(STAGE_FLOOR_Z),
    });
    this.renderer.setLook(look);
    this.stage.identity = look.identity;
    this.stage.glow = look.glow;
    if (this.stage.setModel(this.model, now)) {
      playCue('hangar-swap');
    }
  }

  /** Bring a different subject onto the stage; the hangar opening gets the full shot. */
  private enter(opening: boolean): void {
    this.stage.clear();
    this.stage.arrive(opening ? 1 : 0.4);
  }

  setExploded(exploded: boolean): void {
    this.stage.setExploded(exploded, this.stageTime);
  }

  /** The selected module: lit, lifted, turned toward the camera and framed. */
  select(slot: LoadoutSlot | null): void {
    this.stage.select(slot);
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
   * Where the camera frames the model: the clear rect less the rows the
   * callouts stand in while the refit is open, so plates never cover the ship.
   */
  private frameRect(clear: Rect): Rect {
    if (!this.stage.exploded) {
      return clear;
    }
    const row = CALLOUT.height + CALLOUT.inset;
    if (this.stage.selectedSlot !== null) {
      return { ...clear, y: clear.y + row, height: Math.max(1, clear.height - row) };
    }
    return { ...clear, y: clear.y + row, height: Math.max(1, clear.height - row * 2) };
  }

  /** Turn the model by a keyboard or button nudge. */
  turn(radians: number): void {
    this.stage.turn(radians / 0.009, 0, this.stageTime);
  }

  private local(event: PointerEvent): { x: number; y: number } {
    const rect = this.host.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private pointerDown(event: PointerEvent): void {
    this.dragging = { x: event.clientX, y: event.clientY, moved: 0 };
    this.host.setPointerCapture?.(event.pointerId);
  }

  private pointerMove(event: PointerEvent): void {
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

  private endDrag(): void {
    this.dragging = null;
    this.host.style.cursor = this.stage.hovered === null ? 'grab' : 'pointer';
  }

  private pointerUp(event: PointerEvent): void {
    const drag = this.dragging;
    this.endDrag();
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
    return moduleSlot(index === null ? undefined : this.stage.parts[index]);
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
    const slot = moduleSlot(index === null ? undefined : this.stage.parts[index]);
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
      dock: 'hangar-unlatch',
      servo: 'hangar-seat',
      ignite: 'hangar-ignite',
      seat: event.kind === 'seat' && event.last ? null : 'ui-tick',
    };
    const cue = cues[event.kind];
    if (cue) {
      playCue(cue, event.kind === 'unlatch' ? { semitones: -event.order * 0.7 } : undefined);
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
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const took = Math.max(0, page - this.lastFrameAt);
    const step = Math.min(PACE.stepMs, took);
    const now = this.stageTime + step;
    this.stageTime = now;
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
    this.drawLabels(frame, clear, width, height, dpr);
    // What a recording waits on, so it never shoots a half-finished move.
    const motion = this.stage.atRest(now) ? 'still' : 'moving';
    if (this.host.dataset['motion'] !== motion) {
      this.host.dataset['motion'] = motion;
    }
  }

  /** Device pixels per CSS pixel this frame. */
  private density(width: number, height: number, now: number): number {
    const holding = (pixels: number) => Math.max(1, Math.sqrt(pixels / (width * height)));
    const device = window.devicePixelRatio || 1;
    const full = Math.min(device, PIXELS.density, holding(PIXELS.most));
    const least = Math.min(full, holding(PIXELS.least));
    const density = Math.max(least, full * this.share);
    return this.crawling && this.stage.moving(now) ? least * PACE.briskShare : density;
  }

  /**
   * Trade pixels for smoothness: when the middle frame of the last window is
   * slow the WebGL stage draws fewer device pixels, never under `PIXELS.least`
   * except while parts move on a machine that would otherwise show the move as
   * two or three stills. The Canvas twin holds its own pixel budget.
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
      this.share *= PACE.step;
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
    dpr: number
  ): void {
    const ctx = this.overlay;
    const canvas = ctx.canvas;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (this.subject?.kind === 'ship') {
      const callouts = this.callouts(frame, clear);
      this.placeCallouts(callouts, clear);
      for (const callout of callouts) {
        this.drawCallout(callout);
      }
    }
  }

  /**
   * One callout per module: all of them while the whole ship is open, only the
   * module in hand while one is selected or hovered on the seated ship. A part
   * still flying in from off the stage is named once it arrives.
   */
  private callouts({ view, poses }: HangarFrame, clear: Rect): Callout[] {
    const { exploded, selectedSlot, hovered, hoverSlot, parts } = this.stage;
    const hoveredSlot = moduleSlot(hovered === null ? undefined : parts[hovered]);
    const seen = new Set<LoadoutSlot>();
    const callouts: Callout[] = [];
    const p = { x: 0, y: 0, depth: 0 };
    // The model's own parts come first, so a part leaving in a swap never takes the name.
    for (const [index, part] of parts.entries()) {
      const slot = moduleSlot(part);
      const pose = poses[index];
      if (slot === null || part.moduleId === null || !pose || seen.has(slot)) {
        continue;
      }
      seen.add(slot);
      const lit = hoveredSlot === slot || hoverSlot === slot || selectedSlot === slot;
      if (
        ((!exploded || selectedSlot !== null) && !lit) ||
        !projectModelPoint(view, pose.model, ...part.anchor, p) ||
        p.x < clear.x ||
        p.x > clear.x + clear.width ||
        p.y < clear.y ||
        p.y > clear.y + clear.height
      ) {
        continue;
      }
      callouts.push({
        slot,
        x: p.x,
        y: p.y,
        lit,
        name: shipModule(part.moduleId).name,
        left: 0,
        top: 0,
        width: CALLOUT.width,
      });
    }
    return callouts;
  }

  /** Stand the plates in two rows, over and under the model, each nearest its own part. */
  private placeCallouts(callouts: Callout[], clear: Rect): void {
    const { inset, gap, height } = CALLOUT;
    const byY = [...callouts].sort((a, b) => a.y - b.y);
    const half = Math.ceil(byY.length / 2);
    for (const [row, plates] of [byY.slice(0, half), byY.slice(half)].entries()) {
      plates.sort((a, b) => a.x - b.x);
      const width = Math.min(
        CALLOUT.width,
        (clear.width - inset * 2 - gap * (plates.length - 1)) / plates.length
      );
      // Each plate stands over its part; the row slides to keep plates apart and inside.
      let next = clear.x + inset;
      for (const [index, callout] of plates.entries()) {
        const after = (plates.length - 1 - index) * (width + gap);
        callout.width = width;
        callout.left = Math.min(
          clear.x + clear.width - inset - width - after,
          Math.max(next, callout.x - width / 2)
        );
        callout.top = row === 0 ? clear.y + inset / 2 : clear.y + clear.height - inset / 2 - height;
        next = callout.left + width + gap;
      }
    }
  }

  /** A dark plate, its lit edge toward the model, and an elbowed leader to the part it names. */
  private drawCallout(callout: Callout): void {
    const ctx = this.overlay;
    const { x, y, left, top, width, lit } = callout;
    const { height } = CALLOUT;
    const color = lit ? LIT : QUIET;
    const under = y > top;
    const foot = under ? top + height : top;
    const joinX = Math.max(left + 12, Math.min(left + width - 12, x));
    const elbow = foot + (under ? 1 : -1) * Math.min(12, Math.abs(y - foot) / 2);
    ctx.strokeStyle = cssColor(color, lit ? 0.95 : 0.6);
    ctx.lineWidth = lit ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(joinX, foot);
    ctx.lineTo(joinX, elbow);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(2,6,16,0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, lit ? 5 : 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = cssColor(color, 0.95);
    ctx.beginPath();
    ctx.arc(x, y, lit ? 4 : 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = lit ? 'rgba(8,24,32,0.9)' : 'rgba(6,10,22,0.82)';
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = cssColor(color, lit ? 1 : 0.55);
    ctx.fillRect(left, under ? top + height - 2 : top, width, 2);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const textX = left + 10;
    ctx.font = `700 10px ${DISPLAY_FONT}`;
    ctx.fillStyle = cssColor(color, lit ? 1 : 0.85);
    ctx.fillText(SLOT_LABEL[callout.slot].toUpperCase(), textX, top + 12, width - 16);
    ctx.font = `600 13px ${DISPLAY_FONT}`;
    ctx.fillStyle = lit ? '#F8FAFC' : 'rgba(226,232,240,0.92)';
    ctx.fillText(callout.name, textX, top + 27, width - 16);
  }

  dispose(): void {
    cancelAnimationFrame(this.frameHandle);
    this.scope.abort();
    soundEngine.settleScore(0);
    this.hum?.stop(0.6);
    this.hum = null;
    this.renderer.dispose?.();
  }
}
