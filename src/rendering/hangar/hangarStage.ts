/**
 * The hangar stage's camera, motion and effects (art canon, "Menu stage";
 * feel.md, "Hangar exploded view"). A perspective camera looks down on the
 * hero model from 20° to 70°; the player turns the model about its vertical
 * axis and tilts the camera inside that band, and an idle turntable drifts it
 * when they let go. Exploding unlatches each mount in turn and sends its parts
 * out along the mount axis with a slight overshoot, light tethers glowing back
 * to the seams they left; a selected module lifts, lights and is framed by the
 * camera. Reassembly drives every part home, each seating with a flash and a
 * spray of sparks, and the last one lands with a shake and a shockwave across
 * the pad.
 *
 * Time is passed in by the caller (milliseconds on the page's animation
 * clock), so a frame is a pure function of the timeline and the input.
 */

import type { LoadoutSlot } from '../../../shared/loadout';
import { facetHash, type Rgb } from '../scene/shading';
import { HANGAR_FLOOR } from './hangarFloor';
import { sweepPhase } from './hangarLight';
import { STAGE_FLOOR_Z, type StagePart } from './hangarModel';

type Vec3 = [number, number, number];

const HANGAR_MOTION = {
  /** Each part's flight out. Mounts unlatch one after another, port before starboard. */
  explodeMs: 430,
  slotStaggerMs: 55,
  sideStaggerMs: 18,
  /** easeOutBack overshoot: the parts swing past their station and settle back. */
  overshoot: 2.4,
  /** Every part home, accelerating into its seat. */
  assembleMs: 270,
  assembleStaggerMs: 45,
  /** After seating, a part recoils into the hull by this share of its travel and springs back. */
  settle: 0.05,
  settleMs: 120,
  seatFlashMs: 170,
  sparkMs: 430,
  ringMs: 620,
  shakeMs: 260,
  shakePx: 3.5,
  seatShakePx: 1.2,
  /** A hovered module rises this many CSS pixels. */
  hoverLiftPx: 16,
  hoverEaseMs: 110,
  /** A swapped-in module pops from this scale. */
  swapFromScale: 0.3,
  swapMs: 380,
  fovDegrees: 36,
  minElevation: (20 * Math.PI) / 180,
  maxElevation: (70 * Math.PI) / 180,
  /** Idle turntable drift, radians per second. */
  driftPerSecond: 0.16,
  /** Drift resumes this long after the player last turned the model. */
  driftResumeMs: 3000,
  /** Share of the clear rect's half-height the framed model fills. */
  fill: 1.08,
  /** The camera eases its framing on this time constant. */
  frameEaseMs: 240,
  /** A selected module: how far the camera pans toward it and how much closer it comes. */
  selectPan: 0.6,
  selectZoom: 0.72,
} as const;

export interface StageView {
  /** World to clip, column-major. */
  readonly viewProjection: Float32Array;
  /** Model rotation (yaw) then camera rotation, into shading axes: x right, y down, z toward the viewer. */
  readonly normalToShade: Float32Array;
  readonly width: number;
  readonly height: number;
  readonly yaw: number;
  /** Screen shake, CSS pixels. */
  readonly shakeX: number;
  readonly shakeY: number;
  /** CSS pixels per world unit at one unit of view depth. */
  readonly focalPx: number;
}

export interface PartPose {
  /** Model matrix: offset, pop scale about the anchor, then yaw. Column-major. */
  readonly model: Float32Array;
  /** 0..1 hover/selection light. */
  readonly highlight: number;
  /** 0..1 seat or swap flash. */
  readonly flash: number;
  /** 0..1 how far out the part is. */
  readonly out: number;
}

/** A soft additive light between two world points (one point for a round glow). */
export interface StageGlow {
  readonly a: Vec3;
  readonly b: Vec3;
  /** World radius. */
  radius: number;
  readonly color: Rgb;
  intensity: number;
}

interface StageFloorState {
  /** Contact shadow ellipse on the pad: centre, heading, half length and half width. */
  readonly shadow: {
    x: number;
    y: number;
    angle: number;
    length: number;
    width: number;
    strength: number;
  };
  /** The snap's shockwave across the pad. */
  readonly ring: { radius: number; strength: number };
  /** Where the light sweep sits along world x. */
  readonly sweep: number;
}

