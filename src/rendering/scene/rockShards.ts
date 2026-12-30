/**
 * Shards of a broken rock and flakes off a failing one: small faceted bodies in
 * the parent's mineral, lit like any rock, that leave it with its velocity and
 * spin plus a radial kick, trail hot motes, tumble, bounce off the rocks round
 * them, cool, and shrink away or crumble; none ever turns see-through. They are
 * visual debris with no hit size and no part in the physics; the server's own
 * fragments (a colossal rock's halves) stay rocks.
 * Every shard's pose is a closed-form function of its age, so the pool never
 * integrates and never allocates after it is built.
 */

import { PARTICLE_KIND, type ParticleRing, particlePositionAt } from './particles';
import { rollTurn } from './rockBodies';
import { ROCK_SHARD_VARIANTS, ROCK_WEDGE_VARIANTS, rockForms } from './rockForms';
import { ROCK_MINERAL, type RockMineralId, rockSurface } from './rockMinerals';
import { pushRock, type SceneFrame } from './sceneFrame';

/** How a break throws its shards and how they live. */
const ROCK_SHARD = {
  capacity: 480,
  /** A break throws `min + radius / perCount` shards, at most `max`. */
  min: 15,
  max: 30,
  perCount: 5,
  /**
   * Mixed sizes, as shares of the parent's radius: the slabs it parts into and its other big
   * pieces (`SHARD_THROW`), then a `mediumShare` of the rest medium, the remainder small. Never below `floor` world units,
   * and a rock smaller than `burstsAs` throws pieces cut from one that large.
   */
  mediumShare: 0.4,
  medium: [0.13, 0.22],
  small: [0.06, 0.12],
  floor: 3,
  burstsAs: 32,
  /** Radial kick, world units per second, before the parent's own motion is added; small pieces fly faster. */
  kickMin: 90,
  kickMax: 520,
  /** Extra tumble, radians per second, either way. */
  spinMin: 2.5,
  spinMax: 11,
  /** Velocity and tumble damping per second. */
  drag: 2.1,
  /** Seconds each kind of piece lives: big chunks tumble longest, splinters vanish first. */
  chunkLife: [0.65, 0.85],
  mediumLife: [0.6, 1.0],
  smallLife: [0.3, 0.5],
  /**
   * None of it hurts anybody: once their heat is gone small pieces and chips are this dim, big
   * ones that dim, and none casts a shadow, so what can hurt stands out of them.
   */
  litter: 0.55,
  spent: 0.3,
  /** A shard is white-hot for this long after it is thrown, then cools. */
  hotSeconds: 0.7,
  /** Fraction of its life after which a shard shrinks away to nothing, cold; it never turns see-through. */
  shrinkFrom: 0.5,
  /** A shard that meets a neighbouring rock bounces off with this share of its speed. */
  bounce: 0.55,
  /** Speeds under this (world units per second) carry a shard into no bounce worth drawing. */
  bounceSpeed: 25,
  /**
   * A big chunk crumbles into this many crumbs, this share of its size, and a puff of dust. They
   * are still pieces of it: as lit, and hot from the break, cooling as they scatter and shrink.
   */
  crumbs: 9,
  crumb: [0.18, 0.46],
  crumbHeat: 0.5,
  crumbKick: [30, 190],
  /** Hot motes a chunk or middling shard leaves along its path, and the seconds they span. */
  trail: 9,
  trailSeconds: 0.34,
  trailLife: 0.3,
  /** Out of a fire, this many of the biggest pieces draw smoke after them: its puffs, the seconds they span, each one's life, and how far out (radii of the rock) the fire ends and the smoke begins. */
  smoking: 6,
  smokes: 14,
  smokeSeconds: 0.6,
  smokeFrom: 1,
  /** A slab thrown out of a fire comes to rest at least this far (radii) from where it lay. */
  clears: 1.15,
  smokeLife: 0.6,
  /** Shards start this high over the floor (in their radius) and sink to `liftEnd`. */
  liftStart: 0.45,
  liftEnd: 0.1,
} as const;

