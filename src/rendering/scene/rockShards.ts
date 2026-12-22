/**
 * Shards of a broken rock and flakes off a failing one: small faceted bodies in
 * the parent's mineral, lit like any rock, that leave it with its velocity and
 * spin plus a radial kick, tumble, cool from white-hot, sink toward the floor
 * and fade. They are visual debris with no hit size and no part in the
 * physics; the server's own fragments (a colossal rock's halves) stay rocks.
 * Every shard's pose is a closed-form function of its age, so the pool never
 * integrates and never allocates after it is built.
 */

import type { AsteroidMaterial } from '../../../shared-types';
import { particlePositionAt } from './particles';
import { ROCK_SHARD_VARIANTS, rockForms } from './rockForms';
import { rockMineralId, rockSurface } from './rockMinerals';
import { pushRock, type SceneFrame } from './sceneFrame';

/** How a break throws its shards and how they live. */
const ROCK_SHARD = {
  capacity: 320,
  /** A break throws `min + radius / perCount` shards, at most `max`. */
  min: 15,
  max: 30,
  perCount: 5,
  /**
   * Mixed sizes, as shares of the parent's radius: `chunks` big pieces, then a
   * `mediumShare` of the rest medium, the remainder small. Never below `floor` world units,
   * and a rock smaller than `burstsAs` throws pieces cut from one that large.
   */
  chunks: 3,
  chunk: [0.36, 0.5],
  mediumShare: 0.4,
  medium: [0.13, 0.22],
  small: [0.06, 0.12],
  floor: 3,
  burstsAs: 32,
  /** Radial kick, world units per second, before the parent's own motion is added; small pieces fly faster. */
  kickMin: 50,
  kickMax: 300,
  /** Extra tumble, radians per second, either way. */
  spinMin: 2.5,
  spinMax: 11,
  /** Velocity and tumble damping per second. */
  drag: 1.7,
  /** Seconds each kind of piece lives: big chunks tumble longest, splinters vanish first. */
  chunkLife: [1.2, 1.8],
  mediumLife: [0.7, 1.2],
  smallLife: [0.45, 0.9],
  /** A shard is white-hot for this long after it is thrown, then cools. */
  hotSeconds: 0.1,
  /** Fraction of its life after which a shard fades out. */
  fadeFrom: 0.55,
  /** Shards start this high over the floor (in their radius) and sink to `liftEnd`. */
  liftStart: 0.45,
  liftEnd: 0.1,
} as const;

/** Chips a laser knocks off the struck face: tiny, quick, short-lived. */
const ROCK_CHIP = {
  count: 2,
  sizeMin: 0.05,
  sizeMax: 0.09,
  floor: 1.4,
  kickMin: 60,
  kickMax: 170,
  /** Radians either side of the face's normal. */
  spread: 0.7,
  lifeMin: 0.3,
  lifeMax: 0.55,
} as const;

/** How long the chunk a rock loses to damage tumbles. */
const ROCK_CHUNK = { lifeMin: 0.9, lifeMax: 1.3 } as const;

/** Flakes chipped off a failing rock: small, slow, short-lived shards. */
const ROCK_FLAKE = {
  sizeMin: 0.06,
  sizeMax: 0.12,
  floor: 1.6,
  kickMin: 18,
  kickMax: 55,
  lifeMin: 0.5,
  lifeMax: 0.9,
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
  material: AsteroidMaterial | undefined;
  seed: number;
}