export interface HangarFrame {
  readonly view: StageView;
  readonly poses: readonly PartPose[];
  readonly glows: readonly StageGlow[];
  readonly glowCount: number;
  readonly floor: StageFloorState;
}

/**
 * A moment the hangar voices: the hull opening, each mount letting go, the
 * servo pulling the modules home (timed so its thunk lands on the last seat)
 * and each module seating.
 */
export type StageEvent =
  | { readonly kind: 'open' }
  | { readonly kind: 'unlatch'; readonly slot: LoadoutSlot | null; readonly order: number }
  | { readonly kind: 'servo' }
  | { readonly kind: 'seat'; readonly slot: LoadoutSlot | null; readonly last: boolean };

/** How long before the last seat the servo's sound starts, so its thunk lands on it. */
const SERVO_LEAD_MS = 290;

function easeOutBack(t: number, overshoot: number): number {
  const u = t - 1;
  return 1 + (overshoot + 1) * u * u * u + overshoot * u * u;
}

function easeInCubic(t: number): number {
  return t * t * t;
}

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

function clamp01(t: number): number {
  return Math.min(1, Math.max(0, t));
}

/** One part's run from `from` to `to` (0 home, 1 out). */
interface PartRun {
  from: number;
  to: number;
  start: number;
  duration: number;
  seated: boolean;
}

interface PartState {
  hover: number;
  swappedAt: number;
  run: PartRun;
  seatAt: number;
}

const SPARKS_PER_SEAT = 9;
const MAX_GLOWS = 256;
const SPARK_COLOR: Rgb = [1, 0.74, 0.42];
const WHITE_HOT: Rgb = [0.95, 1, 1];

function hash01(a: number, b: number): number {
  return facetHash(a, b) / 4294967296;
}

function slotOf(part: StagePart): LoadoutSlot | null {
  return part.slot === 'core' || part.slot === 'utility' ? null : part.slot;
}

export class HangarStage {
  parts: readonly StagePart[] = [];
  private states: PartState[] = [];
  private explodedState = false;
  private finalSeatAt = -Infinity;
  private readonly pending: { at: number; event: StageEvent }[] = [];
  private yaw = -0.62;
  elevation = (32 * Math.PI) / 180;
  private lastTurnAt = -Infinity;
  private lastFrameAt: number | null = null;
  hovered: number | null = null;
  /** A module lit from outside the stage (the pointer on its row in the slot list). */
  hoverSlot: LoadoutSlot | null = null;
  private selected: LoadoutSlot | null = null;
  private yawGoal: number | null = null;
  private readonly vp = new Float32Array(16);
  private readonly shade = new Float32Array(9);
  private poses: { model: Float32Array; highlight: number; flash: number; out: number }[] = [];
  private readonly glowPool: StageGlow[] = [];
  private glowCount = 0;
  /** The part of the canvas the panels leave clear, in CSS pixels; null is all of it. */
  focus: { x: number; y: number; width: number; height: number } | null = null;
  private camera = { x: 0, y: 0, z: 0, distance: 0 };
  private footprint = { length: 1, width: 0.6 };
  identity: Rgb = [0.37, 0.92, 0.83];
  glow = 0.8;

  constructor(private readonly reducedMotion: () => boolean) {
    for (let i = 0; i < MAX_GLOWS; i++) {
      this.glowPool.push({ a: [0, 0, 0], b: [0, 0, 0], radius: 0, color: [0, 0, 0], intensity: 0 });
    }
  }

