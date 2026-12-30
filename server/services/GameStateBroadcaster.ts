import { WebSocket } from 'ws';
import { logger } from '../../setup/serverLogger';
import { type AtlasCursor, offerAtlas } from '../../shared/atlasTransport';
import { canCollectEquipment, isEquipmentId } from '../../shared/equipment';
import { frontierSite } from '../../shared/frontier';
import { civicLot, TOWN_HEARTH } from '../../shared/furnaces';
import { GAME_TICK_MS } from '../../shared/gameClock';
import {
  SNAPSHOT_BACKPRESSURE_BYTES,
  SNAPSHOT_VERSION,
  type SnapshotBaseline,
  SnapshotBroadcastCapture,
  SnapshotEncoder,
} from '../../shared/snapshotProtocol';
import { boundedDiagnosticError } from '../../shared/stateDiagnostics';
import { isActiveScanner } from '../../shared/surveyScan';
import {
  asteroidReach,
  isWithinWorldInterest,
  nearbyAsteroidRows,
  nearbyWorldRows,
} from '../../shared/world';
import type {
  AsteroidData,
  AsteroidHitEvent,
  BreakDebris,
  JoinRefusal,
  SatellitePickupCollected,
} from '../../shared-types';
import type { GameEntity } from '../core/EntityManager';
import type { GameEngine } from '../core/GameEngine';
import type { LaserCombat } from '../core/LaserCombat';
import type { SnapshotProjection } from '../core/SnapshotProjection';
import type { CombatBroadcast } from '../core/types';
import { type OutboundOutcome, serverPerformanceMetrics } from '../performanceMetrics';
import { SnapshotLink } from './SnapshotLink';

/** The periodic broadcast runs at 30 Hz: one frame for pilots every second game tick, on either loop. */
export const BROADCAST_EVERY_FRAMES = 2;

interface SnapshotFlight {
  sequence: number;
  bytes: number;
  /** The bytes unacknowledged once this one had left, its own included. */
  inFlight: number;
  submittedAt: number;
  kind: 'ordinary' | 'recovery';
  atlas?: { transfer: number; cursor: AtlasCursor };
}

interface SnapshotSubmission extends SnapshotFlight {
  generation: number;
  applied: boolean;
}

interface SnapshotRecipient {
  atlasTransfer: number;
  atlasOffered: AtlasCursor;
  atlasApplied: AtlasCursor;
  worldRemains: boolean;
  baseline?: SnapshotBaseline;
  sequence: number;
  pending?: SnapshotSubmission;
  needsKeyframe: boolean;
  generation: number;
  appliedSequence: number;
  flights: SnapshotFlight[];
  outstandingBytes: number;
  link: SnapshotLink;
  resyncRequested: boolean;
  recoverySequence?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function messageType(message: unknown): string | undefined {
  if (!isRecord(message)) {
    return undefined;
  }
  return typeof message['type'] === 'string' ? message['type'] : undefined;
}

type OutboundClass = 'snapshot' | 'event' | 'control';
type OutboundSendResult = 'sent' | 'skipped-pressure' | 'closed-pressure' | 'not-open';
const OUTBOUND_FRAME_HEADER_RESERVE_BYTES = 10;
// A frame past this size, a keyframe or a wide change of interest, travels alone.
const SNAPSHOT_LARGE_BYTES = 64 * 1024;
// Applied acknowledgments bound bytes already accepted by TCP, which are absent
// from ws.bufferedAmount. Natural belt frames run to 6 KB, so this holds what 30
// a second come to over the offering age below: a link that has gone quiet stops
// at its age, and one that carries too little at `SnapshotLink`'s word.
const SNAPSHOT_APPLIED_WINDOW_BYTES = 256 * 1024;
// A link that has acknowledged nothing for this long is sent no more. At 150 ms
// each way, 30 ms of jitter and a lost segment's 400 ms resend on both legs, an
// honest acknowledgment takes 1160 ms; a pilot sent nothing meanwhile would hear
// of a knocked rock that much later.
const SNAPSHOT_APPLIED_OFFER_MAX_AGE_MS = 1200;
const SNAPSHOT_APPLIED_TIMEOUT_MS = 6000;
const SNAPSHOT_LARGE_APPLIED_TIMEOUT_MS = 10_000;

function outboundClass(message: unknown): OutboundClass {
  switch (messageType(message)) {
    case 'snapshot':
    case 'asteroidCreateBatch':
      return 'snapshot';
    case 'error':
    case 'joined':
    case 'pong':
    case 'resumeRefused':
    case 'sessionExpired':
      return 'control';
    default:
      return 'event';
  }
}

function bufferedBytes(ws: WebSocket): number {
  return Number.isFinite(ws.bufferedAmount) ? Math.max(0, ws.bufferedAmount) : 0;
}

function recordOutbound(
  kind: OutboundClass,
  outcome: OutboundOutcome,
  payloadBytes = 0,
  queuedBytes = 0
): void {
  if (!serverPerformanceMetrics.enabled) {
    return;
  }
  serverPerformanceMetrics.recordOutbound({
    kind,
    outcome,
    payloadBytes,
    bufferedBytes: queuedBytes,
  });
}

export class GameStateBroadcaster {
  private gameEngine: GameEngine;
  private readonly snapshotRecipients = new WeakMap<WebSocket, SnapshotRecipient>();
  private broadcastInterval: NodeJS.Timeout | null = null;

