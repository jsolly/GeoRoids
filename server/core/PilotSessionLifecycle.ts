import { createHash } from 'node:crypto';
import type { WebSocket } from 'ws';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { cargoCapacity } from '../../shared/economy';
import { sanitizePlayerName } from '../../shared/player';
import { clearHaulerLatch } from '../../shared/shipAbilities';
import { applyShipKitStats } from '../../shared/shipKits';
import type { ShipKitId } from '../../shared-types';
import { type PersistentPilot, type RestorableFlight, restorableFlight } from '../world/WorldStore';
import { PILOT_RESUME_TOKEN_PATTERN } from './constants';
import type { GameEntity } from './EntityManager';
import type { PlayerMotionService } from './PlayerMotionService';
import type { PilotSessionInputs, PilotSessionRegistration, PilotSessionResume } from './types';

// These private shapes each belong to exactly one private helper.
type RequestedPilotIdentity = {
  readonly actor: GameEntity;
  readonly requestedKit: ShipKitId | undefined;
  readonly requestedName: string | undefined;
  readonly invalidateMotionOnKitChange: boolean;
};
type SavedPilotArrival = {
  readonly actor: GameEntity;
  readonly saved: Readonly<PersistentPilot>;
  readonly downed: boolean;
  readonly flight: RestorableFlight | undefined;
};
type SavedPilotResume = {
  readonly saved: Readonly<PersistentPilot>;
  readonly socket: WebSocket;
  readonly requestedKit: ShipKitId | undefined;
  readonly requestedName: string | undefined;
  readonly clientReleaseId: string | undefined;
};
type RecentPilotFlight = {
  readonly actor: GameEntity;
  readonly flight: RestorableFlight;
  readonly requestedKit: ShipKitId | undefined;
};

/**
 * Owns a pilot's session: registration, live/saved resume, requested identity,
 * saved-flight restoration, the socket close that decides resume grace versus
 * removal, the map/tool-picker overlay hold, and the departure cleanup that runs
 * before the engine drops the registry entry.
 */
export class PilotSessionLifecycle {
  constructor(private readonly inputs: PilotSessionInputs) {}

  register({
    actor,
    socket,
    clientReleaseId,
  }: PilotSessionRegistration): ReturnType<PlayerMotionService['register']> {
    if (actor.botRole !== undefined) {
      return { ok: false, error: 'AI ships cannot register pilot credentials' };
    }
    const result = this.inputs.motion.register(actor, socket, this.inputs.now());
    if (!result.ok) {
      return result;
    }
    this.inputs.ledger.recordRegistration({
      actor,
      tokenHash: createHash('sha256').update(result.resumeToken).digest('hex'),
      clientReleaseId,
    });
    return result;
  }

  resume({
    token,
    socket,
    requestedKit,
    requestedName,
    clientReleaseId,
  }: PilotSessionResume): ReturnType<PlayerMotionService['resume']> {
    if (!PILOT_RESUME_TOKEN_PATTERN.test(token)) {
      return { ok: false, error: 'Invalid pilot resume token' };
    }
    const hash = createHash('sha256').update(token).digest('hex');
    const saved = this.inputs.ledger.findByTokenHash(hash);
    const live = this.inputs.motion.resume(token, socket, this.inputs.now());
    if (live.ok) {
      if (live.supersededSocket) {
        this.inputs.charged.cancel(live.actor);
      }
      this.inputs.ledger.rememberClientRelease(live.actor.id, clientReleaseId);
      this.inputs.rescue.finishIfExpired(live.actor);
      if (
        live.actor.downedUntil == null ||
        live.actor.downedUntil === 0 ||
        Number.isNaN(live.actor.downedUntil)
      ) {
        this.applyRequestedPilotIdentity({
          actor: live.actor,
          requestedKit,
          requestedName,
          invalidateMotionOnKitChange: true,
        });
      }
      return live;
    }
    if (!saved || this.inputs.actors.getEntityBySocket(socket)) {
      return live;
    }
    // Expired transport grace may still own an actor until the next simulation
    // tick. The same pilot arrives in its place, so swapping it must not pause
    // the world for a solo pilot and resume it a moment later.
    return this.inputs.replaceActor(saved.id, () =>
      this.resumeSaved({ saved, socket, requestedKit, requestedName, clientReleaseId })
    );
  }

