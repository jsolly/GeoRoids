/**
 * The floor's surge: how the terrain itself answers a ship. Soft swells of ground, each with a
 * height and a crew-colored light, are gathered into one low-resolution field (brightest and
 * highest win, so overlapping swells never stack). The floor shader tilts the relief by the
 * field's slope and lights the ground and the contour ink with its color, so a swell bends the
 * light of every terrace it passes.
 *
 * - `emitWakeSurge`: every moving hull pushes a bow wave that opens behind it and lingers for
 *   the wake's life. Its height and light grow with the square of the speed, so slow and fast
 *   flight differ in one frame.
 * - `FloorCrossings`: a hull flying free plucks every contour it crosses, and a packet of light runs
 *   off along that line both ways, so plain cruising plays the terrain like strings.
 * - `RideSurge`: a contour lock sends a front down the whole rail both ways, wide enough to
 *   lift the lines beside it; the ride then charges the rail with a glow that flows ahead of
 *   the ship; a rail that breaks under the ship flares amber and shudders, where a chosen
 *   release only fades.
 * - `FloorStrikes`: every blow rings the ground. A chip, a knock, a break and a lost hull each
 *   send one ring of swell and light out through the contours near it, sized by the blow, and so
 *   does the title launch setting its ship down.
 *
 * Reduced motion keeps the light that stays put and drops every swell that runs.
 */

import { sampleSurface } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position } from '../../../shared-types';
import { CONTOUR_LOCK_LOOK } from './floorLook';
import { LockedRail, type RailPoint } from './lockedRail';
import { pushSurge, type SceneFrame } from './sceneFrame';
import { glslFloat, hexToRgb, type Rgb } from './shading';

export const FLOOR_SURGE = {
  /** The field is this many times smaller than the canvas along each side. */
  divisor: 4,
  /** The field keeps heights as a share of this many world units, so eight-bit targets hold them. */
  heightUnit: 40,
  /** How far a unit of the field's slope tilts the ground. */
  tilt: 1.35,
  /**
   * The ground and its contours bow away from a crest: world units moved per unit of the field's
   * slope, and the most any point moves, so a line bends round a swell and springs back.
   */
  bow: 15,
  bowMost: 8,
  /** Light on the ground: a share that falls anywhere, and one that follows how lit the relief is. */
  ground: 0.07,
  relief: 2.1,
  /** Extra light a crest catches as a swell passes under it. */
  crest: 1.5,
  /** Ground light past `glare` rolls off within `glareRoom` more, so a flash keeps its color. */
  glare: 0.32,
  glareRoom: 0.26,
  /** How far the ink turns to the swell's color, and how much brighter it burns. */
  inkTint: 0.85,
  inkGain: 2.4,
  inkWiden: 0.55,
} as const;

/** Bow wave behind a hull; lengths are hull radii unless noted. */
const WAKE = {
  /** Speed (world units per second) at which the wake is at full strength. */
  fullSpeed: 250,
  /** The most a wake of any speed carries. */
  most: 1.15,
  /** Arms: where they leave the hull, how fast they open (world units per second), their width. */
  armOffset: 0.9,
  armSpread: 78,
  armRadius: 0.75,
  armGrowth: 40,
  armHeight: 13,
  armLight: 0.5,
  /** Cross waves: one stands in the ground every this many world units flown. */
  crossEvery: 52,
  crossHeight: 6,
  crossLight: 0.2,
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
  /** Seconds since the hull passed, and the wake's whole life. */
  age: number;
  life: number;
  speed: number;
  radius: number;
}

