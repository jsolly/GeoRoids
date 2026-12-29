/**
 * Effect particles live in one preallocated ring. A particle is written once,
 * when it is spawned, and never integrated afterwards: its position at any
 * time is a closed-form function of its spawn row (`particlePositionAt`), which
 * the WebGL2 vertex shader evaluates with the GLSL in `PARTICLE_MOTION_GLSL`
 * and the Canvas 2D twin evaluates in TypeScript. Spawning never allocates.
 */

export const PARTICLE_FLOATS = 16;

/** How a particle is drawn. Additive kinds add light; smoke and dust occlude. */
export const PARTICLE_KIND = {
  /** Hot ball that cools from white through its color to ember red. */
  fire: 0,
  /** A comet: a hot head on a tail that tapers to nothing back along its path. */
  spark: 1,
  /** Soft occluding puff that curls and fades. */
  smoke: 2,
  /** Short full-bright flash disc. */
  flash: 3,
  /** Expanding shockwave ring. */
  ring: 4,
  /** Soft glow dot (engine wash, embers, muzzle glints). */
  glow: 5,
  /** A puff of dust (`puffs.ts`). Every body stands in front of it, so it never hides a danger. */
  dust: 6,
  /** A puff of fire that burns down to dark smoke. It lies under every body, as dust does. */
  blaze: 7,
  /** A sliver that winks as it turns: a small four-pointed star. */
  glint: 8,
  /** The one body of fire metal and rubble go up in (`fireballs.ts`), under every body. Its size is the farthest it gets. */
  fireball: 9,
  /** A spark struck off a rock: white-hot, then its color, swerving as it slows. */
  cinder: 10,
} as const;
export type ParticleKind = (typeof PARTICLE_KIND)[keyof typeof PARTICLE_KIND];

interface ParticleSpawn {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Effects-clock seconds at spawn. */
  t0: number;
  /** Seconds. */
  life: number;
  size0: number;
  size1: number;
  r: number;
  g: number;
  b: number;
  a: number;
  kind: ParticleKind;
  /** Exponential velocity damping per second. */
  drag: number;
  /** Seed in 0..1 for per-particle variation (rotation, noise). */
  seed: number;
  /**
   * Sideways sway, in world units, that grows with age: exhaust and smoke curl
   * across their direction of travel instead of flying ruler-straight.
   */
  curl?: number;
}

/**
 * Position along a damped straight path: v(t) = v0·e^(−k·t), so
 * x(t) = x0 + v0·(1 − e^(−k·t))/k. `PARTICLE_MOTION_GLSL` is the same formula.
 */
export function particlePositionAt(x0: number, v0: number, drag: number, age: number): number {
  return drag > 0.001 ? x0 + (v0 * (1 - Math.exp(-drag * age))) / drag : x0 + v0 * age;
}

/** Whether particles of `kind` hang over the floor, under every body. */
export function particleLiesLow(kind: number): boolean {
  return (
    kind === PARTICLE_KIND.dust || kind === PARTICLE_KIND.blaze || kind === PARTICLE_KIND.fireball
  );
}

/** How brightly a glint shines this far through its life: dark most of the time, then a flash. */
export function glintWink(seed: number, progress: number): number {
  return Math.abs(Math.sin((progress * (3 + 4 * seed) + seed * 9) * Math.PI)) ** 5;
}
export const GLINT_WINK_GLSL = `
float glintWink(float seed, float progress) {
  return pow(abs(sin((progress * (3.0 + 4.0 * seed) + seed * 9.0) * 3.14159265)), 5.0);
}`;

/** Radians per second of a curling particle's sway. */
const CURL_RATE = 7.5;

/**
 * Sideways offset of a curling particle, along the left normal of its launch
 * velocity: a sway that starts at zero and widens as the particle ages.
 * `PARTICLE_MOTION_GLSL` is the same formula.
 */
export function particleCurlAt(curl: number, seed: number, age: number, progress: number): number {
  return curl * Math.sin(age * CURL_RATE + seed * 6.2831853) * progress;
}

/**
 * Sparks off a rock (`cinder`) swerve as the air takes hold of them, each its own way by its seed: the
 * way flown turns by this many radians in all, and so, twice as far, does the way the streak points.
 */
const CINDER_SWERVE = 1.1;
/** How long a streak is against a plain spark's, from the shortest to the longest. */
const CINDER_STREAK = [0.45, 1.5] as const;

export function cinderSwerve(seed: number, progress: number): number {
  return (seed - 0.5) * CINDER_SWERVE * progress;
}
export function cinderStreak(seed: number): number {
  return CINDER_STREAK[0] + (CINDER_STREAK[1] - CINDER_STREAK[0]) * ((seed * 7) % 1) ** 2;
}
/** How much of a cinder is still white-hot. */
export function cinderHeat(progress: number): number {
  return Math.exp(-4.5 * progress);
}
export const CINDER_GLSL = `
float cinderSwerve(float seed, float progress) {
  return (seed - 0.5) * ${CINDER_SWERVE.toFixed(4)} * progress;
}
float cinderStreak(float seed) {
  float share = fract(seed * 7.0);
  return ${CINDER_STREAK[0].toFixed(4)} + ${(CINDER_STREAK[1] - CINDER_STREAK[0]).toFixed(4)} * share * share;
}`;
/** How fast that sway carries it sideways, world units per second: the way a curling spark leans. */
export function particleSwingAt(curl: number, seed: number, age: number, life: number): number {
  const phase = age * CURL_RATE + seed * 6.2831853;
  return (curl * (Math.sin(phase) + age * CURL_RATE * Math.cos(phase))) / life;
}

