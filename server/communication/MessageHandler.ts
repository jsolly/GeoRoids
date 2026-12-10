import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { logger } from '../../setup/serverLogger';
import { withinDarkFurnaceReach } from '../../shared/furnaceField';
import { isTownSquareArrival } from '../../shared/furnaces';
import { MAX_TICK_DEBT_MS } from '../../shared/gameClock';
import {
  createGuestKey,
  PILOT_MOVED_CLOSE_CODE,
  SHARED_GUEST_KEY_ERROR,
} from '../../shared/pilotResume';
import { sanitizePlayerName } from '../../shared/player';
import { getShipKit } from '../../shared/shipKits';
import { ASTEROID_INTERACTIONS_CAPABILITY } from '../../shared/snapshotProtocol';
import { getTerrainSeed } from '../../shared/terrainField';
import type {
  AbilityUsedEvent,
  PlayerJoin,
  PlayerShotAcknowledgement,
  ResumeRefusal,
  ResumeRefused,
} from '../../shared-types';
import type { GameEntity } from '../core/EntityManager';
import type { GameEngine } from '../core/GameEngine';
import type { MotionOutcome } from '../core/PlayerMotionService';
import { seatAvailable } from '../core/pilotSeats';
import type { AppliedAsteroidHit, PilotClaim } from '../core/types';
import { SERVER_RELEASE_ID } from '../release';
import type { GameStateBroadcaster } from '../services/GameStateBroadcaster';
import { type ClientCommand, decodeClientCommand } from './clientCommandDecoder';

type CommandOf<Type extends ClientCommand['type']> = Extract<ClientCommand, { type: Type }>;

/** At most one `new_pilots_paced` warning per minute while new pilots are refused. */
const NEW_PILOTS_PACED_LOG_MS = 60_000;

/** A cached older client's keyless join, refused while the new-pilot budget refills. */
export const NEW_PILOTS_PACED_ERROR = 'The game server is busy; try again in a minute';

export class MessageHandler {
  private gameEngine: GameEngine;
  private broadcaster: GameStateBroadcaster;
  private joinAttempts = new WeakMap<WebSocket, { startedAt: number; count: number }>();
  private outdatedJoinLogged = new WeakSet<WebSocket>();
  private motionRejections = new WeakMap<
    WebSocket,
    { lastThrottleAt: number; suppressed: number }
  >();
  private snapshotResyncLogs = new WeakMap<
    WebSocket,
    { lastThrottleAt: number; suppressed: number }
  >();
  /** The last `new_pilots_paced` warning, shared by every socket since the budget is. */
  private pacedNewPilotLog: { lastThrottleAt: number; suppressed: number } | undefined;

  constructor(gameEngine: GameEngine, broadcaster: GameStateBroadcaster) {
    this.gameEngine = gameEngine;
    this.broadcaster = broadcaster;
  }