/** Add the swell a hull left at one point of its path; `cross` when a cross wave stands there. */
export function emitWakeSurge(
  frame: SceneFrame,
  point: Readonly<WakePoint>,
  color: Readonly<Rgb>,
  cross: boolean
): void {
  const { x, y, nx, ny, age, radius } = point;
  const left = 1 - age / point.life;
  if (left <= 0) {
    return;
  }
  const pace = Math.min(WAKE.most, (point.speed / WAKE.fullSpeed) ** 2);
  const rise = Math.min(1, age / WAKE.rise);
  const strength = pace * rise * left;
  if (strength < 0.01) {
    return;
  }
  const open = WAKE.armOffset * radius + WAKE.armSpread * age;
  const wide = WAKE.armRadius * radius + WAKE.armGrowth * age;
  const light = WAKE.armLight * strength * left;
  for (let side = -1; side <= 1; side += 2) {
    const reach = side * open;
    pushSurge(frame, x + nx * reach, y + ny * reach, wide, WAKE.armHeight * strength, color, light);
  }
  if (!cross) {
    return;
  }
  const step = wide * 0.7;
  const count = Math.floor(open / step);
  for (let i = -count; i <= count; i++) {
    // The wave bows back toward its ends, as water does behind a hull.
    const across = i * step;
    pushSurge(
      frame,
      x + nx * across,
      y + ny * across,
      wide * 0.8,
      WAKE.crossHeight * strength,
      color,
      WAKE.crossLight * strength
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
  frontLight: 1.25,
  /** The light it drags behind it along the rail. */
  tail: 520,
  tailStep: 60,
  tailRadius: 190,
  tailLight: 0.62,
  /** Riding: seconds to full charge, how far the glow runs ahead and behind, and its width. */
  chargeSeconds: 1.8,
  glowAhead: 1100,
  glowBehind: 300,
  glowStep: 48,
  glowRadius: 96,
  glowGrowth: 80,
  glowLight: 0.16,
  /** The swell of light under each comet the rail sends ahead (`CONTOUR_LOCK_LOOK.flow`). */
  flowLight: 0.34,
  flowHeight: 9,
  /** Break: seconds, how far the shudder runs, its light and swell. */
  breakSeconds: 0.55,
  breakReach: 420,
  breakLight: 1.1,
  breakHeight: 34,
} as const;

/** The color a rail breaks in, whoever rode it. */
export const RAIL_BREAK_COLOR: Readonly<Rgb> = hexToRgb('#FDBA74');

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
  /** When this ride began: hopping between lines keeps it going. */
  private ridingSince = Number.NEGATIVE_INFINITY;
  private readonly step: RideStep = { landed: false, released: false, broke: false };
  private readonly point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };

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
      this.locked = false;
      this.broke = broken;
      this.endedAt = time;
    }
    return step;
  }

  /** 0..1: how far the ride has charged. */
  charge(time: number): number {
    if (!this.locked) {
      return 0;
    }
    const ridden = Math.min(1, Math.max(0, (time - this.ridingSince) / RIDE.chargeSeconds));
    return ridden * (2 - ridden);
  }

  /** Whether the rail needs finding: something of this ride still shows on the floor. */
  live(time: number): boolean {
    return (
      this.locked ||
      time - this.engagedAt < RIDE.frontSeconds ||
      (this.broke && time - this.endedAt < RIDE.breakSeconds)
    );
  }

  /**
   * Add this ride's front, glow or break along `rail`, ridden `way` at `pace` (0..1). `still`
   * (reduced motion) keeps the glow and drops everything that runs through the ground.
   */
  emit(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    pace: number,
    color: Readonly<Rgb>,
    still: boolean
  ): void {
    const { time } = frame;
    const front = (time - this.engagedAt) / RIDE.frontSeconds;
    if (!still && front >= 0 && front < 1) {
      const reach = RIDE.frontReach * (1 - (1 - front) ** 2);
      this.front(frame, rail, reach, 1 - front, color);
    }
    if (this.locked) {
      this.glow(frame, rail, way, pace, color, still);
    } else if (this.broke && !still) {
      const age = (time - this.endedAt) / RIDE.breakSeconds;
      if (age >= 0 && age < 1) {
        this.shudder(frame, rail, age);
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
      if (rail.pointAt(way * reach, point)) {
        for (let i = -across; i <= across; i++) {
          const off = i * RIDE.frontStep;
          const fall = 1 - (i / (across + 1)) ** 2;
          // The ends of the front trail its middle.
          const lag = -way * (1 - fall) * 90;
          pushSurge(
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
      for (let back = RIDE.tailStep; back < Math.min(reach, RIDE.tail); back += RIDE.tailStep) {
        if (rail.pointAt(way * (reach - back), point)) {
          const light = RIDE.tailLight * (1 - back / RIDE.tail) * left;
          pushSurge(frame, point.x, point.y, RIDE.tailRadius, 0, color, light);
        }
      }
    }
  }

  /** The charged rail: a band of light round it, with pulses flowing ahead of the ship. */
  private glow(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    pace: number,
    color: Readonly<Rgb>,
    still: boolean
  ): void {
    const { point } = this;
    const { speed, spacing } = CONTOUR_LOCK_LOOK.flow;
    const charge = this.charge(frame.time) * (0.35 + 0.65 * pace);
    const ahead = 260 + (RIDE.glowAhead - 260) * charge;
    const radius = RIDE.glowRadius + RIDE.glowGrowth * charge;
    // Distances run from a fixed point of the rail, so the pulses pass the ship evenly.
    for (let s = -RIDE.glowBehind; s <= ahead; s += RIDE.glowStep) {
      const fall = s < 0 ? 1 + s / RIDE.glowBehind : 1 - s / ahead;
      if (fall <= 0 || !rail.pointAt(s * way, point)) {
        continue;
      }
      const phase = (s - frame.time * speed) / spacing;
      const flow = still ? 0 : (0.5 + 0.5 * Math.cos(phase * Math.PI * 2)) ** 3;
      const soft = Math.sqrt(fall);
      const light = (RIDE.glowLight * (0.4 + 0.6 * charge) + RIDE.flowLight * flow * charge) * soft;
      pushSurge(
        frame,
        point.x,
        point.y,
        radius,
        RIDE.flowHeight * flow * charge * soft,
        color,
        light
      );
    }
  }

  /** The rail snaps: an amber flare that shudders outward and dies. */
  private shudder(frame: SceneFrame, rail: LockedRail, age: number): void {
    const { point } = this;
    const reach = RIDE.breakReach * Math.sqrt(age);
    const left = (1 - age) ** 2;
    const flicker = 0.6 + 0.4 * Math.cos(age * Math.PI * 9);
    for (let s = -reach; s <= reach; s += RIDE.frontStep) {
      if (rail.pointAt(s, point)) {
        const edge = Math.abs(s) / Math.max(1, reach);
        pushSurge(
          frame,
          point.x,
          point.y,
          40 + 50 * age,
          RIDE.breakHeight * left * edge,
          RAIL_BREAK_COLOR,
          RIDE.breakLight * left * flicker
        );
      }
    }
  }
}

const PLUCK = {
  /** Seconds the light runs, how far (world units), and the length of the tail it drags. */
  seconds: 0.8,
  reach: 700,
  tail: 230,
  step: 11,
  /** A narrow swell, so it is the line that lights rather than the ground round it. */
  radius: 24,
  height: 9,
  light: 1.5,
  /** The head runs this far toward white. */
  hot: 0.6,
  /** Speed (world units per second) of a full pluck. */
  fullSpeed: 180,
  /** Lines crossed closer together than this many seconds each ring softer, down to `softest`. */
  apart: 0.3,
  softest: 0.4,
  /** The same line is not plucked again this soon: a hull may weave along it. */
  again: 0.5,
} as const;
/** The most lines ringing at once; past it the oldest gives way. */
const PLUCK_LIMIT = 16;

interface Pluck {
  level: number;
  x: number;
  y: number;
  from: number;
  strength: number;
  color: Rgb;
}

interface Crosser {
  /** The terrace the hull was over: the whole contour levels at or under it. */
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
    const terrace = Math.floor(height / TERRAIN.CONTOUR_INTERVAL);
    let crosser = this.crossers.get(id);
    if (!crosser || crosser.seen < this.generation - 1) {
      crosser = { terrace, lastLevel: Number.NaN, lastAt: Number.NEGATIVE_INFINITY, seen: 0 };
      this.crossers.set(id, crosser);
    }
    crosser.seen = this.generation;
    if (terrace === crosser.terrace) {
      return;
    }
    const level = Math.max(terrace, crosser.terrace);
    const near = Math.abs(terrace - crosser.terrace) <= 2;
    crosser.terrace = terrace;
    const since = time - crosser.lastAt;
    if (!near || (level === crosser.lastLevel && since < PLUCK.again)) {
      return;
    }
    crosser.lastLevel = level;
    crosser.lastAt = time;
    const strength =
      Math.min(1, speed / PLUCK.fullSpeed) *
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
    if (still) {
      this.live.length = 0;
      return;
    }
    let kept = 0;
    for (const pluck of this.live) {
      const age = (frame.time - pluck.from) / PLUCK.seconds;
      if (age >= 1) {
        continue;
      }
      this.live[kept++] = pluck;
      if (this.rail.locate(frame.contours, pluck.level, pluck.x, pluck.y)) {
        this.run(frame, pluck, age);
      }
    }
    this.live.length = kept;
  }

  /** Two packets of light, one each way along the line, each a hot head dragging a tail. */
  private run(frame: SceneFrame, pluck: Pluck, age: number): void {
    const { point, hot } = this;
    const reach = PLUCK.reach * (1 - (1 - age) ** 1.5);
    const left = (1 - age) ** 1.3 * pluck.strength;
    for (let c = 0; c < 3; c++) {
      const own = pluck.color[c] as number;
      hot[c] = own + (1 - own) * PLUCK.hot;
    }
    for (let way = -1; way <= 1; way += 2) {
      // From the end of the tail out to the head, the way a rail is quickest to walk.
      const steps = Math.floor(Math.min(reach, PLUCK.tail - PLUCK.step) / PLUCK.step);
      for (let n = steps; n >= 0; n--) {
        const back = n * PLUCK.step;
        if (!this.rail.pointAt(way * (reach - back), point)) {
          continue;
        }
        const fall = (1 - back / PLUCK.tail) ** 1.6 * left;
        const color = back < PLUCK.step * 2 ? hot : pluck.color;
        pushSurge(
          frame,
          point.x,
          point.y,
          PLUCK.radius,
          PLUCK.height * fall,
          color,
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
 * What each kind of blow, and a launch's landing, sends out: seconds, how far past the struck body's edge (world units),
 * the ring's width, height and light. Short, so the ground is calm again before the next one.
 */
const STRIKE = {
  hit: { seconds: 0.36, reach: 105, width: 13, height: 8, light: 0.5 },
  knock: { seconds: 0.42, reach: 150, width: 17, height: 13, light: 0.5 },
  break: { seconds: 0.62, reach: 300, width: 27, height: 26, light: 1 },
  blast: { seconds: 0.8, reach: 460, width: 34, height: 34, light: 1.2 },
  land: { seconds: 0.95, reach: 430, width: 30, height: 38, light: 1.5 },
} as const;
/** The most blows ringing at once; past it the oldest gives way. */
const STRIKE_LIMIT = 24;
/** Swells stand this share of their radius apart along a ring: farther, and the ring beads. */
const RING_STEP = 0.36;

interface Strike {
  kind: keyof typeof STRIKE;
  x: number;
  y: number;
  size: number;
  strength: number;
  color: Readonly<Rgb>;
  wait: number;
  /** Null until a frame draws it, so a slow frame never swallows its start. */
  from: number | null;
}

/** The blows ringing out through the floor. */
export class FloorStrikes {
  private readonly live: Strike[] = [];

  /** A blow of 0..1 `strength` on a body of radius `size`, felt `wait` seconds from the next frame. */
  add(
    kind: keyof typeof STRIKE,
    { x, y }: Position,
    size: number,
    strength: number,
    color: Readonly<Rgb>,
    wait = 0
  ): void {
    if (this.live.length >= STRIKE_LIMIT) {
      this.live.shift();
    }
    this.live.push({ kind, x, y, size, strength, color, wait, from: null });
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
      const age = (frame.time - strike.from) / look.seconds;
      if (age >= 1) {
        continue;
      }
      this.live[kept++] = strike;
      if (age >= 0) {
        this.ring(frame, strike, age);
      }
    }
    this.live.length = kept;
  }

  private ring(frame: SceneFrame, strike: Strike, age: number): void {
    const look = STRIKE[strike.kind];
    const out = strike.size + look.reach * (0.06 + 0.94 * (1 - (1 - age) ** 2));
    const wide = look.width * (1 + age);
    if (!frame.isVisible(strike.x, strike.y, out + wide * 2)) {
      return;
    }
    const left = (1 - age) ** 1.4 * strike.strength;
    const count = Math.max(6, Math.ceil((Math.PI * 2 * out) / (wide * RING_STEP)));
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      pushSurge(
        frame,
        strike.x + Math.cos(angle) * out,
        strike.y + Math.sin(angle) * out,
        wide,
        look.height * left,
        strike.color,
        look.light * left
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
 * world size. `surgeBow` is how far the swell under a point pushes the ground there: the ink
 * moves its ends by it and the composite shades the ground it came from, so a line and its
 * terrace edge bow as one.
 */
const FLOOR_SURGE_GLSL = `
uniform highp sampler2D u_surge;
uniform highp vec4 u_surgeStep;
vec2 surgeBow(vec2 uv) {
  vec2 reach = u_surgeStep.xy * 2.0;
  float dx = textureLod(u_surge, uv + vec2(reach.x, 0.0), 0.0).a - textureLod(u_surge, uv - vec2(reach.x, 0.0), 0.0).a;
  float dy = textureLod(u_surge, uv - vec2(0.0, reach.y), 0.0).a - textureLod(u_surge, uv + vec2(0.0, reach.y), 0.0).a;
  vec2 bow = vec2(dx, dy) / (u_surgeStep.zw * 2.0) * ${glslFloat(FLOOR_SURGE.heightUnit * FLOOR_SURGE.bow)};
  return -bow / (1.0 + length(bow) / ${glslFloat(FLOOR_SURGE.bowMost)});
}`;

/** For the ink alone: `u_surgeView` is the view's centre and 1 / its world size (y down). */
export const FLOOR_SURGE_INK_GLSL = `${FLOOR_SURGE_GLSL}
uniform highp vec4 u_surgeView;
vec2 surgeUv(vec2 world) {
  vec2 at = (world - u_surgeView.xy) * u_surgeView.zw;
  return vec2(0.5 + at.x, 0.5 - at.y);
}`;

export const FLOOR_SURGE_GROUND_GLSL = `${FLOOR_SURGE_GLSL}
// Tilts the ground's normal by the swell under it.
vec3 surgeNormal(vec2 uv, vec3 n) {
  float dx = texture(u_surge, uv + vec2(u_surgeStep.x, 0.0)).a - texture(u_surge, uv - vec2(u_surgeStep.x, 0.0)).a;
  float dy = texture(u_surge, uv - vec2(0.0, u_surgeStep.y)).a - texture(u_surge, uv + vec2(0.0, u_surgeStep.y)).a;
  return normalize(n - vec3(dx / u_surgeStep.z, dy / u_surgeStep.w, 0.0) * ${glslFloat(FLOOR_SURGE.tilt * FLOOR_SURGE.heightUnit)});
}
vec3 surgeGround(vec3 light, vec3 ground, float cavity) {
  float lit = dot(ground, vec3(0.3, 0.5, 0.2));
  vec3 glow = light * (${glslFloat(FLOOR_SURGE.ground)} + ${glslFloat(FLOOR_SURGE.relief)} * lit)
    * (1.0 + ${glslFloat(FLOOR_SURGE.crest)} * max(0.0, -cavity));
  float over = max(0.0, max(glow.r, max(glow.g, glow.b)) - ${glslFloat(FLOOR_SURGE.glare)});
  float kept = ${glslFloat(FLOOR_SURGE.glare)} + ${glslFloat(FLOOR_SURGE.glareRoom)} * (1.0 - exp(-over / ${glslFloat(FLOOR_SURGE.glareRoom)}));
  return over > 0.0 ? glow * (kept / (over + ${glslFloat(FLOOR_SURGE.glare)})) : glow;
}`;
