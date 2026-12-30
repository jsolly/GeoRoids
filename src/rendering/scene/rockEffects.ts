/**
 * Everything a rock does on screen besides sitting lit in its mineral: the
 * flash, wobble and chips of a laser hit, the flash, dust and sparks where two
 * rocks knock together, the fissures that spread from the side it was first
 * struck, the flakes and vapour of a failing rock, and the break: a short
 * visual hit-stop, then a shatter into shards of its own mineral out of a heap
 * of lit puffs (`puffs.ts`) that swell, part and burn down to its own smoke,
 * mist or dust, with sparks, lingering embers and a ring. Two rocks that break
 * against each other go up in one blast.
 *
 * Every event is drawn from the first frame after it arrives, at its peak, and
 * bursts spawn already a little way into their flight (`firstFrameLead`), so
 * one frame tells the whole story however long frames are: a slow frame never
 * freezes a rock white or stacks a burst's sparks on one point.
 *
 * A bolt lands on the frame it is drawn touching a rock: the flash, spray and
 * wobble start at once and the bolt is gone, and the server's own report of
 * that hit, a round trip later, adds nothing. Every blow and break also throws
 * a short light in the mineral's color over the rocks, hulls and floor round it.
 */

import { isMirrorRock } from '../../../shared/asteroidReflection';
import { GAME } from '../../../shared/constants/gameplay';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { isRockFragment } from '../../../shared/physics/fragments';
import type { AsteroidMaterial, ImpactEvent, Position } from '../../../shared-types';
import { rockBreakHoldMs } from '../../constants/rock-break';
import { cameraMotionAllowed } from '../../constants/user-preferences';
import type { BoltLanding, Laser } from '../../entities/laser/Laser';
import type { Roid } from '../../entities/roid/Roid';
import { asteroidLatchKick, canDrawAsteroid } from '../../entities/roid/roidRenderer';
import { bodyShade, FAR_CALM, FLOOR_LIGHT, mineralFloorColor } from './floorLook';
import { PARTICLE_KIND, type ParticleKind } from './particles';
import { hashId, rockBite, rockTurn, turned, type Vec3 } from './rockBodies';
import { rockForms, rockWearStage } from './rockForms';
import {
  mineralLook,
  ROCK_MINERAL,
  type RockMineralId,
  rockFailing,
  rockMineralId,
  rockSurface,
} from './rockMinerals';
import { type RockPose, RockPulses } from './rockPulses';
import { rockFault, rockSlabs } from './rockRifts';
import { emitMineralRock, mineralRockForm, posedTurn } from './rockScene';
import {
  type BrokenRock,
  burstRadius,
  type LooseSlab,
  RockShards,
  type ShardObstacle,
  type ShatteredRock,
} from './rockShards';
import { pushBurstLight, pushFloorLight, type SceneFrame } from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

export const SPARK = hexToRgb('#FDE68A');
export const SMOKE = hexToRgb('#3B3F4F');
const WHITE_HOT: Rgb = [1.7, 1.65, 1.55];
/** Torn metal burns deep orange, so its gold shards stand out of the fire. */
const METAL_FIRE: Rgb = [1, 0.36, 0.06];
/** Rubble burns redder, though not so red as the seams in it. */
const RUBBLE_FIRE: Rgb = [1, 0.29, 0.045];
/** Ice goes up as a pale blue mist: its own cyan in shade would turn sea green. */
const FROST: Rgb = [0.6, 1.08, 1.3];
const VAPOUR: Rgb = [0.62, 0.72, 0.8];

/**
 * A shot-apart rock holds still and hot for a moment (`rockBreakHoldMs`; the
 * simulation never stops), then bursts. Fragments the server
 * spawned from it stay hidden until it bursts and are born hot, cooling over
 * `bornMs`. A rock created within `matchMs` of a break and touching it is one
 * of its fragments, and it is drawn as worn as `pieceDamage`.
 */
const ROCK_BREAK = {
  bornMs: 260,
  pieceDamage: 0.6,
  matchMs: 250,
  forgetMs: 600,
} as const;
/**
 * A burst spawned on a frame is drawn up to this many seconds into its flight
 * (each particle between half and all of it, never more than the frame that
 * just passed), so the first frame already shows it opening.
 */
const FIRST_FRAME_LEAD = 0.12;
/** Damaged rocks shed flakes above `flakeFrom` damage, and smoke and embers above `vapourFrom`, per second at full damage. */
const ROCK_WEAR = {
  flakeFrom: 0.22,
  flakeRate: 9,
  vapourFrom: 0.5,
  vapourRate: 7,
  emberRate: 10,
  /** How many times more a rock about to go leaks on top of that. */
  leaking: 2,
} as const;
/** A struck pit keeps venting dust and embers until it cools: rates per second at its hottest. */
const PIT_VENT = { dustRate: 9, emberRate: 20 } as const;
const MAX_PENDING = 32;
/** A server hit report within this long of a landed bolt is that bolt's. */
const LANDED_MS = 700;
/** Lights thrown by blows and breaks: reach past the rock's radius, brightness (`floor`: the share of it on the floor) and life. */
const BLOW_LIGHT = {
  hit: { reach: 90, reachPerRadius: 1.8, intensity: 1.3, floor: 0.9, lifeMs: 170 },
  knock: { reach: 120, reachPerRadius: 1.6, intensity: 1.7, floor: 0.9, lifeMs: 320 },
  break: { reach: 230, reachPerRadius: 4.2, intensity: 2.7, floor: 1.6, lifeMs: 1500 },
  /** A fire's falls off within two rock widths: the ground beyond keeps its own color. */
  fire: { reach: 40, reachPerRadius: 3, intensity: 2.7, floor: 1, lifeMs: 1500 },
} as const;
/**
 * A body of fire lights everything round it for as long as it burns, this share of its life (`floor`: the
 * share of it on the floor). It licks: the light wanders this far round it (radii) and flickers by this
 * much, at these rates (radians per second).
 */
const FIRE_LIGHT = {
  color: [1, 0.42, 0.1] as Rgb,
  burns: 0.62,
  strength: 1.6,
  floor: 0.45,
  wander: 0.5,
  wanderRate: 7,
  flicker: 0.16,
  flickerRate: 31,
} as const;

/** A thrown light is white this long, falls from its flash this fast, then burns on at this share of it. */
const BLOW_COOL = { whiteMs: 45, fallMs: 220, low: 0.72 } as const;

/**
 * How each mineral goes. Ice splits along one clean plane and glitters; metal
 * tears in white-hot sparks and heavy pieces, out of a furnace glow that burns down to smoke; rubble slumps
 * and spills embers; crystal goes off point by point.
 */
interface BurstLook {
  /**
   * Share of its puffs that burn, and how solid the dust is that makes up the rest. One that is all fire
   * has no puffs: it goes up in one body of flame (`fireballs.ts`).
   */
  fire: number;
  dust: number;
  /** How much of its own color that dust keeps: frost stays pale, burned rock goes grey. */
  pure: number;
  /** Share of the full sparks and embers it throws. */
  sparks: number;
  embers: number;
  /** How far its cloud is flung, or how big its one body of fire is filmed, in radii. */
  blaze: number;
  /** Pace of its sparks, and the share of them white-hot. */
  pace: number;
  hot: number;
  /** A hit throws bright filings off it rather than dust. */
  filings?: true;
  /** Strength of the ring racing out ahead; a fire has none. */
  ring: number;
  /** The sheet of light and slivers either side of the plane it splits along. */
  cleaves: boolean;
  /** Smaller bursts that follow the first round the rock. */
  pops: number;
  /** Slivers that hang in the air after it and catch the light. */
  glints: number;
}
const BURST_LOOK: Readonly<Record<RockMineralId, BurstLook>> = {
  [ROCK_MINERAL.plain]: {
    fire: 0.3,
    dust: 0.8,
    pure: 0.6,
    sparks: 0.7,
    embers: 0.6,
    blaze: 1.8,
    pace: 0.8,
    hot: 0.2,
    ring: 0.4,
    cleaves: false,
    pops: 0,
    glints: 0,
  },
  [ROCK_MINERAL.ice]: {
    fire: 0.4,
    dust: 0.7,
    pure: 1,
    sparks: 0.7,
    embers: 1.5,
    blaze: 2.05,
    pace: 1,
    hot: 0.1,
    ring: 0.5,
    cleaves: true,
    pops: 0,
    glints: 34,
  },
  [ROCK_MINERAL.metal]: {
    fire: 1,
    dust: 0.75,
    pure: 0.2,
    sparks: 1.1,
    embers: 2,
    blaze: 1.72,
    pace: 1.3,
    hot: 0.3,
    filings: true,
    ring: 0,
    cleaves: false,
    pops: 0,
    glints: 0,
  },
  [ROCK_MINERAL.rubble]: {
    fire: 1,
    dust: 0.9,
    pure: 0.24,
    sparks: 0.5,
    embers: 2.4,
    blaze: 1.72,
    pace: 0.6,
    hot: 0.3,
    ring: 0,
    cleaves: false,
    pops: 0,
    glints: 0,
  },
  [ROCK_MINERAL.crystal]: {
    fire: 0.45,
    dust: 0.6,
    pure: 0.95,
    sparks: 0.8,
    embers: 1,
    blaze: 2.05,
    pace: 1,
    hot: 0.1,
    ring: 0.45,
    cleaves: false,
    pops: 5,
    glints: 44,
  },
  [ROCK_MINERAL.slag]: {
    fire: 1,
    dust: 1,
    pure: 0.4,
    sparks: 0.6,
    embers: 2,
    blaze: 1.72,
    pace: 0.7,
    hot: 0.4,
    ring: 0,
    cleaves: false,
    pops: 0,
    glints: 0,
  },
};
/**
 * Seconds a puff of a break's cloud lives at most, longer for a bigger rock, and how many there are. Past
 * `heldFrom` world units of radius it reaches up to `heldIn` less far, so a giant's stays on its own ground.
 */