  public handleMessage(message: unknown, ws: WebSocket): void {
    if (!this.gameEngine.checkpointer.healthy()) {
      this.broadcaster.sendError(ws, 'World storage unavailable; server restarting');
      return;
    }
    const decoded = decodeClientCommand(message);
    if (!decoded.ok) {
      if (decoded.logUnknown === true) {
        logger.warn(`Unknown message type: ${decoded.messageType}`);
      }
      if (decoded.messageType === 'join') {
        if (decoded.reason === 'outdated-protocol') {
          // A cached client from before this deploy: routine, answered with
          // its refresh message, and not counted toward the join limit.
          // Logged once per socket: these joins are uncounted, so a stuck tab
          // could otherwise write a line per message forever.
          if (!this.outdatedJoinLogged.has(ws)) {
            this.outdatedJoinLogged.add(ws);
            logger.info('STATE', 'join_outdated_client', { releaseId: SERVER_RELEASE_ID });
          }
        } else {
          if (!this.admitJoinAttempt(ws)) {
            return;
          }
          // A malformed guest key, page session or takeover is refused loudly.
          logger.warn('STATE', 'join_rejected', {
            releaseId: SERVER_RELEASE_ID,
            error: decoded.error ?? 'Invalid join',
          });
        }
      }
      if (decoded.error != null && decoded.error !== '') {
        this.broadcaster.sendError(ws, decoded.error);
      }
      return;
    }
    const command = decoded.command;
    const commandType = command.type;
    if (
      this.gameEngine.getPlayerBySocket(ws)?.furnaceTransit &&
      ['update', 'shoot', 'useAbility', 'setHaulerUtility', 'setScoutUtility'].includes(commandType)
    ) {
      return;
    }

    try {
      switch (commandType) {
        case 'join':
          this.handleJoin(ws, command);
          break;

        case 'leave': {
          const owner = this.gameEngine.getPlayerBySocket(ws);
          if (owner) {
            this.gameEngine.removePlayer(owner.id);
            this.broadcaster.broadcastPlayerLeft(owner.id);
          }
          break;
        }

        case 'snapshotResync':
          if (this.gameEngine.getPlayerBySocket(ws)) {
            this.logSnapshotResync(ws, Date.now(), this.gameEngine.getServerTime());
            this.broadcaster.requestSnapshotKeyframe(ws, {
              recovery: true,
              atlasReset: command.atlasReset,
            });
          }
          break;

        case 'snapshotAck':
          if (this.gameEngine.getPlayerBySocket(ws)) {
            this.broadcaster.acknowledgeSnapshot(ws, command.sequence);
          }
          break;

        case 'travelFurnace': {
          const owner = this.gameEngine.getPlayerBySocket(ws);
          if (owner?.id !== command.id) {
            break;
          }
          const issue = this.gameEngine.furnaceTravel.start(command.id, command.destinationId);
          this.broadcaster.sendToWebSocket(ws, {
            type: 'furnaceTravelResult',
            data: { ok: issue == null || issue === '', message: issue ?? 'Travelling' },
            timestamp: this.gameEngine.getServerTime(),
          });
          if (issue == null || issue === '') {
            this.broadcaster.broadcastGameState();
          }
          break;
        }

        case 'crewAction': {
          const owner = this.gameEngine.getPlayerBySocket(ws);
          if (owner?.id === command.id) {
            if (command.action.kind === 'withdraw-supply') {
              this.gameEngine.supplyRestoration.withdraw(owner.id);
            } else {
              this.gameEngine.crewRescue.act(owner.id, command.action);
            }
          }
          break;
        }
        case 'useAbility':
          this.handleUseAbility(ws, command);
          break;

        case 'setHaulerUtility':
          this.handleSetHaulerUtility(ws, command);
          break;
        case 'setScoutUtility':
          this.handleSetScoutUtility(ws, command);
          break;
        case 'buyStoreItem':
          this.handleBuyStoreItem(ws, command);
          break;

        case 'update':
          this.handlePlayerUpdate(ws, command);
          break;

        case 'chargeWeapon': {
          const pilot = this.gameEngine.getPlayerBySocket(ws);
          if (pilot?.id === command.id) {
            const laser = this.gameEngine.chargedWeapons.request(pilot.id, command.action);
            if (laser) {
              this.broadcastAppliedAsteroidHits(
                this.gameEngine.laserCombat.resolveSpawned(laser.id)
              );
            }
          }
          break;
        }
        case 'shoot':
          this.handlePlayerShoot(ws, command);
          break;

        case 'ping':
          this.handlePing(ws, command.probeId);
          break;

        default:
          throw new Error(`Unexpected client command type: ${commandType}`);
      }
    } catch (error) {
      logger.error(
        'Error handling message',
        {
          messageType: commandType,
          messageId: 'id' in command ? command.id : '<missing>',
        },
        error
      );
      this.broadcaster.sendError(ws, 'Internal server error');
    }
  }

  /**
   * Count one join attempt on this socket, a malformed one included: past
   * five in ten seconds the socket is closed, so a flood of joins, valid or
   * not, neither runs nor logs per message.
   */
  private admitJoinAttempt(ws: WebSocket): boolean {
    const now = Date.now();
    let attempts = this.joinAttempts.get(ws);
    if (!attempts || now - attempts.startedAt >= 10_000) {
      attempts = { startedAt: now, count: 0 };
      this.joinAttempts.set(ws, attempts);
    }
    if (++attempts.count > 5) {
      ws.close(1008, 'Too many join requests');
      return false;
    }
    return true;
  }

