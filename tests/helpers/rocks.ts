import type { GameEngine } from '../../server/core/GameEngine';
import { rockMiningHealth } from '../../shared/asteroidScale';
import type { AsteroidData, AsteroidMaterial, Position } from '../../shared-types';

/** A rock, round unless given an outline and still unless given a spin; `size` is the radius ships and lasers meet. */
export function rock(
  id: string,
  material: AsteroidMaterial,
  size: number,
  position: Position,
  velocity: Position = { x: 0, y: 0 },
  spin = 0,
  outline: readonly number[] = [1, 1, 1, 1, 1, 1, 1, 1]
): AsteroidData {
  // Metal outlasts any scenario; every other rock takes the bolts it takes in the game.
  const health = material === 'metal' ? 400 : rockMiningHealth({ size, material });
  return {
    id,
    position: { ...position },
    velocity: { ...velocity },
    size,
    material,
    ore: material,
    jaggedness: 0,
    rotation: 0,
    angularVelocity: spin,
    health,
    maxHealth: health,
    vertices: outline.length,
    offsets: [...outline],
  };
}

/**
 * Wakes the sectors around the placed pilots now, then clears every rock, so the scene holds only
 * the rocks a scenario puts there: a rock regrows only out of every pilot's sight.
 */
export function clearTheSky(engine: GameEngine): void {
  engine.asteroidField.ensure();
  for (const existing of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(existing.id);
  }
}