const CLOUD = {
  life: 1.5,
  lifePerRadius: 0.006,
  longest: 2.1,
  puffs: 13,
  puffsPerRadius: 0.13,
  most: 30,
  /** Damping per second: they burst out and hang. */
  drag: 3.4,
  heldFrom: 45,
  heldIn: 0.35,
  /** How much less far the biggest of them go. */
  stays: 0.35,
  /** A colossal rock's (`greatness`): so many more puffs, that much bigger, flung farther, for longer. */
  greatPuffs: 24,
  greatSpan: 1.05,
  greatReach: 0.55,
  greatLife: 0.35,
  /** How a puff's place runs from the rim to the middle: over 1, more of them stay in the heart. */
  heart: 1.35,
} as const;
/**
 * The one body of fire: it opens as wide as the rock was (`opens` times its film), swells to about 1.3
 * times that and drifts on with the pieces. How long it burns and smokes, in seconds, and its damping.
 */
const FIREBALL = {
  opens: 1.6,
  life: 0.7,
  lifePerRadius: 0.024,
  longest: 2.7,
  drag: 0.8,
} as const;
/**
 * Fine embers round a fire: how many by its radius, half as many on a screen narrower than `phone`, and
 * how far over white they glow.
 */
const EMBERS = { least: 70, perRadius: 1.7, most: 210, phone: 600, drag: 2.6, glow: 2.2 } as const;
/** The soft light in the air round a fire: seconds, reach in radii at its start and end, and strength. */
const BLAZE_GLOW = { life: 0.75, greatLife: 0.4, from: 1.6, to: 2.1, alpha: 0.3 } as const;
/** Whether a mineral goes up in one body of fire. */
function explodes(mineral: RockMineralId): boolean {
  return BURST_LOOK[mineral].fire === 1;
}

/** How far a blast of radius `r` is a colossal rock's: 0 for an ordinary one, 1 from 90 units on. */
function greatness(r: number): number {
  return Math.min(1, Math.max(0, (r - 36) / 54));
}

/** How hard a knock of two rocks looks: its closing speed (px per tick) over `speed`, held between these. */
const CONTACT = { least: 0.55, most: 1.9, speed: 0.6 } as const;
/** Beads of light either side of the middle of the flare where two rocks knock. */
const FLARE_BEADS = 7;
/** Sparks one hit throws at most. */
const HIT_SPARKS = 34;
/** Seconds between a crystal's pops. */
const POP_GAP = 0.045;

/** Shards never fly farther than this from the rock they left, in world units. */
const SHARD_REACH = 280;
/** Camera push of a burst: from `least` CSS pixels up with the radius to `most`, weaker with distance. */
const BREAK_KICK = { least: 6, perRadius: 0.11, most: 16, farAway: 700 } as const;

interface BreakingRock {
  rock: BrokenRock;
  material: AsteroidMaterial | undefined;
  mirror: readonly number[] | undefined;
  damage: number;
  struck: Vec3 | undefined;
  /** Frame time (ms) of the first frame that drew the break; null until then. */
  heldFrom: number | null;
  record: RecentBreak;
}

interface RecentBreak {
  x: number;
  y: number;
  radius: number;
  startedMs: number;
  /** When it burst (ms); null while it is held. */
  burstMs: number | null;
}

type BreakingRoid = Pick<
  Roid,
  'id' | 'position' | 'r' | 'material' | 'angle' | 'offsets' | 'phenomenon' | 'health' | 'maxHealth'
>;

/** The break's own report of the rock's drift (px per tick) and spin (rad per tick). */
interface BreakMotion {
  velocity: Position;
  spin: number;
}

type StruckRoid = BreakingRoid & Pick<Roid, 'velocity'>;

/** Where a rock is mirror-faced, the polygon bolts bounce off. */
function mirrorOf(roid: Pick<Roid, 'offsets' | 'phenomenon'>): readonly number[] | undefined {
  return isMirrorRock(roid) ? roid.offsets : undefined;
}

function damageOf(roid: Pick<Roid, 'health' | 'maxHealth'>): number {
  return roid.maxHealth > 0 ? Math.min(1, Math.max(0, 1 - roid.health / roid.maxHealth)) : 0;
}

/** A mineral's identity lifted `share` toward white. */
function lifted(identity: Readonly<Rgb>, share: number): Rgb {
  return mixed(identity, [1, 1, 1], share);
}

function mixed(from: Readonly<Rgb>, to: Readonly<Rgb>, share: number): Rgb {
  return [
    from[0] + (to[0] - from[0]) * share,
    from[1] + (to[1] - from[1]) * share,
    from[2] + (to[2] - from[2]) * share,
  ];
}

/** A mineral's saturated glow: its identity with the grey pulled out. */
function saturated(identity: Readonly<Rgb>): Rgb {
  const grey = Math.min(identity[0], identity[1], identity[2]) * 0.7;
  return [identity[0] - grey + 0.08, identity[1] - grey + 0.08, identity[2] - grey + 0.08];
}

function scaled(color: Readonly<Rgb>, by: number): Rgb {
  return [color[0] * by, color[1] * by, color[2] * by];
}

/** Dust ground off a mineral: `share` of it in the mineral's color, warmed toward its own light. Gold leaves only smoke. */
function dustOf(surface: Readonly<{ identity: Rgb; veinColor: Rgb }>, share: number): Rgb {
  if (surface === rockSurface(ROCK_MINERAL.ice)) {
    return mixed(SMOKE, FROST, share);
  }
  if (surface === rockSurface(ROCK_MINERAL.metal)) {
    return SMOKE;
  }
  const pure = saturated(surface.identity);
  const own: Rgb = [0, 0, 0];
  for (const c of [0, 1, 2] as const) {
    own[c] = pure[c] * 1.1 + surface.veinColor[c] * 0.4;
  }
  return mixed(SMOKE, own, share);
}

/** How long one covered frame may spend cutting the rocks the launch lands among. */
const CUT_AHEAD_MS = 4;

/** Cut the rocks within `reach` of `center`, a few a frame; true once each of them is ready to draw. */
export function cutRocksAhead(
  roids: readonly Roid[],
  center: Readonly<Position>,
  reach: number
): boolean {
  const near = roids.filter(
    (roid) =>
      !isMirrorRock(roid) &&
      Math.hypot(roid.position.x - center.x, roid.position.y - center.y) < reach + roid.r
  );
  return rockForms.cutUntil(
    near.map((roid) => ({ seed: hashId(roid.id), mineral: rockMineralId(roid.material) })),
    performance.now() + CUT_AHEAD_MS
  );
}

/** The color a broken rock's fire burns in. */
function fireOf(mineral: RockMineralId): Rgb {
  if (mineral === ROCK_MINERAL.metal) {
    return METAL_FIRE;
  }
  if (mineral === ROCK_MINERAL.rubble) {
    return RUBBLE_FIRE;
  }
  return mineral === ROCK_MINERAL.ice ? FROST : lifted(rockSurface(mineral).veinColor, 0.05);
}

function glowOf(mineral: RockMineralId): Rgb {
  return lifted(saturated(rockSurface(mineral).identity), 0.2);
}

/** What goes off when a rock breaks, or two against each other: one blast, however many minerals feed it. */
interface Blast {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  minerals: readonly [RockMineralId, ...RockMineralId[]];
}

/** Whether two rocks broke against each other. */
function together(a: Readonly<ShatteredRock>, b: Readonly<ShatteredRock>): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < (a.size + b.size) * 1.25;
}

function blastOf(rocks: readonly [ShatteredRock, ...ShatteredRock[]]): Blast {
  const mass = rocks.reduce((sum, { size }) => sum + size ** 2, 0);
  const mean = (of: (rock: ShatteredRock) => number) =>
    rocks.reduce((sum, rock) => sum + of(rock) * rock.size ** 2, 0) / mass;
  const [first, ...rest] = rocks;
  return {
    x: mean(({ x }) => x),
    y: mean(({ y }) => y),
    vx: mean(({ vx }) => vx),
    vy: mean(({ vy }) => vy),
    // Two rocks make a bigger blast than either would alone.
    r: burstRadius(Math.sqrt(mass)) * (rest.length > 0 ? 1.4 : 1),
    minerals: [first.mineral, ...rest.map(({ mineral }) => mineral)],
  };
}

