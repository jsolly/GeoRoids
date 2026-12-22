/**
 * Streamlines: while a pilot rides the contour current (a speed bonus from
 * flying along the grain, or a Contour Lock), light ribbons peel off both
 * wings and trail behind it along the path flown: narrow where they leave the
 * hull, fullest a moment later, then tapering to nothing as they ease apart
 * and fade over a little over half a second. A faster ship lays longer,
 * brighter ribbons, and more of them. They are world-fixed light on the floor,
 * and the young part of each wake is a floor light that briefly brightens the
 * contours it passes.
 *
 * The path flown is never the raw frame samples: a long step (a slow frame)
 * is walked along the terrain level the ship rode, then the whole path is
 * resampled evenly by distance and smoothed, so a ribbon bends as one curve at
 * any frame rate. Where the path turns tighter than a lane is wide, the lanes
 * on the inner side fade out instead of folding over themselves,
 * and the lanes sweeping round the outside are cut finer. Samples live in one preallocated ring per pilot; nothing
 * allocates per frame once a pilot has been seen.
 */

import { type SurfaceSample, sampleSurface } from '../../../shared/heightfield';
import { getTerrainField } from '../../../shared/terrainField';
import { FLOOR_LIGHT } from './floorLook';
import { pushFloorLight, pushRibbonCurve, type RibbonKnot, type SceneFrame } from './sceneFrame';
import type { Rgb } from './shading';

