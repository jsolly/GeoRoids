/**
 * Wakes. Every moving pilot pushes a pressure wave through the floor behind it
 * (`WakeSurge`). While it rides the contour current (a speed bonus from
 * flying along the grain, or a Contour Lock), streamlines, light ribbons, also
 * peel off both wings and trail along the path flown: narrow where they leave the
 * hull, fullest a moment later, then tapering to nothing as they ease apart
 * and fade over a little over half a second. They leave the wing ice blue and cool to the
 * violet of contour speed, so they never read as exhaust or as one more contour. In free flight a thin
 * thread off each wingtip shows how fast the hull goes. A faster ship lays longer,
 * brighter ribbons. Beyond the wingtips the light runs down the contours themselves
 * (`railStreaks.ts`), so nothing trails across a line.
 * They are world-fixed light on the floor, and the young part of each streamline
 * wake is a floor light that briefly brightens the contours it passes.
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
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import { FLOOR_LIGHT } from './floorLook';
import {
  CRUISE,
  floorPace,
  WAKE_CROSS_EVERY,
  WAKE_SECONDS,
  type WakePoint,
  WakeSurge,
} from './floorSurge';
import {
  pushFloorLight,
  pushRibbonCurve,
  type RibbonKnot,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

const STREAMLINE = {
  /**
   * A sample laid at cruise, or on the current, fades from full to nothing over this many
   * effects-clock seconds; one laid at a drift is gone in `driftSeconds`, so a wake grows with speed.
   */
  lifeSeconds: 0.6,
  driftSeconds: 0.3,
  /**
   * A free hull's slipstream grows with its share of cruise speed to this power, up to `flatOut`:
   * nothing to speak of at a drift, plain at cruise, longer and brighter yet down a slope or a line.
   */
  curve: 1.3,
  flatOut: 1.5,
  /**
   * Ribbons per side, inner to outer: lateral offset and aft offset in hull radii,
   * how fast the ribbon drifts outward (world units per second of age), peak
   * alpha and half width (hull radii). `cruise` is how much of it shows in plain
   * flight at cruise speed, and `opens` the distance (world units) over which it comes in behind the
   * hull: they are the hull's slipstream, in the pilot's own color. The outermost
   * is a thin thread off the wingtip, clear of the plume, which hides the rest in free flight.
   * Farther out the light keeps to the contours themselves (`RailStreaks`).
   */
  lanes: [
    {
      offset: 0.3,
      aft: 0.85,
      spread: 5,
      alpha: 0.42,
      halfWidth: 0.16,
      cruise: 1.9,
      opens: 40,
    },
    {
      offset: 0.62,
      aft: 0.6,
      spread: 8,
      alpha: 0.6,
      halfWidth: 0.14,
      cruise: 0.96,
      opens: 40,
    },
    {
      offset: 1.02,
      aft: 0.45,
      spread: 14,
      alpha: 0.65,
      halfWidth: 0.075,
      cruise: 1.2,
      opens: 10,
    },
  ],
  /** A ribbon leaves the hull at this share of its width and reaches full width this old (s). */
  birthWidth: 0.3,
  fullAt: 0.07,
  /** The white-hot core shows on samples younger than this (s), at most this strong. */
  hotSeconds: 0.12,
  hot: 0.2,
  /**
   * Speed (world units per second) at which a ribbon is at full brightness and
   * width; slower ribbons dim and thin toward `slowShare`, faster ones grow to `fastShare`.
   */
  fullSpeed: 250,
  slowShare: 0.25,
  fastShare: 1.25,
  /** Wake ages (seconds) whose points light the contours around them. */
  lightAges: [0.2, 0.5],
  /** A ride at least this strong charges, to full over `chargeSeconds`; ribbons then burn this much brighter. */
  chargeFrom: 0.5,
  chargeSeconds: 1.8,
  chargeGain: 0.35,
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
  /** The ribbons taper to a point over this distance (world units) at the far end of a wake. */
  capLength: 40,
  /** A lane keeps its outer edge within this share of the turn's radius on its inner side. */
  innerShare: 0.85,
  /** A lane inside a bend shows fully with this many times its reach in room, and not at all with one. */
  roomy: 1.6,
  /** A bend's room reaches this many path points either side of it, so lanes fade in and out. */
  easePoints: 9,
  /**
   * Streamlines burn in a light of their own, apart from the teal rail and the exhaust: ice blue
   * off the wing, cooling to the violet of contour speed along the ribbon, with a share of the
   * pilot's color so partners' wakes stay theirs.
   */
  young: hexToRgb('#A3B4FF'),
  old: hexToRgb('#7B5CFF'),
  crewShare: 0.28,
  /** Share of a ribbon's life over which it has cooled. */
  coolShare: 0.45,
  /**
   * The ground takes a free wake as it ages: over its life it slides `drift` world units down the
   * slope, breaks into bands along the terraces (`bands` to a contour interval, down to `gap` of
   * its light between them), and on level ground, where nothing breaks it, sinks to `level`.
   * Ground counts as sloped from about `sloped` contour intervals to the world unit.
   */
  ground: { drift: 78, bands: 2, gap: 0.08, level: 0.3, sloped: 0.006 },
  /** Ring capacity per pilot: enough samples for a wake's life at 240 Hz. */
  samples: 240,
  /** The most resampled points one wake carries. */
  points: 150,
} as const;