export class RockEffects {
  private readonly pulses = new RockPulses();
  private readonly shards: RockShards;
  private readonly pose: RockPose = {
    flash: 0,
    scorch: 0,
    tip: 0,
    wrench: 0,
    hit: [1, 0, 0],
    pushX: 0,
    pushY: 0,
    pin: 0,
    knockX: 0,
    knockY: 0,
  };
  private readonly breaking: BreakingRock[] = [];
  /** Those that go off this frame. */
  private readonly bursting: BreakingRock[] = [];
  /** Recent breaks, to tell a fragment the server spawned from a rock entering view. */
  private readonly recentBreaks: RecentBreak[] = [];
  /** Rocks created in the last moments, and when each arrived. */
  private readonly born = new Map<string, number>();
  /** Where each rock was first struck (body direction): its fissures open there. */
  private readonly struck = new Map<string, Vec3>();
  private readonly chips: {
    rock: StruckRoid;
    /** Outward normal of the face, and the way the bolt glances off it. */
    nx: number;
    ny: number;
    outX: number;
    outY: number;
  }[] = [];
  private readonly contacts: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    strength: number;
  }[] = [];
  /** Bolt landings already shown. */
  private readonly landed = new WeakSet<BoltLanding>();
  /** Hits seen on screen the server has yet to report, and reports with no bolt seen, by rock. */
  private readonly awaited = new Map<string, number[]>();
  private readonly reported = new Map<string, number[]>();
  /** Damage stage each rock was last drawn at: a new one throws the chunk it lost. */
  private readonly stages = new Map<string, number>();
  private readonly lights: {
    x: number;
    y: number;
    reach: number;
    intensity: number;
    /** How strong it falls on the floor, as a share of what the bodies take. */
    floor: number;
    color: Readonly<Rgb>;
    /** Drift, how far a fire's light wanders and where in its lick it starts. */
    vx: number;
    vy: number;
    wander: number;
    phase: number;
    /** Null until the first frame draws it. */
    bornMs: number | null;
    lifeMs: number;
  }[] = [];
  /**
   * How hard this frame's rock bursts push the camera, in CSS pixels, and which way
   * (the bigger and nearer the rock, the harder); read by the scene builder.
   */
  readonly burstKick = { amplitude: 0, x: 0, y: 0 };
  /** Rocks a break's shards bounce off, gathered once per burst. */
  private readonly obstacles: ShardObstacle[] = [];
  /** Seconds the frame being built follows the last one, capped: how far a new burst may lead. */
  private lead = 0;

  constructor(private readonly random: () => number) {
    this.shards = new RockShards(random);
  }

  /**
   * A rock was shot apart in front of the player: it holds, then shatters
   * into its mineral, the shards and bursts carrying on its `motion`.
   */
  queueBreak(roid: BreakingRoid, motion: BreakMotion, nowMs: number): void {
    const record: RecentBreak = {
      x: roid.position.x,
      y: roid.position.y,
      radius: roid.r,
      startedMs: nowMs,
      burstMs: null,
    };
    if (this.recentBreaks.length >= MAX_PENDING) {
      this.recentBreaks.shift();
    }
    this.recentBreaks.push(record);
    const struck = this.struck.get(roid.id);
    this.struck.delete(roid.id);
    this.stages.delete(roid.id);
    this.awaited.delete(roid.id);
    this.reported.delete(roid.id);
    if (this.breaking.length >= MAX_PENDING) {
      record.burstMs = nowMs;
      return;
    }
    this.breaking.push({
      rock: {
        x: roid.position.x,
        y: roid.position.y,
        vx: motion.velocity.x * GAME.FPS,
        vy: motion.velocity.y * GAME.FPS,
        spin: motion.spin * GAME.FPS,
        angle: roid.angle,
        size: roid.r,
        mineral: rockMineralId(roid.material),
        seed: hashId(roid.id),
        slabs: looseSlabs(roid, struck),
      },
      material: roid.material,
      mirror: mirrorOf(roid),
      damage: damageOf(roid),
      struck,
      heldFrom: null,
      record,
    });
  }

  /** A rock entered the belt; if it is a fragment of a fresh break, it is born from the burst. */
  noteCreated(roid: Pick<Roid, 'id'>, nowMs: number): void {
    if (this.born.size < 256) {
      this.born.set(roid.id, nowMs);
    }
  }

  /**
   * The server's report that a bolt chipped a rock at world point `at`. A bolt
   * already seen landing there has told the story; otherwise it lands now.
   */
  queueHit(roid: StruckRoid, at: Position, nowMs: number): void {
    if (this.take(this.awaited, roid.id, nowMs)) {
      return;
    }
    this.note(this.reported, roid.id, nowMs);
    this.land(roid, at, null);
  }

  /** Show every bolt that struck a rock since the last frame (`Laser.landing`). */
  private landBolts(
    roids: readonly Roid[],
    bolts: readonly Pick<Laser, 'landing' | 'velocity'>[],
    nowMs: number
  ): void {
    for (const { landing, velocity } of bolts) {
      if (landing === null || this.landed.has(landing)) {
        continue;
      }
      this.landed.add(landing);
      const roid = roids.find(({ id }) => id === landing.targetId);
      // An unlit crystal swallows a bolt unseen.
      if (!roid || !canDrawAsteroid(roid) || !isAsteroidLit(roid)) {
        continue;
      }
      if (this.take(this.reported, roid.id, nowMs)) {
        continue;
      }
      this.note(this.awaited, roid.id, nowMs);
      this.land(
        roid,
        { x: roid.position.x + landing.at.x, y: roid.position.y + landing.at.y },
        velocity
      );
    }
  }

  private note(book: Map<string, number[]>, id: string, nowMs: number): void {
    const times = book.get(id);
    if (times) {
      times.push(nowMs);
    } else if (book.size < 256) {
      book.set(id, [nowMs]);
    }
  }

  /** Cross one fresh entry for `id` off `book`; false when it holds none. */
  private take(book: Map<string, number[]>, id: string, nowMs: number): boolean {
    const times = book.get(id);
    if (!times) {
      return false;
    }
    while (times.length > 0 && nowMs - (times[0] as number) > LANDED_MS) {
      times.shift();
    }
    const found = times.shift() !== undefined;
    if (times.length === 0) {
      book.delete(id);
    }
    return found;
  }

  /** A bolt flying along `flight` struck `roid` at `at`: the face flashes, the rock wobbles, chips fly. */
  private land(roid: StruckRoid, at: Position, flight: Position | null): void {
    const local = this.pulses.strike(roid, at);
    if (!this.struck.has(roid.id) && this.struck.size < 256) {
      this.struck.set(roid.id, local);
    }
    if (this.chips.length >= MAX_PENDING) {
      return;
    }
    const dx = at.x - roid.position.x;
    const dy = at.y - roid.position.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = dx / length;
    const ny = dy / length;
    let outX = nx;
    let outY = ny;
    const speed = flight ? Math.hypot(flight.x, flight.y) : 0;
    if (flight && speed > 0) {
      const into = (flight.x * nx + flight.y * ny) / speed;
      outX = flight.x / speed - 2 * into * nx + nx * 0.6;
      outY = flight.y / speed - 2 * into * ny + ny * 0.6;
      const out = Math.hypot(outX, outY) || 1;
      outX /= out;
      outY /= out;
    }
    this.chips.push({
      rock: roid,
      nx,
      ny,
      outX,
      outY,
    });
    this.throwLight(
      roid.position.x + nx * (roid.r + 6),
      roid.position.y + ny * (roid.r + 6),
      roid.r,
      rockMineralId(roid.material),
      BLOW_LIGHT.hit,
      1
    );
  }

  private throwLight(
    x: number,
    y: number,
    radius: number,
    mineral: RockMineralId,
    look: (typeof BLOW_LIGHT)[keyof typeof BLOW_LIGHT],
    strength: number,
    fire?: { color: Rgb; floor: number; vx: number; vy: number; lifeMs: number; wander: number }
  ): void {
    if (this.lights.length >= MAX_PENDING) {
      this.lights.shift();
    }
    this.lights.push({
      x,
      y,
      reach: look.reach + radius * look.reachPerRadius,
      intensity: look.intensity * strength,
      floor: fire?.floor ?? look.floor,
      color: fire?.color ?? lifted(rockSurface(mineral).veinColor, 0.15),
      vx: fire?.vx ?? 0,
      vy: fire?.vy ?? 0,
      wander: fire?.wander ?? 0,
      phase: this.random() * Math.PI * 2,
      bornMs: null,
      lifeMs: fire?.lifeMs ?? look.lifeMs,
    });
  }

  /** Every burning light on the bodies and the floor round it, fading out. Call after all steady lights. */
  shineLights(frame: SceneFrame, nowMs: number): void {
    let kept = 0;
    for (const light of this.lights) {
      light.bornMs ??= nowMs;
      const age = nowMs - light.bornMs;
      const left = 1 - age / light.lifeMs;
      if (left <= 0) {
        continue;
      }
      this.lights[kept++] = light;
      // White for an instant, then the mineral's own fire, which burns low before it goes out.
      const white = Math.exp(-age / BLOW_COOL.whiteMs);
      const color = lifted(light.color, 0.7 * white);
      const low = BLOW_COOL.low + (1 - BLOW_COOL.low) * Math.exp(-age / BLOW_COOL.fallMs);
      const seconds = age / 1000;
      const turn = light.phase + seconds * FIRE_LIGHT.wanderRate;
      const x = light.x + light.vx * seconds + Math.cos(turn) * light.wander;
      const y = light.y + light.vy * seconds + Math.sin(turn * 0.7) * light.wander;
      const lick = Math.sin(light.phase + seconds * FIRE_LIGHT.flickerRate);
      const intensity =
        light.intensity * left * low * (light.wander > 0 ? 1 - FIRE_LIGHT.flicker * lick ** 2 : 1);
      pushBurstLight(frame, x, y, light.reach, intensity, color);
      const reach = light.reach * 1.25;
      // Only the bodies take the white of the flash; the floor stays dark enough to read the shards on.
      const floor = { color: light.color, reach, intensity: intensity * light.floor, pool: 1.7 };
      pushFloorLight(frame, x, y, floor, true);
    }
    this.lights.length = kept;
  }

  /** Physical contacts near this pilot: touched rocks flash and wobble; rock on rock throws sparks and dust. */
  queueImpacts(impacts: readonly ImpactEvent[]): void {
    this.pulses.noteImpacts(impacts);
    for (const impact of impacts) {
      if (this.contacts.length >= MAX_PENDING) {
        break;
      }
      if (impact.kinds[0] !== 'rock' || impact.kinds[1] !== 'rock') {
        continue;
      }
      this.contacts.push({
        x: impact.position.x,
        y: impact.position.y,
        nx: impact.normal.x,
        ny: impact.normal.y,
        strength: Math.min(CONTACT.most, Math.max(CONTACT.least, impact.speed / CONTACT.speed)),
      });
    }
  }

  reset(): void {
    this.pulses.clear();
    this.chips.length = 0;
    this.contacts.length = 0;
    this.breaking.length = 0;
    this.recentBreaks.length = 0;
    this.born.clear();
    this.struck.clear();
    this.awaited.clear();
    this.reported.clear();
    this.stages.clear();
    this.lights.length = 0;
    this.shards.clear();
  }

  /** Draw every rock in view with its hit pose, wear and birth heat, then the breaks, shards and bursts. */
  draw(
    frame: SceneFrame,
    roids: readonly Roid[],
    bolts: readonly Pick<Laser, 'landing' | 'velocity'>[],
    nowMs: number,
    dtMs: number
  ): void {
    this.burstKick.amplitude = 0;
    this.lead = Math.min(FIRST_FRAME_LEAD, Math.max(0, dtMs / 1000));
    this.landBolts(roids, bolts, nowMs);
    rockForms.beginFrame();
    const latchNow = performance.now();
    this.pulses.beginFrame(roids, nowMs);
    this.forget(nowMs);
    const pose = this.pose;
    const still = !cameraMotionAllowed();
    const seconds = dtMs / 1000;
    for (const roid of roids) {
      // An unlit glow crystal stays hidden until it is charged.
      if (!(canDrawAsteroid(roid) && isAsteroidLit(roid))) {
        continue;
      }
      const seed = hashId(roid.id);
      const mirror = mirrorOf(roid);
      if (!frame.isVisible(roid.position.x, roid.position.y, roid.r)) {
        if (!mirror) {
          rockForms.prepare(seed, rockMineralId(roid.material));
        }
        continue;
      }
      const heat = this.birthHeat(roid, nowMs);
      if (heat < 0) {
        // A fragment stays inside the burst until its parent shatters.
        continue;
      }
      // A piece of a broken rock keeps the cracks and the raw faces it broke along.
      const piece = isRockFragment(roid);
      const damage = piece ? ROCK_BREAK.pieceDamage : damageOf(roid);
      this.pulses.pose(roid, nowMs, still, pose);
      const kick = asteroidLatchKick(roid.id, latchNow);
      const { reach, reachPerRadius, intensity, shade, iceDepth, poolPerHalo, poolPerCore } =
        FLOOR_LIGHT.rock;
      const look = mineralLook(roid.material);
      pushFloorLight(frame, roid.position.x, roid.position.y, {
        color: mineralFloorColor(look.identity),
        pool:
          (1 + poolPerHalo * look.halo + poolPerCore * look.core) *
          (1 - FAR_CALM.pools * frame.calm.crowd),
        reach: reach + roid.r * reachPerRadius,
        intensity,
        shade: bodyShade(shade, roid.r, roid.material === 'ice' ? iceDepth : shade.depth),
      });
      const struck = this.struck.get(roid.id);
      emitMineralRock(frame, {
        x: roid.position.x + kick + pose.knockX,
        y: roid.position.y + kick * 0.35 + pose.knockY,
        size: roid.r,
        angle: roid.angle,
        seed,
        material: roid.material,
        damage,
        surge: roid.surge === true,
        nowMs,
        still,
        pose,
        heat,
        threat: piece,
        ...(struck ? { struck } : {}),
        ...(mirror ? { mirror } : {}),
      });
      if (!mirror) {
        this.loseChunks(frame, roid, seed, damage, struck);
      }
      if (pose.scorch > 0) {
        this.vent(frame, roid, pose, seconds);
      }
      if (!piece && damage > ROCK_WEAR.flakeFrom && seconds > 0) {
        this.wear(frame, roid, seed, damage, seconds);
      }
    }
    this.holdBreaks(frame, roids, nowMs, dtMs);
    this.shards.emit(frame);
    this.burstChips(frame, nowMs, still);
    this.burstContacts(frame, roids);
  }

  /** Damage opened a new bite in the rock: the chunk that sat there tumbles away, in dust where the mineral has any. */
  private loseChunks(
    frame: SceneFrame,
    roid: Roid,
    seed: number,
    damage: number,
    struck: Vec3 | undefined
  ): void {
    const stage = rockWearStage(damage);
    const before = this.stages.get(roid.id);
    if (before === stage) {
      return;
    }
    if (this.stages.size >= 512) {
      this.stages.clear();
    }
    this.stages.set(roid.id, stage);
    if (before === undefined) {
      return;
    }
    const fault = rockFault(seed, struck);
    const turn = rockTurn(roid);
    for (let bite = before; bite < stage; bite++) {
      const [bx, by] = turned(turn, ...rockBite(seed, bite, fault));
      const angle = Math.atan2(by, bx);
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      const x = roid.position.x + nx * roid.r * 0.78;
      const y = roid.position.y + ny * roid.r * 0.78;
      const rock = { ...shattered(roid, seed), x, y };
      this.shards.chunk(rock, angle, frame.time, this.lead);
      this.dust(frame, rock, roid.r * 0.5, 5, 0.5);
      this.throwLight(x, y, roid.r, rock.mineral, BLOW_LIGHT.hit, 1.2);
    }
  }

  /** The pit a bolt burned goes on smoking and spitting embers off the rim until it cools. */
  private vent(frame: SceneFrame, roid: Roid, pose: Readonly<RockPose>, seconds: number): void {
    const [hx, hy] = turned(rockTurn(roid), ...pose.hit);
    const toward = Math.atan2(hy, hx);
    const surface = rockSurface(rockMineralId(roid.material));
    const power = Math.min(1.8, Math.max(0.8, Math.sqrt(roid.r / 28)));
    const { dust } = BURST_LOOK[rockMineralId(roid.material)];
    const puff = this.random() < PIT_VENT.dustRate * dust * pose.scorch * seconds;
    const ember = this.random() < PIT_VENT.emberRate * pose.scorch * seconds;
    const angle = toward + (this.random() - 0.5) * 0.7;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const x = roid.position.x + ux * roid.r * 0.88;
    const y = roid.position.y + uy * roid.r * 0.88;
    const vx = roid.velocity.x * GAME.FPS;
    const vy = roid.velocity.y * GAME.FPS;
    if (puff) {
      const speed = (22 + 26 * this.random()) * power;
      this.particle(
        frame,
        PARTICLE_KIND.dust,
        x,
        y,
        vx + ux * speed,
        vy + uy * speed,
        0.8 + 0.5 * this.random(),
        5 * power,
        (15 + 8 * this.random()) * power,
        dustOf(surface, 0.75),
        surface === rockSurface(ROCK_MINERAL.metal) ? 0.3 : 0.6,
        1.3,
        0
      );
    }
    if (ember) {
      const speed = (40 + 90 * this.random()) * power;
      this.particle(
        frame,
        PARTICLE_KIND.glow,
        x,
        y,
        vx + ux * speed,
        vy + uy * speed,
        0.5 + 0.6 * this.random(),
        2.2 + this.random(),
        0.6,
        lifted(saturated(surface.identity), 0.25),
        0.95,
        1.8,
        0
      );
    }
  }

  /**
   * A failing rock sheds: flakes chip off its rim, and past `vapourFrom` it
   * smokes (ice steams pale) and embers drift off its glowing fissures.
   */
  private wear(frame: SceneFrame, roid: Roid, seed: number, damage: number, seconds: number): void {
    const rock = shattered(roid, seed);
    const flakeChance =
      ((damage - ROCK_WEAR.flakeFrom) / (1 - ROCK_WEAR.flakeFrom)) * ROCK_WEAR.flakeRate * seconds;
    if (this.random() < flakeChance) {
      this.shards.flake(rock, frame.time);
    }
    if (damage <= ROCK_WEAR.vapourFrom) {
      return;
    }
    const failing =
      ((damage - ROCK_WEAR.vapourFrom) / (1 - ROCK_WEAR.vapourFrom)) *
      (1 + ROCK_WEAR.leaking * rockFailing(damage));
    if (this.random() < failing * ROCK_WEAR.vapourRate * seconds) {
      const angle = this.random() * Math.PI * 2;
      const at = roid.r * (0.3 + 0.5 * this.random());
      const icy = roid.material === 'ice';
      this.particle(
        frame,
        PARTICLE_KIND.smoke,
        roid.position.x + Math.cos(angle) * at,
        roid.position.y + Math.sin(angle) * at,
        rock.vx + Math.cos(angle) * 14,
        rock.vy + Math.sin(angle) * 14 - 18,
        0.9 + this.random() * 0.6,
        roid.r * 0.18,
        roid.r * 0.55,
        icy ? VAPOUR : dustOf(mineralLook(roid.material), 0.2),
        icy ? 0.32 : 0.42,
        1.2,
        0
      );
    }
    if (this.random() < failing * ROCK_WEAR.emberRate * seconds) {
      const angle = this.random() * Math.PI * 2;
      const at = roid.r * (0.5 + 0.45 * this.random());
      this.particle(
        frame,
        PARTICLE_KIND.glow,
        roid.position.x + Math.cos(angle) * at,
        roid.position.y + Math.sin(angle) * at,
        rock.vx + Math.cos(angle) * 30,
        rock.vy + Math.sin(angle) * 30 - 10,
        0.5 + this.random() * 0.5,
        1.6 + this.random() * 1.4,
        0.6,
        lifted(saturated(mineralLook(roid.material).identity), 0.3),
        0.9,
        1.8,
        0
      );
    }
  }

  /** Born-hot heat of a rock this frame: 0 for an ordinary rock, -1 while a fragment waits in the burst. */
  private birthHeat(roid: Roid, nowMs: number): number {
    const createdMs = this.born.get(roid.id);
    if (createdMs === undefined) {
      return 0;
    }
    const parent = this.recentBreaks.find(
      (rock) =>
        Math.abs(rock.startedMs - createdMs) <= ROCK_BREAK.matchMs &&
        Math.hypot(rock.x - roid.position.x, rock.y - roid.position.y) <= rock.radius + roid.r
    );
    if (parent === undefined) {
      this.born.delete(roid.id);
      return 0;
    }
    if (parent.burstMs === null) {
      return -1;
    }
    const age = nowMs - parent.burstMs;
    if (age >= ROCK_BREAK.bornMs) {
      this.born.delete(roid.id);
      return 0;
    }
    return 0.85 * (1 - Math.max(0, age) / ROCK_BREAK.bornMs) ** 2;
  }

  private forget(nowMs: number): void {
    for (const [id, createdMs] of this.born) {
      if (nowMs - createdMs > ROCK_BREAK.forgetMs) {
        this.born.delete(id);
      }
    }
    while (
      this.recentBreaks.length > 0 &&
      (this.recentBreaks[0]?.burstMs ?? nowMs) < nowMs - ROCK_BREAK.forgetMs
    ) {
      this.recentBreaks.shift();
    }
  }

  /**
   * Each shot-apart rock holds where it broke, still and hot, through the
   * hit-stop (when frames are short enough to show one); then it shatters.
   * Rocks that broke against each other go up together, in one blast.
   */
  private holdBreaks(frame: SceneFrame, roids: readonly Roid[], nowMs: number, dtMs: number): void {
    const hold = rockBreakHoldMs(dtMs);
    const bursting = this.bursting;
    bursting.length = 0;
    for (const entry of this.breaking) {
      entry.heldFrom ??= nowMs;
      if (nowMs - entry.heldFrom >= hold) {
        bursting.push(entry);
      }
    }
    for (const entry of this.breaking) {
      if (!bursting.includes(entry) && bursting.some((other) => together(entry.rock, other.rock))) {
        bursting.push(entry);
      }
    }
    let kept = 0;
    for (const entry of this.breaking) {
      if (bursting.includes(entry)) {
        entry.record.burstMs = nowMs;
        continue;
      }
      this.breaking[kept++] = entry;
      const { rock } = entry;
      const given = (nowMs - (entry.heldFrom ?? nowMs)) / hold;
      if (frame.isVisible(rock.x, rock.y, rock.size)) {
        emitMineralRock(frame, {
          x: rock.x,
          y: rock.y,
          // The held rock tightens a little before it gives, its fissures burning.
          size: rock.size * (1 - 0.03 * given),
          angle: rock.angle,
          seed: rock.seed,
          material: entry.material,
          damage: Math.max(entry.damage, 0.95),
          surge: false,
          nowMs,
          heat: 0.6 + 0.4 * given,
          ...(entry.struck ? { struck: entry.struck } : {}),
          ...(entry.mirror ? { mirror: entry.mirror } : {}),
        });
      }
    }
    this.breaking.length = kept;
    while (bursting.length > 0) {
      const { rock } = bursting.shift() as BreakingRock;
      const at = bursting.findIndex((other) => together(rock, other.rock));
      const partner = at < 0 ? undefined : bursting.splice(at, 1)[0]?.rock;
      if (frame.isVisible(rock.x, rock.y, rock.size * 3)) {
        this.burst(frame, partner ? [rock, partner] : [rock], roids);
      }
    }
  }

  /** One blast out of the rocks that broke together: their pieces, then its light, cloud, sparks, embers and ring. */
  private burst(
    frame: SceneFrame,
    rocks: readonly [BrokenRock, ...BrokenRock[]],
    roids: readonly Roid[]
  ): void {
    const blast = blastOf(rocks);
    this.cloud(frame, blast);
    this.fireball(frame, blast);
    for (const rock of rocks) {
      this.shatter(frame, rock, roids);
    }
    const { x, y, vx, vy, r } = blast;
    this.kickCamera(frame, blast);
    for (const mineral of blast.minerals) {
      if (!explodes(mineral)) {
        this.throwLight(x, y, r, mineral, BLOW_LIGHT.break, 1);
      }
    }
    // The core: a white-hot heart inside the rock, gone in five frames, in a wide soft
    // glow of its mineral. The heart stays smaller than the rock and the shards are drawn
    // over the glow, so neither is ever a blank disk.
    const core = [frame, PARTICLE_KIND.flash, x, y, 0, 0] as const;
    const great = greatness(r);
    this.particle(
      ...core,
      0.09 + 0.05 * great,
      r * (0.5 + 0.35 * great),
      r * 0.2,
      WHITE_HOT,
      0.7,
      0,
      0
    );
    const own = glowOf(blast.minerals[0]);
    const wash = 1 + 0.7 * great;
    this.particle(
      ...core,
      0.24 + 0.36 * great,
      r * 1.5 * wash,
      r * 2.2 * wash,
      scaled(own, 1.1),
      0.28,
      0,
      0
    );
    // A fire lights the air round it for as long as it burns, which holds its billows together.
    const burning = blast.minerals.find((mineral) => explodes(mineral));
    if (burning !== undefined) {
      this.particle(
        ...core,
        BLAZE_GLOW.life + BLAZE_GLOW.greatLife * great,
        r * BLAZE_GLOW.from,
        r * BLAZE_GLOW.to,
        fireOf(burning),
        BLAZE_GLOW.alpha,
        0,
        0
      );
    }
    for (const mineral of blast.minerals) {
      this.throwSparks(frame, blast, mineral);
    }
    // The shock front: a hot thin ring racing out, and a slower one in the mineral's color behind it.
    const ring = Math.max(...blast.minerals.map((mineral) => BURST_LOOK[mineral].ring));
    for (const [life, reach, color, alpha] of [
      [0.3, 4.2, lifted(fireOf(blast.minerals[0]), 0.25), ring],
      [0.5, 3, own, ring * 0.7],
    ] as const) {
      this.particle(
        frame,
        PARTICLE_KIND.ring,
        x,
        y,
        0,
        0,
        life,
        r * 0.5,
        r * reach,
        color,
        alpha,
        0,
        this.lead * 0.5
      );
    }
    // Glints of ice and crystal hang where the dust was and wink out one by one.
    for (const mineral of blast.minerals) {
      const glints = Math.round(BURST_LOOK[mineral].glints * Math.min(1.6, r / 50));
      const color = lifted(rockSurface(mineral).veinColor, 0.45);
      for (let i = 0; i < glints; i++) {
        const angle = this.random() * Math.PI * 2;
        const speed = r * CLOUD.drag * (0.5 + 2 * this.random());
        this.particle(
          frame,
          PARTICLE_KIND.glint,
          x + Math.cos(angle) * r * 0.3,
          y + Math.sin(angle) * r * 0.3,
          vx * 0.6 + Math.cos(angle) * speed,
          vy * 0.6 + Math.sin(angle) * speed,
          0.7 + 1.1 * this.random(),
          7 + 8 * this.random(),
          4,
          color,
          1,
          CLOUD.drag,
          this.spread()
        );
      }
    }
  }

  /** The slabs its fissures cut and a spray of shards of the rock's mineral, parted the way that mineral parts. */
  private shatter(frame: SceneFrame, rock: BrokenRock, roids: readonly Roid[]): void {
    const r = burstRadius(rock.size);
    const look = BURST_LOOK[rock.mineral];
    this.gatherObstacles(rock, roids);
    const [first] = rock.slabs;
    const part = first ? Math.atan2(first.y, first.x) : 0;
    this.shards.shatter(rock, frame.time, this.lead, this.obstacles, frame.particles);
    if (look.cleaves) {
      this.cleave(frame, rock, r, part);
    }
    for (let i = 0; i < look.pops; i++) {
      this.pop(frame, rock, r, part + i * 2.4, (i + 1) * POP_GAP);
    }
  }

  /** One mineral's share of a blast's sparks, and the embers that drift on after them. */
  private throwSparks(frame: SceneFrame, blast: Blast, mineral: RockMineralId): void {
    const { x, y, vx, vy, r } = blast;
    const look = BURST_LOOK[mineral];
    const share = 1 / blast.minerals.length;
    const bright = lifted(fireOf(mineral), 0.25);
    const sparks = Math.round(share * look.sparks * Math.min(130, 34 + r * 1.6));
    for (let i = 0; i < sparks; i++) {
      const angle = this.random() * Math.PI * 2;
      // Most race out in a front; the rest straggle behind it at every speed.
      const speed = look.pace * ((i % 3 === 0 ? 560 : 120) + 520 * this.random());
      const hot = this.random() < look.hot;
      // From all through the body, so they never pile up into one white disk.
      const from = r * (0.15 + 0.95 * Math.sqrt(this.random()));
      this.particle(
        frame,
        PARTICLE_KIND.cinder,
        x + Math.cos(angle) * from,
        y + Math.sin(angle) * from,
        vx + Math.cos(angle) * speed,
        vy + Math.sin(angle) * speed,
        0.3 + 0.8 * this.random() ** 2,
        // A few are thick and burn bright; most are threads.
        1.3 + 3.2 * this.random() ** 4,
        0.6,
        hot ? SPARK : bright,
        0.35 + 0.65 * this.random() ** 2,
        2.6 + 2 * this.random(),
        // Half of them follow over the next few frames.
        i % 2 === 0 ? this.spread() : -0.07 * this.random()
      );
    }
    if (explodes(mineral)) {
      this.throwEmbers(frame, blast, mineral, share);
      return;
    }
    // Embers in the mineral's glow drift out and linger after the sparks are gone.
    const glow = glowOf(mineral);
    const embers = Math.round(share * look.embers * Math.min(60, 22 + r / 2.5));
    for (let i = 0; i < embers; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 40 + this.random() * 230;
      this.particle(
        frame,
        PARTICLE_KIND.glow,
        x + Math.cos(angle) * r * 0.4,
        y + Math.sin(angle) * r * 0.4,
        vx * 0.6 + Math.cos(angle) * speed,
        vy * 0.6 + Math.sin(angle) * speed,
        // A third of them glow on long after the smoke has gone.
        (i % 3 === 0 ? 1.7 : 0.9) + 1.1 * this.random(),
        2 + this.random() * 2,
        0.7,
        glow,
        0.95,
        2.2,
        this.spread()
      );
    }
  }

  /** A fire's own: a cloud of fine embers flung well clear of it, which the air stops, lit until they die. */
  private throwEmbers(
    frame: SceneFrame,
    { x, y, vx, vy, r }: Blast,
    mineral: RockMineralId,
    share: number
  ): void {
    const { view } = frame;
    const small = Math.min(view.width, view.height) < EMBERS.phone;
    const full = Math.min(EMBERS.most, EMBERS.least + r * EMBERS.perRadius);
    const count = Math.round(full * share * (small ? 0.5 : 1));
    const [red, green, blue] = lifted(fireOf(mineral), 0.12);
    const ember: Rgb = [red * EMBERS.glow, green * EMBERS.glow, blue * EMBERS.glow];
    for (let i = 0; i < count; i++) {
      const angle = this.random() * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // Most stop a little way outside the fire; a few fly far.
      const speed = r * EMBERS.drag * (0.7 + 1.1 * this.random() + 1.6 * this.random() ** 4);
      this.particle(
        frame,
        PARTICLE_KIND.cinder,
        x + cos * r * 0.5,
        y + sin * r * 0.5,
        vx * 0.6 + cos * speed,
        vy * 0.6 + sin * speed,
        0.8 + 1.5 * this.random(),
        2.8 + 2 * this.random() ** 2,
        2,
        this.random() < 0.2 ? SPARK : ember,
        1,
        EMBERS.drag,
        this.spread()
      );
    }
  }

  /** Metal and rubble go up in one body of fire that boils, cools to smoke and drifts off with the pieces. */
  private fireball(frame: SceneFrame, blast: Blast): void {
    const mineral = blast.minerals.find((each) => explodes(each));
    if (mineral === undefined) {
      return;
    }
    const { x, y, vx, vy, r } = blast;
    const size = r * BURST_LOOK[mineral].blaze;
    const life = Math.min(FIREBALL.longest, FIREBALL.life + r * FIREBALL.lifePerRadius);
    this.throwLight(x, y, r, mineral, BLOW_LIGHT.fire, FIRE_LIGHT.strength, {
      color: FIRE_LIGHT.color,
      floor: FIRE_LIGHT.floor,
      vx: vx * 0.6,
      vy: vy * 0.6,
      lifeMs: life * FIRE_LIGHT.burns * 1000,
      wander: r * FIRE_LIGHT.wander,
    });
    if (!frame.filmed) {
      return;
    }
    this.particle(
      frame,
      PARTICLE_KIND.fireball,
      x,
      y,
      vx * 0.6,
      vy * 0.6,
      life,
      size * FIREBALL.opens,
      size,
      fireOf(mineral),
      1,
      FIREBALL.drag,
      this.lead * 0.5
    );
  }

  /**
   * The burst's cloud: puffs thrown out of the rock with its chunks, the big outer ones first and
   * the hot inner ones over them, so its middle empties as each burns down to smoke. Every mineral
   * burns some of them and leaves the rest as dust of itself.
   */
  private cloud(frame: SceneFrame, blast: Blast): void {
    const { r } = blast;
    // Until the film of the fireball has landed, metal and rubble burn as puffs too: a plain hot burst.
    const minerals = blast.minerals.filter((mineral) => !explodes(mineral) || !frame.filmed);
    if (minerals.length === 0) {
      return;
    }
    const great = greatness(r);
    const close = 1 - CLOUD.heldIn * (1 - Math.min(1, CLOUD.heldFrom / r));
    const mist =
      Math.min(CLOUD.longest, CLOUD.life + r * CLOUD.lifePerRadius) + CLOUD.greatLife * great;
    // A bigger blast is made of more billows, not only bigger ones.
    const puffs = Math.round(
      Math.min(CLOUD.most, CLOUD.puffs + r * CLOUD.puffsPerRadius) + CLOUD.greatPuffs * great
    );
    const span = r * close * Math.sqrt(CLOUD.puffs / puffs) * (1 + CLOUD.greatSpan * great);
    const turn = this.random() * Math.PI * 2;
    // Two minerals still make one body: the one that burns most is its heart, the other its shell.
    const inward = minerals.toSorted((a, b) => BURST_LOOK[a].fire - BURST_LOOK[b].fire);
    for (let i = 0; i < puffs; i++) {
      const mineral = inward[Math.floor((i / puffs) * inward.length)] as RockMineralId;
      const look = BURST_LOOK[mineral];
      const angle = turn + (i + 0.5 * this.random()) * 2.4;
      // How far out this puff ends up, from the rim in.
      const share = 0.2 + 0.8 * (1 - i / puffs) ** CLOUD.heart;
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const from = r * 0.45 * share;
      // A few great billows, which stay in the heap, and many small ones that fly clear of it.
      const bulk = this.random() ** 1.5;
      const size = span * (0.3 + 0.62 * bulk) * (1.2 - 0.45 * share);
      const reach =
        r *
        look.blaze *
        (1 + CLOUD.greatReach * great) *
        close *
        share *
        (0.6 + 0.6 * this.random()) *
        (1 - CLOUD.stays * bulk);
      const speed = Math.max(0, reach - from) * CLOUD.drag;
      // Out of step with the golden turn of `angle`, or all the fire would fly to one side.
      const burns = (i * 0.7549) % 1 < look.fire;
      this.particle(
        frame,
        burns ? PARTICLE_KIND.blaze : PARTICLE_KIND.dust,
        blast.x + ux * from,
        blast.y + uy * from,
        blast.vx * 0.6 + ux * speed,
        blast.vy * 0.6 + uy * speed,
        mist * (0.6 + 0.4 * this.random()),
        size,
        size * 1.8,
        burns
          ? fireOf(mineral)
          : scaled(dustOf(rockSurface(mineral), look.pure), 0.8 + 0.4 * this.random()),
        burns ? 1 : look.dust,
        CLOUD.drag,
        this.spread()
      );
    }
  }

  /** Ice splits: a line of light along the plane, and a curtain of slivers thrown off it both ways. */
  private cleave(frame: SceneFrame, rock: ShatteredRock, r: number, part: number): void {
    const surface = rockSurface(rock.mineral);
    const nx = Math.cos(part);
    const ny = Math.sin(part);
    const slivers = Math.min(90, 34 + Math.round(r * 0.6));
    for (let i = 0; i < slivers; i++) {
      const along = (((i + this.random()) / slivers) * 2 - 1) * r;
      const x = rock.x - ny * along;
      const y = rock.y + nx * along;
      const speed = (i % 2 === 0 ? 1 : -1) * (170 + 330 * this.random());
      const aside = (along / r) * 90;
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        x,
        y,
        rock.vx + nx * speed - ny * aside,
        rock.vy + ny * speed + nx * aside,
        0.35 + 0.4 * this.random(),
        2.6,
        0.6,
        i % 3 === 0 ? WHITE_HOT : lifted(surface.veinColor, 0.5),
        0.7,
        3.2,
        this.spread()
      );
      if (i % 5 === 0) {
        const thin = r * (0.2 - 0.12 * Math.abs(along / r));
        this.particle(
          frame,
          PARTICLE_KIND.flash,
          x,
          y,
          0,
          0,
          0.13,
          thin,
          thin * 0.3,
          lifted(surface.veinColor, 0.5),
          0.5,
          0,
          0
        );
      }
    }
  }

  /** One point of a crystal goes off, `after` seconds behind the first burst: a flash, a ring and spines of light. */
  private pop(
    frame: SceneFrame,
    rock: ShatteredRock,
    r: number,
    angle: number,
    after: number
  ): void {
    const bright = lifted(rockSurface(rock.mineral).veinColor, 0.45);
    const out = r * (0.7 + 0.5 * this.random());
    const x = rock.x + Math.cos(angle) * out;
    const y = rock.y + Math.sin(angle) * out;
    const at = [frame, PARTICLE_KIND.flash, x, y, rock.vx, rock.vy] as const;
    this.particle(...at, 0.12, r * 0.42, r * 0.1, WHITE_HOT, 0.8, 0, -after);
    this.particle(...at, 0.28, r * 0.6, r, bright, 0.35, 0, -after);
    this.particle(
      frame,
      PARTICLE_KIND.ring,
      x,
      y,
      0,
      0,
      0.24,
      r * 0.2,
      r * 1.3,
      bright,
      0.7,
      0,
      -after
    );
    for (let i = 0; i < 14; i++) {
      const way = angle + (this.random() - 0.5) * 2.4;
      const speed = 220 + 420 * this.random();
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        x,
        y,
        rock.vx + Math.cos(way) * speed,
        rock.vy + Math.sin(way) * speed,
        0.25 + 0.3 * this.random(),
        2.4,
        0.5,
        bright,
        0.8,
        3.6,
        -after
      );
    }
  }

  /** A shot pickup goes off: sparks and dust of its mineral fill the circle it shoves, and no more. */
  burstPickup(
    frame: SceneFrame,
    at: Position,
    radius: number,
    material: AsteroidMaterial | undefined
  ): void {
    if (!frame.isVisible(at.x, at.y, radius)) {
      return;
    }
    const mineral = rockMineralId(material);
    const surface = rockSurface(mineral);
    const { x, y } = at;
    this.throwLight(x, y, radius * 0.4, mineral, BLOW_LIGHT.knock, 1.2);
    this.dust(
      frame,
      { x, y, vx: 0, vy: 0, spin: 0, angle: 0, size: radius, mineral, seed: 0 },
      radius * 0.5,
      8,
      0.9
    );
    const drag = 5;
    const bright = lifted(surface.veinColor, 0.3);
    for (let i = 0; i < 44; i++) {
      const angle = this.random() * Math.PI * 2;
      // Damped to rest at the edge of the blast: a spark covers speed / drag.
      const speed = radius * drag * (0.5 + 0.5 * this.random());
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.25 + 0.3 * this.random(),
        2,
        0.5,
        i % 4 === 0 ? SPARK : bright,
        0.85,
        drag,
        this.spread()
      );
    }
    const core = [frame, PARTICLE_KIND.flash, x, y, 0, 0] as const;
    this.particle(...core, 0.09, radius * 0.3, radius * 0.12, WHITE_HOT, 0.8, 0, 0);
    this.particle(...core, 0.22, radius * 0.6, radius * 0.9, scaled(bright, 1.1), 0.45, 0, 0);
  }

  /** The rocks near enough for this break's shards to hit. */
  private gatherObstacles(rock: ShatteredRock, roids: readonly Roid[]): void {
    this.obstacles.length = 0;
    for (const roid of roids) {
      const away = Math.hypot(roid.position.x - rock.x, roid.position.y - rock.y);
      // A fragment born inside the burst is in nobody's way.
      if (away > rock.size + roid.r * 0.5 && away < rock.size + roid.r + SHARD_REACH) {
        this.obstacles.push({ x: roid.position.x, y: roid.position.y, radius: roid.r });
      }
    }
  }

  private kickCamera(frame: SceneFrame, { x, y, r }: Blast): void {
    const dx = frame.view.centerX - x;
    const dy = frame.view.centerY - y;
    const away = Math.hypot(dx, dy);
    const near = 1 - 0.6 * Math.min(1, away / BREAK_KICK.farAway);
    const amplitude = Math.min(BREAK_KICK.most, BREAK_KICK.least + r * BREAK_KICK.perRadius) * near;
    if (amplitude > this.burstKick.amplitude) {
      this.burstKick.amplitude = amplitude;
      this.burstKick.x = away > 1 ? dx / away : 0;
      this.burstKick.y = away > 1 ? dy / away : 1;
    }
  }

  /**
   * Dust in the rock's own tint, spreading, curling and settling; it outlives the shards.
   * The mineral decides how much of it there is.
   */
  private dust(
    frame: SceneFrame,
    rock: ShatteredRock,
    r: number,
    puffs: number,
    strength: number
  ): void {
    const tint = dustOf(rockSurface(rock.mineral), 0.62);
    const turn = this.random() * Math.PI * 2;
    const count = Math.round(puffs * BURST_LOOK[rock.mineral].dust);
    for (let i = 0; i < count; i++) {
      // Spread round the rock in turn and out to its rim, so the cloud keeps gaps and billows.
      const angle = turn + (i + 0.7 * this.random()) * 2.4;
      const from = r * (0.3 + 0.7 * this.random());
      // Two in three billow out and hang; the rest race ahead thin.
      const slow = i % 3 !== 0;
      const speed = slow ? 8 + r * (0.15 + 0.35 * this.random()) : 50 + r * (0.6 + this.random());
      const size = r * (slow ? 0.6 + 0.55 * this.random() : 0.42);
      const lit = 0.75 + 0.45 * this.random();
      this.particle(
        frame,
        PARTICLE_KIND.dust,
        rock.x + Math.cos(angle) * from,
        rock.y + Math.sin(angle) * from,
        rock.vx * 0.5 + Math.cos(angle) * speed,
        rock.vy * 0.5 + Math.sin(angle) * speed,
        (slow ? 1.1 : 0.7) + this.random() * 0.9,
        size * 0.5,
        size,
        scaled(tint, lit),
        (slow ? 0.5 + 0.2 * this.random() : 0.42) * strength,
        1.6,
        this.spread()
      );
    }
  }

  /** Where the ray (nx, ny) out of `roid`'s middle leaves the body as this frame draws it, knocked and tipped by the blow. */
  private drawnSurface(
    roid: StruckRoid,
    nx: number,
    ny: number,
    nowMs: number,
    still: boolean
  ): Position {
    const mirror = mirrorOf(roid);
    const struck = this.struck.get(roid.id);
    const form = mineralRockForm({
      seed: hashId(roid.id),
      material: roid.material,
      damage: damageOf(roid),
      ...(struck ? { struck } : {}),
      ...(mirror ? { mirror } : {}),
    });
    const pose = this.pulses.pose(roid, nowMs, still, this.pose);
    rockForms.face(form, posedTurn(rockTurn(roid), mirror ? undefined : pose), roid.r);
    const reach = roid.r * (rockForms.reach(form, Math.atan2(ny, nx)) - 0.03);
    return {
      x: roid.position.x + pose.knockX + nx * reach,
      y: roid.position.y + pose.knockY + ny * reach,
    };
  }

  /**
   * Each laser chip: a hot point with a snap of a ring, sparks and chips off the
   * struck face, and dust and embers that hang there until the next shot. A
   * bigger or more broken rock throws more of it, farther.
   */
  private burstChips(frame: SceneFrame, nowMs: number, still: boolean): void {
    for (const { rock, ...spray } of this.chips) {
      if (!frame.isVisible(rock.position.x, rock.position.y, rock.r + 30)) {
        continue;
      }
      const chip = {
        ...spray,
        ...this.drawnSurface(rock, spray.nx, spray.ny, nowMs, still),
        vx: rock.velocity.x * GAME.FPS,
        vy: rock.velocity.y * GAME.FPS,
        size: rock.r,
        seed: hashId(rock.id),
        mineral: rockMineralId(rock.material),
        damage: damageOf(rock),
      };
      const surface = rockSurface(chip.mineral);
      const bright = lifted(surface.identity, 0.3);
      const glow = lifted(saturated(surface.identity), 0.2);
      const power =
        Math.min(2.1, Math.max(0.8, Math.sqrt(chip.size / 28))) * (1 + 0.5 * chip.damage);
      const fan = (reach: number): [number, number] => {
        const spread = (this.random() - 0.5) * reach;
        const cos = Math.cos(spread);
        const sin = Math.sin(spread);
        return [chip.outX * cos - chip.outY * sin, chip.outX * sin + chip.outY * cos];
      };
      const look = BURST_LOOK[chip.mineral as RockMineralId];
      const sparks = Math.min(HIT_SPARKS, Math.round((look.filings ? 20 : 13) * power));
      for (let i = 0; i < sparks; i++) {
        // Sparks spray the way the bolt glances off, a few fanning wide of it.
        const [ux, uy] = fan(i % 3 === 0 ? 2.6 : 1);
        const speed = (130 + this.random() * 330) * power;
        this.particle(
          frame,
          PARTICLE_KIND.cinder,
          chip.x,
          chip.y,
          chip.vx + ux * speed,
          chip.vy + uy * speed,
          0.18 + 0.45 * this.random() ** 2,
          1.4 + 2.6 * this.random() ** 3 * power,
          0.5,
          this.random() < (look.filings ? 0.6 : look.hot) ? SPARK : saturated(bright),
          0.45 + 0.75 * this.random(),
          3.6 + 2.4 * this.random(),
          this.spread()
        );
      }
      const at = [frame, PARTICLE_KIND.flash, chip.x, chip.y, chip.vx, chip.vy] as const;
      this.particle(...at, 0.07, 8 * power, 3, SPARK, 1.1, 0, 0);
      this.particle(...at, 0.16, 15 * power, 24 * power, glow, 0.55, 0, 0);
      this.particle(
        frame,
        PARTICLE_KIND.ring,
        chip.x,
        chip.y,
        chip.vx,
        chip.vy,
        0.18,
        4 * power,
        24 * power,
        bright,
        0.6,
        0,
        this.lead * 0.4
      );
      const embers = Math.round(4 * power);
      for (let i = 0; i < embers; i++) {
        const [ux, uy] = fan(2.2);
        const speed = 20 + this.random() * 80;
        this.particle(
          frame,
          PARTICLE_KIND.glow,
          chip.x,
          chip.y,
          chip.vx + ux * speed,
          chip.vy + uy * speed,
          0.6 + this.random() * 0.7,
          2.2 + 1.2 * this.random(),
          0.6,
          glow,
          0.9,
          2,
          this.spread()
        );
      }
      const tint = dustOf(surface, 0.7);
      // Metal only smokes a little, in thin grey threads.
      const metal = chip.mineral === ROCK_MINERAL.metal;
      const puffs = metal ? 3 : Math.round(7 * look.dust);
      for (let i = 0; i < puffs; i++) {
        const [ux, uy] = fan(1.8);
        const speed = (26 + this.random() * 60) * power;
        this.particle(
          frame,
          PARTICLE_KIND.dust,
          chip.x,
          chip.y,
          chip.vx + ux * speed,
          chip.vy + uy * speed,
          0.7 + this.random() * 0.6,
          5 * power,
          (metal ? 11 : 15 + 10 * this.random()) * power,
          scaled(tint, 0.8 + 0.4 * this.random()),
          metal ? 0.32 : 0.6,
          2,
          this.spread()
        );
      }
      this.shards.chip(
        {
          x: chip.x,
          y: chip.y,
          vx: chip.vx,
          vy: chip.vy,
          spin: 0,
          angle: 0,
          size: Math.min(chip.size, 44),
          mineral: chip.mineral,
          seed: chip.seed,
        },
        chip.outX,
        chip.outY,
        frame.time,
        this.lead,
        Math.round(2.2 * power)
      );
    }
    this.chips.length = 0;
  }

  /** Where two rocks knocked together: a pop of light, sparks squeezed out sideways and a puff of dust. */
  private burstContacts(frame: SceneFrame, roids: readonly Roid[]): void {
    for (const contact of this.contacts) {
      if (!frame.isVisible(contact.x, contact.y, 30)) {
        continue;
      }
      // Both rocks light, spark and chip in their own mineral.
      const touching = touchingRocks(roids, contact);
      const pair = [
        rockMineralId(touching[0]?.material),
        rockMineralId(touching[1]?.material),
      ] as const;
      // Two boulders meet with their whole mass: the lighter of them says how much of it there is.
      const mass = Math.min(touching[0]?.r ?? 20, touching[1]?.r ?? 20);
      const strength = contact.strength * Math.min(2.6, Math.max(0.75, (mass / 24) ** 0.7));
      for (const mineral of pair) {
        this.throwLight(contact.x, contact.y, mass, mineral, BLOW_LIGHT.knock, strength);
      }
      const count = Math.round(20 + strength * 26);
      for (let i = 0; i < count; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        // Each rock sparks in its own color, on its own side of the joint.
        const own = (i >> 1) % 2;
        const spread = (own === 0 ? 0.7 : -0.7) * this.random() ** 1.5;
        const tx = -contact.ny * side;
        const ty = contact.nx * side;
        const speed = (110 + this.random() * 290) * strength;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          contact.x,
          contact.y,
          (tx + contact.nx * spread) * speed,
          (ty + contact.ny * spread) * speed,
          0.22 + this.random() * 0.3,
          2,
          0.4,
          i % 4 === 0 ? SPARK : lifted(rockSurface(pair[own] as number).veinColor, 0.2),
          1,
          4.4,
          this.spread()
        );
      }
      // The light squeezed out of the joint: a flat flare along the plane they meet in, no wider
      // than the faces that touch and thinnest at its ends.
      const half = Math.max(10, mass * 0.55) * Math.min(1.2, strength);
      for (let i = -FLARE_BEADS; i <= FLARE_BEADS; i++) {
        const along = i / FLARE_BEADS;
        const thick = (2.4 + 1.4 * strength) * (1 - 0.75 * Math.abs(along));
        this.particle(
          frame,
          PARTICLE_KIND.flash,
          contact.x - contact.ny * along * half,
          contact.y + contact.nx * along * half,
          -contact.ny * along * half * 3,
          contact.nx * along * half * 3,
          0.13,
          thick,
          thick * 0.4,
          mixed(WHITE_HOT, SPARK, Math.abs(along)),
          0.55 - 0.25 * Math.abs(along),
          0,
          0
        );
      }
      for (const [i, mineral] of pair.entries()) {
        // Each rock's glow sits on its own side of the joint.
        const away = (i === 0 ? 8 : -8) * strength;
        this.particle(
          frame,
          PARTICLE_KIND.flash,
          contact.x + contact.nx * away,
          contact.y + contact.ny * away,
          0,
          0,
          0.22,
          16 * strength,
          26 * strength,
          saturated(rockSurface(mineral).identity),
          0.4,
          0,
          0
        );
      }
      for (const [i, side] of [1, -1, 1, -1].entries()) {
        const mineral = pair[i >> 1] as RockMineralId;
        // Chips squeezed out of the joint both ways.
        this.shards.chip(
          {
            x: contact.x,
            y: contact.y,
            vx: 0,
            vy: 0,
            spin: 0,
            angle: 0,
            size: Math.min(mass, 34 * strength),
            mineral,
            seed: 7,
          },
          -contact.ny * side,
          contact.nx * side,
          frame.time,
          this.lead,
          3 + Math.round(3 * strength)
        );
      }
      // The shove of it: a low front of air, as wide as the masses behind it.
      this.particle(
        frame,
        PARTICLE_KIND.ring,
        contact.x,
        contact.y,
        0,
        0,
        0.32,
        mass * 0.4,
        mass * 0.7 * (1 + strength),
        lifted(rockSurface(pair[0]).identity, 0.4),
        Math.min(0.4, 0.16 * strength),
        0,
        this.lead * 0.5
      );
      const puffs = Math.round(6 + 5 * strength);
      for (let i = 0; i < puffs; i++) {
        const own = (i >> 1) % 2;
        const into = own === 0 ? 1 : -1;
        const dust = dustOf(rockSurface(pair[own] as RockMineralId), 0.75);
        const side = i % 2 === 0 ? 1 : -1;
        const speed = (16 + this.random() * 60) * strength;
        this.particle(
          frame,
          PARTICLE_KIND.dust,
          contact.x,
          contact.y,
          (-contact.ny * side + contact.nx * into * 0.45) * speed,
          (contact.nx * side + contact.ny * into * 0.45) * speed,
          0.7 + this.random() * 0.6,
          5 + 4 * strength,
          14 + 14 * strength,
          scaled(dust, 0.8 + 0.4 * this.random()),
          0.6,
          1.4,
          this.spread()
        );
      }
    }
    this.contacts.length = 0;
  }

  /** How far into its flight one particle of a new burst is drawn on its first frame. */
  private spread(): number {
    return this.lead * (0.5 + 0.5 * this.random());
  }

  private particle(
    frame: SceneFrame,
    kind: ParticleKind,
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    size0: number,
    size1: number,
    color: Readonly<Rgb>,
    alpha: number,
    drag: number,
    lead: number
  ): void {
    frame.particles.spawn({
      x,
      y,
      vx,
      vy,
      t0: frame.time - Math.min(lead, life * 0.4),
      life,
      size0,
      size1,
      r: color[0],
      g: color[1],
      b: color[2],
      a: alpha,
      kind,
      drag,
      seed: this.random(),
    });
  }
}