  private handleJoin(ws: WebSocket, command: CommandOf<'join'>): void {
    let { id, name } = command;
    if (!this.admitJoinAttempt(ws)) {
      return;
    }
    logger.debug(
      'Handling join message',
      command.pageSession === undefined ? { joinId: id } : { pageSession: command.pageSession }
    );

    if (this.gameEngine.cooperative.activated && command.cooperativeVersion !== 1) {
      this.broadcaster.sendError(ws, 'Refresh this client to join the cooperative campaign');
      return;
    }
    name = sanitizePlayerName(name);
    if (!name) {
      this.broadcaster.sendError(ws, 'Player ID or name is missing or invalid');
      return;
    }

    // The join's id names the page (a current client's page session) or an
    // older client's own join id, not a pilot; `playerId` is logged only once
    // the pilot is known.
    logger.debug('Player join', {
      ...(command.pageSession === undefined
        ? { joinId: id }
        : { pageSession: command.pageSession }),
      position: command.position,
      kitId: command.kitId,
    });

    // A page session id marks a current client: it says whether the player
    // started this join. A cached older client sends none, and the holder it
    // claims as is its own join id.
    const claim: PilotClaim =
      command.pageSession === undefined
        ? { kind: 'legacy', holder: `legacy:${id}` }
        : { kind: command.takeover ? 'player' : 'automatic', holder: command.pageSession };
    if (command.staleResumeToken === true) {
      this.expireOlderClientKey(ws);
      return;
    }
    const key = command.resumeToken;
    if (key !== undefined && this.refuseUnnamedKey(ws, key, claim)) {
      return;
    }
    let resumeToken: string;
    let player: GameEntity;
    let resumedSession = false;
    if (key !== undefined && this.gameEngine.pilotSessions.pilotNamedBy(key) !== undefined) {
      const resumed = this.gameEngine.pilotSessions.resume({
        token: key,
        claim,
        socket: ws,
        requestedKit: command.kitId,
        requestedName: name,
        clientReleaseId: command.clientReleaseId,
      });
      if (!resumed.ok) {
        this.refuseResume(ws, resumed.refusal, resumed.error);
        return;
      }
      player = resumed.actor;
      resumedSession = true;
      id = player.id;
      name = player.name;
      resumeToken = resumed.resumeToken;
      resumed.supersededSocket?.close(PILOT_MOVED_CLOSE_CODE, 'Session moved to another socket');
    } else {
      const created = this.newPilotId(ws, id, name, claim);
      if (!created.ok) {
        this.broadcaster.sendError(ws, created.error);
        return;
      }
      id = created.id;
      const arrival =
        command.position != null && isTownSquareArrival(command.position)
          ? command.position
          : undefined;
      const joined = this.gameEngine.pilotSessions.join({
        id,
        name,
        socket: ws,
        position: arrival,
        kitId: command.kitId,
        clientReleaseId: command.clientReleaseId,
        // A cached older client's first join has no key: the server makes one.
        key: key ?? createGuestKey(),
        claim,
      });
      if (!joined.ok) {
        if (joined.paced === true) {
          this.refuseNewPilot(ws, claim);
        } else {
          this.broadcaster.sendError(ws, joined.error);
        }
        return;
      }
      player = joined.actor;
      resumeToken = joined.resumeToken;
      if (key !== undefined && claim.kind !== 'legacy') {
        // A current client's key named no pilot. Expected for a first visit;
        // a run of these from returning players during deploy skew means a
        // key stopped reaching its pilot. Pilot id and origin only, never the key.
        logger.info('STATE', 'guest_key_new_pilot', {
          playerId: id,
          origin: claim.kind === 'player' ? 'takeover' : 'automatic',
        });
      }
    }

    const snapshotVersion = this.broadcaster.negotiateSnapshot(ws, command.worldRemains === 1);
    const provenance = this.gameEngine.pilotLedger.provenance(id);

    // Send confirmation to the joining player
    this.broadcaster.sendToWebSocket(ws, {
      type: 'joined',
      data: {
        id,
        name,
        position: player.position,
        resumeToken,
        asteroidInteractions: ASTEROID_INTERACTIONS_CAPABILITY,
        explorationVersion: 1,
        chargedWeapons: 1,
        color: player.color,
        kitId: player.kitId,
        terrainSeed: getTerrainSeed(),
        serverReleaseId: SERVER_RELEASE_ID,
        snapshotVersion,
        ...provenance,
      } satisfies PlayerJoin,
      timestamp: Date.now(),
    });
    logger.info('STATE', 'player_joined', {
      releaseId: SERVER_RELEASE_ID,
      playerId: id,
      joinedAt: Date.now(),
      gameTime: this.gameEngine.getDiagnostics().gameTime,
      resumed: resumedSession,
      snapshotVersion,
      ...provenance,
      ...(command.clientReleaseId != null && command.clientReleaseId !== ''
        ? { clientReleaseId: command.clientReleaseId }
        : {}),
      ...(player.playerMotion
        ? {
            motionEpoch: player.playerMotion.epoch,
            motionAck: player.playerMotion.ack,
            motionMode: player.playerMotion.mode,
          }
        : {}),
    });
    logger.debug('📤 Sent joined confirmation', { playerId: id });

    this.broadcaster.broadcastGameState();
    logger.debug('📢 Broadcasted game state after join', { playerId: id });
  }