  /**
   * `acknowledgementNow` is the clock snapshot acknowledgements age on: the monotonic clock in
   * production, and on the manual loop the stepped server clock, so an unacknowledged frame ages
   * by the frames stepped, never by how long the machine took to step them.
   */
  constructor(
    gameEngine: GameEngine,
    private readonly acknowledgementNow: () => number = () => globalThis.performance.now()
  ) {
    this.gameEngine = gameEngine;
  }

  public startPeriodicBroadcast(): void {
    if (this.broadcastInterval) {
      return; // Already running
    }

    // The realtime loop's 30 Hz broadcast: the manual loop's step() broadcasts on the same frames.
    this.broadcastInterval = setInterval(() => {
      if (this.gameEngine.getPlayerCount() > 0) {
        this.broadcastGameState();
      }
    }, GAME_TICK_MS * BROADCAST_EVERY_FRAMES);
  }

  public stopPeriodicBroadcast(): void {
    if (this.broadcastInterval) {
      clearInterval(this.broadcastInterval);
      this.broadcastInterval = null;
    }
  }

  public broadcastGameState(excludeId?: string): void {
    if (!serverPerformanceMetrics.enabled) {
      this.broadcastGameStateInternal(excludeId);
      return;
    }
    const startedAt = globalThis.performance.now();
    try {
      this.broadcastGameStateInternal(excludeId);
    } finally {
      serverPerformanceMetrics.recordBroadcast(globalThis.performance.now() - startedAt);
    }
  }

