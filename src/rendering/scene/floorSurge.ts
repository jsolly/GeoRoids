/**
 * The floor's surge: how the terrain itself answers a ship. Soft swells of ground, each with a
 * height and a crew-colored light, are gathered into one low-resolution field, where they add up
 * without a seam. The floor shader tilts the relief by the
 * field's slope, and its light rakes the terraces from where it is brightest: slopes and brows turned
 * to it burn, level tops hardly take it and walls throw it back, and the contour ink burns in its color.
 *
 * - `WakeSurge`: every moving hull pushes a bow wave that opens behind it, with a lit furrow
 *   between its arms, and lingers for `WAKE_SECONDS`. `floorPace` scales it: slow flight leaves
 *   the ground almost still, cruise leaves a plain wake, and a rail the strongest one.
 * - `emitBow`: the ground answers ahead of a hull too. A crest stands off its nose, bending the
 *   lines it is about to cross, and light runs on ahead of it over the ground and along the ink,
 *   farther and stronger the faster it flies.
 * - `FloorCrossings`: a hull flying free plucks every contour and hairline it crosses. The line
 *   flares in the pilot's color where it was crossed and the light runs off along it both ways,
 *   so plain cruising plays the terrain like strings.
 * - `RideSurge`: a contour lock sends a front down the whole rail both ways, wide enough to
 *   lift the lines beside it; the ride then charges the rail with a glow that flows ahead of
 *   the ship; a rail that breaks under the ship flares danger red and shudders, where a chosen
 *   release cracks off down the line like a whip. All of it shoves the ground too (`floorHeave.ts`).
 * - `FloorStrikes`: every blow rings the ground. A chip, a knock, a break and a lost hull each
 *   send one ring of swell and light out through the contours near it, sized by the blow, and so
 *   does a hull catching a rail and the title launch setting its ship down.
 *
 * Reduced motion keeps the light that stays put and drops every swell that runs.
 */

import { GAME, SHIP } from '../../../shared/constants/gameplay';
import { contourLockSpeed } from '../../../shared/contourLock';
import { sampleSurface } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position } from '../../../shared-types';
import { emitHeaveRing, emitPluck, emitPress, emitWhip, ringShare } from './floorHeave';
import { CONTOUR_LOCK_LOOK, FLOOR_LIGHT, whipReach } from './floorLook';
import { LockedRail, type RailPoint } from './lockedRail';
import { pushSurge, type SceneFrame } from './sceneFrame';
import { glslFloat, type Rgb } from './shading';

export const FLOOR_SURGE = {
  /** The field is this many times smaller than the canvas along each side. */
  divisor: 4,
  /** The field keeps heights as a share of this many world units, so eight-bit targets hold them. */
  heightUnit: 40,
  /** How far a unit of the field's slope tilts the ground. */
  tilt: 1.35,
  /**
   * The ground and its contours bow away from a crest: world units moved per unit of the field's
   * slope, and the most any point moves, so a line bends round a swell and springs back. The slope
   * is taken across `bowSpan` world units either way, wider than the narrowest swell, so a line
   * that meets a crest at a shallow angle leans over it in one curve and never hooks.
   */
  bow: 18,
  bowMost: 7,
  bowSpan: 24,
  /**
   * Light on the ground that faces it: a share that falls anywhere, and one that follows how lit
   * the relief is, so cracks and beds show through it.
   */
  ground: 0.4,
  relief: 1.2,
  /** How far the crest of a swell brightens the ground, in the ground's own color. */
  wave: 1.5,
  /**
   * The light comes in low from a source about this far off or farther (world units), and ridges
   * this near and this far toward it are looked for, which would stand in its way.
   */
  lowRadius: 60,
  ridgeNear: 50,
  ridgeFar: 125,
  /** Extra light a crest catches as a swell passes under it. */
  crest: 1.5,
  /**
   * Ground light rolls off toward this from the first, so a swell keeps its soft shoulders and its
   * color however bright it is: a hard ceiling would flatten it to a patch with an edge.
   */
  glare: 0.44,
  /** How far the ink turns to the swell's color, and how much brighter it burns. */
  inkTint: 0.85,
  /** The swell's hue on the ink is taken to this power, which deepens it. */
  inkPurity: 1.7,
  inkGain: 3.4,
  inkWiden: 0.55,
} as const;

/**
 * The field `floorHeave.ts` pushes the ground by: how many times smaller than the canvas it is, and
 * the farthest its pulses shove a line (world units), for the lights that will then reach it.
 */
export const FLOOR_HEAVE = { divisor: 8, most: 24 } as const;

/** World units per second at full cruise. */
export const CRUISE = SHIP.MAX_VELOCITY * GAME.FPS;

/**
 * How hard a hull drives the floor. Free cruise across the contours is a plain, lit wake already;
 * only the current along them, and a rail above all, takes it the rest of the way.
 */
const PACE = {
  /** World units per second flown at cruise and at a rail's top speed. */
  cruise: CRUISE,
  ride: contourLockSpeed(SHIP.MAX_VELOCITY) * GAME.FPS,
  /** The share of full strength a hull at cruise has. */
  atCruise: 0.62,
  /** Below cruise the floor answers this much more than in step: a drifting hull barely stirs it. */
  curve: 1.9,
} as const;

/** 0..1: how hard a hull at `speed` world units per second drives the floor under it. */
export function floorPace(speed: number): number {
  const cruise = Math.min(1, speed / PACE.cruise);
  const beyond = Math.min(1, Math.max(0, speed - PACE.cruise) / (PACE.ride - PACE.cruise));
  return PACE.atCruise * cruise ** PACE.curve + (1 - PACE.atCruise) * beyond;
}

/** Seconds a wake stands in the ground behind its hull. */
export const WAKE_SECONDS = 2;

/**
 * A swell drawn along a line, point by point: each piece runs from the last point to the next, its
 * height and light too, so the ground rises as one smooth ridge and the contours beside it bend
 * without a ripple.
 */
const SHORTEST_PIECE = 0.05;
class SwellRun {
  private x = 0;
  private y = 0;
  private height = 0;
  private light = 0;
  private joined = false;

  /** The next point begins a new ridge. */
  lift(): void {
    this.joined = false;
  }

  to(
    frame: SceneFrame,
    x: number,
    y: number,
    radius: number,
    height: number,
    color: Readonly<Rgb>,
    light: number
  ): void {
    if (this.joined) {
      if (Math.hypot(x - this.x, y - this.y) < radius * SHORTEST_PIECE) {
        // Too short to draw: the next piece runs on from the last point.
        return;
      }
      pushSurge(frame, this.x, this.y, x, y, radius, height, color, light, this.height, this.light);
    }
    this.x = x;
    this.y = y;
    this.height = height;
    this.light = light;
    this.joined = true;
  }
}
const run = new SwellRun();