  /** The saved-pilot resume, run by the engine in place of any expired-grace actor. */
  private resumeSaved({
    saved: record,
    socket,
    requestedKit,
    requestedName,
    clientReleaseId,
  }: SavedPilotResume): ReturnType<PlayerMotionService['resume']> {
    const { actor, saved, downed, flight } = this.arriveFromSave(record, socket, requestedKit);
    if (saved.hullColor != null && saved.hullColor !== '') {
      actor.color = saved.hullColor;
    }
    this.applyRequestedPilotIdentity({
      actor,
      requestedKit: undefined,
      requestedName,
      invalidateMotionOnKitChange: false,
    });
    actor.score = this.inputs.localPlayground ? Math.max(5_000, saved.score) : saved.score;
    actor.cargo = saved.cargo ?? 0;
    actor.purchases = [...(saved.purchases ?? [])];
    this.fitCargo(actor);
    actor.silk = saved.silk ?? 0;
    actor.equipment = [...(saved.equipment ?? [])];
    if (flight && !downed) {
      this.restoreRecentFlight({ actor, flight, requestedKit });
    }
    const registered = this.register({ actor, socket, clientReleaseId });
    if (!registered.ok) {
      this.inputs.removeActor(actor.id);
      return registered;
    }
    this.inputs.seedInteractions();
    if (!this.inputs.rescue.restoreDowned(actor) && saved.health === 0) {
      actor.health = 0;
      this.inputs.actors.scheduleShipRespawn(actor);
    }
    this.inputs.ledger.capture(actor.id);
    return { ok: true, actor, resumeToken: registered.resumeToken };
  }

  /**
   * Bring a saved pilot back as a new actor. Reads the saved record after any
   * expired-grace actor has left, since that removal captured its last flight.
   */
  private arriveFromSave(
    record: Readonly<PersistentPilot>,
    socket: WebSocket,
    requestedKit: ShipKitId | undefined
  ): SavedPilotArrival {
    const saved = this.inputs.ledger.saved(record.id) ?? record;
    const downed = this.inputs.campaign.get('downed', saved.id) != null;
    const flight = restorableFlight(saved, this.inputs.now());
    const actor = this.inputs.addActor({
      id: saved.id,
      name: saved.name,
      socket,
      position: flight?.position,
      kitId: downed ? saved.kitId : (requestedKit ?? flight?.kitId),
    });
    return { actor, saved, downed, flight };
  }

  /**
   * The gameplay socket closed. Returns true when the pilot keeps a resume
   * grace window; false tells the caller to remove the pilot.
   */
  transportClosed(ws: WebSocket): boolean {
    const actor = this.inputs.actors.getEntityBySocket(ws);
    if (actor?.furnaceTransit) {
      this.inputs.travel.finish(actor, this.inputs.now());
    }
    if (actor) {
      this.inputs.rescue.transportClosed(actor.id);
    }
    const closed = this.inputs.motion.transportClosed(ws, this.inputs.now());
    if (closed && actor) {
      this.inputs.charged.cancel(actor);
      if (this.inputs.abilities.cancelArmedBoost(actor.id, actor.harpoonTargetId)) {
        clearHaulerLatch(actor);
      }
    }
    return closed;
  }

