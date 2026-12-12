import { SHIP } from '../../shared/constants/gameplay';
import { calculateHealthRegenDelayFrames } from '../../shared/constants/health';
import { COOPERATIVE } from '../../shared/cooperativeRules';
import { clearHaulerLatch } from '../../shared/shipAbilities';
import type { Position } from '../../shared-types';
import type { GameEntity } from './EntityManager';
import type { CrewRescueInputs, RescueAction } from './types';

/** Owns rescue holds and downed transitions; never commits storage. */
export class CrewRescueManager {
  constructor(private readonly inputs: CrewRescueInputs) {}

  act(id: string, action: RescueAction): boolean {
    const actor = this.inputs.actors.getEntity(id);
    if (!this.inputs.campaign.activated || !actor?.ws || actor.furnaceTransit) {
      return false;
    }
    const now = this.inputs.now();
    if (action.kind === 'release') {
      this.cancel(id);
      return true;
    }
    if (action.kind === 'give-up') {
      if (actor.downedUntil == null || actor.downedUntil === 0 || Number.isNaN(actor.downedUntil)) {
        return false;
      }
      this.settle(actor);
      return true;
    }
    const target = this.inputs.actors.getEntity(action.targetId);
    if (
      !target?.ws ||
      target.downedUntil == null ||
      target.downedUntil === 0 ||
      Number.isNaN(target.downedUntil) ||
      target.downedUntil <= now ||
      target.id === id ||
      actor.health <= 0 ||
      actor.exploding ||
      actor.overlayHold === true ||
      (actor.downedUntil != null && actor.downedUntil !== 0 && !Number.isNaN(actor.downedUntil)) ||
      Math.hypot(actor.position.x - target.position.x, actor.position.y - target.position.y) >
        COOPERATIVE.reviveRadius
    ) {
      return false;
    }
    if (actor.rescue?.targetId === target.id) {
      return true;
    }
    actor.rescue = { targetId: target.id, completesAt: Math.floor(now + COOPERATIVE.reviveMs) };
    actor.velocity = { x: 0, y: 0 };
    actor.thrusting = false;
    actor.contourLock = null;
    actor.knockbackVelocityLimit = 0;
    this.inputs.motion.invalidateLife(actor.id, now);
    return true;
  }

  cancelOnMovement(id: string, position?: Position, velocity?: Position, angle?: number): void {
    const actor = this.inputs.actors.getEntity(id);
    if (
      actor?.rescue &&
      ((position &&
        Math.hypot(position.x - actor.position.x, position.y - actor.position.y) > 0.5) ||
        (velocity && Math.hypot(velocity.x, velocity.y) > 0.01) ||
        (angle !== undefined && Math.abs(angle - actor.angle) > 0.01))
    ) {
      this.cancel(id);
    }
  }

  cancel(id: string): void {
    const actor = this.inputs.actors.getEntity(id);
    if (actor?.rescue) {
      actor.rescue = null;
    }
  }

  down(actor: GameEntity, cause: string): void {
    this.inputs.charged.cancel(actor);
    const deadline = Math.floor(this.inputs.now() + COOPERATIVE.downedMs);
    actor.downedUntil = deadline;
    actor.deathCause = cause;
    actor.exploding = false;
    delete actor.explodeTime;
    actor.velocity = { x: 0, y: 0 };
    actor.thrusting = false;
    actor.contourLock = null;
    this.inputs.abilities.cancelArmedBoost(actor.id, actor.harpoonTargetId);
    clearHaulerLatch(actor);
    actor.utilityFlight = null;
    actor.abilityActiveFrames = 0;
    this.inputs.campaign.set({
      kind: 'downed',
      id: actor.id,
      position: { ...actor.position },
      deadline,
      cause,
    });
    // The downing is saved, so the pilot it names is too: a reconnect or a
    // restart finds both, and nothing saved names a forgotten pilot.
    this.inputs.ledger.retain(actor.id);
    this.inputs.motion.invalidateLife(actor.id, this.inputs.now());
    this.inputs.ledger.capture(actor.id);
  }