/** What trails behind a piece out of a fire burns this color before it is smoke. */
const BURNING = [1, 0.33, 0.05] as const;

/** How each mineral comes apart: big pieces, their share of the parent, how hard they fly and how hot they start. */
interface ShardThrow {
  /** Size of a slab with the whole rock in it, against the rock: a lesser one goes by its share. */
  slab: number;
  /** Big pieces besides the slabs. */
  chunks: number;
  chunk: readonly [number, number];
  kick: number;
  heat: number;
  /** Its pieces come out of a fire. */
  smokes?: true;
}
const COARSE: ShardThrow = {
  slab: 0.9,
  chunks: 0,
  chunk: [0.3, 0.4],
  kick: 0.85,
  heat: 0.5,
};
const SHARD_THROW: Readonly<Record<RockMineralId, ShardThrow>> = {
  [ROCK_MINERAL.plain]: COARSE,
  // Great clean slabs and little else.
  [ROCK_MINERAL.ice]: {
    slab: 1.02,
    chunks: 0,
    chunk: [0.3, 0.4],
    kick: 1,
    heat: 0.45,
  },
  [ROCK_MINERAL.metal]: {
    slab: 0.98,
    chunks: 0,
    chunk: [0.3, 0.4],
    kick: 1.15,
    heat: 0.95,
    smokes: true,
  },
  [ROCK_MINERAL.rubble]: {
    slab: 0.84,
    chunks: 2,
    chunk: [0.26, 0.36],
    kick: 0.95,
    heat: 0.7,
    smokes: true,
  },
  [ROCK_MINERAL.crystal]: {
    slab: 0.8,
    chunks: 2,
    chunk: [0.24, 0.36],
    kick: 1.25,
    heat: 0.5,
  },
  [ROCK_MINERAL.slag]: { ...COARSE, smokes: true },
};

/** Chips a laser or a knock breaks off the struck face: tiny, quick, gone in a second. */
const ROCK_CHIP = {
  sizeMin: 0.04,
  sizeMax: 0.075,
  floor: 1.3,
  kickMin: 90,
  kickMax: 290,
  /** Radians either side of the face's normal. */
  spread: 0.7,
  lifeMin: 0.22,
  lifeMax: 0.4,
} as const;

/** Crumbs of a big piece that fell apart. */
const ROCK_CRUMB = { lifeMin: 0.3, lifeMax: 0.5 } as const;

/** How long the chunk a rock loses to damage tumbles. */
const ROCK_CHUNK = { lifeMin: 0.65, lifeMax: 0.85 } as const;

/** Flakes chipped off a failing rock: small, slow, short-lived shards. */
const ROCK_FLAKE = {
  sizeMin: 0.06,
  sizeMax: 0.12,
  floor: 1.6,
  kickMin: 18,
  kickMax: 55,
  lifeMin: 0.35,
  lifeMax: 0.5,
} as const;

/** The broken rock, as it was on the frame it broke. */
export interface ShatteredRock {
  x: number;
  y: number;
  /** World units per second. */
  vx: number;
  vy: number;
  /** Radians per second. */
  spin: number;
  angle: number;
  size: number;
  mineral: RockMineralId;
  seed: number;
}

/** A slab the fissures of a broken rock had cut loose: the way it lies from the middle in view axes, and its share of the rock. */
export interface LooseSlab {
  x: number;
  y: number;
  share: number;
}

/** A rock that breaks, and the slabs it comes apart into. */
export interface BrokenRock extends ShatteredRock {
  slabs: readonly LooseSlab[];
}

/** x, y, vx, vy | angle, turn, born, life | size, mineral, seed, variant | heat, damage, flown, rest | chunk, litter */
const SHARD_FLOATS = 18;

/** A rock standing in the way of flying shards. */
export interface ShardObstacle {
  x: number;
  y: number;
  radius: number;
}

/** The radius a rock of radius `size` bursts at: a small one-shot rock still pays off. */
export function burstRadius(size: number): number {
  return Math.max(size, ROCK_SHARD.burstsAs);
}