  private broadcastGameStateInternal(excludeId?: string): void {
    for (const id of this.gameEngine.drainDepartedPlayers()) {
      this.broadcastPlayerLeft(id);
    }
    this.flushSatellitePickupCollections();
    for (const delivery of this.gameEngine.furnaceDeliveries.drainDeliveries()) {
      this.broadcastAsteroidDestruction(delivery.asteroidId, { consumedBy: 'furnace' });
      this.broadcastToAll({
        type: 'furnaceDelivery',
        data: delivery,
        timestamp: this.gameEngine.getServerTime(),
      });
    }
    for (const data of this.gameEngine.laserCombat.drainShotSounds()) {
      this.broadcastToAll(
        { type: 'playerShotFired', data, timestamp: this.gameEngine.getServerTime() },
        data.charged === true ? undefined : data.ownerId
      );
    }
    for (const ring of this.gameEngine.surgeRings.drainIgnitions()) {
      // Only pilots who could be inside the ring hear it; the interest square
      // is far wider than the ring's full radius.
      this.broadcastToAll(
        { type: 'surgeRing', data: ring, timestamp: this.gameEngine.getServerTime() },
        undefined,
        (pilot) => isWithinWorldInterest(ring.origin, pilot.position)
      );
    }
    this.flushImpacts();
    for (const data of this.gameEngine.abilities.drainTowEvents()) {
      // A cable's tug or snap is felt by every pilot near its cargo.
      this.broadcastToAll(
        { type: 'towEvent', data, timestamp: this.gameEngine.getServerTime() },
        undefined,
        (pilot) => isWithinWorldInterest(data.position, pilot.position)
      );
    }
    for (const data of this.gameEngine.abilities.drainTapEjections()) {
      this.broadcastToAll({ type: 'tapEjected', data, timestamp: this.gameEngine.getServerTime() });
    }
    for (const data of this.gameEngine.lootCollection.drainCollections()) {
      const message = { type: 'lootCollected', data, timestamp: this.gameEngine.getServerTime() };
      if (isEquipmentId(data.kind)) {
        // Equipment drops are private to each eligible ship; do not reveal them to others.
        const ws = this.gameEngine.getPlayer(data.collectorId)?.ws;
        if (ws) {
          this.sendToWebSocket(ws, message);
        }
      } else {
        this.broadcastToAll(message);
      }
    }
    let gameState: ReturnType<SnapshotProjection['common']> | undefined;
    let capture: SnapshotBroadcastCapture | undefined;
    // Snapshot rows are the engine's live rows, so the engine's frame index covers them.
    const asteroidIndex = this.gameEngine.asteroidManager.spatialIndex();
    const timestamp = this.gameEngine.getServerTime();

    for (const blast of this.gameEngine.laserCombat.drainLootBlasts()) {
      this.broadcastLootExploded(blast);
    }
    const players = this.gameEngine.getAllPlayers();
    let playerProjectiles: ReturnType<LaserCombat['projectiles']> | undefined;
    for (const player of players) {
      const ws = player.ws;
      if (!ws || (excludeId != null && excludeId !== '' && player.id === excludeId)) {
        continue;
      }
      const recipient = this.snapshotRecipients.get(ws);
      if (!recipient) {
        logger.warn('Closing gameplay socket without a negotiated snapshot recipient', {
          playerId: player.id,
        });
        this.closeSocketForRecovery(ws, 1002, 'Snapshot negotiation required');
        continue;
      }
      if (ws.readyState !== WebSocket.OPEN) {
        recipient.needsKeyframe = true;
        continue;
      }
      if (!this.canOfferSnapshot(ws, recipient)) {
        continue;
      }
      try {
        // Prepare common rows only once, after a recipient can accept this broadcast.
        capture ??= new SnapshotBroadcastCapture('live');
        gameState ??= this.gameEngine.snapshots.common();
        playerProjectiles ??= this.gameEngine.laserCombat.projectiles();
        const scanning = isActiveScanner(player);
        const reach = asteroidReach(scanning);
        const asteroids = nearbyAsteroidRows(
          asteroidIndex.query({
            minX: player.position.x - reach,
            minY: player.position.y - reach,
            maxX: player.position.x + reach,
            maxY: player.position.y + reach,
          }),
          player.position,
          scanning
        );
        const canonical = new SnapshotEncoder(
          {
            ...gameState,
            ...(gameState.campaign
              ? {
                  campaign: {
                    ...gameState.campaign,
                    supplies: gameState.campaign.supplies.filter(({ id }) => {
                      const source =
                        frontierSite(id) ??
                        civicLot(id) ??
                        (id === TOWN_HEARTH.id ? TOWN_HEARTH : undefined);
                      return (
                        source != null && isWithinWorldInterest(source.position, player.position)
                      );
                    }),
                    hives: gameState.campaign.hives.filter((hive) =>
                      isWithinWorldInterest(hive.position, player.position)
                    ),
                    meteors: gameState.campaign.meteors.filter((meteor) =>
                      isWithinWorldInterest(meteor.position, player.position)
                    ),
                  },
                }
              : {}),
            contourBridges: (gameState.contourBridges ?? []).filter((bridge) =>
              isWithinWorldInterest(bridge.from, player.position)
            ),
            rolyPolys: nearbyWorldRows(gameState.rolyPolys ?? [], player.position),
            mapAssets: gameState.mapAssets.filter(
              (asset) =>
                (asset.kind !== 'ship-remains' && asset.kind !== 'nest-remains') ||
                (recipient.worldRemains && isWithinWorldInterest(asset.position, player.position))
            ),

            entities: gameState.entities
              .filter(
                (entity) =>
                  entity.botRole === undefined ||
                  isWithinWorldInterest(entity.position, player.position)
              )
              .map((entity) =>
                entity.id === player.id ||
                !entity.utilityFlight ||
                isWithinWorldInterest(entity.utilityFlight.position, player.position)
                  ? entity
                  : { ...entity, utilityFlight: null }
              ),
            asteroids,
            loot: this.gameEngine.snapshots
              .nearbyLoot(player.position)
              .filter(
                (drop) => !isEquipmentId(drop.kind) || canCollectEquipment(player, drop.kind)
              ),
            satellitePickups: [
              ...gameState.satellitePickups.filter((pickup) => pickup.ownerId === player.id),
              ...nearbyWorldRows(
                gameState.satellitePickups.filter(
                  (pickup) => pickup.ownerId !== player.id && pickup.state !== 'stored'
                ),
                player.position
              ),
            ],
            playerProjectiles: nearbyWorldRows(playerProjectiles, player.position),
          },
          capture,
          'live'
        );
        const sequence = recipient.sequence + 1;
        // Ordered delivery retains the successful baseline indefinitely. Joins
        // and explicit recovery require full worlds; the encoder also chooses
        // full when its actual envelope is no larger than the delta.
        const atlas = offerAtlas(
          this.gameEngine.snapshots.atlasSource(),
          recipient.atlasOffered,
          recipient.atlasTransfer
        );
        const encoded = canonical.encodeSerialized(
          sequence,
          recipient.needsKeyframe ? undefined : recipient.baseline,
          timestamp,
          atlas
        );
        const bytes = Buffer.byteLength(encoded.text, 'utf8') + OUTBOUND_FRAME_HEADER_RESERVE_BYTES;
        const recovery = recipient.resyncRequested;
        if (!this.canAdmitSnapshot(recipient, bytes, recovery)) {
          recordOutbound('snapshot', 'pressure-skipped', 0, bufferedBytes(ws));
          continue;
        }
        const submission: SnapshotSubmission = {
          sequence,
          bytes,
          inFlight: recipient.outstandingBytes + bytes,
          submittedAt: this.acknowledgementNow(),
          kind: recovery ? 'recovery' : 'ordinary',
          generation: recipient.generation,
          applied: false,
          ...(atlas ? { atlas: { transfer: recipient.atlasTransfer, cursor: atlas.next } } : {}),
        };
        const requiredKeyframe = recipient.needsKeyframe;
        recipient.pending = submission;
        recipient.outstandingBytes += bytes;
        if (recovery) {
          recipient.recoverySequence = sequence;
        }
        recipient.needsKeyframe = false;
        const deliveredState = canonical.state;
        const result = this.sendSerialized(ws, encoded.text, 'snapshot', (error) => {
          // One physical socket owns its sequence frontier even across rejoin.
          if (this.snapshotRecipients.get(ws) !== recipient || recipient.pending !== submission) {
            return;
          }
          delete recipient.pending;
          if (error) {
            recipient.outstandingBytes -= bytes;
            if (recipient.recoverySequence === sequence) {
              delete recipient.recoverySequence;
            }
            recipient.needsKeyframe = true;
            logger.error('Snapshot transport failed; reconnect for state recovery', error);
            this.closeSocketForRecovery(
              ws,
              1011,
              'Snapshot transport failed; reconnect for state recovery'
            );
            return;
          }
          recipient.sequence = sequence;
          recipient.flights.push({
            sequence,
            bytes,
            inFlight: submission.inFlight,
            submittedAt: submission.submittedAt,
            kind: submission.kind,
            ...(submission.atlas ? { atlas: submission.atlas } : {}),
          });
          if (submission.atlas?.transfer === recipient.atlasTransfer) {
            recipient.atlasOffered = submission.atlas.cursor;
          }
          // An old accepted frame still consumes sequence/credit, but its
          // baseline cannot cross the new joined acknowledgment.
          if (submission.generation === recipient.generation) {
            recipient.baseline = { sequence, state: deliveredState };
          } else {
            recipient.needsKeyframe = true;
          }
          if (submission.applied) {
            this.applySnapshotCredit(recipient, sequence);
          }
        });
        if (result !== 'sent') {
          if (recipient.pending === submission) {
            delete recipient.pending;
            recipient.outstandingBytes -= bytes;
            if (recipient.recoverySequence === sequence) {
              delete recipient.recoverySequence;
            }
            recipient.needsKeyframe ||= requiredKeyframe;
          }
        }
      } catch (error) {
        if (recipient.pending) {
          recipient.outstandingBytes -= recipient.pending.bytes;
          if (recipient.recoverySequence === recipient.pending.sequence) {
            delete recipient.recoverySequence;
          }
          delete recipient.pending;
        }
        recipient.needsKeyframe = true;
        logger.error('Failed to encode or send snapshot', error);
        // No partial state or silent format fallback after negotiation.
        this.closeFailedSnapshotSocket(ws);
      }
    }
  }