/** Bow wave behind a hull; lengths are hull radii unless noted. */
const WAKE = {
  /**
   * Arms: where they leave the hull, how fast they open (a share of the hull's speed, so a wake
   * keeps one angle at any pace) and their width, which grows (world units per second).
   */
  armOffset: 0.95,
  armSpread: 0.26,
  armRadius: 0.45,
  armGrowth: 16,
  armHeight: 34,
  armLight: 1.9,
  /** The lit furrow between them, straight behind the engines: its width, how fast that grows, its light. */
  washRadius: 0.4,
  washGrowth: 20,
  washLight: 0.8,
  /**
   * Cross waves: one stands in the ground every this many world units flown, this wide against an
   * arm, so the lines it crosses lean over it in one long curve. None stands behind a ride: it would
   * cross the rail itself and bend it to a zigzag.
   */
  crossEvery: 56,
  crossWidth: 1.35,
  crossHeight: 10,
  crossLight: 0.24,
  /** A swell rises over this many seconds. */
  rise: 0.05,
} as const;

/** World units flown between the cross waves a wake leaves standing. */
export const WAKE_CROSS_EVERY = WAKE.crossEvery;

/** One place a hull passed: where, which way is left, how long ago and how fast. */
export interface WakePoint {
  x: number;
  y: number;
  nx: number;
  ny: number;
  /** Seconds since the hull passed. */
  age: number;
  speed: number;
  radius: number;
  /** 0..1: how much of the wake the ground under it has left. */
  left: number;
}

/** The swell behind one hull at a time, given the points of its path from the newest back. */
export class WakeSurge {
  private readonly furrow = new SwellRun();
  private readonly arms = [new SwellRun(), new SwellRun()] as const;

  /** The next point begins another hull's wake. */
  begin(): void {
    this.furrow.lift();
    for (const arm of this.arms) {
      arm.lift();
    }
  }

  /**
   * Add the swell a hull left at one point of its path; `cross` when a cross wave stands there.
   * `still` (reduced motion) leaves only the lit furrow, with the ground flat under it.
   */
  add(
    frame: SceneFrame,
    point: Readonly<WakePoint>,
    color: Readonly<Rgb>,
    cross: boolean,
    still: boolean
  ): void {
    const { x, y, nx, ny, age, radius } = point;
    const left = Math.max(0, 1 - age / WAKE_SECONDS);
    const rise = Math.min(1, age / WAKE.rise);
    const strength =
      floorPace(point.speed) * rise * Math.sqrt(left) * Math.min(1, left * 3) * point.left;
    if (strength < 0.01) {
      this.begin();
      return;
    }
    const washed = WAKE.washRadius * radius + WAKE.washGrowth * age;
    this.furrow.to(frame, x, y, washed, 0, color, WAKE.washLight * strength * left);
    if (still) {
      return;
    }
    const open = WAKE.armOffset * radius + WAKE.armSpread * point.speed * age;
    const wide = WAKE.armRadius * radius + WAKE.armGrowth * age;
    const [port, starboard] = this.arms;
    const height = WAKE.armHeight * strength;
    const light = WAKE.armLight * strength;
    const acrossX = nx * open;
    const acrossY = ny * open;
    port.to(frame, x - acrossX, y - acrossY, wide, height, color, light);
    starboard.to(frame, x + acrossX, y + acrossY, wide, height, color, light);
    if (cross) {
      pushSurge(
        frame,
        x - acrossX,
        y - acrossY,
        x + acrossX,
        y + acrossY,
        wide * WAKE.crossWidth,
        WAKE.crossHeight * strength,
        color,
        WAKE.crossLight * strength
      );
    }
  }
}

/** The swell and light a hull pushes ahead of itself; lengths are world units unless noted. */
const BOW = {
  /** The crest: how far off the hull it stands (hull radii, and seconds of flight ahead), and its arc. */
  standoff: 1.5,
  lead: 0.16,
  arc: 1.15,
  pieces: 8,
  radius: 1.15,
  height: 22,
  light: 0.85,
  /** The light thrown on ahead: seconds of flight it reaches, its width at each end, its strength. */
  throwSeconds: 1.5,
  throwFrom: 26,
  throwTo: 92,
  throwSteps: 7,
  throwLight: 0.34,
} as const;

/**
 * The floor ahead of a hull flying free at `velocity` (world units per second): the crest its
 * nose pushes and the light that runs on before it. `still` (reduced motion) keeps only the light.
 */
export function emitBow(
  frame: SceneFrame,
  { x, y }: Position,
  velocity: Readonly<Position>,
  radius: number,
  color: Readonly<Rgb>,
  still: boolean
): void {
  const speed = Math.hypot(velocity.x, velocity.y);
  const pace = floorPace(speed);
  if (pace < 0.02) {
    return;
  }
  const ux = velocity.x / speed;
  const uy = velocity.y / speed;
  const off = BOW.standoff * radius + BOW.lead * speed;
  const reach = BOW.throwSeconds * speed;
  run.lift();
  for (let n = 0; n <= BOW.throwSteps; n++) {
    const share = n / BOW.throwSteps;
    const at = radius + reach * share;
    run.to(
      frame,
      x + ux * at,
      y + uy * at,
      BOW.throwFrom + (BOW.throwTo - BOW.throwFrom) * share,
      0,
      color,
      BOW.throwLight * pace * (1 - share) ** 1.3
    );
  }
  if (still) {
    return;
  }
  run.lift();
  const turned = Math.atan2(uy, ux);
  for (let n = -BOW.pieces; n <= BOW.pieces; n++) {
    const side = n / BOW.pieces;
    const angle = turned + side * BOW.arc;
    // The crest sweeps back off the nose like a bow wave, into the arms of the wake.
    const out = off * (1 - 0.22 * side * side);
    const fall = (1 - side * side) ** 0.8;
    run.to(
      frame,
      x + Math.cos(angle) * out,
      y + Math.sin(angle) * out,
      BOW.radius * radius,
      BOW.height * pace * fall,
      color,
      BOW.light * pace * fall
    );
  }
}