export class RockShards {
  private readonly rows = new Float32Array(ROCK_SHARD.capacity * SHARD_FLOATS);
  private head = 0;
  private live = 0;

  constructor(private readonly random: () => number) {}

  /**
   * A rock broke at effects time `time`: throw 15-30 shards of mixed sizes from
   * all through its body, each `lead` seconds or less into its flight. The slabs
   * its fissures had cut fly slowest and live longest, each off the way it lay.
   */
  shatter(
    rock: BrokenRock,
    time: number,
    lead: number,
    obstacles: readonly ShardObstacle[],
    particles: ParticleRing
  ): void {
    const count = Math.min(
      ROCK_SHARD.max,
      ROCK_SHARD.min + Math.floor(rock.size / ROCK_SHARD.perCount)
    );
    const way = SHARD_THROW[rock.mineral];
    const chunks = rock.slabs.length + way.chunks;
    const mediumUntil = chunks + Math.round((count - chunks) * ROCK_SHARD.mediumShare);
    for (let i = 0; i < count; i++) {
      const slab = rock.slabs[i];
      const chunk = i < chunks;
      const range = chunk ? way.chunk : i < mediumUntil ? ROCK_SHARD.medium : ROCK_SHARD.small;
      const share = slab
        ? way.slab * Math.sqrt(slab.share)
        : range[0] + (range[1] - range[0]) * this.random();
      const size = Math.max(ROCK_SHARD.floor, burstRadius(rock.size) * share);
      // From anywhere in the body, thrown out from the centre, faster the smaller it is.
      const direction = slab ? Math.atan2(slab.y, slab.x) : this.random() * Math.PI * 2;
      // A slab that lay toward the eye or away from it hardly moves across the floor.
      const flat = slab ? Math.hypot(slab.x, slab.y) : 1;
      const reach = rock.size * (chunk ? 0.5 * flat : 0.75 * Math.sqrt(this.random()));
      const nimble = Math.max(slab ? 0.75 : 0, 1.25 - share * 1.6);
      const kick =
        (ROCK_SHARD.kickMin + (ROCK_SHARD.kickMax - ROCK_SHARD.kickMin) * this.random() ** 1.4) *
        nimble *
        way.kick *
        (0.35 + 0.65 * flat);
      const clear =
        way.smokes && chunk ? ROCK_SHARD.clears * burstRadius(rock.size) * ROCK_SHARD.drag : 0;
      const life = chunk
        ? ROCK_SHARD.chunkLife
        : i < mediumUntil
          ? ROCK_SHARD.mediumLife
          : ROCK_SHARD.smallLife;
      this.spawn(
        rock,
        time - lead * (0.5 + 0.5 * this.random()),
        direction,
        reach,
        Math.max(kick, clear * (0.8 + 0.4 * this.random())),
        size,
        way.heat,
        {
          lifeMin: life[0],
          lifeMax: life[1],
        }
      );
      const row = (this.head + ROCK_SHARD.capacity - 1) % ROCK_SHARD.capacity;
      if (chunk) {
        this.makeWedge(row);
      }
      if (i >= mediumUntil) {
        this.rows[row * SHARD_FLOATS + 17] = 1;
      }
      this.deflect(row, obstacles);
      if (i < mediumUntil) {
        this.trail(row, particles);
      }
      if (way.smokes && i < ROCK_SHARD.smoking) {
        this.smoke(row, rock, particles);
      }
    }
  }

  /** Row `index` is a big piece: a wedge of the parent, which crumbles in the end. */
  private makeWedge(index: number): void {
    const o = index * SHARD_FLOATS;
    this.rows[o + 11] = Math.floor(ROCK_WEDGE_VARIANTS * this.random());
    this.rows[o + 16] = 1;
  }