  private canOfferSnapshot(ws: WebSocket, recipient: SnapshotRecipient): boolean {
    const oldest = recipient.flights[0] ?? recipient.pending;
    const now = this.acknowledgementNow();
    const large = this.largeFrameInFlight(recipient);
    if (
      oldest &&
      now - oldest.submittedAt >=
        (large ? SNAPSHOT_LARGE_APPLIED_TIMEOUT_MS : SNAPSHOT_APPLIED_TIMEOUT_MS)
    ) {
      recordOutbound('snapshot', 'pressure-closed', 0, bufferedBytes(ws));
      this.closeSocketForRecovery(ws, 1013, 'Applied snapshot acknowledgments timed out');
      return false;
    }
    if (recipient.pending) {
      recordOutbound('snapshot', 'pressure-skipped', 0, bufferedBytes(ws));
      return false;
    }
    if (
      ws.bufferedAmount > SNAPSHOT_BACKPRESSURE_BYTES ||
      recipient.recoverySequence !== undefined ||
      large ||
      (!recipient.resyncRequested &&
        (recipient.outstandingBytes >= SNAPSHOT_APPLIED_WINDOW_BYTES ||
          recipient.link.isFull(recipient.outstandingBytes) ||
          (oldest && now - oldest.submittedAt >= SNAPSHOT_APPLIED_OFFER_MAX_AGE_MS)))
    ) {
      recordOutbound('snapshot', 'pressure-skipped', 0, bufferedBytes(ws));
      return false;
    }
    return true;
  }