  /**
   * The key named a pilot this join may not resume now; the key stays valid.
   * `unmatched` cannot reach here, since the join resumes only a key that
   * names a pilot, so it is a server fault answered as an error.
   */
  private refuseResume(ws: WebSocket, refusal: ResumeRefusal | 'elsewhere', error: string): void {
    logger.info('STATE', 'pilot_resume_refused', { releaseId: SERVER_RELEASE_ID, refusal });
    if (refusal === 'unmatched') {
      logger.error('STATE', 'pilot_resume_unmatched', new Error(error));
      this.broadcaster.sendError(ws, 'Internal server error');
      return;
    }
    this.broadcaster.sendToWebSocket(ws, {
      type: 'resumeRefused',
      data: { reason: refusal } satisfies ResumeRefused,
      timestamp: Date.now(),
    });
  }

  /**
   * The new-pilot budget is spent, so this join made nothing: no actor, no
   * saved row, no holder. A current client gets `resumeRefused` with
   * `capacity`, a reason every current and older client knows: it keeps its
   * key, an automatic reconnect retries with backoff, and a menu join ends so
   * Enter Universe tries again. A cached older client's new pilot comes only
   * from a keyless join, and that client ignores a resume refusal for one, so
   * it gets an error instead, which ends its join at once; its id stays free,
   * and its next Enter Universe makes the pilot once the budget refills. A
   * flood logs one warning per `NEW_PILOTS_PACED_LOG_MS` at most, carrying
   * the refusals it suppressed, so the limiter cannot flood the log itself.
   */
  private refuseNewPilot(ws: WebSocket, claim: PilotClaim): void {
    const now = this.gameEngine.getServerTime();
    const previous = this.pacedNewPilotLog;
    if (previous !== undefined && now - previous.lastThrottleAt < NEW_PILOTS_PACED_LOG_MS) {
      previous.suppressed += 1;
    } else {
      logger.warn('STATE', 'new_pilots_paced', {
        releaseId: SERVER_RELEASE_ID,
        ...(previous !== undefined && previous.suppressed > 0
          ? { suppressed: previous.suppressed }
          : {}),
      });
      this.pacedNewPilotLog = { lastThrottleAt: now, suppressed: 0 };
    }
    if (claim.kind === 'legacy') {
      this.broadcaster.sendError(ws, NEW_PILOTS_PACED_ERROR);
      return;
    }
    this.broadcaster.sendToWebSocket(ws, {
      type: 'resumeRefused',
      data: { reason: 'capacity' } satisfies ResumeRefused,
      timestamp: Date.now(),
    });
  }

  /**
   * Whether this join's key was answered without a pilot. A key that saved
   * rows share (copied data) names none of them and may not make another,
   * so it is refused loudly. A cached older client's key that names nothing
   * is answered `sessionExpired`, as that client's own server did: it clears
   * its key and joins again without one, under a fresh id. Making it a pilot
   * here instead would answer an id it rejects, and it would retry forever.
   */
  private refuseUnnamedKey(ws: WebSocket, key: string, claim: PilotClaim): boolean {
    const sessions = this.gameEngine.pilotSessions;
    const sharing = sessions.pilotsSharing(key);
    if (sharing !== undefined) {
      logger.error(
        'STATE',
        'join_guest_key_shared',
        new Error(`A join presented the guest key saved pilots ${sharing.join(', ')} share`)
      );
      this.broadcaster.sendError(ws, SHARED_GUEST_KEY_ERROR);
      return true;
    }
    if (claim.kind === 'legacy' && sessions.pilotNamedBy(key) === undefined) {
      this.expireOlderClientKey(ws);
      return true;
    }
    return false;
  }

  /**
   * A cached older client's key names no pilot: answer `sessionExpired`, as
   * its own server did, so it clears the key and joins again without one.
   */
  private expireOlderClientKey(ws: WebSocket): void {
    logger.info('STATE', 'pilot_resume_refused', {
      releaseId: SERVER_RELEASE_ID,
      refusal: 'unmatched',
    });
    this.broadcaster.sendToWebSocket(ws, { type: 'sessionExpired', timestamp: Date.now() });
  }