/**
 * time, strength, x, y, speed, distance flown, 1 for a wake's first sample | the way down there
 * (x, y; shorter on level ground), height in contour intervals.
 */
const STRIDE = 10;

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
  /** The ribbons' color as they leave the wing and once cooled, and the pilot's own. */
  young: Rgb = [1, 1, 1];
  old: Rgb = [1, 1, 1];
  hue: Rgb = [1, 1, 1];
  /** What the floor under the wake makes of that color. */
  cast: Rgb = [1, 1, 1];
  /** When the ride under way began to charge (infinite: none is). */
  private ridingSince = Number.POSITIVE_INFINITY;
  /** When the last ride let go, and how charged it was: its outer lanes die with the wake. */
  private endedAt = Number.NEGATIVE_INFINITY;
  private lastCharge = 0;
  /** False while the pilot flies no hull: the next sample starts a new wake. */
  joined = false;
  seen = 0;
  private flown = 0;
  private lastX = 0;
  private lastY = 0;
  private lastTime = 0;

  constructor(private readonly scale: number) {}

  /** Seconds the ride under way has lasted (0: none is). */
  ridden(time: number): number {
    return this.ridingSince < Number.POSITIVE_INFINITY ? Math.max(0, time - this.ridingSince) : 0;
  }

  /** 0..1: how charged the wake's ride is, or was. */
  charge(time: number): number {
    if (this.ridingSince < Number.POSITIVE_INFINITY) {
      return Math.min(1, Math.max(0, (time - this.ridingSince) / STREAMLINE.chargeSeconds));
    }
    const left = 1 - (time - this.endedAt) / STREAMLINE.lifeSeconds;
    return this.lastCharge * Math.max(0, left);
  }

  /** Note whether a ride is under way at `time`. */
  ride(time: number, riding: boolean): void {
    if (riding) {
      this.ridingSince = Math.min(this.ridingSince, time);
    } else if (this.ridingSince < Number.POSITIVE_INFINITY) {
      this.lastCharge = this.charge(time);
      this.endedAt = time;
      this.ridingSince = Number.POSITIVE_INFINITY;
    }
  }

  push(time: number, strength: number, x: number, y: number): void {
    const step = Math.hypot(x - this.lastX, y - this.lastY);
    const walked = this.joined && step > STREAMLINE.longStep ? this.walk(x, y) : 0;
    if (this.count > 0 && step > STREAMLINE.breakDistance && walked === 0) {
      this.count = 0;
      this.joined = false;
    }
    if (!this.joined || this.count === 0) {
      this.write(time, strength, x, y, 0, true);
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

  private write(
    time: number,
    strength: number,
    x: number,
    y: number,
    speed: number,
    opens = false
  ): void {
    const o = this.head * STRIDE;
    const d = this.data;
    d[o] = time;
    d[o + 1] = strength;
    d[o + 2] = x;
    d[o + 3] = y;
    d[o + 4] = speed;
    d[o + 5] = this.flown;
    d[o + 6] = opens ? 1 : 0;
    const ground = sampleSurface(getTerrainField(), x / this.scale, y / this.scale, surface);
    const toLevels = 1 / (TERRAIN.CONTOUR_INTERVAL * this.scale);
    const steep = Math.hypot(ground.slopeX, ground.slopeY) * toLevels + STREAMLINE.ground.sloped;
    d[o + 7] = (-ground.slopeX * toLevels) / steep;
    d[o + 8] = (-ground.slopeY * toLevels) / steep;
    d[o + 9] = ground.height / TERRAIN.CONTOUR_INTERVAL;
    this.lastX = x;
    this.lastY = y;
    this.lastTime = time;
    this.head = (this.head + 1) % STREAMLINE.samples;
    this.count = Math.min(this.count + 1, STREAMLINE.samples);
  }
}

/**
 * The light of the current for a pilot of `color`, into `out`: ice white as it leaves the wing,
 * the violet of contour speed once it has `cooled` (0..1), with a share of the pilot's own.
 */
export function streamlineColor(color: Readonly<Rgb>, cooled: number, out: Rgb): void {
  const { young, old, crewShare } = STREAMLINE;
  for (let c = 0; c < 3; c++) {
    const flow = (young[c] as number) + ((old[c] as number) - (young[c] as number)) * cooled;
    out[c] = flow + ((color[c] as number) - flow) * crewShare;
  }
}

const knotA = ribbonKnot(1);
const knotB = ribbonKnot(1);

const wakePoint: WakePoint = {
  x: 0,
  y: 0,
  nx: 0,
  ny: 1,
  age: 0,
  speed: 0,
  radius: 1,
  left: 1,
};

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
  /** The way down under each point, and its height in contour intervals. */
  readonly fallX = new Float64Array(STREAMLINE.points);
  readonly fallY = new Float64Array(STREAMLINE.points);
  readonly level = new Float64Array(STREAMLINE.points);
  /** 0..1: how much of the wake the ground has left at each point. */
  readonly left = new Float64Array(STREAMLINE.points);
  /** Distance behind the newest point. */
  readonly back = new Float64Array(STREAMLINE.points);
  /** How far a lane's outer edge may sit to the left and to the right of the path. */
  readonly roomLeft = new Float64Array(STREAMLINE.points);
  readonly roomRight = new Float64Array(STREAMLINE.points);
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
    this.strength[k] = mix(1);
    this.x[k] = mix(2);
    this.y[k] = mix(3);
    this.fallX[k] = mix(7);
    this.fallY[k] = mix(8);
    this.level[k] = mix(9);
    // A wake's first sample has no speed of its own.
    this.speed[k] = data[b + 6] === 1 ? (data[a + 4] as number) : mix(4);
    this.back[k] = back;
    this.count = k + 1;
  }

  /** Let the ground carry the path off down its slopes, by each point's age at `time`. */
  private settleIntoGround(time: number): void {
    const { drift, bands, gap, level } = STREAMLINE.ground;
    for (let k = 0; k < this.count; k++) {
      const worn = Math.min(1, this.age(k, time) / WAKE_SECONDS);
      // A ride keeps to its rail: nothing carries it off.
      const free = 1 - Math.min(1, this.strength[k] as number);
      const fallX = this.fallX[k] as number;
      const fallY = this.fallY[k] as number;
      const slid = drift * free * worn ** 1.5;
      this.x[k] = (this.x[k] as number) + fallX * slid;
      this.y[k] = (this.y[k] as number) + fallY * slid;
      const band = 0.5 + 0.5 * Math.cos((this.level[k] as number) * bands * 2 * Math.PI);
      const sloped = Math.hypot(fallX, fallY);
      const kept = level + (gap + (1 - gap) * band * band - level) * sloped;
      this.left[k] = 1 - (1 - kept) * free * Math.min(1, worn * 1.5);
    }
  }

  /** Settle the path at `time` into the ground, round it, then find its normals and how much room each side has at every bend. */
  settle(time: number): void {
    this.settleIntoGround(time);
    const { x, y, nx, ny, roomLeft, roomRight, back } = this;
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
      roomLeft[k] = turn > 0 ? Math.min(WIDE_OPEN, room) : WIDE_OPEN;
      roomRight[k] = turn < 0 ? Math.min(WIDE_OPEN, room) : WIDE_OPEN;
    }
    this.easeRoom(roomLeft, last);
    this.easeRoom(roomRight, last);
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
  charge: number,
  out: RibbonKnot
): RibbonKnot {
  const look = STREAMLINE;
  const { radius, young, old, hue } = trail;
  const age = path.age(k, time);
  const riding = path.strength[k] as number;
  const free = Math.min(look.flatOut, ((path.speed[k] as number) / CRUISE) ** look.curve);
  const swift = Math.min(1, Math.max(riding, free));
  const lasts = look.driftSeconds + (look.lifeSeconds - look.driftSeconds) * swift;
  const life = Math.max(0, 1 - age / lasts);
  const wash = lane.cruise * free;
  const strength = Math.max(riding, wash);
  // The slipstream wears the pilot's color; the current turns it to its own.
  const own = 1 - riding / Math.max(1e-6, strength);
  const pace = Math.min(
    look.fastShare,
    Math.max(look.slowShare, (path.speed[k] as number) / look.fullSpeed)
  );
  const back = path.back[k] as number;
  const end = path.back[path.count - 1] as number;
  const cap = Math.min(
    1,
    Math.max(0, Math.min((back - lane.aft * radius) / lane.opens, (end - back) / look.capLength))
  );
  const taper = cap * (2 - cap);
  const grow = Math.min(1, look.birthWidth + ((1 - look.birthWidth) * age) / look.fullAt);
  const half = lane.halfWidth * radius * grow * life ** 0.7 * (0.5 + 0.5 * pace) * taper;
  const room = ((side > 0 ? path.roomLeft[k] : path.roomRight[k]) as number) - half;
  const reach = lane.offset * radius + lane.spread * age;
  const lateral = side * reach;
  out.nx = path.nx[k] as number;
  out.ny = path.ny[k] as number;
  out.x = (path.x[k] as number) + out.nx * lateral;
  out.y = (path.y[k] as number) + out.ny * lateral;
  out.halfWidth = half;
  out.heat = Math.max(0, 1 - age / look.hotSeconds) * strength * look.hot;
  const cooled = Math.min(1, age / (lasts * look.coolShare));
  const current = (c: 0 | 1 | 2) => {
    const flow = young[c] + (old[c] - young[c]) * cooled;
    return flow + (hue[c] - flow) * own;
  };
  out.r = current(0);
  out.g = current(1);
  out.b = current(2);
  const shown = 1 + look.chargeGain * charge;
  // A lane on the inside of a bend dies away before it runs out of room to follow its own curve.
  const eased = Math.min(1, Math.max(0, (room / reach - 1) / (look.roomy - 1)));
  const open = eased * eased * (3 - 2 * eased);
  out.alpha =
    lane.alpha *
    life *
    strength *
    Math.max(pace, Math.sqrt(wash)) *
    shown *
    taper *
    open *
    (path.left[k] as number);
  return out;
}