const RIDE = {
  /** The front: seconds it runs, how far (world units), and the ground it lifts beside the rail. */
  frontSeconds: 0.85,
  frontReach: 1700,
  frontHalfWidth: 250,
  frontStep: 24,
  frontRadius: 62,
  frontHeight: 30,
  frontLight: 0.72,
  /** A hull rides at most this far (world units) from where it struck while the line still swings. */
  struckWithin: 300,
  /** The light it drags behind it along the rail. */
  tail: 520,
  tailStep: 60,
  tailRadius: 130,
  tailLight: 0.26,
  /** Riding: seconds to full charge, how far the glow runs ahead and behind, and its width. */
  chargeSeconds: 1.8,
  glowAhead: 1100,
  glowBehind: 300,
  glowStep: 48,
  glowRadius: 96,
  glowGrowth: 80,
  glowLight: 0.34,
  /** The ground under a ride turns this far toward this deep blue, so the hull stands off its own light. */
  ground: [0.1, 0.36, 1] as Rgb,
  groundShare: 0.6,
  /** The swell of light under each comet the rail sends ahead (`CONTOUR_LOCK_LOOK.flow`). */
  flowLight: 0.34,
  flowHeight: 9,
  /**
   * Letting go: the glow drains out along the rail, dark from the ship outward, over this many
   * seconds; how far the dark has run by then, and how soft its edge is (world units).
   */
  drainSeconds: CONTOUR_LOCK_LOOK.releaseSeconds,
  drainReach: 900,
  drainEdge: CONTOUR_LOCK_LOOK.drainEdge,
  /**
   * And the light it held is slung on ahead down the rail (`whipReach`): the tail it drags, how
   * softly its head comes up, its width, swell and strength (world units). Narrow, so it is the
   * line that burns and not a patch of ground.
   */
  slingTail: 420,
  slingHead: 90,
  slingStep: 18,
  slingRadius: 27,
  slingHeight: 16,
  slingLight: 1.5,
  /** Break: seconds, how far the shudder runs, its light and swell. */
  breakSeconds: 0.55,
  breakReach: 420,
  breakLight: 1.1,
  breakHeight: 34,
} as const;

/**
 * The bow wave of a ride: crests that peel off the rail beside the hull and run out over the
 * terraces to both sides, swept back like a ship's. It takes `seconds` of riding to build all of
 * them; a crest is brightest `peak` of the way out and gone at the end, two or so lines from the rail.
 * Lengths are world units.
 */
const BOW_WAVE = {
  seconds: 4,
  crests: 4,
  /** How far off the rail a crest is born and dies, and how many leave a second. */
  from: 22,
  out: 170,
  rate: 0.85,
  peak: 0.3,
  /** Where it begins ahead of the hull, how far behind it reaches (young, and full grown), and its sweep. */
  ahead: 46,
  behind: 150,
  grown: 330,
  sweep: 0.3,
  step: 26,
  radius: 15,
  widen: 14,
  height: 40,
  light: 3.6,
} as const;
/**
 * What the local pilot's ride throws on the terraces: an ice blue. Their own teal would turn blue
 * ground green.
 */
export const RIDE_LIGHT: Readonly<Rgb> = [0.26, 0.66, 1];

/** How a ride's length makes the letting go of it: under `quiet` seconds a nod, by `full` as loud as the lock. */
const PAYOFF = { quiet: 0.5, full: 3.5, least: 0.12, from: 0.45 } as const;

/** What one pilot's hold on a rail did this frame. */
interface RideStep {
  /** A lock landed on a new line. */
  landed: boolean;
  /** The hold ended, and whether the rail broke rather than the pilot letting go. */
  released: boolean;
  broke: boolean;
}

/** One pilot's hold on the contours: when it began, moved and ended, and the surge it drives. */
export class RideSurge {
  locked = false;
  level = 0;
  /** The rail ended under the ship, or a blow threw it off, instead of the pilot letting go. */
  broke = false;
  engagedAt = Number.NEGATIVE_INFINITY;
  endedAt = Number.NEGATIVE_INFINITY;
  /** How far the ride had charged, and at what pace, as it ended. */
  private lastCharge = 0;
  private lastPace = 0;
  /** 0..1: how hard the hull was let go: by how long it had ridden. */
  payoff = 0;
  /** Where along the rail the hull struck it, and which way it drove the line (+1: to its left). */
  private struckAt = 0;
  private side = 1;
  /** When this ride began: hopping between lines keeps it going. */
  private ridingSince = Number.NEGATIVE_INFINITY;
  private readonly step: RideStep = { landed: false, released: false, broke: false };
  private readonly point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  private readonly ground: Rgb = [0, 0, 0];
  private readonly warned: Rgb = [0, 0, 0];

  /** Note the line held at `time` (null: none); `broken` tells a rail lost from one let go. */
  note(time: number, level: number | null, broken: boolean): Readonly<RideStep> {
    const { step } = this;
    step.landed = level !== null && !(this.locked && this.level === level);
    step.released = level === null && this.locked;
    step.broke = step.released && broken;
    if (level !== null) {
      if (!this.locked) {
        this.ridingSince = time;
      }
      if (step.landed) {
        this.engagedAt = time;
      }
      this.locked = true;
      this.level = level;
    } else if (this.locked) {
      this.lastCharge = this.charge(time);
      const ridden = time - this.ridingSince;
      const { quiet, full, least, from } = PAYOFF;
      this.payoff =
        ridden < quiet ? least : from + (1 - from) * Math.min(1, (ridden - quiet) / (full - quiet));
      this.locked = false;
      this.broke = broken;
      this.endedAt = time;
    }
    return step;
  }

  /** The hull met `rail`, flying `course` (radians), and drives it that way. */
  strike(rail: LockedRail, course: number): void {
    const { tx, ty } = rail.tangent;
    this.struckAt = rail.along;
    this.side = Math.sin(course) * tx - Math.cos(course) * ty < 0 ? -1 : 1;
  }

  /** 0..1: how far the ride has charged; one let go keeps its charge while it drains. */
  charge(time: number): number {
    if (!this.locked) {
      return this.drained(time) < 1 ? this.lastCharge : 0;
    }
    const ridden = Math.min(1, Math.max(0, (time - this.ridingSince) / RIDE.chargeSeconds));
    return ridden * (2 - ridden);
  }

  /** 0..1: how far the ride's bow wave has built. */
  grown(time: number): number {
    return this.locked ? Math.min(1, Math.max(0, (time - this.ridingSince) / BOW_WAVE.seconds)) : 0;
  }

  /** The light where the hull meets its line: the strike of a lock, cooling, over the ride's own. */
  contact(time: number): number {
    const { riding, strike, coolSeconds } = CONTOUR_LOCK_LOOK.contact;
    const struck = strike * Math.exp(-(time - this.engagedAt) / coolSeconds);
    return this.locked ? riding + struck : this.broke ? 0 : riding * (1 - this.drained(time));
  }

  /** 0..1: how far the floor steps back for this ride's rail; it comes forward again as that dies. */
  hush(time: number): number {
    if (this.locked) {
      return Math.min(1, Math.max(0, time - this.ridingSince) / CONTOUR_LOCK_LOOK.hush.seconds);
    }
    const seconds = this.broke ? RIDE.breakSeconds : RIDE.drainSeconds;
    return Math.max(0, 1 - (time - this.endedAt) / seconds);
  }

