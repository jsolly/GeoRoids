/**
 * Fills one `SceneFrame` from live game state: the void floor (stars, contour
 * lines, the world boundary), faceted rocks, crew hulls, Earth-observation
 * hardware, loot, furnaces, spiders, shots and tow cables, plus closed-form
 * particle bursts. Both backends paint exactly this list. Work stays local: only
 * entities inside the padded view are emitted, and contour and star candidates
 * come from the existing patch-local queries.
 */

import { WORLD_BOUNDARY } from '../../../shared/boundary';
import { GAME, LASER, SHIP, WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { COURT_REFLECTORS, RICOCHET_COURT } from '../../../shared/ricochetCourt';
import { isResourceTapUtility } from '../../../shared/shipUtilities';
import { TERRAIN } from '../../../shared/terrainConfig';
import type { AsteroidMaterial, ImpactEvent, LootData, Position } from '../../../shared-types';
import { PALETTE, VISUAL } from '../../constants';
import { cameraMotionAllowed } from '../../constants/user-preferences';
import { LootField } from '../../entities/loot/LootField';
import { isProminentLoot, lootBob, lootPulse } from '../../entities/loot/lootRenderer';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import { asteroidLatchKick, canDrawAsteroid } from '../../entities/roid/roidRenderer';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import { contourSpeedStrength } from '../../entities/ship/cruiseMotion';
import { findHarpoonFieldBody } from '../../entities/ship/harpoonField';
import type { Ship } from '../../entities/ship/Ship';
import { harpoonTetherStyle } from '../../entities/ship/shipRenderer';
import { shouldDrawShipHull } from '../../entities/ship/shipUtils';
import { currentTerrainFloor } from '../../physics/terrain/terrainSession';
import { laserBoltColor } from '../../utils/colorUtils';
import { visibleContourLayers } from '../contourRenderer';
import { crewCallsigns } from '../crewCallsigns';
import { CONTOUR_LOCK_LOOK, dustStreak, FLOOR_LIGHT, floorReliefFor } from './floorLook';
import { emitFurnaces } from './furnaceScene';
import { LockedRail, type RailPoint } from './lockedRail';
import { eoMeshId, type MeshId, meshAtlas } from './meshes';
import { PARTICLE_KIND, type ParticleKind } from './particles';
import { mineralLook } from './rockMinerals';
import { type RockPose, RockPulses } from './rockPulses';
import { emitMineralRock } from './rockScene';
import { RockShards, type ShatteredRock } from './rockShards';
import { pushFloorLight, pushLine, pushMesh, type SceneFrame } from './sceneFrame';
import { CREW_LOOK, type CrewRole, hexToRgb, type Rgb } from './shading';
import { ShipScene } from './shipScene';
import { emitTerrainSpiders } from './spiderScene';
import { StreamlineTrails } from './streamlines';

interface SceneInputs {
  localPlayer: Player;
  players: readonly Player[];
  roids: readonly Roid[];
  loot: readonly LootData[];
  pickups: readonly SatellitePickup[];
  /**
   * Contour lock or capture candidate: the target level's line brightens along
   * the ship's track, at full strength on the frame the lock lands.
   */
  contourFocus: { height: number; locked: boolean } | null;
  /** Real-time milliseconds since the previous build (emission rates). */
  dtMs: number;
  /** Real-time clock in milliseconds (furnace pulses and conduit embers). */
  nowMs: number;
}

interface SceneEvents {
  /** The local ship lost health this frame (camera shake, damage pulse). */
  localDamage: number;
  /** Rocks broken this frame. */
  rockBreaks: number;
  /** Ships that began exploding this frame, and whether one of them is the local ship. */
  explosions: number;
  localExploded: boolean;
}

const BOUNDARY_COLOR = hexToRgb('#FB923C');
const CABLE_LOOK = {
  color: hexToRgb(PALETTE.LOOT),
  halfWidth: 0.75,
  glow: 3,
  alpha: 1,
  occlusion: 1,
} as const;
/** A cable that just took hold flashes thick and bright this long, then eases back. */
const CABLE_PULSE_MS = 220;
const HOOK_LOOK = {
  color: hexToRgb(PALETTE.LASER_LOCAL),
  halfWidth: 3.5,
  glow: 5,
  alpha: 1,
  occlusion: 1,
} as const;
const TAP_BEADS = 5;
const LOOT_LOOK = { identity: hexToRgb(PALETTE.LOOT), gloss: 0.9, albedo: 0.85 } as const;
const SALVAGE_LOOK = { identity: hexToRgb(PALETTE.LASER_LOCAL), gloss: 1, albedo: 0.8 } as const;
const EO_GLOSS = 0.8;
const FIRE = hexToRgb('#FDBA74');
const DANGER = hexToRgb(PALETTE.DANGER);
const SPARK = hexToRgb('#FDE68A');
const SMOKE = hexToRgb('#3B3F4F');
/** Sparks thrown off a ridden rail burn teal-white at the core; the lip's dust is pale rock. */
const RAIL_CORE: Rgb = [0.9, 1.35, 1.3];
const RAIL_DUST: Rgb = [0.34, 0.44, 0.52];
/** Furnace flame particles per tongue per second. */
const FLAME_RATE = 34;
const LASER_TRAIL = 16;
const BOUNDARY_SEGMENTS = 256;
const COURT_COLOR = hexToRgb(WIRE_PALETTE.REMOTE);
const COURT_FIELD = {
  color: COURT_COLOR,
  halfWidth: 7,
  glow: 0,
  alpha: 0.09,
  occlusion: 0,
} as const;
const COURT_BEAM = {
  color: COURT_COLOR,
  halfWidth: 0.75,
  glow: 4,
  alpha: 0.75,
  occlusion: 0,
} as const;
const COURT_EMITTER = {
  color: COURT_COLOR,
  halfWidth: 3,
  glow: 5,
  alpha: 0.8,
  occlusion: 0,
} as const;
const BLAST_RING = { color: DANGER, halfWidth: 1.2, glow: 6, alpha: 0.95, occlusion: 0 } as const;
const BLAST_SEGMENTS = 40;
const COURT_DASH = 10;
const COURT_GAP = 5;

/**
 * A shot-apart rock: it is held frozen and white-hot for `holdMs` (a visual
 * hit-stop, motion allowed), then bursts. Fragments the server spawned from it
 * stay hidden through the hold and are born hot, cooling over `bornMs`. A rock
 * created within `matchMs` of a break and touching it is one of its fragments.
 */
const ROCK_BREAK = { holdMs: 50, bornMs: 260, matchMs: 250, forgetMs: 600 } as const;
/** Damaged rocks shed flakes above `flakeFrom` damage and vapour above `vapourFrom`, per second at full damage. */
const ROCK_WEAR = { flakeFrom: 0.35, flakeRate: 9, vapourFrom: 0.62, vapourRate: 7 } as const;
const WHITE_HOT: Rgb = [1.7, 1.65, 1.55];
const VAPOUR: Rgb = [0.62, 0.72, 0.8];
const MAX_CONTACT_SPARKS = 24;

/** Shards of at least this mass are dense metal and carry a core diamond. */
const DENSE_SHARD_MASS = 0.5;

/** A break shard in its rock's mineral: the identity color, polished like a gem. */
function shardLook(mineral: AsteroidMaterial): { identity: Rgb; gloss: number; albedo: number } {
  const look = mineralLook(mineral);
  return { identity: look.identity, gloss: Math.max(0.9, look.gloss), albedo: 0.9 };
}

function lootMesh(drop: LootData): MeshId {
  const kind = drop.kind;
  if (kind === 'shard') {
    return Number.isFinite(drop.mass) && drop.mass >= DENSE_SHARD_MASS
      ? 'loot-gem-dense'
      : 'loot-gem';
  }
  if (kind === 'tap') {
    return 'loot-canister';
  }
  if (kind === 'silk') {
    return 'loot-silk';
  }
  return 'loot-crate';
}

/** A loot blast's danger ring, at effect height so it reads over every body. */
function emitDangerRing(frame: SceneFrame, x: number, y: number, radius: number): void {
  if (!frame.isVisible(x, y, radius + 8)) {
    return;
  }
  const step = (Math.PI * 2) / BLAST_SEGMENTS;
  for (let i = 0; i < BLAST_SEGMENTS; i++) {
    const a = i * step;
    const b = a + step;
    pushLine(
      frame,
      'air',
      x + Math.cos(a) * radius,
      y + Math.sin(a) * radius,
      x + Math.cos(b) * radius,
      y + Math.sin(b) * radius,
      BLAST_RING
    );
  }
}

/** How much of their full reach the ship light pools get in this frame's view. */
function shipPoolShare(frame: SceneFrame): number {
  const view = frame.view;
  const shortSide = Math.min(view.width, view.height) / Math.max(view.zoom, 1e-6);
  return Math.min(1, Math.max(FLOOR_LIGHT.minPoolShare, shortSide / FLOOR_LIGHT.poolView));
}

function hashId(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  return (hash >>> 0) % 65521;
}

/** Live state the builder remembers between frames to notice new events. */
export class SceneBuilder {
  private readonly lastHealth = new Map<string, number>();
  private readonly exploding = new Set<string>();
  private readonly seenExploding = new Set<string>();
  /** Shots whose impact burst already spawned: each hit bursts once, on the frame it lands. */
  private readonly burstShots = new WeakSet<object>();
  private readonly pendingBreaks: {
    x: number;
    y: number;
    radius: number;
    material: AsteroidMaterial | undefined;
    furnace: boolean;
    /** The broken rock's drift in px per second, which its sparks, smoke and ring carry on. */
    vx: number;
    vy: number;
  }[] = [];
  /** Shot-apart rocks frozen white-hot through the break's hold, then thrown apart. */
  private readonly breaking: (ShatteredRock & {
    startedMs: number;
    offsets: readonly number[];
    damage: number;
  })[] = [];
  /** Recent breaks, to tell a fragment the server spawned from a rock entering view. */
  private readonly recentBreaks: { x: number; y: number; radius: number; startedMs: number }[] = [];
  /** Rocks created in the last moments: whether each is a fragment, and when it appears. */
  private readonly born = new Map<string, { createdMs: number; appearMs: number | null }>();
  /** Rock-on-rock contacts this frame: a spark spray and a pop of light where they met. */
  private readonly pendingContacts: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    strength: number;
  }[] = [];
  private readonly shards = new RockShards(() => this.random());
  /** Breaks queued since the last build: the frame that draws them shakes the camera. */
  private queuedBreaks = 0;
  /** Laser chips this frame: a few mineral sparks off the struck face. */
  private readonly pendingChips: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    material: AsteroidMaterial | undefined;
  }[] = [];
  private readonly rockPulses = new RockPulses();
  private readonly rockPose: RockPose = {
    flash: 0,
    turn: 0,
    squash: 0,
    punch: 0,
    hitX: 1,
    hitY: 0,
  };
  private flameCarry = 0;
  private readonly streamlines = new StreamlineTrails();
  /** Where the camera was last frame, for the star dust's speed streak. */
  private readonly lastCamera = { seen: false, x: 0, y: 0 };
  /** The lock the floor last showed: a new lock pulses, a released one fades. */
  private readonly lockMemory = {
    locked: false,
    /** When this ride began: hopping between levels keeps it going. */
    ridingSince: Number.NEGATIVE_INFINITY,
    level: 0,
    engagedAt: Number.NEGATIVE_INFINITY,
    releasedAt: Number.NEGATIVE_INFINITY,
  };
  private readonly lockedRail = new LockedRail();
  private readonly railPoint: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  private grindCarry = 0;
  private readonly shipScene = new ShipScene();
  private readonly randomSource = (): number => this.random();
  private seed = 1;
  private readonly events: SceneEvents = {
    localDamage: 0,
    rockBreaks: 0,
    explosions: 0,
    localExploded: false,
  };

  /**
   * A rock left the belt in front of the player. Fed to a furnace, it bursts in
   * danger-red at once; shot apart, it is held white-hot through the break's
   * hold and then shatters into shards of its mineral. `motion` is the
   * break's own report of the rock's drift (px per tick) and spin (rad per
   * tick), which the shards, sparks and smoke carry on.
   */
  queueRockBreak(
    roid: Pick<
      Roid,
      'id' | 'position' | 'r' | 'material' | 'angle' | 'offsets' | 'health' | 'maxHealth'
    >,
    motion: { velocity: Position; spin: number },
    furnace: boolean,
    nowMs: number
  ): void {
    this.queuedBreaks += 1;
    if (furnace) {
      if (this.pendingBreaks.length < 64) {
        this.pendingBreaks.push({
          x: roid.position.x,
          y: roid.position.y,
          radius: roid.r,
          material: roid.material,
          furnace,
          vx: motion.velocity.x * GAME.FPS,
          vy: motion.velocity.y * GAME.FPS,
        });
      }
      return;
    }
    if (this.breaking.length >= 32) {
      return;
    }
    this.breaking.push({
      x: roid.position.x,
      y: roid.position.y,
      vx: motion.velocity.x * GAME.FPS,
      vy: motion.velocity.y * GAME.FPS,
      spin: motion.spin * GAME.FPS,
      angle: roid.angle,
      size: roid.r,
      material: roid.material,
      seed: hashId(roid.id),
      startedMs: nowMs,
      offsets: roid.offsets,
      damage: roid.maxHealth > 0 ? Math.min(1, Math.max(0, 1 - roid.health / roid.maxHealth)) : 0,
    });
    if (this.recentBreaks.length >= 32) {
      this.recentBreaks.shift();
    }
    this.recentBreaks.push({
      x: roid.position.x,
      y: roid.position.y,
      radius: roid.r,
      startedMs: nowMs,
    });
  }

  /** A rock entered the belt; if it is a fragment of a fresh break, it is born from the burst. */
  noteRockCreated(roid: Pick<Roid, 'id'>, nowMs: number): void {
    if (this.born.size < 256) {
      this.born.set(roid.id, { createdMs: nowMs, appearMs: null });
    }
  }

  /**
   * A laser chipped a durable rock at world point `at`: the struck facets
   * flash, the rock wobbles, and a few sparks fly off the face.
   */
  queueRockHit(
    roid: Pick<Roid, 'id' | 'position' | 'angle' | 'r' | 'material'>,
    at: Position,
    nowMs: number
  ): void {
    this.rockPulses.strike(roid, at, nowMs);
    if (this.pendingChips.length < 32) {
      const dx = at.x - roid.position.x;
      const dy = at.y - roid.position.y;
      const length = Math.hypot(dx, dy) || 1;
      this.pendingChips.push({
        x: roid.position.x + (dx / length) * roid.r,
        y: roid.position.y + (dy / length) * roid.r,
        nx: dx / length,
        ny: dy / length,
        material: roid.material,
      });
    }
  }

  /**
   * Physical contacts near this pilot: the rocks they touched flash a little
   * and wobble, and where two rocks knock together sparks spray along the
   * contact.
   */
  queueRockImpacts(impacts: readonly ImpactEvent[]): void {
    this.rockPulses.noteImpacts(impacts);
    for (const impact of impacts) {
      if (this.pendingContacts.length >= MAX_CONTACT_SPARKS) {
        break;
      }
      if (impact.kinds[0] !== 'rock' || impact.kinds[1] !== 'rock') {
        continue;
      }
      this.pendingContacts.push({
        x: impact.position.x,
        y: impact.position.y,
        nx: impact.normal.x,
        ny: impact.normal.y,
        strength: Math.min(1, Math.max(0.3, impact.speed / 0.9)),
      });
    }
  }

  reset(): void {
    this.rockPulses.clear();
    this.pendingChips.length = 0;
    this.pendingContacts.length = 0;
    this.breaking.length = 0;
    this.recentBreaks.length = 0;
    this.born.clear();
    this.shards.clear();
    this.queuedBreaks = 0;
    this.lastHealth.clear();
    this.exploding.clear();
    this.seenExploding.clear();
    this.pendingBreaks.length = 0;
    this.flameCarry = 0;
    this.streamlines.clear();
    this.lastCamera.seen = false;
    this.grindCarry = 0;
    this.lockMemory.locked = false;
    this.lockMemory.engagedAt = Number.NEGATIVE_INFINITY;
    this.lockMemory.releasedAt = Number.NEGATIVE_INFINITY;
    this.shipScene.reset();
  }

  build(frame: SceneFrame, inputs: SceneInputs): SceneEvents {
    const events = this.events;
    events.localDamage = 0;
    events.rockBreaks = this.queuedBreaks;
    this.queuedBreaks = 0;
    events.explosions = 0;
    events.localExploded = false;
    const local = inputs.localPlayer.ship;
    this.floor(frame, local, inputs.contourFocus, inputs.dtMs);
    this.wakes(frame, inputs);
    this.rocks(frame, inputs.roids, inputs.nowMs, inputs.dtMs);
    this.court(frame);
    this.flameCarry += (inputs.dtMs / 1000) * FLAME_RATE;
    const flames = Math.floor(this.flameCarry);
    this.flameCarry -= flames;
    emitFurnaces(frame, inputs.nowMs, flames, this.randomSource);
    emitTerrainSpiders(frame);
    this.loot(frame, inputs.loot, inputs.nowMs);
    this.pickups(frame, inputs.pickups);
    this.ships(frame, inputs);
    this.shots(frame, inputs.players);
    this.bursts(frame);
    return events;
  }

  private floor(
    frame: SceneFrame,
    ship: SceneInputs['localPlayer']['ship'],
    focus: SceneInputs['contourFocus'],
    dtMs: number
  ): void {
    const camera = this.lastCamera;
    if (camera.seen) {
      dustStreak(
        frame.view.centerX - camera.x,
        frame.view.centerY - camera.y,
        dtMs / 1000,
        frame.dustStreak
      );
    } else {
      frame.dustStreak[0] = 0;
      frame.dustStreak[1] = 0;
    }
    camera.seen = true;
    camera.x = frame.view.centerX;
    camera.y = frame.view.centerY;
    const view = frame.view;
    const viewport = { width: view.width / view.zoom, height: view.height / view.zoom };
    const viewCenter = { x: view.centerX, y: view.centerY };
    frame.contours = visibleContourLayers(viewCenter, viewport, 1);
    const terrain = currentTerrainFloor();
    frame.floor = terrain ? floorReliefFor(terrain.heights) : null;
    this.lockFocus(frame, ship, focus, dtMs / 1000);
    this.boundary(frame);
  }

  /**
   * Light the ridden rail around the ship. A lock is at full strength on the frame it lands
   * and sends a pulse out along the rail both ways (a hop to another level pulses again), and
   * its light runs farther ahead as the ride goes on; a capture in reach breathes softly; a
   * released lock fades.
   */
  private lockFocus(
    frame: SceneFrame,
    ship: SceneInputs['localPlayer']['ship'],
    focus: SceneInputs['contourFocus'],
    seconds: number
  ): void {
    const look = CONTOUR_LOCK_LOOK;
    const memory = this.lockMemory;
    const time = frame.time;
    const out = frame.contourFocus;
    const { x, y } = ship.position;
    const level = focus === null ? null : Math.round(focus.height / TERRAIN.CONTOUR_INTERVAL);
    const landed =
      focus?.locked === true && level !== null && !(memory.locked && memory.level === level);
    if (focus?.locked && level !== null) {
      if (!memory.locked) {
        memory.ridingSince = time;
      }
      if (landed) {
        memory.engagedAt = time;
      }
      memory.locked = true;
      memory.level = level;
    } else if (memory.locked) {
      memory.locked = false;
      memory.releasedAt = time;
      const { releaseSeconds, releaseRing } = look.burst;
      const crew = CREW_LOOK.local.identity;
      const size = [ship.r * 1.4, ship.r * releaseRing] as const;
      this.particle(frame, PARTICLE_KIND.ring, x, y, 0, 0, releaseSeconds, ...size, crew, 0.55, 0);
    }
    const released = (time - memory.releasedAt) / look.releaseSeconds;
    const fading = !memory.locked && released >= 0 && released < 1 ? (1 - released) ** 2 : 0;
    const ridden = (time - memory.ridingSince) / look.rideSeconds;
    const ride = memory.locked ? Math.min(1, Math.max(0, ridden)) : 0;
    let strength = 0;
    if (memory.locked) {
      strength = 1;
      out.level = memory.level;
    } else if (level !== null) {
      const breath = Math.sin(time * Math.PI * 2 * look.candidateHz);
      strength = look.candidate + look.candidateSwing * breath;
      if (level === memory.level) {
        strength = Math.max(strength, fading);
      }
      out.level = level;
    } else if (fading > 0) {
      strength = fading;
      out.level = memory.level;
    }
    const pulse = (time - memory.engagedAt) / look.pulseSeconds;
    const pulsing = pulse >= 0 && pulse < 1 && out.level === memory.level;
    const rail = this.lockedRail;
    if ((strength <= 0 && !pulsing) || !rail.locate(frame.contours, out.level, x, y)) {
      return;
    }
    out.strength = strength;
    out.rail = rail.rail;
    out.along = rail.along;
    out.loop = rail.loop;
    const course = ship.velocity.x * rail.tangent.tx + ship.velocity.y * rail.tangent.ty;
    const nose = Math.cos(ship.angle) * rail.tangent.tx - Math.sin(ship.angle) * rail.tangent.ty;
    out.way = (Math.abs(course) > 0.1 ? course : nose) < 0 ? -1 : 1;
    out.ahead = look.ahead + look.rideAhead * ride * (2 - ride);
    out.behind = look.behind;
    const crew = CREW_LOOK.local.identity;
    out.color[0] = crew[0];
    out.color[1] = crew[1];
    out.color[2] = crew[2];
    if (pulsing) {
      out.pulseReach = look.pulseReach * (1 - (1 - pulse) ** 2);
      out.pulseStrength = look.pulseGain * (1 - pulse);
      for (const way of [-1, 1]) {
        if (rail.pointAt(way * out.pulseReach, this.railPoint)) {
          pushFloorLight(frame, this.railPoint.x, this.railPoint.y, {
            color: crew,
            reach: look.pulseLight.reach,
            intensity: look.pulseLight.intensity * (1 - pulse),
          });
        }
      }
    }
    if (landed) {
      this.lockSparks(frame, ship.position);
    }
    if (memory.locked) {
      this.grindRail(frame, ship, out.way, seconds);
    }
  }

  /** The lock's hit under the hull: sparks thrown both ways along the rail, beneath every body. */
  private lockSparks(frame: SceneFrame, { x, y }: Position): void {
    const look = CONTOUR_LOCK_LOOK.burst;
    const crew = CREW_LOOK.local.identity;
    const { tx, ty } = this.lockedRail.tangent;
    for (let i = 0; i < look.sparks; i++) {
      const way = i % 2 === 0 ? 1 : -1;
      const sideways = (this.random() - 0.5) * 0.5;
      const speed = look.sparkSpeed * (0.5 + this.random() * 0.7);
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        x,
        y,
        (tx * way - ty * sideways) * speed,
        (ty * way + tx * sideways) * speed,
        0.22 + this.random() * 0.2,
        1.9,
        0.4,
        i < 4 ? RAIL_CORE : crew,
        1,
        5
      );
    }
  }

  /**
   * On a tight bend the ride grinds the terrace lip: sparks and a little rock dust fly off the
   * outer side of the rail, more of them the tighter the bend and the faster the ship.
   */
  private grindRail(
    frame: SceneFrame,
    ship: SceneInputs['localPlayer']['ship'],
    way: number,
    seconds: number
  ): void {
    const look = CONTOUR_LOCK_LOOK.grind;
    const rail = this.lockedRail;
    const point = this.railPoint;
    if (!rail.pointAt(-look.span, point)) {
      return;
    }
    const { tx, ty } = point;
    if (!rail.pointAt(look.span, point)) {
      return;
    }
    const turn = Math.atan2(tx * point.ty - ty * point.tx, tx * point.tx + ty * point.ty);
    const curve = Math.abs(turn) / (2 * look.span);
    const tight = (curve - 1 / look.from) / (1 / look.full - 1 / look.from);
    const pace = Math.min(1, Math.hypot(ship.velocity.x, ship.velocity.y) / SHIP.MAX_VELOCITY);
    const share = Math.min(1, Math.max(0, tight)) * pace;
    this.grindCarry = share > 0 ? this.grindCarry + share * look.rate * seconds : 0;
    const { tangent } = rail;
    // The outer side of the bend: away from the way the rail turns.
    const outX = Math.sign(turn) * tangent.ty;
    const outY = -Math.sign(turn) * tangent.tx;
    while (this.grindCarry >= 1) {
      this.grindCarry -= 1;
      const dust = this.random() < 0.3;
      const speed = look.speed * (dust ? 0.3 : 0.6 + this.random() * 0.8);
      const lean = 0.35 + this.random() * 0.5;
      const back = -way * (0.35 + this.random() * 0.5);
      const slip = (this.random() - 0.5) * look.span;
      this.particle(
        frame,
        dust ? PARTICLE_KIND.smoke : PARTICLE_KIND.spark,
        tangent.x + tangent.tx * slip,
        tangent.y + tangent.ty * slip,
        (outX * lean + tangent.tx * back) * speed,
        (outY * lean + tangent.ty * back) * speed,
        dust ? 0.5 + this.random() * 0.3 : 0.22 + this.random() * 0.22,
        dust ? 2.5 : 1.5,
        dust ? 11 : 0.4,
        dust ? RAIL_DUST : this.random() < 0.4 ? RAIL_CORE : CREW_LOOK.local.identity,
        dust ? 0.16 : 0.95,
        dust ? 2.4 : 3.2
      );
    }
  }

  /** Every pilot riding the contour current trails streamline wakes in its crew color. */
  private wakes(frame: SceneFrame, inputs: SceneInputs): void {
    const localId = inputs.localPlayer.id;
    const time = frame.time;
    for (const player of inputs.players) {
      const ship = player.ship;
      const isLocal = player.id === localId;
      const riding =
        ship.exploding || !shouldDrawShipHull(ship)
          ? 0
          : isLocal && ship.contourLock !== null
            ? 1
            : contourSpeedStrength(ship);
      this.streamlines.record(
        player.id,
        time,
        riding,
        ship.position.x,
        ship.position.y,
        ship.r,
        (isLocal ? CREW_LOOK.local : CREW_LOOK.teammate).identity
      );
    }
    this.streamlines.emit(frame);
  }

  private boundary(frame: SceneFrame): void {
    const { cx, cy, radius } = WORLD_BOUNDARY;
    const view = frame.view;
    const reach = Math.hypot(view.width, view.height) / (2 * view.zoom) + 20;
    const distance = Math.hypot(view.centerX - cx, view.centerY - cy);
    if (Math.abs(distance - radius) > reach) {
      return;
    }
    const look = { color: BOUNDARY_COLOR, halfWidth: 2.2, glow: 14, alpha: 0.9, occlusion: 1 };
    const step = (Math.PI * 2) / BOUNDARY_SEGMENTS;
    for (let i = 0; i < BOUNDARY_SEGMENTS; i++) {
      const a = i * step;
      const ax = cx + Math.cos(a) * radius;
      const ay = cy + Math.sin(a) * radius;
      const bx = cx + Math.cos(a + step) * radius;
      const by = cy + Math.sin(a + step) * radius;
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      if (frame.isVisible(mx, my, radius * step)) {
        pushLine(frame, 'floor', ax, ay, bx, by, look);
      }
    }
  }

  /** The ricochet court's reflector panels: a faint field, a dashed beam and hollow emitters. */
  private court(frame: SceneFrame): void {
    const { center, radius } = RICOCHET_COURT;
    if (!frame.isVisible(center.x, center.y, radius + 40)) {
      return;
    }
    for (const { start, end } of COURT_REFLECTORS) {
      pushLine(frame, 'floor', start.x, start.y, end.x, end.y, COURT_FIELD);
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      const ux = length > 0 ? (end.x - start.x) / length : 0;
      const uy = length > 0 ? (end.y - start.y) / length : 0;
      for (let along = 0; along < length; along += COURT_DASH + COURT_GAP) {
        const to = Math.min(length, along + COURT_DASH);
        pushLine(
          frame,
          'floor',
          start.x + ux * along,
          start.y + uy * along,
          start.x + ux * to,
          start.y + uy * to,
          COURT_BEAM
        );
      }
      pushLine(frame, 'floor', start.x, start.y, start.x, start.y, COURT_EMITTER);
      pushLine(frame, 'floor', end.x, end.y, end.x, end.y, COURT_EMITTER);
    }
  }

  private rocks(frame: SceneFrame, roids: readonly Roid[], nowMs: number, dtMs: number): void {
    const now = performance.now();
    this.rockPulses.beginFrame(roids, nowMs);
    this.forgetBirths(nowMs);
    const pose = this.rockPose;
    let still: boolean | undefined;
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
        // A fragment stays inside the burst until the break's hold ends.
        continue;
      }
      const damage =
        roid.maxHealth > 0 ? Math.min(1, Math.max(0, 1 - roid.health / roid.maxHealth)) : 0;
      still ??= !cameraMotionAllowed();
      this.rockPulses.pose(roid, nowMs, still, pose);
      const kick = asteroidLatchKick(roid.id, now);
      const rockLight = FLOOR_LIGHT.rock;
      pushFloorLight(frame, roid.position.x, roid.position.y, {
        color: mineralLook(roid.material).identity,
        reach: rockLight.reach + roid.r * rockLight.reachPerRadius,
        intensity: rockLight.intensity,
        shadow: roid.r * rockLight.shadow,
      });
      const seed = hashId(roid.id);
      emitMineralRock(frame, {
        x: roid.position.x + kick,
        y: roid.position.y + kick * 0.35,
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
      });
      if (damage > ROCK_WEAR.flakeFrom && seconds > 0) {
        this.wear(frame, roid, seed, damage, seconds);
      }
    }
    this.holdBreaks(frame, nowMs);
    this.shards.emit(frame);
  }

  /**
   * A failing rock sheds: flakes chip off its rim, and past `vapourFrom` it
   * smokes (ice steams pale).
   */
  private wear(frame: SceneFrame, roid: Roid, seed: number, damage: number, seconds: number): void {
    const flakeChance =
      ((damage - ROCK_WEAR.flakeFrom) / (1 - ROCK_WEAR.flakeFrom)) * ROCK_WEAR.flakeRate * seconds;
    const rock: ShatteredRock = {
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
    if (this.random() < flakeChance) {
      this.shards.flake(rock, frame.time);
    }
    if (damage <= ROCK_WEAR.vapourFrom) {
      return;
    }
    const vapourChance =
      ((damage - ROCK_WEAR.vapourFrom) / (1 - ROCK_WEAR.vapourFrom)) *
      ROCK_WEAR.vapourRate *
      seconds;
    if (this.random() < vapourChance) {
      const angle = this.random() * Math.PI * 2;
      const at = roid.r * (0.3 + 0.5 * this.random());
      const icy = roid.material === 'ice';
      const look = mineralLook(roid.material).identity;
      const color: Rgb = icy
        ? VAPOUR
        : [
            SMOKE[0] * 0.7 + look[0] * 0.15,
            SMOKE[1] * 0.7 + look[1] * 0.15,
            SMOKE[2] * 0.7 + look[2] * 0.15,
          ];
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
        color,
        icy ? 0.32 : 0.42,
        1.2
      );
    }
  }

  /** Born-hot heat of a rock this frame: 0 for an ordinary rock, -1 while a fragment waits in the burst. */
  private birthHeat(roid: Roid, nowMs: number): number {
    const birth = this.born.get(roid.id);
    if (!birth) {
      return 0;
    }
    if (birth.appearMs === null) {
      const parent = this.recentBreaks.find(
        (rock) =>
          Math.abs(rock.startedMs - birth.createdMs) <= ROCK_BREAK.matchMs &&
          Math.hypot(rock.x - roid.position.x, rock.y - roid.position.y) <= rock.radius + roid.r
      );
      if (parent === undefined) {
        this.born.delete(roid.id);
        return 0;
      }
      birth.appearMs = parent.startedMs + ROCK_BREAK.holdMs;
    }
    const age = nowMs - birth.appearMs;
    if (age < 0) {
      return -1;
    }
    if (age >= ROCK_BREAK.bornMs) {
      this.born.delete(roid.id);
      return 0;
    }
    return 0.85 * (1 - age / ROCK_BREAK.bornMs) ** 2;
  }

  private forgetBirths(nowMs: number): void {
    for (const [id, birth] of this.born) {
      if (nowMs - birth.createdMs > ROCK_BREAK.forgetMs) {
        this.born.delete(id);
      }
    }
    while (
      this.recentBreaks.length > 0 &&
      nowMs - (this.recentBreaks[0]?.startedMs ?? nowMs) > ROCK_BREAK.forgetMs
    ) {
      this.recentBreaks.shift();
    }
  }

  /**
   * Each shot-apart rock is held where it broke, frozen and white-hot, for the
   * break's hold; then it shatters: a white core flash, a burst of sparks in
   * its mineral, a dust puff, a shockwave and its shards.
   */
  private holdBreaks(frame: SceneFrame, nowMs: number): void {
    let kept = 0;
    for (const rock of this.breaking) {
      const age = nowMs - rock.startedMs;
      if (age < ROCK_BREAK.holdMs) {
        this.breaking[kept++] = rock;
        if (frame.isVisible(rock.x, rock.y, rock.size)) {
          emitMineralRock(frame, {
            x: rock.x,
            y: rock.y,
            // The held rock tightens a little before it gives.
            size: rock.size * (1 - 0.03 * (age / ROCK_BREAK.holdMs)),
            angle: rock.angle,
            offsets: rock.offsets,
            seed: rock.seed,
            material: rock.material,
            damage: Math.max(rock.damage, 0.9),
            surge: false,
            nowMs,
            heat: 0.35 + 0.4 * (age / ROCK_BREAK.holdMs),
          });
        }
        continue;
      }
      if (frame.isVisible(rock.x, rock.y, rock.size * 3)) {
        this.shatter(frame, rock);
      }
    }
    this.breaking.length = kept;
  }

  private shatter(frame: SceneFrame, rock: ShatteredRock): void {
    const look = mineralLook(rock.material);
    const identity = look.identity;
    const bright: Rgb = [
      identity[0] + (1 - identity[0]) * 0.35,
      identity[1] + (1 - identity[1]) * 0.35,
      identity[2] + (1 - identity[2]) * 0.35,
    ];
    const r = rock.size;
    this.shards.shatter(rock, frame.time);
    // A one-frame white core flash, then the mineral's own light.
    this.particle(
      frame,
      PARTICLE_KIND.flash,
      rock.x,
      rock.y,
      0,
      0,
      0.05,
      r * 2.2,
      r * 1.6,
      WHITE_HOT,
      1,
      0
    );
    this.particle(
      frame,
      PARTICLE_KIND.flash,
      rock.x,
      rock.y,
      0,
      0,
      0.2,
      r * 1.5,
      r * 0.5,
      bright,
      1,
      0
    );
    const sparks = Math.min(56, 22 + Math.round(r * 0.5));
    for (let i = 0; i < sparks; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 140 + this.random() * 300;
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        rock.x + Math.cos(angle) * r * 0.3,
        rock.y + Math.sin(angle) * r * 0.3,
        rock.vx + Math.cos(angle) * speed,
        rock.vy + Math.sin(angle) * speed,
        0.22 + this.random() * 0.4,
        i < sparks / 4 ? 2.6 : 1.8,
        0.5,
        i % 5 === 0 ? SPARK : bright,
        1,
        3.4
      );
    }
    for (let i = 0; i < 8; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 40 + this.random() * 90;
      this.particle(
        frame,
        PARTICLE_KIND.glow,
        rock.x,
        rock.y,
        rock.vx + Math.cos(angle) * speed,
        rock.vy + Math.sin(angle) * speed,
        0.5 + this.random() * 0.4,
        r * 0.12 + 2,
        1,
        bright,
        0.9,
        2.2
      );
    }
    // Dust in the mineral's own tint, spreading and settling.
    const dust: Rgb = [
      SMOKE[0] * 0.5 + identity[0] * 0.35,
      SMOKE[1] * 0.5 + identity[1] * 0.35,
      SMOKE[2] * 0.5 + identity[2] * 0.35,
    ];
    for (let i = 0; i < 10; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 20 + this.random() * 60;
      this.particle(
        frame,
        PARTICLE_KIND.smoke,
        rock.x + Math.cos(angle) * r * 0.3,
        rock.y + Math.sin(angle) * r * 0.3,
        rock.vx * 0.5 + Math.cos(angle) * speed,
        rock.vy * 0.5 + Math.sin(angle) * speed,
        0.7 + this.random() * 0.6,
        r * 0.35,
        r * 1.05,
        dust,
        0.5,
        1.6
      );
    }
    this.particle(
      frame,
      PARTICLE_KIND.ring,
      rock.x,
      rock.y,
      0,
      0,
      0.32,
      r * 0.7,
      r * 2.6,
      bright,
      1,
      0
    );
  }

  private loot(frame: SceneFrame, loot: readonly LootData[], nowMs: number): void {
    const atlas = meshAtlas().entries;
    const blast = LootField.getInstance().getBlast();
    if (blast && Number.isFinite(blast.radius) && blast.radius > 0) {
      emitDangerRing(frame, blast.position.x, blast.position.y, blast.radius);
    }
    // Only rare pickups float; ordinary drops never read the motion preferences.
    let still: boolean | undefined;
    for (const drop of loot) {
      if (!Number.isFinite(drop.radius) || drop.radius <= 0) {
        continue;
      }
      if (!frame.isVisible(drop.position.x, drop.position.y, drop.radius + 8)) {
        continue;
      }
      const prominent = isProminentLoot(drop);
      let y = drop.position.y;
      let glow = 0.6;
      if (prominent) {
        still ??= !cameraMotionAllowed();
        y += lootBob(drop, nowMs, still);
        glow = lootPulse(nowMs, still);
      }
      // A break's shard and points keep its rock's mineral, so the payoff reads as ice, gold, rubble or crystal.
      const look =
        prominent || drop.salvage
          ? SALVAGE_LOOK
          : drop.mineral
            ? shardLook(drop.mineral)
            : LOOT_LOOK;
      const spin = frame.time * (prominent ? 0.6 : 1.1) + hashId(drop.id) * 0.01;
      pushMesh(frame, atlas[lootMesh(drop)], drop.position.x, y, drop.radius, spin, {
        ...look,
        glow,
        lift: 0.35,
      });
    }
  }

  private pickups(frame: SceneFrame, pickups: readonly SatellitePickup[]): void {
    const atlas = meshAtlas().entries;
    for (const pickup of pickups) {
      if ((pickup.state !== 'loose' && pickup.state !== 'orbiting') || pickup.health <= 0) {
        continue;
      }
      if (!frame.isVisible(pickup.position.x, pickup.position.y, pickup.radius)) {
        continue;
      }
      pushMesh(
        frame,
        atlas[eoMeshId(pickup.typeId)],
        pickup.position.x,
        pickup.position.y,
        pickup.radius,
        -pickup.angle,
        {
          identity: hexToRgb(pickup.color || '#CBD5E1'),
          gloss: EO_GLOSS,
          albedo: 0.78,
          alpha: pickup.state === 'orbiting' ? 0.9 : 1,
          lift: 0.45,
        }
      );
    }
  }

  private ships(frame: SceneFrame, inputs: SceneInputs): void {
    const localId = inputs.localPlayer.id;
    this.seenExploding.clear();
    this.shipScene.beginFrame();
    // Only a deploying hull reads the motion preferences.
    let still: boolean | undefined;
    const isStill = (): boolean => {
      still ??= !cameraMotionAllowed();
      return still;
    };
    for (const player of inputs.players) {
      const ship = player.ship;
      const isLocal = player.id === localId;
      const crew: CrewRole = isLocal
        ? 'local'
        : player.botRole === 'worker'
          ? 'worker'
          : 'teammate';
      const previous = this.lastHealth.get(player.id);
      this.lastHealth.set(player.id, ship.health);
      if (isLocal && previous !== undefined && ship.health < previous) {
        this.events.localDamage += previous - ship.health;
      }
      if (ship.exploding) {
        this.seenExploding.add(player.id);
        if (!this.exploding.has(player.id)) {
          this.exploding.add(player.id);
          this.events.explosions += 1;
          this.events.localExploded ||= isLocal;
          this.explode(frame, ship, crew);
        }
        continue;
      }
      if (!shouldDrawShipHull(ship) || (ship.blinkCount > 0 && !ship.blinkOn)) {
        continue;
      }
      if (!frame.isVisible(ship.position.x, ship.position.y, ship.r * 3)) {
        continue;
      }
      // Every hull lights the floor around it in its crew color and sits in a contact shadow.
      const pool = isLocal ? FLOOR_LIGHT.localShip : FLOOR_LIGHT.crewShip;
      pushFloorLight(frame, ship.position.x, ship.position.y, {
        color: CREW_LOOK[crew].identity,
        reach: pool.reach * shipPoolShare(frame),
        intensity: pool.intensity,
        shadow: ship.r * pool.shadow,
      });
      this.shipScene.emitHull(
        frame,
        { id: player.id, ship, crew, callsign: crewCallsigns.rgbOf(player.id) },
        inputs.dtMs,
        inputs.nowMs,
        isStill
      );
    }
    this.shipScene.endFrame();
    for (const player of inputs.players) {
      this.cable(frame, player.ship, inputs.nowMs);
    }
    for (const id of this.exploding) {
      if (!this.seenExploding.has(id)) {
        this.exploding.delete(id);
      }
    }
  }

  /**
   * A latched Hauler's cream tow cable, amber hook tip and, for a resource tap,
   * beads riding the line home. A cable that just took hold flashes thick and
   * bright (`towEvent` attach). Drawn even while the hull explodes or blinks.
   */
  private cable(frame: SceneFrame, ship: Ship, nowMs: number): void {
    if (ship.kitId !== 'hauler' || ship.harpoonTargetId === null) {
      return;
    }
    const target = findHarpoonFieldBody(ship.harpoonTargetId);
    const latch = target?.position ?? ship.harpoonLatchPos;
    if (!latch) {
      return;
    }
    // Remember the last authoritative latch so a stale id still paints its cable.
    ship.harpoonLatchPos = { x: latch.x, y: latch.y };
    const style = harpoonTetherStyle();
    const { x, y } = ship.position;
    const pulse = Math.max(0, 1 - (nowMs - ship.cablePulseAt) / CABLE_PULSE_MS);
    pushLine(frame, 'air', x, y, latch.x, latch.y, {
      ...CABLE_LOOK,
      halfWidth: (style.lineWidth / 2) * (1 + pulse * 1.5),
      glow: CABLE_LOOK.glow * (1 + pulse * 3),
    });
    pushLine(frame, 'air', latch.x, latch.y, latch.x, latch.y, {
      ...HOOK_LOOK,
      halfWidth: style.tipRadius,
    });
    if (isResourceTapUtility(ship)) {
      const cycle = (nowMs / 1000) % 1;
      for (let i = 0; i < TAP_BEADS; i++) {
        const u = (cycle + i / TAP_BEADS) % 1;
        const bead = i === TAP_BEADS - 1 ? HOOK_LOOK : CABLE_LOOK;
        const bx = latch.x + (x - latch.x) * u;
        const by = latch.y + (y - latch.y) * u;
        pushLine(frame, 'air', bx, by, bx, by, { ...bead, halfWidth: 1.35 });
      }
    }
  }

  private shots(frame: SceneFrame, players: readonly Player[]): void {
    const base = PALETTE.LASER_LOCAL;
    const look = {
      color: [0, 0, 0] as Rgb,
      halfWidth: LASER.HIT_RADIUS * 0.5,
      glow: 9,
      alpha: 1,
      occlusion: 1,
    };
    for (const player of players) {
      for (const laser of player.ship.lasers) {
        const { x, y } = laser.position;
        if (!frame.isVisible(x, y, LASER_TRAIL + 20)) {
          continue;
        }
        const rgb = hexToRgb(laserBoltColor(base, laser.bounceCount));
        look.color[0] = rgb[0];
        look.color[1] = rgb[1];
        look.color[2] = rgb[2];
        if (laser.explodeTime > 0) {
          const t = 1 - laser.explodeTime / Math.ceil(LASER.EXPLODE_DURATION * GAME.FPS);
          if (!this.burstShots.has(laser)) {
            this.burstShots.add(laser);
            this.impact(frame, x, y, rgb);
          }
          look.alpha = 1 - t;
          pushLine(frame, 'air', x, y, x, y, look);
          look.alpha = 1;
          continue;
        }
        const speed = Math.hypot(laser.velocity.x, laser.velocity.y) || 1;
        const tail = LASER_TRAIL * (laser.energy ?? 1);
        pushLine(
          frame,
          'air',
          x - (laser.velocity.x / speed) * tail,
          y - (laser.velocity.y / speed) * tail,
          x,
          y,
          look
        );
      }
    }
  }

  private bursts(frame: SceneFrame): void {
    for (const chip of this.pendingChips) {
      const color = mineralLook(chip.material).identity;
      for (let i = 0; i < 7; i++) {
        // Chips fan out of the struck face, mostly along its outward normal.
        const spread = (this.random() - 0.5) * 1.9;
        const cos = Math.cos(spread);
        const sin = Math.sin(spread);
        const speed = 70 + this.random() * 150;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          chip.x,
          chip.y,
          (chip.nx * cos - chip.ny * sin) * speed,
          (chip.nx * sin + chip.ny * cos) * speed,
          0.18 + this.random() * 0.18,
          1.7,
          0.4,
          i < 2 ? SPARK : color,
          1,
          5
        );
      }
      this.particle(frame, PARTICLE_KIND.flash, chip.x, chip.y, 0, 0, 0.09, 9, 3, SPARK, 1, 0);
    }
    this.pendingChips.length = 0;
    for (const contact of this.pendingContacts) {
      if (!frame.isVisible(contact.x, contact.y, 20)) {
        continue;
      }
      // Sparks squeeze out sideways along the contact, a pop of light where the rocks met.
      const count = 4 + Math.round(contact.strength * 6);
      for (let i = 0; i < count; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const spread = (this.random() - 0.5) * 0.9;
        const tx = -contact.ny * side;
        const ty = contact.nx * side;
        const speed = (60 + this.random() * 140) * contact.strength;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          contact.x,
          contact.y,
          (tx + contact.nx * spread) * speed,
          (ty + contact.ny * spread) * speed,
          0.16 + this.random() * 0.2,
          1.6,
          0.4,
          SPARK,
          1,
          5
        );
      }
      this.particle(
        frame,
        PARTICLE_KIND.flash,
        contact.x,
        contact.y,
        0,
        0,
        0.08,
        6 + 8 * contact.strength,
        2,
        SPARK,
        contact.strength,
        0
      );
    }
    this.pendingContacts.length = 0;
    // A furnace swallows a rock in danger-red with a smoke poof.
    for (const rock of this.pendingBreaks) {
      const count = Math.min(48, 14 + Math.round(rock.radius * 0.6));
      for (let i = 0; i < count; i++) {
        const angle = this.random() * Math.PI * 2;
        const speed = 40 + this.random() * 160;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          rock.x,
          rock.y,
          rock.vx + Math.cos(angle) * speed,
          rock.vy + Math.sin(angle) * speed,
          0.45 + this.random() * 0.4,
          2.2,
          0.6,
          DANGER,
          1,
          3.2
        );
      }
      for (let i = 0; i < 14; i++) {
        const angle = this.random() * Math.PI * 2;
        const speed = 10 + this.random() * 40;
        // Smoke drifts upward on screen as it spreads.
        this.particle(
          frame,
          PARTICLE_KIND.smoke,
          rock.x,
          rock.y,
          rock.vx + Math.cos(angle) * speed,
          rock.vy + Math.sin(angle) * speed - 30,
          0.9 + this.random() * 0.5,
          rock.radius * 0.35,
          rock.radius * 0.9,
          SMOKE,
          0.55,
          1.4
        );
      }
    }
    this.pendingBreaks.length = 0;
  }

  private explode(frame: SceneFrame, ship: Ship, crew: CrewRole): void {
    const { x, y } = ship.position;
    const identity = CREW_LOOK[crew].identity;
    for (let i = 0; i < 46; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 60 + this.random() * 220;
      this.particle(
        frame,
        i % 3 === 0 ? PARTICLE_KIND.spark : PARTICLE_KIND.fire,
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.5 + this.random() * 0.6,
        ship.r * 0.5,
        ship.r * 0.08,
        i % 3 === 0 ? identity : FIRE,
        1,
        2.8
      );
    }
    for (let i = 0; i < 10; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 12 + this.random() * 30;
      this.particle(
        frame,
        PARTICLE_KIND.smoke,
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        1.2 + this.random() * 0.6,
        ship.r * 0.6,
        ship.r * 1.6,
        SMOKE,
        0.6,
        1.2
      );
    }
    this.particle(
      frame,
      PARTICLE_KIND.ring,
      x,
      y,
      0,
      0,
      0.55,
      ship.r,
      ship.r * 4.2,
      identity,
      0.9,
      0
    );
    this.particle(
      frame,
      PARTICLE_KIND.flash,
      x,
      y,
      0,
      0,
      0.2,
      ship.r * 2.6,
      ship.r * 0.6,
      SPARK,
      1,
      0
    );
  }

  private impact(frame: SceneFrame, x: number, y: number, color: Readonly<Rgb>): void {
    for (let i = 0; i < 6; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = 50 + this.random() * 90;
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.22,
        1.6,
        0.4,
        color,
        1,
        4
      );
    }
    this.particle(
      frame,
      PARTICLE_KIND.ring,
      x,
      y,
      0,
      0,
      0.25,
      3,
      VISUAL.LASER_EXPLODE_RADIUS * 1.6,
      color,
      0.9,
      0
    );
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
    drag: number
  ): void {
    frame.particles.spawn({
      x,
      y,
      vx,
      vy,
      t0: frame.time,
      life,
      size0,
      size1,
      r: color[0],
      g: color[1],
      b: color[2],
      a: alpha,
      kind,
      drag,
      seed: (this.seed & 0xffff) / 65536,
    });
  }

  /** Deterministic xorshift so effect layouts never depend on Math.random. */
  private random(): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0 || 1;
    return this.seed / 4294967296;
  }
}
