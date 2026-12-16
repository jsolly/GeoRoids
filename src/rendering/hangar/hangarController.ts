/**
 * Mounts the hangar stage in a DOM host: picks the WebGL2 renderer or its
 * Canvas 2D twin, turns the model under a drag, lifts the module under the
 * pointer (a hand cursor on parts, the grab cursor off them), selects one on
 * a click, voices the refit (feel.md, "Hangar exploded view"), and paints the
 * callouts and floor labels on a transparent 2D layer above the stage (art
 * canon, "HUD layer": text never goes through the GL canvas).
 */

import { type LoadoutSlot, type ShipLoadout, shipModule } from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import type { CueId } from '../../audio/cues';
import { type LoopVoice, playCue, soundEngine } from '../../audio/soundEngine';
import type { Rgb } from '../scene/shading';
import { CanvasHangarRenderer } from './canvasHangarRenderer';
import { GlHangarRenderer } from './glHangarRenderer';
import { gridMetres, HANGAR_FLOOR, HANGAR_LOOK, type HangarLook } from './hangarFloor';
import {
  buildHangarModel,
  buildItemModel,
  type HangarItemModel,
  STAGE_FLOOR_Z,
  type StagePart,
} from './hangarModel';
import {
  type HangarFrame,
  HangarStage,
  type PartPose,
  pickPart,
  projectModelPoint,
  projectWorldPoint,
  type StageEvent,
  type StageView,
} from './hangarStage';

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
  setParts(parts: readonly StagePart[]): void;
  draw(frame: HangarFrame, dpr: number, spacing: number, now: number): void;
  dispose?(): void;
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function cssColor(color: Readonly<Rgb>, alpha = 1): string {
  return `rgba(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)},${alpha})`;
}

const DISPLAY_FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** A drag shorter than this many pixels is a click. */
const CLICK_SLOP = 6;
/** The bay's room tone under the hangar, as a loop level. */
const HUM_LEVEL = 0.55;
const HUM_RETRY_MS = 500;
/** Callout plates: their size, the gap between stacked ones and their inset from the clear rect. */
const CALLOUT = { width: 156, height: 38, gap: 8, inset: 12, reach: 54 } as const;