  /** Whether the rail needs finding: something of this ride still shows on the floor. */
  live(time: number): boolean {
    return (
      this.locked ||
      time - this.engagedAt < RIDE.frontSeconds ||
      time - this.endedAt < (this.broke ? RIDE.breakSeconds : RIDE.drainSeconds)
    );
  }

  /** 0..1: how far a rail let go has drained (1 when none is draining). */
  drained(time: number): number {
    const age = (time - this.endedAt) / RIDE.drainSeconds;
    return this.locked || this.broke || age < 0 ? 1 : Math.min(1, age);
  }

  /** How far from the ship (world units) the dark behind a draining light has run (0: none). */
  dark(time: number): number {
    const drained = this.drained(time);
    return drained < 1 ? RIDE.drainReach * drained ** 1.3 : 0;
  }

  /**
   * Add this ride's front, glow or break along `rail`, ridden `way` at `pace` (0..1), a rock's
   * edge standing `blocked` ahead on it (0: none). `still` (reduced motion) keeps the glow and
   * drops everything that runs through the ground.
   */
  emit(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    pace: number,
    color: Readonly<Rgb>,
    still: boolean,
    blocked = 0
  ): void {
    const { time } = frame;
    const front = (time - this.engagedAt) / RIDE.frontSeconds;
    if (!still && front >= 0 && front < 1) {
      const reach = RIDE.frontReach * (1 - (1 - front) ** 2);
      this.front(frame, rail, reach, 1 - front, color);
    }
    if (!still) {
      this.heave(frame, rail, way, pace);
    }
    const drained = this.drained(time);
    if (this.locked || drained < 1) {
      // A rail let go keeps the pace it was ridden at; reduced motion fades it where it lies.
      this.lastPace = this.locked ? pace : this.lastPace;
      const charge = this.charge(time) * (0.35 + 0.65 * this.lastPace);
      const dark = still ? 0 : this.dark(time);
      const { ground } = this;
      for (let c = 0; c < 3; c++) {
        const own = color[c] as number;
        ground[c] = own + ((RIDE.ground[c] as number) - own) * RIDE.groundShare;
      }
      const left = this.locked ? 1 : 1 - drained;
      this.glow(frame, rail, way, charge, ground, still, dark, left, blocked);
      if (this.locked && !still) {
        this.bowWave(frame, rail, way, pace, color);
      }
      if (!this.locked && !still) {
        this.sling(frame, rail, way, drained, color);
      }
    } else if (this.broke && !still) {
      const age = (time - this.endedAt) / RIDE.breakSeconds;
      if (age >= 0 && age < 1) {
        this.shudder(frame, rail, age);
      }
    }
  }

  /** The pushes of this hold on the ground: the strike, the ride's bow wave, the whip of letting go. */
  private heave(frame: SceneFrame, rail: LockedRail, way: number, pace: number): void {
    const { time } = frame;
    if (this.locked) {
      let ridden = this.struckAt - rail.along;
      if (rail.loop > 0) {
        ridden -= Math.round(ridden / rail.loop) * rail.loop;
      }
      // A patch redrawn since counts from another end of the line: the blow is then where the hull is.
      const struck = Math.abs(ridden) < RIDE.struckWithin ? ridden : 0;
      emitPluck(frame, rail, struck, time - this.engagedAt, this.side, 1);
      emitPress(frame, rail, way, pace * (0.4 + 0.6 * this.charge(time)), this.grown(time));
      return;
    }
    const since = time - this.endedAt;
    if (this.broke) {
      emitPluck(frame, rail, 0, since, -this.side, 1);
    } else if (this.drained(time) < 1) {
      const strength = 1.35 * this.payoff;
      emitWhip(frame, rail, way, since, this.drained(time), -this.side, strength);
    }
  }

  /** The crests running out over the terraces to both sides, more of them the longer the ride. */
  private bowWave(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    pace: number,
    light: Readonly<Rgb>
  ): void {
    const { point } = this;
    const look = BOW_WAVE;
    const grown = this.grown(frame.time) * look.crests;
    const back = look.behind + look.grown * this.grown(frame.time);
    const beat = frame.time * look.rate;
    const turn = beat - Math.floor(beat);
    for (let k = 0; k < look.crests; k++) {
      // A crest moves out one place a beat, so the one behind it takes its place without a jump.
      const out = (k + turn) / look.crests;
      const built = Math.min(1, Math.max(0, grown + 0.6 - k - turn));
      const swell =
        built * (out < look.peak ? out / look.peak : ((1 - out) / (1 - look.peak)) ** 1.6) * pace;
      if (swell < 0.02) {
        continue;
      }
      for (let side = -1; side <= 1; side += 2) {
        run.lift();
        for (let s = 0; s <= look.ahead + back; s += look.step) {
          if (!rail.pointAt((look.ahead - s) * way, point)) {
            run.lift();
            continue;
          }
          const along = s / (look.ahead + back);
          const off = side * (look.from + look.out * out + look.sweep * s * (0.35 + 0.65 * out));
          const share = swell * Math.min(1, s / look.ahead) * (1 - along) ** 0.9;
          run.to(
            frame,
            point.x - point.ty * off,
            point.y + point.tx * off,
            look.radius + look.widen * (out + along),
            look.height * share,
            light,
            look.light * share
          );
        }
      }
    }
  }

  /** A swell across the rail at `reach` both ways, dragging light over the lines beside it. */
  private front(
    frame: SceneFrame,
    rail: LockedRail,
    reach: number,
    left: number,
    color: Readonly<Rgb>
  ): void {
    const { point } = this;
    const across = Math.floor(RIDE.frontHalfWidth / RIDE.frontStep);
    for (let way = -1; way <= 1; way += 2) {
      run.lift();
      if (rail.pointAt(way * reach, point)) {
        for (let i = -across; i <= across; i++) {
          const off = i * RIDE.frontStep;
          const fall = 1 - (i / (across + 1)) ** 2;
          // The ends of the front trail its middle.
          const lag = -way * (1 - fall) * 90;
          run.to(
            frame,
            point.x - point.ty * off + point.tx * lag,
            point.y + point.tx * off + point.ty * lag,
            RIDE.frontRadius,
            RIDE.frontHeight * fall * left ** 0.6,
            color,
            RIDE.frontLight * fall * left ** 0.8
          );
        }
      }
      run.lift();
      for (let back = RIDE.tailStep; back < Math.min(reach, RIDE.tail); back += RIDE.tailStep) {
        if (rail.pointAt(way * (reach - back), point)) {
          const light = RIDE.tailLight * (1 - back / RIDE.tail) * left;
          run.to(frame, point.x, point.y, RIDE.tailRadius, 0, color, light);
        }
      }
    }
  }

