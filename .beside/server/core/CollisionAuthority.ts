import { type CombatCircle, circlesOverlap, isCombatantImmune } from '../../shared/combat';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { AsteroidData, SatellitePickupData } from '../../shared-types';
import type { AsteroidSpatialIndex } from '../world/AsteroidSpatialIndex';
import type { GameEntity } from './EntityManager';

function toCombatCircle(entity: GameEntity): CombatCircle {
  return {
    id: entity.id,
    position: entity.position,
    radius: hullRadiusForKit(entity.kitId),
    immune: isCombatantImmune(entity),
  };
}

function asteroidCollisionRadius(asteroid: AsteroidData): number {
  return asteroid.size;
}

export class CollisionAuthority {
  public collectShipAsteroidHits(
    entities: GameEntity[],
    index: AsteroidSpatialIndex,
    canHit: (shipId: string, rock: AsteroidData) => boolean = () => true
  ): Array<{ shipId: string; asteroidId: string }> {
    const hits: Array<{ shipId: string; asteroidId: string }> = [];
    for (const entity of entities) {
      const ship = toCombatCircle(entity);
      if (ship.immune && !entity.contourLock && !entity.contourTransit) {
        continue;
      }
      const nearby = index.query({
        minX: ship.position.x - ship.radius,
        minY: ship.position.y - ship.radius,
        maxX: ship.position.x + ship.radius,
        maxY: ship.position.y + ship.radius,
      });
      const rock = nearby.find(
        (candidate) =>
          canHit(ship.id, candidate) &&
          circlesOverlap(ship.position, ship.radius, candidate.position, candidate.size)
      );
      if (rock !== undefined) {
        hits.push({ shipId: ship.id, asteroidId: rock.id });
      }
    }
    return hits;
  }

  public collectAsteroidPickupHits(
    index: AsteroidSpatialIndex,
    pickups: SatellitePickupData[]
  ): Array<{ asteroidId: string; pickupId: string }> {
    const livePickups = pickups.filter(
      (pickup) => pickup.state === 'orbiting' && pickup.health > 0
    );
    const hits: Array<{ asteroidId: string; pickupId: string }> = [];
    for (const pickup of livePickups) {
      const nearby = index.query({
        minX: pickup.position.x - pickup.radius,
        minY: pickup.position.y - pickup.radius,
        maxX: pickup.position.x + pickup.radius,
        maxY: pickup.position.y + pickup.radius,
      });
      const asteroid = nearby.find(
        (candidate) =>
          candidate.boost?.phase !== 'burning' &&
          circlesOverlap(
            pickup.position,
            pickup.radius,
            candidate.position,
            asteroidCollisionRadius(candidate)
          )
      );
      if (asteroid !== undefined) {
        hits.push({ asteroidId: asteroid.id, pickupId: pickup.id });
      }
    }
    return hits;
  }
}
