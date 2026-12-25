import { createHash } from 'node:crypto';
import type { WebSocket } from 'ws';
import { logger } from '../../setup/serverLogger';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { cargoCapacity } from '../../shared/economy';
import { STOCK_LOADOUT } from '../../shared/loadout';
import { refitShip } from '../../shared/loadoutStats';
import { createGuestKey, isGuestKey, PILOT_HOLDER_MEMORY_MS } from '../../shared/pilotResume';
import { sanitizePlayerName } from '../../shared/player';
import { clearHaulerLatch } from '../../shared/shipAbilities';
import { applyShipKitStats } from '../../shared/shipKits';
import type { ShipKitId } from '../../shared-types';
import { SERVER_RELEASE_ID } from '../release';
import { type PersistentPilot, type RestorableFlight, restorableFlight } from '../world/WorldStore';
import type { GameEntity } from './EntityManager';
import type { PlayerMotionService } from './PlayerMotionService';
import type {
  PilotArrival,
  PilotClaim,
  PilotRestorePoint,
  PilotSessionArrival,
  PilotSessionInputs,
  PilotSessionJoin,
  PilotSessionRegistration,
  PilotSessionResume,
  PilotSessionResumeOutcome,
} from './types';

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
type SavedPilotResumeOutcome =
  | Extract<PilotSessionResumeOutcome, { ok: false }>
  | {
      readonly ok: true;
      readonly actor: GameEntity;
      readonly resumeToken: string;
      /** The pilot as saved before this resume committed its credential. */
      readonly point: PilotRestorePoint;
    };
type SavedPilotResume = {
  readonly saved: Readonly<PersistentPilot>;
  readonly token: string;
  readonly socket: WebSocket;
  readonly requestedKit: ShipKitId | undefined;
  readonly requestedName: string | undefined;
  readonly clientReleaseId: string | undefined;
};
/**
 * A pilot's holder: the page (or older client) that last took it, whether it
 * was an older client, and when its socket left.
 */
type PilotHolder = {
  readonly holder: string;
  readonly legacy: boolean;
  departedAt?: number;
};
type RecentPilotFlight = {
  readonly actor: GameEntity;
  readonly flight: RestorableFlight;
  readonly requestedKit: ShipKitId | undefined;
};

