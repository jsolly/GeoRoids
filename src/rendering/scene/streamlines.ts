/**
 * Streamlines: while a pilot rides the contour current (a speed bonus from
 * flying along the grain, or a Contour Lock), three tapered ribbons peel off
 * each wing and trail behind it along the path flown, easing slightly apart as
 * they age and fading out over a little over half a second. They are
 * world-fixed floor light: they trace the curve the ship actually flew, and the
 * young part of each wake is a floor light that briefly brightens the contours
 * it passes. Samples live in one preallocated ring per pilot; nothing allocates
 * per frame once a pilot has been seen.
 */

import { FLOOR_LIGHT } from './floorLook';
import { type LineLook, pushFloorLight, pushLine, type SceneFrame } from './sceneFrame';
import type { Rgb } from './shading';

const STREAMLINE = {
  /** A sample fades from full to nothing over this many effects-clock seconds. */
  lifeSeconds: 0.56,
  /**
   * Wakes per side, inner to outer: lateral offset and aft offset in hull radii,
   * how fast the wake drifts outward (world units per second of age), peak
   * alpha, core half width and glow radius (world units).
   */
  lanes: [
    { offset: 0.45, aft: 0.6, spread: 7, alpha: 1, halfWidth: 1.6, glow: 6 },
    {
      offset: 1,
      aft: 0.35,
      spread: 15,
      alpha: 0.78,
      halfWidth: 1.15,
      glow: 4.5,
    },
    {
      offset: 1.6,
      aft: 0.1,
      spread: 26,
      alpha: 0.52,
      halfWidth: 0.8,
      glow: 3.2,
    },
  ],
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
   * the ribbons skip that joint: offset ribbons across a hard corner would cut
   * across the path as a comb of stubs.
   */
  cornerCos: 0.85,
  /** The wake starts this far toward white from the pilot's color. */
  whiteMix: 0.3,
  /** Ring capacity per pilot: enough samples for one life at 240 Hz. */
  samples: 128,
} as const;

type Lane = (typeof STREAMLINE.lanes)[number];

/** time, signed strength, x, y, forward x, forward y. */
const STRIDE = 6;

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
    this.lastX = x;
    this.lastY = y;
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
    }
    d[o + 4] = this.headingX;
    d[o + 5] = this.headingY;
    this.head = (this.head + 1) % STREAMLINE.samples;
    this.count = Math.min(this.count + 1, STREAMLINE.samples);
    this.joined = true;
  }
}

const look: LineLook = { color: [1, 1, 1], halfWidth: 1, glow: 3, alpha: 1, occlusion: 0 };
const ends = new Float32Array(4);

/**
 * Where `lane` on `side` (+1 or -1) of the sample at `o` lies once it is `age`
 * seconds old, written to `ends[at]` and `ends[at + 1]`.
 */
function lanePoint(
  d: Float32Array,
  o: number,
  lane: Lane,
  side: number,
  radius: number,
  age: number,
  at: number
): void {
  const forwardX = d[o + 4] as number;
  const forwardY = d[o + 5] as number;
  const lateral = side * (lane.offset * radius + lane.spread * age);
  ends[at] = (d[o + 2] as number) - forwardX * lane.aft * radius - forwardY * lateral;
  ends[at + 1] = (d[o + 3] as number) - forwardY * lane.aft * radius + forwardX * lateral;
}

export class StreamlineTrails {
  private readonly trails = new Map<string, Trail>();
  private generation = 0;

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
    for (const [id, trail] of this.trails) {
      if (trail.count === 0) {
        if (trail.seen !== this.generation) {
          this.trails.delete(id);
        }
        continue;
      }
      const d = trail.data;
      let newer = (trail.head - 1 + STREAMLINE.samples) % STREAMLINE.samples;
      let live = 1;
      for (let n = 1; n < trail.count; n++) {
        const older = (newer - 1 + STREAMLINE.samples) % STREAMLINE.samples;
        const a = newer * STRIDE;
        const b = older * STRIDE;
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
        const newerStrength = d[a + 1] as number;
        const turn =
          (d[a + 4] as number) * (d[b + 4] as number) + (d[a + 5] as number) * (d[b + 5] as number);
        if (newerStrength > 0 && turn >= STREAMLINE.cornerCos) {
          // Fade with the older end's age; the wake also thins as it dies.
          const fade = (1 - age / life) ** 1.6 * newerStrength;
          look.color = trail.color;
          for (const lane of STREAMLINE.lanes) {
            look.alpha = lane.alpha * fade;
            look.halfWidth = lane.halfWidth * (0.35 + 0.65 * fade);
            look.glow = lane.glow;
            for (let side = -1; side <= 1; side += 2) {
              lanePoint(d, a, lane, side, trail.radius, newerAge, 0);
              lanePoint(d, b, lane, side, trail.radius, age, 2);
              const ax = (ends[0] as number) + shiftX;
              const ay = (ends[1] as number) + shiftY;
              const bx = (ends[2] as number) + shiftX;
              const by = (ends[3] as number) + shiftY;
              if (frame.isVisible((ax + bx) / 2, (ay + by) / 2, 40)) {
                pushLine(frame, 'floor', ax, ay, bx, by, look);
              }
            }
          }
        }
        newer = older;
      }
      // Samples older than one life are gone; a wake whose newest sample died is gone whole.
      const newest = d[
        ((trail.head - 1 + STREAMLINE.samples) % STREAMLINE.samples) * STRIDE
      ] as number;
      trail.count = time - newest > life ? 0 : Math.min(trail.count, live);
    }
    this.generation += 1;
  }

  clear(): void {
    this.trails.clear();
  }
}