  private largeFrameInFlight(recipient: SnapshotRecipient): boolean {
    return (
      recipient.flights.some(({ bytes }) => bytes > SNAPSHOT_LARGE_BYTES) ||
      (recipient.pending?.bytes ?? 0) > SNAPSHOT_LARGE_BYTES
    );
  }

  private canAdmitSnapshot(
    recipient: SnapshotRecipient,
    bytes: number,
    recovery: boolean
  ): boolean {
    if (recovery) {
      // One reserved keyframe breaks the no-ACK/rejected-delta deadlock. Older
      // debt stays charged until this complete replacement is actually applied.
      return recipient.recoverySequence === undefined;
    }
    if (bytes > SNAPSHOT_LARGE_BYTES) {
      // Initial, recovery or interest-changing frames can be this large.
      // One indivisible large frame may travel alone, never as a growing queue.
      return recipient.flights.length === 0;
    }
    return recipient.outstandingBytes + bytes <= SNAPSHOT_APPLIED_WINDOW_BYTES;
  }

  /** Cumulative application credit belongs to the currently owning socket. */
  public acknowledgeSnapshot(ws: WebSocket, sequence: number): boolean {
    const recipient = this.snapshotRecipients.get(ws);
    const owner = this.gameEngine.getPlayerBySocket(ws);
    if (
      !recipient ||
      !owner ||
      owner.ws !== ws ||
      !Number.isSafeInteger(sequence) ||
      sequence <= 0
    ) {
      return false;
    }
    if (sequence < recipient.appliedSequence) {
      return false;
    }
    if (sequence === recipient.appliedSequence) {
      return true;
    }
    if (sequence > recipient.sequence) {
      // A peer can finish applying before Node runs its write callback. Retain
      // that receipt but release no credit or baseline until transport succeeds.
      if (sequence === recipient.pending?.sequence) {
        recipient.pending.applied = true;
        return true;
      }
      return false;
    }
    this.applySnapshotCredit(recipient, sequence);
    return true;
  }

  private applySnapshotCredit(recipient: SnapshotRecipient, sequence: number): void {
    recipient.appliedSequence = sequence;
    const now = this.acknowledgementNow();
    let retired = 0;
    for (const flight of recipient.flights) {
      if (flight.sequence > sequence) {
        break;
      }
      recipient.link.acknowledge(flight, now);
      recipient.outstandingBytes -= flight.bytes;
      if (flight.atlas?.transfer === recipient.atlasTransfer) {
        recipient.atlasApplied = flight.atlas.cursor;
      }
      if (flight.kind === 'recovery') {
        delete recipient.recoverySequence;
        recipient.resyncRequested = false;
      }
      retired++;
    }
    recipient.flights.splice(0, retired);
  }