const STREAMLINE = {
  /** A sample fades from full to nothing over this many effects-clock seconds. */
  lifeSeconds: 0.56,
  /**
   * Ribbons per side, inner to outer: lateral offset and aft offset in hull radii,
   * how fast the ribbon drifts outward (world units per second of age), peak
   * alpha and half width (hull radii), and the pace at which it starts to show.
   */
  lanes: [
    { offset: 0.5, aft: 0.7, spread: 10, alpha: 1.3, halfWidth: 0.2, from: 0 },
    { offset: 1.02, aft: 0.45, spread: 20, alpha: 1.15, halfWidth: 0.15, from: 0 },
    { offset: 1.55, aft: 0.3, spread: 34, alpha: 0.9, halfWidth: 0.11, from: 0.45 },
    { offset: 2.1, aft: 0.15, spread: 50, alpha: 0.65, halfWidth: 0.08, from: 0.7 },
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
  fullSpeed: 250,
  slowShare: 0.45,
  fastShare: 1.25,
  /** Wake ages (seconds) whose points light the contours around them. */
  lightAges: [0.08, 0.26],
  /** Below this ride strength a pilot leaves no wake. */
  minStrength: 0.06,
  /**
   * A sample is at least as old as its distance behind the ship over this speed (world units per
   * second), so the capped effects clock of a slow frame cannot stretch a wake.
   */
  longestSpeed: 280,
  /** A jump longer than this that no terrain level explains (a respawn) breaks the wake. */
  breakDistance: 180,
  /** A new sample waits until the hull has moved this far (world units). */
  minStep: 3,
  /**
   * A longer step than this is walked along the terrain level under it, `walkStep` at a time and
   * at most `walkSteps` of them, arriving within `arrive` of its end.
   */
  longStep: 12,
  walkStep: 5,
  walkSteps: 90,
  arrive: 8,
  /** The path is resampled this far apart (world units), then smoothed this many times. */
  spacing: 4,
  smoothing: 6,
  /** The ribbons taper to a point over this distance (world units) at both ends of a wake. */
  capLength: 40,
  /** A lane keeps its outer edge within this share of the turn's radius on its inner side. */
  innerShare: 0.85,
  /** A lane inside a bend shows fully with this many times its reach in room, and not at all with one. */
  roomy: 1.6,
  /** A bend's room reaches this many path points either side of it, so lanes fade in and out. */
  easePoints: 9,
  /** The wake starts this far toward white from the pilot's color. */
  whiteMix: 0.3,
  /** Ring capacity per pilot: enough samples for one life at 240 Hz. */
  samples: 160,
  /** The most resampled points one wake carries. */
  points: 150,
} as const;

/** time, signed strength, x, y, speed, distance flown. */
const STRIDE = 6;

const surface: SurfaceSample = { height: 0, slopeX: 0, slopeY: 0 };
/** The way a level runs at the last point asked about, and the slide back onto it. */
const heading = { x: 0, y: 0, slideX: 0, slideY: 0 };
/** The points walked between two frames, `walked` of them (the last is where the step ended). */
const walkX = new Float64Array(STREAMLINE.walkSteps + 1);
const walkY = new Float64Array(STREAMLINE.walkSteps + 1);

/**
 * Walk from `a` to `b` along the terrain level between them, `way` round it, into `walkX` and
 * `walkY`; returns how many points it took, or 0 when that way does not lead there.
 */
function walkLevel(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  way: number,
  scale: number
): number {
  const field = getTerrainField();
  const { walkStep, walkSteps, arrive } = STREAMLINE;
  const from = sampleSurface(field, ax / scale, ay / scale, surface).height;
  const rise = sampleSurface(field, bx / scale, by / scale, surface).height - from;
  const chord = Math.hypot(bx - ax, by - ay);
  let x = ax;
  let y = ay;
  for (let n = 0; n < walkSteps; n++) {
    if (Math.hypot(bx - x, by - y) < arrive) {
      walkX[n] = bx;
      walkY[n] = by;
      return n + 1;
    }
    const target = from + rise * Math.min(1, (n * walkStep) / chord);
    // Half a step for the bend's own direction, then the whole step along it and back on level.
    if (
      !faceLevel(x, y, way, target, scale) ||
      !faceLevel(x + (heading.x * walkStep) / 2, y + (heading.y * walkStep) / 2, way, target, scale)
    ) {
      return 0;
    }
    x += heading.x * walkStep + heading.slideX;
    y += heading.y * walkStep + heading.slideY;
    walkX[n] = x;
    walkY[n] = y;
  }
  return 0;
}

/**
 * Set `heading` to the level's direction at a point and the slide that brings the point onto
 * `height`; false on ground too flat to have a direction.
 */
function faceLevel(x: number, y: number, way: number, height: number, scale: number): boolean {
  sampleSurface(getTerrainField(), x / scale, y / scale, surface);
  const steep = Math.hypot(surface.slopeX, surface.slopeY);
  if (steep < 3e-5) {
    return false;
  }
  heading.x = (-surface.slopeY * way) / steep;
  heading.y = (surface.slopeX * way) / steep;
  const most = STREAMLINE.walkStep / 2;
  const slide = Math.max(-most, Math.min(most, ((height - surface.height) / steep) * scale));
  heading.slideX = (surface.slopeX / steep) * slide;
  heading.slideY = (surface.slopeY / steep) * slide;
  return true;
}

class Trail {
  readonly data = new Float64Array(STREAMLINE.samples * STRIDE);
  head = 0;
  count = 0;
  radius = 1;
  color: Rgb = [1, 1, 1];
  /** False while the pilot is not riding: the next sample starts a new wake. */
  joined = false;
  seen = 0;
  private flown = 0;
  private lastX = 0;
  private lastY = 0;
  private lastTime = 0;

  constructor(private readonly scale: number) {}

  push(time: number, strength: number, x: number, y: number): void {
    const step = Math.hypot(x - this.lastX, y - this.lastY);
    const walked = this.joined && step > STREAMLINE.longStep ? this.walk(x, y) : 0;
    if (this.count > 0 && step > STREAMLINE.breakDistance && walked === 0) {
      this.count = 0;
      this.joined = false;
    }
    if (!this.joined) {
      // A negative strength marks a wake's first sample: nothing joins it to the one before.
      this.write(time, -strength, x, y, 0);
      this.joined = true;
      return;
    }
    if (step < STREAMLINE.minStep) {
      return;
    }
    const from = this.lastTime;
    const speed = time > from ? step / (time - from) : 0;
    for (let n = 0; n + 1 < walked; n++) {
      const at = from + ((time - from) * (n + 1)) / walked;
      this.append(at, strength, walkX[n] as number, walkY[n] as number, speed);
    }
    this.append(time, strength, x, y, speed);
  }

  /** The level walked from the last sample to (`x`, `y`), whichever way round is shorter. */
  private walk(x: number, y: number): number {
    const back = walkLevel(this.lastX, this.lastY, x, y, -1, this.scale);
    const forth = walkLevel(this.lastX, this.lastY, x, y, 1, this.scale);
    // The buffers hold the forward walk; walk back again only when that way is the one.
    return back > 0 && (forth === 0 || back < forth)
      ? walkLevel(this.lastX, this.lastY, x, y, -1, this.scale)
      : forth;
  }

  private append(time: number, strength: number, x: number, y: number, speed: number): void {
    this.flown += Math.hypot(x - this.lastX, y - this.lastY);
    this.write(time, strength, x, y, speed);
  }

  private write(time: number, strength: number, x: number, y: number, speed: number): void {
    const o = this.head * STRIDE;
    const d = this.data;
    d[o] = time;
    d[o + 1] = strength;
    d[o + 2] = x;
    d[o + 3] = y;
    d[o + 4] = speed;
    d[o + 5] = this.flown;
    this.lastX = x;
    this.lastY = y;
    this.lastTime = time;
    this.head = (this.head + 1) % STREAMLINE.samples;
    this.count = Math.min(this.count + 1, STREAMLINE.samples);
  }
}

function emptyKnot(): RibbonKnot {
  return { x: 0, y: 0, nx: 0, ny: 1, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 };
}

const knotA = emptyKnot();
const knotB = emptyKnot();

/** Room on the open side of a bend, and along a straight: more than any lane asks for. */
const WIDE_OPEN = 160;

/** One wake's path, newest point first, evenly spaced and smoothed. */
class WakePath {
  count = 0;
  readonly x = new Float64Array(STREAMLINE.points);
  readonly y = new Float64Array(STREAMLINE.points);
  readonly nx = new Float64Array(STREAMLINE.points);
  readonly ny = new Float64Array(STREAMLINE.points);
  readonly time = new Float64Array(STREAMLINE.points);
  readonly strength = new Float64Array(STREAMLINE.points);
  readonly speed = new Float64Array(STREAMLINE.points);
  /** Distance behind the newest point. */
  readonly back = new Float64Array(STREAMLINE.points);
  /** How far a lane's outer edge may sit to the left and to the right of the path. */
  readonly left = new Float64Array(STREAMLINE.points);
  readonly right = new Float64Array(STREAMLINE.points);
  private readonly scratch = new Float64Array(STREAMLINE.points);

  /** Seconds since the ship passed point `k`, by the clock or by the distance since. */
  age(k: number, time: number): number {
    const flown = (this.back[k] as number) / STREAMLINE.longestSpeed;
    return Math.max(0, time - (this.time[k] as number), flown);
  }

  add(data: Float64Array, a: number, b: number, share: number, back: number): void {
    const k = this.count;
    const mix = (field: number) => {
      const from = data[a + field] as number;
      return from + ((data[b + field] as number) - from) * share;
    };
    this.time[k] = mix(0);
    this.strength[k] =
      Math.abs(data[a + 1] as number) * (1 - share) + Math.abs(data[b + 1] as number) * share;
    this.x[k] = mix(2);
    this.y[k] = mix(3);
    // A wake's first sample has no speed of its own.
    this.speed[k] = (data[b + 1] as number) < 0 ? (data[a + 4] as number) : mix(4);
    this.back[k] = back;
    this.count = k + 1;
  }

  /** Round the path, then find its normals and how much room each side has at every bend. */
  settle(): void {
    const { x, y, nx, ny, left, right, back } = this;
    const last = this.count - 1;
    for (let pass = 0; pass < STREAMLINE.smoothing; pass++) {
      let px = x[0] as number;
      let py = y[0] as number;
      for (let k = 1; k < last; k++) {
        const cx = x[k] as number;
        const cy = y[k] as number;
        x[k] = (px + 2 * cx + (x[k + 1] as number)) / 4;
        y[k] = (py + 2 * cy + (y[k + 1] as number)) / 4;
        px = cx;
        py = cy;
      }
    }
    for (let k = 0; k <= last; k++) {
      const a = Math.max(0, k - 1);
      const b = Math.min(last, k + 1);
      const dx = (x[a] as number) - (x[b] as number);
      const dy = (y[a] as number) - (y[b] as number);
      const length = Math.hypot(dx, dy) || 1;
      nx[k] = -dy / length;
      ny[k] = dx / length;
    }
    for (let k = 0; k <= last; k++) {
      const a = Math.max(0, k - 1);
      const b = Math.min(last, k + 1);
      const run = Math.max(1e-6, (back[b] as number) - (back[a] as number));
      // Turning toward +normal going forward: that side is the inner one.
      const turn = (nx[b] as number) * (ny[a] as number) - (ny[b] as number) * (nx[a] as number);
      const room = (STREAMLINE.innerShare * run) / Math.max(1e-6, Math.abs(turn));
      left[k] = turn > 0 ? Math.min(WIDE_OPEN, room) : WIDE_OPEN;
      right[k] = turn < 0 ? Math.min(WIDE_OPEN, room) : WIDE_OPEN;
    }
    this.easeRoom(left, last);
    this.easeRoom(right, last);
  }

  /**
   * Spread each bend's room along the path: the least room within reach of a point, averaged
   * twice over half that reach, so a lane narrows into a bend and out of it with no notch and
   * never has more room than the bend allows.
   */
  private easeRoom(room: Float64Array, last: number): void {
    const { easePoints } = STREAMLINE;
    const { scratch } = this;
    for (let k = 0; k <= last; k++) {
      let least = WIDE_OPEN;
      for (let n = Math.max(0, k - easePoints); n <= Math.min(last, k + easePoints); n++) {
        least = Math.min(least, room[n] as number);
      }
      scratch[k] = least;
    }
    average(scratch, room, last);
    average(room, scratch, last);
    for (let k = 0; k <= last; k++) {
      room[k] = scratch[k] as number;
    }
  }
}

/** Fill `to` with `from` averaged over half a bend's easing either side of each point. */
function average(from: Float64Array, to: Float64Array, last: number): void {
  const half = Math.floor(STREAMLINE.easePoints / 2);
  for (let k = 0; k <= last; k++) {
    let sum = 0;
    for (let n = k - half; n <= k + half; n++) {
      sum += from[Math.max(0, Math.min(last, n))] as number;
    }
    to[k] = sum / (2 * half + 1);
  }
}

type Lane = (typeof STREAMLINE.lanes)[number];

/** The knot of `lane` on `side` (+1 left, -1 right) at point `k` of the path at `time`. */
function laneKnot(
  path: WakePath,
  k: number,
  lane: Lane,
  side: number,
  trail: Trail,
  time: number,
  out: RibbonKnot
): RibbonKnot {
  const look = STREAMLINE;
  const { radius, color } = trail;
  const age = path.age(k, time);
  const life = Math.max(0, 1 - age / look.lifeSeconds);
  const strength = path.strength[k] as number;
  const pace = Math.min(
    look.fastShare,
    Math.max(look.slowShare, (path.speed[k] as number) / look.fullSpeed)
  );
  const back = path.back[k] as number;
  const end = path.back[path.count - 1] as number;
  const cap = Math.min(
    1,
    Math.max(0, Math.min(back - lane.aft * radius, end - back) / look.capLength)
  );
  const taper = cap * (2 - cap);
  const grow = Math.min(1, look.birthWidth + ((1 - look.birthWidth) * age) / look.fullAt);
  const half = lane.halfWidth * radius * grow * life ** 0.7 * (0.75 + 0.25 * pace) * taper;
  const room = ((side > 0 ? path.left[k] : path.right[k]) as number) - half;
  const reach = lane.offset * radius + lane.spread * age;
  const lateral = side * reach;
  out.nx = path.nx[k] as number;
  out.ny = path.ny[k] as number;
  out.x = (path.x[k] as number) + out.nx * lateral;
  out.y = (path.y[k] as number) + out.ny * lateral;
  out.halfWidth = half;
  out.heat = Math.max(0, 1 - age / look.hotSeconds) * strength * look.hot;
  out.r = color[0];
  out.g = color[1];
  out.b = color[2];
  const shown = lane.from > 0 ? Math.min(1, Math.max(0, (pace - lane.from) / 0.3)) : 1;
  // A lane on the inside of a bend dies away before it runs out of room to follow its own curve.
  const eased = Math.min(1, Math.max(0, (room / reach - 1) / (look.roomy - 1)));
  const open = eased * eased * (3 - 2 * eased);
  out.alpha = lane.alpha * life ** 1.6 * strength * pace * shown * taper * open;
  return out;
}

export class StreamlineTrails {
  private readonly trails = new Map<string, Trail>();
  private readonly path = new WakePath();
  private generation = 0;

  /** `scale` is how large the terrain is drawn: 1 in the game, less in the Wiki media. */
  constructor(private readonly scale = 1) {}

  /** Record where pilot `id` is this frame; strength 0..1 is how hard it rides the current. */
  record(
    id: string,
    time: number,
    strength: number,
    x: number,
    y: number,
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
      trail = new Trail(this.scale);
      this.trails.set(id, trail);
    }
    trail.seen = this.generation;
    trail.radius = radius;
    const white = STREAMLINE.whiteMix;
    trail.color[0] = color[0] + (1 - color[0]) * white;
    trail.color[1] = color[1] + (1 - color[1]) * white;
    trail.color[2] = color[2] + (1 - color[2]) * white;
    trail.push(time, Math.min(1, strength), x, y);
  }

  /**
   * Push every live wake as ribbons and floor light, then forget pilots gone for a
   * whole life. The Wiki media scrolls its world under a fixed ship, so it
   * shifts the wakes by (`shiftX`, `shiftY`); the game passes none.
   */
  emit(frame: SceneFrame, shiftX = 0, shiftY = 0): void {
    const time = frame.time;
    const ring = STREAMLINE.samples;
    for (const [id, trail] of this.trails) {
      if (trail.count === 0) {
        if (trail.seen !== this.generation) {
          this.trails.delete(id);
        }
        continue;
      }
      const d = trail.data;
      const path = this.path;
      let live = 0;
      path.count = 0;
      for (let n = 0; n < trail.count; n++) {
        const o = ((trail.head - 1 - n + 2 * ring) % ring) * STRIDE;
        const age = time - (d[o] as number);
        const flown = path.count > 0 ? this.newest - (d[o + 5] as number) : 0;
        if (age < 0 || Math.max(age, flown / STREAMLINE.longestSpeed) > STREAMLINE.lifeSeconds) {
          break;
        }
        live += 1;
        const older = ((trail.head - 2 - n + 2 * ring) % ring) * STRIDE;
        const opens = (d[o + 1] as number) < 0;
        if (opens || n + 1 >= trail.count) {
          this.ribbons(frame, trail, shiftX, shiftY);
          path.count = 0;
          continue;
        }
        this.follow(d, o, older);
      }
      this.ribbons(frame, trail, shiftX, shiftY);
      trail.count = live;
    }
    this.generation += 1;
  }

  /**
   * Add the path from sample `a` back to the older sample `b`: one point wherever the distance
   * flown crosses a multiple of the spacing, so points stay put in the world as the wake grows.
   */
  private follow(d: Float64Array, a: number, b: number): void {
    const { path } = this;
    const newest = d[a + 5] as number;
    const oldest = d[b + 5] as number;
    if (path.count === 0) {
      this.newest = newest;
      path.add(d, a, b, 0, 0);
    }
    const run = newest - oldest;
    if (run < 1e-6) {
      return;
    }
    const { spacing, points } = STREAMLINE;
    for (
      let at = Math.ceil(newest / spacing - 1) * spacing;
      at >= oldest && path.count < points;
      at -= spacing
    ) {
      const back = this.newest - at;
      if (back > (path.back[path.count - 1] as number) + spacing * 0.3) {
        path.add(d, a, b, (newest - at) / run, back);
      }
    }
  }

  /** Distance flown at the newest point of the wake being followed. */
  private newest = 0;

  /** Smooth the gathered path and push its ribbons and floor lights. */
  private ribbons(frame: SceneFrame, trail: Trail, shiftX: number, shiftY: number): void {
    const { path } = this;
    if (path.count < 4) {
      return;
    }
    const time = frame.time;
    path.settle();
    for (let k = 1; k < path.count; k++) {
      const x = (path.x[k] as number) + shiftX;
      const y = (path.y[k] as number) + shiftY;
      const newerAge = path.age(k - 1, time);
      const age = path.age(k, time);
      for (const lit of STREAMLINE.lightAges) {
        if (newerAge < lit && age >= lit) {
          const wake = FLOOR_LIGHT.wake;
          pushFloorLight(frame, x, y, {
            color: trail.color,
            reach: wake.reach,
            intensity:
              wake.intensity * (1 - lit / STREAMLINE.lifeSeconds) * (path.strength[k] as number),
          });
        }
      }
      if (!frame.isVisible(x, y, trail.radius * 4)) {
        continue;
      }
      for (const lane of STREAMLINE.lanes) {
        for (let side = -1; side <= 1; side += 2) {
          laneKnot(path, k - 1, lane, side, trail, time, knotA);
          laneKnot(path, k, lane, side, trail, time, knotB);
          if (knotA.alpha > 0.004 || knotB.alpha > 0.004) {
            knotA.x += shiftX;
            knotA.y += shiftY;
            knotB.x += shiftX;
            knotB.y += shiftY;
            pushRibbonCurve(frame, knotA, knotB);
          }
        }
      }
    }
  }

  clear(): void {
    this.trails.clear();
  }
}
