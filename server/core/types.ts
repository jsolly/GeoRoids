import type { WebSocket } from 'ws';
import type { ExplorationMap } from '../../shared/exploration';
import type { FurnaceField } from '../../shared/furnaceField';
import type {
  AsteroidData,
  BreakDebris,
  CooperativeRecord,
  CrewAction,
  MeteorState,
  Position,
  ResumeRefusal,
  RetryableResumeRefusal,
  ShipKitId,
} from '../../shared-types';
import type { CooperativeCampaign } from '../world/CooperativeCampaign';
import type { MapAssets } from '../world/MapAssets';
import type { RegionalAsteroidField } from '../world/RegionalAsteroidField';
import type { WorldRemains } from '../world/WorldRemains';
import type { PersistentPilot } from '../world/WorldStore';
import type { LoadedWorld } from '../world/worldPersistence';
import type { AsteroidHitFeedback } from './AsteroidHitFeedback';
import type { AsteroidLifecycle } from './AsteroidLifecycle';
import type { AsteroidHitOutcome, AsteroidManager } from './AsteroidManager';
import type { AsteroidMining } from './AsteroidMining';
import type { BeltCrawlerManager } from './BeltCrawlerManager';
import type { ChargedWeaponManager } from './ChargedWeaponManager';
import type { CollisionAuthority } from './CollisionAuthority';
import type { ContactCombat } from './ContactCombat';
import type { CooperativeContourBridges } from './CooperativeContourBridges';
import type { CooperativeSupplyRestoration } from './CooperativeSupplyRestoration';
import type { CrewRescueManager } from './CrewRescueManager';
import type { EntityManager, GameEntity } from './EntityManager';
import type { FurnaceDeliveryManager } from './FurnaceDeliveryManager';
import type { FurnaceTravelManager } from './FurnaceTravelManager';
import type { GlowtoyManager } from './GlowtoyManager';
import type { HiveEncounters } from './HiveEncounters';
import type { ImpactFeed } from './ImpactFeed';
import type { ServerLaser } from './LaserCombat';
import type { LootManager } from './LootManager';
import type { PilotLedger } from './PilotLedger';
import type { PlayerMotionService } from './PlayerMotionService';
import type { RNGService } from './RNGService';
import type { RolyPolyManager } from './RolyPolyManager';
import type { SatellitePickupManager } from './SatellitePickupManager';
import type { SettlementLedger } from './SettlementLedger';
import type { ShipAbilityManager } from './ShipAbilityManager';
import type { ShipDamage } from './ShipDamage';
import type { SpiderField } from './SpiderField';
import type { SpiderPopulationBudget } from './SpiderPopulationBudget';
import type { SurgeRings } from './SurgeRings';
import type { SurveyProbeManager } from './SurveyProbeManager';
import type { TerrainSpiderManager } from './TerrainSpiderManager';
import type { WorldHazards } from './WorldHazards';
import type { WorldPause } from './WorldPause';

export type RescueAction = Exclude<CrewAction, { kind: 'withdraw-supply' }>;

export interface CombatBroadcast {
  targetId: string;
  attackerId: string;
  damage: number;
  remainingHealth: number;

  isDestroyed: boolean;
  targetType: 'player';
}

export type CombatSink = (result: CombatBroadcast) => void;

export type ContactCombatInputs = {
  readonly actors: Pick<EntityManager, 'getEntity' | 'getAllEntities'>;
  readonly motion: Pick<
    PlayerMotionService,
    'releaseContourLock' | 'kick' | 'kickedVelocity' | 'clientFlies'
  >;
  readonly rocks: Pick<
    AsteroidManager,
    'spatialIndex' | 'getAsteroid' | 'turn' | 'courseOn' | 'coursesAt'
  >;
  readonly mining: Pick<AsteroidMining, 'apply'>;
  readonly damage: Pick<ShipDamage, 'apply'>;
  readonly pickups: Pick<SatellitePickupManager, 'getAllPickups' | 'damage'>;
  readonly collisions: Pick<
    CollisionAuthority,
    'collectAsteroidPickupHits' | 'collectShipAsteroidHits'
  >;
  readonly impacts: Pick<ImpactFeed, 'record'>;
  readonly spiders: Pick<SpiderField, 'drainAttacks' | 'isAttackActive'>;
  readonly serverNow: () => number;
  /** The current simulation tick, which pose ticks are measured against. */
  readonly frame: () => number;
  readonly asteroidHits: Pick<AsteroidHitFeedback, 'emit'>;
};

