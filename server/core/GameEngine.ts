import type { WebSocket } from 'ws';
import { logger } from '../../setup/serverLogger';
import { GAME, ROID } from '../../shared/constants/gameplay';
import { EQUIPMENT_IDS } from '../../shared/equipment';
import { ExplorationMap } from '../../shared/exploration';
import { FurnaceField } from '../../shared/furnaceField';
import { CIVIC_LOTS, TOWN_HEARTH, townSquareSpawn } from '../../shared/furnaces';
import { consumeTickAccumulator, GAME_TICK_MS, MAX_TICK_DEBT_MS } from '../../shared/gameClock';
import { chooseCrewSpawn } from '../../shared/player';
import { GROWTH } from '../../shared/shipGrowth';
import { haulerUtilityOf, scoutUtilityOf } from '../../shared/shipUtilities';
import { captureDiagnosticActorState } from '../../shared/stateDiagnostics';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain, getTerrainSeed } from '../../shared/terrainField';
import { WORLD } from '../../shared/world';
import { hazardPhase } from '../../shared/worldHazards';
import type {
  AsteroidData,
  LootData,
  Position,
  SatellitePickupData,
  ServerEntityData,
  ServerGameState,
  ShipKitId,
} from '../../shared-types';
import { serverPerformanceMetrics } from '../performanceMetrics';
import { SERVER_RELEASE_ID } from '../release';
import type { AsteroidSpatialIndex } from '../world/AsteroidSpatialIndex';
import { CooperativeCampaign } from '../world/CooperativeCampaign';
import { MapAssets } from '../world/MapAssets';
import { RegionalAsteroidField } from '../world/RegionalAsteroidField';
import { WorldRemains } from '../world/WorldRemains';
import type { WorldPersistence, WorldPersistenceDiagnostics } from '../world/worldPersistence';
import { AsteroidField } from './AsteroidField';
import { AsteroidHitFeedback } from './AsteroidHitFeedback';
import { AsteroidLifecycle } from './AsteroidLifecycle';
import { AsteroidManager } from './AsteroidManager.ts';
import { AsteroidMining } from './AsteroidMining';
import { BeltCrawlerManager } from './BeltCrawlerManager';
import { BotFleet } from './BotFleet';
import { CargoOffloadManager } from './CargoOffloadManager';
import { ChargedWeaponManager } from './ChargedWeaponManager';
import { CivicTransactions } from './CivicTransactions';
import { CollisionAuthority } from './CollisionAuthority';
import { ContactCombat } from './ContactCombat';
import { CooperativeContourBridges } from './CooperativeContourBridges';
import { CooperativeSupplyRestoration } from './CooperativeSupplyRestoration';
import { CrewRescueManager } from './CrewRescueManager';
import { EntityManager, type GameEntity } from './EntityManager';
import { FurnaceDeliveryManager } from './FurnaceDeliveryManager';
import { FurnaceTravelManager } from './FurnaceTravelManager';
import { GameLoopHealth, type GameLoopHealthSnapshot } from './GameLoopHealth';
import { GlowtoyManager } from './GlowtoyManager';
import { HiveEncounters } from './HiveEncounters';

import { LaserCombat, type ServerLaser } from './LaserCombat';
import { LootCollectionManager } from './LootCollectionManager';
import { LootManager } from './LootManager';
import { PilotLedger } from './PilotLedger';
import { PilotSessionLifecycle } from './PilotSessionLifecycle';
import { PlayerMotionService } from './PlayerMotionService';
import { RNGService } from './RNGService';
import { RolyPolyManager } from './RolyPolyManager';
import { SatellitePickupField } from './SatellitePickupField';
import { SatellitePickupManager } from './SatellitePickupManager';
import { ServerClock } from './ServerClock';
import { SettlementLedger } from './SettlementLedger';
import { ShipAbilityManager } from './ShipAbilityManager';
import { ShipDamage } from './ShipDamage';
import { SpiderField } from './SpiderField';
import { SpiderPopulationBudget } from './SpiderPopulationBudget';
import { SurgeRings } from './SurgeRings';
import { SurveyProbeManager } from './SurveyProbeManager';
import { TerrainSpiderManager } from './TerrainSpiderManager';
import { ToolFlightManager } from './ToolFlightManager';
import { WorldCheckpointer } from './WorldCheckpointer';
import { WorldDiscovery } from './WorldDiscovery';
import { WorldHazards } from './WorldHazards';

