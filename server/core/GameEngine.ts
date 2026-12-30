import type { WebSocket } from 'ws';
import { logger } from '../../setup/serverLogger';
import { GAME, ROID } from '../../shared/constants/gameplay';
import { EQUIPMENT_IDS } from '../../shared/equipment';
import { EMPTY_EXPLORATION, ExplorationMap } from '../../shared/exploration';
import { FurnaceField } from '../../shared/furnaceField';
import {
  CIVIC_LOTS,
  isTownSquareArrival,
  TOWN_GROUND,
  TOWN_HEARTH,
  townSquareSpawn,
} from '../../shared/furnaces';
import { consumeTickAccumulator, GAME_TICK_MS, MAX_TICK_DEBT_MS } from '../../shared/gameClock';
import { canRefitAt, LOADOUT_REFIT, type ShipLoadout } from '../../shared/loadout';
import { refitShip } from '../../shared/loadoutStats';
import { METEOR } from '../../shared/meteors';
import { chooseCrewSpawn } from '../../shared/player';
import { captureDiagnosticActorState } from '../../shared/stateDiagnostics';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain } from '../../shared/terrainField';
import type { Position, SatellitePickupData, ShipKitId, ToolTargetPose } from '../../shared-types';
import { serverPerformanceMetrics } from '../performanceMetrics';
import { SERVER_RELEASE_ID } from '../release';
import { CooperativeCampaign } from '../world/CooperativeCampaign';
import { MapAssets } from '../world/MapAssets';
import { RegionalAsteroidField } from '../world/RegionalAsteroidField';
import { readSavedWorld } from '../world/readSavedWorld';
import { WorldRemains } from '../world/WorldRemains';
import type { WorldPersistence, WorldPersistenceDiagnostics } from '../world/worldPersistence';
import { AsteroidField } from './AsteroidField';
import { AsteroidHitFeedback } from './AsteroidHitFeedback';
import { AsteroidLifecycle } from './AsteroidLifecycle';
import { AsteroidManager } from './AsteroidManager.ts';
import { AsteroidMining } from './AsteroidMining';
import { BeltCrawlerManager } from './BeltCrawlerManager';
import { BeltPhysics } from './BeltPhysics';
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
import { ImpactFeed } from './ImpactFeed';

import { LaserCombat, type ServerLaser } from './LaserCombat';
import { LootCollectionManager } from './LootCollectionManager';
import { LootManager } from './LootManager';
import { PilotLedger } from './PilotLedger';
import { PilotSessionLifecycle } from './PilotSessionLifecycle';
import { PlayerMotionService } from './PlayerMotionService';
import { RideWaves } from './RideWaves';
import { RNGService } from './RNGService';
import { RockFragments } from './RockFragments';
import { RockPasts } from './RockPasts';
import { RolyPolyManager } from './RolyPolyManager';
import { SatellitePickupField } from './SatellitePickupField';
import { SatellitePickupManager } from './SatellitePickupManager';
import { ServerClock, SteppedServerClock } from './ServerClock';
import { SettlementLedger } from './SettlementLedger';
import { ShipAbilityManager } from './ShipAbilityManager';
import { ShipDamage } from './ShipDamage';
import { SnapshotProjection } from './SnapshotProjection';
import { SpiderField } from './SpiderField';
import { SpiderPopulationBudget } from './SpiderPopulationBudget';
import { SurgeRings } from './SurgeRings';
import { SurveyProbeManager } from './SurveyProbeManager';
import { TerrainSpiderManager } from './TerrainSpiderManager';
import { ToolFlightManager } from './ToolFlightManager';
import { TownArrivals } from './TownArrivals';
import type {
  PilotArrival,
  PilotArrivalOutcome,
  PilotRestorePoint,
  SurveyProbeFrameInputs,
} from './types';
import { WorldCheckpointer } from './WorldCheckpointer';
import { WorldDiscovery } from './WorldDiscovery';
import { WorldHazards } from './WorldHazards';
import { WorldIds } from './WorldIds';
import { WorldPause } from './WorldPause';

