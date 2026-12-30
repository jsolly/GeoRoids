import { createHash } from 'node:crypto';
import type { GameEngine } from '../../server/core/GameEngine';

// The world's state as the determinism scenarios compare it, shared by the server replays and the
// browser world.

/**
 * Everything in the world that a rule changes: the whole world as the server would serialise it
 * for a pilot who sees everything (every ship and bot with its motion, cable and timers, every
 * rock, loot drop, pickup, spider, roly-poly, the campaign's hives and meteors, the settlement and
 * the atlas), the live shots, and where the world's seeded random stream stands. Two runs of one
 * replay agree on every frame.
 */
export function worldState(engine: GameEngine) {
  return {
    tick: engine.getSimulationClock().gameTime,
    serverTime: engine.getServerTime(),
    random: engine.randomStateForTesting(),
    world: engine.snapshots.wholeWorld(),
    shots: engine.laserCombat.shots().map((shot) => ({
      id: shot.id,
      ownerId: shot.ownerId,
      position: shot.position,
      velocity: shot.velocity,
      age: shot.age,
    })),
  };
}

/** One digest of `worldState`, so two runs compare frame by frame cheaply. */
export function worldHash(engine: GameEngine): string {
  return createHash('sha256')
    .update(JSON.stringify(worldState(engine)))
    .digest('hex');
}