const MAX_PENDING_LOOT_COLLECTIONS = 256;
/** World changes leave the loop once per second; a crash loses at most that window. */
const WORLD_FLUSH_FRAMES = GAME.FPS;
export class GameEngine {
  private readonly settlementLedger: SettlementLedger;
  public readonly checkpointer: WorldCheckpointer;
  private readonly exploration = new ExplorationMap();
  private readonly mapAssets = new MapAssets(this.exploration);
  public readonly discovery: WorldDiscovery;
  private readonly remains = new WorldRemains();
  private readonly glowtoys: GlowtoyManager;
  public readonly cargoOffload: CargoOffloadManager;
  private readonly rolyPolys: RolyPolyManager;
  public readonly furnaces = new FurnaceField();
  private readonly regionalField: RegionalAsteroidField;
  private readonly worldSeed: number;
  private readonly worldStartedAt: number;
  public readonly pilotLedger: PilotLedger;
  public readonly pilotSessions: PilotSessionLifecycle;
  private readonly asteroidField: AsteroidField;
  public readonly furnaceDeliveries: FurnaceDeliveryManager;
  public readonly asteroidMining: AsteroidMining;
  public readonly contactCombat: ContactCombat;
  public readonly civicTransactions: CivicTransactions;
  public readonly entityManager: EntityManager;
  private readonly asteroidManager: AsteroidManager;
  public readonly asteroidLifecycle: AsteroidLifecycle;
  private readonly lootManager: LootManager;
  public readonly satellitePickupManager: SatellitePickupManager;
  public readonly satelliteField: SatellitePickupField;
  private readonly spiderManager: TerrainSpiderManager;
  private readonly spiderField: SpiderField;
  private readonly beltCrawlers = new BeltCrawlerManager((id) => this.getAsteroid(id));
  private rngService: RNGService;
  private collisionAuthority = new CollisionAuthority();
  private gameTime = 0;
  private gameLoopInterval: NodeJS.Timeout | null = null;
  private isPaused: boolean = false; // Track if game is paused due to no players
  private lastTickAtMs = 0;
  /** When the previous clock step returned; the loop was free to read poses after it. */
  private lastTickFinishedAtMs = 0;
  private nextTickDueAtMs = 0;
  private tickAccumulatorMs = 0;
  private readonly cooperative: CooperativeCampaign;
  private readonly hives: HiveEncounters;
  private readonly hazards: WorldHazards;
  public readonly supplyRestoration: CooperativeSupplyRestoration;
  public readonly crewRescue: CrewRescueManager;
  public readonly shipDamage: ShipDamage;
  private clockPrimed: boolean = false;
  private readonly loopHealth = new GameLoopHealth(() => ({
    players: this.getPlayerCount(),
    persistence: this.persistence?.diagnostics(),
  }));
  private lastSimulationAtMs: number | undefined;
  public readonly laserCombat = new LaserCombat({
    actors: {
      getEntity: (id) => this.entityManager.getEntity(id),
      getAllEntities: () => this.entityManager.getAllEntities(),
    },
    charged: { isCharging: (actor) => this.chargedWeapons.isCharging(actor) },
    motion: {
      legalSpeed: (actor, now, locked, position) =>
        this.playerMotion.legalSpeed(actor, now, locked, position),
    },
    rocks: {
      spatialIndex: () => this.asteroidManager.spatialIndex(),
      getAsteroid: (id) => this.asteroidManager.getAsteroid(id),
      recordMiningHit: (id, owner) => this.asteroidManager.recordMiningHit(id, owner),
    },
    mining: {
      damageFor: (owner) => this.asteroidMining.damageFor(owner),
      hit: (id, owner, cause) => this.asteroidMining.hit(id, owner, cause),
      apply: (id, owner, cause, damage) => this.asteroidMining.apply(id, owner, cause, damage),
    },
    probes: {
      targetsIn: (hosts) => this.surveyProbeManager.targetsIn(hosts),
      damage: (id, damage) => this.surveyProbeManager.damage(id, damage),
    },
    terrain: {
      getBodies: () => this.spiderManager.getBodies(),
      findLaserHit: (start, end) => this.spiderManager.findLaserHit(start, end),
      getBody: (id) => this.spiderManager.getBody(id),
      resolveLaserHit: (start, end, damage) =>
        this.spiderManager.resolveLaserHit(start, end, damage),
    },
    crawlers: {
      findLaserHit: (start, end) => this.beltCrawlers.findLaserHit(start, end),
      getBody: (id) => this.beltCrawlers.getBody(id),
      resolveLaserHit: (start, end, damage) =>
        this.beltCrawlers.resolveLaserHit(start, end, damage),
    },
    hives: {
      targetsNear: (position, radius) => this.hives.targetsNear(position, radius),
      hit: (id, owner, damage, now) => this.hives.hit(id, owner, damage, now),
    },
    pickups: {
      getAllPickups: () => this.satellitePickupManager.getAllPickups(),
      damage: (id, damage) => this.satellitePickupManager.damage(id, damage),
    },
    loot: {
      queryCircle: (position, radius) => this.lootManager.queryCircle(position, radius),
      get: (id) => this.lootManager.get(id),
      remove: (id) => this.lootManager.remove(id),
    },
    combat: {
      directedHit: (id, cause, damage) => this.contactCombat.directedHit(id, cause, damage),
      emit: (result) => this.contactCombat.emit(result),
    },
    now: () => this.getServerTime(),
    frame: () => this.gameTime,
  });
  public readonly chargedWeapons: ChargedWeaponManager<ServerLaser>;
  private readonly surveyProbeManager = new SurveyProbeManager();
  private readonly contourBridges: CooperativeContourBridges;
  public readonly playerMotion = new PlayerMotionService((id, from, source, target, count) =>
    this.contourBridges.noteHop(id, from, source, target, count, this.gameTime)
  );
  public readonly furnaceTravel: FurnaceTravelManager;
  private departedPlayers: string[] = [];
  public readonly asteroidHitFeedback = new AsteroidHitFeedback();
  public readonly surgeRings: SurgeRings;

  private readonly bots: BotFleet;
  public readonly lootCollection: LootCollectionManager;
  public readonly abilities: ShipAbilityManager;
  public readonly toolFlights: ToolFlightManager;

