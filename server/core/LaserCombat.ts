import { isMirrorRock } from '../../shared/asteroidReflection';
import { pointsForRoidSize } from '../../shared/asteroidScale';
import {
  hullBoltBody,
  lootStopsBolts,
  probeBoltBody,
  satelliteBoltBody,
  spiderBoltBody,
} from '../../shared/boltBodies';
import { type BoltBody, boltLifeTicks, flyBolt } from '../../shared/boltFlight';
import { isCombatantImmune } from '../../shared/combat';
import { DAMAGE, GAME, LASER, SHIP } from '../../shared/constants/gameplay';
import { GLOWTOY } from '../../shared/glowtoy';
import { loadoutShotCooldown } from '../../shared/loadoutStats';
import {
  blastPush,
  inBlastRadius,
  inLootArmRange,
  isSmallRoid,
  LOOT_BLAST,
} from '../../shared/lootBlast';
import { breakDebris } from '../../shared/physics/fragments';
import { hullRadiusForKit } from '../../shared/shipKits';
import { SURVEY_PROBE } from '../../shared/surveyProbe';
import { WORLD } from '../../shared/world';
import type {
  AsteroidData,
  PlayerProjectileState,
  PlayerShotFired,
  Position,
  Velocity,
} from '../../shared-types';
import { spatialQueryBounds } from '../world/spatialQueryBounds';
import type { GameEntity } from './EntityManager';
import type { AppliedAsteroidHit, LaserCombatInputs } from './types';

export interface ServerLaser {
  id: string;
  ownerId: string;
  miningDamage: number;
  charged?: boolean;
  position: Position;
  velocity: Velocity;
  hasExploded: boolean;
  energy: number;
  bounces: number;
  age: number;
  /** The mirror rock it last bounced off. */
  leaving: string | undefined;
}

/** Something a shot may strike, and what the blow does to it. */
interface ShotTarget extends BoltBody {
  strike(): void;
}

/** 250 ms covers a delayed position packet at 30 Hz plus a brief browser/network hitch. */
const PLAYER_SHOOT_POSE_ALLOWANCE_MS = 250;
/** Bounded positional rounding/muzzle disagreement in addition to the movement allowance. */
const PLAYER_SHOOT_MUZZLE_SLOP = 8;

/** Authoritative shot admission, flight, contacts and delivery state. */
export class LaserCombat {
  private lasers: ServerLaser[] = [];
  /** Names each shot `laser-N` in the order this world fired them. */
  private laserSeq = 0;
  private pendingLootBlasts: Array<{
    lootId: string;
    position: Position;
    radius: number;
    shooterId: string;
  }> = [];
  private pendingShotSounds: Array<{ laser: ServerLaser; position: Position }> = [];
  private readonly shootBudgets = new WeakMap<GameEntity, { tokens: number; at: number }>();

  constructor(private readonly inputs: LaserCombatInputs) {}

  public projectiles(): PlayerProjectileState[] {
    return this.lasers
      .filter((laser) => !laser.hasExploded)
      .map((laser) => ({
        id: laser.id,
        ownerId: laser.ownerId,

        position: { ...laser.position },
        velocity: { ...laser.velocity },
        energy: laser.energy,
        bounces: laser.bounces,
        age: laser.age,
      }));
  }

  public drainShotSounds(): PlayerShotFired[] {
    return this.pendingShotSounds.splice(0).map(({ laser, position }) => ({
      id: laser.id,
      ownerId: laser.ownerId,
      position,
      ...(laser.charged === true ? { charged: true } : {}),
    }));
  }

  public drainLootBlasts() {
    return this.pendingLootBlasts.splice(0);
  }

