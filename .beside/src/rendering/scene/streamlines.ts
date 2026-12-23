/**
 * Streamlines: while a pilot rides the contour current (a speed bonus from
 * flying along the grain, or a Contour Lock), three light ribbons peel off
 * each wing and trail behind it along the path flown: hot and narrow where
 * they leave the hull, fullest a moment later, then tapering to nothing as
 * they ease apart and fade over a little over half a second. A faster ship
 * lays longer, brighter ribbons. They are world-fixed light on the floor:
 * they bend with the curve the ship actually flew, and the young part of each
 * wake is a floor light that briefly brightens the contours it passes.
 * Samples live in one preallocated ring per pilot; nothing allocates per frame
 * once a pilot has been seen.
 */

import { FLOOR_LIGHT } from './floorLook';
import { pushFloorLight, pushRibbonSegment, type RibbonKnot, type SceneFrame } from './sceneFrame';
import type { Rgb } from './shading';

const STREAMLINE = {
  /** A sample fades from full to nothing over this many effects-clock seconds. */
  lifeSeconds: 0.56,
  /**
   * Wakes per side, inner to outer: lateral offset and aft offset in hull radii,
   * how fast the wake drifts outward (world units per second of age), peak
   * alpha and peak half width (hull radii).
   */
  lanes: [
    { offset: 0.42, aft: 0.6, spread: 8, alpha: 0.95, halfWidth: 0.24 },
    { offset: 0.95, aft: 0.35, spread: 17, alpha: 0.7, halfWidth: 0.17 },
    { offset: 1.55, aft: 0.1, spread: 28, alpha: 0.48, halfWidth: 0.12 },
  ],
  /** A ribbon leaves the hull at this share of its width and reaches full width this old (s). */
  birthWidth: 0.3,
  fullAt: 0.07,
  /** The white-hot core shows on samples younger than this (s), at most this strong. */
  hotSeconds: 0.12,
  hot: 0.45,
  /**
   * Speed (world units per second) at which a ribbon is at full brightness and
   * width; slower ribbons dim and thin toward `slowShare`, faster ones grow to `fastShare`.
   */
  fullSpeed: 520,
  slowShare: 0.45,
  fastShare: 1.25,
  /** Wake ages (seconds) whose points light the contours around them. */
  lightAges: [0.08, 0.26],
  /** Below this ride strength a pilot leaves no wake. */
  minStrength: 0.06,
  /** A jump longer than this between frames (a respawn or a teleport) breaks the wake. */
  breakDistance: 180,
  /**
   * A new sample waits until the hull has moved this far (world units), and the
   * wake runs along that motion rather than the nose: a ship turning in place
   * leaves no wake, never a fan of spokes.
   */
  minStep: 5,
  /**
   * Each sample's heading eases toward the motion by this share, so the ribbons'
   * sideways offsets turn with the path instead of snapping at a sharp turn.
   */
  headingBlend: 0.45,
  /**
   * Where two neighbouring samples' headings differ by more than this (cosine),
   * or the step between them leaves the eased heading by as much (a hop to
   * another rail or a snap turn), the ribbons skip that joint: offset ribbons
   * across a hard corner would cut across the path as a comb of stubs.
   */
  cornerCos: 0.85,
  /** Either side of such a cut, and where a wake begins, the ribbons taper to a point over this many samples. */
  capSamples: 4,
  /** The wake starts this far toward white from the pilot's color. */
  whiteMix: 0.3,
  /** Ring capacity per pilot: enough samples for one life at 240 Hz. */
  samples: 128,
} as const;

type Lane = (typeof STREAMLINE.lanes)[number];

/** time, signed strength, x, y, forward x, forward y, speed, radius of the path's turn. */
const STRIDE = 8;

class Trail {
  readonly data = new Float32Array(STREAMLINE.samples * STRIDE);
  head = 0;
  count = 0;
  radius = 1;
  color: Rgb = [1, 1, 1];
  /** False while the pilot is not riding: the next sample starts a new wake. */
  joined = false;
  seen = 0;
  private lastX = 0;
  private lastY = 0;
  private lastTime = 0;
  private stepX = 1;
  private stepY = 0;
  private headingX = 1;
  private headingY = 0;

