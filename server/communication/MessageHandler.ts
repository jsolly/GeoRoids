import type { WebSocket } from 'ws';
import { logger } from '../../setup/serverLogger';
import { withinDarkFurnaceReach } from '../../shared/furnaceField';
import { isTownSquareArrival } from '../../shared/furnaces';
import { MAX_TICK_DEBT_MS } from '../../shared/gameClock';
import { createGuestKey, PILOT_MOVED_CLOSE_CODE } from '../../shared/pilotResume';
import { sanitizePlayerName } from '../../shared/player';
import { getShipKit } from '../../shared/shipKits';
import { ASTEROID_INTERACTIONS_CAPABILITY } from '../../shared/snapshotProtocol';
import { getTerrainSeed } from '../../shared/terrainField';
import type {
  AbilityUsedEvent,
  JoinRefusal,
  PlayerJoin,
  PlayerShotAcknowledgement,
  ResumeRefused,
  ResumeRefusedReason,
} from '../../shared-types';
import type { GameEntity } from '../core/EntityManager';
import type { GameEngine } from '../core/GameEngine';
import type { MotionOutcome } from '../core/PlayerMotionService';
import { seatAvailable } from '../core/pilotSeats';
import type { AppliedAsteroidHit, PilotClaim } from '../core/types';
import { SERVER_RELEASE_ID } from '../release';
import type { GameStateBroadcaster } from '../services/GameStateBroadcaster';
import { type ClientCommand, decodeClientCommand } from './clientCommandDecoder';

/**
 * An id in a shape the server mints, `pilot-<n>` from the world's counter or the `pilot-<uuid>`
 * earlier servers saved; no client chooses one.
 */