  /**
   * Untrusted player wire entry point. Tests use spawn for server-authored shots.
   * Aim remains client-predicted, but ownership alone is not proof of a valid muzzle.
   */
  public spawnPlayer(
    ownerId: string,
    start: Position,
    velocity: Velocity,
    now = this.inputs.now()
  ): ServerLaser | null {
    const shooter = this.inputs.actors.getEntity(ownerId);
    if (
      !shooter ||
      this.inputs.charged.isCharging(shooter) ||
      shooter.furnaceTransit ||
      shooter.health <= 0 ||
      shooter.exploding ||
      shooter.respawnTimer !== undefined ||
      !Number.isFinite(now) ||
      !Number.isFinite(start?.x) ||
      !Number.isFinite(start?.y) ||
      !Number.isFinite(velocity?.x) ||
      !Number.isFinite(velocity?.y) ||
      !Number.isFinite(shooter.position.x) ||
      !Number.isFinite(shooter.position.y) ||
      !Number.isFinite(shooter.velocity.x) ||
      !Number.isFinite(shooter.velocity.y)
    ) {
      return null;
    }
    // Pose velocity is sampled before the client's final movement step. Use
    // that same current sample so a fast shot is not rejected after leaving a contour.
    const maxShipSpeed = Math.max(
      this.inputs.motion.legalSpeed(shooter),
      this.inputs.motion.legalSpeed(shooter, shooter.contourLock !== null, {
        x: shooter.position.x - shooter.velocity.x,
        y: shooter.position.y - shooter.velocity.y,
      })
    );
    const maxLaserSpeed = maxShipSpeed + LASER.SPEED / GAME.FPS;
    const muzzleRadius = (4 / 3) * hullRadiusForKit(shooter.kitId);
    const maxOriginDistance =
      muzzleRadius +
      PLAYER_SHOOT_MUZZLE_SLOP +
      maxShipSpeed * GAME.FPS * (PLAYER_SHOOT_POSE_ALLOWANCE_MS / 1000);
    if (
      Math.hypot(start.x - shooter.position.x, start.y - shooter.position.y) > maxOriginDistance ||
      // Match pose validation tolerance for floating-point mass-scaled caps.
      Math.hypot(velocity.x, velocity.y) > maxLaserSpeed + 1e-6 ||
      Math.hypot(shooter.velocity.x, shooter.velocity.y) > maxShipSpeed + 1e-6
    ) {
      return null;
    }
    // Sustained fire follows the kit cooldown and the mounted laser.
    const previous = this.shootBudgets.get(shooter);
    const rate = 1 / loadoutShotCooldown(shooter);
    const available = previous
      ? Math.min(SHIP.MAX_LASERS, previous.tokens + Math.max(0, now - previous.at) * rate)
      : SHIP.MAX_LASERS;
    if (available < 1) {
      return null;
    }
    const laser = this.spawn(ownerId, start, velocity);
    if (!laser) {
      return null;
    }
    this.shootBudgets.set(shooter, { tokens: available - 1, at: now });
    return laser;
  }

  /** Spawn a simulated shot for a player `shoot` or a server-authored test. */
  private spawn(ownerId: string, start: Position, velocity: Velocity): ServerLaser | null {
    const position = this.validatePosition(start);
    const vx = typeof velocity?.x === 'number' && Number.isFinite(velocity.x) ? velocity.x : NaN;
    const vy = typeof velocity?.y === 'number' && Number.isFinite(velocity.y) ? velocity.y : NaN;
    if (
      !position ||
      Math.hypot(position.x, position.y) > WORLD.radius ||
      !Number.isFinite(vx) ||
      !Number.isFinite(vy)
    ) {
      return null;
    }

    this.laserSeq += 1;
    const laser: ServerLaser = {
      id: `laser-${this.laserSeq}`,
      ownerId,
      miningDamage: this.inputs.mining.damageFor(ownerId),
      position: { x: position.x, y: position.y },
      velocity: { x: vx, y: vy },
      hasExploded: false,
      energy: 1,
      bounces: 0,
      age: 0,
      leaving: undefined,
    };
    this.lasers.push(laser);
    // Match bounded event queues; ability rings get their own single activation cue.
    if (this.pendingShotSounds.length >= 256) {
      this.pendingShotSounds.shift();
    }
    this.pendingShotSounds.push({ laser, position: { ...position } });
    return laser;
  }

  public shots(): readonly ServerLaser[] {
    return this.lasers;
  }

  /** Move live lasers and apply at most one break per asteroid / laser. */
  public advance(): AppliedAsteroidHit[] {
    const hits: AppliedAsteroidHit[] = [];
    if (this.lasers.length === 0) {
      return hits;
    }
    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const laser = this.lasers[i];
      if (laser === undefined) {
        continue;
      }
      laser.age++;
      if (laser.hasExploded || laser.age >= boltLifeTicks(laser.velocity)) {
        this.lasers.splice(i, 1);
        continue;
      }
      // Powered cargo ignores ordinary laser traffic; fragments join the shared
      // index as they split, before the next shot resolves.
      const hit = this.fly(laser, 1, (rock) => rock.boost?.phase !== 'burning');
      if (hit) {
        hits.push(hit);
      }
      if (laser.hasExploded) {
        this.lasers.splice(i, 1);
      }
    }

