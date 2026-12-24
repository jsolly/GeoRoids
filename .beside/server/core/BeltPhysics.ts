import { PHYSICS } from '../../shared/physics/body';
import { isTowCableUtility } from '../../shared/shipUtilities';
import type { GameEntity } from './EntityManager';
import type { BeltPhysicsInputs } from './types';

/** The rock a Hauler is towing on its cable, if any. */
export function towedCargoId(entity: GameEntity): string | undefined {
  if (
    entity.kitId !== 'hauler' ||
    !isTowCableUtility(entity) ||
    entity.harpoonTargetId == null ||
    entity.harpoonTargetId === ''
  ) {
    return undefined;
  }
  return entity.harpoonTargetId;
}

/**
 * Rock-on-rock physics, right after the belt pass moved every rock. Hulls keep
 * their neighbourhood awake, so every pair a pilot can see collides, while
 * distant drifters skip pair tests entirely. Towed cargo is left to
 * `ContactCombat`, which owns the cargo smash and its score.
 */
export class BeltPhysics {
  private readonly towed = new Set<string>();
  /**
   * Frames since hull neighbourhoods were last woken. It starts due, so the
   * first frame wakes; after that a refresh every `WAKE_REFRESH_FRAMES` keeps
   * every rock near a hull awake, because that is well inside `SLEEP_FRAMES`
   * and a hull cannot cross `WAKE_RADIUS` between two refreshes.
   */
  private sinceWake: number = PHYSICS.WAKE_REFRESH_FRAMES;

  constructor(private readonly inputs: BeltPhysicsInputs) {}

  advance(): void {
    this.towed.clear();
    const wake = ++this.sinceWake >= PHYSICS.WAKE_REFRESH_FRAMES;
    if (wake) {
      this.sinceWake = 0;
    }
    for (const entity of this.inputs.actors.getAllEntities()) {
      if (wake) {
        this.inputs.rocks.wakeAround(entity.position, PHYSICS.WAKE_RADIUS);
      }
      const cargo = towedCargoId(entity);
      if (cargo !== undefined) {
        this.towed.add(cargo);
      }
    }
    this.inputs.rocks.collideAwake(this.towed, (_a, _b, contact) =>
      this.inputs.impacts.record(contact, 'rock', 'rock')
    );
  }
}
