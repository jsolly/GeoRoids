import type { WebSocket } from 'ws';
import { logger } from '../../setup/serverLogger';
import { SHIP, WIRE_PALETTE } from '../../shared/constants/gameplay';
import {
  calculateHealthRegenDelayFrames,
  calculateHealthRegenPerFrame,
} from '../../shared/constants/health';
import { townSquareSpawn } from '../../shared/furnaces';
import { type ShipLoadout, STOCK_LOADOUT } from '../../shared/loadout';
import { tickAbilityHost } from '../../shared/shipAbilities';
import { applyShipMass, GROWTH, resetShipMass } from '../../shared/shipGrowth';
import { applyShipKitStats, DEFAULT_SHIP_KIT_ID } from '../../shared/shipKits';
import type {
  BotRole,
  ContourLockState,
  EquipmentId,
  FurnaceTransit,
  HaulerUtilityId,
  PlayerMotionState,
  Position,
  RescueState,
  ScoutUtilityId,
  ShipKitId,
  TowCable,
  UtilityFlight,
  Velocity,
} from '../../shared-types';
import type { RNGService } from './RNGService';

/** Authoritative live ship state; GameEngine owns persisted pilot progress. */
export interface GameEntity {
  botRole?: BotRole;
  downedUntil?: number | null;
  rescue?: RescueState | null;
  navigationAssistFrames?: number;
  contourDraftFrames?: number;
  contourTransit?: {
    from: Position;
    to: Position;
    target: import('../../shared-types').ContourLockState;
    frame: number;
  };

  furnaceTransit?: FurnaceTransit | null;
  silk?: number;
  equipment?: EquipmentId[];
  id: string;
  name: string;
  type: 'player';
  position: Position;
  velocity: Velocity;
  knockbackVelocityLimit?: number;
  angle: number;
  exploding: boolean;
  thrusting: boolean;
  contourLock: ContourLockState | null;
  color: string;
  cargo: number;
  /** Session cumulative accepted cargo deposits; independent of bank spending. */
  bankedCargo?: number;
  purchases: string[];
  score: number;
  health: number;
  maxHealth: number;
  /** Frames remaining before server-authoritative health regeneration resumes. */
  healthRegenTimer: number;

  mass: number;
  lastUpdate: number;
  respawnTimer?: number;
  spawnProtectionTimer?: number;
  /** Client map/tool-picker hold: freeze, skip collisions, then blink on release. */
  overlayHold?: boolean;
  ws?: WebSocket;
  explodeTime?: number;
  kitId: ShipKitId;
  abilityCooldownFrames: number;
  /** The whole length of the running recharge (`startAbilityRecharge`). */
  abilityRechargeFrames: number;
  abilityActiveFrames: number;
  /** The last tool command read from this pilot's current socket, done or refused. */
  toolAck: number;

  harpoonTargetId: string | null;
  harpoonLatchPos?: Position;
  /**
   * The attached tow cable: made by `attachTowCable` (`shared/physics/towSpring.ts`), dropped by
   * `pullHarpoonTarget` (`shared/shipAbilities.ts`), sent on every snapshot row.
   */
  towCable: TowCable | null;
  utilityFlight?: UtilityFlight | null;
  haulerUtility?: HaulerUtilityId;
  scoutUtility?: ScoutUtilityId;
  /** The mounted modules; saved with the pilot and sent on its row. */
  loadout: ShipLoadout;
  /** The frame this pilot last joined: a refit is open for a short launch window after it. */
  launchedAtFrame?: number;
  tapExtractFrames?: number;
  tapExtractCompleted?: boolean;
  /** Environmental cause of the current death (cleared on respawn). */
  deathCause?: string;
  playerMotion?: PlayerMotionState;
}

export class EntityManager {
  private entities = new Map<string, GameEntity>();
  private rng: RNGService;
  private readonly now: () => number;
  private readonly settleInTown: (entity: GameEntity) => void;

  /** `settleInTown` moves a ship just put on the town ring clear of other ships and rocks. */
  constructor(
    rngService: RNGService,
    now: () => number,
    settleInTown: (entity: GameEntity) => void
  ) {
    this.rng = rngService;
    this.now = now;
    this.settleInTown = settleInTown;
  }

  // Entity management
  private addEntity(entity: GameEntity): void {
    this.entities.set(entity.id, entity);
    logger.debug('ENTITY', 'Entity added', { entityId: entity.id, entityType: entity.type });
  }

  public getEntity(entityId: string): GameEntity | undefined {
    return this.entities.get(entityId);
  }

  public getAllEntities(): GameEntity[] {
    return Array.from(this.entities.values());
  }

