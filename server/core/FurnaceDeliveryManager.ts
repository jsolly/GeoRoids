import { boostOwnerIds } from '../../shared/asteroidBoost';
import { oreResource, oreYield } from '../../shared/economy';
import { furnaceReward } from '../../shared/furnaces';
import { TOW_SPRING } from '../../shared/physics/towSpring';
import { clearHaulerLatch } from '../../shared/shipAbilities';
import { isTowCableUtility } from '../../shared/shipUtilities';
import type { AsteroidData, FurnaceDelivery, Position } from '../../shared-types';
import type { FurnaceDeliveryInputs } from './types';

/** A rock slung off a cable, still claimed by the crew that towed it (`TOW_SPRING.SLING_FRAMES`). */
interface Sling {
  crew: string[];
  framesLeft: number;
}

/** Physical intake, contributor awards, attachment release and public delivery feedback. */
export class FurnaceDeliveryManager {
  private readonly pendingDeliveries: FurnaceDelivery[] = [];
  /** Rocks on a cable last frame and this one, by id, with the crew towing each. */
  private towed = new Map<string, string[]>();
  private towing = new Map<string, string[]>();
  private readonly slings = new Map<string, Sling>();
  constructor(private readonly inputs: FurnaceDeliveryInputs) {}

  private towCrewOf(asteroidId: string): string[] {
    const ids: string[] = [];
    for (const entity of this.inputs.actors.getAllEntities()) {
      if (
        isTowCableUtility(entity) &&
        entity.harpoonTargetId === asteroidId &&
        !entity.exploding &&
        entity.health > 0 &&
        entity.respawnTimer === undefined
      ) {
        ids.push(entity.id);
      }
    }
    return ids;
  }

  private deliveryFurnaceAt(position: Position) {
    return (
      this.inputs.furnaces.intakeAt(position) ??
      this.inputs.hives
        .ruinsNear(position)
        .find(
          (site) =>
            Math.hypot(position.x - site.position.x, position.y - site.position.y) <= site.radius
        )
    );
  }

  /**
   * An intake takes cargo the moment the cargo itself enters it, carried there
   * by its own momentum: on a cable, slung off one, or self-guided under a
   * boost. Loose rocks remain.
   */
  advance(): void {
    const deliveries: FurnaceDelivery[] = [];
    const towing = this.towing;
    towing.clear();
    for (const hauler of this.inputs.actors.getAllEntities()) {
      if (
        hauler.kitId !== 'hauler' ||
        !isTowCableUtility(hauler) ||
        hauler.harpoonTargetId == null ||
        hauler.harpoonTargetId === '' ||
        hauler.exploding ||
        hauler.health <= 0 ||
        hauler.respawnTimer !== undefined ||
        towing.has(hauler.harpoonTargetId)
      ) {
        continue;
      }
      const rock = this.inputs.rocks.getAsteroid(hauler.harpoonTargetId);
      if (!rock || rock.health <= 0) {
        continue;
      }
      const crew = this.towCrewOf(rock.id);
      towing.set(rock.id, crew);
      this.slings.delete(rock.id);
      const furnace = this.deliveryFurnaceAt(rock.position);
      if (furnace && this.inputs.supply.permitsDelivery(rock, furnace.id)) {
        deliveries.push(this.deliverAsteroid(rock, furnace, crew));
      }
    }
    // A cable that let go this frame leaves its crew a claim on a moving rock.
    for (const [rockId, crew] of this.towed) {
      if (towing.has(rockId)) {
        continue;
      }
      const rock = this.inputs.rocks.getAsteroid(rockId);
      if (
        rock &&
        rock.health > 0 &&
        Math.hypot(rock.velocity.x, rock.velocity.y) >= TOW_SPRING.SLING_MIN_SPEED
      ) {
        this.slings.set(rockId, { crew, framesLeft: TOW_SPRING.SLING_FRAMES });
      }
    }
    this.towing = this.towed;
    this.towed = towing;
    for (const [rockId, sling] of this.slings) {
      const rock = this.inputs.rocks.getAsteroid(rockId);
      sling.framesLeft -= 1;
      if (
        !rock ||
        rock.health <= 0 ||
        sling.framesLeft <= 0 ||
        Math.hypot(rock.velocity.x, rock.velocity.y) < TOW_SPRING.SLING_MIN_SPEED
      ) {
        this.slings.delete(rockId);
        continue;
      }
      const furnace = this.deliveryFurnaceAt(rock.position);
      if (furnace && this.inputs.supply.permitsDelivery(rock, furnace.id)) {
        this.slings.delete(rockId);
        deliveries.push(this.deliverAsteroid(rock, furnace, sling.crew));
      }
    }
    for (const rock of this.inputs.rocks.boostedAsteroids()) {
      if (rock.health <= 0 || rock.boost?.phase !== 'burning') {
        continue;
      }
      const furnace = this.deliveryFurnaceAt(rock.position);
      if (furnace && this.inputs.supply.permitsDelivery(rock, furnace.id)) {
        deliveries.push(this.deliverAsteroid(rock, furnace, boostOwnerIds(rock.boost)));
      }
    }
    this.pendingDeliveries.push(...deliveries);
  }

  private deliverAsteroid(
    rock: AsteroidData,
    furnace: { id: string; position: Position },
    ownerIds: readonly string[]
  ): FurnaceDelivery {
    this.inputs.lifecycle.remove(rock.id);
    this.inputs.supply.recordDelivery(rock, furnace.id, ownerIds);
    const launchers = new Set(ownerIds);
    const recipients = new Set([...launchers, ...(rock.surveyedBy ?? [])]);
    const resource = oreResource(rock);
    this.inputs.settlement.addOre(resource, resource ? oreYield(rock) : 0);
    const points = rock.supply ? 0 : furnaceReward(rock);
    const rewards: FurnaceDelivery['rewards'] = [];
    for (const playerId of recipients) {
      const player = this.inputs.actors.getEntity(playerId);
      if (this.inputs.awardPilotPoints(playerId, points) === undefined) {
        continue;
      }
      rewards.push({
        playerId,
        playerName: player?.name ?? this.inputs.savedPilotName(playerId) ?? '',
        points,
      });
    }
    this.releaseTowsAttachedTo(rock.id);
    return {
      furnaceId: furnace.id,
      asteroidId: rock.id,
      position: { ...furnace.position },
      material: rock.material ?? 'rubble',
      rewards,
    };
  }

  drainDeliveries(): FurnaceDelivery[] {
    return this.pendingDeliveries.splice(0);
  }

  releaseTowsAttachedTo(asteroidId: string): void {
    for (const player of this.inputs.actors.getAllEntities()) {
      if (player.harpoonTargetId === asteroidId) {
        clearHaulerLatch(player);
      }
    }
  }

  /** Retire missed feedback without changing earned state. */
  clearPendingFeedback(): void {
    this.pendingDeliveries.length = 0;
  }

  /** Forget every cable and sling, as the benchmark arrangement does. */
  reset(): void {
    this.towed.clear();
    this.towing.clear();
    this.slings.clear();
  }
}