  constructor(
    rngSeed?: number,
    private readonly serverClock = new ServerClock(),
    private readonly persistence?: WorldPersistence,
    private readonly localPlayground = false
  ) {
    // The saved world is read exactly once, here, before the loop starts.
    let loaded = persistence?.load();
    const saved = loaded?.world;
    if (persistence && saved && saved.generation !== WORLD.generation) {
      logger.warn('WORLD', 'Saved world generation does not match; resetting world', {
        savedGeneration: saved.generation,
        currentGeneration: WORLD.generation,
      });
      persistence.reset();
      loaded = undefined;
    }
    this.settlementLedger = new SettlementLedger(
      loaded?.world ? loaded.economy?.settlement : undefined
    );
    this.cooperative = new CooperativeCampaign(loaded?.cooperative);
    this.worldSeed = loaded?.world?.seed ?? rngSeed ?? TERRAIN.DEFAULT_SEED;
    this.worldStartedAt = loaded?.world?.startedAt ?? this.serverClock.now();
    this.rngService = new RNGService(this.worldSeed);
    this.regionalField = new RegionalAsteroidField(
      this.worldSeed,
      loaded?.sectors,
      loaded?.world?.asteroidBelt
    );
    if (loaded?.world) {
      this.furnaces.replaceLit(loaded.world.civicModules ?? []);
      this.exploration.restore(loaded.world.exploration);
    }
    this.entityManager = new EntityManager(this.rngService, () => this.getServerTime());
    this.rolyPolys = new RolyPolyManager(this.entityManager);
    this.pilotLedger = new PilotLedger({
      saved: loaded?.pilots ?? [],
      actors: this.entityManager,
      now: () => this.getServerTime(),
      settlementLedger: this.settlementLedger,
    });
    this.civicTransactions = new CivicTransactions({
      actors: this.entityManager,
      ledger: this.pilotLedger,
      settlement: this.settlementLedger,
      furnaces: this.furnaces,
      paused: () => this.isPaused,
    });
    this.contourBridges = new CooperativeContourBridges({
      actors: this.entityManager,
      motion: this.playerMotion,
    });
    this.chargedWeapons = new ChargedWeaponManager({
      actors: this.entityManager,
      frame: () => this.gameTime,
      fire: (ownerId, start, velocity) => this.laserCombat.spawnPlayer(ownerId, start, velocity),
    });
    this.surgeRings = new SurgeRings({ actors: this.entityManager, motion: this.playerMotion });
    this.asteroidManager = new AsteroidManager(this.rngService, this.furnaces, (rock) => {
      this.asteroidLifecycle.afterDestruction(rock);
    });
    this.asteroidLifecycle = new AsteroidLifecycle({
      rocks: this.asteroidManager,
      probes: this.surveyProbeManager,
      crawlers: this.beltCrawlers,
      surges: this.surgeRings,
      currentFrame: () => this.gameTime,
    });
    this.asteroidField = new AsteroidField({
      actors: this.entityManager,
      rocks: this.asteroidManager,
      regional: this.regionalField,
      probes: this.surveyProbeManager,
      isPaused: () => this.isPaused,
      now: () => this.getServerTime(),
    });
    this.lootManager = new LootManager(this.rngService, () => this.getServerTime(), this.mapAssets);
    this.discovery = new WorldDiscovery({
      exploration: this.exploration,
      loot: this.lootManager,
      assets: this.mapAssets,
    });
    this.cargoOffload = new CargoOffloadManager({
      actors: this.entityManager,
      furnaces: this.furnaces,
      awardPilotPoints: (id, points) => this.pilotLedger.awardPoints(id, points),
    });
    this.lootCollection = new LootCollectionManager({
      actors: this.entityManager,
      loot: this.lootManager,
      now: () => this.getServerTime(),
      ledger: this.pilotLedger,
      maximumPendingCollections: MAX_PENDING_LOOT_COLLECTIONS,
    });
    this.bots = new BotFleet({
      actors: this.entityManager,
      loot: this.lootManager,
      rocks: this.asteroidManager,
      furnaces: this.furnaces,
      removePlayer: (id) => {
        this.removePlayer(id);
        this.departedPlayers.push(id);
      },
      spawnPlayerLaser: (ownerId, start, velocity) =>
        this.laserCombat.spawnPlayer(ownerId, start, velocity),
    });
    this.lootManager.restorePoints(loaded?.economy?.pointLoot ?? []);
    this.glowtoys = new GlowtoyManager({
      actors: this.entityManager,
      field: this.asteroidManager.spatialIndex(),
      points: this.lootManager,
      markFieldDirty: () => this.regionalField.requestFullFlush(),
    });
    this.mapAssets.primeInitialLoot();
    this.satellitePickupManager = new SatellitePickupManager(this.rngService);
    this.satelliteField = new SatellitePickupField({
      actors: this.entityManager,
      pickups: this.satellitePickupManager,
      loot: this.lootManager,
      ledger: this.pilotLedger,
      paused: () => this.isPaused,
      now: () => this.getServerTime(),
    });
    this.spiderManager = new TerrainSpiderManager(
      () => this.rngService.random(),
      this.furnaces,
      (position) => this.remains.add('nest-remains', position, this.gameTime)
    );
    const population = new SpiderPopulationBudget({
      campaign: this.cooperative,
      spiders: this.spiderManager,
      crawlers: this.beltCrawlers,
    });
    this.spiderField = new SpiderField({
      actors: this.entityManager,
      terrain: this.spiderManager,
      crawlers: this.beltCrawlers,
      population,
      rocks: this.asteroidManager,
      regional: this.regionalField,
      loot: this.lootManager,
      satellites: this.satellitePickupManager,
      glowtoys: this.glowtoys,
    });
    this.hives = new HiveEncounters({
      campaign: this.cooperative,
      population,
      spiders: this.spiderManager,
      actors: this.entityManager,
    });
    this.hazards = new WorldHazards({
      campaign: this.cooperative,
      population,
      spiders: this.spiderManager,
      actors: this.entityManager,
      hit: (id) => this.shipDamage.apply(id, 'asteroid', 50),
    });
    this.abilities = new ShipAbilityManager({
      actors: this.entityManager,
      rocks: this.asteroidManager,
      pickups: this.satellitePickupManager,
      spiders: this.spiderManager,
      hives: this.hives,
      loot: this.lootManager,
      furnaces: this.furnaces,
      civic: this.civicTransactions,
      probes: this.surveyProbeManager,
      canTarget: (entity, asteroid, cargo) => this.toolFlights.canTarget(entity, asteroid, cargo),
      frame: () => this.gameTime,
      now: () => this.getServerTime(),
      revealArea: (position, range) => this.discovery.revealArea(position, range),
      maximumPendingEjections: MAX_PENDING_LOOT_COLLECTIONS,
    });
    this.furnaceTravel = new FurnaceTravelManager({
      actors: this.entityManager,
      furnaces: this.furnaces,
      motion: this.playerMotion,
      frame: () => this.gameTime,
      now: () => this.getServerTime(),
      abilities: this.abilities,
    });
    this.crewRescue = new CrewRescueManager({
      actors: this.entityManager,
      campaign: this.cooperative,
      motion: this.playerMotion,
      now: () => this.getServerTime(),
      charged: this.chargedWeapons,
      abilities: this.abilities,
      ledger: this.pilotLedger,
      // Deferred: ShipDamage is constructed after CrewRescueManager and holds it.
      terminalDeath: (actor, cause) => this.shipDamage.terminalDeath(actor, cause),
    });
    this.shipDamage = new ShipDamage({
      actors: this.entityManager,
      motion: this.playerMotion,
      rescue: this.crewRescue,
      campaign: this.cooperative,
      ledger: this.pilotLedger,
      loot: this.lootManager,
      charged: this.chargedWeapons,
      pickups: this.satellitePickupManager,
      remains: this.remains,
      abilities: this.abilities,
      serverNow: () => this.getServerTime(),
      currentFrame: () => this.gameTime,
    });
    this.toolFlights = new ToolFlightManager({
      actors: this.entityManager,
      rocks: this.asteroidManager,
      spiders: this.spiderManager,
      hives: this.hives,
      probes: this.surveyProbeManager,
      abilities: this.abilities,
      now: () => this.getServerTime(),
    });
    this.supplyRestoration = new CooperativeSupplyRestoration({
      actors: this.entityManager,
      campaign: this.cooperative,
      furnaces: this.furnaces,
      clock: this.serverClock,
      insertAsteroid: (rock) => this.asteroidLifecycle.insert(rock),
      revealArea: (position, range) => this.discovery.revealArea(position, range),
    });

    this.furnaceDeliveries = new FurnaceDeliveryManager({
      actors: this.entityManager,
      rocks: this.asteroidManager,
      furnaces: this.furnaces,
      hives: this.hives,
      supply: this.supplyRestoration,
      lifecycle: this.asteroidLifecycle,
      settlement: this.settlementLedger,
      awardPilotPoints: (id, points) => this.pilotLedger.awardPoints(id, points),
      savedPilotName: (id) => this.pilotLedger.savedName(id),
    });

    this.asteroidMining = new AsteroidMining({
      actors: this.entityManager,
      rocks: this.asteroidManager,
      deliveries: this.furnaceDeliveries,
      loot: this.lootManager,
      rng: this.rngService,
      currentFrame: () => this.gameTime,
    });

    this.contactCombat = new ContactCombat({
      actors: this.entityManager,
      motion: this.playerMotion,
      rocks: this.asteroidManager,
      mining: this.asteroidMining,
      damage: this.shipDamage,
      pickups: this.satellitePickupManager,
      collisions: this.collisionAuthority,
      spiders: this.spiderField,
      paused: () => this.isPaused,
      serverNow: () => this.getServerTime(),
      asteroidHits: this.asteroidHitFeedback,
    });

    this.pilotSessions = new PilotSessionLifecycle({
      actors: this.entityManager,
      motion: this.playerMotion,
      ledger: this.pilotLedger,
      campaign: this.cooperative,
      rescue: this.crewRescue,
      travel: this.furnaceTravel,
      abilities: this.abilities,
      charged: this.chargedWeapons,
      pickups: this.satellitePickupManager,
      now: () => this.getServerTime(),
      localPlayground: this.localPlayground,
      addActor: ({ id, name, socket, position, kitId }) =>
        this.addPlayer(id, name, socket, position, kitId),
      removeActor: (id) => this.removePlayer(id),
      seedInteractions: () => this.asteroidField.seedFixtures(),
    });

    this.checkpointer = new WorldCheckpointer({
      persistence,
      field: this.asteroidField,
      regional: this.regionalField,
      rocks: this.asteroidManager,
      actors: this.entityManager,
      ledger: this.pilotLedger,
      settlement: this.settlementLedger,
      loot: this.lootManager,
      bots: this.bots,
      campaign: this.cooperative,
      exploration: this.exploration,
      furnaces: this.furnaces,
      seed: this.worldSeed,
      startedAt: this.worldStartedAt,
      now: () => this.getServerTime(),
      frame: () => this.gameTime,
    });

    ensureTerrain(this.worldSeed);
    if (this.localPlayground) {
      this.prepareLocalPlayground();
    }
  }