  private closeFailedSnapshotSocket(ws: WebSocket): void {
    try {
      ws.close(1011, 'Snapshot encoding failed');
    } catch (error) {
      logger.error('Failed to close snapshot socket', error);
    }
  }

  /** Register the current snapshot-v4 recipient before the join acknowledgment. */
  public negotiateSnapshot(ws: WebSocket, worldRemains = false): typeof SNAPSHOT_VERSION {
    const existing = this.snapshotRecipients.get(ws);
    if (existing) {
      // Same-socket rejoin never reuses a sent sequence or forgets TCP debt.
      existing.generation++;
      existing.atlasTransfer++;
      existing.atlasOffered = { kind: 'start' };
      existing.atlasApplied = { kind: 'start' };
      existing.worldRemains = worldRemains;
      delete existing.baseline;
      existing.needsKeyframe = true;
      // A queued decode-recovery request still owns this socket's single
      // reserve. Rejoin must not strand its preserved, unacknowledgeable debt.
      return SNAPSHOT_VERSION;
    }
    this.snapshotRecipients.set(ws, {
      atlasTransfer: 1,
      atlasOffered: { kind: 'start' },
      atlasApplied: { kind: 'start' },
      worldRemains,
      sequence: 0,
      needsKeyframe: true,
      generation: 0,
      appliedSequence: 0,
      flights: [],
      outstandingBytes: 0,
      link: new SnapshotLink(),
      resyncRequested: false,
    });
    return SNAPSHOT_VERSION;
  }

  /** Request a keyframe and return its earliest possible sequence as a lower bound. */
  public requestSnapshotKeyframe(
    ws: WebSocket,
    options: { recovery?: boolean; atlasReset?: boolean } = {}
  ): number | undefined {
    const recipient = this.snapshotRecipients.get(ws);
    if (recipient) {
      if (options.atlasReset === true) {
        recipient.atlasApplied = { kind: 'start' };
      }
      if (options.recovery === true && recipient.resyncRequested && options.atlasReset !== true) {
        return recipient.recoverySequence ?? recipient.sequence + 1;
      }
      if (options.recovery === true && this.largeFrameInFlight(recipient)) {
        // A rejected sole oversized frame cannot be followed by a second one
        // without violating the hard one-large-frame memory bound.
        this.closeSocketForRecovery(ws, 1013, 'Oversized snapshot recovery requires reconnect');
        return undefined;
      }
      // Coalesce requests; the periodic broadcast supplies the keyframe.
      recipient.needsKeyframe = true;
      recipient.atlasTransfer++;
      recipient.atlasOffered = recipient.atlasApplied;
      recipient.resyncRequested ||= options.recovery === true;
      return recipient.sequence + 1;
    }
    return undefined;
  }

  public broadcastPlayerLeft(playerId: string): void {
    const message = {
      type: 'playerLeft',
      data: {
        id: playerId,
      },
      timestamp: this.gameEngine.getServerTime(),
    } as const;

    this.broadcastToAll(message, playerId);
  }

  public broadcastCombatResult(result: CombatBroadcast): void {
    this.broadcastPlayerDamaged(
      result.targetId,
      result.attackerId,
      result.damage,
      result.remainingHealth,
      result.isDestroyed
    );
  }

  private broadcastPlayerDamaged(
    targetPlayerId: string,
    attackerId: string,
    damage: number,
    remainingHealth: number,
    isDestroyed: boolean
  ): void {
    const message = {
      type: 'playerDamaged',
      data: {
        targetPlayerId,
        attackerId,
        damage,
        remainingHealth,
        isDestroyed,
      },
      timestamp: this.gameEngine.getServerTime(),
    };

    const target = this.gameEngine.getPlayer(targetPlayerId);
    if (target?.botRole !== undefined) {
      // A bot can take damage before its first local snapshot, or after leaving
      // another pilot's interest region. Only recipients with that hull may
      // apply this event; its next snapshot already carries current health.
      for (const pilot of this.gameEngine.getAllPlayers()) {
        const ws = pilot.ws;
        const recipient = ws ? this.snapshotRecipients.get(ws) : undefined;
        if (
          ws &&
          recipient &&
          !recipient.pending &&
          recipient.baseline?.state.entities.some((entity) => entity.id === targetPlayerId)
        ) {
          this.sendToWebSocket(ws, message);
        }
      }
      return;
    }
    this.broadcastToAll(message);
  }