export type RideWavesInputs = {
  readonly actors: Pick<EntityManager, 'getAllEntities'>;
  readonly rocks: Pick<AsteroidManager, 'spatialIndex' | 'turn' | 'courseOn'>;
  readonly furnaces: Pick<FurnaceField, 'intakeAt'>;
  /** The current simulation tick, which pose ticks are measured against. */
  readonly frame: () => number;
};

export type BeltPhysicsInputs = {
  readonly actors: Pick<EntityManager, 'getAllEntities'>;
  readonly rocks: Pick<AsteroidManager, 'wakeAround' | 'collideAwake'>;
  readonly impacts: Pick<ImpactFeed, 'record'>;
};

export type ShipDamageOutcome =
  | { applied: false; isDestroyed: false; entity?: never }
  | { applied: true; isDestroyed: boolean; entity: GameEntity };

export type ShipDamageInputs = {
  readonly actors: Pick<EntityManager, 'getEntity' | 'damageEntity' | 'scheduleShipRespawn'>;
  readonly motion: Pick<PlayerMotionService, 'releaseContourLock' | 'invalidateLife'>;
  readonly rescue: Pick<CrewRescueManager, 'cancel' | 'down'>;
  readonly campaign: Pick<CooperativeCampaign, 'activated'>;
  readonly ledger: Pick<PilotLedger, 'capture'>;
  readonly loot: Pick<LootManager, 'spawnPoints'>;
  readonly charged: Pick<ChargedWeaponManager<ServerLaser>, 'cancel'>;
  readonly pickups: Pick<SatellitePickupManager, 'releaseOwner'>;
  readonly remains: Pick<WorldRemains, 'add'>;
  readonly abilities: Pick<ShipAbilityManager, 'cancelArmedBoost'>;
  readonly serverNow: () => number;
  readonly currentFrame: () => number;
};

export type CrewRescueInputs = {
  readonly actors: Pick<EntityManager, 'getEntity' | 'getHumanPlayers'>;
  readonly campaign: Pick<CooperativeCampaign, 'activated' | 'get' | 'set' | 'removeDowned'>;
  readonly motion: Pick<PlayerMotionService, 'invalidateLife'>;
  readonly now: () => number;
  readonly charged: Pick<ChargedWeaponManager<ServerLaser>, 'cancel'>;
  readonly abilities: Pick<ShipAbilityManager, 'cancelArmedBoost'>;
  readonly ledger: Pick<PilotLedger, 'capture' | 'retain'>;
  readonly terminalDeath: (actor: GameEntity, cause: string) => void;
  /** The pilot's saved state before a settlement changes it; see `PilotSessionLifecycle`. */
  readonly restorePoint: (id: GameEntity['id']) => PilotRestorePoint;
  /** Latch a failed settlement and hold the pilot at `point`; see `PilotSessionLifecycle`. */
  readonly withhold: (point: PilotRestorePoint, failure: Error) => void;
};

export type PilotLedgerInputs = {
  readonly saved: LoadedWorld['pilots'];
  readonly actors: Pick<EntityManager, 'getEntity'>;
  readonly now: () => number;
  readonly settlementLedger: Pick<SettlementLedger, 'addPoints'>;
};

export type PilotRegistration = {
  readonly actor: GameEntity;
  readonly tokenHash: PersistentPilot['tokenHash'];
  readonly clientReleaseId: string | undefined;
  /**
   * A new pilot's first registration (`PilotSessionLifecycle.join`): its row
   * stays in memory, unwritten, until it first has progress or a saved world
   * record names it (`PilotLedger.retain`).
   */
  readonly unsavedUntilProgress?: true;
};