  public getHumanPlayers(): GameEntity[] {
    return this.getAllEntities().filter((actor) => actor.botRole === undefined);
  }

  public getEntityBySocket(ws: WebSocket): GameEntity | undefined {
    for (const entity of this.entities.values()) {
      if (entity.ws === ws) {
        return entity;
      }
    }
    return undefined;
  }

  public updateEntity(entityId: string, updates: Partial<GameEntity>): GameEntity | undefined {
    const entity = this.entities.get(entityId);
    if (!entity) {
      return undefined;
    }

    // Ignore any updates to id since it's the Map key
    const { id: ignoredId, ...allowedUpdates } = updates;

    // Validate and apply mass first so maxHealth/health follow growth.
    if (typeof allowedUpdates.mass === 'number' && Number.isFinite(allowedUpdates.mass)) {
      applyShipMass(entity, allowedUpdates.mass);
    }

    // Validate and apply maxHealth first
    if (typeof allowedUpdates.maxHealth === 'number' && Number.isFinite(allowedUpdates.maxHealth)) {
      entity.maxHealth = Math.max(1, allowedUpdates.maxHealth);
    }

    // Validate and apply health, clamped to [0, entity.maxHealth]
    if (typeof allowedUpdates.health === 'number' && Number.isFinite(allowedUpdates.health)) {
      const previousHealth = entity.health;
      entity.health = Math.max(0, Math.min(entity.maxHealth, allowedUpdates.health));
      if (entity.health < previousHealth) {
        entity.healthRegenTimer = calculateHealthRegenDelayFrames();
      }
    }

    // Apply remaining internal updates after validating health and mass.
    const {
      maxHealth: ignoredMaxHealth,
      health: ignoredHealth,
      mass: ignoredMass,
      healthRegenTimer: _ignoredHealthRegenTimer,

      ...otherUpdates
    } = allowedUpdates;
    Object.assign(entity, otherUpdates);

    // Update lastUpdate timestamp
    entity.lastUpdate = this.now();

    return entity;
  }

  public removeEntity(entityId: string): GameEntity | undefined {
    const entity = this.entities.get(entityId);
    if (entity) {
      this.entities.delete(entityId);
      logger.debug('ENTITY', 'Entity removed', { entityId, entityType: entity.type });
    }
    return entity;
  }

  public addPlayer(
    id: string,
    name: string,
    ws?: WebSocket,
    position?: Position,
    kitId?: ShipKitId
  ): GameEntity {
    if (this.entities.has(id)) {
      throw new Error(`Pilot ${id} already exists; resume it with its private token`);
    }

    const entity: GameEntity = {
      id,
      name,
      type: 'player',
      position: { x: position?.x ?? 0, y: position?.y ?? 0 },
      velocity: { x: 0, y: 0 },
      angle: 0,
      exploding: false,
      thrusting: false,
      contourLock: null,
      color: WIRE_PALETTE.REMOTE,
      cargo: 0,
      purchases: [],
      score: 0,
      health: 100,
      maxHealth: 100,
      healthRegenTimer: 0,

      mass: GROWTH.BASE_MASS,
      lastUpdate: this.now(),
      spawnProtectionTimer: SHIP.INVINCIBILITY_DURATION_FRAMES,
      ...(ws ? { ws } : {}),
      kitId: DEFAULT_SHIP_KIT_ID,
      abilityCooldownFrames: 0,
      abilityRechargeFrames: 0,
      abilityActiveFrames: 0,
      toolAck: 0,
      harpoonTargetId: null,
      towCable: null,
      loadout: STOCK_LOADOUT,
    };
    applyShipKitStats(entity, kitId ?? DEFAULT_SHIP_KIT_ID);

    this.addEntity(entity);
    return entity;
  }

  public addBot(id: string, position: Position): GameEntity {
    const actor = this.addPlayer(id, 'AI Worker', undefined, position, 'hauler');
    actor.botRole = 'worker';
    actor.color = '#65d6a4';
    return actor;
  }

  // Environmental damage is authoritative; unbounced crew lasers never enter this path.
  public damageEntity(entityId: string, damage: number): GameEntity | null {
    const entity = this.entities.get(entityId);
    if (!entity || entity.exploding || entity.health <= 0) {
      return null;
    }

    if (entity.overlayHold === true) {
      return null;
    }

    if (entity.spawnProtectionTimer !== undefined && entity.spawnProtectionTimer > 0) {
      return null;
    }

    const previousHealth = entity.health;
    const wasAlive = previousHealth > 0;
    entity.health = Math.max(0, entity.health - damage);
    if (entity.health < previousHealth) {
      entity.healthRegenTimer = calculateHealthRegenDelayFrames();
    }

    if (entity.health <= 0 && wasAlive) {
      entity.exploding = true;
      entity.explodeTime = SHIP.EXPLODE_DURATION_FRAMES;
      entity.contourLock = null;
    }

    entity.lastUpdate = this.now();
    return entity;
  }