  private broadcastSatellitePickupCollected(data: SatellitePickupCollected): void {
    this.broadcastToAll({
      type: 'satellitePickupCollected',
      data,
      timestamp: this.gameEngine.getServerTime(),
    });
  }

  /**
   * Physical contacts since the last broadcast, batched per pilot and limited
   * to the pilot's interest square, like every other cosmetic cue.
   */
  private flushImpacts(): void {
    const impacts = this.gameEngine.impacts.drain();
    if (impacts.length === 0) {
      return;
    }
    const timestamp = this.gameEngine.getServerTime();
    for (const pilot of this.gameEngine.getAllPlayers()) {
      if (!pilot.ws) {
        continue;
      }
      const nearby = impacts.filter((impact) =>
        isWithinWorldInterest(impact.position, pilot.position)
      );
      if (nearby.length > 0) {
        this.sendToWebSocket(pilot.ws, { type: 'impacts', data: { impacts: nearby }, timestamp });
      }
    }
  }

  private flushSatellitePickupCollections(): void {
    for (const event of this.gameEngine.satelliteField.drainCollections()) {
      this.broadcastSatellitePickupCollected(event);
    }
  }

  public broadcastAsteroidCreation(asteroids: readonly AsteroidData[]): void {
    for (const player of this.gameEngine.getAllPlayers()) {
      if (!player.ws) {
        continue;
      }
      const nearby = nearbyAsteroidRows(asteroids, player.position, isActiveScanner(player));
      if (nearby.length > 0) {
        this.sendToWebSocket(player.ws, {
          type: 'asteroidCreateBatch',
          data: { asteroids: nearby },
          timestamp: this.gameEngine.getServerTime(),
        });
      }
    }
  }

  private broadcastLootExploded(event: {
    lootId: string;
    position: { x: number; y: number };
    radius: number;
    shooterId: string;
  }): void {
    this.broadcastToAll({
      type: 'lootExploded',
      data: event,
      timestamp: this.gameEngine.getServerTime(),
    });
  }

  /** A chip a durable deposit survived; its shatter reports destruction instead. */
  public broadcastAsteroidHit(event: AsteroidHitEvent): void {
    // The client culls this cue outside the viewport, which is smaller than the
    // interest radius, so sending it to the whole world would spend a message
    // per pilot to be discarded on arrival. Event-class backpressure closes a
    // socket rather than skipping it, which no cosmetic cue is worth.
    this.broadcastToAll(
      {
        type: 'asteroidHit',
        data: event,
        timestamp: this.gameEngine.getServerTime(),
      },
      undefined,
      (pilot) => isWithinWorldInterest(event.position, pilot.position)
    );
  }

  public broadcastAsteroidDestruction(
    asteroidId: string,
    extras?: {
      origin?: { x: number; y: number };
      consumedBy?: 'furnace';
      cause?: 'smash';
      breakerId?: string;
      debris?: BreakDebris;
    }
  ): void {
    const message = {
      type: 'asteroidDestroy',
      data: {
        asteroidId,
        ...(extras?.origin !== undefined ? { origin: extras.origin } : {}),
        ...(extras?.debris !== undefined ? { debris: extras.debris } : {}),
        ...(extras?.consumedBy === 'furnace' ? { consumedBy: 'furnace' as const } : {}),
        ...(extras?.cause === 'smash' ? { cause: 'smash' as const } : {}),
        ...(extras?.breakerId !== undefined ? { breakerId: extras.breakerId } : {}),
      },
      timestamp: this.gameEngine.getServerTime(),
    };

    this.broadcastToAll(message);
  }

  private closeSocketForRecovery(ws: WebSocket, code: number, reason: string): void {
    const player = this.gameEngine.getPlayerBySocket(ws);
    const resumable = this.gameEngine.pilotSessions.transportClosed(ws);
    if (!resumable && player) {
      const removed = this.gameEngine.removePlayer(player.id);
      if (removed) {
        this.broadcastPlayerLeft(player.id);
      }
    }
    try {
      ws.close(code, reason);
    } catch (error) {
      logger.error('Failed to close WebSocket for state recovery', error);
    }
  }