/** The SHA-256 digest the ledger saves in place of a guest key. */
function digest(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Holder entries one join looks at besides its own, so a join's holder work is O(1). */
const HOLDER_SWEEP_PER_HOLD = 2;

/** The claim a programmatic join or resume makes when its caller names none. */
const PLAYER_CLAIM: PilotClaim = { kind: 'player', holder: 'server' };

/**
 * Owns a pilot's session: the join, registration, live/saved resume, requested
 * identity, saved-flight restoration, the socket close that decides resume
 * grace versus removal, the map/tool-picker overlay hold, and the departure
 * cleanup that runs before the engine drops the registry entry. A join and a
 * saved resume each run as one engine arrival that saves the pilot last.
 *
 * A pilot is saved under the SHA-256 digest of its browser's guest key, which
 * never changes. One page holds each pilot (see `PilotClaim`); the holder is
 * remembered in memory only, so a restart forgets it.
 */
export class PilotSessionLifecycle {
  private readonly holders = new Map<GameEntity['id'], PilotHolder>();
  /**
   * New pilots that departed unsaved (`PilotLedger.unsaved`), with when, in
   * departure order. Each is forgotten `PILOT_HOLDER_MEMORY_MS` after it
   * departed (`forgetLapsed`), so this holds only recent departures.
   */
  private readonly lapsing = new Map<GameEntity['id'], number>();

  constructor(private readonly inputs: PilotSessionInputs) {}

  /**
   * The saved pilots that share this key's digest, which is copied data: the
   * key names none of them, and a join presenting it must not make another.
   */
  pilotsSharing(key: string): readonly GameEntity['id'][] | undefined {
    return this.inputs.ledger.pilotsSharing(digest(key));
  }

  /**
   * Why `claim` may not take pilot `id` now, if it may not. A player's join
   * always may. An automatic one may take a pilot its own page holds, one
   * no page holds, or one whose holder's socket left `PILOT_HOLDER_MEMORY_MS`
   * ago; any other is refused as `elsewhere`, and the client shows Play here.
   * An older client's join is refused as `conflict`, a reason it knows and
   * retries a few times, only while a current page holds the pilot: its
   * socket is connected or left less than `PILOT_HOLDER_MEMORY_MS` ago. An
   * older client mints a new join id on every Enter Universe and its new
   * socket can join before the old one closes, so an older holder never
   * blocks an older client's join, as on main.
   */
  private refuseClaim(
    id: GameEntity['id'],
    claim: PilotClaim
  ): Extract<PilotSessionResumeOutcome, { ok: false }> | undefined {
    const held = this.liveHolder(id);
    if (claim.kind === 'player' || held === undefined || held.holder === claim.holder) {
      return undefined;
    }
    if (claim.kind === 'legacy' && held.legacy) {
      return undefined;
    }
    return {
      ok: false,
      refusal: claim.kind === 'legacy' ? 'conflict' : 'elsewhere',
      error: 'Another page holds this pilot',
    };
  }

  /** Whether a holder's socket left `PILOT_HOLDER_MEMORY_MS` ago or more. */
  private gone(held: PilotHolder, now: number): boolean {
    return held.departedAt !== undefined && now - held.departedAt >= PILOT_HOLDER_MEMORY_MS;
  }

  /** Pilot `id`'s holder, unless it is gone; a gone holder is forgotten as it is read. */
  private liveHolder(id: GameEntity['id']): PilotHolder | undefined {
    const held = this.holders.get(id);
    if (held !== undefined && this.gone(held, this.inputs.now())) {
      this.holders.delete(id);
      return undefined;
    }
    return held;
  }

  /**
   * `claim`'s page holds pilot `id` from now on. A join does O(1) holder work:
   * besides its own entry it looks at `HOLDER_SWEEP_PER_HOLD` entries at the
   * front of the map, forgets each that is gone and moves the rest to the
   * back, so every entry is visited in turn and the map holds only pilots
   * held recently, never the whole saved world.
   */
  private hold(id: GameEntity['id'], claim: PilotClaim): void {
    const now = this.inputs.now();
    this.holders.delete(id);
    for (let visited = 0; visited < HOLDER_SWEEP_PER_HOLD; visited++) {
      const front = this.holders.entries().next();
      if (front.done === true) {
        break;
      }
      const [pilot, held] = front.value;
      this.holders.delete(pilot);
      if (!this.gone(held, now)) {
        this.holders.set(pilot, held);
      }
    }
    this.holders.set(id, { holder: claim.holder, legacy: claim.kind === 'legacy' });
  }

  /** The pilot's socket left: its holder's claim now lasts `PILOT_HOLDER_MEMORY_MS`. */
  private holderLeft(id: GameEntity['id']): void {
    const held = this.holders.get(id);
    if (held && held.departedAt === undefined) {
      held.departedAt = this.inputs.now();
    }
  }

  /** A world reset forgets every holder with the pilots. */
  reset(): void {
    this.holders.clear();
    this.lapsing.clear();
  }

  /**
   * The pilots that departed unsaved less than `PILOT_HOLDER_MEMORY_MS` ago,
   * whose keys still resume them. Only the shutdown flush reads this, off
   * the game loop, so it may walk every recent departure.
   */
  recentlyDeparted(): GameEntity['id'][] {
    const now = this.inputs.now();
    const recent: GameEntity['id'][] = [];
    for (const [id, departedAt] of this.lapsing) {
      if (now - departedAt < PILOT_HOLDER_MEMORY_MS) {
        recent.push(id);
      }
    }
    return recent;
  }

  /**
   * Forget each pilot that departed unsaved `PILOT_HOLDER_MEMORY_MS` ago or
   * more and is still unsaved and offline. Until then its key resumes the
   * same pilot and pose, under the same holder rules as a saved pilot's, so
   * a page that loses its socket cannot be displaced by another page's
   * automatic join. Run every frame; it reads the oldest departures first
   * and stops at the first still inside the window, so a frame's work is
   * amortized O(1) and never touches the disk.
   */
  forgetLapsed(): void {
    const now = this.inputs.now();
    for (const [id, departedAt] of this.lapsing) {
      if (now - departedAt < PILOT_HOLDER_MEMORY_MS) {
        return;
      }
      this.lapsing.delete(id);
      // One that came back is live again; its next departure starts over.
      if (this.inputs.actors.getEntity(id) === undefined && this.inputs.ledger.forgetUnsaved(id)) {
        this.holders.delete(id);
      }
    }
  }

  /**
   * A new pilot's first arrival under its guest key, run by the engine as one
   * unit: the actor, then its motion session, then its saved row last, so a
   * refused or failed join leaves no pilot online and no saved row. The
   * caller has established that the key names no pilot. Every new pilot is
   * made here, for current and older clients alike, and its row stays in
   * memory, unwritten, until it first has progress (`pilotHasProgress`) or a
   * saved world record names it (`PilotLedger.retain`). One that departs
   * before either is forgotten `PILOT_HOLDER_MEMORY_MS` later
   * (`forgetLapsed`), so a join-and-leave loop saves nothing.
   */
  join({
    id,
    name,
    socket,
    position,
    kitId,
    clientReleaseId,
    key = createGuestKey(),
    claim = PLAYER_CLAIM,
  }: PilotSessionJoin): PilotSessionArrival {
    const held = this.refuseHeld(id);
    if (held) {
      return held;
    }
    const joined = this.inputs.arrive(id, ({ place }) => {
      const actor = place({ name, socket, position, kitId });
      const session = this.openSession(actor, socket, key);
      if (!session.ok) {
        return session;
      }
      this.commitCredential(actor, session.resumeToken, clientReleaseId, true);
      return { ok: true as const, actor, resumeToken: session.resumeToken };
    });
    if (joined.ok) {
      this.hold(id, claim);
    }
    return joined;
  }

  /** Open a registered actor's motion session under its guest key, then save its digest. */
  register({
    actor,
    socket,
    key = createGuestKey(),
    clientReleaseId,
  }: PilotSessionRegistration): ReturnType<PlayerMotionService['register']> {
    const session = this.openSession(actor, socket, key);
    if (session.ok) {
      this.commitCredential(actor, session.resumeToken, clientReleaseId);
    }
    return session;
  }

  /**
   * Resume the pilot a guest key names: the live session, else the saved
   * pilot as one arrival. `unmatched` means the key names neither. The pilot
   * is found before the socket is judged: a key never moves its pilot onto
   * a socket carrying another one, whether the live session or the saved
   * row names it, and that `conflict` comes before any other refusal. Then
   * a held pilot, whose `restarting` every page retries, then the claim
   * (`refuseClaim`). A refusal changes nothing, so the key resumes the pilot
   * once its reason clears.
   */
  resume({
    token,
    claim = PLAYER_CLAIM,
    socket,
    requestedKit,
    requestedName,
    clientReleaseId,
  }: PilotSessionResume): PilotSessionResumeOutcome {
    if (!isGuestKey(token)) {
      return { ok: false, refusal: 'unmatched', error: 'Invalid guest key' };
    }
    const saved = this.inputs.ledger.findByTokenHash(digest(token));
    // One reading serves both lookups: a grace expiring between two would
    // find the owner live, then fail to resume it.
    const now = this.inputs.now();
    const pilot = this.inputs.motion.liveOwner(token, now) ?? saved?.id;
    if (pilot === undefined) {
      return { ok: false, refusal: 'unmatched', error: 'Guest key names no pilot' };
    }
    const occupant = this.inputs.actors.getEntityBySocket(socket);
    if (occupant && occupant.id !== pilot) {
      return { ok: false, refusal: 'conflict', error: 'Socket already carries another pilot' };
    }
    const refused = this.refuseHeld(pilot) ?? this.refuseClaim(pilot, claim);
    if (refused) {
      return refused;
    }
    const resumed = this.resumeNamed(saved, occupant, now, {
      token,
      socket,
      requestedKit,
      requestedName,
      clientReleaseId,
    });
    if (resumed.ok) {
      this.hold(resumed.actor.id, claim);
    }
    return resumed;
  }

  /** `resume` once the key's pilot may arrive on this socket under this claim. */
  private resumeNamed(
    saved: Readonly<PersistentPilot> | undefined,
    occupant: GameEntity | undefined,
    now: number,
    {
      token,
      socket,
      requestedKit,
      requestedName,
      clientReleaseId,
    }: Omit<PilotSessionResume, 'claim'>
  ): PilotSessionResumeOutcome {
    const live = this.inputs.motion.resume(token, socket, now);
    if (live.ok) {
      const point = this.restorePoint(live.actor.id);
      if (live.supersededSocket) {
        this.inputs.charged.cancel(live.actor);
      }
      this.inputs.ledger.rememberClientRelease(live.actor.id, clientReleaseId);
      this.settleExpiredDowning(live.actor, point);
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
    // A live session that refuses this socket, or a socket already carrying
    // a pilot, never falls through to a saved arrival: that arrival would
    // vacate the live actor the key names. The key resumes it once the
    // conflict clears.
    if (!saved || live.refusal === 'conflict') {
      return live;
    }
    if (occupant) {
      return { ok: false, refusal: 'conflict', error: 'Socket already carries another pilot' };
    }
    // A full session table refuses before the arrival admits, vacates or
    // places anything; `register` inside it stays the backstop.
    if (!this.inputs.motion.hasRoomFor(saved.id)) {
      return { ok: false, refusal: 'capacity', error: 'Motion session capacity exhausted' };
    }
    const resumed = this.inputs.arrive(saved.id, (arrival) =>
      this.resumeSaved(arrival, {
        saved,
        token,
        socket,
        requestedKit,
        requestedName,
        clientReleaseId,
      })
    );
    if (!resumed.ok) {
      return resumed;
    }
    const { point, ...committed } = resumed;
    this.settleExpiredDowning(committed.actor, point);
    return committed;
  }

  /**
   * A held pilot cannot arrive again before the restart: no credential it got
   * could be saved. Refused before the arrival, so its registered actor stays.
   * The refusal is retryable (`restarting`): the key resumes the saved row
   * once the server is back.
   */
  private refuseHeld(
    id: GameEntity['id']
  ): Extract<PilotSessionResumeOutcome, { ok: false }> | undefined {
    if (!this.inputs.ledger.withheld().has(id)) {
      return undefined;
    }
    logger.error('WORLD', 'held_pilot_arrival_refused', {
      releaseId: SERVER_RELEASE_ID,
      observedAt: this.inputs.now(),
      playerId: id,
    });
    return {
      ok: false,
      refusal: 'restarting',
      error: 'Pilot is held after a server failure until the server restarts',
    };
  }

  /** The pilot's saved row and downing as they stand now, for `withhold`. */
  restorePoint(id: GameEntity['id']): PilotRestorePoint {
    return {
      id,
      pilot: this.inputs.ledger.saved(id),
      downed: this.inputs.campaign.get('downed', id),
    };
  }

  /**
   * Latch a failure that left this pilot past undoing: a half-made actor
   * still registered, or a half-settled death behind a committed credential.
   * The pilot's saved row and downing go back to `point` and stay there, so
   * no later checkpoint, the crash path's shutdown flush included, saves the
   * actor or a token digest the client never received; the next frame stops
   * the server. The first hold on a pilot wins: a later one changes neither
   * the row nor the downing, and the latch already holds the first failure.
   * Only in-memory map writes, so it cannot mask the caller's error, and it is
   * safe inside a frame.
   */
  withhold(point: PilotRestorePoint, failure: Error): void {
    this.inputs.latch(failure);
    // A held pilot refuses every arrival until the restart, so no page holds it.
    this.holders.delete(point.id);
    if (this.inputs.ledger.withhold(point.id, point.pilot)) {
      this.inputs.campaign.holdDowned(point.id, point.downed);
    }
  }

  /**
   * Settle a downing whose deadline passed while the pilot was away, on a
   * live or a saved resume. It saves the death (downed record, wreck, cargo,
   * capture), so a saved resume runs it only after committing, outside the
   * arrival's undo. A settlement that throws has half-applied a real death
   * that no undo can reverse: the pilot is withheld at `point`, from before
   * the resume, so the next frame stops the server and no flush saves the
   * half-settled death or the resume's credential; the error is rethrown.
   */
  private settleExpiredDowning(actor: GameEntity, point: PilotRestorePoint): void {
    try {
      this.inputs.rescue.finishIfExpired(actor);
    } catch (error) {
      this.withhold(
        point,
        new Error('A resumed pilot’s expired downing failed to settle', { cause: error })
      );
      throw error;
    }
  }

  /**
   * The saved-pilot resume, run by the engine as one arrival. The pilot's row
   * is saved last, after every step that can fail or refuse, so an undone
   * resume saves nothing of itself; only a vacated expired-grace actor's
   * departure capture stays. A downing restores in memory only; `resume`
   * settles an expired one after this commits.
   */
  private resumeSaved(
    arrival: PilotArrival,
    { saved: record, token, socket, requestedKit, requestedName, clientReleaseId }: SavedPilotResume
  ): SavedPilotResumeOutcome {
    // Expired transport grace may still own an actor until the next
    // simulation tick. The same pilot arrives in its place.
    arrival.vacate();
    // Read after that departure's capture, and before anything below changes the pilot.
    const point = this.restorePoint(record.id);
    const { actor, saved, downed, flight } = this.arriveFromSave(
      arrival,
      point.pilot ?? record,
      socket,
      requestedKit
    );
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
    refitShip(actor, saved.loadout ?? STOCK_LOADOUT);
    if (flight && !downed) {
      this.restoreRecentFlight({ actor, flight, requestedKit });
    }
    const session = this.openSession(actor, socket, token);
    if (!session.ok) {
      return session;
    }
    this.inputs.seedInteractions();
    if (!this.inputs.rescue.restoreDowned(actor) && saved.health === 0) {
      actor.health = 0;
      this.inputs.actors.scheduleShipRespawn(actor);
    }
    this.commitCredential(actor, session.resumeToken, clientReleaseId);
    return { ok: true, actor, resumeToken: session.resumeToken, point };
  }

  /**
   * Bring a saved pilot back as a new actor from its saved record, read after
   * any expired-grace actor has left, since that removal captured its last flight.
   */
  private arriveFromSave(
    { place }: PilotArrival,
    saved: Readonly<PersistentPilot>,
    socket: WebSocket,
    requestedKit: ShipKitId | undefined
  ): SavedPilotArrival {
    const downed = this.inputs.campaign.get('downed', saved.id) != null;
    const flight = restorableFlight(saved, this.inputs.now());
    const actor = place({
      name: saved.name,
      socket,
      position: flight?.position,
      kitId: downed ? saved.kitId : (requestedKit ?? flight?.kitId),
    });
    return { actor, saved, downed, flight };
  }

  /** The motion session under the pilot's guest key; nothing is saved yet. */
  private openSession(
    actor: GameEntity,
    socket: WebSocket,
    key: string
  ): ReturnType<PlayerMotionService['register']> {
    // No retry turns an AI ship into a pilot: a server fault, so throw.
    if (actor.botRole !== undefined) {
      throw new Error(`AI ship ${actor.id} cannot register pilot credentials`);
    }
    return this.inputs.motion.register(actor, socket, this.inputs.now(), key);
  }

  /**
   * Save the pilot as it now stands under its guest key's digest; a new
   * pilot's row waits in memory until it has progress.
   */
  private commitCredential(
    actor: GameEntity,
    resumeToken: string,
    clientReleaseId: string | undefined,
    newPilot = false
  ): void {
    this.inputs.ledger.recordRegistration({
      actor,
      tokenHash: digest(resumeToken),
      clientReleaseId,
      ...(newPilot ? { unsavedUntilProgress: true as const } : {}),
    });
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
      this.holderLeft(actor.id);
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
   * checkpoint carries it. Call it only through that removal (`removePlayer`,
   * or an arrival vacating a rejoin's expired-grace actor).
   */
  depart(id: string): void {
    this.holderLeft(id);
    this.inputs.rescue.cancel(id);
    const traveler = this.inputs.actors.getEntity(id);
    if (traveler?.furnaceTransit) {
      this.inputs.travel.finish(traveler, this.inputs.now());
    }
    this.inputs.ledger.capture(id);
    this.inputs.ledger.released(id);
    if (this.inputs.ledger.unsaved(id)) {
      // Kept in memory only, under its key and holder, until `forgetLapsed`.
      this.lapsing.delete(id);
      this.lapsing.set(id, this.inputs.now());
    }
    this.inputs.motion.forgetActor(id);
    const departing = this.inputs.actors.getEntity(id);
    if (departing) {
      this.inputs.abilities.cancelArmedBoost(departing.id, departing.harpoonTargetId);
      clearHaulerLatch(departing);
    }
    this.inputs.pickups.releaseOwner(id);
  }

  /**
   * Release what a failed arrival's session holds, without capturing it: the
   * actor may be half restored, and a capture would overwrite the pilot's
   * saved record with it. Call it only through GameEngine's arrival undo.
   */
  abandon(id: string): void {
    this.inputs.rescue.cancel(id);
    this.inputs.ledger.released(id);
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
      clearHaulerLatch(actor);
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