export class StreamlineTrails {
  private readonly trails = new Map<string, Trail>();
  private readonly path = new WakePath();
  private generation = 0;

  /** `scale` is how large the terrain is drawn: 1 in the game, less in the Wiki media. */
  constructor(private readonly scale = 1) {}

  /**
   * Record where pilot `id` is this frame; strength 0..1 is how hard it rides the current, and
   * null means it flies no hull.
   */
  record(
    id: string,
    time: number,
    strength: number | null,
    x: number,
    y: number,
    radius: number,
    color: Readonly<Rgb>,
    floor: Readonly<Rgb>
  ): void {
    let trail = this.trails.get(id);
    if (strength === null) {
      if (trail) {
        trail.joined = false;
        trail.ride(time, false);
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
    trail.hue = [color[0], color[1], color[2]];
    trail.cast = [floor[0], floor[1], floor[2]];
    streamlineColor(color, 0, trail.young);
    streamlineColor(color, 1, trail.old);
    trail.ride(time, strength >= STREAMLINE.chargeFrom);
    trail.push(time, Math.min(1, strength), x, y);
  }

  /** Seconds pilot `id` has ridden the current without a break. */
  ridden(id: string, time: number): number {
    return this.trails.get(id)?.ridden(time) ?? 0;
  }

  /** The hull turned on the spot (a lock's snap onto its line): its next point begins a new wake. */
  cut(id: string): void {
    const trail = this.trails.get(id);
    if (trail) {
      trail.joined = false;
    }
  }

  /**
   * Push every live wake as ribbons and floor light, then forget pilots gone for a
   * whole life. `still` (reduced motion) leaves the ground flat under them. The Wiki media scrolls its world under a fixed ship, so it
   * shifts the wakes by (`shiftX`, `shiftY`); the game passes none.
   */
  emit(frame: SceneFrame, still = false, shiftX = 0, shiftY = 0): void {
    this.still = still;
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
        if (age < 0 || Math.max(age, flown / STREAMLINE.longestSpeed) > WAKE_SECONDS) {
          break;
        }
        live += 1;
        const older = ((trail.head - 2 - n + 2 * ring) % ring) * STRIDE;
        const opens = d[o + 6] === 1;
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

  private still = false;
  private readonly surge = new WakeSurge();
  /** Distance flown at the newest point of the wake being followed. */
  private newest = 0;

  /** Smooth the gathered path and push its pressure wave, ribbons and floor lights. */
  private ribbons(frame: SceneFrame, trail: Trail, shiftX: number, shiftY: number): void {
    const { path } = this;
    if (path.count < 4) {
      return;
    }
    const time = frame.time;
    path.settle(time);
    const charge = trail.charge(time);
    this.surge.begin();
    for (let k = 1; k < path.count; k++) {
      const x = (path.x[k] as number) + shiftX;
      const y = (path.y[k] as number) + shiftY;
      const newerAge = path.age(k - 1, time);
      const age = path.age(k, time);
      for (const lit of STREAMLINE.lightAges) {
        const riding = path.strength[k] as number;
        const strength = Math.max(riding, floorPace(path.speed[k] as number));
        if (strength > 0.05 && newerAge < lit && age >= lit) {
          const wake = FLOOR_LIGHT.wake;
          pushFloorLight(frame, x, y, {
            color: riding > 0.5 ? trail.old : trail.cast,
            reach: wake.reach,
            intensity: wake.intensity * (1 - lit / WAKE_SECONDS) * strength,
          });
        }
      }
      this.pressure(frame, trail, k, age, x, y);
      if (newerAge > STREAMLINE.lifeSeconds || !frame.isVisible(x, y, trail.radius * 4)) {
        continue;
      }
      for (const lane of STREAMLINE.lanes) {
        for (let side = -1; side <= 1; side += 2) {
          laneKnot(path, k - 1, lane, side, trail, time, charge, knotA);
          laneKnot(path, k, lane, side, trail, time, charge, knotB);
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

  /** The swell the hull left at point `k` of its path, with a cross wave every so far flown. */
  private pressure(
    frame: SceneFrame,
    trail: Trail,
    k: number,
    age: number,
    x: number,
    y: number
  ): void {
    const { path } = this;
    const waves = (at: number) =>
      Math.floor((this.newest - (path.back[at] as number)) / WAKE_CROSS_EVERY);
    // Cross waves would bend a ridden rail to a zigzag: they stand only behind free flight.
    const cross = (path.strength[k] as number) < STREAMLINE.chargeFrom && waves(k - 1) !== waves(k);
    if (k % 2 === 1 && !cross) {
      return;
    }
    wakePoint.x = x;
    wakePoint.y = y;
    wakePoint.nx = path.nx[k] as number;
    wakePoint.ny = path.ny[k] as number;
    wakePoint.age = age;
    wakePoint.speed = path.speed[k] as number;
    wakePoint.radius = trail.radius;
    wakePoint.left = path.left[k] as number;
    this.surge.add(frame, wakePoint, trail.hue, cross, this.still);
  }

  clear(): void {
    this.trails.clear();
  }
}