  /**
   * Where a shard's path first meets a neighbouring rock, end it there and carry
   * on in a second row, thrown back off that rock: both stay closed-form.
   */
  private deflect(index: number, obstacles: readonly ShardObstacle[]): void {
    const d = this.rows;
    const o = index * SHARD_FLOATS;
    const vx = d[o + 2] as number;
    const vy = d[o + 3] as number;
    const speed = Math.hypot(vx, vy);
    let path = speed / ROCK_SHARD.drag;
    let met: ShardObstacle | null = null;
    for (const rock of obstacles) {
      const dx = rock.x - (d[o] as number);
      const dy = rock.y - (d[o + 1] as number);
      const reach = rock.radius + (d[o + 8] as number) * 0.6;
      const along = (dx * vx + dy * vy) / speed;
      const aside = dx * dx + dy * dy - along * along;
      const enter = along - Math.sqrt(Math.max(0, reach * reach - aside));
      if (aside < reach * reach && enter > 0 && enter < path) {
        path = enter;
        met = rock;
      }
    }
    if (!met) {
      return;
    }
    const flown = -Math.log(1 - (path * ROCK_SHARD.drag) / speed) / ROCK_SHARD.drag;
    const arriving = speed * Math.exp(-ROCK_SHARD.drag * flown);
    if (flown >= (d[o + 7] as number) || arriving < ROCK_SHARD.bounceSpeed) {
      return;
    }
    const next = this.head;
    this.head = (this.head + 1) % ROCK_SHARD.capacity;
    const n = next * SHARD_FLOATS;
    d.copyWithin(n, o, o + SHARD_FLOATS);
    const x = (d[o] as number) + (vx / speed) * path;
    const y = (d[o + 1] as number) + (vy / speed) * path;
    const away = Math.hypot(x - met.x, y - met.y) || 1;
    const nx = (x - met.x) / away;
    const ny = (y - met.y) / away;
    const into = (vx * nx + vy * ny) / speed;
    const left = arriving * ROCK_SHARD.bounce;
    d[n] = x;
    d[n + 1] = y;
    d[n + 2] = (vx / speed - 2 * into * nx) * left;
    d[n + 3] = (vy / speed - 2 * into * ny) * left;
    d[n + 4] = particlePositionAt(d[o + 4] as number, d[o + 5] as number, ROCK_SHARD.drag, flown);
    // The knock sets it spinning the other way.
    d[n + 5] = -(d[o + 5] as number) * Math.exp(-ROCK_SHARD.drag * flown) * 1.4;
    d[n + 6] = (d[o + 6] as number) + flown;
    d[n + 7] = (d[o + 7] as number) - flown;
    d[n + 14] = flown;
    // Both rows count their progress over the whole flight.
    d[n + 15] = flown;
    d[o + 15] = (d[o + 7] as number) - flown;
    d[o + 7] = flown;
    // Only the row that ends the flight crumbles.
    d[o + 16] = 0;
    this.live += 1;
  }

  /** Hot motes hung along the first stretch of a shard's path, each lit as the shard passes it. */
  private trail(index: number, particles: ParticleRing): void {
    const d = this.rows;
    const o = index * SHARD_FLOATS;
    const hot = rockSurface(d[o + 9] as number).veinColor;
    const size = d[o + 8] as number;
    for (let i = 1; i <= ROCK_SHARD.trail; i++) {
      const age = (i / ROCK_SHARD.trail) * ROCK_SHARD.trailSeconds;
      if (age >= (d[o + 7] as number)) {
        return;
      }
      const cooled = 1 - age / (ROCK_SHARD.trailSeconds * 1.3);
      particles.spawn({
        x: particlePositionAt(d[o] as number, d[o + 2] as number, ROCK_SHARD.drag, age),
        y: particlePositionAt(d[o + 1] as number, d[o + 3] as number, ROCK_SHARD.drag, age),
        vx: 0,
        vy: 0,
        t0: (d[o + 6] as number) + age,
        life: ROCK_SHARD.trailLife,
        size0: Math.min(16, size * 0.95),
        size1: 1,
        r: hot[0],
        g: hot[1],
        b: hot[2],
        a: 0.75 * cooled,
        kind: PARTICLE_KIND.glow,
        drag: 0,
        seed: this.random(),
      });
    }
  }

