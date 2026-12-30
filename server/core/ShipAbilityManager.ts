import { boostOwnerIds, removeBoostOwner } from '../../shared/asteroidBoost';
import { asteroidCrewNeeded } from '../../shared/asteroidScale';
import { SATELLITE_PICKUP } from '../../shared/constants/gameplay';
import { canEquipUtility } from '../../shared/equipment';
import { EXPLORATION_RANGE } from '../../shared/exploration';
import { type FurnaceField, withinDarkFurnaceReach } from '../../shared/furnaceField';
import { loadoutScanReach, loadoutTowPull } from '../../shared/loadoutStats';
import { emptyTowStep, type TowEnd, towHullInvMass } from '../../shared/physics/towSpring';
import {
  activateAbilityOnHost,
  clearHaulerLatch,
  pullHarpoonTarget,
  setHaulerUtilityOnHost,
  setScoutUtilityOnHost,
  tickTapExtract,
} from '../../shared/shipAbilities';
import { SHIP_ABILITY } from '../../shared/shipKits';
import {
  haulerUtilityOf,
  isResourceTapUtility,
  isTowCableUtility,
  scoutUtilityOf,
} from '../../shared/shipUtilities';
import type {
  AsteroidData,
  Position,
  TapEjected,
  TowCable,
  TowEvent,
  Velocity,
} from '../../shared-types';
import type { AsteroidManager } from './AsteroidManager';
import type { CivicTransactions } from './CivicTransactions';
import type { EntityManager, GameEntity } from './EntityManager';
import type { HiveEncounters } from './HiveEncounters';
import type { LootManager } from './LootManager';
import type { PilotLedger } from './PilotLedger';
import { MAX_PLAYERS } from './pilotSeats';
import type { SatellitePickupManager } from './SatellitePickupManager';
import type { SurveyProbeManager } from './SurveyProbeManager';
import type { TerrainSpiderManager } from './TerrainSpiderManager';
import type { ToolFlightManager } from './ToolFlightManager';

interface ShipAbilityInputs {
  actors: Pick<EntityManager, 'tickAbilityState' | 'getAllEntities' | 'getEntity'>;
  rocks: Pick<
    AsteroidManager,
    'spatialIndex' | 'getAsteroid' | 'boostedAsteroids' | 'getAllAsteroids' | 'noteBoost' | 'taken'
  >;
  pickups: Pick<SatellitePickupManager, 'countOrbitingFor'>;
  spiders: Pick<TerrainSpiderManager, 'getBody' | 'extractSilk' | 'getBodies' | 'provoke'>;
  hives: Pick<HiveEncounters, 'body'>;
  loot: Pick<LootManager, 'spawnSilk' | 'spawnTap'>;
  /** Ignition steers toward the nearest lit intake; Scout E builds on a dark lot. */
  furnaces: FurnaceField;
  civic: Pick<CivicTransactions, 'build'>;
  probes: Pick<SurveyProbeManager, 'prune' | 'launch'>;
  /** A rock's saved surveyors and boost crew name pilots, which are then saved. */
  ledger: Pick<PilotLedger, 'retain'>;
  /**
   * Target admission stays with the tool-flight owner, which is constructed
   * after this manager. Only `use` calls it, from a socket command, so the
   * owner always exists by then.
   */
  canTarget: ToolFlightManager['canTarget'];
  /**
   * Where a pilot's own browser flew its hull on `frame`
   * (`PlayerMotionService.flownHullInto`); false when the server moves it.
   */
  flownHull: (actorId: string, frame: number, out: TowEnd) => boolean;
  /** Whether a pilot's own browser flies its hull (`PlayerMotionService.clientFlies`). */
  motionClientFlies: (actorId: string) => boolean;
  frame: () => number;
  now: () => number;
  revealArea: (position: Position, range: number) => void;
  maximumPendingEjections: number;
}