  /**
   * The public id a new pilot gets, or why none: the server mints it. A
   * cached older client checks that `joined` names the id it sent for a new
   * pilot, and only its keyless join makes one, so that join keeps its id
   * when no pilot, live or saved, has it and is refused when one does, since
   * any other id would fail on that client. A socket carries one pilot, and
   * a new pilot may not take a name another live pilot flies under.
   */
  private newPilotId(
    ws: WebSocket,
    requested: string,
    name: string,
    claim: PilotClaim
  ): { ok: true; id: string } | { ok: false; error: string } {
    if (this.gameEngine.getPlayerBySocket(ws)) {
      return { ok: false, error: 'A gameplay socket can only own one pilot' };
    }
    const lowered = name.toLowerCase();
    if (this.gameEngine.getAllPlayers().some((pilot) => pilot.name.toLowerCase() === lowered)) {
      return { ok: false, error: 'Another pilot is flying under that name' };
    }
    if (!seatAvailable(this.gameEngine.getAllPlayers())) {
      return { ok: false, error: 'The game server is full' };
    }
    const taken = (candidate: string): boolean =>
      this.gameEngine.getPlayer(candidate) !== undefined ||
      this.gameEngine.pilotLedger.has(candidate);
    if (claim.kind === 'legacy') {
      return taken(requested)
        ? { ok: false, error: 'This pilot id is taken; refresh GeoRoids' }
        : { ok: true, id: requested };
    }
    let id = `pilot-${randomUUID()}`;
    while (taken(id)) {
      id = `pilot-${randomUUID()}`;
    }
    return { ok: true, id };
  }

  private handlePlayerUpdate(ws: WebSocket, command: CommandOf<'update'>): void {
    const { id, update } = command;
    const socketPlayer = this.gameEngine.getPlayerBySocket(ws);
    if (!socketPlayer || socketPlayer.id !== id) {
      return;
    }

    if (command.motionEpoch === socketPlayer.playerMotion?.epoch) {
      this.gameEngine.crewRescue.cancelOnMovement(
        id,
        update.position,
        update.velocity,
        update.angle
      );
    }
    this.gameEngine.pilotSessions.setOverlayHold(id, update.overlayHold === true);

    // Ignore movement updates while the player is dead, exploding, or waiting to
    // respawn. Otherwise the client's stale position keeps overwriting the
    // server-chosen respawn position, leaving the ship frozen where it died
    // (e.g. stuck outside the boundary at full health). Overlay hold still
    // latches above so closing a menu during that window cannot stick forever.
    const held = this.gameEngine.getPlayer(id);
    if (held && (held.exploding || held.respawnTimer !== undefined || held.health <= 0)) {
      return;
    }
    if (held?.overlayHold === true) {
      update.position = { ...held.position };
      update.velocity = { x: 0, y: 0 };
      update.thrusting = false;
      update.contourLock = null;
    }

    if (
      command.motionEpoch === undefined ||
      command.motionSequence === undefined ||
      update.position === undefined ||
      update.velocity === undefined ||
      update.angle === undefined ||
      update.thrusting === undefined
    ) {
      // A pose queued before join acknowledgment has no motion epoch yet.
      // Ignore it without changing authoritative state or reporting a false failure.
      return;
    }
    const beforeMode = socketPlayer.playerMotion?.mode;
    const receivedAt = Date.now();
    const motionNow = this.gameEngine.getServerTime();
    const outcome = this.gameEngine.playerMotion.acceptFreePose(
      ws,
      {
        epoch: command.motionEpoch,
        sequence: command.motionSequence,
        position: update.position,
        velocity: update.velocity,
        angle: update.angle,
        thrusting: update.thrusting,
        contourLock: update.contourLock ?? null,
      },
      motionNow
    );
    // A contact that ends a life is ordinary gameplay, already recorded by
    // `ShipDamage` as `player_died`, or as `player_downed` when
    // the cooperative campaign routes the hull into a rescue window instead.
    // Both are written unthrottled, so suppressing the rejection warning here
    // loses nothing: that throttle window belongs to real envelope violations.
    // A contact the hull survives still logs, being the only record of a pilot
    // pinned against the wall.
    if (!this.applyBoundaryContact(socketPlayer.id, outcome)) {
      this.logMotionRejection(
        ws,
        'update',
        outcome,
        receivedAt,
        command.motionEpoch,
        command.motionSequence,
        motionNow
      );
    }
    if (outcome.ok && beforeMode === 'handoff') {
      this.logMotionTransition(
        ws,
        'motion_handoff_acknowledged',
        receivedAt,
        command.motionSequence
      );
    }
    // Only the first pose after a block carries its credit, so this fires once per
    // stall: blocked time beyond the one-second client-silence cap
    // (MAX_TICK_DEBT_MS) was credited and let the pose through.
    if (outcome.ok && outcome.blockedMs >= MAX_TICK_DEBT_MS) {
      logger.warn('STATE', 'motion_blocked_time_credited', {
        releaseId: SERVER_RELEASE_ID,
        playerId: socketPlayer.id,
        receivedAt,
        gameTime: this.gameEngine.getDiagnostics().gameTime,
        receivedSequence: command.motionSequence,
        blockedMs: outcome.blockedMs,
      });
    }
  }