/** How far a spark reaches either side of its place, as seconds of its flight. */
export const SPARK_STRETCH = 0.035;

/** Size grows from size0 toward size1 on an ease-out curve. */
export function particleSizeAt(size0: number, size1: number, progress: number): number {
  const eased = 1 - (1 - progress) * (1 - progress);
  return size0 + (size1 - size0) * eased;
}

/**
 * A burst's glow keeps off the pilot's own hull: a flash or ring wider than `wide` hulls is this dim
 * within `from` hull radii of its middle, and whole again from `to`.
 */
export const HULL_MASK = { wide: 1.5, dim: 0.2, from: 1, to: 2.2 } as const;

export const PARTICLE_MOTION_GLSL = `
float particleAxis(float x0, float v0, float drag, float age) {
  return drag > 0.001 ? x0 + v0 * (1.0 - exp(-drag * age)) / drag : x0 + v0 * age;
}
float particleCurl(float curl, float seed, float age, float progress) {
  return curl * sin(age * ${CURL_RATE.toFixed(4)} + seed * 6.2831853) * progress;
}
float particleSwing(float curl, float seed, float age, float life) {
  float phase = age * ${CURL_RATE.toFixed(4)} + seed * 6.2831853;
  return curl * (sin(phase) + age * ${CURL_RATE.toFixed(4)} * cos(phase)) / life;
}
float particleSize(float s0, float s1, float progress) {
  return s0 + (s1 - s0) * (1.0 - (1.0 - progress) * (1.0 - progress));
}`;

/**
 * A fixed-capacity ring of spawn rows. When full, the oldest row is
 * overwritten. Backends upload `[dirtyFrom, dirtyTo)` and draw `[tail, head)`.
 */
export class ParticleRing {
  readonly data: Float32Array;
  private readonly deathAt: Float32Array;
  private headIndex = 0;
  private tailIndex = 0;
  private dirtyLow: number;
  private dirtyHigh = -1;
  private spawnedTotal = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error(`Particle ring capacity must be a positive integer, got ${capacity}`);
    }
    this.data = new Float32Array(capacity * PARTICLE_FLOATS);
    this.deathAt = new Float32Array(capacity);
    this.dirtyLow = capacity;
  }

  /** Index of the oldest possibly live row. */
  get tail(): number {
    return this.tailIndex;
  }

  /** Index one past the newest row. */
  get head(): number {
    return this.headIndex;
  }

  get spawned(): number {
    return this.spawnedTotal;
  }

  spawn(p: ParticleSpawn): void {
    const index = this.headIndex;
    const o = index * PARTICLE_FLOATS;
    const d = this.data;
    d[o] = p.x;
    d[o + 1] = p.y;
    d[o + 2] = p.vx;
    d[o + 3] = p.vy;
    d[o + 4] = p.t0;
    d[o + 5] = p.life;
    d[o + 6] = p.size0;
    d[o + 7] = p.size1;
    d[o + 8] = p.r;
    d[o + 9] = p.g;
    d[o + 10] = p.b;
    d[o + 11] = p.a;
    d[o + 12] = p.kind;
    d[o + 13] = p.drag;
    d[o + 14] = p.curl ?? 0;
    d[o + 15] = p.seed;
    this.deathAt[index] = p.t0 + p.life;
    this.headIndex = (index + 1) % this.capacity;
    if (this.headIndex === this.tailIndex) {
      // Full: the oldest row is overwritten next.
      this.tailIndex = (this.tailIndex + 1) % this.capacity;
    }
    this.dirtyLow = Math.min(this.dirtyLow, index);
    this.dirtyHigh = Math.max(this.dirtyHigh, index);
    this.spawnedTotal += 1;
  }

  /** Retire rows whose life ended before `time`, oldest first. */
  retire(time: number): void {
    while (this.tailIndex !== this.headIndex && (this.deathAt[this.tailIndex] as number) <= time) {
      this.tailIndex = (this.tailIndex + 1) % this.capacity;
    }
  }

  /** Rows that changed since the last call, as [from, to); empty when from >= to. */
  takeDirty(out: { from: number; to: number }): { from: number; to: number } {
    out.from = this.dirtyLow;
    out.to = this.dirtyHigh + 1;
    this.dirtyLow = this.capacity;
    this.dirtyHigh = -1;
    return out;
  }

  /** Live rows at `time` (for diagnostics and tests). */
  liveCount(time: number): number {
    let live = 0;
    for (let i = this.tailIndex; i !== this.headIndex; i = (i + 1) % this.capacity) {
      const o = i * PARTICLE_FLOATS;
      const t0 = this.data[o + 4] as number;
      if (t0 <= time && (this.deathAt[i] as number) > time) {
        live++;
      }
    }
    return live;
  }

  clear(): void {
    this.headIndex = 0;
    this.tailIndex = 0;
    this.dirtyLow = this.capacity;
    this.dirtyHigh = -1;
  }
}