  /**
   * The charged rail: a band of light round it, with pulses flowing ahead of the ship. Within
   * `dark` of the ship it has gone out, and `left` of it remains beyond. Toward a rock `blocked`
   * ahead the ground turns to the danger color with the rail, and lies unlit past it.
   */
  private glow(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    charge: number,
    color: Readonly<Rgb>,
    still: boolean,
    dark: number,
    left: number,
    blocked: number
  ): void {
    const { point, warned } = this;
    const { block, taper } = CONTOUR_LOCK_LOOK;
    const { speed, spacing } = CONTOUR_LOCK_LOOK.flow;
    const ahead = 260 + (RIDE.glowAhead - 260) * charge;
    const radius = RIDE.glowRadius + RIDE.glowGrowth * charge;
    // Distances run from a fixed point of the rail, so the pulses pass the ship evenly.
    run.lift();
    for (let s = -RIDE.glowBehind; s <= ahead; s += RIDE.glowStep) {
      const fall = s < 0 ? 1 + s / RIDE.glowBehind : 1 - s / ahead;
      if (fall <= 0 || !rail.pointAt(s * way, point)) {
        run.lift();
        continue;
      }
      const phase = (s - frame.time * speed) / spacing;
      const flow = still ? 0 : (0.5 + 0.5 * Math.cos(phase * Math.PI * 2)) ** 3;
      const gate =
        dark > 0 ? Math.min(1, Math.max(0, (Math.abs(s) - dark) / RIDE.drainEdge + 1)) : 1;
      const near = blocked > 0 ? (blocked + taper - s) / taper : 1;
      const kept = Math.min(1, Math.max(0, near));
      const danger =
        blocked > 0 && s > 0 ? (s - blocked + block.warn) / (block.warn - block.close) : 0;
      const turned = Math.min(1, Math.max(0, danger));
      for (let c = 0; c < 3; c++) {
        const own = color[c] as number;
        warned[c] = own + ((block.color[c] as number) - own) * turned;
      }
      const soft = fall * (2 - fall) * left * gate * kept * kept * (3 - 2 * kept);
      const light = (RIDE.glowLight * (0.4 + 0.6 * charge) + RIDE.flowLight * flow * charge) * soft;
      const height = RIDE.flowHeight * flow * charge * soft;
      run.to(frame, point.x, point.y, radius, height, warned, light);
    }
  }

  /** Let go: one hot streak thrown on down the rail the way the hull was riding. */
  private sling(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    age: number,
    color: Readonly<Rgb>
  ): void {
    const { point } = this;
    const reach = whipReach(age);
    const left = (1 - age) ** 0.8 * this.payoff;
    run.lift();
    const pieces = Math.floor(Math.min(reach, RIDE.slingTail) / RIDE.slingStep);
    for (let n = pieces; n >= 0; n--) {
      const back = n * RIDE.slingStep;
      if (!rail.pointAt((reach - back) * way, point)) {
        run.lift();
        continue;
      }
      const head = Math.min(1, back / RIDE.slingHead);
      const share = head * head * (3 - 2 * head) * (1 - back / RIDE.slingTail) ** 1.5 * left;
      const light = RIDE.slingLight * share;
      run.to(frame, point.x, point.y, RIDE.slingRadius, RIDE.slingHeight * share, color, light);
    }
  }

  /** The rail snaps: a red flare that shudders outward and dies. */
  private shudder(frame: SceneFrame, rail: LockedRail, age: number): void {
    const { point } = this;
    const reach = RIDE.breakReach * Math.sqrt(age);
    const left = (1 - age) ** 2;
    const flicker = 0.6 + 0.4 * Math.cos(age * Math.PI * 9);
    run.lift();
    for (let s = -reach; s <= reach; s += RIDE.frontStep) {
      if (rail.pointAt(s, point)) {
        const edge = Math.abs(s) / Math.max(1, reach);
        run.to(
          frame,
          point.x,
          point.y,
          40 + 50 * age,
          RIDE.breakHeight * left * edge,
          CONTOUR_LOCK_LOOK.block.color,
          RIDE.breakLight * left * flicker
        );
      }
    }
  }
}

/**
 * Where a rock ends the rail its warning light pools on the ground: its width past a share of the
 * rock's radius (world units), and its light.
 */
const RAIL_POOL = { radius: 34, perRadius: 0.8, light: 0.95 } as const;

/** Pools danger light on the ground where a rail runs into a rock of radius `size`. */
export function emitRailPool(
  frame: SceneFrame,
  { x, y, tx, ty }: Readonly<RailPoint>,
  size: number,
  strength: number
): void {
  const wide = RAIL_POOL.radius + RAIL_POOL.perRadius * size;
  const { color } = CONTOUR_LOCK_LOOK.block;
  const half = wide * 0.3;
  const light = RAIL_POOL.light * strength;
  pushSurge(
    frame,
    x - tx * half,
    y - ty * half,
    x + tx * half,
    y + ty * half,
    wide,
    0,
    color,
    light
  );
}

const PLUCK = {
  /** Seconds the light runs, how far (world units), and the length of the tail it drags. */
  seconds: 0.95,
  reach: 720,
  tail: 230,
  step: 18,
  /** A narrow swell, so it is the line that lights rather than the ground round it. */
  radius: 19,
  height: 10,
  light: 1.15,
  /** The head runs this far toward white. */
  hot: 0.3,
  /** The whole stretch the light has run stays lit behind it at this share, dying from its ends in. */
  flare: 0.62,
  /** The hairlines halfway between two contours ring at this share. */
  half: 0.55,
  /** Lines crossed closer together than this many seconds each ring softer, down to `softest`. */
  apart: 0.3,
  softest: 0.55,
  /** A crossing at cruise rings at this share of a full one, a slow drift at less. */
  atCruise: 0.85,
  /** The same line is not plucked again this soon: a hull may weave along it. */
  again: 0.5,
  /** Reduced motion lights this much of the line about the crossing, and nothing runs. */
  stillReach: 110,
} as const;
/** The most lines ringing at once; past it the oldest gives way. */
const PLUCK_LIMIT = 20;

interface Pluck {
  level: number;
  x: number;
  y: number;
  from: number;
  strength: number;
  color: Rgb;
}

interface Crosser {
  /** The terrace the hull was over: the contours and hairlines at or under it, in half levels. */
  terrace: number;
  lastLevel: number;
  lastAt: number;
  seen: number;
}

