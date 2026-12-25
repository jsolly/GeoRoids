import type { ExplorationMap } from '../../shared/exploration';
import { GROWTH } from '../../shared/shipGrowth';
import { haulerUtilityOf, scoutUtilityOf } from '../../shared/shipUtilities';
import { getTerrainSeed } from '../../shared/terrainField';
import { WORLD } from '../../shared/world';
import { hazardPhase } from '../../shared/worldHazards';
import type { LootData, Position, ServerEntityData, ServerGameState } from '../../shared-types';
import type { SnapshotProjectionInputs } from './types';

/**
 * Builds the snapshot rows every recipient shares, plus the local loot and
 * atlas reads a recipient's snapshot needs. Per-recipient interest and
 * privacy filtering stays in `GameStateBroadcaster`, which owns transport.
 */
export class SnapshotProjection {
  constructor(private readonly inputs: SnapshotProjectionInputs) {}

  /**
   * Every asteroid in the awake belt and every loot row: O(world). Tests,
   * benchmarks and Wiki media only; never per frame and never per recipient.
   */
  public wholeWorld(): ServerGameState {
    return {
      ...this.state(),
      asteroids: this.inputs.rocks.getAllAsteroids(),
      loot: this.inputs.loot.getAll(),
    };
  }

  /** Loot within the interest square around a recipient, through the spatial index. */
  public nearbyLoot(position: Position): LootData[] {
    return this.inputs.loot.queryNearby(position);
  }

  public state(): Omit<ServerGameState, 'asteroids' | 'loot'> {
    return { ...this.common(), exploration: this.inputs.exploration.snapshot() };
  }

  public atlasSource(): Pick<ExplorationMap, 'atlasIdentity' | 'nextAtlasTile'> {
    return this.inputs.exploration;
  }

  /** Rows shared by every recipient of one broadcast; the broadcaster filters them per pilot. */
  public common(): Omit<ServerGameState, 'asteroids' | 'loot' | 'exploration'> {
    const { actors, furnaces, campaign, hives, supply } = this.inputs;
    const allEntities = actors.getAllEntities();
    const satellitePickups = this.inputs.pickups.getAllPickups();
    const moduleNames = new Map(
      furnaces.litModules().map((module) => [module.id, furnaces.displayName(module.id)])
    );
    const gameState = {
      serverTime: this.inputs.now(),
      cooperativeActive: campaign.activated,
      ...(campaign.activated
        ? {
            campaign: {
              supplies: [
                ...new Set(
                  actors
                    .getHumanPlayers()
                    .flatMap((p) =>
                      furnaces.nearby(p.position, WORLD.interestRadius).map((f) => f.id)
                    )
                ),
              ].flatMap((id) => {
                const row = campaign.get('supply', id);
                return row != null ? [{ id, value: row.availableValue }] : [];
              }),
              hives: hives.snapshot(this.inputs.now()),
              commissioned: supply.commissionedIds(),
              cleared: hives.clearedIds(),
              hazard: hazardPhase(this.inputs.now()),
              meteors: this.inputs.hazards.snapshot(),
            },
          }
        : {}),
      rolyPolys: this.inputs.rolyPolys.snapshot(),
      contourBridges: this.inputs.bridges.snapshot(this.inputs.frame()),

      settlement: this.inputs.settlement.current(),
      civicModules: [...furnaces.litModules()],
      mapAssets: [
        ...this.inputs.assets.snapshot(satellitePickups, moduleNames),
        ...supply.furnaceMapAssets(),
        ...hives
          .snapshot(this.inputs.now())
          .filter((h) => h.clearedAt !== null && h.commissionedAt === null)
          .map((h) => ({
            id: h.id,
            kind: 'foundation' as const,
            name: `Ruin · ${h.restoredValue}/9600`,
            position: h.position,
          })),
        ...this.inputs.remains.snapshot(this.inputs.frame()),
      ],
      entities: allEntities.map(
        (entity) =>
          ({
            id: entity.id,
            ...(entity.botRole ? { botRole: entity.botRole } : {}),
            ...(this.inputs.ledger.unsaved(entity.id) ? { unsaved: true as const } : {}),
            furnaceTransit: entity.furnaceTransit ?? null,
            downedUntil: entity.downedUntil ?? null,
            rescue: entity.rescue ?? null,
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
            weaponChargeFrames: this.inputs.charged.chargeFrames(entity, this.inputs.frame()),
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
            abilityRechargeFrames: entity.abilityRechargeFrames,
            abilityActiveFrames: entity.abilityActiveFrames,
            toolAck: entity.toolAck,
            utilityFlight: entity.utilityFlight ?? null,

            ...(entity.harpoonTargetId !== undefined
              ? { harpoonTargetId: entity.harpoonTargetId }
              : {}),
            ...(entity.harpoonLatchPos !== undefined
              ? { harpoonLatchPos: entity.harpoonLatchPos }
              : {}),
            towCable: entity.towCable === null ? null : { ...entity.towCable },
            equipment: [...(entity.equipment ?? [])],
            ...(entity.kitId === 'hauler' ? { haulerUtility: haulerUtilityOf(entity) } : {}),
            ...(entity.kitId === 'scout' ? { scoutUtility: scoutUtilityOf(entity) } : {}),
            loadout: entity.loadout,
            ...(entity.playerMotion !== undefined ? { playerMotion: entity.playerMotion } : {}),
          }) satisfies ServerEntityData
      ),
      satellitePickups,
      gameTime: this.inputs.frame(),
      isPaused: this.inputs.pause.paused(),
      terrainSeed: getTerrainSeed(),
      spiderField: this.inputs.spiders.snapshot(),
      beltRecovery: this.inputs.regional.recoveryWarnings(this.inputs.now()),
    } satisfies Omit<ServerGameState, 'asteroids' | 'loot' | 'exploration'>;

    return gameState;
  }
}