  /** The burning smoke a piece leaves behind it once it is clear of the fire: puffs an even way apart, thinner the farther it has flown. */
  private smoke(index: number, from: Readonly<ShatteredRock>, particles: ParticleRing): void {
    const d = this.rows;
    const o = index * SHARD_FLOATS;
    const { drag, smokes, smokeSeconds } = ROCK_SHARD;
    const vx = d[o + 2] as number;
    const vy = d[o + 3] as number;
    const size = Math.min(26, Math.max(13, d[o + 8] as number));
    const seconds = Math.min(smokeSeconds, d[o + 7] as number);
    const path = Math.hypot(vx, vy) / drag;
    const step = Math.max(size * 0.45, (path * (1 - Math.exp(-drag * seconds))) / smokes);
    for (let i = 1; i <= smokes; i++) {
      const age = -Math.log(1 - Math.min(0.999, (i * step) / path)) / drag;
      if (age >= seconds) {
        return;
      }
      const x = particlePositionAt(d[o] as number, vx, drag, age);
      const y = particlePositionAt(d[o + 1] as number, vy, drag, age);
      if (Math.hypot(x - from.x, y - from.y) < burstRadius(from.size) * ROCK_SHARD.smokeFrom) {
        continue;
      }
      const thin = 1 - (0.72 * i) / smokes;
      particles.spawn({
        x: x + (this.random() - 0.5) * size * 0.4,
        y: y + (this.random() - 0.5) * size * 0.4,
        vx: (this.random() - 0.5) * 14,
        vy: (this.random() - 0.5) * 14,
        t0: (d[o + 6] as number) + age,
        life: ROCK_SHARD.smokeLife * (0.7 + 0.6 * this.random()),
        size0: size * (0.65 + 0.35 * this.random()) * thin,
        size1: size * 1.7 * thin,
        r: BURNING[0],
        g: BURNING[1],
        b: BURNING[2],
        a: 1,
        kind: PARTICLE_KIND.blaze,
        drag: 1,
        seed: this.random(),
      });
    }
  }

  /** A big chunk's last moment: it falls to crumbs in a thin breath of its own dust. */
  private crumble(o: number, x: number, y: number, frame: SceneFrame): void {
    const d = this.rows;
    const mineral = d[o + 9] as RockMineralId;
    const size = d[o + 8] as number;
    const tint = rockSurface(mineral).lit;
    const from: ShatteredRock = {
      x,
      y,
      vx: (d[o + 2] as number) * Math.exp(-ROCK_SHARD.drag * (d[o + 7] as number)),
      vy: (d[o + 3] as number) * Math.exp(-ROCK_SHARD.drag * (d[o + 7] as number)),
      spin: 0,
      angle: 0,
      size,
      mineral,
      seed: d[o + 10] as number,
    };
    for (let i = 0; i < ROCK_SHARD.crumbs; i++) {
      const angle = this.random() * Math.PI * 2;
      const share =
        ROCK_SHARD.crumb[0] + (ROCK_SHARD.crumb[1] - ROCK_SHARD.crumb[0]) * this.random();
      this.spawn(
        from,
        frame.time,
        angle,
        size * (0.1 + 0.6 * this.random()),
        ROCK_SHARD.crumbKick[0] +
          (ROCK_SHARD.crumbKick[1] - ROCK_SHARD.crumbKick[0]) * this.random() ** 1.5,
        size * share,
        ROCK_SHARD.crumbHeat,
        ROCK_CRUMB
      );
      const lit = 0.3 + 0.4 * this.random();
      frame.particles.spawn({
        x: x + Math.cos(angle) * size * 0.3,
        y: y + Math.sin(angle) * size * 0.3,
        vx: Math.cos(angle) * 16,
        vy: Math.sin(angle) * 16,
        t0: frame.time,
        life: 0.4 + 0.3 * this.random(),
        size0: size * 0.3,
        size1: size * 0.8,
        r: tint[0] * lit,
        g: tint[1] * lit,
        b: tint[2] * lit,
        a: 0.2,
        kind: PARTICLE_KIND.dust,
        drag: 1.4,
        seed: this.random(),
      });
    }
  }