const SHARD_FLOATS = 16;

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
   * all through its body, each `lead` seconds or less into its flight. Big
   * chunks fly slowest and live longest.
   */
  shatter(rock: ShatteredRock, time: number, lead: number): void {
    const count = Math.min(
      ROCK_SHARD.max,
      ROCK_SHARD.min + Math.floor(rock.size / ROCK_SHARD.perCount)
    );
    const mediumUntil =
      ROCK_SHARD.chunks + Math.round((count - ROCK_SHARD.chunks) * ROCK_SHARD.mediumShare);
    // The big chunks part to separate sides, so the break opens up.
    const turn = this.random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const range =
        i < ROCK_SHARD.chunks
          ? ROCK_SHARD.chunk
          : i < mediumUntil
            ? ROCK_SHARD.medium
            : ROCK_SHARD.small;
      const share = range[0] + (range[1] - range[0]) * this.random();
      const size = Math.max(ROCK_SHARD.floor, burstRadius(rock.size) * share);
      // From anywhere in the body, thrown out from the centre, faster the smaller it is.
      const chunk = i < ROCK_SHARD.chunks;
      const direction = chunk
        ? turn + ((i + 0.6 * this.random()) / ROCK_SHARD.chunks) * Math.PI * 2
        : this.random() * Math.PI * 2;
      const reach = rock.size * (chunk ? 0.45 : 0.75 * Math.sqrt(this.random()));
      const nimble = 1.25 - share * 1.6;
      const kick =
        (ROCK_SHARD.kickMin + (ROCK_SHARD.kickMax - ROCK_SHARD.kickMin) * this.random() ** 1.4) *
        nimble;
      const life =
        i < ROCK_SHARD.chunks
          ? ROCK_SHARD.chunkLife
          : i < mediumUntil
            ? ROCK_SHARD.mediumLife
            : ROCK_SHARD.smallLife;
      this.spawn(
        rock,
        time - lead * (0.5 + 0.5 * this.random()),
        direction,
        reach,
        kick,
        size,
        true,
        {
          lifeMin: life[0],
          lifeMax: life[1],
        }
      );
    }
  }

  /** The chunk damage knocked out of a rock, tumbling off along `direction` (radians) from (x, y). */
  chunk(rock: ShatteredRock, direction: number, time: number, lead: number): void {
    this.spawn(rock, time - lead * 0.5, direction, 0, 70, rock.size * 0.34, true, ROCK_CHUNK);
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
        true,
        ROCK_CHIP
      );
    }
  }

  /** Chips a laser knocked off the face whose outward normal is (nx, ny), at the contact point `rock.x, rock.y`. */
  chip(rock: ShatteredRock, nx: number, ny: number, time: number, lead: number): void {
    const facing = Math.atan2(ny, nx);
    for (let i = 0; i < ROCK_CHIP.count; i++) {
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
        true,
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
    this.spawn(rock, time, direction, rock.size * 0.85, kick, size, false, ROCK_FLAKE);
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
        d[o + 7] = 0;
        continue;
      }
      live += 1;
      if (age < 0) {
        continue;
      }
      const progress = age / life;
      const x = particlePositionAt(d[o] as number, d[o + 2] as number, ROCK_SHARD.drag, age);
      const y = particlePositionAt(d[o + 1] as number, d[o + 3] as number, ROCK_SHARD.drag, age);
      const size = (d[o + 8] as number) * (1 - 0.35 * progress * progress);
      if (!frame.isVisible(x, y, size)) {
        continue;
      }
      const angle = particlePositionAt(
        d[o + 4] as number,
        d[o + 5] as number,
        ROCK_SHARD.drag,
        age
      );
      const mineral = d[o + 9] as number;
      const hot = d[o + 12] as number;
      const heat = hot > 0 ? Math.max(0, 1 - age / ROCK_SHARD.hotSeconds) ** 2 * hot : 0;
      const fade =
        progress <= ROCK_SHARD.fadeFrom
          ? 1
          : 1 - (progress - ROCK_SHARD.fadeFrom) / (1 - ROCK_SHARD.fadeFrom);
      pushRock(frame, x, y, size, angle, {
        form: rockForms.shard(mineral, d[o + 11] as number),
        mineral,
        seed: d[o + 10] as number,
        glow: rockSurface(mineral).core * 0.6,
        lift: ROCK_SHARD.liftStart + (ROCK_SHARD.liftEnd - ROCK_SHARD.liftStart) * progress,
        // The broken faces glow in the mineral's color and cool as the shard flies.
        damage: (d[o + 13] as number) * (1 - progress),
        heat,
        alpha: fade * fade,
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
    hot: boolean,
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
    d[o + 9] = rockMineralId(rock.material);
    d[o + 10] = (rock.seed * 31 + index * 7 + 1) % 65521;
    d[o + 11] = Math.floor(ROCK_SHARD_VARIANTS * this.random());
    d[o + 12] = hot ? 0.55 : 0;
    d[o + 13] = hot ? 0.7 : 0.35;
    this.live += 1;
  }
}
