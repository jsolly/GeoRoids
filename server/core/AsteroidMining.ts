import { asteroidShardMass } from '../../shared/asteroidMaterials';
import { pointsForRoidSize } from '../../shared/asteroidScale';
import { DAMAGE } from '../../shared/constants/gameplay';
import { EQUIPMENT_DROPS, EQUIPMENT_IDS } from '../../shared/equipment';
import { loadoutRockDamage } from '../../shared/loadoutStats';
import { breakDebris, isRockFragment } from '../../shared/physics/fragments';
import type { AsteroidHitCause, AsteroidHitOutcome } from './AsteroidManager';
import type { AppliedAsteroidHit, AsteroidMiningInputs } from './types';

/**
 * Whether a broken rock pays its breaker. A break fragment is debris, and a rock shouldered off a
 * contour rail is only out of the way: a ride is no way to mine.
 */
function breakPays(rock: Parameters<typeof isRockFragment>[0], cause: AsteroidHitCause): boolean {
  return cause !== 'shoulder' && !isRockFragment(rock);
}

/** Owns authoritative mining damage and the consequences of an asteroid hit. */
export class AsteroidMining {
  constructor(private readonly inputs: AsteroidMiningInputs) {}

  damageFor(playerId: string): number {
    const shooter = this.inputs.actors.getEntity(playerId);
    return shooter ? loadoutRockDamage(shooter) : DAMAGE.LASER_HIT;
  }

  hit(
    asteroidId: string,
    playerId: string,
    cause: AsteroidHitCause = 'laser',
    miningDamage = this.damageFor(playerId)
  ): AsteroidHitOutcome {
    const result =
      cause === 'laser'
        ? this.inputs.rocks.registerLaserHit(asteroidId, playerId, miningDamage)
        : this.inputs.rocks.destroyFromCollision(asteroidId);

    if (result.outcome === 'destroyed' && !isRockFragment(result.destroyed)) {
      this.inputs.deliveries.releaseTowsAttachedTo(asteroidId);
    }
    if (result.outcome === 'destroyed' && breakPays(result.destroyed, cause)) {
      if (cause === 'laser' && result.destroyed.contourRider) {
        this.inputs.loot.spawnTap(
          result.destroyed.position,
          this.inputs.currentFrame(),
          { x: 0, y: 0 },
          'crystal'
        );
      }
      const points = pointsForRoidSize(result.destroyed.size);
      this.inputs.loot.spawnPoints(
        result.destroyed.position,
        points,
        undefined,
        result.destroyed.material
      );
      const shardMass = asteroidShardMass(result.destroyed.material);
      this.inputs.loot.spawnShard(
        result.destroyed.position,
        this.inputs.currentFrame(),
        shardMass,
        result.destroyed.material
      );
      if (cause === 'laser' && this.inputs.rng.random() < EQUIPMENT_DROPS.ASTEROID_CHANCE) {
        const equipment =
          EQUIPMENT_IDS[Math.floor(this.inputs.rng.random() * EQUIPMENT_IDS.length)];
        if (equipment) {
          this.inputs.loot.spawnEquipment(
            result.destroyed.position,
            this.inputs.currentFrame(),
            equipment
          );
        }
      }
    }
    return result;
  }

  /** Applied outcome for ordinary mining and ram hits. */
  apply(
    asteroidId: string,
    playerId: string,
    cause: AsteroidHitCause = 'laser',
    miningDamage = this.damageFor(playerId)
  ): AppliedAsteroidHit {
    const empty: AppliedAsteroidHit = {
      applied: false,
      outcome: 'missing',
      asteroidId,
      playerId,
      points: 0,
      newAsteroids: [],
    };

    const asteroid = this.inputs.rocks.getAsteroid(asteroidId);
    if (!asteroid) {
      return empty;
    }

    const result = this.hit(asteroidId, playerId, cause, miningDamage);
    if (result.outcome === 'missing' || result.outcome === 'ignored') {
      return { ...empty, outcome: result.outcome };
    }

    const origin = result.outcome === 'destroyed' ? result.destroyed.position : asteroid.position;
    // Read now, not when the hit is broadcast: two chips in one frame each keep
    // their own place on the rock's way down.
    const wear =
      result.outcome === 'damaged' && asteroid.maxHealth > 0
        ? Math.round((1 - Math.max(0, asteroid.health) / asteroid.maxHealth) * 100) / 100
        : undefined;

    return {
      applied: true,
      outcome: result.outcome,
      asteroidId,
      playerId,
      points:
        result.outcome === 'destroyed' && breakPays(result.destroyed, cause)
          ? pointsForRoidSize(result.destroyed.size)
          : 0,
      newAsteroids: result.newAsteroids,
      origin,
      ...(wear === undefined ? {} : { wear }),
      ...(result.outcome === 'destroyed' ? { debris: breakDebris(result.destroyed) } : {}),
    };
  }
}