  /**
   * Release what a departing pilot's session holds. GameEngine's removal
   * calls this while the actor is still registered, so the final capture reads
   * the live hull, and before the pause re-evaluation, so the last departure's
   * checkpoint carries it. Call it only through that removal (`removeActor`,
   * or `replaceActor` for a rejoin's expired-grace actor).
   */
  depart(id: string): void {
    this.inputs.rescue.cancel(id);
    const traveler = this.inputs.actors.getEntity(id);
    if (traveler?.furnaceTransit) {
      this.inputs.travel.finish(traveler, this.inputs.now());
    }
    this.inputs.ledger.capture(id);
    this.inputs.motion.forgetActor(id);
    const departing = this.inputs.actors.getEntity(id);
    if (departing) {
      this.inputs.abilities.cancelArmedBoost(departing.id, departing.harpoonTargetId);
      departing.harpoonTargetId = null;
      delete departing.harpoonLatchPos;
    }
    this.inputs.pickups.releaseOwner(id);
  }

  /**
   * Release what a failed arrival's session holds, without capturing it: the
   * actor may be half restored, and a capture would overwrite the pilot's
   * saved record with it. Call it only through GameEngine's arrival cleanup.
   */
  abandon(id: string): void {
    this.inputs.rescue.cancel(id);
    this.inputs.motion.forgetActor(id);
    this.inputs.pickups.releaseOwner(id);
  }

  /**
   * Map/tool-picker hold: freeze this hull, skip collisions, and blink when the
   * overlay closes. Session-only; not written to the world database.
   */
  setOverlayHold(id: string, held: boolean): void {
    const entity = this.inputs.actors.getEntity(id);
    if (!entity) {
      return;
    }
    if (entity.furnaceTransit) {
      return;
    }
    const wasHeld = entity.overlayHold === true;
    if (held) {
      this.inputs.rescue.cancel(id);
      entity.contourLock = null;
      entity.overlayHold = true;
      entity.velocity = { x: 0, y: 0 };
      entity.knockbackVelocityLimit = 0;
      entity.thrusting = false;
      return;
    }
    if (wasHeld) {
      entity.overlayHold = false;
      if (!entity.exploding && entity.health > 0 && entity.respawnTimer === undefined) {
        entity.spawnProtectionTimer = SHIP.INVINCIBILITY_DURATION_FRAMES;
      }
      return;
    }
    entity.overlayHold = false;
  }

  private applyRequestedPilotIdentity({
    actor,
    requestedKit,
    requestedName,
    invalidateMotionOnKitChange,
  }: RequestedPilotIdentity): void {
    if (requestedKit && requestedKit !== actor.kitId) {
      applyShipKitStats(actor, requestedKit);
      this.fitCargo(actor);
      actor.harpoonTargetId = null;
      delete actor.harpoonLatchPos;
      if (invalidateMotionOnKitChange) {
        this.inputs.motion.invalidateLife(actor.id, this.inputs.now());
      }
    }
    const name = sanitizePlayerName(requestedName ?? '');
    if (!name || name === actor.name) {
      return;
    }
    const taken = this.inputs.actors
      .getHumanPlayers()
      .some(
        (candidate) =>
          candidate.id !== actor.id && candidate.name.toLowerCase() === name.toLowerCase()
      );
    if (taken) {
      return;
    }
    actor.name = name;
  }

  private restoreRecentFlight({ actor, flight, requestedKit }: RecentPilotFlight): void {
    actor.angle = flight.angle;
    if (!requestedKit || requestedKit === flight.kitId) {
      actor.mass = flight.mass;
      actor.health = flight.health > 0 ? Math.min(flight.health, actor.maxHealth) : actor.maxHealth;
      const elapsedFrames = Math.floor(
        (Math.max(0, this.inputs.now() - flight.lastSeenAt) * GAME.FPS) / 1000
      );
      actor.healthRegenTimer = Math.max(0, (flight.healthRegenTimer ?? 0) - elapsedFrames);
    }
    if (flight.velocity) {
      actor.velocity = { x: flight.velocity.x, y: flight.velocity.y };
    }
    delete actor.spawnProtectionTimer;
  }

  private fitCargo(entity: GameEntity): void {
    entity.cargo = Math.min(entity.cargo, cargoCapacity(entity.kitId));
  }
}