  /**
   * Settle a live pilot's downing (bleed-out in the frame, or Give Up). A
   * settlement that throws has half-applied a death no undo reverses, so the
   * pilot is held at its saved state from just before, which latches the
   * failure for the next frame; only in-memory writes, so it is safe inside
   * the frame. A resume settles through `finishIfExpired` instead, holding
   * its own earlier restore point.
   */
  private settle(actor: GameEntity): void {
    const point = this.inputs.restorePoint(actor.id);
    try {
      this.finish(actor);
    } catch (error) {
      this.inputs.withhold(
        point,
        new Error('A downed pilot’s death failed to settle', { cause: error })
      );
      throw error;
    }
  }

  private finish(actor: GameEntity): void {
    if (actor.downedUntil == null || actor.downedUntil === 0 || Number.isNaN(actor.downedUntil)) {
      return;
    }
    actor.downedUntil = null;
    // Downed clients stop sending poses; the respawn is fresh authoritative activity.
    actor.lastUpdate = this.inputs.now();
    this.inputs.campaign.removeDowned(actor.id);
    actor.exploding = true;
    actor.explodeTime = SHIP.EXPLODE_DURATION_FRAMES;
    this.inputs.terminalDeath(actor, actor.deathCause ?? 'asteroid');
  }

  advance(now: number): void {
    if (!this.inputs.campaign.activated) {
      return;
    }
    const players = this.inputs.actors.getHumanPlayers();
    for (const actor of players) {
      if (
        actor.downedUntil != null &&
        actor.downedUntil !== 0 &&
        !Number.isNaN(actor.downedUntil) &&
        actor.downedUntil <= now
      ) {
        this.settle(actor);
      }
    }
    for (const actor of players) {
      const rescue = actor.rescue;
      if (!rescue) {
        continue;
      }
      const target = this.inputs.actors.getEntity(rescue.targetId);
      if (
        !actor.ws ||
        actor.health <= 0 ||
        actor.exploding ||
        actor.overlayHold === true ||
        actor.furnaceTransit ||
        !target?.ws ||
        target.downedUntil == null ||
        target.downedUntil === 0 ||
        Number.isNaN(target.downedUntil) ||
        Math.hypot(actor.position.x - target.position.x, actor.position.y - target.position.y) >
          COOPERATIVE.reviveRadius ||
        Math.hypot(actor.velocity.x, actor.velocity.y) > 0.01
      ) {
        this.cancel(actor.id);
        continue;
      }
      actor.velocity = { x: 0, y: 0 };
      actor.thrusting = false;
      if (now < rescue.completesAt) {
        continue;
      }
      target.downedUntil = null;
      target.lastUpdate = now;
      target.health = target.maxHealth * COOPERATIVE.reviveHealthFraction;
      target.healthRegenTimer = calculateHealthRegenDelayFrames();
      target.spawnProtectionTimer = SHIP.INVINCIBILITY_DURATION_FRAMES;
      target.exploding = false;
      delete target.deathCause;
      this.inputs.campaign.removeDowned(target.id);
      this.inputs.motion.invalidateLife(target.id, now);
      this.inputs.ledger.capture(target.id);
      this.cancel(actor.id);
    }
  }

  finishIfExpired(actor: GameEntity): void {
    if (
      actor.downedUntil != null &&
      actor.downedUntil !== 0 &&
      !Number.isNaN(actor.downedUntil) &&
      actor.downedUntil <= this.inputs.now()
    ) {
      this.finish(actor);
    }
  }

  /**
   * Put a saved downing back on a resuming hull, in memory only: a deadline
   * that already passed is settled by `finishIfExpired`, which the resume
   * runs once its credential is saved, so a failed resume settles nothing.
   */
  restoreDowned(actor: GameEntity): boolean {
    const downed = this.inputs.campaign.get('downed', actor.id);
    if (downed == null) {
      return false;
    }
    actor.position = { ...downed.position };
    actor.health = 0;
    actor.downedUntil = downed.deadline;
    actor.deathCause = downed.cause;
    actor.exploding = false;
    actor.velocity = { x: 0, y: 0 };
    delete actor.spawnProtectionTimer;
    this.inputs.motion.invalidateLife(actor.id, this.inputs.now());
    return true;
  }

  transportClosed(id: string): void {
    this.cancel(id);
    const players = this.inputs.actors.getHumanPlayers();
    for (const rescuer of players) {
      if (rescuer.rescue?.targetId === id) {
        this.cancel(rescuer.id);
      }
    }
  }
}