/** The contours hulls have plucked by flying across them, each still ringing. */
export class FloorCrossings {
  private readonly live: Pluck[] = [];
  private readonly crossers = new Map<string, Crosser>();
  private readonly rail = new LockedRail();
  private readonly point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  private readonly surface = { height: 0, slopeX: 0, slopeY: 0 };
  private readonly hot: Rgb = [0, 0, 0];
  private generation = 0;

  /**
   * Note where a free-flying hull is, at `speed` world units per second. A hull that rides a rail,
   * or is not flown at all, is simply not noted.
   */
  note(id: string, time: number, { x, y }: Position, speed: number, color: Readonly<Rgb>): void {
    const { height } = sampleSurface(getTerrainField(), x, y, this.surface);
    const terrace = Math.floor((height / TERRAIN.CONTOUR_INTERVAL) * 2);
    let crosser = this.crossers.get(id);
    if (!crosser || crosser.seen < this.generation - 1) {
      crosser = { terrace, lastLevel: Number.NaN, lastAt: Number.NEGATIVE_INFINITY, seen: 0 };
      this.crossers.set(id, crosser);
    }
    crosser.seen = this.generation;
    if (terrace === crosser.terrace) {
      return;
    }
    const near = Math.abs(terrace - crosser.terrace) <= 4;
    // A step over both kinds of line at once rings the contour.
    const crossed = Math.max(terrace, crosser.terrace);
    const whole = crossed % 2 === 0 || Math.abs(terrace - crosser.terrace) > 1;
    const level = whole ? Math.floor(crossed / 2) : crossed / 2;
    crosser.terrace = terrace;
    const since = time - crosser.lastAt;
    if (!near || (level === crosser.lastLevel && since < PLUCK.again)) {
      return;
    }
    crosser.lastLevel = level;
    crosser.lastAt = time;
    const pace = floorPace(speed);
    const strength =
      Math.min(1, (pace / PACE.atCruise) * PLUCK.atCruise + Math.max(0, pace - PACE.atCruise)) *
      (whole ? 1 : PLUCK.half) *
      Math.min(1, Math.max(PLUCK.softest, since / PLUCK.apart));
    if (this.live.length >= PLUCK_LIMIT) {
      this.live.shift();
    }
    this.live.push({ level, x, y, from: time, strength, color: [...color] });
  }

  emit(frame: SceneFrame, still: boolean): void {
    this.generation += 1;
    for (const [id, crosser] of this.crossers) {
      if (crosser.seen < this.generation - 2) {
        this.crossers.delete(id);
      }
    }
    let kept = 0;
    for (const pluck of this.live) {
      const age = (frame.time - pluck.from) / PLUCK.seconds;
      if (age >= 1) {
        continue;
      }
      this.live[kept++] = pluck;
      if (this.rail.locate(frame.contours, pluck.level, pluck.x, pluck.y)) {
        this.run(frame, pluck, age, still);
      }
    }
    this.live.length = kept;
  }

  /**
   * Two packets of light, one each way along the line, each a hot head dragging a tail, and the
   * stretch between them glowing in the pilot's color until it dies.
   */
  private run(frame: SceneFrame, pluck: Pluck, age: number, still: boolean): void {
    const { point, hot } = this;
    const reach = still ? PLUCK.stillReach : PLUCK.reach * (1 - (1 - age) ** 1.5);
    const left = (1 - age) ** 1.2 * pluck.strength;
    for (let c = 0; c < 3; c++) {
      const own = pluck.color[c] as number;
      hot[c] = own + (1 - own) * PLUCK.hot;
    }
    for (let way = -1; way <= 1; way += 2) {
      run.lift();
      // Out from the crossing to the head, the way a rail is quickest to walk.
      for (let n = Math.floor(reach / PLUCK.step); n >= 0; n--) {
        const back = n * PLUCK.step;
        const tail = Math.max(0, 1 - back / PLUCK.tail);
        const head = still ? 0 : tail ** 1.6;
        const flare = PLUCK.flare * (still ? back / reach : 1 - (reach - back) / (reach + 260));
        const fall = Math.max(head, flare) * left;
        if (fall < 0.02 || !this.rail.pointAt(way * (reach - back), point)) {
          run.lift();
          continue;
        }
        run.to(
          frame,
          point.x,
          point.y,
          PLUCK.radius,
          still ? 0 : PLUCK.height * fall,
          !still && back < PLUCK.step * 2 ? hot : pluck.color,
          PLUCK.light * fall
        );
      }
    }
  }

  clear(): void {
    this.live.length = 0;
    this.crossers.clear();
  }
}

/**
 * The way out of a blocked ride: light runs off the hull and down the next line that is clear.
 * Its width and height, the light that stays on it, the light of the packets running along it and
 * how fast, how far apart and how long they are (world units), and how softly it starts and ends.
 */
const HOP_GUIDE = {
  radius: 13,
  height: 7,
  light: 0.3,
  packet: 1.1,
  speed: 520,
  apart: 170,
  tail: 60,
  fade: 70,
} as const;

/** Lights `path`, points a hull would fly `stride` apart, `strength` strong. */
export function emitHopGuide(
  frame: SceneFrame,
  path: readonly Position[],
  stride: number,
  strength: number,
  color: Readonly<Rgb>,
  still: boolean
): void {
  const look = HOP_GUIDE;
  const length = (path.length - 1) * stride;
  run.lift();
  for (const [i, { x, y }] of path.entries()) {
    const at = i * stride;
    const ends = Math.min(1, at / look.fade) * Math.min(1, (length - at) / look.fade);
    const behind = (((frame.time * look.speed - at) % look.apart) + look.apart) % look.apart;
    const packet = still ? 0.4 : Math.exp(-behind / look.tail);
    const lit = strength * ends * (look.light + look.packet * packet);
    const up = still ? 0 : look.height * strength * ends * packet;
    run.to(frame, x, y, look.radius, up, color, lit);
  }
}

/**
 * What each kind of blow, a hull catching a rail and a launch's landing send out: seconds, how far past the struck body's edge (world units),
 * the ring's width, height and light, and how far it shoves the ground as it passes. Short, so the
 * ground is calm again before the next one.
 */