/**
 * Most cable events held between two broadcasts, oldest dropped first. A pilot
 * holds one cable, so this covers a full world attaching and snapping in one.
 */
const MAX_PENDING_TOW_EVENTS = 2 * MAX_PLAYERS;

function tapLootEjection(
  ship: Position,
  rock: Pick<AsteroidData, 'position' | 'size'>,
  burst: number
): { position: Position; velocity: Velocity } {
  const angle =
    Math.atan2(rock.position.y - ship.y, rock.position.x - ship.x) +
    (burst / (SHIP_ABILITY.TAP_EXTRACT_BURSTS - 1) - 0.5) * 1.4;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  return {
    position: {
      x: rock.position.x + dx * rock.size,
      y: rock.position.y + dy * rock.size,
    },
    velocity: { x: dx * 3, y: dy * 3 },
  };
}

/** Returns whether any rock newly names `ownerId` among its surveyors. */
function markSurveyedAsteroids(
  ownerId: string,
  position: Position,
  asteroids: readonly AsteroidData[],
  range: number
): boolean {
  let named = false;
  for (const rock of asteroids) {
    if (
      rock.health <= 0 ||
      rock.boost?.phase === 'burning' ||
      Math.hypot(rock.position.x - position.x, rock.position.y - position.y) > range
    ) {
      continue;
    }
    rock.surveyedBy ??= [];
    if (!rock.surveyedBy.includes(ownerId)) {
      rock.surveyedBy.push(ownerId);
      named = true;
    }
  }
  return named;
}

/**
 * Owns ship ability commands (E, utility selection, armed-boost
 * release), advances ship utilities and owns their bounded, transient tap
 * feedback.
 */