  /** Mount a new model. Parts whose module changed pop in as a swap; returns whether any did. */
  setParts(parts: readonly StagePart[], now: number): boolean {
    const previous = new Map<string, string | null>();
    for (const part of this.parts) {
      previous.set(`${part.slot}:${part.side}`, part.moduleId);
    }
    const hadModel = this.parts.length > 0;
    const out = this.explodedState ? 1 : 0;
    let swappedAny = false;
    this.parts = parts;
    this.poses = parts.map(() => ({ model: new Float32Array(16), highlight: 0, flash: 0, out: 0 }));
    this.states = parts.map((part) => {
      const key = `${part.slot}:${part.side}`;
      const swapped = hadModel && part.travel > 0 && previous.get(key) !== part.moduleId;
      const moving = part.travel > 0 ? out : 0;
      swappedAny ||= swapped;
      return {
        hover: 0,
        swappedAt: swapped ? now : -Infinity,
        run: { from: moving, to: moving, start: -Infinity, duration: 1, seated: true },
        seatAt: -Infinity,
      };
    });
    const core = parts.find((part) => part.travel === 0);
    if (core) {
      let length = 0;
      let width = 0;
      const v = core.vertices;
      for (let i = 0; i < v.length; i += 8) {
        length = Math.max(length, Math.abs(v[i] as number));
        width = Math.max(width, Math.abs(v[i + 1] as number));
      }
      this.footprint = { length, width };
    }
    this.hovered = null;
    return swappedAny;
  }

  get exploded(): boolean {
    return this.explodedState;
  }

  get selectedSlot(): LoadoutSlot | null {
    return this.selected;
  }

  /** Select a module's slot; the camera frames it and the turntable brings it round. */
  select(slot: LoadoutSlot | null): void {
    if (slot === this.selected) {
      return;
    }
    this.selected = slot;
    const parts = this.parts.filter((part) => slotOf(part) === slot);
    if (slot === null || parts.length === 0) {
      this.yawGoal = null;
      return;
    }
    let x = 0;
    let y = 0;
    for (const part of parts) {
      x += part.anchor[0] + part.axis[0] * part.travel;
      y += part.anchor[1] + part.axis[1] * part.travel;
    }
    // Turn the module toward the camera (which looks along +y), a little to the left of centre.
    const target = Math.atan2(-1, -0.35) - Math.atan2(y, x || 1e-6);
    let delta = target - this.yaw;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    this.yawGoal = this.yaw + delta;
  }

