/**
 * Crew hulls in the lit scene: each Scout and Hauler as its hero model, banked
 * into the turn with its lighting following the roll, a crew-colored rim and
 * underglow, engine bells that flare with thrust, a muzzle flare and recoil
 * nudge when it fires, exhaust ribbons in the crew colour, and the lit deploy
 * assembly.
 *
 * Exhaust is a continuous ribbon per nozzle. Every frame the nozzle's drawn
 * world position is sampled and given the exhaust velocity it leaves the bell
 * with (straight back from the heading at that moment, plus a share of the
 * ship's own drift); each sample then coasts and slows in closed form. The
 * ribbon joins the samples, newest first, so it starts on the bell, bends
 * where the hull turned and tapers as it fades over 200-500 ms.
 *
 * Banking, engine level, recoil and the flare are presentation only: they read
 * the ship's heading, motion and shots but never change them, so steering stays
 * instant. The per-ship state here is the only memory the effects need between
 * frames.
 */

import { GAME, SHIP } from '../../../shared/constants/gameplay';
import type { ShipModuleId } from '../../../shared/loadout';
import { haulerUtilityOf } from '../../../shared/shipUtilities';
import type { ShipKitId } from '../../../shared-types';
import { contourSpeedStrength } from '../../entities/ship/cruiseMotion';
import { getKitHullOutline } from '../../entities/ship/hullOutlines';
import type { Ship } from '../../entities/ship/Ship';
import { type MeshEntry, meshAtlas, shipMeshes, shipMeshId } from './meshes';
import { bankedReach, orientVertex } from './meshPlacement';
import { PARTICLE_KIND, particlePositionAt } from './particles';
import {
  pushLine,
  pushMesh,
  pushRibbonSegment,
  type RibbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { CREW_LOOK, type CrewRole, hexToRgb, type Rgb } from './shading';

/**
 * A deploying hull's facets start `spread` hull radii out along their centroid
 * directions and converge over `durationMs`; Motion off or the OS reduced-motion
 * request shows the finished hull at once. Running lights ignite as it closes.
 */
const HULL_ASSEMBLY = { durationMs: 700, spread: 2.5 } as const;

/** Visual roll toward a turn. */
const SHIP_BANK = {
  /** Deepest roll: 25 degrees, the art canon's limit. */
  maxRadians: (25 * Math.PI) / 180,
  /** Turn rate (radians per second) that reaches the deepest roll: 45% of a full-rate turn. */
  fullTurnRate: ((SHIP.TURN_SPEED * Math.PI) / 180) * 0.45,
  /** Time constant of the roll easing toward its target. */
  responseMs: 70,
} as const;

/**
 * Crew identity in light. The rim is the crew colour mixed toward white; the
 * local hull carries the brightest rim and the strongest floor glow, so the
 * hulls of a crew can be told apart at a glance without their name tags.
 */
const CREW_LIGHT: Record<CrewRole, { rim: number; underglow: number }> = {
  local: { rim: 2.9, underglow: 1.6 },
  teammate: { rim: 1.8, underglow: 0.8 },
  worker: { rim: 1.5, underglow: 0.6 },
};
/** Radius of the crew-coloured pool of light on the floor under a hull, per hull radius. */
const UNDERGLOW_PER_RADIUS = 1.05;

/** Exhaust ribbons. */
const ENGINE_TRAIL = {
  /** Sample life at idle-low and at full thrust, seconds. */
  minLife: 0.22,
  maxLife: 0.4,
  /** Sample life at full thrust while riding a contour at full bonus speed. */
  boostLife: 0.5,
  /** Exhaust speed off the bell at full thrust, world units per second per hull radius. */
  exhaustPerRadius: 3.2,
  /** Share of the ship's own drift the exhaust keeps, so the plume trails off behind it. */
  carry: 0.35,
  /** Air drag on a sample, per second: the plume slows and spreads into a tail. */
  drag: 2.6,
  /** Brightness of the ribbon at the bell at full thrust. */
  alpha: 0.95,
  /** Share of a sample's life over which its white-hot core cools to the crew colour. */
  coolShare: 0.3,
  /** The crew colour is deepened by this power so the additive plume stays saturated. */
  tintPower: 1.35,
  /** Radius of the glow round each bell at full thrust, per hull radius. */
  haloPerRadius: 0.24,
  /** Engine level easing: spooling up is quick, winding down lingers. */
  riseMs: 70,
  fallMs: 120,
  /** Samples kept per nozzle. */
  maxSamples: 128,
  /**
   * Samples laid per second of frame time, and per radian the heading turned, at least:
   * a slow frame or a hard turn is filled in between the two drawn poses, so the
   * ribbon bends smoothly at any frame rate instead of kinking at each frame.
   */
  samplesPerSecond: 100,
  samplesPerRadian: 16,
  maxSamplesPerFrame: 16,
  /** Knots closer than this many world units to the previous one are merged. */
  minKnotSpacing: 0.6,
} as const;

/** Plume half width at each bell, per hull radius, in the kit outline's nozzle order. */
const NOZZLE_BORE: Record<ShipKitId, readonly number[]> = {
  scout: [0.2, 0.14, 0.14],
  hauler: [0.14, 0.14],
};
/** Height of the bells above the floor, in outline units, so a banked hull's plume stays on them. */
const BELL_HEIGHT = 0.12;

/** Gun hardpoints, in outline units: the Scout's nose barrels, the Hauler's tower tips. */
const GUNS: Record<ShipKitId, readonly (readonly [number, number])[]> = {
  scout: [
    [0.32, 0.2],
    [0.32, -0.2],
  ],
  hauler: [
    [0.92, 0.62],
    [0.92, -0.62],
  ],
};
/** Firing: a 40-80 ms muzzle flare that lights the nose, and a short recoil nudge. */
const MUZZLE = {
  flareLife: 0.07,
  flarePerRadius: 0.38,
  /** Rearward nudge of the drawn hull at the shot, per hull radius. */
  recoilPerRadius: 0.06,
  recoilMs: 60,
  /** Time constant of the nose light and rim boost after a shot. */
  lightMs: 70,
  /** A shot further than this many hull radii from its ship is not a fresh one. */
  freshRadii: 3,
} as const;
const MUZZLE_FLASH: Readonly<Rgb> = [1, 0.95, 0.82];

/** The engine light of a hull riding a contour at full bonus speed: the contour-speed violet. */
const CONTOUR_BOOST_LIGHT: Readonly<Rgb> = hexToRgb('#B37BFF');
const CHANNELS = [0, 1, 2] as const;

/** Share of the contour-speed violet an engine at full bonus speed takes on. */
const BOOST_TINT_MAX = 0.55;

/**
 * The fitted drive's plume, so a refit reads in flight: the Torch burns a
 * long, narrow, white-hot jet; the Vane thrusters a short, broad wash; the
 * Kestrel the stock ribbon. Scales apply to sample life, plume width, exhaust
 * speed and the bell's halo; `heat` mixes the flame toward white at full thrust.
 */
const ENGINE_PLUME: Readonly<
  Partial<
    Record<ShipModuleId, { life: number; width: number; speed: number; halo: number; heat: number }>
  >
> = {
  'engine-torch': { life: 1.55, width: 0.7, speed: 1.5, halo: 1.35, heat: 0.55 },
  'engine-vane': { life: 0.7, width: 1.45, speed: 0.75, halo: 0.85, heat: 0 },
};
const STOCK_PLUME = { life: 1, width: 1, speed: 1, halo: 1, heat: 0 } as const;
const PLUME_WHITE: Rgb = [1, 0.97, 0.9];
/** A heading jump larger than this in one frame is a respawn or correction, not a turn. */
const MAX_TURN_STEP = 1;
/** Speed (world units per frame) that counts as full cruise for a teammate's engines. */
const CRUISE_SPEED = SHIP.MAX_VELOCITY * 0.7;
/** Engine level below which no exhaust leaves the bell. */
const IDLE_LEVEL = 0.03;

/** Floats per exhaust sample: x0, y0, vx, vy, t0, life, half width, alpha, starts-a-ribbon. */
const SAMPLE = 9;

interface NozzleTrail {
  /** Ring of samples; the newest is at `head - 1`. */
  readonly samples: Float64Array;
  head: number;
  count: number;
  lastX: number;
  lastY: number;
  /** The engine was idle last frame, so the next sample starts a fresh ribbon. */
  idle: boolean;
}

interface ShipPose {
  kitId: ShipKitId;
  angle: number;
  bank: number;
  /** Where the hull was drawn last frame, and its heading, bank and the effects clock then. */
  lastX: number;
  lastY: number;
  lastAngle: number;
  lastBank: number;
  lastTime: number;
  engine: number;
  recoil: number;
  muzzle: number;
  trails: NozzleTrail[];
  shots: WeakSet<object>;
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

function createTrail(): NozzleTrail {
  return {
    samples: new Float64Array(ENGINE_TRAIL.maxSamples * SAMPLE),
    head: 0,
    count: 0,
    lastX: Number.NaN,
    lastY: Number.NaN,
    idle: true,
  };
}

/** Width of a sample along its life: it swells off the bell, then tapers to a point. */
function plumeShape(progress: number): number {
  return progress < 0.2 ? 0.6 + 2 * progress : 1 - 0.85 * ((progress - 0.2) / 0.8) ** 1.2;
}

function emptyKnot(): RibbonKnot {
  return { x: 0, y: 0, nx: 0, ny: 0, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 };
}

/** Per-ship presentation memory and the emitters for hulls, engines and trails. */
export class ShipScene {
  private readonly poses = new Map<string, ShipPose>();
  private seed = 0x9e3779b9;
  private readonly corner: [number, number, number, number] = [0, 0, 0, 0];
  private readonly flame: Rgb = [0, 0, 0];
  private readonly tint: Rgb = [0, 0, 0];
  private readonly knotX = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotY = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotSample = new Int32Array(ENGINE_TRAIL.maxSamples);
  private readonly knotProgress = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotA = emptyKnot();
  private readonly knotB = emptyKnot();
  private readonly pool = {
    color: [0, 0, 0] as Rgb,
    halfWidth: 0,
    glow: 0,
    alpha: 0,
    occlusion: 0,
  };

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
   * Emit one live hull: its banked model, underglow, engine glow, exhaust and
   * muzzle flare. `still` is asked only while the hull is deploying (it reads the
   * motion preferences).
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
    const light = CREW_LIGHT[crew];
    const utility = ship.kitId === 'hauler' ? haulerUtilityOf(ship) : null;
    // Nozzles and guns sit where the stock hull has them; the drawn pieces follow the refit.
    const mesh = meshAtlas().entries[shipMeshId(ship.kitId, utility)];
    const pieces = shipMeshes(ship.kitId, utility, ship.loadout);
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

    const forwardX = Math.cos(ship.angle);
    const forwardY = -Math.sin(ship.angle);
    const fired = this.noteShots(pose, ship);
    pose.recoil = fired ? 1 : pose.recoil * Math.exp(-dt / MUZZLE.recoilMs);
    pose.muzzle = fired ? 1 : pose.muzzle * Math.exp(-dt / MUZZLE.lightMs);
    // Recoil nudges the drawn hull back along its heading; the ship itself never moves for it.
    const nudge = pose.recoil * MUZZLE.recoilPerRadius * ship.r;
    const drawX = ship.position.x - forwardX * nudge;
    const drawY = ship.position.y - forwardY * nudge;

    // The crew-coloured pool of light on the floor under the hull.
    const pool = this.pool;
    pool.color[0] = look.identity[0];
    pool.color[1] = look.identity[1];
    pool.color[2] = look.identity[2];
    pool.glow = ship.r * UNDERGLOW_PER_RADIUS;
    pool.alpha = light.underglow * (0.75 + 0.25 * pose.engine) * ignition;
    if (pool.alpha > 0) {
      pushLine(frame, 'floor', drawX, drawY, drawX, drawY, pool);
    }

    const reach = Math.max(...pieces.map((piece) => bankedReach(piece, pose.bank)));
    const hull = {
      identity: look.identity,
      gloss: look.gloss,
      albedo: look.albedo,
      flash,
      glow: (0.3 + 0.7 * pose.engine + 0.8 * pose.muzzle) * ignition,
      bank: pose.bank,
      lift: 0.5,
      depthBias: isLocal ? 30 : 0,
      spread,
      rim: light.rim * (1 + 0.7 * pose.muzzle) * Math.max(0.25, ignition),
      reach,
    };
    for (const piece of pieces) {
      pushMesh(frame, piece, drawX, drawY, ship.r, -ship.angle, hull);
    }

    const scale = ship.r / reach;
    if (fired && ignition > 0) {
      this.muzzleFlare(frame, ship, mesh, pose.bank, drawX, drawY, scale, look.identity);
    }
    this.exhaust(
      frame,
      ship,
      pose,
      mesh,
      input.callsign ?? look.identity,
      dt,
      ignition,
      drawX,
      drawY,
      scale
    );
  }

  private pose(id: string, ship: Ship): ShipPose {
    let pose = this.poses.get(id);
    if (!pose || pose.kitId !== ship.kitId) {
      const nozzles = getKitHullOutline(ship.kitId).nozzles.length;
      const shots = new WeakSet<object>();
      // Shots already in flight when a hull comes into view were not fired just now.
      for (const laser of ship.lasers) {
        shots.add(laser);
      }
      pose = {
        kitId: ship.kitId,
        angle: ship.angle,
        bank: 0,
        lastX: Number.NaN,
        lastY: Number.NaN,
        lastAngle: ship.angle,
        lastBank: 0,
        lastTime: Number.NaN,
        engine: 0,
        recoil: 0,
        muzzle: 0,
        trails: Array.from({ length: nozzles }, createTrail),
        shots,
        seen: true,
        assembled: false,
      };
      this.poses.set(id, pose);
    }
    pose.seen = true;
    return pose;
  }

  /** True when the ship has a shot this scene has not seen that is still at its guns. */
  private noteShots(pose: ShipPose, ship: Ship): boolean {
    let fired = false;
    const reach = ship.r * MUZZLE.freshRadii;
    for (const laser of ship.lasers) {
      if (pose.shots.has(laser)) {
        continue;
      }
      pose.shots.add(laser);
      const away = Math.hypot(
        laser.position.x - ship.position.x,
        laser.position.y - ship.position.y
      );
      fired ||= laser.explodeTime === 0 && away < reach;
    }
    return fired;
  }

  /**
   * Place a point given in the kit outline's units on the drawn, banked hull, at
   * `height` outline units above the floor, exactly as the mesh's own vertices are
   * placed. Leaves the world position in `corner`.
   */
  private placeOnHull(
    mesh: MeshEntry,
    angle: number,
    bank: number,
    x: number,
    y: number,
    scale: number,
    f: number,
    p: number,
    height: number
  ): void {
    const corner = this.corner;
    const unit = mesh.sourceScale;
    corner[0] = f * unit;
    corner[1] = p * unit;
    corner[2] = height * unit;
    orientVertex(corner, Math.cos(bank), Math.sin(bank), Math.cos(-angle), Math.sin(-angle));
    corner[0] = x + corner[0] * scale;
    corner[1] = y + corner[1] * scale;
  }

  /** A hot flare at every gun and a forward spit of sparks; the hull's rim and trims brighten with it. */
  private muzzleFlare(
    frame: SceneFrame,
    ship: Ship,
    mesh: MeshEntry,
    bank: number,
    x: number,
    y: number,
    scale: number,
    identity: Readonly<Rgb>
  ): void {
    const forwardX = Math.cos(ship.angle);
    const forwardY = -Math.sin(ship.angle);
    const carryX = ship.velocity.x * GAME.FPS;
    const carryY = ship.velocity.y * GAME.FPS;
    const size = ship.r * MUZZLE.flarePerRadius;
    for (const [f, p] of GUNS[ship.kitId]) {
      this.placeOnHull(mesh, ship.angle, bank, x, y, scale, f, p, BELL_HEIGHT);
      const gx = this.corner[0];
      const gy = this.corner[1];
      frame.particles.spawn({
        x: gx,
        y: gy,
        vx: carryX,
        vy: carryY,
        t0: frame.time,
        life: MUZZLE.flareLife,
        size0: size,
        size1: size * 0.45,
        r: MUZZLE_FLASH[0],
        g: MUZZLE_FLASH[1],
        b: MUZZLE_FLASH[2],
        a: 1,
        kind: PARTICLE_KIND.flash,
        drag: 0,
        seed: this.random(),
      });
      frame.particles.spawn({
        x: gx,
        y: gy,
        vx: carryX,
        vy: carryY,
        t0: frame.time,
        life: MUZZLE.flareLife * 1.4,
        size0: size * 1.5,
        size1: size * 0.8,
        r: identity[0],
        g: identity[1],
        b: identity[2],
        a: 0.7,
        kind: PARTICLE_KIND.glow,
        drag: 0,
        seed: this.random(),
      });
      for (let i = 0; i < 2; i++) {
        const turn = (this.random() - 0.5) * 0.5;
        const speed = 240 + this.random() * 120;
        const cos = Math.cos(turn);
        const sin = Math.sin(turn);
        frame.particles.spawn({
          x: gx,
          y: gy,
          vx: carryX + (forwardX * cos - forwardY * sin) * speed,
          vy: carryY + (forwardX * sin + forwardY * cos) * speed,
          t0: frame.time,
          life: 0.06 + this.random() * 0.03,
          size0: 1.8,
          size1: 0.6,
          r: MUZZLE_FLASH[0],
          g: MUZZLE_FLASH[1],
          b: MUZZLE_FLASH[2],
          a: 1,
          kind: PARTICLE_KIND.spark,
          drag: 6,
          seed: this.random(),
        });
      }
    }
  }

  /**
   * Every nozzle's bell glow and exhaust ribbon. A new sample leaves the drawn
   * bell each frame while the engine runs; the ribbon then joins the live
   * samples, so it stays on the bell, curls where the hull turned and thins out.
   */
  private exhaust(
    frame: SceneFrame,
    ship: Ship,
    pose: ShipPose,
    mesh: MeshEntry,
    identity: Readonly<Rgb>,
    dtMs: number,
    ignition: number,
    x: number,
    y: number,
    scale: number
  ): void {
    const outline = getKitHullOutline(ship.kitId);
    const bores = NOZZLE_BORE[ship.kitId];
    const level = pose.engine * ignition;
    const dt = dtMs / 1000;
    // Riding a contour faster than cruise stretches the tail and heats the engine toward violet.
    const boost = contourSpeedStrength(ship) * level;
    const plume = ENGINE_PLUME[ship.loadout.engine] ?? STOCK_PLUME;
    const life =
      (ENGINE_TRAIL.minLife +
        (ENGINE_TRAIL.maxLife - ENGINE_TRAIL.minLife) * level +
        (ENGINE_TRAIL.boostLife - ENGINE_TRAIL.maxLife) * boost) *
      plume.life;
    const flame = this.flame;
    // The heat never covers the crew hue: a partner's tail keeps its callsign at contour speed.
    for (const c of CHANNELS) {
      const hue = identity[c] + (CONTOUR_BOOST_LIGHT[c] - identity[c]) * boost * BOOST_TINT_MAX;
      flame[c] = hue + (PLUME_WHITE[c] - hue) * plume.heat * level;
    }
    const tint = this.tint;
    for (const c of CHANNELS) {
      tint[c] = flame[c] ** ENGINE_TRAIL.tintPower;
    }
    const exhaust = ENGINE_TRAIL.exhaustPerRadius * ship.r * (0.35 + 0.65 * level) * plume.speed;
    const carryX = ship.velocity.x * GAME.FPS * ENGINE_TRAIL.carry;
    const carryY = ship.velocity.y * GAME.FPS * ENGINE_TRAIL.carry;
    const running = level >= IDLE_LEVEL && dt > 0 && ignition > 0;
    // The poses this frame's samples are laid between: last frame's drawn pose and this one.
    const resumed = Number.isFinite(pose.lastX) && Number.isFinite(pose.lastTime);
    const fromX = resumed ? pose.lastX : x;
    const fromY = resumed ? pose.lastY : y;
    const turn = resumed ? wrapAngle(ship.angle - pose.lastAngle) : 0;
    const fromAngle = ship.angle - turn;
    const fromBank = resumed ? pose.lastBank : pose.bank;
    const span = resumed ? Math.max(0, frame.time - pose.lastTime) : 0;
    const steps = running
      ? Math.max(
          1,
          Math.min(
            ENGINE_TRAIL.maxSamplesPerFrame,
            Math.max(
              Math.ceil(dt * ENGINE_TRAIL.samplesPerSecond),
              Math.ceil(Math.abs(turn) * ENGINE_TRAIL.samplesPerRadian)
            )
          )
        )
      : 0;
    pose.lastX = x;
    pose.lastY = y;
    pose.lastAngle = ship.angle;
    pose.lastBank = pose.bank;
    pose.lastTime = frame.time;
    for (let n = 0; n < outline.nozzles.length; n++) {
      const nozzle = outline.nozzles[n] as { f: number; p: number };
      const trail = pose.trails[n] as NozzleTrail;
      this.placeOnHull(mesh, ship.angle, pose.bank, x, y, scale, nozzle.f, nozzle.p, BELL_HEIGHT);
      const bellX = this.corner[0];
      const bellY = this.corner[1];
      // A teleport (respawn, correction) starts a fresh ribbon instead of streaking across.
      const jumped =
        Number.isFinite(trail.lastX) &&
        Math.hypot(bellX - trail.lastX, bellY - trail.lastY) > ship.r * 4;
      trail.lastX = bellX;
      trail.lastY = bellY;
      if (ignition > 0) {
        // The bell's halo: a one-frame glow the bloom pass spreads, on at idle as a pilot light.
        const halo = ship.r * ENGINE_TRAIL.haloPerRadius * (0.45 + 0.55 * level) * plume.halo;
        frame.particles.spawn({
          x: bellX,
          y: bellY,
          vx: 0,
          vy: 0,
          t0: frame.time,
          life: Math.max(0.03, dt * 1.5),
          size0: halo,
          size1: halo,
          r: flame[0],
          g: flame[1],
          b: flame[2],
          a: (0.25 + 0.35 * level) * ignition,
          kind: PARTICLE_KIND.glow,
          drag: 0,
          seed: this.random(),
        });
      }
      const bore = (bores[n] ?? 0.12) * ship.r * plume.width;
      const halfWidth = bore * (0.55 + 0.45 * level) * (1 + 0.25 * boost);
      const alpha = ENGINE_TRAIL.alpha * (0.45 + 0.55 * level);
      // A fresh ribbon has no previous pose to fill in from: it starts at the bell.
      const fresh = jumped || trail.idle;
      for (let i = fresh ? steps : 1; i <= steps; i++) {
        const u = i / steps;
        const angle = fromAngle + turn * u;
        this.placeOnHull(
          mesh,
          angle,
          fromBank + (pose.bank - fromBank) * u,
          fromX + (x - fromX) * u,
          fromY + (y - fromY) * u,
          scale,
          nozzle.f,
          nozzle.p,
          BELL_HEIGHT
        );
        this.pushSample(
          trail,
          this.corner[0],
          this.corner[1],
          carryX - Math.cos(angle) * exhaust,
          carryY + Math.sin(angle) * exhaust,
          frame.time - (1 - u) * span,
          life,
          halfWidth,
          alpha,
          fresh && i === steps
        );
      }
      trail.idle = !running;
      this.ribbon(frame, trail, tint);
    }
  }

  private pushSample(
    trail: NozzleTrail,
    x: number,
    y: number,
    vx: number,
    vy: number,
    t0: number,
    life: number,
    halfWidth: number,
    alpha: number,
    starts: boolean
  ): void {
    const o = trail.head * SAMPLE;
    const s = trail.samples;
    s[o] = x;
    s[o + 1] = y;
    s[o + 2] = vx;
    s[o + 3] = vy;
    s[o + 4] = t0;
    s[o + 5] = life;
    s[o + 6] = halfWidth;
    s[o + 7] = alpha;
    s[o + 8] = starts ? 1 : 0;
    trail.head = (trail.head + 1) % ENGINE_TRAIL.maxSamples;
    trail.count = Math.min(trail.count + 1, ENGINE_TRAIL.maxSamples);
  }

  /** Join one nozzle's live samples, newest first, into ribbon segments. */
  private ribbon(frame: SceneFrame, trail: NozzleTrail, tint: Readonly<Rgb>): void {
    const s = trail.samples;
    const cap = ENGINE_TRAIL.maxSamples;
    const time = frame.time;
    let knots = 0;
    let live = 0;
    for (let i = 0; i < trail.count; i++) {
      const o = ((trail.head - 1 - i + cap) % cap) * SAMPLE;
      const age = Math.max(0, time - (s[o + 4] as number));
      const life = s[o + 5] as number;
      if (age >= life) {
        break;
      }
      live += 1;
      const px = particlePositionAt(s[o] as number, s[o + 2] as number, ENGINE_TRAIL.drag, age);
      const py = particlePositionAt(s[o + 1] as number, s[o + 3] as number, ENGINE_TRAIL.drag, age);
      const previous = knots - 1;
      const close =
        previous >= 0 &&
        Math.hypot(px - (this.knotX[previous] as number), py - (this.knotY[previous] as number)) <
          ENGINE_TRAIL.minKnotSpacing;
      if (!close) {
        this.knotX[knots] = px;
        this.knotY[knots] = py;
        this.knotSample[knots] = o;
        this.knotProgress[knots] = age / life;
        knots += 1;
      }
      // A sample that started a ribbon ends this one: nothing older joins it.
      if ((s[o + 8] as number) > 0) {
        break;
      }
    }
    // Older samples are spent or belong to a ribbon that already ended: forget them.
    trail.count = live;
    for (let k = 0; k + 1 < knots; k++) {
      this.knot(this.knotA, s, k, knots, tint);
      this.knot(this.knotB, s, k + 1, knots, tint);
      pushRibbonSegment(frame, this.knotA, this.knotB);
    }
  }

  /** Fill `out` with knot `k`: its place, the path's left normal there, width, heat and colour. */
  private knot(
    out: RibbonKnot,
    samples: Float64Array,
    k: number,
    knots: number,
    tint: Readonly<Rgb>
  ): void {
    const o = this.knotSample[k] as number;
    const progress = this.knotProgress[k] as number;
    const before = Math.max(0, k - 1);
    const after = Math.min(knots - 1, k + 1);
    const tx = (this.knotX[before] as number) - (this.knotX[after] as number);
    const ty = (this.knotY[before] as number) - (this.knotY[after] as number);
    const length = Math.hypot(tx, ty) || 1;
    out.x = this.knotX[k] as number;
    out.y = this.knotY[k] as number;
    out.nx = -ty / length;
    out.ny = tx / length;
    out.halfWidth = (samples[o + 6] as number) * plumeShape(progress);
    out.heat = Math.max(0, 1 - progress / ENGINE_TRAIL.coolShare);
    out.r = tint[0];
    out.g = tint[1];
    out.b = tint[2];
    out.alpha = (samples[o + 7] as number) * (1 - progress) ** 1.6;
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
