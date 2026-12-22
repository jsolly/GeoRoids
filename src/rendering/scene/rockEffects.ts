/**
 * Everything a rock does on screen besides sitting lit in its mineral: the
 * flash, wobble and chips of a laser hit, the flash, dust and sparks where two
 * rocks knock together, the fissures that spread from the side it was first
 * struck, the flakes and vapour of a failing rock, and the break: a short
 * visual hit-stop, then a shatter into shards of its own mineral with a small
 * white-hot core, sparks, lingering embers, a tinted dust cloud and a ring.
 *
 * Every event is drawn from the first frame after it arrives, at its peak, and
 * bursts spawn already a little way into their flight (`firstFrameLead`), so
 * one frame tells the whole story however long frames are: a slow frame never
 * freezes a rock white or stacks a burst's sparks on one point.
 */

import { GAME } from '../../../shared/constants/gameplay';
import { isAsteroidLit } from '../../../shared/glowtoy';
import type { AsteroidMaterial, ImpactEvent, Position } from '../../../shared-types';
import { cameraMotionAllowed } from '../../constants/user-preferences';
import type { Roid } from '../../entities/roid/Roid';
import { asteroidLatchKick, canDrawAsteroid } from '../../entities/roid/roidRenderer';
import { FLOOR_LIGHT } from './floorLook';
import { PARTICLE_KIND, type ParticleKind } from './particles';
import { mineralLook } from './rockMinerals';
import { type RockPose, RockPulses } from './rockPulses';
import { emitMineralRock } from './rockScene';
import { RockShards, type ShatteredRock } from './rockShards';
import { pushFloorLight, type SceneFrame } from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

export const SPARK = hexToRgb('#FDE68A');
export const SMOKE = hexToRgb('#3B3F4F');
const WHITE_HOT: Rgb = [1.7, 1.65, 1.55];
const VAPOUR: Rgb = [0.62, 0.72, 0.8];

/**
 * A shot-apart rock holds still and hot for `holdMs` (a visual hit-stop; the
 * simulation never stops), then bursts. The hold is skipped when frames are
 * `holdFrameMs` or longer, since one such frame would freeze the rock far
 * longer than the hit-stop, and under reduced motion. Fragments the server
 * spawned from it stay hidden until it bursts and are born hot, cooling over
 * `bornMs`. A rock created within `matchMs` of a break and touching it is one
 * of its fragments.
 */
const ROCK_BREAK = {
  holdMs: 50,
  holdFrameMs: 30,
  bornMs: 260,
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
  flakeFrom: 0.35,
  flakeRate: 9,
  vapourFrom: 0.62,
  vapourRate: 7,
  emberRate: 10,
} as const;
const MAX_PENDING = 32;