  /** Development startup only. Keep saved player-built furnaces and normal collection rules. */
  private prepareLocalPlayground(): void {
    for (const lot of CIVIC_LOTS.filter((candidate) => candidate.parentId === TOWN_HEARTH.id).slice(
      0,
      3
    )) {
      this.furnaces.light(lot.id, 'Local test');
    }
    for (const [index, equipment] of EQUIPMENT_IDS.entries()) {
      const angle = (index * Math.PI * 2) / EQUIPMENT_IDS.length;
      this.dropEquipmentAt(
        {
          x: TOWN_HEARTH.position.x + Math.cos(angle) * 550,
          y: TOWN_HEARTH.position.y + Math.sin(angle) * 550,
        },
        equipment
      );
    }
    this.satellitePickupManager.createPickups();
  }

  /** Return epoch milliseconds from the process-monotonic server clock. */
  public getServerTime(): number {
    return this.serverClock.now();
  }

  /** Scalar read on the same clock that stamps authoritative snapshots. */
  public getSimulationClock(): { gameTime: number; serverTime: number } {
    return { gameTime: this.gameTime, serverTime: this.getServerTime() };
  }

  /** Scalar observations of the live field; does not wake sectors or read persistence. */
  public getAsteroidFieldStatus(): {
    mode: 'regional' | 'fixture';
    activeSectors: number;
    asteroids: number;
    players: number;
  } {
    return {
      mode: this.asteroidField.mode,
      activeSectors: this.regionalField.activeSectorCount(),
      asteroids: this.asteroidManager.getAsteroidCount(),
      players: this.getPlayerCount(),
    };
  }

  private simulationNow(nowMs?: number): number {
    const serverNow = nowMs ?? this.getServerTime();
    if (!Number.isFinite(serverNow) || serverNow < 0) {
      throw new RangeError('Game clock requires finite non-negative server time');
    }
    if (this.lastSimulationAtMs !== undefined && serverNow < this.lastSimulationAtMs) {
      throw new RangeError('Game clock moved backwards');
    }
    this.lastSimulationAtMs = serverNow;
    return serverNow;
  }

