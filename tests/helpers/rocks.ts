import type { GameEngine } from '../../server/core/GameEngine';
import type { AsteroidData, AsteroidMaterial, Position } from '../../shared-types';

/** A round rock, still unless given a spin; `size` is the radius ships and lasers meet. */
export function rock(
  id: string,
  material: AsteroidMaterial,
  size: number,
  position: Position,
  velocity: Position = { x: 0, y: 0 },
  spin = 0
): AsteroidData {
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
    health: 400,
    maxHealth: 400,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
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