  /** The chunk damage knocked out of a rock, tumbling off along `direction` (radians) from (x, y). */
  chunk(rock: ShatteredRock, direction: number, time: number, lead: number): void {
    this.spawn(rock, time - lead * 0.5, direction, 0, 70, rock.size * 0.34, 0.55, ROCK_CHUNK);
    this.makeWedge((this.head + ROCK_SHARD.capacity - 1) % ROCK_SHARD.capacity);
    for (let i = 0; i < 4; i++) {
      const aside = direction + (this.random() - 0.5) * 1.6;
      const size = Math.max(ROCK_CHIP.floor, rock.size * (0.08 + 0.08 * this.random()));
      this.spawn(
        rock,
        time - lead * 0.5,
        aside,
        0,
        90 + 120 * this.random(),
        size,
        0.55,
        ROCK_CHIP
      );
    }
  }

  /** Chips a laser knocked off the face whose outward normal is (nx, ny), at the contact point `rock.x, rock.y`. */
  chip(
    rock: ShatteredRock,
    nx: number,
    ny: number,
    time: number,
    lead: number,
    count: number
  ): void {
    const facing = Math.atan2(ny, nx);
    for (let i = 0; i < count; i++) {
      const direction = facing + (this.random() - 0.5) * 2 * ROCK_CHIP.spread;
      const size = Math.max(
        ROCK_CHIP.floor,
        rock.size * (ROCK_CHIP.sizeMin + (ROCK_CHIP.sizeMax - ROCK_CHIP.sizeMin) * this.random())
      );
      const kick = ROCK_CHIP.kickMin + (ROCK_CHIP.kickMax - ROCK_CHIP.kickMin) * this.random();
      this.spawn(
        rock,
        time - lead * (0.5 + 0.5 * this.random()),
        direction,
        0,
        kick,
        size,
        0.55,
        ROCK_CHIP
      );
    }
  }

  /** A flake chipped off a failing rock's rim at effects time `time`. */
  flake(rock: ShatteredRock, time: number): void {
    const direction = this.random() * Math.PI * 2;
    const size = Math.max(
      ROCK_FLAKE.floor,
      rock.size * (ROCK_FLAKE.sizeMin + (ROCK_FLAKE.sizeMax - ROCK_FLAKE.sizeMin) * this.random())
    );
    const kick = ROCK_FLAKE.kickMin + (ROCK_FLAKE.kickMax - ROCK_FLAKE.kickMin) * this.random();
    this.spawn(rock, time, direction, rock.size * 0.85, kick, size, 0, ROCK_FLAKE);
  }