  push(time: number, strength: number, x: number, y: number, angle: number): void {
    const dx = x - this.lastX;
    const dy = y - this.lastY;
    const step = Math.hypot(dx, dy);
    if (this.count > 0 && step > STREAMLINE.breakDistance) {
      this.count = 0;
      this.joined = false;
    }
    if (this.joined && step < STREAMLINE.minStep) {
      return;
    }
    const speed = this.joined && time > this.lastTime ? step / (time - this.lastTime) : 0;
    // How tightly the path turns here: the step's length over the angle it turned through.
    let turnRadius = Number.POSITIVE_INFINITY;
    if (this.joined && step > 1e-6) {
      const cos = Math.min(1, Math.max(-1, (dx * this.stepX + dy * this.stepY) / step));
      const turned = Math.acos(cos);
      turnRadius = turned > 1e-4 ? step / turned : turnRadius;
      this.stepX = dx / step;
      this.stepY = dy / step;
    }
    this.lastX = x;
    this.lastY = y;
    this.lastTime = time;
    const o = this.head * STRIDE;
    const d = this.data;
    d[o] = time;
    // A negative strength marks the first sample of a wake: no segment joins it to the one before.
    d[o + 1] = this.joined ? strength : -strength;
    d[o + 2] = x;
    d[o + 3] = y;
    // Along the (eased) motion once the wake has one; a fresh wake starts along the nose.
    if (this.joined) {
      const blend = STREAMLINE.headingBlend;
      const hx = this.headingX + (dx / step - this.headingX) * blend;
      const hy = this.headingY + (dy / step - this.headingY) * blend;
      const length = Math.hypot(hx, hy);
      if (length > 1e-6) {
        this.headingX = hx / length;
        this.headingY = hy / length;
      } else {
        this.headingX = dx / step;
        this.headingY = dy / step;
      }
    } else {
      this.headingX = Math.cos(angle);
      this.headingY = -Math.sin(angle);
      this.stepX = this.headingX;
      this.stepY = this.headingY;
    }
    d[o + 4] = this.headingX;
    d[o + 5] = this.headingY;
    d[o + 6] = speed;
    d[o + 7] = Math.min(turnRadius, 1e6);
    this.head = (this.head + 1) % STREAMLINE.samples;
    this.count = Math.min(this.count + 1, STREAMLINE.samples);
    this.joined = true;
  }
}

function emptyKnot(): RibbonKnot {
  return { x: 0, y: 0, nx: 0, ny: 1, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 };
}

const knotA = emptyKnot();
const knotB = emptyKnot();

/**
 * The knot of `lane` on `side` (+1 or -1) at the sample at `o`, once it is
 * `age` seconds old: its position eases outward with age, its width and light
 * follow the ribbon's life and the speed the sample was laid at, and narrow to
 * nothing as `cap` falls to 0 at a cut in the wake.
 */
function laneKnot(
  trail: Trail,
  o: number,
  lane: Lane,
  side: number,
  age: number,
  cap: number,
  shiftX: number,
  shiftY: number,
  out: RibbonKnot
): RibbonKnot {
  const d = trail.data;
  const look = STREAMLINE;
  const forwardX = d[o + 4] as number;
  const forwardY = d[o + 5] as number;
  const radius = trail.radius;
  const lateral = side * (lane.offset * radius + lane.spread * age);
  out.x = (d[o + 2] as number) - forwardX * lane.aft * radius - forwardY * lateral + shiftX;
  out.y = (d[o + 3] as number) - forwardY * lane.aft * radius + forwardX * lateral + shiftY;
  out.nx = -forwardY;
  out.ny = forwardX;
  const life = Math.max(0, 1 - age / look.lifeSeconds);
  const strength = Math.abs(d[o + 1] as number);
  const pace = Math.min(
    look.fastShare,
    Math.max(look.slowShare, (d[o + 6] as number) / look.fullSpeed)
  );
  const grow = Math.min(1, look.birthWidth + ((1 - look.birthWidth) * age) / look.fullAt);
  const taper = cap * (2 - cap);
  out.halfWidth = lane.halfWidth * radius * grow * life ** 0.7 * (0.75 + 0.25 * pace) * taper;
  out.heat = Math.max(0, 1 - age / look.hotSeconds) * strength * look.hot;
  out.r = trail.color[0];
  out.g = trail.color[1];
  out.b = trail.color[2];
  // A lane offset wider than the turn it follows would fold over itself: it fades out instead.
  const offset = Math.abs(lateral);
  const fold = Math.min(1, Math.max(0, ((d[o + 7] as number) - offset) / (2 * offset)));
  out.alpha = lane.alpha * life ** 1.6 * strength * pace * fold * fold * taper;
  return out;
}

export class StreamlineTrails {
  private readonly trails = new Map<string, Trail>();
  private generation = 0;
  /** Per joint of the wake being emitted (1 = it carries ribbon), newest first. */
  private readonly joints = new Uint8Array(STREAMLINE.samples);
  /** Per sample of the wake being emitted: 0 at a cut in the wake, 1 well clear of one. */
  private readonly caps = new Float32Array(STREAMLINE.samples);

  /** Record where pilot `id` is this frame; strength 0..1 is how hard it rides the current. */
  record(
    id: string,
    time: number,
    strength: number,
    x: number,
    y: number,
    angle: number,
    radius: number,
    color: Readonly<Rgb>
  ): void {
    let trail = this.trails.get(id);
    if (strength < STREAMLINE.minStrength) {
      if (trail) {
        trail.joined = false;
        trail.seen = this.generation;
      }
      return;
    }
    if (!trail) {
      trail = new Trail();
      this.trails.set(id, trail);
    }
    trail.seen = this.generation;
    trail.radius = radius;
    const white = STREAMLINE.whiteMix;
    trail.color[0] = color[0] + (1 - color[0]) * white;
    trail.color[1] = color[1] + (1 - color[1]) * white;
    trail.color[2] = color[2] + (1 - color[2]) * white;
    trail.push(time, Math.min(1, strength), x, y, angle);
  }