  /** Start or reverse the explode; returns whether anything changed. */
  setExploded(exploded: boolean, now: number): boolean {
    if (exploded === this.explodedState) {
      return false;
    }
    this.explodedState = exploded;
    this.pending.length = 0;
    const reduced = this.reducedMotion();
    const ranks = this.staggerRanks();
    let lastEnd = now;
    if (exploded) {
      this.pending.push({ at: now, event: { kind: 'open' } });
    }
    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      if (part.travel === 0) {
        continue;
      }
      const current = this.progress(state, now);
      const rank = ranks[index] ?? { slot: 0, side: 0, first: true };
      const delay = exploded
        ? rank.slot * HANGAR_MOTION.slotStaggerMs + rank.side * HANGAR_MOTION.sideStaggerMs
        : rank.slot * HANGAR_MOTION.assembleStaggerMs;
      const duration = exploded ? HANGAR_MOTION.explodeMs : HANGAR_MOTION.assembleMs;
      state.run = {
        from: reduced ? (exploded ? 1 : 0) : current,
        to: exploded ? 1 : 0,
        start: reduced ? -Infinity : now + delay,
        duration: duration * Math.max(0.35, exploded ? 1 - current : current),
        seated: exploded,
      };
      const slot = slotOf(part);
      if (exploded) {
        if (rank.side === 0 || rank.first) {
          this.pending.push({
            at: now + delay,
            event: { kind: 'unlatch', slot, order: rank.slot },
          });
        }
      } else {
        const end = now + delay + state.run.duration;
        state.seatAt = reduced ? now : end;
        lastEnd = Math.max(lastEnd, state.seatAt);
      }
    }
    if (!exploded) {
      this.finalSeatAt = lastEnd;
      this.pending.push({ at: Math.max(now, lastEnd - SERVO_LEAD_MS), event: { kind: 'servo' } });
      const slots = new Map<LoadoutSlot | null, number>();
      for (const [index, part] of this.parts.entries()) {
        if (part.travel > 0) {
          const at = (this.states[index] as PartState).seatAt;
          slots.set(slotOf(part), Math.max(slots.get(slotOf(part)) ?? -Infinity, at));
        }
      }
      for (const [slot, at] of slots) {
        this.pending.push({ at, event: { kind: 'seat', slot, last: at >= lastEnd } });
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    return true;
  }

  /** Events whose moment has come. */
  drain(now: number): StageEvent[] {
    const due: StageEvent[] = [];
    while (this.pending.length > 0 && (this.pending[0] as { at: number }).at <= now) {
      due.push((this.pending.shift() as { event: StageEvent }).event);
    }
    return due;
  }

  /** Stagger rank per part: mounts in slot order; port, then centreline, then starboard. */
  private staggerRanks(): { slot: number; side: number; first: boolean }[] {
    const slotOrder: (LoadoutSlot | null)[] = [];
    for (const part of this.parts) {
      const slot = slotOf(part);
      if (part.travel > 0 && !slotOrder.includes(slot)) {
        slotOrder.push(slot);
      }
    }
    const seen = new Set<LoadoutSlot | null>();
    return this.parts.map((part) => {
      const slot = slotOf(part);
      const first = !seen.has(slot);
      seen.add(slot);
      return {
        slot: Math.max(0, slotOrder.indexOf(slot)),
        side: part.side === 1 ? 0 : part.side === 0 ? 1 : 2,
        first,
      };
    });
  }

  /** How far out a part is: overshooting on the way out, recoiling once it seats. */
  private progress(state: PartState, now: number): number {
    const run = state.run;
    if (now < run.start) {
      return run.from;
    }
    const t = clamp01((now - run.start) / run.duration);
    if (run.to > run.from) {
      return run.from + (run.to - run.from) * easeOutBack(t, HANGAR_MOTION.overshoot);
    }
    if (t < 1) {
      return run.from * (1 - easeInCubic(t));
    }
    const u = (now - run.start - run.duration) / HANGAR_MOTION.settleMs;
    return u < 1 ? -HANGAR_MOTION.settle * Math.sin(Math.PI * u) : 0;
  }

  /** The farthest any part reaches from the hull's centre with the explode at rest. */
  private frameReach(): number {
    let reach = 0.9;
    const out = this.explodedState ? 1 : 0;
    for (const part of this.parts) {
      const travel = part.travel * out;
      const x = part.anchor[0] + part.axis[0] * travel;
      const y = part.anchor[1] + part.axis[1] * travel;
      const z = part.anchor[2] + part.axis[2] * travel;
      reach = Math.max(reach, Math.hypot(x, y, z * 0.6) + part.radius * 0.8);
    }
    return reach;
  }

  turn(dx: number, dy: number, now: number): void {
    this.yaw += dx * 0.009;
    this.yawGoal = null;
    this.elevation = Math.min(
      HANGAR_MOTION.maxElevation,
      Math.max(HANGAR_MOTION.minElevation, this.elevation + dy * 0.006)
    );
    this.lastTurnAt = now;
  }

  private nextGlow(): StageGlow | null {
    if (this.glowCount >= MAX_GLOWS) {
      return null;
    }
    return this.glowPool[this.glowCount++] as StageGlow;
  }

  private addGlow(
    a: Readonly<Vec3>,
    b: Readonly<Vec3>,
    radius: number,
    color: Readonly<Rgb>,
    intensity: number
  ): void {
    const glow = intensity > 0.003 ? this.nextGlow() : null;
    if (!glow) {
      return;
    }
    glow.a[0] = a[0];
    glow.a[1] = a[1];
    glow.a[2] = a[2];
    glow.b[0] = b[0];
    glow.b[1] = b[1];
    glow.b[2] = b[2];
    glow.radius = radius;
    glow.color[0] = color[0];
    glow.color[1] = color[1];
    glow.color[2] = color[2];
    glow.intensity = intensity;
  }

  /** Advance drift and easing, then pose every part and light the stage for this frame. */
  frame(now: number, width: number, height: number): HangarFrame {
    const dt = this.lastFrameAt === null ? 0 : Math.min(100, now - this.lastFrameAt);
    this.lastFrameAt = now;
    const reduced = this.reducedMotion();
    if (this.yawGoal !== null) {
      const ease = reduced ? 1 : 1 - Math.exp(-dt / 160);
      this.yaw += (this.yawGoal - this.yaw) * ease;
      if (Math.abs(this.yawGoal - this.yaw) < 1e-3) {
        this.yawGoal = null;
      }
      this.lastTurnAt = now;
    } else if (
      !reduced &&
      now - this.lastTurnAt > HANGAR_MOTION.driftResumeMs &&
      this.hovered === null &&
      this.hoverSlot === null &&
      this.selected === null
    ) {
      this.yaw += (HANGAR_MOTION.driftPerSecond * dt) / 1000;
    }
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const toWorld = (model: Float32Array, p: Readonly<Vec3>, out: Vec3): Vec3 => {
      out[0] =
        (model[0] as number) * p[0] +
        (model[4] as number) * p[1] +
        (model[8] as number) * p[2] +
        (model[12] as number);
      out[1] =
        (model[1] as number) * p[0] +
        (model[5] as number) * p[1] +
        (model[9] as number) * p[2] +
        (model[13] as number);
      out[2] =
        (model[2] as number) * p[0] +
        (model[6] as number) * p[1] +
        (model[10] as number) * p[2] +
        (model[14] as number);
      return out;
    };

    // Framing: the whole model in the clear rect, or the selected module brought forward.
    const focus = this.focus ?? { x: 0, y: 0, width, height };
    const tanHalf = Math.tan((HANGAR_MOTION.fovDegrees * Math.PI) / 180 / 2);
    const share = Math.min(
      Math.max(0.2, focus.height / Math.max(1, height)),
      Math.max(0.2, (focus.width / Math.max(1, height)) * 0.9)
    );
    let distance = this.frameReach() / (HANGAR_MOTION.fill * tanHalf * share);
    const goal: Vec3 = [0, 0, 0.04];
    const chosen = this.parts.filter(
      (part) => this.selected !== null && slotOf(part) === this.selected
    );
    if (this.explodedState && chosen.length > 0) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const part of chosen) {
        x += part.anchor[0] + part.axis[0] * part.travel;
        y += part.anchor[1] + part.axis[1] * part.travel;
        z += part.anchor[2] + part.axis[2] * part.travel;
      }
      x /= chosen.length;
      y /= chosen.length;
      z /= chosen.length;
      goal[0] = (cy * x - sy * y) * HANGAR_MOTION.selectPan;
      goal[1] = (sy * x + cy * y) * HANGAR_MOTION.selectPan;
      goal[2] = z * HANGAR_MOTION.selectPan;
      distance *= HANGAR_MOTION.selectZoom;
    }
    const ease =
      this.camera.distance === 0 || reduced ? 1 : 1 - Math.exp(-dt / HANGAR_MOTION.frameEaseMs);
    this.camera.x += (goal[0] - this.camera.x) * ease;
    this.camera.y += (goal[1] - this.camera.y) * ease;
    this.camera.z += (goal[2] - this.camera.z) * ease;
    this.camera.distance += (distance - this.camera.distance) * ease;
    const shift: [number, number] = [
      ((focus.x + focus.width / 2) / Math.max(1, width)) * 2 - 1,
      1 - ((focus.y + focus.height / 2) / Math.max(1, height)) * 2,
    ];
    const axes = viewProjection(this.elevation, this.camera, width, height, shift, this.vp);
    const rows = [axes.right, axes.up.map((v) => -v), axes.forward.map((v) => -v)] as const;
    for (let r = 0; r < 3; r++) {
      const row = rows[r] as readonly number[];
      this.shade[0 * 3 + r] = (row[0] as number) * cy + (row[1] as number) * sy;
      this.shade[1 * 3 + r] = -(row[0] as number) * sy + (row[1] as number) * cy;
      this.shade[2 * 3 + r] = row[2] as number;
    }
    const focalPx = height / (2 * tanHalf);
    const unitsPerPx = this.camera.distance / focalPx;

