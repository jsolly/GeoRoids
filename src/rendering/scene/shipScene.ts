/**
 * Crew hulls in the lit scene: each Scout and Hauler as its hero model, banked
 * into the turn with its lighting following the roll, engine bells that flare
 * with thrust, exhaust trails in the crew colour that grow with thrust, live
 * 200–500 ms and curl around turns, and the lit deploy assembly.
 *
 * Banking and engine level are presentation only: they read the ship's
 * heading and motion but never change them, so steering stays instant. The
 * per-ship state here is the only memory the effects need between frames.
 */

import { GAME, SHIP } from '../../../shared/constants/gameplay';
import { haulerUtilityOf } from '../../../shared/shipUtilities';
import { contourSpeedStrength } from '../../entities/ship/cruiseMotion';
import { getKitHullOutline } from '../../entities/ship/hullOutlines';
import type { Ship } from '../../entities/ship/Ship';
import { meshAtlas, shipMeshId } from './meshes';
import { PARTICLE_KIND } from './particles';
import { pushMesh, type SceneFrame } from './sceneFrame';
import { CREW_LOOK, type CrewRole, hexToRgb, type Rgb } from './shading';

/**
 * A deploying hull's facets start `spread` hull radii out along their centroid
 * directions and converge over `durationMs`; Motion off or the OS reduced-motion
 * request shows the finished hull at once. Running lights ignite as it closes.
 */
const HULL_ASSEMBLY = { durationMs: 700, spread: 2.5 } as const;

/** Visual roll toward a turn. */
const SHIP_BANK = {
  /** Deepest roll: 24 degrees. */
  maxRadians: (24 * Math.PI) / 180,
  /** Turn rate (radians per second) that reaches the deepest roll: 60% of a full-rate turn. */
  fullTurnRate: ((SHIP.TURN_SPEED * Math.PI) / 180) * 0.6,
  /** Time constant of the roll easing toward its target. */
  responseMs: 85,
} as const;

/** Exhaust trails. */
const ENGINE_TRAIL = {
  /** Tail life at idle-low and at full thrust, seconds. */
  minLife: 0.2,
  maxLife: 0.42,
  /** Tail life at full thrust while riding a contour at full bonus speed. */
  boostLife: 0.5,
  /** World units between exhaust puffs along the nozzle's path, per hull radius. */
  spacingPerRadius: 0.07,
  /** Puffs per second even when the ship barely moves, so a thrusting engine always plumes. */
  idleRate: 60,
  /** Puff radius at the nozzle, per hull radius, at full thrust. */
  widthPerRadius: 0.28,
  /** Backward exhaust speed, world units per second, at full thrust. */
  exhaustSpeed: 70,
  /**
   * Air drag on a puff. Low enough that puffs do not bunch up behind the bell,
   * so the trail is brightest at the engine and thins along its length.
   */
  drag: 1.6,
  /** Sideways curl of a puff at the end of its life, per hull radius. */
  curlPerRadius: 0.09,
  /**
   * Exhaust colour is the crew colour deepened by this power, so overlapping
   * puffs add up to the crew hue instead of washing out to white.
   */
  tintPower: 1.8,
  /** Brightness of one puff; neighbours overlap about three deep. */
  puffAlpha: 0.34,
  /** Radius of the engine halo around each bell at full thrust, per hull radius. */
  haloPerRadius: 0.32,
  /** Engine level easing: spooling up is quick, winding down lingers. */
  riseMs: 70,
  fallMs: 110,
} as const;

/** The engine light of a hull riding a contour at full bonus speed: the contour-speed violet. */
const CONTOUR_BOOST_LIGHT: Readonly<Rgb> = hexToRgb('#B37BFF');
const CHANNELS = [0, 1, 2] as const;

/** Share of the contour-speed violet an engine at full bonus speed takes on. */
const BOOST_TINT_MAX = 0.55;
/**
 * Speed of the white-hot jet behind each bell, in exhaust speeds: slow enough
 * that the jet stays on the bell as a flame tongue rather than drifting off it.
 */
const HOT_JET_SPEED = 1.3;