  // Game loop management
  public startGameLoop(): void {
    if (this.gameLoopInterval) {
      return; // Already running
    }

    this.lastTickAtMs = this.getServerTime();
    this.lastTickFinishedAtMs = this.lastTickAtMs;
    this.lastSimulationAtMs = this.lastTickAtMs;
    this.nextTickDueAtMs = this.lastTickAtMs + GAME_TICK_MS;
    this.tickAccumulatorMs = 0;
    this.clockPrimed = true;
    this.gameLoopInterval = setInterval(() => {
      this.stepClock();
    }, GAME_TICK_MS);
  }

  /**
   * Advance the monotonic clock and catch up missed simulation frames.
   * A blocked event loop used to increment gameTime once per late interval
   * fire, which froze explode/respawn and made /health.world.gameTime look stuck.
   */
  public stepClock(nowMs?: number): number {
    const serverNow = this.simulationNow(nowMs);
    if (!this.clockPrimed) {
      this.lastTickAtMs = serverNow;
      this.lastTickFinishedAtMs = serverNow;
      this.nextTickDueAtMs = serverNow + GAME_TICK_MS;
      this.clockPrimed = true;
      return 0;
    }
    const elapsed = serverNow - this.lastTickAtMs;
    this.lastTickAtMs = serverNow;
    // Blocked time starts once the tick is overdue: the scheduled idle before
    // the due time is when the loop normally reads queued poses.
    const blockedFrom = Math.max(this.lastTickFinishedAtMs, this.nextTickDueAtMs);
    if (elapsed <= 0) {
      if (serverPerformanceMetrics.enabled) {
        serverPerformanceMetrics.recordClock({
          timerLatenessMs: Math.max(0, serverNow - this.nextTickDueAtMs),
          catchupTicks: 0,
          debtMs: this.tickAccumulatorMs,
          discardedDebtMs: 0,
        });
      }
      return 0;
    }
    const timerLatenessMs = Math.max(0, serverNow - this.nextTickDueAtMs);
    this.nextTickDueAtMs = serverNow + GAME_TICK_MS;
    this.tickAccumulatorMs += elapsed;
    const { frames, remainingMs, discardedMs } = consumeTickAccumulator(this.tickAccumulatorMs);
    if (serverPerformanceMetrics.enabled) {
      serverPerformanceMetrics.recordClock({
        timerLatenessMs,
        catchupTicks: frames,
        debtMs: Math.min(this.tickAccumulatorMs, MAX_TICK_DEBT_MS),
        discardedDebtMs: discardedMs,
      });
    }
    this.tickAccumulatorMs = remainingMs;
    for (let i = 0; i < frames; i++) {
      this.advanceOneFrame(serverNow);
    }
    // One span per clock step: the late arrival plus a slow catch-up, during
    // which the loop could not read poses. Recording it before the poll phase
    // drains the queue lets those poses be credited, and steps never merge.
    const finished = nowMs ?? this.getServerTime();
    this.playerMotion.recordBlockedSpan(blockedFrom, finished);
    this.lastTickFinishedAtMs = finished;
    this.loopHealth.observe({
      blockedMs: finished - blockedFrom,
      catchupTicks: frames,
      discardedMs,
      now: finished,
      gameTime: this.gameTime,
    });
    return frames;
  }

  /** One 60 Hz frame: clock always ticks; combat/field only while a player is in. */
  public advanceOneFrame(nowMs?: number): void {
    const serverNow = this.simulationNow(nowMs);
    if (!serverPerformanceMetrics.enabled) {
      this.advanceOneFrameInternal(serverNow);
      return;
    }
    const startedAt = globalThis.performance.now();
    try {
      this.advanceOneFrameInternal(serverNow);
    } finally {
      serverPerformanceMetrics.recordTickDuration(globalThis.performance.now() - startedAt);
    }
  }

  private advanceOneFrameInternal(serverNow: number): void {
    this.checkpointer.throwIfFailed();
    this.gameTime++;
    this.crewRescue.advance(serverNow);
    this.hazards.advance(serverNow);
    if (this.isPaused) {
      return;
    }
    for (const id of this.entityManager.getStalePlayerIds()) {
      this.removePlayer(id);
      this.departedPlayers.push(id);
    }
    this.entityManager.updateExplosions();
    this.logRespawns(this.entityManager.updateRespawns());
    for (const id of this.playerMotion.step(serverNow)) {
      this.removePlayer(id);
      this.departedPlayers.push(id);
    }
    this.bots.advance(this.gameTime);
    this.chargedWeapons.advance(this.gameTime);
    this.contourBridges.advance(this.gameTime, serverNow);
    this.furnaceTravel.advance(this.gameTime, serverNow);
    this.abilities.advance();
    this.surveyProbeManager.advance(serverNow, {
      rocks: this.asteroidManager,
      spiders: this.spiderManager,
      abilities: this.abilities,
    });
    this.entityManager.updateHealthRegeneration();
    this.lootCollection.advance(this.gameTime);
    this.satelliteField.advance();
    const toolStartPositions = this.toolFlights.captureStartPositions();
    this.asteroidManager.updateMotion(this.toolFlights.hasOutboundFlight());
    this.hives.advance(this.gameTime, serverNow);
    this.rolyPolys.advance(this.gameTime);
    this.glowtoys.advance(this.gameTime);

    this.spiderField.advance(this.gameTime);
    this.toolFlights.advance(toolStartPositions);
    this.furnaceDeliveries.advance();
    this.asteroidField.advanceFixtureSeeding(this.gameTime);
    this.asteroidHitFeedback.emit(this.laserCombat.advance(serverNow));
    this.contactCombat.advance();
    this.surgeRings.advance(serverNow);
    this.cargoOffload.advance();
    this.asteroidField.advanceRegions(this.gameTime);
    // Write-behind: everything that changed this second leaves the loop as one
    // batch. A commit still in flight means the next second carries the change.
    if (this.gameTime % WORLD_FLUSH_FRAMES === 0 && this.checkpointer.idle()) {
      this.checkpointer.checkpoint();
    }
  }

