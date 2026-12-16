/**
 * Fills one `SceneFrame` from live game state: the void floor (stars, contour
 * lines, the world boundary), faceted rocks, crew hulls, Earth-observation
 * hardware, loot, furnaces, spiders, shots and tow cables, plus closed-form
 * particle bursts. Both backends paint exactly this list. Work stays local: only
 * entities inside the padded view are emitted, and contour and star candidates
 * come from the existing patch-local queries.
 */

import { WORLD_BOUNDARY } from '../../../shared/boundary';
import { GAME, LASER, WIRE_PALETTE } from '../../../shared/constants/gameplay';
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
import { CONTOUR_LOCK_LOOK, dustStreak, FLOOR_LIGHT, floorReliefFor } from './floorLook';
import { emitFurnaces } from './furnaceScene';
import { eoMeshId, type MeshId, meshAtlas } from './meshes';
import { PARTICLE_KIND, type ParticleKind } from './particles';
import { mineralLook } from './rockMinerals';
import { type RockPose, RockPulses } from './rockPulses';
import { emitMineralRock } from './rockScene';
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

/** Shards of at least this mass are dense metal and carry a core diamond. */
const DENSE_SHARD_MASS = 0.5;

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

/**
 * The rail (connected line) of `level` passing nearest `center`, so the lock
 * lights the line the ship rides and not every line of that height; -1 (light
 * them all) when the level is not in view or carries no rails.
 */