    // Shake: a nudge per seat, a real jolt when the last part lands.
    let shakeAmount = 0;
    if (!reduced && !this.explodedState) {
      const sinceFinal = now - this.finalSeatAt;
      if (sinceFinal >= 0 && sinceFinal < HANGAR_MOTION.shakeMs) {
        const k = 1 - sinceFinal / HANGAR_MOTION.shakeMs;
        shakeAmount = HANGAR_MOTION.shakePx * k * k;
      }
    }

    this.glowCount = 0;
    const scratch: Vec3 = [0, 0, 0];
    const scratchB: Vec3 = [0, 0, 0];
    let outSum = 0;
    let moving = 0;
    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      const slot = slotOf(part);
      const lit =
        part.travel > 0 &&
        ((this.hovered !== null && slotOf(this.parts[this.hovered] as StagePart) === slot) ||
          (this.hoverSlot !== null && this.hoverSlot === slot) ||
          (this.selected !== null && this.selected === slot));
      const step = reduced ? 1 : dt / HANGAR_MOTION.hoverEaseMs;
      state.hover += Math.max(-step, Math.min(step, (lit ? 1 : 0) - state.hover));
      const out = part.travel > 0 ? this.progress(state, now) : 0;
      if (part.travel > 0) {
        outSum += Math.max(0, out);
        moving++;
      }
      const sinceSeat = now - state.seatAt;
      if (
        !reduced &&
        sinceSeat >= 0 &&
        sinceSeat < HANGAR_MOTION.shakeMs * 0.5 &&
        !this.explodedState
      ) {
        shakeAmount = Math.max(
          shakeAmount,
          HANGAR_MOTION.seatShakePx * (1 - sinceSeat / (HANGAR_MOTION.shakeMs * 0.5))
        );
      }
      const lift = HANGAR_MOTION.hoverLiftPx * unitsPerPx * easeOutCubic(state.hover);
      const offset = part.travel * out;
      const swapT = reduced ? 1 : clamp01((now - state.swappedAt) / HANGAR_MOTION.swapMs);
      const scale =
        swapT >= 1
          ? 1
          : HANGAR_MOTION.swapFromScale +
            (1 - HANGAR_MOTION.swapFromScale) * easeOutBack(swapT, 2.2);
      const ox = part.axis[0] * offset;
      const oy = part.axis[1] * offset;
      const oz = part.axis[2] * offset + lift;
      const pose = this.poses[index] as {
        model: Float32Array;
        highlight: number;
        flash: number;
        out: number;
      };
      const model = pose.model;
      // M = R_yaw * T(offset + anchor) * S(scale) * T(-anchor)
      const ax = part.anchor[0];
      const ay = part.anchor[1];
      const az = part.anchor[2];
      const tx = ox + ax - scale * ax;
      const ty = oy + ay - scale * ay;
      const tz = oz + az - scale * az;
      model.fill(0);
      model[0] = cy * scale;
      model[1] = sy * scale;
      model[4] = -sy * scale;
      model[5] = cy * scale;
      model[10] = scale;
      model[12] = cy * tx - sy * ty;
      model[13] = sy * tx + cy * ty;
      model[14] = tz;
      model[15] = 1;
      const seatFlash =
        !reduced && sinceSeat >= 0 && sinceSeat < HANGAR_MOTION.seatFlashMs
          ? (1 - sinceSeat / HANGAR_MOTION.seatFlashMs) ** 2
          : 0;
      pose.highlight = state.hover;
      pose.flash = Math.max(seatFlash * 0.85, swapT < 1 ? (1 - swapT) ** 2 : 0);
      pose.out = Math.max(0, out);