  /** Combat pair + clock — scenario tests drive death→respawn without moving the belt. */
  public advanceCombatFrame(): void {
    this.gameTime++;
    this.crewRescue.advance(this.getServerTime());
    if (this.isPaused) {
      return;
    }
    this.entityManager.updateExplosions();
    this.logRespawns(this.entityManager.updateRespawns());
    this.abilities.advance();
    this.spiderField.advance(this.gameTime);
    this.entityManager.updateHealthRegeneration();
  }

  public stopGameLoop(): void {
    if (this.gameLoopInterval) {
      clearInterval(this.gameLoopInterval);
      this.gameLoopInterval = null;
    }
    this.lastTickAtMs = 0;
    this.lastTickFinishedAtMs = 0;
    this.nextTickDueAtMs = 0;
    this.tickAccumulatorMs = 0;
    this.clockPrimed = false;
    this.lastSimulationAtMs = undefined;
  }

  // Pause/resume functionality
  public updatePauseState(): void {
    const playerCount = this.getPlayerCount();

    if (playerCount === 0 && !this.isPaused) {
      this.isPaused = true;
      // Spill transient holds before the final-human checkpoint.
      this.bots.clear();
      logger.info('🔄 Game paused - no players online');
      this.laserCombat.clearShots();
      this.clearPendingFeedback();
      this.spiderManager.suspend();
      this.spiderField.clearPendingAttacks();
      // Nothing flushes while paused, so this write carries all deferred drift.
      this.checkpointer.requestFullFlush();
      this.checkpointer.checkpoint();
    } else if (playerCount > 0) {
      if (this.isPaused) {
        this.isPaused = false;
        logger.info('▶️ Game resumed - players are back online');
      }
      this.ensureAmbientWorld();
    }
  }

  private ensureAmbientWorld(): void {
    this.ensureSatellitePickups();

    // Asteroids are server-owned world state. A fresh active session must not
    // depend on a client initialization request to seed the belt.
    this.ensureAsteroidField();
  }

  public isGamePaused(): boolean {
    return this.isPaused;
  }

  /** Read-only snapshot for health checks and integration test barriers. */
  public getWorldSeedForTesting(): number {
    return this.worldSeed;
  }

  public getDiagnostics(): {
    isPaused: boolean;
    gameTime: number;
    players: number;
    asteroids: number;
    loot: number;
    satellitePickups: number;
    loop: GameLoopHealthSnapshot;
    persistence?: WorldPersistenceDiagnostics;
  } {
    const persistence = this.persistence?.diagnostics();
    return {
      isPaused: this.isPaused,
      gameTime: this.gameTime,
      players: this.getPlayerCount(),
      asteroids: this.asteroidManager.getAsteroidCount(),
      loot: this.lootManager.getCount(),
      satellitePickups: this.satellitePickupManager.getCount(),
      loop: this.loopHealth.snapshot(),
      ...(persistence ? { persistence } : {}),
    };
  }

  /**
   * Clear the persistent world explicitly for integration/E2E isolation.
   * Ordinary disconnects pause and preserve the world.
   */
  public resetForTesting(): void {
    const closeErrors: Error[] = [];
    for (const entity of this.entityManager.getAllEntities()) {
      if (entity.ws) {
        if (entity.ws.readyState === entity.ws.CLOSED) {
          continue;
        }
        try {
          entity.ws.close(1000, 'Test world reset');
        } catch (error) {
          closeErrors.push(
            new Error(`Failed to close socket for player ${entity.id}`, { cause: error })
          );
        }
      }
    }
    if (closeErrors.length > 0) {
      throw new AggregateError(closeErrors, 'Test world reset could not close every player socket');
    }
    this.persistence?.reset();
    this.resetGameState();
    this.loopHealth.reset();
    this.isPaused = true;
    this.rngService.reset();
  }

  /** State and earned rewards persist; missed sounds/notifications do not. */
  private clearPendingFeedback(): void {
    this.laserCombat.clearLootBlasts();
    this.lootCollection.clearPendingFeedback();
    this.abilities.clearPendingFeedback();
    this.laserCombat.clearShotSounds();
    this.satelliteField.clearPendingFeedback();
    this.furnaceDeliveries.clearPendingFeedback();
    this.surgeRings.clear();
  }

  // Clear ambient entities and pending combat without replacing player sessions.
  private clearWorldObjects(): void {
    // Clear the asteroid field
    this.asteroidManager.clearAsteroids();
    this.lootManager.clear();
    this.remains.clear();
    this.rolyPolys.clear();
    this.contourBridges.clear();
    this.glowtoys.clear();
    this.laserCombat.clearShots();
    this.surveyProbeManager.clear();
    this.departedPlayers = [];
    this.asteroidField.forgetFixtureDecoration();
    this.clearPendingFeedback();
    this.asteroidHitFeedback.clearPending();
    this.spiderField.clearPendingAttacks();
    this.satellitePickupManager.clear();
    this.spiderManager.clear();
    this.beltCrawlers.clear();
  }

  /** Atomic between-tick arrangement for the benchmark process's private control socket. */
  public prepareDiagnosticWorld(scenario: 'traversal' | 'combat'): void {
    this.clearWorldObjects();
    this.exploration.reset();
    this.mapAssets.reset();
    this.clearTown();
    this.rngService.reset();
    this.createAsteroids(scenario === 'combat' ? 80 : ROID.INITIAL_ROID_COUNT);
    this.asteroidField.seedFixtures();
    this.ensureSatellitePickups();
  }

  private resetGameState(): void {
    this.cooperative.reset();
    this.hives.reset();
    this.hazards.reset();
    this.supplyRestoration.reset();
    this.crewRescue.reset();
    this.laserCombat.clearFixtureEvidence();
    this.regionalField.reset();
    this.pilotLedger.reset();
    this.checkpointer.reset();
    this.asteroidField.restoreRegionalMode();
    this.clearWorldObjects();
    this.exploration.reset();
    this.mapAssets.reset();
    this.clearTown();
    this.playerMotion.reset();
    this.bots.reset();
    this.chargedWeapons.clear();
    this.entityManager.clearAll();

    // Keep gameTime monotonic for the process lifetime. Zeroing it when the
    // last player leaves makes /health.world.gameTime look frozen on prod
    // between sessions; localhost stays connected so the tick appears fine.

    logger.debug('🧹 Game state reset - all entities and asteroids cleared');
  }