const SERVER_PILOT_ID =
  /^pilot-(?:[1-9][0-9]*|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/iu;

type CommandOf<Type extends ClientCommand['type']> = Extract<ClientCommand, { type: Type }>;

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

  constructor(gameEngine: GameEngine, broadcaster: GameStateBroadcaster) {
    this.gameEngine = gameEngine;
    this.broadcaster = broadcaster;
  }

  public handleMessage(message: unknown, ws: WebSocket): void {
    if (!this.gameEngine.checkpointer.healthy()) {
      this.broadcaster.sendError(ws, 'World storage unavailable; server restarting', 'restarting');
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
        this.broadcaster.sendError(
          ws,
          decoded.error,
          decoded.messageType !== 'join'
            ? undefined
            : decoded.reason === 'invalid-name'
              ? 'name-invalid'
              : // A page that matches this server sends a join it can read.
                'outdated-page'
        );
      }
      return;
    }
    const command = decoded.command;
    const commandType = command.type;
    if ('toolSequence' in command) {
      // Named on the pilot's row whatever becomes of the command: a refusal is an answer too.
      const pilot = this.gameEngine.getPlayerBySocket(ws);
      if (pilot?.id === command.id) {
        pilot.toolAck = command.toolSequence;
      }
    }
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
            this.logSnapshotResync(ws, this.gameEngine.getServerTime());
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
        case 'setLoadout':
          this.handleSetLoadout(ws, command);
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
      this.broadcaster.sendError(
        ws,
        'Internal server error',
        commandType === 'join' ? 'fault' : undefined
      );
    }
  }

  /**
   * Count one join attempt on this socket, a malformed one included: past
   * five in ten seconds the socket is closed, so a flood of joins, valid or
   * not, neither runs nor logs per message.
   */
  private admitJoinAttempt(ws: WebSocket): boolean {
    const now = this.gameEngine.getServerTime();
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
      this.broadcaster.sendError(
        ws,
        'Refresh this client to join the cooperative campaign',
        'outdated-page'
      );
      return;
    }
    name = sanitizePlayerName(name);
    if (!name) {
      this.broadcaster.sendError(ws, 'Player ID or name is missing or invalid', 'name-invalid');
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
    if (key !== undefined && this.refuseSharedKey(ws, key)) {
      return;
    }
    let resumeToken: string;
    let player: GameEntity;
    let resumedSession = false;
    // The resume itself reads which pilot the key names, at one instant, so
    // no separate earlier reading can disagree with it.
    const resumed =
      key === undefined
        ? undefined
        : this.gameEngine.pilotSessions.resume({
            token: key,
            claim,
            socket: ws,
            requestedKit: command.kitId,
            requestedName: name,
            clientReleaseId: command.clientReleaseId,
          });
    if (resumed?.ok === false && resumed.refusal === 'unmatched' && claim.kind === 'legacy') {
      // A cached older client's key that names nothing is answered
      // `sessionExpired`, as that client's own server did: it clears its key
      // and joins again without one, under a fresh id. Making it a pilot here
      // instead would answer an id it rejects, and it would retry forever.
      this.expireOlderClientKey(ws);
      return;
    }
    if (resumed?.ok === false && resumed.refusal !== 'unmatched') {
      this.refuseResume(ws, resumed.refusal);
      return;
    }
    if (resumed?.ok === true) {
      player = resumed.actor;
      resumedSession = true;
      id = player.id;
      name = player.name;
      resumeToken = resumed.resumeToken;
      resumed.supersededSocket?.close(PILOT_MOVED_CLOSE_CODE, 'Session moved to another socket');
    } else {
      const created = this.newPilotId(ws, id, name, claim);
      if (!created.ok) {
        this.broadcaster.sendError(ws, created.error, created.refusal);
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
        this.broadcaster.sendError(ws, joined.error, joined.refusal);
        return;
      }
      player = joined.actor;
      resumeToken = joined.resumeToken;
      if (key !== undefined && claim.kind !== 'legacy') {
        // A current client's key named no pilot: a first visit, or a return
        // after a pilot with no progress was forgotten, both routine, so a
        // count of these says nothing about deploy skew. A key that stopped
        // reaching a pilot with progress is the client's `pilot_replaced`
        // error instead. Pilot id and origin only, never the key.
        logger.info('STATE', 'guest_key_new_pilot', {
          playerId: id,
          origin: claim.kind === 'player' ? 'takeover' : 'automatic',
        });
      }
    }

    // This socket numbers its tool commands from 1, whatever an earlier one had reached.
    player.toolAck = 0;
    if (command.overlayHold) {
      this.gameEngine.pilotSessions.setOverlayHold(id, true);
    }
    this.gameEngine.markLaunch(player);
    const snapshotVersion = this.broadcaster.negotiateSnapshot(ws, command.worldRemains === 1);
    // A pilot not saved yet has no provenance: no release has written its row.
    const unsaved = this.gameEngine.pilotLedger.unsaved(id) ? { unsaved: true as const } : {};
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
        ...unsaved,
        ...provenance,
      } satisfies PlayerJoin,
      timestamp: this.gameEngine.getServerTime(),
    });
    logger.info('STATE', 'player_joined', {
      releaseId: SERVER_RELEASE_ID,
      playerId: id,
      joinedAt: this.gameEngine.getServerTime(),
      gameTime: this.gameEngine.getDiagnostics().gameTime,
      resumed: resumedSession,
      snapshotVersion,
      ...unsaved,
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

  /** The key named a pilot this join may not resume now; the key stays valid. */
  private refuseResume(ws: WebSocket, refusal: ResumeRefusedReason): void {
    logger.info('STATE', 'pilot_resume_refused', { releaseId: SERVER_RELEASE_ID, refusal });
    this.broadcaster.sendToWebSocket(ws, {
      type: 'resumeRefused',
      data: { reason: refusal } satisfies ResumeRefused,
      timestamp: this.gameEngine.getServerTime(),
    });
  }

  /**
   * Whether this join's key was refused before any resume: a key that saved
   * rows share (copied data) names none of them and may not make another, so
   * it is refused loudly.
   */
  private refuseSharedKey(ws: WebSocket, key: string): boolean {
    const sharing = this.gameEngine.pilotSessions.pilotsSharing(key);
    if (sharing === undefined) {
      return false;
    }
    logger.error(
      'STATE',
      'join_guest_key_shared',
      new Error(`A join presented the guest key saved pilots ${sharing.join(', ')} share`)
    );
    this.broadcaster.sendError(ws, "This browser's saved pilot cannot be loaded", 'saved-pilot');
    return true;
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
    this.broadcaster.sendToWebSocket(ws, {
      type: 'sessionExpired',
      timestamp: this.gameEngine.getServerTime(),
    });
  }

  /**
   * The public id a new pilot gets, or why none: the server mints it. A
   * cached older client checks that `joined` names the id it sent for a new
   * pilot, and only its keyless join makes one, so that join keeps its id
   * when no pilot, live or saved, has it and is refused when one does, since
   * any other id would fail on that client. It is also refused an id in a
   * shape only the server mints (`pilot-<n>`, or an earlier server's
   * `pilot-<uuid>`): a forgotten unsaved pilot's id is not in the ledger, and
   * no client may take it. A socket carries one pilot, and a new pilot may not
   * take a name another live pilot flies under.
   */
  private newPilotId(
    ws: WebSocket,
    requested: string,
    name: string,
    claim: PilotClaim
  ): { ok: true; id: string } | { ok: false; refusal: JoinRefusal; error: string } {
    if (this.gameEngine.getPlayerBySocket(ws)) {
      return {
        ok: false,
        refusal: 'conflict',
        error: 'A gameplay socket can only own one pilot',
      };
    }
    const lowered = name.toLowerCase();
    if (this.gameEngine.getAllPlayers().some((pilot) => pilot.name.toLowerCase() === lowered)) {
      return {
        ok: false,
        refusal: 'name-taken',
        error: 'Another pilot is flying under that name',
      };
    }
    if (!seatAvailable(this.gameEngine.getAllPlayers())) {
      return { ok: false, refusal: 'capacity', error: 'The game server is full' };
    }
    const taken = (candidate: string): boolean =>
      this.gameEngine.getPlayer(candidate) !== undefined ||
      this.gameEngine.pilotLedger.has(candidate);
    if (claim.kind === 'legacy') {
      if (taken(requested)) {
        return {
          ok: false,
          refusal: 'outdated-page',
          error: 'This pilot id is taken; refresh GeoRoids',
        };
      }
      // Older clients mint `client-<uuid>` ids; only the server mints this
      // shape, so such a request names a pilot the server made and forgot.
      return SERVER_PILOT_ID.test(requested)
        ? {
            ok: false,
            refusal: 'outdated-page',
            error: 'Player ID or name is missing or invalid',
          }
        : { ok: true, id: requested };
    }
    let id = this.gameEngine.entityIds.next('pilot');
    while (taken(id)) {
      id = this.gameEngine.entityIds.next('pilot');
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
    const motionNow = this.gameEngine.getServerTime();
    const { motionEpoch, motionSequence } = command;
    this.gameEngine.playerMotion.acceptFreePose(
      ws,
      {
        epoch: command.motionEpoch,
        sequence: command.motionSequence,
        ...(command.motionTick !== undefined ? { tick: command.motionTick } : {}),
        position: update.position,
        velocity: update.velocity,
        angle: update.angle,
        thrusting: update.thrusting,
        contourLock: update.contourLock ?? null,
        ...(command.bounced !== undefined ? { bounced: command.bounced } : {}),
        ...(command.kicked !== undefined ? { kicked: command.kicked } : {}),
      },
      motionNow,
      (outcome, settledAt) =>
        this.noteMotionOutcome(ws, id, motionEpoch, motionSequence, outcome, settledAt)
    );
  }

  /** Log what became of a pose, and end the life of a hull it shows at the wall. */
  private noteMotionOutcome(
    ws: WebSocket,
    playerId: string,
    epoch: number,
    sequence: number,
    outcome: MotionOutcome,
    now: number
  ): void {
    // A contact that ends a life is ordinary gameplay, already recorded by
    // `ShipDamage` as `player_died`, or as `player_downed` when
    // the cooperative campaign routes the hull into a rescue window instead.
    // Both are written unthrottled, so suppressing the rejection warning here
    // loses nothing: that throttle window belongs to real envelope violations.
    // A contact the hull survives still logs, being the only record of a pilot
    // pinned against the wall.
    if (!this.applyBoundaryContact(playerId, outcome)) {
      this.logMotionRejection(ws, 'update', outcome, now, epoch, sequence, now);
    }
    if (outcome.ok && outcome.tookOver) {
      this.logMotionTransition(ws, 'motion_handoff_acknowledged', now, sequence);
    }
    // Only the first pose after a block carries its credit, so this fires once per
    // stall: the loop was blocked for longer than it can catch up on
    // (MAX_TICK_DEBT_MS), and the time was credited to the pilot.
    if (outcome.ok && outcome.blockedMs >= MAX_TICK_DEBT_MS) {
      logger.warn('STATE', 'motion_blocked_time_credited', {
        releaseId: SERVER_RELEASE_ID,
        playerId,
        receivedAt: now,
        gameTime: this.gameEngine.getDiagnostics().gameTime,
        receivedSequence: sequence,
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

    const laser = this.gameEngine.laserCombat.spawnPlayer(shooter.id, laserStart, laserDirection);
    if (requestId !== undefined) {
      const acknowledgement: PlayerShotAcknowledgement = {
        requestId,
        projectileId: laser?.id ?? null,
      };
      this.broadcaster.sendToWebSocket(ws, {
        type: 'shotAcknowledged',
        data: acknowledgement,
        timestamp: this.gameEngine.getServerTime(),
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
      timestamp: this.gameEngine.getServerTime(),
    });
    if (issue == null || issue === '') {
      this.broadcaster.broadcastGameState();
    }
  }

  /** A refit: accepted at the Town Square dock or in the launch window after a join. */
  private handleSetLoadout(ws: WebSocket, command: CommandOf<'setLoadout'>): void {
    const socketPlayer = this.gameEngine.getPlayerBySocket(ws);
    if (!socketPlayer || socketPlayer.id !== command.id) {
      return;
    }
    const issue = this.gameEngine.refit(command.id, command.loadout);
    this.broadcaster.sendToWebSocket(ws, {
      type: 'loadoutResult',
      data: issue === undefined ? { loadout: command.loadout } : { message: issue },
      timestamp: this.gameEngine.getServerTime(),
    });
    if (issue === undefined) {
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
        timestamp: this.gameEngine.getServerTime(),
      });
    }
    if (!activated) {
      return;
    }
    const entity = this.gameEngine.getPlayer(playerId);
    if (!entity) {
      return;
    }
    const sentAt = this.gameEngine.getServerTime();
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
      // 'ignored' never applied, so both stay silent. A laser names the point
      // on the rim it struck, so the crew sees the struck face flash.
      const struck = hit.contact ?? hit.origin;
      if (hit.outcome === 'damaged' && struck !== undefined) {
        const rock = this.gameEngine.asteroidManager.getAsteroid(hit.asteroidId);
        this.broadcaster.broadcastAsteroidHit({
          asteroidId: hit.asteroidId,
          position: struck,
          ...(rock?.material ? { material: rock.material } : {}),
          ...(hit.wear === undefined ? {} : { wear: hit.wear }),
          shooterId: hit.playerId,
        });
      }

      if (hit.outcome !== 'destroyed') {
        continue;
      }

      this.broadcaster.broadcastAsteroidDestruction(hit.asteroidId, {
        ...(hit.origin !== undefined ? { origin: hit.origin } : {}),
        ...(hit.smash ? { cause: 'smash' as const } : {}),
        breakerId: hit.playerId,
        ...(hit.debris !== undefined ? { debris: hit.debris } : {}),
      });

      if (hit.newAsteroids.length > 0) {
        this.broadcaster.broadcastAsteroidCreation(hit.newAsteroids);
      }
    }
  }

  private handlePing(ws: WebSocket, probeId: number | undefined): void {
    this.broadcaster.sendToWebSocket(ws, {
      type: 'pong',
      timestamp: this.gameEngine.getServerTime(),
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
    if (outcome.ok || outcome.superseded) {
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

  private logSnapshotResync(ws: WebSocket, receivedAt: number): void {
    const previous = this.snapshotResyncLogs.get(ws);
    if (previous && receivedAt - previous.lastThrottleAt < 5000) {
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
    this.snapshotResyncLogs.set(ws, { lastThrottleAt: receivedAt, suppressed: 0 });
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