      // Engine cores: a wide identity bloom and a white-hot heart.
      for (const glow of part.glows) {
        toWorld(model, glow.at, scratch);
        const heat = this.glow * (1 + 0.6 * state.hover);
        this.addGlow(scratch, scratch, glow.radius * 2.4, this.identity, 0.42 * heat);
        this.addGlow(scratch, scratch, glow.radius * 1.15, WHITE_HOT, 0.55 * heat);
      }
      if (part.travel === 0) {
        continue;
      }
      // While out: a light tether from the seam on the hull to the part's own seam.
      const tether = clamp01(out) * (0.55 + 0.45 * state.hover);
      if (tether > 0.01) {
        scratchB[0] = cy * part.seam[0] - sy * part.seam[1];
        scratchB[1] = sy * part.seam[0] + cy * part.seam[1];
        scratchB[2] = part.seam[2];
        toWorld(model, part.seam, scratch);
        this.addGlow(scratchB, scratch, 0.018, this.identity, 0.32 * tether);
        this.addGlow(scratchB, scratchB, 0.07, this.identity, 0.5 * tether);
        this.addGlow(scratch, scratch, 0.05, WHITE_HOT, 0.35 * tether);
      }
      if (state.hover > 0.01) {
        toWorld(model, part.anchor, scratch);
        this.addGlow(scratch, scratch, part.radius * 0.9, this.identity, 0.12 * state.hover);
      }
      // Seating: a white-hot flash at the seam and a spray of sparks.
      if (!reduced && sinceSeat >= 0 && sinceSeat < HANGAR_MOTION.sparkMs) {
        toWorld(model, part.seam, scratch);
        if (seatFlash > 0) {
          this.addGlow(scratch, scratch, 0.22, WHITE_HOT, 1.1 * seatFlash);
        }
        const count = SPARKS_PER_SEAT + (state.seatAt >= this.finalSeatAt ? 5 : 0);
        for (let k = 0; k < count; k++) {
          const life = HANGAR_MOTION.sparkMs * (0.6 + 0.4 * hash01(index * 31 + k, 7));
          const u = sinceSeat / life;
          if (u >= 1) {
            continue;
          }
          const angle = hash01(index * 31 + k, 11) * Math.PI * 2;
          const speed = 0.0012 + 0.0016 * hash01(index * 31 + k, 13);
          const rise = 0.0008 + 0.0014 * hash01(index * 31 + k, 17);
          const position = (t: number, at: Vec3): Vec3 => {
            at[0] = scratch[0] + Math.cos(angle) * speed * t;
            at[1] = scratch[1] + Math.sin(angle) * speed * t;
            at[2] = Math.max(STAGE_FLOOR_Z, scratch[2] + rise * t - 0.0000032 * t * t);
            return at;
          };
          const head = position(sinceSeat, [0, 0, 0]);
          const tail = position(Math.max(0, sinceSeat - 40), [0, 0, 0]);
          this.addGlow(tail, head, 0.011, SPARK_COLOR, 1.4 * (1 - u));
        }
      }
    }
    const explode = moving > 0 ? outSum / moving : 0;
    const sinceFinal = now - this.finalSeatAt;
    const ringT = !this.explodedState && !reduced ? sinceFinal / HANGAR_MOTION.ringMs : 2;
    const view: StageView = {
      viewProjection: this.vp,
      normalToShade: this.shade,
      width,
      height,
      yaw: this.yaw,
      shakeX: shakeAmount * Math.sin(now * 0.09),
      shakeY: shakeAmount * Math.cos(now * 0.113),
      focalPx,
    };
    return {
      view,
      poses: this.poses,
      glows: this.glowPool,
      glowCount: this.glowCount,
      floor: {
        shadow: {
          x: 0,
          y: 0,
          angle: this.yaw,
          length: this.footprint.length * (1 + 0.3 * explode),
          width: this.footprint.width * (1 + 0.45 * explode),
          strength: HANGAR_FLOOR.shadowAlpha * (1 - 0.3 * explode),
        },
        ring: {
          radius: 0.35 + 1.9 * easeOutCubic(clamp01(ringT)),
          strength: ringT >= 0 && ringT < 1 ? (1 - ringT) ** 2 : 0,
        },
        sweep: reduced ? 9 : sweepPhase(now),
      },
    };
  }
}