export type PilotSessionInputs = {
  readonly actors: Pick<
    EntityManager,
    'getEntity' | 'getEntityBySocket' | 'getHumanPlayers' | 'scheduleShipRespawn'
  >;
  readonly motion: Pick<
    PlayerMotionService,
    | 'register'
    | 'liveOwner'
    | 'resume'
    | 'hasRoomFor'
    | 'invalidateLife'
    | 'transportClosed'
    | 'forgetActor'
  >;
  readonly ledger: Pick<
    PilotLedger,
    | 'findByTokenHash'
    | 'pilotsSharing'
    | 'saved'
    | 'rememberClientRelease'
    | 'recordRegistration'
    | 'capture'
    | 'released'
    | 'unsaved'
    | 'forgetUnsaved'
    | 'withhold'
    | 'withheld'
  >;
  readonly campaign: Pick<CooperativeCampaign, 'get' | 'holdDowned'>;
  readonly rescue: Pick<
    CrewRescueManager,
    'finishIfExpired' | 'restoreDowned' | 'transportClosed' | 'cancel'
  >;
  readonly travel: Pick<FurnaceTravelManager, 'finish'>;
  readonly abilities: Pick<ShipAbilityManager, 'cancelArmedBoost'>;
  readonly charged: Pick<ChargedWeaponManager<ServerLaser>, 'cancel'>;
  readonly pickups: Pick<SatellitePickupManager, 'releaseOwner'>;
  readonly now: () => number;
  readonly localPlayground: boolean;
  /**
   * Run `run`, one pilot's whole arrival under `id`, as a unit, between
   * frames. If it throws or returns a refusal, the actor it placed is dropped
   * without a capture and the world pauses if that left it empty, exactly
   * once; a thrown error then propagates unchanged.
   */
  readonly arrive: <T extends PilotArrivalOutcome>(
    id: GameEntity['id'],
    run: (arrival: PilotArrival) => T
  ) => T;
  readonly seedInteractions: () => void;
  /** Latch a failure no frame may run past; the next frame stops the server. */
  readonly latch: (failure: Error) => void;
};

/**
 * A pilot's saved state before an arrival or a downing settlement changes it:
 * its ledger row (token digest included) and its downing. A failure past
 * undoing puts both back and holds them there until the restart.
 */
export type PilotRestorePoint = {
  readonly id: GameEntity['id'];
  readonly pilot: Readonly<PersistentPilot> | undefined;
  readonly downed: Extract<CooperativeRecord, { kind: 'downed' }> | undefined;
};

/** What an arrival reports: a refusal is undone like a throw, without one. */
export type PilotArrivalOutcome = { readonly ok: boolean };

/** The engine steps an arrival may take inside `PilotSessionInputs.arrive`, in this order. */
export type PilotArrival = {
  /**
   * Retire an expired-grace actor the arriving id still holds, capturing its
   * last flight, without the pause check: the same pilot arrives in its
   * place, so a solo rejoin neither pauses nor resumes the world.
   */
  readonly vacate: () => void;
  /** Register the arriving pilot's actor, resume a paused world and seed its surroundings. */
  readonly place: (input: {
    readonly name: GameEntity['name'];
    readonly socket: WebSocket;
    readonly position: Position | undefined;
    readonly kitId: ShipKitId | undefined;
  }) => GameEntity;
};

/**
 * Who a join would make the pilot's holder, and how it may take the pilot.
 * `holder` is the page session id, or `legacy:` and the join's id for a
 * cached older client that sends no page session id.
 *
 * - `player`: Enter Universe or Play here; it always takes the pilot over.
 * - `automatic`: a reconnect; it resumes only a pilot this holder holds, one
 *   with no holder, or one whose holder departed `PILOT_HOLDER_MEMORY_MS` ago.
 * - `legacy`: an older client's join, which cannot say which kind it is and
 *   mints a new id on every Enter Universe. It resumes a pilot unless a
 *   current page (a page session holder) holds it: connected, or departed
 *   less than `PILOT_HOLDER_MEMORY_MS` ago. An older holder never blocks it,
 *   as on main, so an older tab's reload, kit change or return from the menu
 *   works even before its old socket closes, and a current tab's brief drop
 *   keeps its pilot.
 */