  private handlePlayerShoot(ws: WebSocket, command: CommandOf<'shoot'>): void {
    const { id, laserStart, laserDirection, requestId } = command;

    const shooter = this.gameEngine.getPlayerBySocket(ws);
    if (!shooter || shooter.id !== id) {
      return;
    }

    const laser = this.gameEngine.laserCombat.spawnPlayer(
      shooter.id,
      laserStart,
      laserDirection,
      undefined,
      requestId
    );
    if (requestId !== undefined) {
      const acknowledgement: PlayerShotAcknowledgement = {
        requestId,
        projectileId: laser?.id ?? null,
      };
      this.broadcaster.sendToWebSocket(ws, {
        type: 'shotAcknowledged',
        data: acknowledgement,
        timestamp: Date.now(),
      });
    }
    if (!laser) {
      return;
    }

    this.broadcastAppliedAsteroidHits(this.gameEngine.laserCombat.resolveSpawned(laser.id));
  }

  /** Returns true when the hit ended the target's life: destroyed outright, or
   * downed into a cooperative rescue window. `ShipDamage.apply` reports
   * `isDestroyed: false` for a cooperative down (`CrewRescueManager.down` sets a
   * positive `downedUntil`), so reading that flag alone would log a wall death
   * as a movement violation in exactly the mode the game is usually played in. */
  private emitShipDamage(
    targetId: string,
    attackerId: string,
    damage: number,
    healthBefore: number | undefined
  ): boolean {
    const outcome = this.gameEngine.shipDamage.apply(targetId, attackerId, damage);
    if (!outcome.applied) {
      return false;
    }
    const healthDropped = healthBefore !== undefined && outcome.entity.health < healthBefore;
    if (!outcome.isDestroyed && !healthDropped) {
      return false;
    }
    this.broadcaster.broadcastCombatResult({
      targetId,
      attackerId,
      damage,
      remainingHealth: outcome.entity.health,

      isDestroyed: outcome.isDestroyed,
      targetType: outcome.entity.type,
    });
    return outcome.isDestroyed || outcome.entity.health <= 0;
  }

  /**
   * Wall death from the server's own geometry. `failedEnvelopeCheck` runs
   * `checkBoundaryCollision` on the reported position and returns `'boundary'`
   * only after that pose passed its speed and reachable-displacement limits, so
   * a pilot elsewhere in the world cannot claim a contact. The pose itself is
   * refused, so the authoritative hull never moves outside the wall. Contact
   * kills regardless of remaining hull health; cargo absorbs it first inside
   * `ShipDamage.apply`. Returns true when the contact ended this life, whether
   * by destroying the hull or by downing it — see `emitShipDamage`.
   *
   * What this trusts is that the reported position is truthful, not merely that
   * a pose arrives. The server owns a position for each player, but never
   * simulates one: between its own impulses it can only validate and adopt what
   * the hull reports. So a modified client reporting its real track clamped to
   * the rim is never killed and still flies normally. That immunity predates
   * this change: the retired client report was simply never sent.
   *
   * The reachability proof is the `displacement` check alone — the reported
   * position must be within the travel credit of a position the server already
   * owns. The `velocity` check bounds a number this rule never reads.
   *
   * Nor is this the only non-lethal refusal. `failedEnvelopeCheck` returns the
   * first failing check, so an overlapping pose that also trips `velocity`,
   * `displacement` or `rail` carries no `'boundary'` and no kill, and neither
   * does one refused before any envelope runs: a stale epoch or sequence, a
   * dead or invalid actor, furnace or contour transit, a contour-hop combo, or
   * a contour rejection, which reports `contour` and carries no envelope.
   * A pilot a menu holds is unkillable here for a different reason —
   * `handlePlayerUpdate` substitutes the server's own position for the reported
   * one before the envelope runs. Every one of those is deliberate: such a pose
   * is not proven reachable, and killing on one is the on-demand self-destruct
   * this rule replaced.
   *
   * One gap in the proof worth knowing: in `handoff` mode `'boundary'` is still
   * reached on the displacement credit (about `poseLeadFrames` of travel) even
   * though the tighter `'anchor'` bound, which is checked after it, would have
   * refused the pose. The authoritative hull is already at the rim in that
   * case, so this costs nothing, but the bound is displacement's, not the
   * anchor's.
   *
   * The client does not predict this death — `CollisionManager` only flashes —
   * so the hull keeps flying outward and re-reports a deepening overlap until
   * one of its poses is judged here. Predicting it locally is what defeated an
   * earlier attempt: the frozen hull armed the respawn latch and the next
   * snapshot overwrote the overlapping position with the server's own.
   */
  private applyBoundaryContact(playerId: string, outcome: MotionOutcome): boolean {
    if (outcome.ok || outcome.envelope?.check !== 'boundary') {
      return false;
    }
    const struck = this.gameEngine.getPlayer(playerId);
    return struck ? this.emitShipDamage(playerId, 'boundary', struck.health, struck.health) : false;
  }