/** The slabs a rock's fissures cut it into, as they lie in view the moment it breaks. */
function looseSlabs(roid: BreakingRoid, struck: Vec3 | undefined): LooseSlab[] {
  const seed = hashId(roid.id);
  const turn = rockTurn(roid);
  return rockSlabs(seed, rockFault(seed, struck)).map(({ way, share }) => {
    const [x, y] = turned(turn, ...way);
    return { x, y, share };
  });
}

function shattered(roid: Roid, seed: number): ShatteredRock {
  return {
    x: roid.position.x,
    y: roid.position.y,
    vx: roid.velocity.x * GAME.FPS,
    vy: roid.velocity.y * GAME.FPS,
    spin: roid.angularVelocity * GAME.FPS,
    angle: roid.angle,
    size: roid.r,
    mineral: rockMineralId(roid.material),
    seed,
  };
}

/** The two rocks that touch at `at`: the one its normal points out of toward the other first. */
function touchingRocks(
  roids: readonly Roid[],
  at: Readonly<Position & { nx: number; ny: number }>
): [Roid | undefined, Roid | undefined] {
  const nearest = (side: number): Roid | undefined => {
    let best = Number.POSITIVE_INFINITY;
    let found: Roid | undefined;
    for (const roid of roids) {
      const dx = roid.position.x - at.x;
      const dy = roid.position.y - at.y;
      const gap = Math.hypot(dx, dy) - roid.r;
      if (gap < best && (dx * at.nx + dy * at.ny) * side > 0) {
        best = gap;
        found = roid;
      }
    }
    return found;
  };
  return [nearest(1), nearest(-1)];
}