function nearestRail(frame: SceneFrame, level: number, center: Position): number {
  const layer = frame.contours.find((candidate) => candidate.index === level);
  let nearest = Number.POSITIVE_INFINITY;
  let rail = -1;
  for (const segment of layer?.segments ?? []) {
    if (segment.rail === undefined) {
      continue;
    }
    const dx = segment.bx - segment.ax;
    const dy = segment.by - segment.ay;
    const length = dx * dx + dy * dy;
    const t =
      length > 0
        ? Math.max(
            0,
            Math.min(1, ((center.x - segment.ax) * dx + (center.y - segment.ay) * dy) / length)
          )
        : 0;
    const distance = (center.x - segment.ax - t * dx) ** 2 + (center.y - segment.ay - t * dy) ** 2;
    if (distance < nearest) {
      nearest = distance;
      rail = segment.rail;
    }
  }
  return rail;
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
  }[] = [];
  /** Laser chips this frame: a few mineral sparks off the struck face. */
  private readonly pendingChips: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    material: AsteroidMaterial | undefined;
  }[] = [];
  private readonly rockPulses = new RockPulses();
  private readonly rockPose: RockPose = { flash: 0, turn: 0, squash: 0, hitX: 1, hitY: 0 };
  private flameCarry = 0;
  private readonly streamlines = new StreamlineTrails();
  /** The lock the floor last showed: a new lock pulses, a released one fades. */
  /** Where the camera was last frame, for the star dust's speed streak. */
  private readonly lastCamera = { seen: false, x: 0, y: 0 };
  private readonly lockMemory = {
    locked: false,
    level: 0,
    engagedAt: Number.NEGATIVE_INFINITY,
    releasedAt: Number.NEGATIVE_INFINITY,
  };
  private readonly shipScene = new ShipScene();
  private readonly randomSource = (): number => this.random();
  private seed = 1;
  private readonly events: SceneEvents = {
    localDamage: 0,
    rockBreaks: 0,
    explosions: 0,
    localExploded: false,
  };

  /** A rock left the belt in front of the player (shot apart or fed to a furnace). */
  queueRockBreak(roid: Pick<Roid, 'position' | 'r' | 'material'>, furnace: boolean): void {
    if (this.pendingBreaks.length < 64) {
      this.pendingBreaks.push({
        x: roid.position.x,
        y: roid.position.y,
        radius: roid.r,
        material: roid.material,
        furnace,
      });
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

  /** Physical contacts near this pilot: the rocks they touched flash a little and wobble. */
  queueRockImpacts(impacts: readonly ImpactEvent[]): void {
    this.rockPulses.noteImpacts(impacts);
  }

  reset(): void {
    this.rockPulses.clear();
    this.pendingChips.length = 0;
    this.lastHealth.clear();
    this.exploding.clear();
    this.seenExploding.clear();
    this.pendingBreaks.length = 0;
    this.flameCarry = 0;
    this.streamlines.clear();
    this.lastCamera.seen = false;
    this.lockMemory.locked = false;
    this.lockMemory.engagedAt = Number.NEGATIVE_INFINITY;
    this.lockMemory.releasedAt = Number.NEGATIVE_INFINITY;
    this.shipScene.reset();
  }

  build(frame: SceneFrame, inputs: SceneInputs): SceneEvents {
    const events = this.events;
    events.localDamage = 0;
    events.rockBreaks = 0;
    events.explosions = 0;
    events.localExploded = false;
    const local = inputs.localPlayer.ship;
    this.floor(frame, local, inputs.contourFocus, inputs.dtMs);
    this.wakes(frame, inputs);
    this.rocks(frame, inputs.roids, inputs.nowMs);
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
    const center = ship.position;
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
    this.lockFocus(frame, center, focus, ship.angle, ship.r);
    this.boundary(frame);
  }

  /**
   * Light the ridden level around the ship. A lock is at full strength on the
   * frame it lands and sends a pulse out along the rail (a hop to another level
   * pulses again); a capture in reach breathes softly; a released lock fades.
   */
  private lockFocus(
    frame: SceneFrame,
    center: Position,
    focus: SceneInputs['contourFocus'],
    angle: number,
    radius: number
  ): void {
    const look = CONTOUR_LOCK_LOOK;
    const memory = this.lockMemory;
    const time = frame.time;
    const out = frame.contourFocus;
    const level = focus === null ? null : Math.round(focus.height / TERRAIN.CONTOUR_INTERVAL);
    if (focus?.locked && level !== null) {
      if (!memory.locked || memory.level !== level) {
        memory.engagedAt = time;
        this.lockBurst(frame, center, angle, radius, true);
      }
      memory.locked = true;
      memory.level = level;
    } else if (memory.locked) {
      memory.locked = false;
      memory.releasedAt = time;
      this.lockBurst(frame, center, angle, radius, false);
    }
    const released = (time - memory.releasedAt) / look.releaseSeconds;
    const fading = !memory.locked && released >= 0 && released < 1 ? (1 - released) ** 2 : 0;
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
    if (pulse >= 0 && pulse < 1 && out.level === memory.level) {
      out.pulseRadius = look.pulseReach * (1 - (1 - pulse) ** 3);
      out.pulseStrength = look.pulseGain * (1 - pulse) ** 2;
    }
    if (strength <= 0 && out.pulseStrength <= 0) {
      return;
    }
    out.strength = strength;
    out.x = center.x;
    out.y = center.y;
    out.rail = nearestRail(frame, out.level, center);
    const crew = CREW_LOOK.local.identity;
    out.color[0] = crew[0];
    out.color[1] = crew[1];
    out.color[2] = crew[2];
  }

  /**
   * The lock's hit, under the hull: on engage a flash where the hull meets the
   * rail, a ring snapping out and sparks thrown both ways along the rail; on
   * release a softer ring that lets the light go. Effect particles sit under
   * every body, so the hull's silhouette stays on top.
   */
  private lockBurst(
    frame: SceneFrame,
    center: Position,
    angle: number,
    radius: number,
    engage: boolean
  ): void {
    const look = CONTOUR_LOCK_LOOK.burst;
    const crew = CREW_LOOK.local.identity;
    const { x, y } = center;
    if (!engage) {
      this.particle(
        frame,
        PARTICLE_KIND.ring,
        x,
        y,
        0,
        0,
        look.releaseSeconds,
        radius * 1.4,
        radius * look.releaseRing,
        crew,
        0.55,
        0
      );
      return;
    }
    this.particle(
      frame,
      PARTICLE_KIND.flash,
      x,
      y,
      0,
      0,
      look.flashSeconds,
      radius * look.flashSize,
      radius,
      SPARK,
      0.9,
      0
    );
    this.particle(
      frame,
      PARTICLE_KIND.ring,
      x,
      y,
      0,
      0,
      look.ringSeconds,
      radius * 1.1,
      radius * look.ring,
      crew,
      1,
      0
    );
    const forwardX = Math.cos(angle);
    const forwardY = -Math.sin(angle);
    for (let i = 0; i < look.sparks; i++) {
      const way = i % 2 === 0 ? 1 : -1;
      const sideways = (this.random() - 0.5) * 0.5;
      const speed = look.sparkSpeed * (0.6 + this.random() * 0.6);
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        x,
        y,
        (forwardX * way - forwardY * sideways) * speed,
        (forwardY * way + forwardX * sideways) * speed,
        0.2 + this.random() * 0.16,
        1.8,
        0.4,
        i < 2 ? SPARK : crew,
        1,
        5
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
        ship.angle,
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

  private rocks(frame: SceneFrame, roids: readonly Roid[], nowMs: number): void {
    const now = performance.now();
    this.rockPulses.beginFrame(roids, nowMs);
    const pose = this.rockPose;
    let still: boolean | undefined;
    for (const roid of roids) {
      // An unlit glow crystal stays hidden until it is charged.
      if (
        !canDrawAsteroid(roid) ||
        !isAsteroidLit(roid) ||
        !frame.isVisible(roid.position.x, roid.position.y, roid.r)
      ) {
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
      emitMineralRock(frame, {
        x: roid.position.x + kick,
        y: roid.position.y + kick * 0.35,
        size: roid.r,
        angle: roid.angle + pose.turn,
        offsets: roid.offsets,
        seed: hashId(roid.id),
        material: roid.material,
        damage,
        surge: roid.surge === true,
        nowMs,
        pose,
      });
    }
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
      const look = prominent || drop.salvage ? SALVAGE_LOOK : LOOT_LOOK;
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
        { id: player.id, ship, crew },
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
   * beads riding the line home. Drawn even while the hull explodes or blinks.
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
    pushLine(frame, 'air', x, y, latch.x, latch.y, {
      ...CABLE_LOOK,
      halfWidth: style.lineWidth / 2,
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
    for (const rock of this.pendingBreaks) {
      this.events.rockBreaks += 1;
      const look = mineralLook(rock.material);
      // A furnace swallows the rock in danger-red with a smoke poof; a shot breaks it in its mineral colour.
      const sparkColor = rock.furnace ? DANGER : look.identity;
      const count = Math.min(48, 14 + Math.round(rock.radius * 0.6));
      for (let i = 0; i < count; i++) {
        const angle = this.random() * Math.PI * 2;
        const speed = 40 + this.random() * 160;
        this.particle(
          frame,
          PARTICLE_KIND.spark,
          rock.x,
          rock.y,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          0.45 + this.random() * 0.4,
          2.2,
          0.6,
          sparkColor,
          1,
          3.2
        );
      }
      const smoke = rock.furnace ? 14 : 8;
      for (let i = 0; i < smoke; i++) {
        const angle = this.random() * Math.PI * 2;
        const speed = 10 + this.random() * 40;
        // Smoke drifts upward on screen as it spreads.
        this.particle(
          frame,
          PARTICLE_KIND.smoke,
          rock.x,
          rock.y,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed - 30,
          0.9 + this.random() * 0.5,
          rock.radius * 0.35,
          rock.radius * 0.9,
          SMOKE,
          0.55,
          1.4
        );
      }
      if (!rock.furnace) {
        this.particle(
          frame,
          PARTICLE_KIND.ring,
          rock.x,
          rock.y,
          0,
          0,
          0.42,
          rock.radius * 0.5,
          rock.radius * 1.9,
          look.identity,
          0.85,
          0
        );
        this.particle(
          frame,
          PARTICLE_KIND.flash,
          rock.x,
          rock.y,
          0,
          0,
          0.16,
          rock.radius * 1.2,
          rock.radius * 0.4,
          SPARK,
          1,
          0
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