/** Column-major perspective * lookAt for the stage camera, aimed at `target`. */
function viewProjection(
  elevation: number,
  target: { x: number; y: number; z: number; distance: number },
  width: number,
  height: number,
  shift: readonly [number, number],
  out: Float32Array
): { right: Vec3; up: Vec3; forward: Vec3 } {
  const distance = target.distance;
  const eye: Vec3 = [
    target.x,
    target.y - distance * Math.cos(elevation),
    target.z + distance * Math.sin(elevation),
  ];
  const forward: Vec3 = [0, Math.cos(elevation), -Math.sin(elevation)];
  const right: Vec3 = [1, 0, 0];
  const up: Vec3 = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  const f = 1 / Math.tan((HANGAR_MOTION.fovDegrees * Math.PI) / 180 / 2);
  const aspect = width / Math.max(1, height);
  const near = 0.2;
  const far = 60;
  const view = [
    [right[0], right[1], right[2], -(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2])],
    [up[0], up[1], up[2], -(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2])],
    [
      -forward[0],
      -forward[1],
      -forward[2],
      forward[0] * eye[0] + forward[1] * eye[1] + forward[2] * eye[2],
    ],
  ] as const;
  const p00 = f / aspect;
  const p11 = f;
  const p22 = (far + near) / (near - far);
  const p23 = (2 * far * near) / (near - far);
  for (let column = 0; column < 4; column++) {
    out[column * 4 + 0] = p00 * (view[0][column] as number);
    out[column * 4 + 1] = p11 * (view[1][column] as number);
    out[column * 4 + 2] = p22 * (view[2][column] as number) + (column === 3 ? p23 : 0);
    out[column * 4 + 3] = -(view[2][column] as number);
    // Lens shift: the model centres on the free stage between the panels.
    out[column * 4 + 0] =
      (out[column * 4 + 0] as number) + shift[0] * (out[column * 4 + 3] as number);
    out[column * 4 + 1] =
      (out[column * 4 + 1] as number) + shift[1] * (out[column * 4 + 3] as number);
  }
  return { right, up, forward };
}