  // Entity operations
  public addPlayer(
    id: string,
    name: string,
    ws: WebSocket,
    position?: Position,
    kitId?: ShipKitId
  ): GameEntity {
    const spawn = this.choosePilotSpawn(position);
    const entity = this.entityManager.addPlayer(id, name, ws, spawn, kitId);
    if (this.localPlayground) {
      entity.score = 5_000;
    }
    this.updatePauseState();
    return entity;
  }

  private choosePilotSpawn(requested?: Position): Position {
    if (!requested) {
      return townSquareSpawn(() => this.rngService.random());
    }
    return chooseCrewSpawn({
      previous: requested,
      random: () => this.rngService.random(),
    });
  }

  /**
   * Full removal. The pilot's session departs first, while the actor is still
   * registered; then the registry entry goes; the pause is re-evaluated last,
   * so the final departure's checkpoint carries the capture. An AI ship's hold
   * is already spilled by BotFleet before it asks for this removal, and the
   * pause's own fleet clear spills the rest before that checkpoint.
   */
  public removePlayer(id: string): GameEntity | undefined {
    if (this.getPlayer(id)?.botRole && !this.bots.isDeparting(id)) {
      // Only the fleet spills a hold and drops its own entry; any other
      // removal would destroy the cargo and leave a ghost bot advancing.
      throw new Error(`AI ship ${id} can only be removed by its fleet`);
    }
    this.pilotSessions.depart(id);
    const entity = this.entityManager.removeEntity(id);
    this.updatePauseState();
    return entity;
  }

  public drainDepartedPlayers(): string[] {
    return this.departedPlayers.splice(0);
  }

  public updatePlayer(id: string, updates: Partial<GameEntity>): GameEntity | undefined {
    const actor = this.getPlayer(id);
    if (actor?.furnaceTransit) {
      return actor;
    }
    return this.entityManager.updateEntity(id, updates);
  }

  public getPlayer(id: string): GameEntity | undefined {
    return this.entityManager.getEntity(id);
  }

  public getPlayerBySocket(ws: WebSocket): GameEntity | undefined {
    return this.entityManager.getEntityBySocket(ws);
  }

  public getAllPlayers(): GameEntity[] {
    return this.entityManager.getHumanPlayers();
  }

  public getSpiderField() {
    const field = this.spiderManager.snapshot();
    return { ...field, spiders: [...field.spiders, ...this.beltCrawlers.snapshot()] };
  }

  /** Deterministic arrangement hook for server scenarios and diagnostics. */
  public spawnTerrainSpider(position: Position, angle = 0) {
    return this.spiderManager.spawnSpider(position, angle);
  }

  public clearSpiderField(): void {
    this.spiderManager.clear();
    this.beltCrawlers.clear();
    this.spiderField.clearPendingAttacks();
  }

  public getPlayerCount(): number {
    return this.getAllPlayers().length;
  }

  public getAsteroid(asteroidId: string): AsteroidData | undefined {
    return this.asteroidManager.getAsteroid(asteroidId);
  }

  public getAllAsteroids(): AsteroidData[] {
    return this.asteroidManager.getAllAsteroids();
  }

  public getAsteroidSpatialIndex(): AsteroidSpatialIndex {
    return this.asteroidManager.spatialIndex();
  }

  public getAsteroidCount(): number {
    return this.asteroidManager.getAsteroidCount();
  }

  /**
   * Activate nearby sectors and regrow missing deposit slots out of sight.
   * Return newly loaded rows so joining pilots can receive them immediately.
   */
  public ensureAsteroidField(): AsteroidData[] {
    return this.asteroidField.ensure();
  }

  public createAsteroids(
    count: number,
    bounds: { radius: number } = { radius: WORLD.radius }
  ): AsteroidData[] {
    return this.asteroidField.createFixtures(count, bounds);
  }

  public getSatellitePickup(pickupId: string): SatellitePickupData | undefined {
    return this.satellitePickupManager.getAllPickups().find((pickup) => pickup.id === pickupId);
  }

  public getAllSatellitePickups(): SatellitePickupData[] {
    return this.satellitePickupManager.getAllPickups();
  }

  public getSatellitePickupCount(): number {
    return this.satellitePickupManager.getCount();
  }

  /** Park live pickups far from a test corridor so they cannot intercept shots. */
  public parkSatellitePickups(position: Position = { x: 20_000, y: 20_000 }): void {
    for (const snapshot of this.satellitePickupManager.getAllPickups()) {
      const pickup = this.satellitePickupManager.getPickup(snapshot.id);
      if (!pickup || pickup.state === 'broken') {
        continue;
      }
      pickup.position = { ...position };
      pickup.velocity = { x: 0, y: 0 };
      pickup.ownerId = null;
      if (pickup.state === 'orbiting' || pickup.state === 'stored') {
        pickup.state = 'loose';
      }
    }
  }

  /** Keep the pickup field alive for every active arena. */
  private ensureSatellitePickups(): SatellitePickupData[] {
    if (this.isPaused || this.getPlayerCount() === 0) {
      return [];
    }
    if (this.satellitePickupManager.getCount() > 0) {
      return [];
    }
    return this.satellitePickupManager.createPickups();
  }

  private logRespawns(ids: readonly string[]): void {
    for (const playerId of ids) {
      const entity = this.entityManager.getEntity(playerId);
      if (!entity) {
        continue;
      }
      logger.info('STATE', 'player_respawned', {
        releaseId: SERVER_RELEASE_ID,
        playerId,
        observedAt: Date.now(),
        gameTime: this.gameTime,
        state: captureDiagnosticActorState(entity),
      });
    }
  }

  public cooperativeEnabled(): boolean {
    return this.cooperative.activated;
  }

  // Game state
  public getGameState(): ServerGameState {
    return {
      ...this.getSnapshotState(),
      asteroids: this.asteroidManager.getAllAsteroids(),
      loot: this.lootManager.getAll(),
    };
  }