interface Callout {
  slot: LoadoutSlot;
  x: number;
  y: number;
  lit: boolean;
  name: string;
  right: boolean;
  labelY: number;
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
  private readonly yawModel = new Float32Array(16);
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
    this.frameHandle = requestAnimationFrame((now) => this.frame(now));
  }

  /** Show the ship (popping swapped modules in) or an inventory item. */
  show(subject: HangarSubject): void {
    const previous = this.subject;
    this.subject = subject;
    const now = performance.now();
    let parts: StagePart[];
    let look: HangarLook;
    if (subject.kind === 'ship') {
      parts = buildHangarModel(subject.kitId, subject.loadout, subject.utility);
      look = HANGAR_LOOK;
      this.grid = gridMetres(subject.kitId);
      if (
        previous?.kind !== 'ship' ||
        previous.kitId !== subject.kitId ||
        previous.utility !== subject.utility
      ) {
        this.stage.setParts([], now);
      }
    } else {
      parts = buildItemModel(subject.model);
      look = { ...HANGAR_LOOK, identity: subject.identity };
      this.grid = { metres: 1, spacing: 1 / 3 };
      this.stage.setExploded(false, now - 10_000);
      this.stage.drain(Infinity);
      this.stage.setParts([], now);
    }
    this.renderer.setLook(look);
    this.stage.identity = look.identity;
    this.stage.glow = look.glow;
    if (this.stage.setParts(parts, now)) {
      playCue('hangar-swap');
    }
    this.renderer.setParts(parts);
  }

  setExploded(exploded: boolean): void {
    this.stage.setExploded(exploded, performance.now());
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
  setFocus(rect: { x: number; y: number; width: number; height: number } | null): void {
    this.stage.focus = rect;
  }

  /** Turn the model by a keyboard or button nudge. */
  turn(radians: number): void {
    this.stage.turn(radians / 0.009, 0, performance.now());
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
      this.stage.turn(dx, dy, performance.now());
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
    const part = index === null ? undefined : this.stage.parts[index];
    return part && part.slot !== 'core' && part.slot !== 'utility' ? part.slot : null;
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
    const part = index === null ? undefined : this.stage.parts[index];
    const slot = part && part.slot !== 'core' && part.slot !== 'utility' ? part.slot : null;
    if (!this.dragging) {
      this.host.style.cursor = slot === null ? 'grab' : 'pointer';
    }
    if (slot !== null && slot !== before) {
      playCue('ui-hover');
    }
    this.events.hover(slot);
  }

  private voice(event: StageEvent): void {
    const cue: CueId | null =
      event.kind === 'open'
        ? 'hangar-explode'
        : event.kind === 'unlatch'
          ? 'hangar-unlatch'
          : event.kind === 'servo'
            ? 'hangar-seat'
            : event.last
              ? null
              : 'ui-tick';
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

  private frame(now: number): void {
    this.frameHandle = requestAnimationFrame((next) => this.frame(next));
    this.keepHum(now);
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.pointer && !this.dragging && this.subject?.kind === 'ship') {
      const index = this.pick(this.pointer.x, this.pointer.y);
      const part = index === null ? undefined : this.stage.parts[index];
      this.setHovered(part && part.travel > 0 ? index : null);
    }
    const frame = this.stage.frame(now, width, height);
    this.lastFrame = frame;
    for (const event of this.stage.drain(now)) {
      this.voice(event);
    }
    this.renderer.draw(frame, dpr, this.grid.spacing, now);
    this.drawLabels(frame.view, frame.poses, width, height, dpr);
  }

  private drawLabels(
    view: StageView,
    poses: readonly PartPose[],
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
    const focus = this.stage.focus ?? { x: 0, y: 0, width, height };
    const inside = (x: number, y: number, margin: number) =>
      x >= focus.x + margin &&
      x <= focus.x + focus.width - margin &&
      y >= focus.y + margin &&
      y <= focus.y + focus.height - margin;
    const yaw = this.yawModel;
    const cy = Math.cos(view.yaw);
    const sy = Math.sin(view.yaw);
    yaw.fill(0);
    yaw[0] = cy;
    yaw[1] = sy;
    yaw[4] = -sy;
    yaw[5] = cy;
    yaw[10] = 1;
    yaw[15] = 1;
    const p = { x: 0, y: 0, depth: 0 };
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    // Axis labels just past the pad's lip, and metre marks along the fore axis.
    ctx.font = `700 11px ${DISPLAY_FONT}`;
    const edge = HANGAR_FLOOR.padRadius + 0.16;
    for (const [label, x, y, color] of [
      ['FORE', edge, 0, HANGAR_FLOOR.fore],
      ['PORT', 0, edge, HANGAR_FLOOR.port],
    ] as const) {
      if (projectModelPoint(view, yaw, x, y, STAGE_FLOOR_Z, p) && inside(p.x, p.y, 16)) {
        ctx.fillStyle = cssColor(color, 0.92);
        ctx.fillText(label, p.x, p.y);
      }
    }
    ctx.font = `600 10px ${DISPLAY_FONT}`;
    ctx.fillStyle = 'rgba(148,163,184,0.8)';
    for (let k = 1; k * this.grid.spacing * 4 < HANGAR_FLOOR.padRadius; k++) {
      if (
        projectModelPoint(view, yaw, k * this.grid.spacing * 4, -0.1, STAGE_FLOOR_Z, p) &&
        inside(p.x, p.y, 12)
      ) {
        ctx.fillText(`${k * this.grid.metres * 4} m`, p.x, p.y);
      }
    }
    if (this.subject?.kind !== 'ship') {
      return;
    }
    this.drawCallouts(view, poses, focus);
  }

  /**
   * Callouts: every module while the refit is open, else the hovered or
   * selected one. Each sits on a dark plate in a column beside the model,
   * stacked so none overlap, and kept inside the clear rect.
   */
  private drawCallouts(
    view: StageView,
    poses: readonly PartPose[],
    focus: { x: number; y: number; width: number; height: number }
  ): void {
    const ctx = this.overlay;
    const exploded = this.stage.exploded;
    const seen = new Set<LoadoutSlot>();
    const callouts: Callout[] = [];
    const p = { x: 0, y: 0, depth: 0 };
    const hoveredSlot =
      this.stage.hovered === null ? null : this.stage.parts[this.stage.hovered]?.slot;
    for (const [index, part] of this.stage.parts.entries()) {
      const pose = poses[index];
      if (
        part.slot === 'core' ||
        part.slot === 'utility' ||
        !pose ||
        seen.has(part.slot) ||
        part.moduleId === null
      ) {
        continue;
      }
      seen.add(part.slot);
      const lit =
        hoveredSlot === part.slot ||
        this.stage.hoverSlot === part.slot ||
        this.stage.selectedSlot === part.slot;
      if (!exploded && !lit) {
        continue;
      }
      if (!projectModelPoint(view, pose.model, part.anchor[0], part.anchor[1], part.anchor[2], p)) {
        continue;
      }
      callouts.push({
        slot: part.slot,
        x: p.x,
        y: p.y,
        lit,
        name: shipModule(part.moduleId).name,
        right: false,
        labelY: 0,
      });
    }
    if (callouts.length === 0) {
      return;
    }
    const centre = { x: 0, y: 0, depth: 0 };
    const middle = projectWorldPoint(view, 0, 0, 0, centre) ? centre.x : focus.x + focus.width / 2;
    const narrow = focus.width < CALLOUT.width * 2 + 160;
    const plateWidth = narrow
      ? Math.min(CALLOUT.width, Math.max(110, focus.width * 0.42))
      : CALLOUT.width;
    const top = focus.y + CALLOUT.inset;
    const bottom = focus.y + focus.height - CALLOUT.inset - CALLOUT.height;
    for (const right of [false, true]) {
      const column = callouts.filter((callout) => callout.x >= middle === right);
      column.sort((a, b) => a.y - b.y);
      // Stack downward from each anchor's own height, then pull the stack up if it overflows.
      let next = top;
      for (const callout of column) {
        callout.right = right;
        callout.labelY = Math.max(next, Math.min(bottom, callout.y - CALLOUT.height - 10));
        next = callout.labelY + CALLOUT.height + CALLOUT.gap;
      }
      let overflow = next - CALLOUT.gap - CALLOUT.height - bottom;
      for (let i = column.length - 1; i >= 0 && overflow > 0; i--) {
        const callout = column[i] as Callout;
        const floor =
          i === 0 ? top : (column[i - 1] as Callout).labelY + CALLOUT.height + CALLOUT.gap;
        const shift = Math.min(overflow, callout.labelY - floor);
        callout.labelY -= shift;
        overflow = Math.max(0, overflow - shift);
      }
    }
    for (const callout of callouts) {
      const left = callout.right
        ? Math.min(callout.x + CALLOUT.reach, focus.x + focus.width - CALLOUT.inset - plateWidth)
        : Math.max(callout.x - CALLOUT.reach - plateWidth, focus.x + CALLOUT.inset);
      const plateY = callout.labelY;
      const join = { x: callout.right ? left : left + plateWidth, y: plateY + CALLOUT.height / 2 };
      const color = callout.lit ? HANGAR_FLOOR.fore : ([0.58, 0.64, 0.72] as Rgb);
      // Leader: from the module to the plate's near edge.
      ctx.strokeStyle = cssColor(color, callout.lit ? 0.95 : 0.6);
      ctx.lineWidth = callout.lit ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(callout.x, callout.y);
      ctx.lineTo(join.x, join.y);
      ctx.stroke();
      ctx.fillStyle = cssColor(color, 0.95);
      ctx.beginPath();
      ctx.arc(callout.x, callout.y, callout.lit ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
      // Plate.
      ctx.fillStyle = callout.lit ? 'rgba(8,24,32,0.86)' : 'rgba(6,10,22,0.78)';
      ctx.fillRect(left, plateY, plateWidth, CALLOUT.height);
      ctx.fillStyle = cssColor(color, callout.lit ? 1 : 0.55);
      ctx.fillRect(callout.right ? left : left + plateWidth - 2, plateY, 2, CALLOUT.height);
      ctx.textAlign = callout.right ? 'left' : 'right';
      const tx = callout.right ? left + 10 : left + plateWidth - 10;
      ctx.font = `700 10px ${DISPLAY_FONT}`;
      ctx.fillStyle = cssColor(color, callout.lit ? 1 : 0.8);
      ctx.fillText(SLOT_LABEL[callout.slot].toUpperCase(), tx, plateY + 12, plateWidth - 16);
      ctx.font = `600 13px ${DISPLAY_FONT}`;
      ctx.fillStyle = callout.lit ? '#F8FAFC' : 'rgba(226,232,240,0.92)';
      ctx.fillText(callout.name, tx, plateY + 27, plateWidth - 16);
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.frameHandle);
    this.scope.abort();
    this.hum?.stop(0.6);
    this.hum = null;
    this.renderer.dispose?.();
  }
}