const STRIKE = {
  hit: { seconds: 0.36, reach: 105, width: 13, height: 8, light: 0.5, push: 0 },
  knock: { seconds: 0.42, reach: 150, width: 17, height: 13, light: 0.5, push: 4 },
  lock: { seconds: 0.5, reach: 400, width: 24, height: 30, light: 3.4, push: 10 },
  /** The wave of a rail let go after a long ride (`PAYOFF`): as strong as the lock's, and farther. */
  release: { seconds: 0.62, reach: 470, width: 26, height: 34, light: 5.4, push: 14 },
  break: { seconds: 0.85, reach: 340, width: 32, height: 44, light: 3.8, push: 18 },
  blast: { seconds: 0.95, reach: 500, width: 36, height: 44, light: 2.4, push: 16 },
  land: { seconds: 0.95, reach: 430, width: 30, height: 38, light: 1.5, push: 11 },
} as const;
/**
 * A big body's end shakes more ground: its ring is `least` as wide, high and far-reaching as
 * `STRIKE` says for a body of no size, and one time more per `radius` world units. A second, lower
 * ring follows it `echoAfter` seconds behind.
 */
const BREAKUP = {
  least: 0.7,
  radius: 110,
  echoAfter: 0.16,
  echo: 0.5,
} as const;
/**
 * The ground a body went to pieces on stays hot: a glow in its color, `radius` wide (world units)
 * and `perSize` of the body's radius more, so it dies within two widths of the body, that settles
 * into the terraces while it cools over `seconds`, as long as the light of the rock's own fire
 * (`BLOW_LIGHT.break`) lasts to the eye.
 */
const AFTERGLOW = { seconds: 1.25, radius: 14, perSize: 1.2, light: 2.8, rise: 0.05 } as const;
/** The light of a broken rock's ring fades to its `least` share between these many radii from the rock's middle. */
const BREAK_TINT = { from: 2, to: 5, least: 0.12 } as const;
/** The most blows ringing at once; past it the oldest gives way. */
const STRIKE_LIMIT = 24;
/** A ring is drawn in straight pieces this share of its width long: longer, and corners show. */
const RING_STEP = 0.8;

interface Strike {
  kind: keyof typeof STRIKE;
  x: number;
  y: number;
  size: number;
  /** How many times `STRIKE`'s reach, width and height this one has. */
  scale: number;
  strength: number;
  color: Readonly<Rgb>;
  wait: number;
  /** The way (radians) the ring opens; null when it runs out all round. */
  toward: number | null;
  /** Whether the ground stays hot after it (`AFTERGLOW`). */
  glows: boolean;
  /** Null until a frame draws it, so a slow frame never swallows its start. */
  from: number | null;
}

/** The blows ringing out through the floor. */
export class FloorStrikes {
  private readonly live: Strike[] = [];

  /**
   * A blow of 0..1 `strength` on a body of radius `size`, felt `wait` seconds from the next frame, its
   * ring opening only `toward` one way if that is given.
   */
  add(
    kind: keyof typeof STRIKE,
    { x, y }: Position,
    size: number,
    strength: number,
    color: Readonly<Rgb>,
    { wait = 0, toward = null }: { wait?: number; toward?: number | null } = {}
  ): void {
    const breakup = kind === 'break' || kind === 'blast';
    const scale = breakup ? BREAKUP.least + size / BREAKUP.radius : 1;
    this.send({
      kind,
      x,
      y,
      size,
      scale,
      strength,
      color,
      wait,
      toward,
      glows: breakup,
      from: null,
    });
    if (breakup) {
      this.send({
        kind,
        x,
        y,
        size,
        scale: scale * 0.8,
        strength: strength * BREAKUP.echo,
        color,
        wait: wait + BREAKUP.echoAfter,
        toward,
        glows: false,
        from: null,
      });
    }
  }

  private send(strike: Strike): void {
    if (this.live.length >= STRIKE_LIMIT) {
      this.live.shift();
    }
    this.live.push(strike);
  }

  emit(frame: SceneFrame, still: boolean): void {
    if (still) {
      this.clear();
      return;
    }
    let kept = 0;
    for (const strike of this.live) {
      strike.from ??= frame.time + strike.wait;
      const look = STRIKE[strike.kind];
      const since = frame.time - strike.from;
      if (since >= (strike.glows ? Math.max(look.seconds, AFTERGLOW.seconds) : look.seconds)) {
        continue;
      }
      this.live[kept++] = strike;
      if (since >= 0 && since < look.seconds) {
        this.ring(frame, strike, since / look.seconds);
      }
      if (since >= 0 && strike.glows) {
        this.afterglow(frame, strike, since);
      }
    }
    this.live.length = kept;
  }

  /** The hot ground a breakup leaves, `since` seconds after it. */
  private afterglow(frame: SceneFrame, strike: Strike, since: number): void {
    const { seconds, radius, perSize, light, rise } = AFTERGLOW;
    const left = 1 - since / seconds;
    if (left <= 0) {
      return;
    }
    const { x, y, color } = strike;
    const wide = radius + perSize * strike.size;
    const lit = light * strike.strength * Math.min(1, since / rise) * left * (2 - left);
    // A dome as long as it is wide: a shorter ridge would not reach its full light.
    pushSurge(frame, x - wide / 2, y, x + wide / 2, y, wide, 0, color, lit);
  }

  private ring(frame: SceneFrame, strike: Strike, age: number): void {
    const look = STRIKE[strike.kind];
    const out = strike.size + look.reach * strike.scale * (0.06 + 0.94 * (1 - (1 - age) ** 2));
    const wide = look.width * Math.sqrt(strike.scale) * (1 + age);
    if (!frame.isVisible(strike.x, strike.y, out + wide * 2)) {
      return;
    }
    const left = (1 - age) ** 1.4 * strike.strength;
    // A rock's break tints only the ground near it, however far the swell runs on.
    const past = strike.kind === 'break' ? out / strike.size - BREAK_TINT.from : 0;
    const near = 1 - Math.min(1, Math.max(0, past / (BREAK_TINT.to - BREAK_TINT.from)));
    const light = look.light * (BREAK_TINT.least + (1 - BREAK_TINT.least) * near);
    const push = Math.min(FLOOR_HEAVE.most, look.push * Math.sqrt(strike.scale)) * left;
    emitHeaveRing(frame, strike.x, strike.y, out, wide, push, strike.toward);
    const count = Math.max(12, Math.ceil((Math.PI * 2 * out) / (wide * RING_STEP)));
    run.lift();
    for (let i = 0; i <= count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const share = left * ringShare(angle, strike.toward);
      run.to(
        frame,
        strike.x + Math.cos(angle) * out,
        strike.y + Math.sin(angle) * out,
        wide,
        look.height * strike.scale * share,
        strike.color,
        light * share
      );
    }
  }

  clear(): void {
    this.live.length = 0;
  }
}

/**
 * GLSL shared by the composite and the contour ink: `u_surge` holds light in rgb and height in
 * alpha (in `heightUnit`s) over the view, and `u_surgeStep` is one texel in uv and twice its
 * world size. `bowOf` is how far a swell of the given slope pushes the ground: the ink
 * moves its ends by it and the composite shades the ground it came from, so a line and its
 * terrace edge bow as one. `heaveAt` is how far the pulses of `floorHeave.ts` shove it besides, in
 * world units (`pushHeave` says which components hold them), read only while there are any.
 */