export type PilotClaim = {
  readonly kind: 'player' | 'automatic' | 'legacy';
  readonly holder: string;
};

export type PilotSessionJoin = {
  /** The new pilot's public id, which the server chose. */
  readonly id: GameEntity['id'];
  readonly name: GameEntity['name'];
  readonly socket: WebSocket;
  readonly position: Position | undefined;
  readonly kitId: ShipKitId | undefined;
  readonly clientReleaseId: string | undefined;
  /** The guest key the pilot is saved under; a fresh one when omitted. */
  readonly key?: string;
  /** Who holds the new pilot; a `player` claim when omitted. */
  readonly claim?: PilotClaim;
};

export type PilotSessionArrival =
  | { readonly ok: true; readonly actor: GameEntity; readonly resumeToken: string }
  | { readonly ok: false; readonly refusal: RetryableResumeRefusal; readonly error: string };

export type PilotSessionRegistration = {
  readonly actor: GameEntity;
  readonly socket: WebSocket;
  /** The guest key to save the pilot under; a fresh one when omitted. */
  readonly key?: string;
  readonly clientReleaseId?: string | undefined;
};

/**
 * A resume's outcome. A refusal's `refusal` says whether the key named no
 * pilot (`unmatched`), or why this join may not resume the pilot it names.
 */
export type PilotSessionResumeOutcome =
  | {
      readonly ok: true;
      readonly actor: GameEntity;
      readonly resumeToken: string;
      readonly supersededSocket?: WebSocket;
    }
  | {
      readonly ok: false;
      readonly refusal: ResumeRefusal | 'elsewhere';
      readonly error: string;
    };

export type PilotSessionResume = {
  /** The guest key. */
  readonly token: string;
  /** Who would hold the pilot; a `player` claim when omitted. */
  readonly claim?: PilotClaim;
  readonly socket: WebSocket;
  readonly requestedKit?: ShipKitId | undefined;
  readonly requestedName?: string | undefined;
  readonly clientReleaseId?: string | undefined;
};

export interface AppliedAsteroidHit {
  applied: boolean;
  outcome: AsteroidHitOutcome['outcome'];
  asteroidId: string;
  playerId: string;
  points: number;
  newAsteroids: AsteroidData[];
  origin?: Position;
  /** Where on the rock's rim a laser struck; absent for blows with no single contact point. */
  contact?: Position;
  /** Share of a surviving rock's health spent once this hit landed (0..1). */
  wear?: number;
  /** Set on both rocks of a towed-cargo smash. */
  smash?: true;
  /** A destroyed rock's motion and stuff, for the browsers' cosmetic debris. */
  debris?: BreakDebris;
}

export type AsteroidMiningInputs = {
  readonly actors: Pick<EntityManager, 'getEntity'>;
  readonly rocks: Pick<
    AsteroidManager,
    'getAsteroid' | 'registerLaserHit' | 'destroyFromCollision'
  >;
  readonly deliveries: Pick<FurnaceDeliveryManager, 'releaseTowsAttachedTo'>;
  readonly loot: Pick<LootManager, 'spawnTap' | 'spawnPoints' | 'spawnShard' | 'spawnEquipment'>;
  readonly rng: Pick<RNGService, 'random'>;
  readonly currentFrame: () => number;
};

export type AsteroidFieldInputs = {
  readonly actors: Pick<EntityManager, 'getHumanPlayers'>;
  readonly rocks: AsteroidManager;
  readonly regional: Pick<RegionalAsteroidField, 'update' | 'activeSectorCount'>;
  readonly probes: Pick<SurveyProbeManager, 'observerPositions'>;
  readonly isPaused: () => boolean;
  readonly now: () => number;
};

export type AsteroidLifecycleInputs = {
  readonly rocks: Pick<
    AsteroidManager,
    'addAsteroid' | 'updateAsteroid' | 'removeAsteroid' | 'spatialIndex'
  >;
  readonly probes: Pick<SurveyProbeManager, 'registerAsteroid' | 'unregister'>;
  readonly crawlers: Pick<BeltCrawlerManager, 'escapeDestroyedHost'>;
  readonly surges: Pick<SurgeRings, 'ignite'>;
  readonly currentFrame: () => number;
};