interface ScreenPoint {
  x: number;
  y: number;
  depth: number;
}

/** Project a model-space point through `model` then the view; returns CSS pixels and view depth. */
export function projectModelPoint(
  view: StageView,
  model: Float32Array,
  x: number,
  y: number,
  z: number,
  out: ScreenPoint
): boolean {
  const wx =
    (model[0] as number) * x +
    (model[4] as number) * y +
    (model[8] as number) * z +
    (model[12] as number);
  const wy =
    (model[1] as number) * x +
    (model[5] as number) * y +
    (model[9] as number) * z +
    (model[13] as number);
  const wz =
    (model[2] as number) * x +
    (model[6] as number) * y +
    (model[10] as number) * z +
    (model[14] as number);
  return projectWorldPoint(view, wx, wy, wz, out);
}

export function projectWorldPoint(
  view: StageView,
  wx: number,
  wy: number,
  wz: number,
  out: ScreenPoint
): boolean {
  const m = view.viewProjection;
  const cx =
    (m[0] as number) * wx + (m[4] as number) * wy + (m[8] as number) * wz + (m[12] as number);
  const cyy =
    (m[1] as number) * wx + (m[5] as number) * wy + (m[9] as number) * wz + (m[13] as number);
  const cw =
    (m[3] as number) * wx + (m[7] as number) * wy + (m[11] as number) * wz + (m[15] as number);
  if (cw <= 0.01) {
    return false;
  }
  out.x = ((cx / cw) * 0.5 + 0.5) * view.width + view.shakeX;
  out.y = (0.5 - (cyy / cw) * 0.5) * view.height + view.shakeY;
  out.depth = cw;
  return true;
}

function inside(px: number, py: number, a: ScreenPoint, b: ScreenPoint, c: ScreenPoint): boolean {
  const d1 = (px - b.x) * (a.y - b.y) - (a.x - b.x) * (py - b.y);
  const d2 = (px - c.x) * (b.y - c.y) - (b.x - c.x) * (py - c.y);
  const d3 = (px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y);
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

/** The nearest part under a CSS-pixel point, or null. */
export function pickPart(
  parts: readonly StagePart[],
  poses: readonly PartPose[],
  view: StageView,
  px: number,
  py: number
): number | null {
  const a = { x: 0, y: 0, depth: 0 };
  const b = { x: 0, y: 0, depth: 0 };
  const c = { x: 0, y: 0, depth: 0 };
  let best: number | null = null;
  let bestDepth = Infinity;
  for (const [index, part] of parts.entries()) {
    const model = (poses[index] as PartPose).model;
    const v = part.vertices;
    for (let i = 0; i < v.length; i += 24) {
      if (
        !projectModelPoint(
          view,
          model,
          v[i] as number,
          v[i + 1] as number,
          v[i + 2] as number,
          a
        ) ||
        !projectModelPoint(
          view,
          model,
          v[i + 8] as number,
          v[i + 9] as number,
          v[i + 10] as number,
          b
        ) ||
        !projectModelPoint(
          view,
          model,
          v[i + 16] as number,
          v[i + 17] as number,
          v[i + 18] as number,
          c
        )
      ) {
        continue;
      }
      if (inside(px, py, a, b, c)) {
        const depth = (a.depth + b.depth + c.depth) / 3;
        if (depth < bestDepth) {
          bestDepth = depth;
          best = index;
        }
      }
    }
  }
  return best;
}