const FLOOR_SURGE_GLSL = `
uniform highp sampler2D u_surge;
uniform highp vec4 u_surgeStep;
uniform highp sampler2D u_heave;
uniform bool u_heaving;
vec2 heaveAt(vec2 uv) {
  if (!u_heaving) { return vec2(0.0); }
  return textureLod(u_heave, uv, 0.0).ag * vec2(${glslFloat(FLOOR_SURGE.heightUnit)}, 1.0);
}
// The uv that spans 'bowSpan' world units along each axis.
vec2 surgeSpan() { return u_surgeStep.xy / u_surgeStep.zw * ${glslFloat(FLOOR_SURGE.bowSpan * 2)}; }
vec2 bowOf(vec2 slope) {
  vec2 bow = slope * ${glslFloat(FLOOR_SURGE.bow)};
  return -bow / (1.0 + length(bow) / ${glslFloat(FLOOR_SURGE.bowMost)});
}
vec2 swellSlope(vec2 uv) {
  vec2 span = surgeSpan();
  float dx = textureLod(u_surge, uv + vec2(span.x, 0.0), 0.0).a - textureLod(u_surge, uv - vec2(span.x, 0.0), 0.0).a;
  float dy = textureLod(u_surge, uv - vec2(0.0, span.y), 0.0).a - textureLod(u_surge, uv + vec2(0.0, span.y), 0.0).a;
  return vec2(dx, dy) * ${glslFloat(FLOOR_SURGE.heightUnit / (FLOOR_SURGE.bowSpan * 2))};
}
// How far the ground at rest at 'uv' has moved.
vec2 movedBy(vec2 uv) { return bowOf(swellSlope(uv)) + heaveAt(uv); }`;

/** For the ink alone: `u_surgeView` is the view's centre and 1 / its world size (y down). */
export const FLOOR_SURGE_INK_GLSL = `${FLOOR_SURGE_GLSL}
uniform highp vec4 u_surgeView;
vec2 surgeUv(vec2 world) {
  vec2 at = (world - u_surgeView.xy) * u_surgeView.zw;
  return vec2(0.5 + at.x, 0.5 - at.y);
}
`;

/** For the ground. Expects `RELIEF_GLSL` and `FLOOR_LIGHT_GLSL` before inclusion. */
export const FLOOR_SURGE_GROUND_GLSL = `${FLOOR_SURGE_GLSL}
// The swell at a point: its light, its slope, and which way along the ground that light comes
// from, as long as it is low (the light is brightest toward its source), and how high it stands.
struct Swell { vec3 light; float height; vec2 slope; vec2 low; };
Swell swellAt(vec2 uv) {
  vec2 span = surgeSpan();
  vec4 here = texture(u_surge, uv);
  vec4 across = texture(u_surge, uv + vec2(span.x, 0.0)) - texture(u_surge, uv - vec2(span.x, 0.0));
  vec4 down = texture(u_surge, uv - vec2(0.0, span.y)) - texture(u_surge, uv + vec2(0.0, span.y));
  const vec3 weigh = vec3(0.3, 0.4, 0.3);
  vec2 toward = vec2(dot(across.rgb, weigh), dot(down.rgb, weigh)) * ${glslFloat(FLOOR_SURGE.lowRadius / (FLOOR_SURGE.bowSpan * 2))};
  float bright = dot(here.rgb, weigh);
  return Swell(here.rgb, here.a,
    vec2(across.a, down.a) * ${glslFloat(FLOOR_SURGE.heightUnit / (FLOOR_SURGE.bowSpan * 2))},
    toward / sqrt(dot(toward, toward) + bright * bright + 1e-7));
}
// Where the ground now under 'world' lies at rest. 'uv' is that point's own, and 'across' the
// world size of the view. A shove is looked up again from there, so ledges stay under their lines.
vec2 groundUnder(Swell swell, vec2 world, vec2 uv, vec2 across) {
  vec2 moved = bowOf(swell.slope);
  if (!u_heaving) { return world - moved; }
  vec2 toUv = vec2(-1.0, 1.0) / across;
  moved += heaveAt(uv);
  moved = movedBy(uv + moved * toUv);
  return world - movedBy(uv + moved * toUv);
}
// Tilts the ground's normal by the swell under it.
vec3 swellNormal(Swell swell, vec3 n) {
  return normalize(n - vec3(swell.slope * ${glslFloat(FLOOR_SURGE.tilt)}, 0.0));
}
// The swell's light on the ground: it comes in along the floor, so it catches slopes and brows
// turned to it, leaves level tops almost alone and stops at ridges between.
vec3 surgeGround(Swell swell, sampler2D bake, vec4 map, vec4 relief, vec2 world, vec3 n, Terrace at, vec3 ground) {
  float bright = max(swell.light.r, max(swell.light.g, swell.light.b));
  if (bright < 0.004) { return vec3(0.0); }
  const float interval = ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float near = sampleReliefFast(bake, world + swell.low * ${glslFloat(FLOOR_SURGE.ridgeNear)}, map).x;
  float far = sampleReliefFast(bake, world + swell.low * ${glslFloat(FLOOR_SURGE.ridgeFar)}, map).x;
  float ridge = smoothstep(0.3, 1.4, (near - max(relief.x, far)) / interval);
  // Ground well above the light shows it only its edges.
  float above = smoothstep(0.5, 2.5, (relief.x - far) / interval);
  vec2 caught = terraceCatch(at, n, swell.low);
  caught.x = max(0.0, caught.x - above * ${glslFloat(FLOOR_LIGHT.terrace.top)}) * (1.0 - ${glslFloat(FLOOR_LIGHT.terrace.shade)} * ridge);
  float share = min(1.0, caught.y / max(caught.x, 1e-3));
  // The crest itself brightens the ground wherever it runs, level tops too, so a wave shows as one.
  float crest = ${glslFloat(FLOOR_SURGE.wave)} * smoothstep(0.08, 0.6, swell.height) * min(1.0, bright);
  float lit = dot(ground, vec3(0.3, 0.5, 0.2));
  vec3 glow = terraceHue(swell.light, ground, share) * caught.x * (${glslFloat(FLOOR_SURGE.ground)} + ${glslFloat(FLOOR_SURGE.relief)} * lit)
    * (1.0 + ${glslFloat(FLOOR_SURGE.crest)} * max(0.0, -relief.w));
  return glow / (1.0 + max(glow.r, max(glow.g, glow.b)) * ${glslFloat(1 / FLOOR_SURGE.glare)}) + ground * crest;
}`;