  /** Add every live shard to the frame at its pose for `frame.time`. */
  emit(frame: SceneFrame): void {
    if (this.live === 0) {
      return;
    }
    const time = frame.time;
    let live = 0;
    for (let i = 0; i < ROCK_SHARD.capacity; i++) {
      const o = i * SHARD_FLOATS;
      const d = this.rows;
      const life = d[o + 7] as number;
      if (life <= 0) {
        continue;
      }
      const age = time - (d[o + 6] as number);
      if (age >= life) {
        if (d[o + 16] === 1) {
          this.crumble(
            o,
            particlePositionAt(d[o] as number, d[o + 2] as number, ROCK_SHARD.drag, life),
            particlePositionAt(d[o + 1] as number, d[o + 3] as number, ROCK_SHARD.drag, life),
            frame
          );
        }
        d[o + 7] = 0;
        continue;
      }
      live += 1;
      if (age < 0) {
        continue;
      }
      // A shard that bounced carries the age it had in its first row.
      const flown = d[o + 14] as number;
      const progress = Math.min(1, (age + flown) / (life + (d[o + 15] as number)));
      const x = particlePositionAt(d[o] as number, d[o + 2] as number, ROCK_SHARD.drag, age);
      const y = particlePositionAt(d[o + 1] as number, d[o + 3] as number, ROCK_SHARD.drag, age);
      const waning = Math.max(0, progress - ROCK_SHARD.shrinkFrom) / (1 - ROCK_SHARD.shrinkFrom);
      // Splinters dwindle to nothing; a chunk only crumbles, so it keeps its bulk.
      const size =
        (d[o + 8] as number) * (d[o + 16] === 1 ? 1 - 0.3 * waning * waning : 1 - waning * waning);
      if (!frame.isVisible(x, y, size)) {
        continue;
      }
      const angle = particlePositionAt(
        d[o + 4] as number,
        d[o + 5] as number,
        ROCK_SHARD.drag,
        age
      );
      const mineral = d[o + 9] as RockMineralId;
      const hot = d[o + 12] as number;
      const heat = hot > 0 ? Math.max(0, 1 - (age + flown) / ROCK_SHARD.hotSeconds) ** 2 * hot : 0;
      pushRock(frame, x, y, size, rollTurn(d[o + 10] as number, angle), {
        form: rockForms.shard(mineral, d[o + 11] as number),
        mineral,
        seed: d[o + 10] as number,
        glow: rockSurface(mineral).core * 0.6 * (1 - progress),
        lift: ROCK_SHARD.liftStart + (ROCK_SHARD.liftEnd - ROCK_SHARD.liftStart) * progress,
        damage: d[o + 13] as number,
        // Its torn faces cool as it flies, and it goes dull after.
        heat:
          heat > 0.1
            ? heat
            : (heat / 0.1 - 1) * (d[o + 17] === 1 ? ROCK_SHARD.litter : ROCK_SHARD.spent),
        alpha: 1,
      });
    }
    this.live = live;
  }

  clear(): void {
    for (let i = 0; i < ROCK_SHARD.capacity; i++) {
      this.rows[i * SHARD_FLOATS + 7] = 0;
    }
    this.live = 0;
  }

  private spawn(
    rock: ShatteredRock,
    time: number,
    direction: number,
    reach: number,
    kick: number,
    size: number,
    heat: number,
    lives: { lifeMin: number; lifeMax: number }
  ): void {
    const index = this.head;
    this.head = (this.head + 1) % ROCK_SHARD.capacity;
    const o = index * SHARD_FLOATS;
    const d = this.rows;
    const ux = Math.cos(direction);
    const uy = Math.sin(direction);
    // The parent's motion, its spin carried out to where the shard sat, and the kick.
    d[o] = rock.x + ux * reach;
    d[o + 1] = rock.y + uy * reach;
    d[o + 2] = rock.vx - uy * rock.spin * reach + ux * kick;
    d[o + 3] = rock.vy + ux * rock.spin * reach + uy * kick;
    d[o + 4] = rock.angle + this.random() * Math.PI * 2;
    const tumble = ROCK_SHARD.spinMin + (ROCK_SHARD.spinMax - ROCK_SHARD.spinMin) * this.random();
    d[o + 5] = rock.spin + (this.random() < 0.5 ? -tumble : tumble);
    d[o + 6] = time;
    d[o + 7] = lives.lifeMin + (lives.lifeMax - lives.lifeMin) * this.random();
    d[o + 8] = size;
    d[o + 9] = rock.mineral;
    d[o + 10] = (rock.seed * 31 + index * 7 + 1) % 2 ** 24;
    d[o + 11] =
      ROCK_WEDGE_VARIANTS + Math.floor((ROCK_SHARD_VARIANTS - ROCK_WEDGE_VARIANTS) * this.random());
    d[o + 12] = heat;
    d[o + 13] = heat > 0 ? 0.6 : 0.35;
    d[o + 14] = 0;
    d[o + 15] = 0;
    d[o + 16] = 0;
    d[o + 17] = lives === ROCK_FLAKE || lives === ROCK_CHIP ? 1 : 0;
    this.live += 1;
  }
}