    return hits;
  }

  /** Resolve what a shot just fired already overlaps at the muzzle; it flies from the next tick. */
  public resolveSpawned(laserId: string): AppliedAsteroidHit[] {
    const index = this.lasers.findIndex((candidateLaser) => candidateLaser.id === laserId);
    const laser = this.lasers[index];
    if (!laser || laser.hasExploded || laser.age !== 0) {
      return [];
    }
    const hit = this.fly(laser, 0, () => true);
    if (laser.hasExploded) {
      this.lasers.splice(index, 1);
    }
    return hit ? [hit] : [];
  }

  /** Fly a shot for `ticks`, and settle whatever ends it. */
  private fly(
    laser: ServerLaser,
    ticks: number,
    include: (rock: AsteroidData) => boolean
  ): AppliedAsteroidHit | null {
    const reach = Math.hypot(laser.velocity.x, laser.velocity.y) * ticks + SURVEY_PROBE.RADIUS * 2;
    const nearby = this.inputs.rocks
      .spatialIndex()
      .query(spatialQueryBounds(laser.position, reach))
      .filter(include);
    const cargo = new Set(
      this.inputs.actors.getAllEntities().map((actor) => actor.harpoonTargetId)
    );
    const stop = flyBolt(
      laser,
      ticks,
      nearby.filter((rock) => !cargo.has(rock.id)),
      this.targetsNear(laser, reach, nearby),
      (rock, energy) => {
        this.inputs.rocks.recordMiningHit(rock.id, laser.ownerId);
        if (rock.phenomenon) {
          rock.phenomenon.energy = energy;
        }
      }
    );
    if (!stop) {
      return null;
    }
    laser.hasExploded = true;
    if (stop.kind === 'body') {
      stop.body.strike();
      return null;
    }
    return stop.kind === 'rock' ? this.strikeRock(laser, stop.rock, stop.at) : null;
  }

  /** Everything but the rocks that a shot flying `reach` px may strike; `rocks` carry probes. */
  private targetsNear(
    laser: ServerLaser,
    reach: number,
    rocks: readonly AsteroidData[]
  ): ShotTarget[] {
    const targets: ShotTarget[] = [];
    const add = (body: BoltBody, strike: () => void): void => {
      const dx = body.position.x - laser.position.x;
      const dy = body.position.y - laser.position.y;
      if (Math.hypot(dx, dy) <= reach + body.radius) {
        targets.push({ ...body, strike });
      }
    };
    const damage = (): number => DAMAGE.LASER_HIT * laser.energy;
    const owner = this.inputs.actors.getEntity(laser.ownerId);
    for (const body of this.inputs.hives.boltBodiesNear(laser.position, reach)) {
      add(body, () => {
        if (owner) {
          this.inputs.hives.hit(body.id, owner, damage(), this.inputs.now());
        }
      });
    }
    const spiders = this.inputs.terrain.getBodies();
    for (const host of [...rocks, ...spiders]) {
      if (host.probe) {
        add(probeBoltBody(host, host.probe), () => this.inputs.probes.damage(host.id, damage()));
      }
    }
    for (const spider of spiders) {
      add(spiderBoltBody(spider), () => this.inputs.terrain.strike(spider.id, damage()));
    }
    for (const crawler of this.inputs.crawlers.boltTargets()) {
      add(spiderBoltBody(crawler), () => this.inputs.crawlers.strike(crawler.id, damage()));
    }
    // The arm-range circle query is exact; explodeLoot re-checks before any blast.
    for (const loot of owner
      ? this.inputs.loot.queryCircle(owner.position, LOOT_BLAST.ARM_RANGE)
      : []) {
      if (lootStopsBolts(loot)) {
        add(loot, () => this.blastLoot(laser.ownerId, loot.id));
      }
    }
    for (const pickup of this.inputs.pickups.getAllPickups()) {
      const body = satelliteBoltBody(pickup);
      if (body) {
        add(body, () => this.inputs.pickups.damage(pickup.id, damage()));
      }
    }
    for (const hull of this.inputs.actors.getAllEntities()) {
      if (!isCombatantImmune(hull)) {
        add(hullBoltBody(hull.id, hull.position, hull.kitId), () => {
          const result = this.inputs.combat.directedHit(hull.id, 'ricochet', damage());
          if (result) {
            this.inputs.combat.emit(result);
          }
        });
      }
    }
    return targets;
  }

  /** A shot ended in `rock`, at the point `at` of its face. */
  private strikeRock(
    laser: ServerLaser,
    rock: AsteroidData,
    at: Position
  ): AppliedAsteroidHit | null {
    if (rock.glowtoy) {
      rock.glowtoy.charge = Math.min(1, rock.glowtoy.charge + laser.energy * GLOWTOY.laserCharge);
      return null;
    }
    if (isMirrorRock(rock)) {
      // It threw back all the bolts it could: this one bursts it.
      const result = this.inputs.mining.hit(rock.id, laser.ownerId, 'collision');
      return {
        applied: result.outcome === 'destroyed',
        outcome: result.outcome,
        asteroidId: rock.id,
        playerId: laser.ownerId,
        points: pointsForRoidSize(rock.size),
        newAsteroids: result.newAsteroids,
        origin: { ...rock.position },
        ...(result.outcome === 'destroyed' ? { debris: breakDebris(rock) } : {}),
      };
    }
    // Energized ricochets double one physical shot's metal chip; each logical shot
    // is still consumed once and terminal drops/score happen only once.
    let hit = this.inputs.mining.apply(rock.id, laser.ownerId, 'laser', laser.miningDamage);
    if (
      laser.charged !== true &&
      laser.energy >= 2 &&
      rock.material === 'metal' &&
      this.inputs.rocks.getAsteroid(rock.id)
    ) {
      hit = this.inputs.mining.apply(rock.id, laser.ownerId, 'laser', laser.miningDamage);
    }
    return hit.applied ? { ...hit, contact: at } : null;
  }

  private blastLoot(shooterId: string, lootId: string): void {
    const blast = this.explodeLoot(shooterId, lootId);
    if (blast.success && blast.origin) {
      this.pendingLootBlasts.push({
        lootId,
        position: { ...blast.origin },
        radius: LOOT_BLAST.RADIUS,
        shooterId,
      });
    }
  }

  /**
   * Shooting a drop consumes it and pushes nearby small asteroids. Crew hulls are safe.
   */
  private explodeLoot(
    playerId: string,
    lootId: string
  ): {
    success: boolean;
    origin?: Position;
    pushedAsteroidIds: string[];
  } {
    const empty = { success: false, pushedAsteroidIds: [] as string[] };
    const shooter = this.inputs.actors.getEntity(playerId);
    if (
      !shooter ||
      shooter.exploding ||
      shooter.health <= 0 ||
      shooter.respawnTimer !== undefined
    ) {
      return empty;
    }

    const loot = this.inputs.loot.get(lootId);
    if (!loot || !lootStopsBolts(loot) || !inLootArmRange(shooter.position, loot.position)) {
      return empty;
    }

    this.inputs.loot.remove(lootId);
    const origin = loot.position;
    const pushedAsteroidIds: string[] = [];

    // Blast reach is bounded: a rock qualifies only when `size <= SMALL_ROID_MAX`
    // and within `RADIUS + size`, so nothing beyond their sum can be pushed.
    for (const asteroid of this.inputs.rocks
      .spatialIndex()
      .query(spatialQueryBounds(origin, LOOT_BLAST.RADIUS + LOOT_BLAST.SMALL_ROID_MAX))) {
      if (
        asteroid.boost?.phase === 'burning' ||
        !isSmallRoid(asteroid.size) ||
        !inBlastRadius(origin, asteroid.position, asteroid.size)
      ) {
        continue;
      }
      const impulse = blastPush(origin, asteroid.position);
      asteroid.velocity.x += impulse.x;
      asteroid.velocity.y += impulse.y;
      pushedAsteroidIds.push(asteroid.id);
    }

    return { success: true, origin, pushedAsteroidIds };
  }

  private validatePosition(position: Position): Position | null {
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
      return null;
    }
    return { x: position.x, y: position.y };
  }

  public clearShots(): void {
    this.lasers = [];
  }
  public clearLootBlasts(): void {
    this.pendingLootBlasts = [];
  }
  public clearShotSounds(): void {
    this.pendingShotSounds = [];
  }
}