interface BreakingRock {
  rock: ShatteredRock;
  offsets: readonly number[];
  damage: number;
  struckX: number;
  struckY: number;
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
  'id' | 'position' | 'r' | 'material' | 'angle' | 'offsets' | 'health' | 'maxHealth'
>;

/** The break's own report of the rock's drift (px per tick) and spin (rad per tick). */
interface BreakMotion {
  velocity: Position;
  spin: number;
}

type StruckRoid = Pick<Roid, 'id' | 'position' | 'angle' | 'r' | 'material' | 'velocity'>;

function hashId(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  return (hash >>> 0) % 65521;
}

/** A mineral's identity lifted `share` toward white. */
function lifted(identity: Readonly<Rgb>, share: number): Rgb {
  return [
    identity[0] + (1 - identity[0]) * share,
    identity[1] + (1 - identity[1]) * share,
    identity[2] + (1 - identity[2]) * share,
  ];
}

/** A mineral's saturated glow: its identity with the grey pulled out. */
function saturated(identity: Readonly<Rgb>): Rgb {
  const grey = Math.min(identity[0], identity[1], identity[2]) * 0.7;
  return [identity[0] - grey + 0.08, identity[1] - grey + 0.08, identity[2] - grey + 0.08];
}

function dustOf(identity: Readonly<Rgb>, share: number): Rgb {
  return [
    SMOKE[0] * (1 - share) + identity[0] * share,
    SMOKE[1] * (1 - share) + identity[1] * share,
    SMOKE[2] * (1 - share) + identity[2] * share,
  ];
}

export class RockEffects {
  private readonly pulses = new RockPulses();
  private readonly shards: RockShards;
  private readonly pose: RockPose = {
    flash: 0,
    turn: 0,
    squash: 0,
    punch: 0,
    hitX: 1,
    hitY: 0,
    knockX: 0,
    knockY: 0,
  };
  private readonly breaking: BreakingRock[] = [];
  /** Recent breaks, to tell a fragment the server spawned from a rock entering view. */
  private readonly recentBreaks: RecentBreak[] = [];
  /** Rocks created in the last moments, and when each arrived. */
  private readonly born = new Map<string, number>();
  /** Where each rock was first struck (rock-local unit direction): its fissures open there. */
  private readonly struck = new Map<string, { x: number; y: number }>();
  private readonly chips: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    vx: number;
    vy: number;
    size: number;
    seed: number;
    material: AsteroidMaterial | undefined;
  }[] = [];
  private readonly contacts: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    strength: number;
  }[] = [];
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
        material: roid.material,
        seed: hashId(roid.id),
      },
      offsets: roid.offsets,
      damage: roid.maxHealth > 0 ? Math.min(1, Math.max(0, 1 - roid.health / roid.maxHealth)) : 0,
      struckX: struck?.x ?? 0,
      struckY: struck?.y ?? 0,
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

  /** A laser chipped a durable rock at world point `at`: the struck facet flashes, it wobbles, chips fly. */
  queueHit(roid: StruckRoid, at: Position): void {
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
    this.chips.push({
      x: roid.position.x + (dx / length) * roid.r,
      y: roid.position.y + (dy / length) * roid.r,
      nx: dx / length,
      ny: dy / length,
      vx: roid.velocity.x * GAME.FPS,
      vy: roid.velocity.y * GAME.FPS,
      size: roid.r,
      seed: hashId(roid.id),
      material: roid.material,
    });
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
        strength: Math.min(1, Math.max(0.3, impact.speed / 0.9)),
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
    this.shards.clear();
  }

  /** Draw every rock in view with its hit pose, wear and birth heat, then the breaks, shards and bursts. */
  draw(frame: SceneFrame, roids: readonly Roid[], nowMs: number, dtMs: number): void {
    this.lead = Math.min(FIRST_FRAME_LEAD, Math.max(0, dtMs / 1000));
    const latchNow = performance.now();
    this.pulses.beginFrame(roids, nowMs);
    this.forget(nowMs);
    const pose = this.pose;
    const still = !cameraMotionAllowed();
    const seconds = dtMs / 1000;
    for (const roid of roids) {
      // An unlit glow crystal stays hidden until it is charged.
      if (
        !canDrawAsteroid(roid) ||
        !isAsteroidLit(roid) ||
        !frame.isVisible(roid.position.x, roid.position.y, roid.r)
      ) {
        continue;
      }
      const heat = this.birthHeat(roid, nowMs);
      if (heat < 0) {
        // A fragment stays inside the burst until its parent shatters.
        continue;
      }
      const damage =
        roid.maxHealth > 0 ? Math.min(1, Math.max(0, 1 - roid.health / roid.maxHealth)) : 0;
      this.pulses.pose(roid, nowMs, still, pose);
      const kick = asteroidLatchKick(roid.id, latchNow);
      const rockLight = FLOOR_LIGHT.rock;
      pushFloorLight(frame, roid.position.x, roid.position.y, {
        color: mineralLook(roid.material).identity,
        reach: rockLight.reach + roid.r * rockLight.reachPerRadius,
        intensity: rockLight.intensity,
        shadow: roid.r * rockLight.shadow,
      });
      const seed = hashId(roid.id);
      const struck = this.struck.get(roid.id);
      emitMineralRock(frame, {
        x: roid.position.x + kick + pose.knockX * roid.r,
        y: roid.position.y + kick * 0.35 + pose.knockY * roid.r,
        size: roid.r,
        angle: roid.angle + pose.turn,
        offsets: roid.offsets,
        seed,
        material: roid.material,
        damage,
        surge: roid.surge === true,
        nowMs,
        pose,
        heat,
        ...(struck ? { struckX: struck.x, struckY: struck.y } : {}),
      });
      if (damage > ROCK_WEAR.flakeFrom && seconds > 0) {
        this.wear(frame, roid, seed, damage, seconds);
      }
    }
    this.holdBreaks(frame, nowMs, dtMs, still);
    this.shards.emit(frame);
    this.burstChips(frame);
    this.burstContacts(frame, roids);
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
    const failing = (damage - ROCK_WEAR.vapourFrom) / (1 - ROCK_WEAR.vapourFrom);
    const look = mineralLook(roid.material).identity;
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
        icy ? VAPOUR : dustOf(look, 0.2),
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
        lifted(saturated(look), 0.3),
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
   */
  private holdBreaks(frame: SceneFrame, nowMs: number, dtMs: number, still: boolean): void {
    const hold = still || dtMs >= ROCK_BREAK.holdFrameMs ? 0 : ROCK_BREAK.holdMs;
    let kept = 0;
    for (const entry of this.breaking) {
      entry.heldFrom ??= nowMs;
      const age = nowMs - entry.heldFrom;
      const rock = entry.rock;
      if (age < hold) {
        this.breaking[kept++] = entry;
        if (frame.isVisible(rock.x, rock.y, rock.size)) {
          emitMineralRock(frame, {
            x: rock.x,
            y: rock.y,
            // The held rock tightens a little before it gives, its fissures burning.
            size: rock.size * (1 - 0.03 * (age / hold)),
            angle: rock.angle,
            offsets: entry.offsets,
            seed: rock.seed,
            material: rock.material,
            damage: Math.max(entry.damage, 0.95),
            surge: false,
            nowMs,
            heat: 0.25 + 0.3 * (age / hold),
            struckX: entry.struckX,
            struckY: entry.struckY,
          });
        }
        continue;
      }
      entry.record.burstMs = nowMs;
      if (frame.isVisible(rock.x, rock.y, rock.size * 3)) {
        this.shatter(frame, rock);
      }
    }
    this.breaking.length = kept;
  }

  /**
   * The burst: a white-hot core no wider than the rock for a frame or two,
   * 15-30 shards of its mineral, sparks, embers that linger, a tinted dust
   * cloud and a ring.
   */
  private shatter(frame: SceneFrame, rock: ShatteredRock): void {
    const identity = mineralLook(rock.material).identity;
    const bright = lifted(identity, 0.35);
    const glow = lifted(saturated(identity), 0.2);
    const r = rock.size;
    this.shards.shatter(rock, frame.time, this.lead);
    // The core: a pinpoint spark well inside the rock and a faint glow in its
    // mineral, both gone within a few frames, so even a frame held long never
    // shows a white disk over the shards.
    this.particle(
      frame,
      PARTICLE_KIND.flash,
      rock.x,
      rock.y,
      0,
      0,
      0.05,
      r * 0.45,
      r * 0.15,
      WHITE_HOT,
      0.5,
      0,
      0
    );
    this.particle(
      frame,
      PARTICLE_KIND.flash,
      rock.x,
      rock.y,
      0,
      0,
      0.12,
      r * 0.7,
      r * 0.3,
      glow,
      0.4,
      0,
      0
    );
    const sparks = Math.min(64, 26 + Math.round(r * 0.6));
    for (let i = 0; i < sparks; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 150 + 380 * this.random() ** 1.6;
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        rock.x + Math.cos(angle) * r * 0.35,
        rock.y + Math.sin(angle) * r * 0.35,
        rock.vx + Math.cos(angle) * speed,
        rock.vy + Math.sin(angle) * speed,
        0.2 + this.random() * 0.35,
        i < sparks / 4 ? 2.8 : 1.9,
        0.5,
        i % 6 === 0 ? SPARK : bright,
        1,
        3.4,
        this.spread()
      );
    }
    // Embers in the mineral's glow drift out and linger after the sparks are gone.
    const embers = Math.min(28, 10 + Math.round(r / 5));
    for (let i = 0; i < embers; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 30 + this.random() * 130;
      this.particle(
        frame,
        PARTICLE_KIND.glow,
        rock.x + Math.cos(angle) * r * 0.4,
        rock.y + Math.sin(angle) * r * 0.4,
        rock.vx * 0.6 + Math.cos(angle) * speed,
        rock.vy * 0.6 + Math.sin(angle) * speed,
        0.8 + this.random() * 0.6,
        1.8 + this.random() * 1.8,
        0.7,
        glow,
        0.95,
        2.2,
        this.spread()
      );
    }
    // Dust in the mineral's own tint, spreading, curling and settling.
    const dust = dustOf(identity, 0.4);
    const puffs = Math.min(16, 8 + Math.round(r / 10));
    for (let i = 0; i < puffs; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 20 + this.random() * 70;
      this.particle(
        frame,
        PARTICLE_KIND.smoke,
        rock.x + Math.cos(angle) * r * 0.35,
        rock.y + Math.sin(angle) * r * 0.35,
        rock.vx * 0.5 + Math.cos(angle) * speed,
        rock.vy * 0.5 + Math.sin(angle) * speed,
        0.7 + this.random() * 0.6,
        r * 0.28,
        r * 0.85,
        dust,
        0.45,
        1.6,
        this.spread()
      );
    }
    this.particle(
      frame,
      PARTICLE_KIND.ring,
      rock.x,
      rock.y,
      0,
      0,
      0.24,
      r * 0.6,
      r * 1.9,
      bright,
      0.4,
      0,
      this.lead * 0.5
    );
  }

  /** Each laser chip: a hot pinpoint, sparks off the struck face and a couple of chips of the rock. */
  private burstChips(frame: SceneFrame): void {
    for (const chip of this.chips) {
      if (!frame.isVisible(chip.x, chip.y, 30)) {
        continue;
      }
      const identity = mineralLook(chip.material).identity;
      const bright = lifted(identity, 0.3);
      for (let i = 0; i < 9; i++) {
        // Sparks fan out of the struck face, mostly along its outward normal.
        const spread = (this.random() - 0.5) * 1.7;
        const cos = Math.cos(spread);
        const sin = Math.sin(spread);
        const speed = 90 + this.random() * 200;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          chip.x,
          chip.y,
          chip.vx + (chip.nx * cos - chip.ny * sin) * speed,
          chip.vy + (chip.nx * sin + chip.ny * cos) * speed,
          0.16 + this.random() * 0.2,
          1.8,
          0.4,
          i < 3 ? SPARK : bright,
          1,
          5,
          this.spread()
        );
      }
      this.particle(frame, PARTICLE_KIND.flash, chip.x, chip.y, 0, 0, 0.07, 8, 3, SPARK, 1, 0, 0);
      this.shards.chip(
        {
          x: chip.x,
          y: chip.y,
          vx: chip.vx,
          vy: chip.vy,
          spin: 0,
          angle: 0,
          size: chip.size,
          material: chip.material,
          seed: chip.seed,
        },
        chip.nx,
        chip.ny,
        frame.time,
        this.lead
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
      const identity = mineralLook(nearestMaterial(roids, contact)).identity;
      const count = 6 + Math.round(contact.strength * 8);
      for (let i = 0; i < count; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const spread = (this.random() - 0.5) * 0.9;
        const tx = -contact.ny * side;
        const ty = contact.nx * side;
        const speed = (70 + this.random() * 160) * contact.strength;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          contact.x,
          contact.y,
          (tx + contact.nx * spread) * speed,
          (ty + contact.ny * spread) * speed,
          0.16 + this.random() * 0.22,
          1.8,
          0.4,
          i % 3 === 0 ? SPARK : lifted(identity, 0.3),
          1,
          5,
          this.spread()
        );
      }
      this.particle(
        frame,
        PARTICLE_KIND.flash,
        contact.x,
        contact.y,
        0,
        0,
        0.09,
        7 + 9 * contact.strength,
        2,
        SPARK,
        contact.strength,
        0,
        0
      );
      const dust = dustOf(identity, 0.35);
      for (let i = 0; i < 4; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const speed = 12 + this.random() * 30;
        this.particle(
          frame,
          PARTICLE_KIND.smoke,
          contact.x,
          contact.y,
          -contact.ny * side * speed,
          contact.nx * side * speed,
          0.6 + this.random() * 0.4,
          4 + 4 * contact.strength,
          12 + 10 * contact.strength,
          dust,
          0.35,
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

function shattered(roid: Roid, seed: number): ShatteredRock {
  return {
    x: roid.position.x,
    y: roid.position.y,
    vx: roid.velocity.x * GAME.FPS,
    vy: roid.velocity.y * GAME.FPS,
    spin: roid.angularVelocity * GAME.FPS,
    angle: roid.angle,
    size: roid.r,
    material: roid.material,
    seed,
  };
}

/** The mineral of the rock nearest `at`: a knock's dust and sparks take its color. */
function nearestMaterial(roids: readonly Roid[], at: Position): AsteroidMaterial | undefined {
  let best = Number.POSITIVE_INFINITY;
  let material: AsteroidMaterial | undefined;
  for (const roid of roids) {
    const gap = Math.hypot(roid.position.x - at.x, roid.position.y - at.y) - roid.r;
    if (gap < best) {
      best = gap;
      material = roid.material;
    }
  }
  return material;
}