/** Most puffs one nozzle may spawn in a frame, so a stalled frame never floods the ring. */
const MAX_PUFFS_PER_FRAME = 24;
/** A heading jump larger than this in one frame is a respawn or correction, not a turn. */
const MAX_TURN_STEP = 1;
/** Speed (world units per frame) that counts as full cruise for a teammate's engines. */
const CRUISE_SPEED = SHIP.MAX_VELOCITY * 0.7;

interface ShipPose {
  angle: number;
  bank: number;
  engine: number;
  nozzleX: Float64Array;
  nozzleY: Float64Array;
  seen: boolean;
  /** The completion flare of the current deploy assembly was spawned. */
  assembled: boolean;
}

interface CrewHullInput {
  id: string;
  ship: Ship;
  crew: CrewRole;
  /**
   * The pilot's callsign color for the engine glow and exhaust trail; the hull keeps its crew
   * look. Omitted for hulls that are not crew, which burn in their look's identity color.
   */
  callsign?: Readonly<Rgb> | null;
}

function easeToward(current: number, target: number, dtMs: number, tauMs: number): number {
  return current + (target - current) * (1 - Math.exp(-dtMs / tauMs));
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Per-ship presentation memory and the emitters for hulls, engines and trails. */
export class ShipScene {
  private readonly poses = new Map<string, ShipPose>();
  private seed = 0x9e3779b9;
  private readonly point = { x: 0, y: 0 };
  private readonly tint: Rgb = [0, 0, 0];
  private readonly flame: Rgb = [0, 0, 0];

  /** Start a frame: hulls not emitted again before `endFrame` forget their pose. */
  beginFrame(): void {
    for (const pose of this.poses.values()) {
      pose.seen = false;
    }
  }

  endFrame(): void {
    for (const [id, pose] of this.poses) {
      if (!pose.seen) {
        this.poses.delete(id);
      }
    }
  }

  reset(): void {
    this.poses.clear();
  }

  /**
   * Emit one live hull: its banked model, engine glow and exhaust. `still` is
   * asked only while the hull is deploying (it reads the motion preferences).
   */
  emitHull(
    frame: SceneFrame,
    input: CrewHullInput,
    dtMs: number,
    nowMs: number,
    still: () => boolean
  ): void {
    const { ship, crew } = input;
    const isLocal = crew === 'local';
    const pose = this.pose(input.id, ship);
    const dt = Math.max(0, Math.min(dtMs, 100));
    // Roll toward the turn from the heading's own rate of change, local and remote alike.
    const step = wrapAngle(ship.angle - pose.angle);
    pose.angle = ship.angle;
    const turnRate = dt > 0 && Math.abs(step) < MAX_TURN_STEP ? step / (dt / 1000) : 0;
    const bankGoal =
      Math.max(-1, Math.min(1, turnRate / SHIP_BANK.fullTurnRate)) * SHIP_BANK.maxRadians;
    pose.bank = easeToward(pose.bank, bankGoal, dt, SHIP_BANK.responseMs);
    // Engines: the local pilot's thrust intent, a teammate's cruise speed.
    const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
    const engineGoal = isLocal
      ? ship.thrusting
        ? 1
        : 0
      : Math.max(0, Math.min(1, (speed - SHIP.MAX_VELOCITY * 0.08) / CRUISE_SPEED));
    pose.engine = easeToward(
      pose.engine,
      engineGoal,
      dt,
      engineGoal > pose.engine ? ENGINE_TRAIL.riseMs : ENGINE_TRAIL.fallMs
    );

    const look = CREW_LOOK[crew];
    const utility = ship.kitId === 'hauler' ? haulerUtilityOf(ship) : null;
    const flash =
      ship.impactFlashFrames > 0 ? ship.impactFlashFrames / SHIP.IMPACT_FLASH_FRAMES : 0;
    const assembly = (nowMs - ship.hullAssemblyStartedAt) / HULL_ASSEMBLY.durationMs;
    let spread = 0;
    let ignition = 1;
    if (assembly < 1) {
      if (still()) {
        pose.assembled = true;
      } else {
        const remaining = 1 - Math.max(0, assembly);
        spread = HULL_ASSEMBLY.spread * remaining ** 3;
        // Running lights and engines stay dark until the facets close, then ignite.
        ignition = Math.max(0, Math.min(1, (assembly - 0.55) / 0.45));
        pose.assembled = false;
      }
    } else if (!pose.assembled) {
      pose.assembled = true;
      if (Number.isFinite(ship.hullAssemblyStartedAt) && assembly < 2) {
        this.assemblyFlare(frame, ship, input.callsign ?? look.identity);
      }
    }
    pushMesh(
      frame,
      meshAtlas().entries[shipMeshId(ship.kitId, utility)],
      ship.position.x,
      ship.position.y,
      ship.r,
      -ship.angle,
      {
        identity: look.identity,
        gloss: look.gloss,
        albedo: look.albedo,
        flash,
        glow: (0.3 + 0.7 * pose.engine) * ignition,
        bank: pose.bank,
        lift: 0.5,
        depthBias: isLocal ? 30 : 0,
        spread,
      }
    );
    this.exhaust(frame, ship, pose, input.callsign ?? look.identity, dt, ignition);
  }

  private pose(id: string, ship: Ship): ShipPose {
    let pose = this.poses.get(id);
    if (!pose) {
      const nozzles = getKitHullOutline(ship.kitId).nozzles.length;
      pose = {
        angle: ship.angle,
        bank: 0,
        engine: 0,
        nozzleX: new Float64Array(nozzles).fill(Number.NaN),
        nozzleY: new Float64Array(nozzles).fill(Number.NaN),
        seen: true,
        assembled: false,
      };
      this.poses.set(id, pose);
    }
    pose.seen = true;
    return pose;
  }

  /**
   * Exhaust from every nozzle: puffs laid along the path the nozzle swept since
   * the last frame and back-dated to when it passed each point, so the trail is
   * continuous at any frame rate and bends exactly where the ship turned.
   */
  private exhaust(
    frame: SceneFrame,
    ship: Ship,
    pose: ShipPose,
    identity: Readonly<Rgb>,
    dtMs: number,
    ignition: number
  ): void {
    const outline = getKitHullOutline(ship.kitId);
    const level = pose.engine * ignition;
    const dt = dtMs / 1000;
    // Riding a contour faster than cruise stretches the tail and heats the engine toward violet.
    const boost = contourSpeedStrength(ship) * level;
    const life =
      ENGINE_TRAIL.minLife +
      (ENGINE_TRAIL.maxLife - ENGINE_TRAIL.minLife) * level +
      (ENGINE_TRAIL.boostLife - ENGINE_TRAIL.maxLife) * boost;
    const width = ship.r * ENGINE_TRAIL.widthPerRadius * (0.45 + 0.55 * level) * (1 + boost * 0.3);
    const flame = this.flame;
    // The heat never covers the crew hue: a partner's tail keeps its callsign at contour speed.
    for (const c of CHANNELS) {
      flame[c] = identity[c] + (CONTOUR_BOOST_LIGHT[c] - identity[c]) * boost * BOOST_TINT_MAX;
    }
    const spacing = Math.max(0.8, ship.r * ENGINE_TRAIL.spacingPerRadius);
    const forwardX = Math.cos(ship.angle);
    const forwardY = -Math.sin(ship.angle);
    const exhaust = ENGINE_TRAIL.exhaustSpeed * (0.4 + 0.6 * level);
    const carryX = ship.velocity.x * GAME.FPS * 0.15;
    const carryY = ship.velocity.y * GAME.FPS * 0.15;
    for (let n = 0; n < outline.nozzles.length; n++) {
      const nozzle = outline.nozzles[n] as { f: number; p: number };
      // The nozzle in the world (the projection `projectHullPoint` makes, without allocating).
      const now = this.point;
      now.x = ship.position.x + ship.r * (nozzle.f * forwardX - nozzle.p * forwardY);
      now.y = ship.position.y + ship.r * (nozzle.f * forwardY + nozzle.p * forwardX);
      const lastX = pose.nozzleX[n] as number;
      const lastY = pose.nozzleY[n] as number;
      pose.nozzleX[n] = now.x;
      pose.nozzleY[n] = now.y;
      if (dt <= 0 || ignition <= 0) {
        continue;
      }
      // The bell's halo: a one-frame glow that the bloom pass spreads, so a lit engine reads at
      // any zoom. It stays on at idle as a pilot light, so a parked hull still shows its crew.
      const halo = ship.r * ENGINE_TRAIL.haloPerRadius * (0.45 + 0.55 * level);
      frame.particles.spawn({
        x: now.x,
        y: now.y,
        vx: 0,
        vy: 0,
        t0: frame.time,
        life: Math.max(0.03, dt * 1.5),
        size0: halo,
        size1: halo,
        r: flame[0],
        g: flame[1],
        b: flame[2],
        a: (0.25 + 0.3 * level) * ignition,
        kind: PARTICLE_KIND.glow,
        drag: 0,
        seed: this.random(),
      });
      if (level < 0.04) {
        continue;
      }
      const fromX = Number.isFinite(lastX) ? lastX : now.x;
      const fromY = Number.isFinite(lastY) ? lastY : now.y;
      const swept = Math.hypot(now.x - fromX, now.y - fromY);
      // A teleport (respawn, correction) starts a fresh trail instead of streaking across.
      const jumped = swept > ship.r * 4;
      const count = Math.min(
        MAX_PUFFS_PER_FRAME,
        Math.max(1, Math.round((jumped ? 0 : swept / spacing) + dt * ENGINE_TRAIL.idleRate))
      );
      const tint = this.tint;
      tint[0] = flame[0] ** ENGINE_TRAIL.tintPower;
      tint[1] = flame[1] ** ENGINE_TRAIL.tintPower;
      tint[2] = flame[2] ** ENGINE_TRAIL.tintPower;
      for (let i = 0; i < count; i++) {
        const u = (i + 1) / count;
        const x = jumped ? now.x : fromX + (now.x - fromX) * u;
        const y = jumped ? now.y : fromY + (now.y - fromY) * u;
        const jitter = this.random() - 0.5;
        frame.particles.spawn({
          x,
          y,
          vx: carryX - forwardX * exhaust + forwardY * jitter * 14,
          vy: carryY - forwardY * exhaust - forwardX * jitter * 14,
          t0: frame.time - (1 - u) * dt,
          life: life * (0.85 + 0.3 * this.random()),
          size0: width,
          size1: width * 0.35,
          r: tint[0],
          g: tint[1],
          b: tint[2],
          a: ENGINE_TRAIL.puffAlpha * (0.5 + 0.5 * level),
          kind: PARTICLE_KIND.trail,
          drag: ENGINE_TRAIL.drag,
          seed: this.random(),
          curl: ship.r * ENGINE_TRAIL.curlPerRadius * (this.random() < 0.5 ? -1 : 1),
        });
      }
      // The hot jet right behind the bell: a short white-hot streak shaped by thrust.
      frame.particles.spawn({
        x: now.x,
        y: now.y,
        vx: carryX - forwardX * exhaust * HOT_JET_SPEED,
        vy: carryY - forwardY * exhaust * HOT_JET_SPEED,
        t0: frame.time,
        life: 0.07 + 0.07 * level,
        size0: width * 0.6,
        size1: width * 0.3,
        r: flame[0],
        g: flame[1],
        b: flame[2],
        a: 0.45 + 0.4 * level,
        kind: PARTICLE_KIND.spark,
        drag: 5,
        seed: this.random(),
      });
    }
  }

  /** The deploy snap: a crew-coloured ring and a white flash as the facets lock together. */
  private assemblyFlare(frame: SceneFrame, ship: Ship, identity: Readonly<Rgb>): void {
    const { x, y } = ship.position;
    frame.particles.spawn({
      x,
      y,
      vx: 0,
      vy: 0,
      t0: frame.time,
      life: 0.38,
      size0: ship.r * 0.9,
      size1: ship.r * 2.6,
      r: identity[0],
      g: identity[1],
      b: identity[2],
      a: 0.9,
      kind: PARTICLE_KIND.ring,
      drag: 0,
      seed: this.random(),
    });
    frame.particles.spawn({
      x,
      y,
      vx: 0,
      vy: 0,
      t0: frame.time,
      life: 0.16,
      size0: ship.r * 1.4,
      size1: ship.r * 0.6,
      r: 1,
      g: 0.97,
      b: 0.9,
      a: 0.8,
      kind: PARTICLE_KIND.flash,
      drag: 0,
      seed: this.random(),
    });
  }

  /** Deterministic xorshift: effect layouts never depend on Math.random. */
  private random(): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0 || 1;
    return this.seed / 4294967296;
  }
}