  private handleSetHaulerUtility(ws: WebSocket, command: CommandOf<'setHaulerUtility'>): void {
    const socketPlayer = this.gameEngine.getPlayerBySocket(ws);
    if (!socketPlayer || socketPlayer.id !== command.id || socketPlayer.kitId !== 'hauler') {
      return;
    }
    if (!this.gameEngine.abilities.setHaulerUtility(command.id, command.utilityId)) {
      return;
    }
    this.broadcaster.broadcastGameState();
  }

  private handleBuyStoreItem(ws: WebSocket, command: CommandOf<'buyStoreItem'>): void {
    const socketPlayer = this.gameEngine.getPlayerBySocket(ws);
    if (!socketPlayer || socketPlayer.id !== command.id) {
      return;
    }
    const issue = this.gameEngine.civicTransactions.buy(command.id, command.offerId);
    const pilot = this.gameEngine.getPlayer(command.id);
    this.broadcaster.sendToWebSocket(ws, {
      type: 'townStoreResult',
      data:
        issue != null && issue !== ''
          ? { message: issue }
          : {
              message: this.gameEngine.civicTransactions.storeNotice(command.offerId),
              score: pilot?.score,
              purchases: pilot?.purchases,
            },
      timestamp: Date.now(),
    });
    if (issue == null || issue === '') {
      this.broadcaster.broadcastGameState();
    }
  }

  private handleSetScoutUtility(ws: WebSocket, command: CommandOf<'setScoutUtility'>): void {
    const socketPlayer = this.gameEngine.getPlayerBySocket(ws);
    if (!socketPlayer || socketPlayer.id !== command.id || socketPlayer.kitId !== 'scout') {
      return;
    }
    if (!this.gameEngine.abilities.setScoutUtility(command.id, command.utilityId)) {
      return;
    }
    this.broadcaster.broadcastGameState();
  }

  private handleUseAbility(ws: WebSocket, command: CommandOf<'useAbility'>): void {
    const playerId = command.id;
    const socketPlayer = this.gameEngine.getPlayerBySocket(ws);
    if (!socketPlayer || socketPlayer.id !== playerId) {
      return;
    }
    const latchedTarget =
      socketPlayer.harpoonTargetId != null && socketPlayer.harpoonTargetId !== ''
        ? this.gameEngine.asteroidManager.getAsteroid(socketPlayer.harpoonTargetId)
        : undefined;
    const wasArmed = latchedTarget?.boost?.phase === 'armed';
    const offeringBuild =
      socketPlayer.kitId === 'scout' &&
      withinDarkFurnaceReach(socketPlayer.position, (id) => this.gameEngine.furnaces.isLit(id));
    const activated = this.gameEngine.abilities.use(playerId);
    if (offeringBuild) {
      this.broadcaster.sendToWebSocket(ws, {
        type: 'furnaceBuildResult',
        data: activated
          ? this.gameEngine.civicTransactions.buildNotice()
          : (this.gameEngine.civicTransactions.buildIssue(playerId) ?? 'Furnace builder not ready'),
        timestamp: Date.now(),
      });
    }
    if (!activated) {
      return;
    }
    const entity = this.gameEngine.getPlayer(playerId);
    if (!entity) {
      return;
    }
    const sentAt = Date.now();
    this.broadcaster.broadcastToAll({
      type: 'abilityUsed',
      data: {
        id: playerId,
        kitId: entity.kitId,
        abilityId: getShipKit(entity.kitId).abilityId,
        ...(entity.harpoonTargetId !== undefined
          ? { harpoonTargetId: entity.harpoonTargetId }
          : {}),
        ...(entity.harpoonLatchPos !== undefined
          ? { harpoonLatchPos: entity.harpoonLatchPos }
          : {}),

        utilityFlight: entity.utilityFlight ?? null,
        abilityActiveFrames: entity.abilityActiveFrames,
        ...(wasArmed && latchedTarget?.boost?.phase === 'burning'
          ? { boostIgnitionPosition: { ...latchedTarget.position } }
          : {}),
      } satisfies AbilityUsedEvent,
      timestamp: sentAt,
    });
    this.broadcaster.broadcastGameState();
  }