export type FurnaceDeliveryInputs = {
  readonly actors: Pick<EntityManager, 'getAllEntities' | 'getEntity'>;
  readonly rocks: Pick<AsteroidManager, 'getAsteroid' | 'boostedAsteroids'>;
  readonly furnaces: Pick<FurnaceField, 'intakeAt'>;
  readonly hives: Pick<HiveEncounters, 'ruinsNear'>;
  readonly supply: Pick<CooperativeSupplyRestoration, 'permitsDelivery' | 'recordDelivery'>;
  readonly lifecycle: Pick<AsteroidLifecycle, 'remove'>;
  readonly settlement: Pick<SettlementLedger, 'addOre'>;
  readonly awardPilotPoints: PilotLedger['awardPoints'];
  readonly savedPilotName: PilotLedger['savedName'];
};

export type WorldDiscoveryInputs = {
  readonly exploration: Pick<ExplorationMap, 'reveal'>;
  readonly loot: Pick<LootManager, 'queryExplorationCell'>;
  readonly assets: Pick<MapAssets, 'discovered'>;
};

export type ToolFlightInputs = {
  readonly actors: Pick<EntityManager, 'getAllEntities'>;
  readonly rocks: Pick<AsteroidManager, 'spatialIndex' | 'getAsteroid' | 'taken'>;
  readonly spiders: Pick<TerrainSpiderManager, 'getBodies'>;
  readonly hives: Pick<HiveEncounters, 'bodiesNear'>;
  readonly probes: Pick<SurveyProbeManager, 'advanceFlight' | 'pulseNow'>;
  readonly abilities: Pick<ShipAbilityManager, 'survey'>;
  readonly now: () => number;
};

export type SurveyProbeFrameInputs = {
  readonly rocks: Pick<AsteroidManager, 'getAsteroid' | 'spatialIndex'>;
  readonly spiders: Pick<TerrainSpiderManager, 'getBody'>;
  readonly abilities: Pick<ShipAbilityManager, 'survey'>;
};

export type SpiderPopulationInputs = {
  readonly campaign: Pick<CooperativeCampaign, 'activated'>;
  readonly spiders: Pick<TerrainSpiderManager, 'ordinaryCount' | 'setPopulationLimit'>;
  readonly crawlers: Pick<BeltCrawlerManager, 'population' | 'setPopulationLimit'>;
};

export type WorldHazardInputs = {
  readonly campaign: Pick<CooperativeCampaign, 'activated'>;
  readonly population: Pick<SpiderPopulationBudget, 'refresh'>;
  readonly spiders: Pick<TerrainSpiderManager, 'getBody' | 'spawnSpider' | 'removeSpider'>;
  readonly actors: Pick<EntityManager, 'getAllEntities'>;
  /** A meteor landed on a pilot's hull. */
  readonly hit: (id: GameEntity['id'], meteor: Pick<MeteorState, 'position' | 'velocity'>) => void;
};

export type HiveEncounterInputs = {
  readonly campaign: Pick<CooperativeCampaign, 'activated' | 'all' | 'get' | 'set'>;
  readonly population: Pick<SpiderPopulationBudget, 'refresh'>;
  readonly spiders: Pick<TerrainSpiderManager, 'getBody' | 'spawnSpider' | 'removeSpider'>;
  readonly actors: Pick<EntityManager, 'getHumanPlayers'>;
};

export type SpiderFieldInputs = {
  readonly actors: Pick<EntityManager, 'getAllEntities' | 'getEntity'>;
  readonly terrain: Pick<
    TerrainSpiderManager,
    'advance' | 'getBodies' | 'getBody' | 'isAttackActive' | 'snapshot' | 'clear'
  >;
  readonly crawlers: Pick<BeltCrawlerManager, 'advance' | 'isAttackActive' | 'snapshot' | 'clear'>;
  readonly population: Pick<SpiderPopulationBudget, 'refresh'>;
  readonly rocks: Pick<AsteroidManager, 'spatialIndex' | 'crawlerHostAsteroids' | 'getAsteroid'>;
  readonly regional: Pick<RegionalAsteroidField, 'dormantAsteroid'>;
  readonly loot: Pick<LootManager, 'spawnNestCache' | 'getNestResource' | 'getNestResourcesNear'>;
  readonly satellites: Pick<
    SatellitePickupManager,
    'spawnNestPickup' | 'getPickup' | 'getNestResources'
  >;
  readonly glowtoys: Pick<GlowtoyManager, 'lightSources'>;
};

