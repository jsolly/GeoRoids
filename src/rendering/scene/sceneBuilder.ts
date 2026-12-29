/**
 * Fills one `SceneFrame` from live game state: the void floor (stars, contour
 * lines, the world boundary), faceted rocks, crew hulls, Earth-observation
 * hardware, loot, furnaces, spiders, shots and tow cables, plus closed-form
 * particle bursts. Both backends paint exactly this list. Work stays local: only
 * entities inside the padded view are emitted, and contour and star candidates
 * come from the existing patch-local queries.
 */

import { WORLD_BOUNDARY } from '../../../shared/boundary';
import { laserDamagesShips } from '../../../shared/combat';
import { GAME, LASER, SHIP, WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { canHopContour, contourLockSpeed, contourRailVelocity } from '../../../shared/contourLock';
import { cargoCapacity } from '../../../shared/economy';
import { loadoutCruise } from '../../../shared/loadoutStats';
import { METEOR } from '../../../shared/meteors';
import { rockTakesRam } from '../../../shared/physics/shipContact';
import { COURT_REFLECTORS, RICOCHET_COURT } from '../../../shared/ricochetCourt';
import { isResourceTapUtility } from '../../../shared/shipUtilities';
import { TERRAIN } from '../../../shared/terrainConfig';
import { SPIDER } from '../../../shared/terrainSpider';
import type {
  AsteroidMaterial,
  ImpactEvent,
  LootData,
  Position,
  Velocity,
} from '../../../shared-types';
import { PALETTE } from '../../constants';
import { rockBreakHoldMs } from '../../constants/rock-break';
import { cameraMotionAllowed } from '../../constants/user-preferences';
import type { Laser } from '../../entities/laser/Laser';
import { LootField } from '../../entities/loot/LootField';
import { isProminentLoot, lootBob, lootPulse } from '../../entities/loot/lootRenderer';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import { contourSpeedStrength } from '../../entities/ship/cruiseMotion';
import { findHarpoonFieldBody } from '../../entities/ship/harpoonField';
import type { Ship } from '../../entities/ship/Ship';
import { harpoonTetherStyle } from '../../entities/ship/shipRenderer';
import { shouldDrawShipHull } from '../../entities/ship/shipUtils';
import type { FallingMeteor } from '../../network/meteorField';
import { getWorldRemains, worldFurnaces } from '../../network/worldExploration';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { currentTerrainFloor } from '../../physics/terrain/terrainSession';
import { blowBearing } from '../blowBearing';
import type { CollisionThreat } from '../collisionCourse';
import { visibleContourLayers } from '../contourRenderer';
import { crewCallsigns } from '../crewCallsigns';
import { BOLT_LENGTH, pushBolt } from './bolts';
import {
  bodyShade,
  CONTOUR_LOCK_LOOK,
  crewFloorColor,
  FLOOR_LIGHT,
  floorReliefFor,
  idleRun,
  localFloorColor,
  sheenDrift,
  whipReach,
} from './floorLook';
import {
  emitBow,
  emitHopGuide,
  emitRailPool,
  FloorCrossings,
  FloorStrikes,
  RIDE_LIGHT,
  RideSurge,
} from './floorSurge';
import { emitFurnaces } from './furnaceScene';
import { HEADLIGHT, writeHeadlight } from './headlights';
import { LockedRail, type RailPoint } from './lockedRail';
import { eoMeshId, type MeshId, meshAtlas } from './meshes';
import { MeteorScene } from './meteorScene';
import { PARTICLE_KIND, type ParticleKind } from './particles';
import { RailStreaks } from './railStreaks';
import { emitBendHeat, emitComets, emitFling, type Fling } from './rideLight';
import { hashId, rollTurn } from './rockBodies';
import { RockEffects, SMOKE, SPARK } from './rockEffects';
import { rockForms } from './rockForms';
import { mineralLook, rockMineralId } from './rockMinerals';
import {
  pushBurstLight,
  pushFloorLight,
  pushLine,
  pushMesh,
  pushRibbonSegment,
  pushRock,
  type RibbonKnot,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { CREW_LOOK, type CrewRole, hexToRgb, type Rgb } from './shading';
import { ShipScene } from './shipScene';
import { emitTerrainSpiders } from './spiderScene';
import { StreamlineTrails } from './streamlines';

export interface SceneInputs {
  localPlayer: Player;
  players: readonly Player[];
  roids: readonly Roid[];
  loot: readonly LootData[];
  pickups: readonly SatellitePickup[];
  meteors: readonly FallingMeteor[];
  /** What is on course to hit the local ship, soonest first. */
  threats: readonly CollisionThreat[];
  /**
   * The line the ship rides (at full strength on the frame the lock lands), the one a press would
   * catch now, or the nearest one it is still too far from (`near`): the closer, the brighter.
   */
  contourFocus: { height: number; hold: 'locked' | 'catch' | 'near' } | null;
  /** Real-time milliseconds since the previous build (emission rates). */
  dtMs: number;
  /** Real-time clock in milliseconds (furnace pulses and conduit embers). */
  nowMs: number;
  /**
   * The title launch's own hull is still flying the pilot in over this world: play draws the
   * local ship's floor light and shadow but not its hull until the launch lands on it.
   */
  launchingLocal: boolean;
}

interface SceneEvents {
  /** The local ship lost health this frame (camera shake, damage pulse). */
  localDamage: number;
  /** Rocks broken this frame. */
  rockBreaks: number;
  /** How hard this frame's rock bursts push the view (CSS pixels, 0 for none), and which way. */
  burstKick: Readonly<{ amplitude: number; x: number; y: number }>;
  /** Ships that began exploding this frame, and whether one of them is the local ship. */
  explosions: number;
  localExploded: boolean;
  /** The title launch set the pilot down this frame. */
  landed: boolean;
}

/** The title launch's touchdown: dust off the floor, and how much harder every hearth burns, for how long. */
const LANDING = { dust: 34, flare: 3, flareSeconds: 1.1, hearthReach: 900 } as const;

/** World units beyond the screen's edge at which a pilot's hull is asked for: seconds of flight. */
const HULL_AHEAD = 1500;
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
/** What a furnace throws up as it takes a rock: the reward's gold, never the danger red. */
const SWALLOW = hexToRgb('#FFB52E');
const DANGER = hexToRgb(PALETTE.DANGER);
/** The streaks of a rail let go: ice, as the light the ride held. */
const FLING_LIGHT: Rgb = [0.42, 0.82, 1];
/** Sparks thrown off a ridden rail burn teal-white at the core; the lip's dust is pale rock. */
const RAIL_CORE: Rgb = [0.9, 1.35, 1.3];
const RAIL_DUST: Rgb = [0.34, 0.44, 0.52];
/** Bodies that knock together ring the ground in pale light, in full from this closing speed (px per tick). */
const KNOCK_LIGHT: Rgb = [0.8, 0.9, 1];
const KNOCK_FULL_SPEED = 1.8;
/** A softer touch than this share of it rings nothing. */
const KNOCK_LEAST = 0.2;
/** Furnace flame particles per tongue per second. */
const FLAME_RATE = 34;
const BOUNDARY_SEGMENTS = 256;
const COURT_COLOR = hexToRgb(WIRE_PALETTE.REMOTE);
/** The light a court panel's blade throws along the ground beside it, and how it is drawn. */
const COURT_GLOW = {
  color: COURT_COLOR,
  halfWidth: 1.5,
  glow: 16,
  alpha: 0.22,
  occlusion: 0,
} as const;
const COURT_PANEL = {
  identity: COURT_COLOR,
  gloss: 0.7,
  albedo: 0.5,
  glow: 0.9,
  lift: 0.03,
  // Ships fly through every panel, over it.
  depthBias: -60,
} as const;
const BLAST_RING = { color: FIRE, halfWidth: 1.2, glow: 6, alpha: 0.9, occlusion: 0 };
const BLAST_SEGMENTS = 40;

/** Shards of at least this mass are dense metal and carry a core diamond. */
const DENSE_SHARD_MASS = 0.5;

/**
 * A break's payoff is a splinter of its rock, cut and lit like the rock it came
 * from, burning in its seams over a pool of its own light.
 */
const NUGGET = { damage: 0.55, heat: 0.22, halo: 0.75, haloReach: 2.6 } as const;

function emitNugget(
  frame: SceneFrame,
  mineral: AsteroidMaterial,
  drop: LootData,
  spin: number
): void {
  const { x, y } = drop.position;
  const look = mineralLook(mineral);
  const id = rockMineralId(mineral);
  const seed = hashId(drop.id);
  pushLine(frame, 'floor', x, y, x, y, {
    color: look.veinColor,
    halfWidth: 0,
    glow: drop.radius * NUGGET.haloReach,
    alpha: NUGGET.halo,
    occlusion: 0,
  });
  pushRock(frame, x, y, drop.radius, rollTurn(seed, spin), {
    form: rockForms.shard(id, seed),
    mineral: id,
    seed,
    glow: 0.5 + look.core * 0.5,
    lift: 0.35,
    damage: NUGGET.damage,
    heat: NUGGET.heat,
  });
}

/** Core light of loot that is not a rock's. */
const LOOT_GLOW = 0.6;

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

/**
 * A shot drop's shock front, racing out to the reach that shoves rocks and thinning as it goes, at
 * effect height so it reads over every body. It hurts nobody, so it burns ember, never danger red.
 */
function emitBlastFront(frame: SceneFrame, x: number, y: number, reach: number, age: number): void {
  if (!frame.isVisible(x, y, reach + 8)) {
    return;
  }
  const left = 1 - age;
  const radius = reach * (1 - 0.75 * left ** 3);
  BLAST_RING.halfWidth = 0.4 + 2 * left;
  BLAST_RING.alpha = 0.9 * left;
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

/** The share of its light a partner's ride throws, so the pilot's own rail always leads. */
const PARTNER_RIDE_LIGHT = 0.6;
const partnerLight: Rgb = [0, 0, 0];
const flightVelocity: Velocity = { x: 0, y: 0 };

/** How far off screen (world units) a partner's ride still lights the floor in view. */
const PARTNER_RIDE_REACH = 900;

/** The color a pilot lights the floor in: their callsign's, or the crew role's for an AI worker. */
function pilotColor(player: Player, isLocal: boolean): Readonly<Rgb> {
  if (isLocal) {
    return CREW_LOOK.local.identity;
  }
  const crew = player.botRole === 'worker' ? CREW_LOOK.worker : CREW_LOOK.teammate;
  return crewCallsigns.rgbOf(player.id) ?? crew.identity;
}

/**
 * Looking down the rail for rocks (world units): how far, how finely, the share of the hull's
 * radius that must clear, how much farther on the rock's own edge (a share of its radius) is looked
 * for, and the beat of the warning light on the ground there (radians per second).
 */
const RAIL_BLOCK = {
  ahead: 900,
  step: 14,
  hull: 0.8,
  onward: 140,
  edge: 0.85,
  beat: 9,
} as const;

/**
 * With a rock closer than `from` (world units along the rail), the way off onto a neighbouring line
 * lights up, brighter as the rock nears: the hop is flown ahead in `steps` of `stride`, and has to
 * stay clear for `least` of them.
 */
const HOP_AHEAD = { from: 420, full: 160, stride: 14, steps: 24, least: 14 } as const;

/** The jaws of a refused lock: how long they show, their radii in hull radii, and their arcs. */
const REFUSAL = {
  ms: 420,
  open: 2.3,
  shut: 1.45,
  arc: 0.62,
  pieces: 10,
  halfWidth: 7,
  heat: 0.45,
} as const;

/**
 * The flash where a lock strikes: how long, how far it lights the floor and the hull and how
 * brightly, and the size of its white-hot spot on the line itself (world units).
 */
const LOCK_STRIKE = {
  seconds: 0.1,
  reach: 150,
  spot: 24,
  floor: 3,
  body: 3,
  color: [0.86, 1.1, 1.2] as Rgb,
} as const;

/**
 * Letting go answers the lock at up to `share` of its flash, and a flare leaves the nose: a spear of light
 * this wide that springs `reach` world units out ahead in `seconds` and is drawn after its own tip.
 */
const LET_GO = {
  share: 1,
  seconds: 0.36,
  reach: 190,
  halfWidth: 9,
  heat: 0.85,
  alpha: 0.95,
  knots: 6,
} as const;
const flareKnots: [RibbonKnot, RibbonKnot] = [ribbonKnot(), ribbonKnot()];
const jawKnots: [RibbonKnot, RibbonKnot] = [ribbonKnot(), ribbonKnot()];

/**
 * A refused lock's own line burns in the danger color over this long: it catches at once, goes out
 * for a moment `out` of the way through and dies, at most this lit.
 */
const REFUSED_LINE = { ms: 480, lit: 1, out: 0.34, gap: 0.12 } as const;

/** A lock that turns a hull's course farther than this (radians) starts its wake afresh. */
const LOCK_SNAP = 0.2;

function turnBetween(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
}

/** 0..1: how close a hull is to a rail's top speed. */
function ridePace(ship: Ship): number {
  const top = contourLockSpeed(SHIP.MAX_VELOCITY);
  return Math.min(1, Math.hypot(ship.velocity.x, ship.velocity.y) / top);
}

/** 0..1 how far `ship` lies over the pilot's own: 1 while their hulls touch, 0 a hull's width clear. */
function crowding(ship: Ship, own: Ship): number {
  if (!shouldDrawShipHull(own)) {
    return 0;
  }
  const apart = Math.hypot(ship.position.x - own.position.x, ship.position.y - own.position.y);
  const touching = ship.r + own.r;
  return Math.max(0, Math.min(1, 2 - apart / touching));
}

/** Live state the builder remembers between frames to notice new events. */
export class SceneBuilder {
  private readonly lastHealth = new Map<string, number>();
  private readonly exploding = new Set<string>();
  private readonly seenExploding = new Set<string>();
  /** The crew in drawing priority, rebuilt each frame. */
  private readonly hullOrder: Player[] = [];
  /** Shots whose impact burst already spawned: each hit bursts once, on the frame it lands. */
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
  /** Rock hits, knocks, wear, breaks and shards. */
  private readonly bolts: Laser[] = [];
  private readonly rockEffects = new RockEffects(() => this.random());
  /** The loot blast already drawn bursting. */
  private burstBlast: ReturnType<LootField['getBlast']> = null;
  /** Breaks queued since the last build: the frame that draws them shakes the camera. */
  private queuedBreaks = 0;
  private readonly meteorScene = new MeteorScene(() => this.random());
  private flameCarry = 0;
  private readonly streamlines = new StreamlineTrails();
  private readonly streaks = new RailStreaks();
  /** Each pilot's course last frame and whether they were on a rail: a lock turns a hull at once. */
  private readonly courses = new Map<string, { course: number; locked: boolean }>();
  /** Where the camera was last frame, for the star dust's speed streak. */
  /** The local pilot's hold on the contours: a new lock pulses, a released or broken one fades. */
  private ride = new RideSurge();
  /** Every partner's, by pilot. */
  private readonly partnerRides = new Map<string, RideSurge>();
  private readonly partnerRail = new LockedRail();
  private readonly fling: Fling = {
    x: 0,
    y: 0,
    ux: 1,
    uy: 0,
    at: Number.NEGATIVE_INFINITY,
    power: 0,
  };
  private readonly lockedRail = new LockedRail();
  private readonly railPoint: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  private grindCarry = 0;
  /** Rocks close enough to stand on the rail ahead, rebuilt each frame. */
  private readonly nearRocks: Roid[] = [];
  /** Blows running out through the floor: chips, knocks, breaks and lost hulls. */
  private readonly strikes = new FloorStrikes();
  /** Contours ringing where a hull flew across them. */
  private readonly crossings = new FloorCrossings();
  /** The title launch was flying the pilot in last frame, and when (scene time) it set them down. */
  private launching = false;
  private landedAt = Number.NEGATIVE_INFINITY;
  /** Motion is off (the setting or the system's request): the floor glows but never moves. */
  private still = false;
  private readonly shipScene = new ShipScene();
  private readonly randomSource = (): number => this.random();
  private seed = 1;
  private readonly events: SceneEvents = {
    localDamage: 0,
    rockBreaks: 0,
    burstKick: this.rockEffects.burstKick,
    explosions: 0,
    localExploded: false,
    landed: false,
  };

  /**
   * A rock left the belt in front of the player. Fed to a furnace, it goes up
   * in golden flame at once; shot apart, it is held white-hot through the break's
   * hold and then shatters into shards of its mineral. `motion` is the
   * break's own report of the rock's drift (px per tick) and spin (rad per
   * tick), which the shards, sparks and smoke carry on.
   */
  queueRockBreak(
    roid: Pick<
      Roid,
      | 'id'
      | 'position'
      | 'r'
      | 'material'
      | 'angle'
      | 'offsets'
      | 'phenomenon'
      | 'health'
      | 'maxHealth'
    >,
    motion: { velocity: Position; spin: number },
    furnace: boolean,
    nowMs: number
  ): void {
    this.queuedBreaks += 1;
    // The deep color of the mineral's own light: its pale identity would wash the ground white.
    const color = furnace ? SWALLOW : mineralLook(roid.material).veinColor;
    const holdSeconds = furnace ? 0 : rockBreakHoldMs(0) / 1000;
    this.strikes.add('break', roid.position, roid.r, 1, color, { wait: holdSeconds });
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
    this.rockEffects.queueBreak(roid, motion, nowMs);
  }

  /** A rock entered the belt; if it is a fragment of a fresh break, it is born from the burst. */
  noteRockCreated(roid: Pick<Roid, 'id'>, nowMs: number): void {
    this.rockEffects.noteCreated(roid, nowMs);
  }

  /**
   * A laser chipped a durable rock at world point `at`: the struck facet
   * flashes on the next frame, the rock wobbles, and sparks and chips fly off the face.
   */
  queueRockHit(roid: Parameters<RockEffects['queueHit']>[0], at: Position, nowMs: number): void {
    this.strikes.add('hit', at, 0, 1, mineralLook(roid.material).identity);
    this.rockEffects.queueHit(roid, at, nowMs);
  }

  /**
   * Physical contacts near this pilot: the rocks they touched flash a little
   * and wobble, and where two rocks knock together sparks and dust spray out.
   */
  queueRockImpacts(impacts: readonly ImpactEvent[]): void {
    for (const { position, speed } of impacts) {
      const strength = Math.min(1, speed / KNOCK_FULL_SPEED);
      if (strength >= KNOCK_LEAST) {
        this.strikes.add('knock', position, 0, strength, KNOCK_LIGHT);
      }
    }
    this.rockEffects.queueImpacts(impacts);
    this.meteorScene.queueImpacts(impacts);
  }

  reset(): void {
    this.rockEffects.reset();
    this.meteorScene.reset();
    this.queuedBreaks = 0;
    this.lastHealth.clear();
    this.exploding.clear();
    this.seenExploding.clear();
    this.pendingBreaks.length = 0;
    this.flameCarry = 0;
    this.streamlines.clear();
    this.grindCarry = 0;
    this.ride = new RideSurge();
    this.partnerRides.clear();
    this.strikes.clear();
    this.launching = false;
    this.landedAt = Number.NEGATIVE_INFINITY;
    this.crossings.clear();
    this.courses.clear();
    this.shipScene.reset();
  }

  build(frame: SceneFrame, inputs: SceneInputs): SceneEvents {
    const events = this.events;
    events.localDamage = 0;
    events.rockBreaks = this.queuedBreaks;
    this.queuedBreaks = 0;
    events.explosions = 0;
    events.localExploded = false;
    this.still = !cameraMotionAllowed();
    const local = inputs.localPlayer.ship;
    this.floor(frame, inputs);
    this.partnerLocks(frame, inputs);
    this.headlights(frame, inputs);
    this.wakes(frame, inputs);
    events.landed = this.launching && !inputs.launchingLocal && !this.still;
    this.launching = inputs.launchingLocal;
    if (events.landed) {
      this.touchDown(frame, local);
    }
    this.strikes.emit(frame, this.still);
    this.meteorScene.courses(frame, inputs.meteors, inputs.threats, local);
    this.bolts.length = 0;
    for (const player of inputs.players) {
      this.bolts.push(...player.ship.lasers);
    }
    this.rockEffects.draw(frame, inputs.roids, this.bolts, inputs.nowMs, inputs.dtMs);
    this.court(frame);
    const greeting = Math.max(0, 1 - (frame.time - this.landedAt) / LANDING.flareSeconds);
    this.flameCarry += (inputs.dtMs / 1000) * FLAME_RATE * (1 + LANDING.flare * greeting);
    const flames = Math.floor(this.flameCarry);
    this.flameCarry -= flames;
    emitFurnaces(frame, inputs.nowMs, flames, this.randomSource);
    emitTerrainSpiders(frame);
    this.loot(frame, inputs.loot, inputs.nowMs);
    this.pickups(frame, inputs.pickups);
    frame.openCrewRoom();
    this.ships(frame, inputs);
    this.lockRefusal(frame, local, inputs.nowMs);
    this.meteorScene.bodies(frame, inputs.meteors, inputs.dtMs);
    this.meteorScene.burst(frame);
    this.shots(frame, inputs.players);
    this.bursts(frame);
    this.rockEffects.shineLights(frame, inputs.nowMs);
    return events;
  }

  private floor(frame: SceneFrame, inputs: SceneInputs): void {
    const view = frame.view;
    const viewport = { width: view.width / view.zoom, height: view.height / view.zoom };
    const viewCenter = { x: view.centerX, y: view.centerY };
    frame.contours = visibleContourLayers(viewCenter, viewport, 1);
    sheenDrift(this.still ? 0 : frame.time, frame.sheenDrift);
    frame.idleRun = idleRun(this.still ? 0 : frame.time);
    const terrain = currentTerrainFloor();
    frame.floor = terrain ? floorReliefFor(terrain.heights) : null;
    this.lockFocus(frame, inputs);
    this.boundary(frame);
  }

  /**
   * Light the ridden rail around the ship. A lock is at full strength on the frame it lands
   * and sends a pulse out along the rail both ways (a hop to another level pulses again), and
   * its light runs farther ahead as the ride goes on. The line a press would catch breathes softly,
   * brightest where the hull would meet it, and one out of reach only shows which it is; a press
   * refused burns that line once in red. A released lock fades. Where a rock stands in the way, the
   * rail turns red and breaks.
   */
  private lockFocus(
    frame: SceneFrame,
    { localPlayer, contourFocus: focus, roids, threats, dtMs, nowMs }: SceneInputs
  ): void {
    const { ship } = localPlayer;
    const look = CONTOUR_LOCK_LOOK;
    const ride = this.ride;
    const time = frame.time;
    const out = frame.contourFocus;
    const { x, y } = ship.position;
    const level = focus === null ? null : Math.round(focus.height / TERRAIN.CONTOUR_INTERVAL);
    const step = ride.note(time, focus?.hold === 'locked' ? level : null, ship.contourLockBroke);
    const ended = (time - ride.endedAt) / (ride.broke ? look.breakSeconds : look.releaseSeconds);
    // A broken rail stutters as it dies; one let go fades smoothly.
    const stutter = ride.broke && !this.still ? 0.55 + 0.45 * Math.cos(ended * Math.PI * 9) : 1;
    const dying = ride.broke ? (1 - ended) ** 2 * stutter : 1 - ended;
    const fading = !ride.locked && ended >= 0 && ended < 1 ? dying : 0;
    let strength = 0;
    let refused = 0;
    // One loud line at a time: a threat hushes the floor as a ride does.
    const threat = threats.reduce((most, { urgency }) => Math.max(most, urgency), 0);
    out.hush = Math.max(ride.hush(time), look.hush.threat * threat);
    out.dark = this.still ? 0 : ride.dark(time);
    out.darkShare = 0;
    if (ride.locked) {
      strength = 1 - (1 - look.ridden) * (this.still ? 0 : ride.charge(time));
      out.level = ride.level;
    } else if (level !== null) {
      const breath = Math.sin(time * Math.PI * 2 * look.candidateHz);
      strength =
        focus?.hold === 'near' ? look.outOfReach : look.candidate + look.candidateSwing * breath;
      refused = this.refusedLight(ship, nowMs);
      strength = Math.max(strength * (refused < 0 ? 0 : 1), refused);
      if (fading > 0) {
        // The rail let go drains first; what it leaves breathes on as the next capture.
        out.darkShare = level === ride.level ? strength / Math.max(strength, fading) : 0;
        strength = level === ride.level ? Math.max(strength, fading) : fading;
        out.level = ride.level;
      } else {
        out.level = level;
      }
    } else if (fading > 0) {
      strength = fading;
      out.level = ride.level;
    }
    const pulse = (time - ride.engagedAt) / look.pulseSeconds;
    const pulsing = pulse >= 0 && pulse < 1 && out.level === ride.level;
    const rail = this.lockedRail;
    if ((strength <= 0 && !pulsing) || !rail.locate(frame.contours, out.level, x, y)) {
      return;
    }
    out.strength = strength;
    out.rail = rail.rail;
    out.along = rail.along;
    out.loop = rail.loop;
    out.length = rail.length;
    const course = ship.velocity.x * rail.tangent.tx + ship.velocity.y * rail.tangent.ty;
    const nose = Math.cos(ship.angle) * rail.tangent.tx - Math.sin(ship.angle) * rail.tangent.ty;
    out.way = (Math.abs(course) > 0.1 ? course : nose) < 0 ? -1 : 1;
    // The light starts where the hull struck the line and runs out along it from there.
    const { reach: struckReach, seconds: struckSeconds } = look.struck;
    const struck = ride.locked ? Math.max(0, 1 - (time - ride.engagedAt) / struckSeconds) ** 2 : 0;
    const ahead = look.ahead + look.rideAhead * ride.charge(time);
    out.ahead = ahead + (struckReach - ahead) * struck;
    out.behind = look.behind + (struckReach - look.behind) * struck;
    out.contact =
      out.level === ride.level && (ride.locked || fading > 0)
        ? ride.contact(time)
        : look.candidateMark * Math.min(1, strength / look.candidate);
    const crew =
      refused > 0
        ? look.block.color
        : fading > 0 && ride.broke
          ? look.block.color
          : CREW_LOOK.local.identity;
    out.color[0] = crew[0];
    out.color[1] = crew[1];
    out.color[2] = crew[2];
    if (fading <= 0 && focus?.hold !== 'near') {
      out.blocked = this.railBlock(frame, ship, roids, out.way, ride.locked);
      if (ride.locked && out.blocked > 0 && out.blocked < HOP_AHEAD.from) {
        this.hopGuide(frame, ship, out.blocked);
      }
    }
    if (!this.still && (ride.locked || out.dark > 0)) {
      const { spacing, speed, gain } = look.flow;
      out.flowAt = (time * speed) % spacing;
      out.flowStrength = gain * ride.charge(time) * ridePace(ship) * (ride.locked ? 1 : fading);
    }
    if (!pulsing && out.dark > 0) {
      // Let go: the light it held cracks off down the rail ahead.
      out.pulseReach = whipReach(ended);
      out.pulseStrength = look.whip.gain * ride.payoff * (1 - ended) ** 0.7;
      out.pulseBack = 0;
    } else if (pulsing) {
      out.pulseBack = 1;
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
    if (step.landed) {
      ride.strike(rail, this.courseBefore(localPlayer.id));
    }
    if (out.level === ride.level) {
      const pace = ridePace(ship);
      ride.emit(frame, rail, out.way, pace, RIDE_LIGHT, this.still, out.blocked);
      this.lockStrike(frame, rail.tangent, (time - ride.engagedAt) / LOCK_STRIKE.seconds);
    }
    if (step.landed) {
      this.strikes.add('lock', rail.tangent, 0, 1, RIDE_LIGHT);
      this.particle(
        frame,
        PARTICLE_KIND.flash,
        rail.tangent.x,
        rail.tangent.y,
        0,
        0,
        LOCK_STRIKE.seconds,
        LOCK_STRIKE.spot,
        LOCK_STRIKE.spot * 0.5,
        LOCK_STRIKE.color,
        1,
        0
      );
      this.lockSparks(frame, ship.position, CREW_LOOK.local.identity, 1);
    } else if (step.broke) {
      this.lockSparks(frame, ship.position, look.block.color, look.burst.breakSpeed);
    } else if (step.released) {
      this.recoil(ship, RIDE_LIGHT, ride.payoff);
      this.flingFrom(ship, time, ride.payoff);
      const { slingSpeed, sparkSpeed } = look.burst;
      this.lockSparks(
        frame,
        ship.position,
        CREW_LOOK.local.identity,
        (slingSpeed / sparkSpeed) * (0.4 + 0.6 * ride.payoff),
        out.way
      );
    }
    if (ride.locked) {
      this.grindRail(frame, ship, out.way, dtMs / 1000);
      if (!this.still) {
        const heat = (0.35 + 0.65 * ride.charge(time)) * ridePace(ship);
        emitBendHeat(frame, rail, out.way, heat, CREW_LOOK.local.identity);
        const running = Math.min(1, out.flowStrength / look.flow.gain);
        emitComets(frame, rail, out.way, out.flowAt, running, CREW_LOOK.local.identity);
      }
    } else if (!ride.broke) {
      this.releaseFlare(frame, ship, (time - ride.endedAt) / LET_GO.seconds, ride.payoff);
      if (!this.still) {
        emitFling(frame, this.fling, FLING_LIGHT);
      }
    }
  }

  /** How lit the line a press was refused is now, in the danger color: 0 none, below 0 dark between. */
  private refusedLight(ship: Ship, nowMs: number): number {
    const { ms, lit, out, gap } = REFUSED_LINE;
    const age = (nowMs - ship.lockRefusedAt) / ms;
    if (!(age >= 0 && age < 1)) {
      return 0;
    }
    if (!this.still && Math.abs(age - out) < gap / 2) {
      return -1;
    }
    return lit * (1 - age) ** 0.8;
  }

  /** A wave crosses the terraces round a hull that has let its rail go. */
  private recoil(ship: Ship, color: Readonly<Rgb>, strength: number): void {
    this.strikes.add('release', ship.position, 0, strength, color);
  }

  /** Remembers where, which way and how hard the pilot left the rail, for the streaks thrown there. */
  private flingFrom(ship: Ship, time: number, power: number): void {
    const { x, y } = ship.velocity;
    const speed = Math.hypot(x, y);
    const { fling } = this;
    fling.x = ship.position.x;
    fling.y = ship.position.y;
    fling.ux = speed > 0.1 ? x / speed : Math.cos(ship.angle);
    fling.uy = speed > 0.1 ? y / speed : -Math.sin(ship.angle);
    fling.at = time;
    fling.power = power;
  }

  /** The flare off the nose of a hull that let its rail go, `age` 0..1 of it gone, with its flash. */
  private releaseFlare(frame: SceneFrame, ship: Ship, age: number, power: number): void {
    if (!(age >= 0 && age < 1) || ship.exploding) {
      return;
    }
    const { halfWidth, heat, alpha, knots } = LET_GO;
    const share = LET_GO.share * power;
    const reach = LET_GO.reach * power;
    const ux = Math.cos(ship.angle);
    const uy = -Math.sin(ship.angle);
    const nose = { x: ship.position.x + ux * ship.r, y: ship.position.y + uy * ship.r };
    const { reach: lit, floor, body, color } = LOCK_STRIKE;
    const left = (1 - age) ** 2;
    const flash = { color, reach: lit, intensity: floor * share * left };
    pushFloorLight(frame, nose.x, nose.y, flash, true);
    pushBurstLight(frame, nose.x, nose.y, lit, body * share * left, color);
    if (this.still) {
      return;
    }
    const head = reach * (1 - (1 - age) ** 2.2);
    const tail = head * age ** 3;
    const { identity } = CREW_LOOK.local;
    let [from, to] = flareKnots;
    for (let n = 0; n < knots; n++) {
      const t = n / (knots - 1);
      const out = tail + (head - tail) * t;
      to.x = nose.x + ux * out;
      to.y = nose.y + uy * out;
      to.nx = -uy;
      to.ny = ux;
      // Fullest near the nose and drawn out to a point ahead.
      const full = Math.sin(Math.PI * t ** 0.7);
      to.halfWidth = halfWidth * (0.3 + 0.7 * full);
      to.heat = heat * (1 - age);
      to.alpha = alpha * full * (1 - age);
      to.r = identity[0];
      to.g = identity[1];
      to.b = identity[2];
      if (n > 0) {
        pushRibbonSegment(frame, from, to);
      }
      [from, to] = [to, from];
    }
  }

  /** The way (radians) a hull flew last frame, before a line it has just caught turned it. */
  private courseBefore(id: string): number {
    return this.courses.get(id)?.course ?? 0;
  }

  /** The lock's hit where the hull meets its line, `age` 0..1 of it gone: a hot flash on hull and floor. */
  private lockStrike(frame: SceneFrame, { x, y }: Position, age: number): void {
    if (!(age >= 0 && age < 1)) {
      return;
    }
    const left = (1 - age) ** 1.5;
    const { reach, floor, body, color } = LOCK_STRIKE;
    pushFloorLight(frame, x, y, { color, reach, intensity: floor * left }, true);
    pushBurstLight(frame, x, y, reach, body * left, color);
  }

  /**
   * How far along the rail a ride `way` round it would meet a rock, up to the rock's edge (0: clear as
   * far as the light runs); the ground there glows red. A ride looks where each rock will have
   * drifted to by then. A line not yet caught looks where rocks are now, so a flying fragment never
   * flashes it red.
   */
  private railBlock(
    frame: SceneFrame,
    ship: Ship,
    roids: SceneInputs['roids'],
    way: number,
    riding: boolean
  ): number {
    const { x, y } = ship.position;
    const near = this.nearRocks;
    near.length = 0;
    for (const roid of roids) {
      const reach = RAIL_BLOCK.ahead + roid.r + ship.r;
      const dx = roid.position.x - x;
      const dy = roid.position.y - y;
      if (dx * dx + dy * dy < reach * reach && roid.health > 0 && rockTakesRam(ship, roid)) {
        near.push(roid);
      }
    }
    if (near.length === 0) {
      return 0;
    }
    const speed = contourLockSpeed(loadoutCruise(ship));
    const point = this.railPoint;
    const { step, ahead } = RAIL_BLOCK;
    // The places looked at stay put on the rail as the hull moves, so the light's end does too.
    const along = this.lockedRail.along * way;
    for (let s = step - (along - Math.floor(along / step) * step); s <= ahead; s += step) {
      if (!this.lockedRail.pointAt(way * s, point)) {
        return 0;
      }
      const rock = this.rockAt(point, riding ? s / speed : 0, ship.r);
      if (rock) {
        const edge = this.rockEdge(rock, way, s);
        const beat = this.still ? 0.8 : 0.7 + 0.3 * Math.sin(frame.time * RAIL_BLOCK.beat);
        this.lockedRail.pointAt(way * edge, point);
        emitRailPool(frame, point, rock.r, (riding ? 1 : 0.5) * beat);
        return edge;
      }
    }
    return 0;
  }

  /** On along the rail from `s`, where the hull would touch it, to the rock itself as it is drawn. */
  private rockEdge(rock: Roid, way: number, s: number): number {
    const point = this.railPoint;
    const { x, y } = rock.position;
    const gap = () => Math.hypot(x - point.x, y - point.y) - rock.r * RAIL_BLOCK.edge;
    let last = gap();
    for (let on = s; on < s + RAIL_BLOCK.onward; on += RAIL_BLOCK.step) {
      if (last <= 0 || !this.lockedRail.pointAt(way * (on + RAIL_BLOCK.step), point)) {
        return on;
      }
      const next = gap();
      if (next >= last) {
        return on;
      }
      if (next <= 0) {
        return on + (RAIL_BLOCK.step * last) / (last - next);
      }
      last = next;
    }
    return s + RAIL_BLOCK.onward;
  }

  /** Lights the clearer of the two hops off a blocked rail; call right after `railBlock` found it blocked. */
  private hopGuide(frame: SceneFrame, ship: Ship, blocked: number): void {
    const lock = ship.contourLock;
    if (!lock) {
      return;
    }
    const { stride, steps, least, from, full } = HOP_AHEAD;
    const speed = contourLockSpeed(loadoutCruise(ship));
    let clearest: Position[] = [];
    for (const side of [1, -1]) {
      const next = { ...lock, height: lock.height + side * TERRAIN.CONTOUR_INTERVAL };
      if (!canHopContour(ship.position, lock, next)) {
        continue;
      }
      let at = { x: ship.position.x, y: ship.position.y };
      const path = [at];
      while (path.length <= steps) {
        const step = contourRailVelocity(at, next, stride);
        if (!step) {
          break;
        }
        at = { x: at.x + step.x, y: at.y + step.y };
        if (this.rockAt(at, (path.length * stride) / speed, ship.r)) {
          break;
        }
        path.push(at);
      }
      if (path.length > clearest.length) {
        clearest = path;
      }
    }
    if (clearest.length > least) {
      const near = Math.min(1, (from - blocked) / (from - full));
      emitHopGuide(frame, clearest, stride, near, CREW_LOOK.local.identity, this.still);
    }
  }

  /** The one of `nearRocks`, if any, that drifted on for `ticks` is in the way of a hull at `point`. */
  private rockAt(point: Readonly<Position>, ticks: number, hull: number): Roid | undefined {
    return this.nearRocks.find(({ position, velocity, r }) => {
      const dx = position.x + velocity.x * ticks - point.x;
      const dy = position.y + velocity.y * ticks - point.y;
      const reach = r + hull * RAIL_BLOCK.hull;
      return dx * dx + dy * dy < reach * reach;
    });
  }

  /**
   * A Contour Lock the ship could not take: two amber jaws close on the hull and spring open
   * again, clear of it all the while.
   */
  private lockRefusal(frame: SceneFrame, ship: Ship, nowMs: number): void {
    const age = (nowMs - ship.lockRefusedAt) / REFUSAL.ms;
    if (!(age >= 0 && age < 1) || ship.exploding) {
      return;
    }
    const { x, y } = ship.position;
    const shut = this.still ? 0.5 : Math.sin(Math.min(1, age * 2.6) * Math.PI) ** 0.8;
    const radius = ship.r * (REFUSAL.open - (REFUSAL.open - REFUSAL.shut) * shut);
    let [from, to] = jawKnots;
    for (const side of [Math.PI / 2, -Math.PI / 2]) {
      for (let n = 0; n <= REFUSAL.pieces; n++) {
        const across = (2 * n) / REFUSAL.pieces - 1;
        const angle = side - ship.angle + REFUSAL.arc * across;
        to.nx = Math.cos(angle);
        to.ny = Math.sin(angle);
        to.x = x + to.nx * radius;
        to.y = y + to.ny * radius;
        // Fullest in the middle of the jaw, and closed at both its tips.
        const full = Math.sqrt(1 - across * across);
        to.halfWidth = REFUSAL.halfWidth * (0.3 + 0.7 * full);
        to.heat = REFUSAL.heat;
        to.alpha = full * (1 - age) ** 0.7;
        [to.r, to.g, to.b] = FIRE;
        if (n > 0) {
          pushRibbonSegment(frame, from, to);
        }
        [from, to] = [to, from];
      }
    }
  }

  /** Every partner's lock lights and lifts the floor as the local pilot's does, in their callsign color. */
  private partnerLocks(frame: SceneFrame, inputs: SceneInputs): void {
    const { time } = frame;
    const rail = this.partnerRail;
    for (const player of inputs.players) {
      if (player.id === inputs.localPlayer.id) {
        continue;
      }
      const { ship } = player;
      const height = ship.exploding ? null : (ship.contourLock?.height ?? null);
      let ride = this.partnerRides.get(player.id);
      if (!ride) {
        if (height === null) {
          continue;
        }
        ride = new RideSurge();
        this.partnerRides.set(player.id, ride);
      }
      // Snapshots do not say why a partner's hold ended, so theirs only ever fades.
      const step = ride.note(
        time,
        height === null ? null : Math.round(height / TERRAIN.CONTOUR_INTERVAL),
        false
      );
      const { x, y } = ship.position;
      if (!ride.live(time)) {
        this.partnerRides.delete(player.id);
        continue;
      }
      if (
        frame.isVisible(x, y, PARTNER_RIDE_REACH) &&
        rail.locate(frame.contours, ride.level, x, y)
      ) {
        const { tx, ty } = rail.tangent;
        const way = ship.velocity.x * tx + ship.velocity.y * ty < 0 ? -1 : 1;
        const crew = pilotColor(player, false);
        for (let c = 0; c < 3; c++) {
          partnerLight[c] = (crew[c] as number) * PARTNER_RIDE_LIGHT;
        }
        if (step.landed) {
          ride.strike(rail, this.courseBefore(player.id));
          this.strikes.add('lock', rail.tangent, 0, PARTNER_RIDE_LIGHT, crew);
        } else if (step.released) {
          this.recoil(ship, crew, PARTNER_RIDE_LIGHT * ride.payoff);
        }
        ride.emit(frame, rail, way, ridePace(ship), partnerLight, this.still);
      }
    }
    for (const id of this.partnerRides.keys()) {
      if (!inputs.players.some((player) => player.id === id)) {
        this.partnerRides.delete(id);
      }
    }
  }

  /**
   * The lock's hit under the hull: sparks thrown along the rail, beneath every body, both ways or
   * (`oneWay`) only on ahead.
   */
  private lockSparks(
    frame: SceneFrame,
    { x, y }: Position,
    color: Readonly<Rgb>,
    pace: number,
    oneWay = 0
  ): void {
    const look = CONTOUR_LOCK_LOOK.burst;
    const { tx, ty } = this.lockedRail.tangent;
    for (let i = 0; i < look.sparks; i++) {
      const way = oneWay !== 0 ? oneWay : i % 2 === 0 ? 1 : -1;
      const sideways = (this.random() - 0.5) * (oneWay !== 0 ? 0.22 : 1.1);
      const speed = look.sparkSpeed * pace * (0.5 + this.random() * 0.7);
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        x,
        y,
        (tx * way - ty * sideways) * speed,
        (ty * way + tx * sideways) * speed,
        0.24 + this.random() * 0.26,
        2.8,
        0.5,
        i < 10 ? RAIL_CORE : color,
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

  /** Every flying hull lights the floor ahead of it; wrecks lying in the beam shade it. */
  private headlights(frame: SceneFrame, inputs: SceneInputs): void {
    const wrecks = getWorldRemains()
      .filter((asset) => asset.kind === 'ship-remains')
      .map((asset) => asset.position);
    const own = inputs.localPlayer.ship;
    this.headlight(frame, own, HEADLIGHT.own, wrecks);
    for (const player of inputs.players) {
      if (player.ship !== own) {
        this.headlight(frame, player.ship, HEADLIGHT.teammate, wrecks);
      }
    }
  }

  private headlight(
    frame: SceneFrame,
    ship: Ship,
    light: number,
    wrecks: readonly Position[]
  ): void {
    const { x, y } = ship.position;
    if (
      ship.exploding ||
      ship.health <= 0 ||
      ship.furnaceTransit ||
      frame.headlightCount >= HEADLIGHT.capacity ||
      !frame.isVisible(x, y, HEADLIGHT.range)
    ) {
      return;
    }
    writeHeadlight(
      frame.headlights,
      frame.headlightCount,
      { x, y, angle: ship.angle, light },
      wrecks
    );
    frame.headlightCount += 1;
  }

  /**
   * Every pilot pushes a pressure wake through the floor and plucks the contours it crosses. One
   * riding the current also leaves streamlines, and streaks on the lines beside it.
   */
  private wakes(frame: SceneFrame, inputs: SceneInputs): void {
    const localId = inputs.localPlayer.id;
    const time = frame.time;
    for (const player of inputs.players) {
      const ship = player.ship;
      const isLocal = player.id === localId;
      const riding =
        ship.exploding || !shouldDrawShipHull(ship)
          ? null
          : ship.contourLock !== null
            ? 1
            : contourSpeedStrength(ship);
      const color = pilotColor(player, isLocal);
      if (riding !== null && ship.contourLock === null) {
        const speed = Math.hypot(ship.velocity.x, ship.velocity.y) * GAME.FPS;
        const plucked = isLocal ? RIDE_LIGHT : crewFloorColor(color);
        this.crossings.note(player.id, time, ship.position, speed, plucked);
      }
      if (riding !== null) {
        flightVelocity.x = ship.velocity.x * GAME.FPS;
        flightVelocity.y = ship.velocity.y * GAME.FPS;
        if (ship.contourLock === null) {
          emitBow(frame, ship.position, flightVelocity, ship.r, color, this.still);
        }
      }
      const course = Math.atan2(ship.velocity.y, ship.velocity.x);
      const held = this.courses.get(player.id);
      const locked = ship.contourLock !== null;
      if (locked && held && !held.locked && turnBetween(held.course, course) > LOCK_SNAP) {
        this.streamlines.cut(player.id);
      }
      this.courses.set(player.id, { course, locked });
      this.streamlines.record(
        player.id,
        time,
        riding,
        ship.position.x,
        ship.position.y,
        ship.r,
        color,
        isLocal ? localFloorColor(color) : crewFloorColor(color)
      );
      if (riding !== null) {
        this.streaks.emit(
          frame,
          ship.position,
          flightVelocity,
          riding * ridePace(ship),
          this.streamlines.ridden(player.id, time),
          isLocal ? color : crewFloorColor(color)
        );
      }
    }
    for (const id of this.courses.keys()) {
      if (!inputs.players.some((player) => player.id === id)) {
        this.courses.delete(id);
      }
    }
    this.streamlines.emit(frame, this.still);
    this.crossings.emit(frame, this.still);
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

  /** The ricochet court's reflector panels: mirror walls with a lit blade, glowing on the ground. */
  private court(frame: SceneFrame): void {
    const { center, radius } = RICOCHET_COURT;
    if (!frame.isVisible(center.x, center.y, radius + 40)) {
      return;
    }
    const mesh = meshAtlas().entries['court-panel'];
    for (const { start, end } of COURT_REFLECTORS) {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      pushLine(frame, 'floor', start.x, start.y, end.x, end.y, COURT_GLOW);
      pushMesh(
        frame,
        mesh,
        (start.x + end.x) / 2,
        (start.y + end.y) / 2,
        Math.hypot(dx, dy) / 2,
        Math.atan2(dy, dx),
        COURT_PANEL
      );
    }
  }

  private loot(frame: SceneFrame, loot: readonly LootData[], nowMs: number): void {
    const atlas = meshAtlas().entries;
    const blast = LootField.getInstance().getBlast();
    if (blast && Number.isFinite(blast.radius) && blast.radius > 0) {
      emitBlastFront(frame, blast.position.x, blast.position.y, blast.radius, blast.age);
      if (blast !== this.burstBlast) {
        this.burstBlast = blast;
        this.rockEffects.burstPickup(frame, blast.position, blast.radius, blast.mineral ?? 'metal');
      }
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
      let glow = LOOT_GLOW;
      if (prominent) {
        still ??= !cameraMotionAllowed();
        y += lootBob(drop, nowMs, still);
        glow = lootPulse(nowMs, still);
      }
      const spin = frame.time * (prominent ? 0.6 : 1.1) + hashId(drop.id) * 0.01;
      if (drop.mineral && !drop.salvage && !prominent) {
        emitNugget(frame, drop.mineral, drop, spin);
        continue;
      }
      pushMesh(frame, atlas[lootMesh(drop)], drop.position.x, y, drop.radius, spin, {
        ...(prominent || drop.salvage ? SALVAGE_LOOK : LOOT_LOOK),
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
    // Only a hull that just lost health asks where the blow came from.
    const blowFrom = (ship: Ship): number =>
      blowBearing(
        ship.position,
        ship.r,
        [
          { bodies: inputs.meteors, radius: METEOR.radius },
          { bodies: getSpiderField().spiders, radius: SPIDER.HIT_RADIUS },
          { bodies: inputs.roids, radius: 0 },
        ],
        inputs.nowMs
      );
    // The local hull goes first: the earliest hull takes the first hero slot and is drawn on top.
    const order = this.hullOrder;
    order.length = 0;
    for (const player of inputs.players) {
      if (player.id === localId) {
        order.unshift(player);
      } else {
        order.push(player);
      }
    }
    for (const player of order) {
      const ship = player.ship;
      if (frame.isVisible(ship.position.x, ship.position.y, HULL_AHEAD)) {
        this.shipScene.expect(ship);
      }
      const isLocal = player.id === localId;
      const crew: CrewRole = isLocal
        ? 'local'
        : player.botRole === 'worker'
          ? 'worker'
          : 'teammate';
      const color = pilotColor(player, isLocal);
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
          this.explode(frame, ship, color);
        }
        continue;
      }
      if (!shouldDrawShipHull(ship)) {
        continue;
      }
      if (!frame.isVisible(ship.position.x, ship.position.y, ship.r * 3)) {
        continue;
      }
      // Every hull lights the floor around it in its pilot's color and presses it dark under itself.
      const pool = isLocal ? FLOOR_LIGHT.localShip : FLOOR_LIGHT.crewShip;
      const reach = pool.reach * shipPoolShare(frame);
      pushFloorLight(frame, ship.position.x, ship.position.y, {
        color: isLocal ? localFloorColor(color) : crewFloorColor(color),
        reach,
        intensity: pool.intensity,
        // A light ends at its reach, and a shade cut off there would show its edge. A ridden rail
        // lights the ground under its hull, which stands off it in a wider pocket.
        shade: bodyShade(
          pool.shade,
          Math.min(ship.r * (ship.contourLock === null ? 1 : 1.2), reach / pool.shade.perRadius)
        ),
      });
      if (isLocal && inputs.launchingLocal) {
        continue;
      }
      this.shipScene.emitHull(
        frame,
        {
          id: player.id,
          ship,
          crew,
          color,
          mark: crewCallsigns.markOf(player.id),
          yields: isLocal ? 0 : crowding(ship, inputs.localPlayer.ship),
          cargo: player.cargo / cargoCapacity(ship.kitId),
        },
        inputs.dtMs,
        inputs.nowMs,
        isStill,
        blowFrom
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
    // A bolt wears the shooter's callsign color; one that can hurt ships after a bounce turns
    // the danger color, whoever fired it. `look` is the flare it leaves where it lands.
    const look = {
      color: [0, 0, 0] as Rgb,
      halfWidth: LASER.HIT_RADIUS * 0.5,
      glow: 9,
      alpha: 1,
      occlusion: 1,
    };
    for (const player of players) {
      const own = crewCallsigns.rgbOf(player.id) ?? CREW_LOOK.teammate.identity;
      for (const laser of player.ship.lasers) {
        const { x, y } = laser.position;
        if (!frame.isVisible(x, y, BOLT_LENGTH + 20) || laser.landing !== null) {
          continue;
        }
        const rgb = laserDamagesShips(laser.bounceCount) ? DANGER : own;
        look.color[0] = rgb[0];
        look.color[1] = rgb[1];
        look.color[2] = rgb[2];
        const speed = Math.hypot(laser.velocity.x, laser.velocity.y) || 1;
        pushBolt(
          frame,
          player.ship.kitId,
          x,
          y,
          laser.velocity.x / speed,
          laser.velocity.y / speed,
          laser.energy ?? 1,
          rgb
        );
      }
    }
  }

  private bursts(frame: SceneFrame): void {
    // A furnace swallows a rock in a fountain of golden sparks with a smoke poof.
    for (const rock of this.pendingBreaks) {
      const count = Math.min(64, 26 + Math.round(rock.radius * 0.8));
      for (let i = 0; i < count; i++) {
        const angle = this.random() * Math.PI * 2;
        const speed = 40 + this.random() * 240;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          rock.x,
          rock.y,
          rock.vx + Math.cos(angle) * speed,
          rock.vy + Math.sin(angle) * speed,
          0.45 + this.random() * 0.4,
          i % 3 === 0 ? 3.2 : 2.2,
          0.6,
          i % 4 === 0 ? FIRE : SWALLOW,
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

  /**
   * The launch puts its ship down: a ring of light and swell runs out through the contours, dust
   * rolls off the floor under the hull, and the hearths near it flare and ring back.
   */
  private touchDown(frame: SceneFrame, ship: Ship): void {
    const { x, y } = ship.position;
    this.landedAt = frame.time;
    this.strikes.add('land', ship.position, ship.r, 1, CREW_LOOK.local.identity);
    this.strikes.add('land', ship.position, ship.r, 0.45, CREW_LOOK.local.identity, {
      wait: 0.16,
    });
    for (const furnace of worldFurnaces.nearby(ship.position, LANDING.hearthReach)) {
      if (worldFurnaces.isLit(furnace.id)) {
        this.strikes.add('land', furnace.position, furnace.radius, 0.8, FIRE, { wait: 0.28 });
      }
    }
    for (let i = 0; i < LANDING.dust; i++) {
      const angle = ((i + this.random() * 0.8) / LANDING.dust) * Math.PI * 2;
      const speed = 110 + this.random() * 150;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      this.particle(
        frame,
        PARTICLE_KIND.smoke,
        x + cos * ship.r * 0.9,
        y + sin * ship.r * 0.9,
        cos * speed,
        sin * speed,
        0.9 + this.random() * 0.7,
        ship.r * 0.3,
        ship.r * (1.1 + this.random() * 0.7),
        RAIL_DUST,
        0.34,
        2.6
      );
    }
  }

  private explode(frame: SceneFrame, ship: Ship, identity: Readonly<Rgb>): void {
    const { x, y } = ship.position;
    this.strikes.add('blast', ship.position, ship.r, 1, FIRE);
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