const MAX_PENDING_LOOT_COLLECTIONS = 256;
/** One pipeline step: the frame number after the tick, and that frame's server time. */
type FrameStep = (frame: number, now: number) => void;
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
  public readonly asteroidField: AsteroidField;
  public readonly furnaceDeliveries: FurnaceDeliveryManager;
  private readonly asteroidMining: AsteroidMining;
  public readonly contactCombat: ContactCombat;
  private readonly rideWaves: RideWaves;
  public readonly civicTransactions: CivicTransactions;
  private readonly townArrivals: TownArrivals;
  private readonly entityManager: EntityManager;
  public readonly asteroidManager: AsteroidManager;
  public readonly asteroidLifecycle: AsteroidLifecycle;
  public readonly lootManager: LootManager;
  public readonly satellitePickupManager: SatellitePickupManager;
  public readonly satelliteField: SatellitePickupField;
  public readonly spiderManager: TerrainSpiderManager;
  private readonly spiderField: SpiderField;
  private readonly beltCrawlers = new BeltCrawlerManager((id) =>
    this.asteroidManager.getAsteroid(id)
  );
  private rngService: RNGService;
  /** Names the world's saved kinds of entity: rocks, point loot, bots and pilots. */
  public readonly entityIds: WorldIds;
  private collisionAuthority = new CollisionAuthority();
  private gameTime = 0;
  private gameLoopInterval: NodeJS.Timeout | null = null;
  /**
   * The pause steps are a declared list: the fleet spills its holds, then
   * transient combat and feedback clear, spiders suspend, and the final
   * checkpoint writes every awake sector in full, since nothing flushes
   * while paused. A pause requested inside a frame runs these after the
   * frame's last step, so that checkpoint also holds the frame's changes;
   * a frame that throws never reaches them.
   */
  public readonly pause = new WorldPause({
    humans: () => this.getPlayerCount(),
    pauseSteps: [
      () => this.bots.clear(),
      () => this.laserCombat.clearShots(),
      () => this.clearPendingFeedback(),
      () => this.spiderManager.suspend(),
      () => this.spiderField.clearPendingAttacks(),
      () => this.checkpointer.requestFullFlush(),
      () => this.checkpointer.checkpoint(),
    ],
    onArrival: () => this.ensureAmbientWorld(),
  });
  /** Every frame, paused or not, after the failed-commit check and the tick. */
  private readonly alwaysSteps: readonly FrameStep[] = [
    () => this.pilotSessions.forgetLapsed(),
    (_frame, now) => this.crewRescue.advance(now),
    (_frame, now) => this.hazards.advance(now),
  ];
  /** Every unpaused frame, in this order; the pause is checked once, before the first. */
  private readonly activeSteps: readonly FrameStep[] = [
    () => this.departAll(this.entityManager.getStalePlayerIds()),
    () => this.entityManager.updateExplosions(),
    () => this.logRespawns(this.entityManager.updateRespawns()),
    (_frame, now) => this.departAll(this.playerMotion.step(now)),
    () => this.bots.advance(),
    (frame) => this.chargedWeapons.advance(frame),
    (frame, now) => this.contourBridges.advance(frame, now),
    (frame, now) => this.furnaceTravel.advance(frame, now),
    () => this.abilities.advance(),
    (_frame, now) => this.surveyProbeManager.advance(now, this.probeFrameInputs),
    () => this.entityManager.updateHealthRegeneration(),
    (frame) => this.lootCollection.advance(frame),
    () => this.satelliteField.advance(),
    () => {
      this.toolStarts = this.toolFlights.captureStartPositions();
    },
    () => this.asteroidManager.updateMotion(this.toolFlights.hasOutboundFlight()),
    () => this.beltPhysics.advance(),
    () => this.asteroidManager.advanceFragments((rock) => this.asteroidLifecycle.remove(rock.id)),
    (_frame, now) => this.playerMotion.settleEarlyPoses(now),
    (frame, now) => this.hives.advance(frame, now),
    (frame) => this.rolyPolys.advance(frame),
    (frame) => this.glowtoys.advance(frame),
    (frame) => this.spiderField.advance(frame),
    () => this.resolveToolFlights(),
    () => this.furnaceDeliveries.advance(),
    (frame) => this.asteroidField.advanceFixtureSeeding(frame),
    () => this.asteroidHitFeedback.emit(this.laserCombat.advance()),
    () => this.contactCombat.advance(),
    (_frame, now) => this.surgeRings.advance(now),
    () => this.cargoOffload.advance(),
    (frame) => this.asteroidField.advanceRegions(frame),
    (frame) => this.checkpointOnCadence(frame),
  ];
  /** Pre-motion tool target poses, captured and consumed within one active frame. */
  private toolStarts: ReadonlyMap<string, ToolTargetPose> | undefined;
  private readonly probeFrameInputs: SurveyProbeFrameInputs;
  private lastTickAtMs = 0;
  /** When the previous clock step returned; the loop was free to read poses after it. */
  private lastTickFinishedAtMs = 0;
  private nextTickDueAtMs = 0;
  private tickAccumulatorMs = 0;
  public readonly cooperative: CooperativeCampaign;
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
      legalSpeed: (actor, locked, position) =>
        this.playerMotion.legalSpeed(actor, locked, position),
    },
    rocks: {
      spatialIndex: () => this.asteroidManager.spatialIndex(),
      getAsteroid: (id) => this.asteroidManager.getAsteroid(id),
      recordMiningHit: (id, owner) => this.asteroidManager.recordMiningHit(id, owner),
      turn: (rocks, change) => this.asteroidManager.turn(rocks, change),
    },
    mining: {
      damageFor: (owner) => this.asteroidMining.damageFor(owner),
      hit: (id, owner, cause) => this.asteroidMining.hit(id, owner, cause),
      apply: (id, owner, cause, damage) => this.asteroidMining.apply(id, owner, cause, damage),
    },
    probes: {
      damage: (id, damage) => this.surveyProbeManager.damage(id, damage),
    },
    terrain: {
      getBodies: () => this.spiderManager.getBodies(),
      strike: (id, damage) => this.spiderManager.strike(id, damage),
    },
    crawlers: {
      boltTargets: () => this.beltCrawlers.boltTargets(),
      strike: (id, damage) => this.beltCrawlers.strike(id, damage),
    },
    hives: {
      boltBodiesNear: (position, radius) => this.hives.boltBodiesNear(position, radius),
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
  public readonly playerMotion = new PlayerMotionService(
    (id, from, source, target, count) =>
      this.contourBridges.noteHop(id, from, source, target, count, this.gameTime),
    {
      flownFor: (tick, behind) => this.contactCombat.flownFor(tick, behind),
      ran: (tick) => tick <= this.gameTime,
      probe: (actor, pose, incoming, tick) =>
        this.contactCombat.poseContact(actor, pose, incoming, tick, false),
      commit: (actor, pose, incoming, tick) => {
        this.contactCombat.poseContact(actor, pose, incoming, tick, true);
      },
      flown: (actor, pose, tick) => this.rideWaves.follow(actor, pose, tick),
    }
  );
  public readonly furnaceTravel: FurnaceTravelManager;
  private departedPlayers: string[] = [];
  public readonly asteroidHitFeedback = new AsteroidHitFeedback();
  /** Physical contacts waiting for the next broadcast. */
  public readonly impacts = new ImpactFeed();
  private readonly beltPhysics: BeltPhysics;
  public readonly surgeRings: SurgeRings;

  private readonly bots: BotFleet;
  public readonly lootCollection: LootCollectionManager;
  public readonly abilities: ShipAbilityManager;
  public readonly toolFlights: ToolFlightManager;
  public readonly snapshots: SnapshotProjection;

  constructor(
    rngSeed?: number,
    private readonly serverClock = new ServerClock(),
    private readonly persistence?: WorldPersistence,
    private readonly localPlayground = false
  ) {
    const loaded = readSavedWorld(persistence);
    this.settlementLedger = new SettlementLedger(
      loaded?.world ? loaded.economy?.settlement : undefined
    );
    this.cooperative = new CooperativeCampaign(loaded?.cooperative);
    this.worldSeed = loaded?.world?.seed ?? rngSeed ?? TERRAIN.DEFAULT_SEED;
    this.worldStartedAt = loaded?.world?.startedAt ?? this.serverClock.now();
    this.rngService = new RNGService(this.worldSeed);
    this.entityIds = new WorldIds(loaded?.economy?.entityIds);
    this.regionalField = new RegionalAsteroidField(
      this.worldSeed,
      loaded?.sectors,
      loaded?.world?.asteroidBelt
    );
    if (loaded?.world) {
      this.furnaces.replaceLit(loaded.world.civicModules ?? []);
    }
    this.startChart(loaded?.world?.exploration);
    this.townArrivals = new TownArrivals({
      actors: () => this.entityManager.getAllEntities(),
      rocks: () => this.asteroidManager.spatialIndex(),
      level: () => this.settlementLedger.current().level,
    });
    this.entityManager = new EntityManager(
      this.rngService,
      () => this.getServerTime(),
      (ship) => this.townArrivals.settle(ship)
    );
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
      paused: () => this.pause.paused(),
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
    this.asteroidManager = new AsteroidManager(
      this.rngService,
      this.entityIds,
      new RockFragments(() => this.gameTime),
      new RockPasts(() => this.gameTime),
      this.furnaces,
      (rock) => {
        this.asteroidLifecycle.afterDestruction(rock);
      },
      // The saved mining history names the miner, so the miner is saved too.
      (minerId) => this.pilotLedger.retain(minerId)
    );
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
      isPaused: () => this.pause.paused(),
      now: () => this.getServerTime(),
    });
    this.lootManager = new LootManager(
      this.rngService,
      this.entityIds,
      () => this.getServerTime(),
      this.mapAssets
    );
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
      ids: this.entityIds,
      removePlayer: (id) => this.depart(id),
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
      hit: (id, meteor) => {
        this.impacts.recordMeteor(meteor);
        this.shipDamage.apply(id, 'asteroid', METEOR.damage);
      },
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
      ledger: this.pilotLedger,
      canTarget: (entity, asteroid, cargo) => this.toolFlights.canTarget(entity, asteroid, cargo),
      flownHull: (actorId, frame, out) => this.playerMotion.flownHullInto(actorId, frame, out),
      motionClientFlies: (actorId) => this.playerMotion.clientFlies(actorId),
      frame: () => this.gameTime,
      now: () => this.getServerTime(),
      revealArea: (position, range) => this.discovery.revealArea(position, range),
      maximumPendingEjections: MAX_PENDING_LOOT_COLLECTIONS,
    });
    this.probeFrameInputs = {
      rocks: this.asteroidManager,
      spiders: this.spiderManager,
      abilities: this.abilities,
    };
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
      // Deferred: the session lifecycle is constructed after CrewRescueManager and holds it.
      restorePoint: (id) => this.pilotSessions.restorePoint(id),
      withhold: (point, failure) => this.pilotSessions.withhold(point, failure),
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
      ledger: this.pilotLedger,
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
      serverNow: () => this.getServerTime(),
      frame: () => this.gameTime,
      asteroidHits: this.asteroidHitFeedback,
      impacts: this.impacts,
    });
    this.rideWaves = new RideWaves({
      actors: this.entityManager,
      rocks: this.asteroidManager,
      furnaces: this.furnaces,
      frame: () => this.gameTime,
    });
    this.beltPhysics = new BeltPhysics({
      actors: this.entityManager,
      rocks: this.asteroidManager,
      impacts: this.impacts,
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
      arrive: (id, run) => this.arrive(id, run),
      seedInteractions: () => this.asteroidField.seedFixtures(),
      latch: (failure) => this.pause.latch(failure),
    });

    this.checkpointer = new WorldCheckpointer({
      persistence,
      field: this.asteroidField,
      regional: this.regionalField,
      rocks: this.asteroidManager,
      actors: this.entityManager,
      ledger: this.pilotLedger,
      departed: this.pilotSessions,
      settlement: this.settlementLedger,
      loot: this.lootManager,
      bots: this.bots,
      campaign: this.cooperative,
      exploration: this.exploration,
      furnaces: this.furnaces,
      ids: this.entityIds,
      seed: this.worldSeed,
      startedAt: this.worldStartedAt,
      now: () => this.getServerTime(),
      frame: () => this.gameTime,
      stepped: this.serverClock instanceof SteppedServerClock,
    });

    this.snapshots = new SnapshotProjection({
      actors: this.entityManager,
      pickups: this.satellitePickupManager,
      furnaces: this.furnaces,
      campaign: this.cooperative,
      hives: this.hives,
      supply: this.supplyRestoration,
      hazards: this.hazards,
      rolyPolys: this.rolyPolys,
      bridges: this.contourBridges,
      settlement: this.settlementLedger,
      ledger: this.pilotLedger,
      assets: this.mapAssets,
      remains: this.remains,
      charged: this.chargedWeapons,
      regional: this.regionalField,
      exploration: this.exploration,
      rocks: this.asteroidManager,
      loot: this.lootManager,
      pause: this.pause,
      spiders: this.spiderField,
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
      this.lootManager.spawnEquipment(
        {
          x: TOWN_HEARTH.position.x + Math.cos(angle) * 550,
          y: TOWN_HEARTH.position.y + Math.sin(angle) * 550,
        },
        this.gameTime,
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
  private stepClock(nowMs?: number): number {
    this.admitFrame();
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
    this.admitFrame();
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
    this.gameTime++;
    this.runFrame(this.alwaysSteps, this.activeSteps, serverNow);
  }

  /**
   * Refuse a frame before it touches either clock: a latched commit failure,
   * a nested frame or a latched pause failure. Both frame kinds can reach the
   * pause's checkpoint, so both check the commit latch.
   */
  private admitFrame(): void {
    this.checkpointer.throwIfFailed();
    this.pause.admitFrame();
  }

  /**
   * Run one frame's declared lists: every always step, then the single pause
   * gate, then every active step in order. A departure that empties the world
   * only requests the pause, so the frame finishes unpaused and the pause,
   * with its final checkpoint, runs after the frame's last step.
   */
  private runFrame(
    always: readonly FrameStep[],
    active: readonly FrameStep[],
    serverNow: number
  ): void {
    const frame = this.gameTime;
    this.pause.frame(() => {
      for (const step of always) {
        step(frame, serverNow);
      }
      if (this.pause.paused()) {
        return;
      }
      for (const step of active) {
        step(frame, serverNow);
      }
    });
  }

  /**
   * Write-behind: everything that changed this second leaves the loop as one
   * batch. A commit still in flight means the next second carries the change.
   * A pending pause skips it: the pause's full checkpoint after this frame's
   * last step carries the same changes, so the frame pays for one checkpoint.
   * That holds only while this is the last active step: a step after it could
   * request the pause once this checkpoint has already run.
   */
  private checkpointOnCadence(frame: number): void {
    if (frame % WORLD_FLUSH_FRAMES === 0 && !this.pause.pending() && this.checkpointer.idle()) {
      this.checkpointer.checkpoint();
    }
  }

  /** Hand the pre-motion tool poses to post-motion contact exactly once. */
  private resolveToolFlights(): void {
    const starts = this.toolStarts;
    this.toolStarts = undefined;
    if (!starts) {
      throw new Error('tool poses consumed before capture');
    }
    this.toolFlights.advance(starts);
  }

  private depart(id: string): void {
    this.removePlayer(id);
    this.departedPlayers.push(id);
  }

  private departAll(ids: Iterable<string>): void {
    for (const id of ids) {
      this.depart(id);
    }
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

  private ensureAmbientWorld(): void {
    this.ensureSatellitePickups();

    // Asteroids are server-owned world state. A fresh active session must not
    // depend on a client initialization request to seed the belt.
    this.asteroidField.ensure();
  }

  /** Read-only snapshot for health checks and integration test barriers. */
  public getWorldSeedForTesting(): number {
    return this.worldSeed;
  }

  /**
   * Where the world's seeded random stream stands, for the determinism scenario: two runs that
   * agree on every row but drew a different number of times would still disagree here.
   */
  public randomStateForTesting(): number {
    return this.rngService.state();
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
      isPaused: this.pause.paused(),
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
    this.pause.holdForReset();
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
    this.impacts.clear();
  }

  /**
   * The crew's chart as this world opens with it: what a saved world charted, and Town Square, which
   * every pilot knows before the first has moved. Nobody discovers it, so nothing marks the moment.
   */
  private startChart(saved = EMPTY_EXPLORATION): void {
    this.exploration.restore(saved);
    this.exploration.reveal(TOWN_GROUND.position, TOWN_GROUND.radius);
  }

  // Clear ambient entities and pending combat without replacing player sessions.
  private clearWorldObjects(): void {
    // Clear the asteroid field
    this.asteroidManager.clearAsteroids();
    this.furnaceDeliveries.reset();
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
    this.satellitePickupManager.clear();
    this.spiderField.clear();
  }

  /** Atomic between-tick arrangement for the benchmark process's private control socket. */
  public prepareDiagnosticWorld(scenario: 'traversal' | 'combat'): void {
    this.clearWorldObjects();
    this.startChart();
    this.mapAssets.reset();
    this.clearTown();
    this.rngService.reset();
    this.asteroidField.createFixtures(scenario === 'combat' ? 80 : ROID.INITIAL_ROID_COUNT);
    this.asteroidField.seedFixtures();
    this.ensureSatellitePickups();
  }

  private resetGameState(): void {
    this.cooperative.reset();
    this.hives.reset();
    this.hazards.reset();
    this.supplyRestoration.reset();
    this.regionalField.reset();
    this.pilotLedger.reset();
    this.checkpointer.reset();
    this.asteroidField.restoreRegionalMode();
    this.clearWorldObjects();
    this.startChart();
    this.mapAssets.reset();
    this.clearTown();
    this.playerMotion.reset();
    this.pilotSessions.reset();
    this.bots.reset();
    this.chargedWeapons.clear();
    this.entityManager.clearAll();

    // Keep gameTime monotonic for the process lifetime. Zeroing it when the
    // last player leaves makes /health.world.gameTime look frozen on prod
    // between sessions; localhost stays connected so the tick appears fine.

    logger.debug('🧹 Game state reset - all entities and asteroids cleared');
  }

  // Entity operations
  /**
   * A sessionless arrival: the actor alone, with no credential. Joins and
   * resumes go through `pilotSessions`, which runs the same arrival with the
   * session inside it.
   */
  public addPlayer(
    id: string,
    name: string,
    ws: WebSocket,
    position?: Position,
    kitId?: ShipKitId
  ): GameEntity {
    return this.arrive(id, ({ place }) => ({
      ok: true,
      actor: place({ name, socket: ws, position, kitId }),
    })).actor;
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
   * so the final departure's checkpoint carries the capture. A removal only
   * ever pauses: it never re-admits sectors, so a departure inside a frame
   * while pilots remain costs that frame nothing. An AI ship's hold is
   * already spilled by BotFleet before it asks for this removal, and the
   * pause's own fleet clear spills the rest before that checkpoint.
   */
  public removePlayer(id: string): GameEntity | undefined {
    const entity = this.retireActor(id);
    this.pause.pauseIfEmpty();
    return entity;
  }

  /**
   * Run one pilot's whole arrival, a join or a saved resume, as a unit. An
   * in-frame arrival is refused before anything changes. If `run` throws or
   * returns a refusal, the one undo below drops the actor it placed and
   * pauses the world if that left it empty; a thrown error then propagates
   * unchanged. Steps that save anything (the credential's ledger row) come
   * last in `run`, so an undone arrival saves nothing of itself.
   */
  private arrive<T extends PilotArrivalOutcome>(id: string, run: (arrival: PilotArrival) => T): T {
    this.pause.admitArrival();
    // Set once `place` finds the id free: whatever the registry then holds
    // under it is this arrival's, even if the registry threw after storing it.
    // It records the pilot as saved before the arrival placed anything.
    let claim: PilotRestorePoint | undefined;
    const arrival: PilotArrival = {
      vacate: () => {
        if (claim) {
          throw new Error('An arrival vacates its id before placing its actor');
        }
        if (this.getPlayer(id)) {
          this.retireActor(id);
        }
      },
      place: ({ name, socket, position, kitId }) => {
        const spawn = this.choosePilotSpawn(position);
        claim = this.getPlayer(id) === undefined ? this.pilotSessions.restorePoint(id) : undefined;
        const entity = this.entityManager.addPlayer(id, name, socket, spawn, kitId);
        if (this.localPlayground) {
          entity.score = 5_000;
        }
        this.pause.arrived();
        // Only now are the rocks around the ring awake. A pilot back in the field stays where it left.
        if (isTownSquareArrival(entity.position)) {
          this.townArrivals.settle(entity);
        }
        return entity;
      },
    };
    let outcome: T;
    try {
      outcome = run(arrival);
    } catch (error) {
      this.abandonArrival(claim);
      throw error;
    }
    if (!outcome.ok) {
      this.abandonArrival(claim);
    }
    return outcome;
  }

  /**
   * Undo a failed or refused arrival: drop whatever it registered under the
   * id it claimed, without capturing it, since a half-restored hull would
   * overwrite the pilot's saved record, then pause the world if that left it
   * empty. A cleanup failure is logged here and latched, as a failed pause
   * latches itself: the next frame stops the server rather than run a world
   * a half-made pilot keeps awake, and the pilot is withheld at the claim's
   * restore point, so the crash path's shutdown flush cannot capture that
   * pilot over its saved row. The caller rethrows the arrival's own error.
   */
  private abandonArrival(claim: PilotRestorePoint | undefined): void {
    if (claim !== undefined && this.getPlayer(claim.id)) {
      try {
        this.pilotSessions.abandon(claim.id);
        this.entityManager.removeEntity(claim.id);
      } catch (cleanupError) {
        logger.error('❌ A failed arrival could not be undone:', cleanupError);
        this.pilotSessions.withhold(
          claim,
          new Error('A failed arrival could not be undone', { cause: cleanupError })
        );
        return;
      }
    }
    try {
      this.pause.pauseIfEmpty();
    } catch (pauseError) {
      // WorldPause latched it, so the next frame stops the server with it.
      logger.error('❌ The world failed to pause after a failed arrival:', pauseError);
    }
  }

  /** Departure cleanup and the registry entry; the caller owns the pause check. */
  private retireActor(id: string): GameEntity | undefined {
    if (this.getPlayer(id)?.botRole && !this.bots.isDeparting(id)) {
      // Only the fleet spills a hold and drops its own entry; any other
      // removal would destroy the cargo and leave a ghost bot advancing.
      throw new Error(`AI ship ${id} can only be removed by its fleet`);
    }
    this.pilotSessions.depart(id);
    return this.entityManager.removeEntity(id);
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

  /** Opens the refit launch window for a pilot that just joined (`LOADOUT_REFIT`). */
  public markLaunch(actor: GameEntity): void {
    actor.launchedAtFrame = this.gameTime;
  }

  /**
   * Mount `loadout` on pilot `id`. Returns why it was refused, or undefined
   * once it is mounted. Only a docked pilot, or one still in its launch window,
   * may refit; a downed, exploding or travelling ship may not.
   */
  public refit(id: string, loadout: ShipLoadout): string | undefined {
    const actor = this.entityManager.getEntity(id);
    if (!actor || actor.exploding || actor.health <= 0 || actor.furnaceTransit) {
      return LOADOUT_REFIT.AWAY;
    }
    const sinceLaunch =
      actor.launchedAtFrame === undefined ? Infinity : this.gameTime - actor.launchedAtFrame;
    if (!canRefitAt(actor.position, sinceLaunch)) {
      return LOADOUT_REFIT.AWAY;
    }
    refitShip(actor, loadout);
    return undefined;
  }

  public getPlayerBySocket(ws: WebSocket): GameEntity | undefined {
    return this.entityManager.getEntityBySocket(ws);
  }

  public getAllPlayers(): GameEntity[] {
    return this.entityManager.getHumanPlayers();
  }

  public getPlayerCount(): number {
    return this.getAllPlayers().length;
  }

  /** Keep the pickup field alive for every active arena. */
  private ensureSatellitePickups(): SatellitePickupData[] {
    if (this.pause.paused() || this.getPlayerCount() === 0) {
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

  private clearTown(): void {
    this.settlementLedger.reset();
    this.furnaces.replaceLit([]);
  }
}