export type LaserCombatInputs = {
  readonly actors: Pick<EntityManager, 'getEntity' | 'getAllEntities'>;
  readonly charged: Pick<ChargedWeaponManager<ServerLaser>, 'isCharging'>;
  readonly motion: Pick<PlayerMotionService, 'legalSpeed'>;
  readonly rocks: Pick<
    AsteroidManager,
    'spatialIndex' | 'getAsteroid' | 'recordMiningHit' | 'turn'
  >;
  readonly mining: Pick<AsteroidMining, 'damageFor' | 'hit' | 'apply'>;
  readonly probes: Pick<SurveyProbeManager, 'damage'>;
  readonly terrain: Pick<TerrainSpiderManager, 'getBodies' | 'strike'>;
  readonly crawlers: Pick<BeltCrawlerManager, 'boltTargets' | 'strike'>;
  readonly hives: Pick<HiveEncounters, 'boltBodiesNear' | 'hit'>;
  readonly pickups: Pick<SatellitePickupManager, 'getAllPickups' | 'damage'>;
  readonly loot: Pick<LootManager, 'queryCircle' | 'get' | 'remove'>;
  readonly combat: Pick<ContactCombat, 'directedHit' | 'emit'>;
  readonly now: () => number;
  readonly frame: () => number;
};

export type CivicTransactionsInputs = {
  readonly actors: Pick<EntityManager, 'getEntity'>;
  readonly ledger: Pick<PilotLedger, 'capture' | 'retain'>;
  readonly settlement: Pick<SettlementLedger, 'current'>;
  readonly furnaces: Pick<FurnaceField, 'isLit' | 'displayName' | 'light'>;
  readonly paused: () => boolean;
};

export type SnapshotProjectionInputs = {
  readonly actors: Pick<EntityManager, 'getAllEntities' | 'getHumanPlayers'>;
  readonly pickups: Pick<SatellitePickupManager, 'getAllPickups'>;
  readonly furnaces: Pick<FurnaceField, 'litModules' | 'displayName' | 'nearby'>;
  readonly campaign: Pick<CooperativeCampaign, 'activated' | 'get'>;
  readonly hives: Pick<HiveEncounters, 'snapshot' | 'clearedIds'>;
  readonly supply: Pick<CooperativeSupplyRestoration, 'commissionedIds' | 'furnaceMapAssets'>;
  readonly hazards: Pick<WorldHazards, 'snapshot'>;
  readonly rolyPolys: Pick<RolyPolyManager, 'snapshot'>;
  readonly bridges: Pick<CooperativeContourBridges, 'snapshot'>;
  readonly settlement: Pick<SettlementLedger, 'current'>;
  /** Marks a pilot row `unsaved` in O(1), so the page flying it knows. */
  readonly ledger: Pick<PilotLedger, 'unsaved'>;
  readonly assets: Pick<MapAssets, 'snapshot'>;
  readonly remains: Pick<WorldRemains, 'snapshot'>;
  readonly charged: Pick<ChargedWeaponManager<ServerLaser>, 'chargeFrames'>;
  readonly regional: Pick<RegionalAsteroidField, 'recoveryWarnings'>;
  readonly exploration: Pick<ExplorationMap, 'snapshot' | 'atlasIdentity' | 'nextAtlasTile'>;
  /** Read only by the O(world) `wholeWorld()`; never by the broadcast rows. */
  readonly rocks: Pick<AsteroidManager, 'getAllAsteroids'>;
  readonly loot: Pick<LootManager, 'getAll' | 'queryNearby'>;
  readonly pause: Pick<WorldPause, 'paused'>;
  readonly spiders: Pick<SpiderField, 'snapshot'>;
  readonly now: () => number;
  readonly frame: () => number;
};