  public broadcastAppliedAsteroidHits(hits: AppliedAsteroidHit[]): void {
    for (const hit of hits) {
      if (!hit.applied) {
        continue;
      }

      // A durable deposit survived the chip, so only its hit is audible; a
      // shatter is already audible as a destruction, and 'missing' and
      // 'ignored' never applied, so both stay silent.
      if (hit.outcome === 'damaged' && hit.origin !== undefined) {
        this.broadcaster.broadcastAsteroidHit({
          asteroidId: hit.asteroidId,
          position: hit.origin,
        });
      }

      if (hit.outcome !== 'destroyed') {
        continue;
      }

      this.broadcaster.broadcastAsteroidDestruction(
        hit.asteroidId,
        hit.origin !== undefined ? { origin: hit.origin } : undefined
      );

      if (hit.newAsteroids.length > 0) {
        this.broadcaster.broadcastAsteroidCreation(hit.newAsteroids);
      }
    }
  }

  private handlePing(ws: WebSocket, probeId: number | undefined): void {
    this.broadcaster.sendToWebSocket(ws, {
      type: 'pong',
      timestamp: Date.now(),
      ...(probeId === undefined ? {} : { probeId }),
    });
  }

  private logMotionRejection(
    ws: WebSocket,
    commandType: 'update',
    outcome: MotionOutcome,
    receivedAt: number,
    receivedEpoch?: number,
    receivedSequence?: number,
    throttleAt = this.gameEngine.getServerTime()
  ): void {
    if (outcome.ok) {
      return;
    }
    const previous = this.motionRejections.get(ws);
    if (previous && throttleAt - previous.lastThrottleAt < 5000) {
      previous.suppressed += 1;
      return;
    }
    const owner = this.gameEngine.getPlayerBySocket(ws);
    const motion = owner ? this.gameEngine.playerMotion.getState(owner.id) : undefined;
    logger.warn('STATE', 'motion_command_rejected', {
      releaseId: SERVER_RELEASE_ID,
      playerId: owner?.id,
      receivedAt,
      gameTime: this.gameEngine.getDiagnostics().gameTime,
      commandType,
      reason: outcome.error,
      ...(receivedEpoch !== undefined ? { receivedEpoch } : {}),
      ...(receivedSequence !== undefined ? { receivedSequence } : {}),
      ...(motion
        ? { motionEpoch: motion.epoch, motionAck: motion.ack, motionMode: motion.mode }
        : {}),
      ...(outcome.envelope ? { envelope: outcome.envelope } : {}),
      ...(outcome.contour ? { contour: outcome.contour } : {}),
      ...(previous?.suppressed != null &&
      previous?.suppressed !== 0 &&
      !Number.isNaN(previous?.suppressed)
        ? { suppressed: previous.suppressed }
        : {}),
    });
    this.motionRejections.set(ws, { lastThrottleAt: throttleAt, suppressed: 0 });
  }

  private logSnapshotResync(ws: WebSocket, receivedAt: number, throttleAt: number): void {
    const previous = this.snapshotResyncLogs.get(ws);
    if (previous && throttleAt - previous.lastThrottleAt < 5000) {
      previous.suppressed += 1;
      return;
    }
    const owner = this.gameEngine.getPlayerBySocket(ws);
    logger.info('STATE', 'snapshot_resync_requested', {
      releaseId: SERVER_RELEASE_ID,
      playerId: owner?.id,
      receivedAt,
      gameTime: this.gameEngine.getDiagnostics().gameTime,
      ...(previous?.suppressed != null &&
      previous?.suppressed !== 0 &&
      !Number.isNaN(previous?.suppressed)
        ? { suppressed: previous.suppressed }
        : {}),
    });
    this.snapshotResyncLogs.set(ws, { lastThrottleAt: throttleAt, suppressed: 0 });
  }

  private logMotionTransition(
    ws: WebSocket,
    event: 'motion_handoff_acknowledged',
    observedAt: number,
    sequence: number
  ): void {
    const owner = this.gameEngine.getPlayerBySocket(ws);
    if (!owner) {
      return;
    }
    const motion = this.gameEngine.playerMotion.getState(owner.id);
    logger.info('STATE', event, {
      releaseId: SERVER_RELEASE_ID,
      playerId: owner.id,
      observedAt,
      gameTime: this.gameEngine.getDiagnostics().gameTime,
      sequence,
      ...(motion
        ? { motionEpoch: motion.epoch, motionAck: motion.ack, motionMode: motion.mode }
        : {}),
    });
  }
}