  public getNearbyLoot(position: Position): LootData[] {
    return this.lootManager.queryNearby(position);
  }

  public getSnapshotState(): Omit<ServerGameState, 'asteroids' | 'loot'> {
    return { ...this.getBroadcastState(), exploration: this.exploration.snapshot() };
  }

  public getExplorationSource(): Pick<ExplorationMap, 'atlasIdentity' | 'nextAtlasTile'> {
    return this.exploration;
  }

  public getBroadcastState(): Omit<ServerGameState, 'asteroids' | 'loot' | 'exploration'> {
    const allEntities = this.entityManager.getAllEntities();
    const satellitePickups = this.satellitePickupManager.getAllPickups();
    const moduleNames = new Map(
      this.furnaces.litModules().map((module) => [module.id, this.furnaces.displayName(module.id)])
    );
    const gameState = {
      serverTime: this.getServerTime(),
      cooperativeActive: this.cooperative.activated,
      ...(this.cooperative.activated
        ? {
            campaign: {
              projectValue: this.cooperative.get('project', 'deep-scanner')?.deliveredValue ?? 0,
              supplies: [
                ...new Set(
                  this.getAllPlayers().flatMap((p) =>
                    this.furnaces.nearby(p.position, WORLD.interestRadius).map((f) => f.id)
                  )
                ),
              ].flatMap((id) => {
                const row = this.cooperative.get('supply', id);
                return row != null ? [{ id, value: row.availableValue }] : [];
              }),
              hives: this.hives.snapshot(this.getServerTime()),
              commissioned: this.supplyRestoration.commissionedIds(),
              cleared: this.hives.clearedIds(),
              hazard: hazardPhase(this.getServerTime()),
              meteors: this.hazards.snapshot(),
            },
          }
        : {}),
      rolyPolys: this.rolyPolys.snapshot(),
      contourBridges: this.contourBridges.snapshot(this.gameTime),

      settlement: this.settlementLedger.current(),
      civicModules: [...this.furnaces.litModules()],
      mapAssets: [
        ...this.mapAssets.snapshot(satellitePickups, moduleNames),
        ...this.supplyRestoration.furnaceMapAssets(),
        ...this.hives
          .snapshot(this.getServerTime())
          .filter((h) => h.clearedAt !== null && h.commissionedAt === null)
          .map((h) => ({
            id: h.id,
            kind: 'foundation' as const,
            name: `Ruin · ${h.restoredValue}/9600`,
            position: h.position,
          })),
        ...this.remains.snapshot(this.gameTime),
      ],
      entities: allEntities.map(
        (entity) =>
          ({
            id: entity.id,
            ...(entity.botRole ? { botRole: entity.botRole } : {}),
            furnaceTransit: entity.furnaceTransit ?? null,
            downedUntil: entity.downedUntil ?? null,
            rescue: entity.rescue ?? null,
            crewSignal: entity.crewSignal ?? null,
            name: entity.name,
            type: entity.type,
            position: entity.position,
            velocity: entity.velocity,
            angle: entity.angle,
            exploding: entity.exploding,
            thrusting: entity.thrusting,
            ...(entity.contourLock ? { contourLock: { ...entity.contourLock } } : {}),
            color: entity.color,

            score: entity.score,
            cargo: entity.cargo,
            bankedCargo: entity.bankedCargo ?? 0,
            contourDraftFrames: entity.contourDraftFrames ?? 0,
            navigationAssistFrames: entity.navigationAssistFrames ?? 0,
            shieldFrames: entity.shieldFrames ?? 0,
            shieldCooldownFrames: entity.shieldCooldownFrames ?? 0,
            weaponChargeFrames: this.chargedWeapons.chargeFrames(entity, this.gameTime),
            purchases: [...entity.purchases],
            silk: entity.silk ?? 0,
            health: entity.health,
            maxHealth: entity.maxHealth,

            mass: entity.mass ?? GROWTH.BASE_MASS,
            ...(entity.respawnTimer !== undefined ? { respawnTimer: entity.respawnTimer } : {}),
            ...(entity.spawnProtectionTimer !== undefined
              ? { spawnProtectionTimer: entity.spawnProtectionTimer }
              : {}),
            kitId: entity.kitId,
            abilityCooldownFrames: entity.abilityCooldownFrames,
            abilityActiveFrames: entity.abilityActiveFrames,
            utilityFlight: entity.utilityFlight ?? null,

            ...(entity.harpoonTargetId !== undefined
              ? { harpoonTargetId: entity.harpoonTargetId }
              : {}),
            ...(entity.harpoonLatchPos !== undefined
              ? { harpoonLatchPos: entity.harpoonLatchPos }
              : {}),
            equipment: [...(entity.equipment ?? [])],
            ...(entity.kitId === 'hauler' ? { haulerUtility: haulerUtilityOf(entity) } : {}),
            ...(entity.kitId === 'scout' ? { scoutUtility: scoutUtilityOf(entity) } : {}),
            ...(entity.playerMotion !== undefined ? { playerMotion: entity.playerMotion } : {}),
          }) satisfies ServerEntityData
      ),
      satellitePickups,
      gameTime: this.gameTime,
      isPaused: this.isPaused,
      terrainSeed: getTerrainSeed(),
      spiderField: this.getSpiderField(),
      beltRecovery: this.regionalField.recoveryWarnings(this.getServerTime()),
    } satisfies Omit<ServerGameState, 'asteroids' | 'loot' | 'exploration'>;

    return gameState;
  }

  private clearTown(): void {
    this.settlementLedger.reset();
    this.furnaces.replaceLit([]);
  }

  public dropEquipmentAt(
    position: Position,
    equipment: import('../../shared-types').EquipmentId
  ): LootData {
    return this.lootManager.spawnEquipment(position, this.gameTime, equipment);
  }

  public getLoot(): LootData[] {
    return this.lootManager.getAll();
  }

  public getTerrainSeed(): number {
    return getTerrainSeed();
  }
}