  /**
   * Push every live wake segment as floor light, then forget pilots gone for a
   * whole life. The Wiki media scrolls its world under a fixed ship, so it
   * shifts the wakes by (`shiftX`, `shiftY`); the game passes none.
   */
  emit(frame: SceneFrame, shiftX = 0, shiftY = 0): void {
    const time = frame.time;
    const life = STREAMLINE.lifeSeconds;
    const ring = STREAMLINE.samples;
    const joints = this.joints;
    const caps = this.caps;
    for (const [id, trail] of this.trails) {
      if (trail.count === 0) {
        if (trail.seen !== this.generation) {
          this.trails.delete(id);
        }
        continue;
      }
      const d = trail.data;
      const head = (trail.head - 1 + ring) % ring;
      // First pass, newest to oldest: which joints carry ribbon, and the wake's floor lights.
      let live = 1;
      for (let n = 1; n < trail.count; n++) {
        const a = ((head - n + 1 + ring) % ring) * STRIDE;
        const b = ((head - n + ring) % ring) * STRIDE;
        const newerAge = time - (d[a] as number);
        const age = time - (d[b] as number);
        if (age > life || age < 0) {
          break;
        }
        live += 1;
        for (const lit of STREAMLINE.lightAges) {
          if (newerAge < lit && age >= lit) {
            const wake = FLOOR_LIGHT.wake;
            pushFloorLight(frame, (d[b + 2] as number) + shiftX, (d[b + 3] as number) + shiftY, {
              color: trail.color,
              reach: wake.reach,
              intensity: wake.intensity * (1 - lit / life) * Math.abs(d[b + 1] as number),
            });
          }
        }
        const turn =
          (d[a + 4] as number) * (d[b + 4] as number) + (d[a + 5] as number) * (d[b + 5] as number);
        const chordX = (d[a + 2] as number) - (d[b + 2] as number);
        const chordY = (d[a + 3] as number) - (d[b + 3] as number);
        const chord = Math.hypot(chordX, chordY);
        // A step far off the eased heading is a hop or a snap turn, not a stretch of path.
        const along =
          chord > 1e-6
            ? (chordX * (d[a + 4] as number) + chordY * (d[a + 5] as number)) / chord
            : 1;
        joints[n] =
          (d[a + 1] as number) > 0 && turn >= STREAMLINE.cornerCos && along >= STREAMLINE.cornerCos
            ? 1
            : 0;
      }
      // Each sample's distance, in samples, to the nearest cut in the wake: the
      // ribbons taper to a point there rather than ending square across the path.
      const reach: number = STREAMLINE.capSamples;
      let run = reach;
      for (let k = 0; k < live; k++) {
        run = k > 0 && joints[k] === 0 ? 0 : Math.min(reach, run + (k > 0 ? 1 : 0));
        caps[k] = run;
      }
      run = reach;
      for (let k = live - 1; k >= 0; k--) {
        run =
          k < live - 1 && joints[k + 1] === 0 ? 0 : Math.min(reach, run + (k < live - 1 ? 1 : 0));
        caps[k] = Math.min(caps[k] as number, run) / reach;
      }
      // Second pass: the ribbons themselves.
      for (let n = 1; n < live; n++) {
        if (joints[n] === 0) {
          continue;
        }
        const a = ((head - n + 1 + ring) % ring) * STRIDE;
        const b = ((head - n + ring) % ring) * STRIDE;
        const midX = ((d[a + 2] as number) + (d[b + 2] as number)) / 2 + shiftX;
        const midY = ((d[a + 3] as number) + (d[b + 3] as number)) / 2 + shiftY;
        if (!frame.isVisible(midX, midY, trail.radius * 3)) {
          continue;
        }
        const newerAge = time - (d[a] as number);
        const age = time - (d[b] as number);
        const capA = caps[n - 1] as number;
        const capB = caps[n] as number;
        for (const lane of STREAMLINE.lanes) {
          for (let side = -1; side <= 1; side += 2) {
            laneKnot(trail, a, lane, side, newerAge, capA, shiftX, shiftY, knotA);
            laneKnot(trail, b, lane, side, age, capB, shiftX, shiftY, knotB);
            pushRibbonSegment(frame, knotA, knotB);
          }
        }
      }
      // Samples older than one life are gone; a wake whose newest sample died is gone whole.
      const newest = d[head * STRIDE] as number;
      trail.count = time - newest > life ? 0 : Math.min(trail.count, live);
    }
    this.generation += 1;
  }

  clear(): void {
    this.trails.clear();
  }
}