  /**
   * Do not reset an existing countdown (that stacked a second wait and felt
   * like freeze-stick). Every pilot returns to flight.
   */
  public scheduleShipRespawn(entity: GameEntity): void {
    if (entity.respawnTimer !== undefined) {
      return;
    }
    entity.respawnTimer = SHIP.RESPAWN_DELAY_FRAMES;
  }

  // Shared ship explosion: tick the animation. Respawn is scheduled at death
  // for every ship; this only fills in if a kill path forgot to.
  public updateExplosions(): string[] {
    const finishedExploding: string[] = [];

    for (const [entityId, entity] of this.entities) {
      if (!entity.exploding || !entity.explodeTime || entity.explodeTime <= 0) {
        continue;
      }

      entity.explodeTime--;
      if (entity.explodeTime > 0) {
        continue;
      }

      entity.exploding = false;
      this.scheduleShipRespawn(entity);
      finishedExploding.push(entityId);
    }

    return finishedExploding;
  }

  // Shared ship respawn for all pilots.
  public updateRespawns(): string[] {
    const finishedRespawning: string[] = [];

    for (const [entityId, entity] of this.entities) {
      if (entity.respawnTimer !== undefined) {
        if (entity.respawnTimer > 0) {
          entity.respawnTimer--;
        }

        if (entity.respawnTimer === 0) {
          this.respawnShip(entity);
          finishedRespawning.push(entityId);
          logger.debug('ENTITY', 'Entity respawned', {
            entityId,
            entityType: entity.type,
            health: entity.health,
            position: entity.position,
            spawnProtection: entity.spawnProtectionTimer,
          });
          continue;
        }
      }

      if (entity.spawnProtectionTimer !== undefined) {
        if (entity.spawnProtectionTimer > 0) {
          entity.spawnProtectionTimer--;
        }

        if (entity.spawnProtectionTimer === 0) {
          delete entity.spawnProtectionTimer;
        }
      }
    }

    return finishedRespawning;
  }

  public updateHealthRegeneration(): number {
    let healedEntities = 0;

    for (const entity of this.entities.values()) {
      if (
        entity.exploding ||
        entity.health <= 0 ||
        entity.respawnTimer !== undefined ||
        entity.health >= entity.maxHealth
      ) {
        continue;
      }

      if (entity.healthRegenTimer > 0) {
        entity.healthRegenTimer--;
        continue;
      }

      const nextHealth = Math.min(
        entity.maxHealth,
        entity.health + calculateHealthRegenPerFrame(entity.maxHealth)
      );
      if (nextHealth === entity.health) {
        continue;
      }
      entity.health = nextHealth;
      entity.lastUpdate = this.now();
      healedEntities++;
    }

    return healedEntities;
  }

  private respawnShip(entity: GameEntity): void {
    delete entity.respawnTimer;
    resetShipMass(entity);
    applyShipKitStats(entity, entity.kitId);
    entity.health = entity.maxHealth;
    entity.healthRegenTimer = 0;

    entity.exploding = false;
    entity.contourLock = null;
    delete entity.explodeTime;
    delete entity.deathCause;

    // BotFleet places a revived worker beside a human.
    if (entity.botRole === undefined) {
      this.placeEntityInArena(entity);
    }
    delete entity.overlayHold;
    entity.spawnProtectionTimer = SHIP.INVINCIBILITY_DURATION_FRAMES;
  }

  private placeEntityInArena(entity: GameEntity): void {
    entity.position = townSquareSpawn(() => this.rng.random());
    this.settleInTown(entity);
    entity.angle = this.rng.random() * Math.PI * 2;
    entity.velocity = { x: 0, y: 0 };
    delete entity.knockbackVelocityLimit;
  }

  /**
   * Return stale player IDs for the engine to remove through its lifecycle.
   * EntityManager cannot perform that removal itself: the pilot's departure
   * cleanup (`PilotSessionLifecycle.depart`) and the pause transition both run
   * through `GameEngine.removePlayer`.
   */
  public getStalePlayerIds(): string[] {
    const now = this.now();
    const staleIds: string[] = [];

    for (const [entityId, entity] of this.entities) {
      if (entity.botRole === undefined && now - entity.lastUpdate > 30000) {
        staleIds.push(entityId);
      }
    }

    return staleIds;
  }

  public tickAbilityState(): void {
    for (const entity of this.entities.values()) {
      tickAbilityHost(entity);
    }
  }

  public clearAll(): void {
    this.entities.clear();
  }
}