export class ShipAbilityManager {
  private pendingTapEjections: TapEjected[] = [];
  private pendingTowEvents: TowEvent[] = [];
  /**
   * The cables whose first tug every pilot nearby has been told of. A cable is one object from the
   * hook taking hold until it drops, and is never saved, so one not in here is new.
   */
  private readonly tugged = new WeakSet<TowCable>();
  /** The hull end of a client-flown cable: a copy, since the pilot's browser flies the hull. */
  private readonly flownEnd: TowEnd = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    invMass: 0,
  };
  private readonly towStep = emptyTowStep();

  constructor(private readonly inputs: ShipAbilityInputs) {}

  public survey(
    ownerId: string,
    position: Position,
    asteroids: readonly AsteroidData[],
    range: number
  ): void {
    this.inputs.revealArea(position, range);
    this.markSurveyed(ownerId, position, asteroids, range);
  }

  /** Survey credit is a claim on a later delivery's points, so it saves the surveyor. */
  private markSurveyed(
    ownerId: string,
    position: Position,
    asteroids: readonly AsteroidData[],
    range: number
  ): void {
    if (markSurveyedAsteroids(ownerId, position, asteroids, range)) {
      this.inputs.ledger.retain(ownerId);
    }
  }

  advance(): void {
    this.inputs.actors.tickAbilityState();
    const frame = this.inputs.frame();
    const towCrew = new Map<string, number>();
    for (const actor of this.inputs.actors.getAllEntities()) {
      if (
        isTowCableUtility(actor) &&
        actor.harpoonTargetId != null &&
        actor.harpoonTargetId !== '' &&
        !actor.exploding &&
        actor.health > 0 &&
        actor.respawnTimer === undefined
      ) {
        towCrew.set(actor.harpoonTargetId, (towCrew.get(actor.harpoonTargetId) ?? 0) + 1);
      }
    }
    for (const entity of this.inputs.actors.getAllEntities()) {
      entity.contourDraftFrames = Math.max(0, (entity.contourDraftFrames ?? 0) - 1);
      entity.navigationAssistFrames = Math.max(0, (entity.navigationAssistFrames ?? 0) - 1);
      const scanRange =
        entity.kitId === 'scout' && entity.abilityActiveFrames > 0
          ? loadoutScanReach(entity)
          : this.inputs.pickups.countOrbitingFor(entity.id) > 0
            ? SATELLITE_PICKUP.SCAN_RANGE
            : 0;
      if (!entity.exploding && entity.health > 0 && entity.respawnTimer === undefined) {
        this.inputs.revealArea(
          entity.position,
          Math.max(EXPLORATION_RANGE[entity.kitId], scanRange)
        );
        if (scanRange > 0) {
          const nearbyAsteroids = this.inputs.rocks.spatialIndex().query({
            minX: entity.position.x - scanRange,
            minY: entity.position.y - scanRange,
            maxX: entity.position.x + scanRange,
            maxY: entity.position.y + scanRange,
          });
          this.markSurveyed(entity.id, entity.position, nearbyAsteroids, scanRange);
        }
      }
      const spider =
        entity.harpoonTargetId != null && entity.harpoonTargetId !== ''
          ? this.inputs.spiders.getBody(entity.harpoonTargetId)
          : undefined;
      const target =
        entity.harpoonTargetId != null && entity.harpoonTargetId !== ''
          ? (this.inputs.rocks.getAsteroid(entity.harpoonTargetId) ??
            spider ??
            (isTowCableUtility(entity)
              ? this.inputs.hives.body(entity.harpoonTargetId)
              : undefined))
          : undefined;
      if (target && 'boost' in target && target.boost?.phase === 'burning') {
        clearHaulerLatch(entity);
        continue;
      }
      if (target && 'contourRider' in target && isTowCableUtility(entity)) {
        target.contourRider = null;
      }
      // A hull its pilot's browser flies takes its share of the load there
      // (`RockMotion.takeHullPull`), crew cargo included (`towHeldCargo`); the
      // cable reads it where it was flown on this frame, and only the cargo
      // moves here. A hull the server holds takes its share on the row.
      const flown = entity.towCable ? this.hullEnd(entity, frame) : undefined;
      const step = pullHarpoonTarget(
        entity,
        target ? [target] : [],
        target !== undefined &&
          !target.id.startsWith('frontier:') &&
          (towCrew.get(target.id) ?? 0) >= asteroidCrewNeeded(target.size ?? 0),
        flown,
        this.towStep
      );
      this.noteCable(entity, target, step);
      const extract = tickTapExtract(entity, target);
      if ((extract === 'burst' || extract === 'complete') && target) {
        const burst =
          Math.floor(
            ((entity.tapExtractFrames ?? 0) * SHIP_ABILITY.TAP_EXTRACT_BURSTS) /
              SHIP_ABILITY.TAP_EXTRACT_FRAMES
          ) - 1;
        const ejection = tapLootEjection(
          entity.position,
          { position: target.position, size: target.size ?? 0 },
          burst
        );
        const hasSilk = !spider || this.inputs.spiders.extractSilk(spider.id, entity.id);
        if (!hasSilk) {
          clearHaulerLatch(entity);
          continue;
        }
        const drop = spider
          ? this.inputs.loot.spawnSilk(ejection.position, frame, ejection.velocity)
          : this.inputs.loot.spawnTap(
              ejection.position,
              frame,
              ejection.velocity,
              'material' in target ? target.material : undefined
            );
        if (this.pendingTapEjections.length >= this.inputs.maximumPendingEjections) {
          this.pendingTapEjections.shift();
        }
        this.pendingTapEjections.push({ lootId: drop.id, position: { ...drop.position } });
        if (extract === 'complete') {
          clearHaulerLatch(entity);
        }
      }
    }
    for (const rock of this.inputs.rocks.boostedAsteroids()) {
      if (rock.boost?.phase !== 'armed') {
        continue;
      }
      for (const ownerId of boostOwnerIds(rock.boost)) {
        const owner = this.inputs.actors.getEntity(ownerId);
        if (
          !owner ||
          owner.exploding ||
          owner.health <= 0 ||
          owner.harpoonTargetId !== rock.id ||
          haulerUtilityOf(owner) !== 'boost_coupling'
        ) {
          rock.boost = removeBoostOwner(rock.boost, ownerId);
          if (!rock.boost) {
            break;
          }
        }
      }
    }
  }

  public use(entityId: string): boolean {
    const entity = this.inputs.actors.getEntity(entityId);
    if (!entity || entity.health <= 0 || entity.exploding || entity.furnaceTransit) {
      return false;
    }
    if (entity.kitId === 'scout') {
      if (withinDarkFurnaceReach(entity.position, (id) => this.inputs.furnaces.isLit(id))) {
        return this.inputs.civic.build(entity);
      }
      if (scoutUtilityOf(entity) === 'survey_probe') {
        return this.launchProbe(entity);
      }
      const activated = activateAbilityOnHost(entity, { asteroids: [] }).activated;
      if (activated) {
        this.survey(
          entity.id,
          entity.position,
          this.inputs.rocks.getAllAsteroids(),
          loadoutScanReach(entity)
        );
      }
      return activated;
    }
    if (
      isTowCableUtility(entity) &&
      (entity.harpoonTargetId == null || entity.harpoonTargetId === '')
    ) {
      return activateAbilityOnHost(entity, { asteroids: [] }).activated;
    }
    const cargo = new Set(
      this.inputs.actors.getAllEntities().map((actor) => actor.harpoonTargetId)
    );
    const world = {
      furnaces: this.inputs.furnaces,
      asteroids: [
        ...this.inputs.rocks
          .getAllAsteroids()
          .filter((asteroid) => this.inputs.canTarget(entity, asteroid, cargo)),
        ...this.inputs.spiders
          .getBodies()
          .filter((spider) => !cargo.has(spider.id) || spider.id === entity.harpoonTargetId),
      ],
    };
    const priorTargetId = entity.harpoonTargetId;
    const activation = activateAbilityOnHost(entity, world);
    if (activation.activated && haulerUtilityOf(entity) === 'boost_coupling') {
      // Every coupling that activates names this Hauler in a rock's boost
      // crew, a claim on the delivery's points, so the Hauler is saved.
      this.inputs.ledger.retain(entity.id);
    }
    // Arming and ignition write `boost` straight onto the row, so the manager
    // hears about both the rock just latched and the one left burning.
    for (const id of [priorTargetId, entity.harpoonTargetId]) {
      if (id != null && id !== '') {
        this.inputs.rocks.noteBoost(id);
      }
    }
    if (
      activation.activated &&
      entity.harpoonTargetId != null &&
      entity.harpoonTargetId !== '' &&
      isResourceTapUtility(entity)
    ) {
      this.inputs.spiders.provoke(entity.harpoonTargetId, entity.id);
    }
    if (activation.activated && priorTargetId != null && priorTargetId !== '') {
      const ignited = this.inputs.rocks.getAsteroid(priorTargetId);
      if (ignited?.boost?.phase === 'burning') {
        this.inputs.rocks.taken(ignited);
        for (const ownerId of boostOwnerIds(ignited.boost)) {
          const owner = this.inputs.actors.getEntity(ownerId);
          if (owner) {
            clearHaulerLatch(owner);
          }
        }
      }
    }
    return activation.activated;
  }

  private launchProbe(scout: GameEntity): boolean {
    const now = this.inputs.now();
    this.inputs.probes.prune(
      now,
      (hostId) => this.inputs.rocks.getAsteroid(hostId) ?? this.inputs.spiders.getBody(hostId)
    );
    const launched = this.inputs.probes.launch(scout);
    if (launched) {
      // A probe names its Scout on every rock it later scans, which may be
      // after the Scout has left, so the Scout is saved at launch.
      this.inputs.ledger.retain(scout.id);
    }
    return launched;
  }

  public setHaulerUtility(entityId: string, utilityId: unknown): boolean {
    const entity = this.inputs.actors.getEntity(entityId);
    if (
      entity === undefined ||
      (entity.downedUntil != null &&
        entity.downedUntil !== 0 &&
        !Number.isNaN(entity.downedUntil)) ||
      entity.furnaceTransit
    ) {
      return false;
    }
    const targetId = entity.harpoonTargetId;
    if (!canEquipUtility(entity, utilityId)) {
      return false;
    }
    const changed = setHaulerUtilityOnHost(entity, utilityId);
    if (changed && entity.harpoonTargetId !== targetId) {
      this.cancelArmedBoost(entity.id, targetId);
    }
    return changed;
  }

  public setScoutUtility(entityId: string, utilityId: unknown): boolean {
    const entity = this.inputs.actors.getEntity(entityId);
    if (
      entity?.kitId !== 'scout' ||
      (entity.downedUntil != null &&
        entity.downedUntil !== 0 &&
        !Number.isNaN(entity.downedUntil)) ||
      entity.furnaceTransit
    ) {
      return false;
    }
    return canEquipUtility(entity, utilityId) && setScoutUtilityOnHost(entity, utilityId);
  }

  public cancelArmedBoost(ownerId: string, targetId: string | null): boolean {
    const target =
      targetId != null && targetId !== '' ? this.inputs.rocks.getAsteroid(targetId) : undefined;
    if (target?.boost?.phase !== 'armed' || !boostOwnerIds(target.boost).includes(ownerId)) {
      return false;
    }
    target.boost = removeBoostOwner(target.boost, ownerId);
    return true;
  }

  drainTapEjections(): TapEjected[] {
    return this.pendingTapEjections.splice(0);
  }

  /** Cables that took hold or snapped since the last drain, for every pilot nearby. */
  drainTowEvents(): TowEvent[] {
    return this.pendingTowEvents.splice(0);
  }

  /**
   * The hull end of `entity`'s cable on `frame`: a copy of where its pilot's
   * browser flew it, or of its row when no flown pose reaches the frame, so
   * the cable never writes a velocity the pilot owns. Undefined when the
   * server moves the hull, so the cable pulls on the row itself.
   */
  private hullEnd(entity: GameEntity, frame: number): TowEnd | undefined {
    const end = this.flownEnd;
    end.invMass = towHullInvMass(entity);
    end.pull = loadoutTowPull(entity);
    if (this.inputs.flownHull(entity.id, frame, end)) {
      return end;
    }
    if (!this.inputs.motionClientFlies(entity.id)) {
      return undefined;
    }
    end.position.x = entity.position.x;
    end.position.y = entity.position.y;
    end.velocity.x = entity.velocity.x;
    end.velocity.y = entity.velocity.y;
    return end;
  }

  /** Report a cable that took hold this frame (the hook's first tug) or snapped. */
  private noteCable(
    entity: GameEntity,
    target: { id: string; position: Position } | undefined,
    step: ReturnType<typeof pullHarpoonTarget>
  ): void {
    if (step?.state === 'snapped' && target) {
      this.pushTowEvent({
        kind: 'snap',
        hostId: entity.id,
        cargoId: target.id,
        position: { x: target.position.x, y: target.position.y },
        tension: step.demand,
      });
      return;
    }
    const cable = entity.towCable;
    if (!cable || !target || this.tugged.has(cable)) {
      return;
    }
    this.tugged.add(cable);
    this.pushTowEvent({
      kind: 'attach',
      hostId: entity.id,
      cargoId: cable.targetId,
      position: { x: target.position.x, y: target.position.y },
      tension: step?.tension ?? 0,
    });
  }

  private pushTowEvent(event: TowEvent): void {
    if (this.pendingTowEvents.length >= MAX_PENDING_TOW_EVENTS) {
      this.pendingTowEvents.shift();
    }
    this.pendingTowEvents.push(event);
  }

  clearPendingFeedback(): void {
    this.pendingTapEjections = [];
    this.pendingTowEvents = [];
  }
}