  private sendSerialized(
    ws: WebSocket,
    message: string,
    kind: OutboundClass,
    onComplete?: (error?: Error) => void
  ): OutboundSendResult {
    const queuedBytes = bufferedBytes(ws);
    const payloadBytes = Buffer.byteLength(message, 'utf8');
    if (ws.readyState !== WebSocket.OPEN) {
      recordOutbound(kind, 'not-open', payloadBytes, queuedBytes);
      return 'not-open';
    }
    const projectedBytes = queuedBytes + payloadBytes + OUTBOUND_FRAME_HEADER_RESERVE_BYTES;
    if (projectedBytes > SNAPSHOT_BACKPRESSURE_BYTES) {
      const permanentlyOversized =
        payloadBytes + OUTBOUND_FRAME_HEADER_RESERVE_BYTES > SNAPSHOT_BACKPRESSURE_BYTES;
      const shouldClose = kind !== 'snapshot' || permanentlyOversized;
      const outcome = shouldClose ? 'pressure-closed' : 'pressure-skipped';
      recordOutbound(kind, outcome, payloadBytes, queuedBytes);
      if (shouldClose) {
        this.closeSocketForRecovery(ws, 1013, 'Backpressure; reconnect for state recovery');
        return 'closed-pressure';
      }
      return 'skipped-pressure';
    }

    try {
      if (onComplete) {
        const submittedAt = globalThis.performance.now();
        ws.send(message, (error) => {
          if (!error) {
            serverPerformanceMetrics.recordTransportAcceptance(
              globalThis.performance.now() - submittedAt
            );
          }
          recordOutbound(kind, error ? 'failed' : 'accepted', payloadBytes, bufferedBytes(ws));
          onComplete(error);
        });
      } else {
        ws.send(message);
        recordOutbound(kind, 'accepted', payloadBytes, queuedBytes);
      }
      return 'sent';
    } catch (error) {
      recordOutbound(kind, 'failed', payloadBytes, queuedBytes);
      throw error;
    }
  }

  public sendToWebSocket(ws: WebSocket, message: unknown): void {
    let messageStr: string;
    try {
      messageStr = JSON.stringify(message);
    } catch (error) {
      recordOutbound(outboundClass(message), 'failed');
      logger.error('Failed to serialize direct message', {
        type: messageType(message),
        error: boundedDiagnosticError(error, 'Unserializable direct message'),
      });
      return;
    }
    this.sendSerialized(ws, messageStr, outboundClass(message));
  }

  /** `refusal` names why a join was refused, for the page to tell the pilot. */
  public sendError(ws: WebSocket, message: string, refusal?: JoinRefusal): void {
    this.sendToWebSocket(ws, {
      type: 'error',
      data: message,
      ...(refusal === undefined ? {} : { refusal }),
      timestamp: this.gameEngine.getServerTime(),
    });
  }

  public broadcastToAll(
    message: unknown,
    excludeId?: string,
    reaches?: (player: GameEntity) => boolean
  ): void {
    if (!serverPerformanceMetrics.enabled) {
      this.broadcastToAllInternal(message, excludeId, reaches);
      return;
    }
    const startedAt = globalThis.performance.now();
    try {
      this.broadcastToAllInternal(message, excludeId, reaches);
    } finally {
      serverPerformanceMetrics.recordBroadcast(globalThis.performance.now() - startedAt);
    }
  }

  private broadcastToAllInternal(
    message: unknown,
    excludeId?: string,
    reaches?: (player: GameEntity) => boolean
  ): void {
    let messageStr: string;
    try {
      messageStr = JSON.stringify(message);
    } catch (error) {
      logger.error('Failed to serialize broadcast', {
        type: messageType(message),
        error: boundedDiagnosticError(error, 'Unserializable broadcast'),
      });
      return;
    }
    const players = this.gameEngine.getAllPlayers();

    for (const player of players) {
      if (excludeId != null && excludeId !== '' && player.id === excludeId) {
        continue;
      }

      if (reaches !== undefined && reaches(player) !== true) {
        continue;
      }

      if (player.ws && player.ws.readyState === WebSocket.OPEN) {
        try {
          this.sendSerialized(player.ws, messageStr, outboundClass(message));
        } catch (error) {
          logger.error(
            `Failed to send message to player ${player.id} (readyState: ${player.ws.readyState})`,
            error
          );
          this.closeSocketForRecovery(
            player.ws,
            1011,
            'Transport failure; reconnect for state recovery'
          );
        }
      }
    }
  }
}
