import { isAsteroidMaterial } from '../../../shared/asteroidMaterials';
import { STOCK_LOADOUT, sameLoadout } from '../../../shared/loadout';
import { loadoutShotCooldown } from '../../../shared/loadoutStats';
import { readImpacts } from '../../../shared/physics/impact';
import { readTowEvent } from '../../../shared/physics/towSpring';
import {
  createPageSessionId,
  isGuestKey,
  isJoinRefusal,
  isRetryableResumeRefusal,
  PILOT_MOVED_CLOSE_CODE,
  readResumeRefused,
} from '../../../shared/pilotResume';
import { PLAYER_ID_MAX_BYTES, sanitizePlayerName } from '../../../shared/player';
import { CONNECTION_STALE_TIMEOUT_MS } from '../../../shared/playerMotion';
import { readReleaseId, releaseField } from '../../../shared/releaseId';
import { setScoutUtilityOnHost } from '../../../shared/shipAbilities';
import { applyShipKitToShip, DEFAULT_SHIP_KIT_ID, isShipKitId } from '../../../shared/shipKits';
import { isTowCableUtility } from '../../../shared/shipUtilities';
import { isAsteroidDto, isLootKind } from '../../../shared/snapshotDto';
import {
  ASTEROID_INTERACTIONS_CAPABILITY,
  SNAPSHOT_VERSION,
  SnapshotDecoder,
  type SnapshotMetadata,
} from '../../../shared/snapshotProtocol';
import {
  boundedDiagnosticError,
  captureDiagnosticActorState,
} from '../../../shared/stateDiagnostics';
import { applyTerrainSeed } from '../../../shared/terrainField';
import type {
  AbilityUsedEvent,
  AsteroidData,
  AsteroidDestroyEvent,
  AsteroidHitEvent,
  BreakDebris,
  ClientGameplayMessage,
  ClientToolMessage,
  ClientWireMessage,
  FurnaceDelivery,
  JoinRefusal,
  LootCollected,
  PingMessage,
  PlayerJoin,
  PlayerLeave,
  PlayerUpdate,
  Position,
  ResumeRefusedReason,
  RetryableResumeRefusal,
  SatellitePickupCollected,
  ServerGameSnapshot,
} from '../../../shared-types';
import { playLootPickup, playTapEjection, resetResourceMusic } from '../../audio/resourceMusic';
import { stopSatelliteOrbit, syncSatelliteOrbit } from '../../audio/satelliteOrbitSound';
import { playCue } from '../../audio/soundEngine';
import { withoutWorldAudio } from '../../audio/spatialAudio';
import { playImpacts, playRockChip, playSettlementMilestone } from '../../audio/worldSounds';
import { GameStateManager } from '../../core/services/GameStateManager';
import {
  noteDebugPingSent,
  noteDebugPong,
  noteDebugSnapshot,
  resetDebugHudSession,
} from '../../diagnostics/debugHudMetrics';
import { clientPerformance } from '../../diagnostics/performanceMetrics';
import type { Laser } from '../../entities/laser/Laser';
import { LootField } from '../../entities/loot/LootField';
import { createPlayer } from '../../entities/player/createPlayer';
import type { Player, SnapshotTiming } from '../../entities/player/Player';
import { PlayerManager } from '../../entities/player/PlayerManager';
import { SatellitePickupManager } from '../../entities/satellitePickup/SatellitePickupManager';
import { setHoldEmptyHarpoonField } from '../../entities/ship/harpoonField';
import type { ShipCombatNetwork } from '../../entities/ship/shipCombatNetwork';
import { isShipCollisionImmune, shouldApplyDamagedHealth } from '../../entities/ship/shipUtils';
import { playLocalHaptic } from '../../fx/haptics';
import { reconcilePlayerInput } from '../../input/keybindings';
import { setSettlement } from '../../network/worldExploration';
import { setContourBridges } from '../../physics/terrain/contourBridgeSession';
import { setRolyPolys } from '../../physics/terrain/rolyPolySession';
import { getSpiderField, setSpiderField } from '../../physics/terrain/spiderSession';
import { setBeltRecovery } from '../../rendering/beltRenderer';
import { clearSurgeRings, noteSurgeRing } from '../../rendering/surgeRingRenderer';
import { getPreferredLoadout } from '../../runtime/shipLoadout';
import { getSelectedShipKitId } from '../../runtime/shipSelection';
import { getClientReleaseId } from '../../utils/buildInfo';
import { setClientLogContext } from '../../utils/clientLogContext';
import { logger } from '../../utils/Logger';
import { landMeteor, resetMeteorClock } from '../meteorField';
import { BoltMotion } from '../prediction/boltMotion';
import { BoltTargets } from '../prediction/boltTargets';
import { LocalCorrection } from '../prediction/localCorrection';
import { localHullRams } from '../prediction/localShipContacts';
import { MotionDiagnostics } from '../prediction/motionDiagnostics';
import { NetClock } from '../prediction/netClock';
import { rideAhead } from '../prediction/rideAhead';
import { RockMotion } from '../prediction/rockMotion';
import { getWorldCampaign, setWorldCampaign } from '../worldCampaign';
import {
  resetAtlasState,
  resetWorldExploration,
  setAtlasSyncing,
  setWorldExploration,
  setWorldMapAssets,
  worldFurnaces,
} from '../worldExploration';
import {
  applyAsteroidFieldPartition,
  createAsteroidFieldSyncScratch,
  notifyAsteroidDestroyed,
  notifyAsteroidHit,
  notifyRockImpacts,
  partitionAsteroidSnapshot,
  readAsteroidBelt,
} from './asteroidFieldSync';
import {
  CONNECTION_HANDSHAKE_TIMEOUT_MS,
  HEARTBEAT_INTERVAL_MS,
  isConnectionStale,
  JOIN_COMPLETION_TIMEOUT_MS,
} from './connectionHealth';
import { nextReconnectDelayMs } from './connectionReconnect';
import { PlayerMotionReconciliation } from './PlayerMotionReconciliation';
import { publishPlayerIdentity } from './playerIdentityEvents';
import { PlayerListCache } from './playerListCache';
import {
  bindPageHideDisconnect,
  fillSnapshotEntityIds,
  pruneStaleRemotePlayers,
} from './playerPresence';
import {
  adoptGuestKey,
  guestKeyForJoin,
  readStoredResumeProvenance,
  readStoredResumeToken,
  storeFirstSavedRelease,
  storeResumeIdentity,
} from './resumeCredential';
import { ToolReconciliation } from './ToolReconciliation';

interface ConnectionState {
  isConnected: boolean;
  socket: WebSocket | null;
}

interface ServerMessageEnvelope {
  readonly type: string;
  readonly data?: unknown;
  readonly timestamp?: unknown;
  readonly probeId?: unknown;
  readonly refusal?: unknown;
}

let nextConnectionId = 0;

function isServerMessageEnvelope(value: unknown): value is ServerMessageEnvelope {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'type' in value &&
    typeof value.type === 'string'
  );
}

/** A break's debris report, when it is whole and finite. */
function isBreakDebris(value: unknown): value is BreakDebris {
  return (
    typeof value === 'object' &&
    value !== null &&
    'velocity' in value &&
    'spin' in value &&
    'size' in value &&
    isFinitePosition(value.velocity) &&
    typeof value.spin === 'number' &&
    Number.isFinite(value.spin) &&
    typeof value.size === 'number' &&
    Number.isFinite(value.size) &&
    (!('material' in value) || isAsteroidMaterial(value.material))
  );
}

function isFinitePosition(value: unknown): value is Position {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  return (
    'x' in value &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    'y' in value &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y)
  );
}

type JoinedRead =
  | { kind: 'supported'; data: PlayerJoin }
  /** A server too old for the shared atlas; its key may still be one it rotated. */
  | { kind: 'unsupported-exploration'; id: string; resumeToken: string }
  | { kind: 'invalid' };
function hasJoinControlCharacters(value: string): boolean {
  return [...value].some(
    (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
  );
}

/**
 * The boundary parser for gameplay admission. The server chooses the pilot's
 * public id, so any well-formed id is accepted. A server without the shared
 * atlas cannot admit this client and the join fails, but `handleJoined` first
 * stores the different key such a server issued (with its issued-key record),
 * so a rolled-back server's rotated key still reaches the pilot.
 */
function readJoined(value: unknown): JoinedRead {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { kind: 'invalid' };
  }
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  const id = fields['id'];
  const name = fields['name'];
  const position = fields['position'];
  const color = fields['color'];
  const token = fields['resumeToken'];
  const terrainSeed = fields['terrainSeed'];
  const kit = fields['kitId'];
  const charge = fields['chargedWeapons'];
  if (
    fields['snapshotVersion'] !== SNAPSHOT_VERSION ||
    fields['asteroidInteractions'] !== ASTEROID_INTERACTIONS_CAPABILITY ||
    typeof id !== 'string' ||
    id.length === 0 ||
    new TextEncoder().encode(id).length > PLAYER_ID_MAX_BYTES ||
    hasJoinControlCharacters(id) ||
    typeof name !== 'string' ||
    name.length === 0 ||
    sanitizePlayerName(name) !== name ||
    !isFinitePosition(position) ||
    typeof color !== 'string' ||
    color.length === 0 ||
    color.length > 64 ||
    hasJoinControlCharacters(color) ||
    !isGuestKey(token) ||
    typeof terrainSeed !== 'number' ||
    !Number.isFinite(terrainSeed) ||
    (kit !== undefined && !isShipKitId(kit)) ||
    (charge !== undefined && charge !== 1) ||
    (fields['unsaved'] !== undefined && fields['unsaved'] !== true)
  ) {
    return { kind: 'invalid' };
  }
  for (const key of [
    'serverReleaseId',
    'credentialReleaseId',
    'credentialClientReleaseId',
    'scoreReleaseId',
    'scoreClientReleaseId',
  ]) {
    if (fields[key] !== undefined && readReleaseId(fields[key]) === undefined) {
      return { kind: 'invalid' };
    }
  }
  const issued = fields['credentialIssuedAt'];
  const scored = fields['scoreUpdatedAt'];
  if (
    (issued !== undefined &&
      (typeof issued !== 'number' || !Number.isSafeInteger(issued) || issued < 0)) ||
    (scored !== undefined &&
      (typeof scored !== 'number' || !Number.isSafeInteger(scored) || scored < 0))
  ) {
    return { kind: 'invalid' };
  }
  if (fields['explorationVersion'] !== 1) {
    return { kind: 'unsupported-exploration', id, resumeToken: token };
  }
  return {
    kind: 'supported',
    data: {
      id,
      name,
      position: { ...position },
      color,
      resumeToken: token,
      terrainSeed,
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: ASTEROID_INTERACTIONS_CAPABILITY,
      ...(kit === undefined ? {} : { kitId: kit }),
      ...(charge === 1 ? { chargedWeapons: 1 } : {}),
      ...(fields['unsaved'] === true ? { unsaved: true } : {}),
      ...releaseField('serverReleaseId', fields['serverReleaseId']),
      ...releaseField('credentialReleaseId', fields['credentialReleaseId']),
      ...releaseField('credentialClientReleaseId', fields['credentialClientReleaseId']),
      ...releaseField('scoreReleaseId', fields['scoreReleaseId']),
      ...releaseField('scoreClientReleaseId', fields['scoreClientReleaseId']),
      ...(issued === undefined ? {} : { credentialIssuedAt: issued }),
      ...(scored === undefined ? {} : { scoreUpdatedAt: scored }),
      explorationVersion: 1,
    },
  };
}

function isLootCollectedEvent(value: unknown): value is LootCollected {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  return (
    (!('eventId' in value) ||
      (typeof value.eventId === 'string' &&
        value.eventId.length > 0 &&
        value.eventId.length <= 128)) &&
    'lootId' in value &&
    typeof value.lootId === 'string' &&
    value.lootId.length > 0 &&
    'collectorId' in value &&
    typeof value.collectorId === 'string' &&
    value.collectorId.length > 0 &&
    'kind' in value &&
    isLootKind(value.kind) &&
    'position' in value &&
    isFinitePosition(value.position)
  );
}

const MAX_PLAYED_EVENT_IDS = 256;

function rememberOnce(ids: Set<string>, id: string): boolean {
  if (ids.has(id)) {
    return false;
  }
  if (ids.size >= MAX_PLAYED_EVENT_IDS) {
    const oldest = ids.values().next().value;
    if (oldest !== undefined) {
      ids.delete(oldest);
    }
  }
  ids.add(id);
  return true;
}

function captureClientPlayerState(player: Player) {
  return captureDiagnosticActorState({
    position: player.ship.position,
    velocity: player.ship.velocity,
    angle: player.ship.angle,
    health: player.ship.health,
    maxHealth: player.ship.maxHealth,
    score: player.score,
    exploding: player.ship.exploding,
    spawnProtectionTimer: player.serverSpawnProtectionTimer,
  });
}

/** How a join the player started ended; see `joinAndWaitForWorld`. */
export type PlayerJoinOutcome = boolean | 'elsewhere' | RefusedJoin;

/** Why the server refused a join; `pilotSaved` when it was a resume whose pilot the key still names. */
export type RefusedJoin =
  | { readonly refusal: JoinRefusal; readonly pilotSaved?: never }
  | { readonly refusal: RetryableResumeRefusal; readonly pilotSaved: true };

export class ConnectionManager {
  private static instance: ConnectionManager;
  private state: ConnectionState;
  private readonly snapshotDecoder = new SnapshotDecoder('live');
  // A same-socket rejoin may receive already-queued current snapshots before
  // its new joined acknowledgment. This records the protocol established by
  // the prior acknowledgment without reopening compatibility fallback.
  private currentProtocolReady: boolean = false;
  private chargedWeapons = false;
  /**
   * The guest key this page flies under, once a join presented it. Every
   * later join, a player's included, presents it, so the page's pilot never
   * changes under it even if another release's tab rewrites storage; only an
   * older server's different key in `joined` replaces it.
   */
  private guestKey: string | undefined;
  /**
   * An older server answered this page's key with `sessionExpired`: it does
   * not know client-made keys, so the next join on this socket sends none and
   * adopts the key that server makes. Only during deploy skew. It lasts as
   * long as that socket: a later socket presents the browser's key again.
   */
  private legacyKeylessJoin = false;
  /**
   * The pilot this page load last flew. It outlives disconnects and the title
   * screen, so a later `joined` naming another pilot is reported (the saved
   * pilot was lost), and it lets the page adopt a key issued for that pilot.
   */
  private flownPilotId: string | undefined;
  /**
   * Whether `flownPilotId` is saved, as the server last said: its `joined`
   * and every applied row carry the `unsaved` marker until it is. The server
   * decides (a new pilot is saved once it has progress, and forgotten some
   * time after it leaves without it); an older server saves every pilot and
   * sends no marker. Replacing a pilot the server had not saved lost nothing
   * and is not reported.
   */
  private flownPilotSaved = false;
  /** This join replaced `flownPilotId` with a new pilot; announced once the join completes. */
  private pilotReplaced = false;
  /** This page load's session id, sent with every join; it decides who holds the pilot. */
  private readonly pageSessionId = createPageSessionId();
  private joinGeneration = 0;
  private pendingJoin:
    | {
        socket: WebSocket;
        generation: number;
        /** The guest key the join presented; none for a keyless join to an older server. */
        presented: string | undefined;
        takeover: boolean;
      }
    | undefined;
  /** Maps local frames onto server ticks for prediction and interpolation. */
  readonly netClock = new NetClock();
  /** What the local ship's and nearby rocks' corrections looked like; read by `motionReport`. */
  readonly motionDiagnostics = new MotionDiagnostics();
  /** The render-only offset that eases a server correction of the local hull. */
  readonly localCorrection = new LocalCorrection();
  /** Every rock's drawn pose: predicted near the local hull, interpolated elsewhere. */
  readonly rockMotion = new RockMotion(this.motionDiagnostics);
  /** Every bolt's drawn pose, flown on the tick of whoever fired it. */
  readonly boltMotion = new BoltMotion(
    this.netClock,
    this.rockMotion,
    new BoltTargets(() => ({
      localId: this.localPlayerId,
      hulls: this.getAllPlayers().map(({ id, ship, serverSpawnProtectionTimer }) => ({
        id,
        position: ship.position,
        kitId: ship.kitId,
        immune: serverSpawnProtectionTimer > 0 || isShipCollisionImmune(ship),
      })),
      spiders: getSpiderField().spiders,
      hives: getWorldCampaign()?.hives ?? [],
      loot: LootField.getInstance().getAll(),
      satellites: SatellitePickupManager.getInstance().getAll(),
    }))
  );
  private readonly tools = new ToolReconciliation();
  private readonly motionReconciliation = new PlayerMotionReconciliation(
    this.netClock,
    this.localCorrection,
    this.motionDiagnostics
  );
  private snapshotResyncPending: boolean = false;

  private localPlayerName: string = '';
  private localPlayerId: string = '';
  private allPlayers: Map<string, Player> = new Map();
  private readonly playerListCache = new PlayerListCache<Player>();
  private readonly snapshotEntityIds = new Set<string>();
  /** Settlement level of the last accepted snapshot; null until a baseline arrives. */
  private settlementLevelHeard: number | null = null;
  private readonly playedLootCollectionIds = new Set<string>();
  private readonly playedTapEjectionIds = new Set<string>();
  private readonly playedLootExplosionIds = new Set<string>();
  private readonly playedSurgeRingIds = new Set<string>();
  private readonly asteroidScratch = createAsteroidFieldSyncScratch();
  private readonly pingPayload: PingMessage = { type: 'ping' };
  private readonly updateEnvelope: Extract<ClientWireMessage, { type: 'update' }> = {
    type: 'update',
    data: {} as PlayerUpdate,
  };

  // Heartbeat / half-open-socket detection (see connectionHealth.ts).
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastServerMessageAt = 0;
  private joinCompletionTimer: ReturnType<typeof setTimeout> | null = null;
  private joinCompletionPending: boolean = false;
  private joinAcknowledged: boolean = false;
  /** The refit this join asked for has no answer yet. */
  private refitUnanswered = false;
  private joinWait?: { resolve: (outcome: PlayerJoinOutcome) => void };

  // Only unexpected closes retry; terminal join failures already report an error.
  private disconnectReason: 'requested' | 'join-failed' | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private hasConnectedOnce: boolean = false;
  /**
   * The socket an automatic reconnect opened. A resume refused on it keeps
   * retrying with backoff instead of ending play; the run's attempt count
   * resets only once a resume on it completes its join.
   */
  private reconnectedSocket: WebSocket | null = null;
  /** Why the server refused the latest automatic reconnect attempt's resume, if it did. */
  private reconnectRefusal: RetryableResumeRefusal | null = null;
  private connectPromise: Promise<void> | null = null;
  private cancelPendingConnect: ((error: Error) => void) | null = null;
  private connectionId = '';
  private serverReleaseId?: string;
  private lastAcceptedSnapshotSequence = 0;
  private lastDamageStateLogAt = 0;

  readonly combatNetwork: ShipCombatNetwork;

  private constructor() {
    const connection = this;
    this.combatNetwork = {
      get isConnected() {
        return connection.isConnected;
      },
      get pilotId() {
        return connection.getLocalPlayerId();
      },
      rideAhead: (ship, rail, pose, after) => rideAhead(ship, rail, pose, after, this.rockMotion),
      sendCharge: (action) =>
        this.chargedWeapons &&
        this.joinAcknowledged &&
        this.sendMessage({ type: 'chargeWeapon', id: this.getLocalPlayerId(), data: { action } }),
      sendShoot: (laser) => this.sendShootEvent(laser),
      sendAbility: (letsLineGo) =>
        this.sendTool(
          (toolSequence) => ({
            type: 'useAbility',
            id: this.getLocalPlayerId(),
            data: { toolSequence },
          }),
          letsLineGo
        ),
    };
    this.state = {
      isConnected: false,
      socket: null,
    };
  }

  /** The mounted browser runtime owns tab-close/bfcache socket cleanup. */
  attachRuntime(signal: AbortSignal): void {
    bindPageHideDisconnect(() => this.disconnect(), signal);
  }

  static getInstance(): ConnectionManager {
    if (!ConnectionManager.instance) {
      ConnectionManager.instance = new ConnectionManager();
    }
    return ConnectionManager.instance;
  }

  get isConnected(): boolean {
    return this.state.isConnected;
  }

  async connect(): Promise<void> {
    if (this.state.isConnected) {
      return;
    }
    if (this.connectPromise !== null) {
      return this.connectPromise;
    }
    this.disconnectReason = null;
    this.connectPromise = this.openSocket();
    try {
      await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.connectionId = `connection-${++nextConnectionId}`;
      setClientLogContext({ connectionId: this.connectionId });
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        this.cancelPendingConnect = null;
        // A failed handshake ends no join's metrics here: a menu join's own
        // connect failure ends in startGame, and a join riding a reconnect
        // run ends only when the run settles.
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const timeout = setTimeout(() => {
        const error = new Error('WebSocket connection timed out');
        finish(error);
        if (this.state.socket) {
          this.retireSocket(this.state.socket);
        }
      }, CONNECTION_HANDSHAKE_TIMEOUT_MS);
      this.cancelPendingConnect = finish;
      try {
        const computedUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`;
        const wsEndpoint = new URL(import.meta.env.VITE_WEBSOCKET_URL || computedUrl);
        wsEndpoint.searchParams.set('snapshotVersion', String(SNAPSHOT_VERSION));
        wsEndpoint.searchParams.set('explorationVersion', '1');
        wsEndpoint.searchParams.set(
          'asteroidInteractions',
          String(ASTEROID_INTERACTIONS_CAPABILITY)
        );
        logger.debug('NETWORK', 'Connecting to WebSocket', { url: wsEndpoint.toString() });
        this.resetSnapshotSession();
        const socket = new WebSocket(wsEndpoint.toString());
        this.state.socket = socket;
        socket.onopen = (): void => {
          if (this.state.socket !== socket || settled) {
            return;
          }
          const wasReconnect = this.hasConnectedOnce;
          const completedReconnectAttempts = this.reconnectAttempt;
          this.state.isConnected = true;
          this.lastServerMessageAt = Date.now();
          this.startHeartbeat();
          this.hasConnectedOnce = true;
          this.reconnectedSocket = wasReconnect ? socket : null;
          logger.info(
            'NETWORK',
            wasReconnect ? 'Reopened the server connection; resuming' : 'Connected to server'
          );
          logger.info('STATE', 'transport_connected', {
            connectedAt: Date.now(),
            connectionAttempt: completedReconnectAttempts + 1,
            reconnected: wasReconnect,
          });
          finish();
          if (wasReconnect) {
            // Re-join the live field; `networkReconnected` waits for the join
            // to complete, since the server may still refuse this resume. A
            // menu join riding this run still acts for the player.
            this.initializeAsteroidSync(this.joinWait !== undefined);
          } else {
            window.dispatchEvent(new CustomEvent('networkConnected'));
          }
        };
        socket.onerror = (): void => {
          if (this.state.socket !== socket) {
            return;
          }
          const error = new Error('WebSocket connection failed');
          logger.error('NETWORK', 'WebSocket connection error', error);
          finish(error);
          this.retireSocket(socket);
        };
        socket.onclose = (event?: CloseEvent): void => {
          if (this.state.socket !== socket) {
            return;
          }
          finish(new Error('WebSocket closed before connecting'));
          if (event?.code === PILOT_MOVED_CLOSE_CODE) {
            this.endPlayingElsewhere();
            return;
          }
          this.handleSocketClosed(socket);
        };
        socket.onmessage = (event: MessageEvent): void => {
          if (this.state.socket !== socket) {
            return;
          }
          const receivedAt = Date.now();
          const acceptSnapshots = this.currentProtocolReady;
          this.lastServerMessageAt = receivedAt;
          const started = clientPerformance.enabled ? performance.now() : 0;
          let stateMetric: 'keyframeMessageMs' | 'deltaMessageMs' | undefined;
          try {
            const text: unknown = event.data;
            if (typeof text !== 'string') {
              throw new Error('Expected a text WebSocket message');
            }
            const result = this.snapshotDecoder.readMessage(
              text,
              { acceptSnapshots },
              clientPerformance.enabled
            );
            if (result.kind === 'message') {
              if (!isServerMessageEnvelope(result.message)) {
                throw new Error('Invalid server message envelope');
              }
              if (clientPerformance.enabled) {
                clientPerformance.message(result.message.type, text, started);
                if (result.timings) {
                  clientPerformance.record('parseMs', result.timings.parseMs);
                }
              }
              const message = result.message;
              // Events queued before this pilot joined may precede the baseline.
              // Apply their state, but do not announce a world not yet received.
              // A refused reconnect is not world audio: its loss cue must sound.
              if (
                this.lastAcceptedSnapshotSequence === 0 &&
                message.type !== 'error' &&
                message.type !== 'resumeRefused'
              ) {
                withoutWorldAudio(() => this.handleServerMessage(message));
              } else {
                this.handleServerMessage(message);
              }
              return;
            }
            if (clientPerformance.enabled) {
              clientPerformance.message('snapshot', text, started);
              if (result.timings) {
                clientPerformance.record('parseMs', result.timings.parseMs);
              }
              if (result.metadata) {
                stateMetric =
                  result.metadata.kind === 'keyframe' ? 'keyframeMessageMs' : 'deltaMessageMs';
              }
            }
            if (result.kind === 'snapshot-rejected') {
              this.requestSnapshotResync(result.error, result.metadata, receivedAt);
              return;
            }
            if (clientPerformance.enabled && result.timings?.decodeMs !== undefined) {
              clientPerformance.record(
                result.metadata.kind === 'keyframe' ? 'keyframeDecodeMs' : 'deltaDecodeMs',
                result.timings.decodeMs
              );
            }
            this.handleSnapshot(result.state, result.metadata, receivedAt, result.atlasSyncing);
          } catch (error) {
            logger.error(
              'NETWORK',
              'Failed to parse server message',
              boundedDiagnosticError(error, 'Unknown server message failure')
            );
            clientPerformance.count('messageFailures');
          } finally {
            if (clientPerformance.enabled) {
              const elapsedMs = performance.now() - started;
              clientPerformance.record('messageMs', elapsedMs);
              if (stateMetric) {
                clientPerformance.record(stateMetric, elapsedMs);
              }
            }
          }
        };
      } catch (cause) {
        finish(boundedDiagnosticError(cause, 'Unknown WebSocket setup failure'));
        if (this.state.socket) {
          this.retireSocket(this.state.socket);
        }
      }
    });
  }

  private handleSocketClosed(socket: WebSocket): void {
    if (this.state.socket !== socket) {
      return;
    }
    this.legacyKeylessJoin = false;
    const wasConnected = this.state.isConnected;
    const serverReleaseId = this.serverReleaseId;
    const lastAcceptedSnapshotSequence = this.lastAcceptedSnapshotSequence;
    this.motionReconciliation.awaitAuthoritativePose();
    this.netClock.resync();
    for (const player of this.allPlayers.values()) {
      player.resetMotionPresentation();
    }
    const localShip = PlayerManager.getInstance().getLocalShip();
    if (localShip) {
      localShip.releaseContourLock();
      localShip.finishWeaponCharge(false);
      localShip.serverOwnsMotion = true;
    }
    this.resetSnapshotSession();
    this.state.isConnected = false;
    this.state.socket = null;
    this.stopHeartbeat();
    // Preserve the visible belt while the next socket rejoins the authoritative world.
    setHoldEmptyHarpoonField(true);
    if (this.disconnectReason === null) {
      logger.warn('NETWORK', 'WebSocket connection closed');
    }
    logger.info('STATE', 'transport_closed', {
      closedAt: Date.now(),
      wasConnected,
      userRequested: this.disconnectReason === 'requested',
      reason: this.disconnectReason ?? 'unexpected',
      lastAcceptedSnapshotSequence,
      ...(serverReleaseId != null && serverReleaseId !== '' ? { serverReleaseId } : {}),
    });
    // Failed handshakes are retried by the awaiting reconnect attempt; only
    // a previously open transport starts a new retry sequence here.
    if (wasConnected && this.disconnectReason === null && this.hasConnectedOnce) {
      this.scheduleReconnect();
    }
  }

  /**
   * Another page of this browser holds the pilot: the server moved it there
   * (close code 4001) or refused this page's automatic reconnect. Retrying
   * would only take it back and start two tabs trading it, so play ends here
   * without a failure, and the player chooses Play here to take it back.
   */
  private endPlayingElsewhere(): void {
    logger.info('NETWORK', 'Another tab holds this pilot');
    // A recovery in flight, such as an automatic reconnect run, ends refused:
    // the server kept the pilot for another tab. `disconnect` would otherwise
    // cancel it uncounted. Only a join the player started and that still waits
    // for its answer ends as a refused join; a reconnect's own join and a
    // pilot moved away mid-play are not the player's join.
    clientPerformance.recoveryRefused();
    const joinPending = this.joinWait !== undefined;
    // The waiting join ends as `elsewhere`, so the menu shows the Play here
    // banner alone, not a generic join error beside it.
    this.settleJoinWait('elsewhere');
    this.disconnect({ reason: 'join-failed', refusal: 'elsewhere', joinPending });
    window.dispatchEvent(
      new CustomEvent('networkPermanentlyDisconnected', {
        detail: { reason: 'Pilot playing in another tab', refusal: 'elsewhere' },
      })
    );
  }

  private retireSocket(socket: WebSocket): void {
    this.handleSocketClosed(socket);
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch (error) {
      logger.error(
        'NETWORK',
        'Failed to close retired WebSocket',
        boundedDiagnosticError(error, 'Unknown WebSocket close failure')
      );
    }
  }

  /** A failed send invalidates the transport; commands are never silently queued. */
  private sendPayload(message: ClientWireMessage): boolean {
    const socket = this.state.socket;
    if (!this.state.isConnected || !socket || socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch (error) {
      logger.error(
        'NETWORK',
        'Failed to send gameplay message',
        boundedDiagnosticError(error, 'Unknown WebSocket send failure')
      );
      this.retireSocket(socket);
      return false;
    }
  }

  disconnect(options?: {
    newSession?: boolean;
    reason?: 'requested' | 'join-failed';
    refusal?: ResumeRefusedReason | JoinRefusal;
    /** For a refusal: whether a join was waiting for its answer; assumed so. */
    joinPending?: boolean;
  }): void {
    this.disconnectReason = options?.reason ?? 'requested';
    setWorldCampaign();
    if (options?.refusal === undefined) {
      clientPerformance.joinFailed();
    } else if (options.joinPending !== false) {
      clientPerformance.joinRefused();
    }
    clientPerformance.cancelRecovery();
    this.clearJoinCompletionTimer();
    this.cancelPendingConnect?.(new Error('WebSocket connection cancelled'));
    if (this.state.socket?.readyState === WebSocket.OPEN && this.joinAcknowledged) {
      this.sendPayload({ type: 'leave', data: {} });
    }
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    this.reconnectedSocket = null;
    this.reconnectRefusal = null;
    this.legacyKeylessJoin = false;
    this.stopHeartbeat();
    const socket = this.state.socket;
    if (socket) {
      this.retireSocket(socket);
    }
    this.motionReconciliation.reset();
    this.netClock.resync();
    const localShip = PlayerManager.getInstance().getLocalShip();
    if (localShip) {
      localShip.thrusting = false;
      localShip.serverOwnsMotion = false;
      delete localShip.playerMotion;
      localShip.furnaceTransit = null;
    }

    this.resetSnapshotSession();
    this.settleJoinWait(false);
    this.state.isConnected = false;
    this.state.socket = null;
    this.allPlayers.clear();
    this.playerListCache.invalidate();
    this.applyAuthoritativeAsteroids([], 0, true);
    LootField.getInstance().clear();
    SatellitePickupManager.getInstance().clear();
    this.localPlayerId = '';
    this.lastDamageStateLogAt = 0;
    setClientLogContext({});
    // The guest key outlives every disconnect, so a new game, a return to
    // the menu or a kit change resumes the same pilot.
    this.hasConnectedOnce = false;
    if (options?.newSession === true) {
      resetWorldExploration();
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disconnectReason !== null || this.reconnectTimer !== null) {
      return;
    }
    const delay = nextReconnectDelayMs(this.reconnectAttempt);
    if (delay === null) {
      const refusal = this.reconnectRefusal;
      logger.warn('STATE', 'reconnect_exhausted', {
        observedAt: Date.now(),
        attempts: this.reconnectAttempt,
        ...(refusal === null ? {} : { refusal }),
      });
      if (refusal !== null) {
        // The last attempt was refused with the credential kept: the run's
        // recovery, and a menu join riding it, end as refusals, not failures.
        if (this.joinWait !== undefined) {
          clientPerformance.joinRefused();
        }
        clientPerformance.recoveryRefused();
      }
      // A menu join that rode these retries ends at the title screen, which says why.
      const told = refusal !== null && this.joinWait !== undefined;
      this.settleJoinWait(refusal === null ? false : { refusal, pilotSaved: true });
      // The run is over and the transport ended, as a failed join ends it: a
      // later connect opens a first connection, not attempt six of this run.
      // The key and the last refusal stay for the next join.
      this.disconnectReason = 'join-failed';
      this.hasConnectedOnce = false;
      this.reconnectAttempt = 0;
      this.reconnectedSocket = null;
      window.dispatchEvent(
        new CustomEvent('networkPermanentlyDisconnected', {
          detail:
            refusal === null
              ? { reason: 'Reconnect exhausted' }
              : { reason: 'Reconnect exhausted', refusal, pilotSaved: true, told },
        })
      );
      return;
    }
    window.dispatchEvent(
      new CustomEvent('networkReconnecting', {
        detail: {
          attempt: this.reconnectAttempt + 1,
          delayMs: delay,
          ...(this.reconnectRefusal === null ? {} : { refusal: this.reconnectRefusal }),
        },
      })
    );
    logger.info('STATE', 'reconnect_scheduled', {
      scheduledAt: Date.now(),
      attempt: this.reconnectAttempt + 1,
      delayMs: delay,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectAttempt += 1;
      // Each attempt reports its own outcome: only a refusal of this one
      // keeps the banner on the refusal's reason.
      this.reconnectRefusal = null;
      void this.connect().catch(() => {
        if (!this.state.socket && this.disconnectReason === null) {
          this.scheduleReconnect();
        }
      });
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => this.checkHeartbeat(), HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    clientPerformance.clearProbes();
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearJoinCompletionTimer(): void {
    if (this.joinCompletionTimer !== null) {
      clearTimeout(this.joinCompletionTimer);
      this.joinCompletionTimer = null;
    }
    this.joinCompletionPending = false;
  }

  private settleJoinWait(outcome: PlayerJoinOutcome): void {
    const wait = this.joinWait;
    delete this.joinWait;
    wait?.resolve(outcome);
  }

  /**
   * The join the player started (Enter Universe or Play here): it takes the
   * pilot over. It resolves `true` once the pilot is in its world, `'elsewhere'`
   * when another tab took the pilot first (the Play here banner says so),
   * the refusal when the server named one (the title says what to do), and
   * `false` for any other end.
   */
  joinAndWaitForWorld(): Promise<PlayerJoinOutcome> {
    return new Promise((resolve) => {
      this.joinWait = { resolve };
      this.initializeAsteroidSync(true);
      if (!this.joinCompletionPending) {
        this.settleJoinWait(false);
      }
    });
  }

  private armJoinCompletionTimer(): void {
    this.clearJoinCompletionTimer();
    const generation = ++this.joinGeneration;
    this.joinCompletionPending = true;
    this.joinAcknowledged = false;
    this.joinCompletionTimer = setTimeout(() => {
      if (!this.joinCompletionPending || generation !== this.joinGeneration) {
        return;
      }
      const socket = this.state.socket;
      if (socket !== null && socket === this.reconnectedSocket) {
        // A server can accept a connection and not finish its join, as one
        // still loading the world during a deploy does: this attempt failed,
        // so its socket retires and the run's backoff tries again. The key
        // reaches whatever pilot the server made meanwhile.
        logger.warn('NETWORK', 'A reconnect attempt did not complete its join; retrying', {
          attempt: this.reconnectAttempt,
        });
        this.clearJoinCompletionTimer();
        this.retireSocket(socket);
        return;
      }
      this.failJoinCompletion(
        new Error('Timed out waiting for the joined acknowledgment and authoritative state')
      );
    }, JOIN_COMPLETION_TIMEOUT_MS);
  }

  /** `refused` when the server answered the join, and why. */
  private failJoinCompletion(error: Error, force = false, refused?: RefusedJoin): void {
    if (!force && !this.joinCompletionPending) {
      return;
    }
    this.clearJoinCompletionTimer();
    // The title tells a pilot who asked for this join why it was refused; a
    // reconnect has nobody at the title, so its banner does.
    const told = refused !== undefined && this.joinWait !== undefined;
    this.settleJoinWait(refused ?? false);
    if (refused === undefined || refused.refusal === 'fault') {
      // Settle recovery before intentional teardown clears it. disconnect()
      // settles any pending join and leaves both methods idempotent when idle.
      clientPerformance.recoveryFailed();
      logger.error('NETWORK', 'Failed to complete server join', error);
      this.disconnect({ reason: 'join-failed' });
    } else {
      // The server is well and said no: a refused join and recovery, not failures.
      logger.warn('NETWORK', 'Server refused the join', { ...refused, error });
      clientPerformance.recoveryRefused();
      this.disconnect({ reason: 'join-failed', refusal: refused.refusal });
    }
    window.dispatchEvent(
      new CustomEvent('networkPermanentlyDisconnected', {
        detail:
          refused === undefined
            ? { reason: 'Join did not complete' }
            : { reason: 'Join refused', ...refused, told },
      })
    );
  }

  /**
   * Periodic liveness check. Pings the server (which replies with `pong`,
   * refreshing lastServerMessageAt) and, if nothing has been heard within the
   * stale timeout, tears the socket down locally so the disconnect surfaces in
   * the UI — even for half-open/zombie sockets the browser hasn't reported.
   */
  private checkHeartbeat(): void {
    const socket = this.state.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return;
    }

    const pingNow = performance.now();
    const probeId = clientPerformance.probe(pingNow);
    this.pingPayload.probeId = probeId;
    if (!this.sendPayload(this.pingPayload)) {
      return;
    }
    noteDebugPingSent(probeId, pingNow);

    if (isConnectionStale(this.lastServerMessageAt, Date.now())) {
      logger.warn('NETWORK', 'No server traffic within timeout; treating connection as lost', {
        msSinceLastMessage: Date.now() - this.lastServerMessageAt,
        timeoutMs: CONNECTION_STALE_TIMEOUT_MS,
      });
      this.stopHeartbeat();
      this.retireSocket(socket);
    }
  }

  // Player management
  setLocalPlayerName(name: string): void {
    logger.debug('NETWORK', 'Setting local player name');
    this.localPlayerName = name;
  }

  /**
   * Every guest key this page could know, for diagnostics to redact: the key
   * it flies under and the browser's stored key, which differ while another
   * release's tab has changed storage. Neither is ever logged; this is the
   * backstop for text that quotes one anyway.
   */
  guestKeySecrets(): string[] {
    return [this.guestKey, readStoredResumeToken()].filter(
      (key): key is string => key !== undefined
    );
  }

  getServerReleaseId(): string | undefined {
    return this.serverReleaseId;
  }

  /** The pilot's public id, which the server chooses; empty until `joined` names it. */
  getLocalPlayerId(): string {
    return this.localPlayerId;
  }

  private getLocalPlayerPosition(): { x: number; y: number } {
    const localPlayer = PlayerManager.getInstance().getLocalPlayer();
    if (localPlayer?.ship?.position) {
      return { x: localPlayer.ship.position.x, y: localPlayer.ship.position.y };
    }
    return { x: 0, y: 0 };
  }

  getAllPlayers(): Player[] {
    return this.playerListCache.allPlayers(this.allPlayers);
  }

  getRemotePlayers(): Player[] {
    return this.playerListCache.remotePlayers(this.allPlayers);
  }

  private rememberPlayer(id: string, player: Player): void {
    const previous = this.allPlayers.get(id);
    this.allPlayers.set(id, player);
    if (previous !== player) {
      this.playerListCache.invalidate();
    }
  }

  private forgetPlayer(id: string): void {
    if (this.allPlayers.delete(id)) {
      this.playerListCache.invalidate();
    }
  }

  updatePlayerState(state: Omit<PlayerUpdate, 'id'>): boolean {
    return this.sendPlayerState({ id: this.getLocalPlayerId(), ...state });
  }

  /** Whether the server moves the local hull on the step being flown (`PlayerMotionReconciliation`). */
  serverMovesHull(): boolean {
    return this.motionReconciliation.serverMovesHull();
  }

  // Send player state to server
  private sendPlayerState(playerState: PlayerUpdate): boolean {
    if (
      !this.state.isConnected ||
      !this.state.socket ||
      this.state.socket.readyState !== WebSocket.OPEN
    ) {
      return false;
    }

    if (!this.joinAcknowledged) {
      return false;
    }
    const ship = PlayerManager.getInstance().getLocalShip();
    if (!ship || ship.furnaceTransit) {
      return false;
    }
    const pose = this.motionReconciliation.buildPose(ship, this.rockMotion.takeBounces());
    if (pose) {
      Object.assign(playerState, pose);
    }
    if (!pose && this.serverMovesHull()) {
      return false;
    }
    this.updateEnvelope.data = playerState;
    const sent = this.sendPayload(this.updateEnvelope);
    if (sent && pose) {
      // Rocks near the hull are carried through this pose's contacts until a snapshot reads it.
      const local = PlayerManager.getInstance().getLocalPlayer();
      this.rockMotion.notePoseSent(
        pose.motionSequence,
        pose.motionTick,
        pose,
        local !== null && localHullRams(ship, local.serverSpawnProtectionTimer)
      );
    }
    return sent;
  }

  /** Fly the shot at once, and ask the server for it; a page with no server to ask just flies it. */
  private sendShootEvent(laser: Laser): void {
    const player = PlayerManager.getInstance().getLocalPlayer();
    const ship = player?.ship;
    if (!ship) {
      throw new Error('A shot was fired with no local ship to fire it');
    }
    const requestId = this.boltMotion.fire(laser, ship);
    if (
      !this.state.isConnected ||
      !this.state.socket ||
      this.state.socket.readyState !== WebSocket.OPEN ||
      !this.joinAcknowledged
    ) {
      return;
    }

    if (
      !this.localPlayerId ||
      player.id !== this.localPlayerId ||
      !ship.lasers.includes(laser) ||
      ship.exploding ||
      ship.health <= 0
    ) {
      return;
    }
    // The server judges the shot from the last pose, sent as its step was flown, so this one stands
    // behind it on the same socket. A pose sent again here would claim a step no hull flew.
    const message: Extract<ClientWireMessage, { type: 'shoot' }> = {
      type: 'shoot',
      id: this.localPlayerId,
      data: {
        laserStart: laser.position,
        laserDirection: laser.velocity,
        requestId,
      },
    };

    if (!this.sendPayload(message)) {
      this.boltMotion.acknowledge({ requestId, projectileId: null });
    }
  }

  /**
   * Send this page's join under its guest key (`guestKeyForJoin`): the key
   * this page already flies under, else the browser's stored key, else a new
   * one, stored first. `takeover` marks a join the player started (Enter
   * Universe, Play here, or a retry of one still waiting): it takes the pilot
   * over from any other tab. Every other join is an automatic reconnect, which
   * the server refuses as `elsewhere` when another tab holds the pilot.
   */
  private initializeAsteroidSync(takeover: boolean): void {
    if (
      !this.state.isConnected ||
      !this.state.socket ||
      this.state.socket.readyState !== WebSocket.OPEN
    ) {
      logger.warn('NETWORK', 'Cannot initialize asteroid sync - not connected');
      return;
    }

    logger.debug('NETWORK', 'Initializing asteroid sync');

    const localPlayer = PlayerManager.getInstance().getLocalPlayer();
    if (localPlayer) {
      const selectedKit = getSelectedShipKitId();
      if (localPlayer.ship.kitId !== selectedKit) {
        applyShipKitToShip(localPlayer.ship, selectedKit);
      }
    }

    // Get the player's current position
    const playerPosition = this.getLocalPlayerPosition();

    // A page that flew a pilot keeps its key and restores it to storage if
    // another release's tab changed it; a page that flew none reads storage.
    this.guestKey = guestKeyForJoin(this.guestKey, this.flownPilotId);
    const presented = this.legacyKeylessJoin ? undefined : this.guestKey;

    // First join the game. A current server chooses the pilot's id, and `id`
    // names this page. An older server takes a keyless join's `id` as the new
    // pilot's id and refuses one already taken, so each keyless join sends a
    // fresh random id, as that server's own client minted one per join.
    const joinMessage: Extract<ClientWireMessage, { type: 'join' }> = {
      type: 'join',
      id: presented === undefined ? createPageSessionId() : this.pageSessionId,
      data: {
        name: this.localPlayerName,
        position: playerPosition,
        kitId: localPlayer?.ship.kitId ?? getSelectedShipKitId(),
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: ASTEROID_INTERACTIONS_CAPABILITY,
        explorationVersion: 1,
        cooperativeVersion: 1,
        worldRemains: 1,

        clientReleaseId: getClientReleaseId(),
        ...(presented === undefined ? {} : { resumeToken: presented }),
        pageSession: this.pageSessionId,
        ...(takeover ? { takeover: true as const } : {}),
        ...(localPlayer?.ship.movementLocked === true ? { overlayHold: true as const } : {}),
      },
    };

    logger.debug('NETWORK', 'Sending join message', {
      takeover,
      keyless: presented === undefined,
      clientReleaseId: getClientReleaseId(),
      ...readStoredResumeProvenance(),
    });
    this.motionReconciliation.awaitAuthoritativePose();
    for (const player of this.allPlayers.values()) {
      player.resetMotionPresentation();
    }
    this.armJoinCompletionTimer();
    this.pendingJoin = {
      socket: this.state.socket,
      generation: this.joinGeneration,
      presented,
      takeover,
    };
    if (!this.sendPayload(joinMessage)) {
      this.failJoinCompletion(new Error('Failed to send join message'), true);
    }
  }

  sendMessage(message: ClientGameplayMessage): boolean {
    if (!this.joinAcknowledged) {
      return false;
    }
    if (!this.sendPayload(message)) {
      return false;
    }

    return true;
  }

  /**
   * Send a command that uses or changes the ship's tool, numbered so the server's rows can name it.
   * One that changes it, or lets cargo go, `letsLineGo`: the ship has dropped them already.
   */
  sendTool(build: (toolSequence: number) => ClientToolMessage, letsLineGo = false): boolean {
    const toolSequence = this.tools.nextSequence();
    const sent = this.sendMessage(build(toolSequence));
    if (sent) {
      this.tools.noteSent(toolSequence, letsLineGo);
    }
    return sent;
  }

  private handleServerMessage(message: ServerMessageEnvelope): void {
    const data = 'data' in message ? message.data : undefined;
    switch (message.type) {
      case 'pong': {
        const now = performance.now();
        clientPerformance.pong(message.probeId, now);
        noteDebugPong(message.probeId, now);
        return;
      }
      case 'playerShotFired': {
        if (
          data === null ||
          typeof data !== 'object' ||
          !('ownerId' in data) ||
          typeof data.ownerId !== 'string' ||
          !('position' in data) ||
          !isFinitePosition(data.position)
        ) {
          break;
        }
        const own = data.ownerId === PlayerManager.getInstance().getLocalPlayer()?.id;
        const charged = 'charged' in data && data.charged === true;
        // The pilot's own plain shots already sounded on the trigger; a
        // charged release is heard when the server fires it. Anyone else's
        // gun sits a layer back.
        if (!own || charged) {
          playCue(own ? 'shot' : 'wing-shot', {
            at: data.position,
            kit: this.allPlayers.get(data.ownerId)?.ship.kitId ?? 'scout',
          });
          if (charged) {
            playLocalHaptic(data.ownerId === this.getLocalPlayerId(), 'shot');
          }
        }
        break;
      }
      case 'shotAcknowledged':
        if (
          data !== null &&
          typeof data === 'object' &&
          'requestId' in data &&
          typeof data.requestId === 'string' &&
          'projectileId' in data &&
          (data.projectileId === null ||
            (typeof data.projectileId === 'string' && data.projectileId.length > 0))
        ) {
          this.boltMotion.acknowledge({
            requestId: data.requestId,
            projectileId: data.projectileId,
          });
        }
        break;
      case 'sessionExpired': {
        // Only an older server sends this, for a key it did not make. It
        // answers this socket's pending keyed join: join again without a key,
        // and keep the key that server makes. A stray one is ignored.
        const pending = this.unansweredJoin();
        if (pending === undefined || pending.presented === undefined) {
          logger.warn('NETWORK', 'Ignored a session expiry without a pending keyed join');
          break;
        }
        logger.warn('NETWORK', 'An older server does not know this guest key; joining without it');
        // That server makes a new pilot, so nothing of the old one's world stays.
        setSpiderField(undefined);
        setWorldCampaign();
        setRolyPolys();
        setContourBridges();
        setBeltRecovery();
        const localPlayer = PlayerManager.getInstance().getLocalPlayer();
        if (localPlayer?.id != null && localPlayer.id !== '') {
          this.forgetPlayer(localPlayer.id);
        }
        if (this.localPlayerId) {
          this.forgetPlayer(this.localPlayerId);
        }
        this.localPlayerId = '';
        setClientLogContext({ connectionId: this.connectionId });
        this.motionReconciliation.reset();
        this.legacyKeylessJoin = true;
        this.joinAcknowledged = false;
        this.currentProtocolReady = false;
        this.chargedWeapons = false;
        this.initializeAsteroidSync(pending.takeover);
        break;
      }
      case 'resumeRefused':
        this.handleResumeRefused(data);
        break;
      case 'joined':
        this.handleJoined(data);
        break;
      case 'playerLeft':
        this.handlePlayerLeft(data as PlayerLeave);
        break;
      case 'asteroidCreateBatch':
        this.handleAsteroidCreateBatch(data as { asteroids: AsteroidData[] });
        break;
      case 'asteroidDestroy':
        this.handleAsteroidDestroyed(data as AsteroidDestroyEvent);
        break;
      case 'asteroidHit':
        this.handleAsteroidHit(data as AsteroidHitEvent);
        break;
      case 'surgeRing':
        this.handleSurgeRing(data);
        break;
      case 'impacts':
        this.handleImpacts(data);
        break;
      case 'towEvent':
        this.handleTowEvent(data);
        break;
      case 'satellitePickupCollected':
        this.handleSatellitePickupCollected(data as SatellitePickupCollected);
        break;
      case 'playerDamaged':
        this.handlePlayerDamaged(
          data as {
            targetPlayerId: string;
            attackerId: string;
            damage: number;
            remainingHealth: number;
            isDestroyed: boolean;
          }
        );
        break;
      case 'lootExploded':
        this.handleLootExploded(
          data as { lootId: string; position: Position; radius: number; shooterId: string }
        );
        break;
      case 'lootCollected':
        this.handleLootCollected(data);
        break;
      case 'tapEjected':
        this.handleTapEjected(data);
        break;
      case 'furnaceBuildResult':
        if (typeof data === 'string') {
          GameStateManager.getInstance().setNotice(data);
        }
        break;
      case 'furnaceTravelResult':
        window.dispatchEvent(new CustomEvent('furnaceTravelResult', { detail: data }));
        break;
      case 'townStoreResult':
        window.dispatchEvent(new CustomEvent('townStoreResult', { detail: data }));
        break;
      case 'loadoutResult':
        // Every world after this one shows the ship as it was answered.
        this.refitUnanswered = false;
        window.dispatchEvent(new CustomEvent('loadoutResult', { detail: data }));
        break;
      case 'furnaceDelivery':
        this.handleFurnaceDelivery(data as FurnaceDelivery);
        break;
      case 'abilityUsed':
        this.handleAbilityUsed(data as AbilityUsedEvent);
        break;
      case 'error':
        if (this.joinCompletionPending && !this.joinAcknowledged) {
          const messageText = typeof data === 'string' ? data : 'Server rejected the join request';
          // Every refusal is named; an answer without a known name is a server fault.
          const refusal = isJoinRefusal(message.refusal) ? message.refusal : 'fault';
          // Saved rows share this page's key: no retry or join can load it.
          // The page lets go of the key, so once the player clears this
          // site's data the next join makes a new one instead of writing
          // this one back.
          if (refusal === 'saved-pilot') {
            this.guestKey = undefined;
            this.flownPilotId = undefined;
          }
          this.failJoinCompletion(new Error(messageText), false, { refusal });
          break;
        }
        // Post-join command errors are expected to be reported without
        // tearing down an otherwise healthy gameplay session.
        logger.warn('NETWORK', 'Server error', { error: data });
        break;
      default:
        logger.debug('NETWORK', 'Unhandled server message type', { type: message.type });
    }
  }

  /**
   * The server could not resume the pilot by this join; the key stays valid.
   * `elsewhere` (another tab holds the pilot) ends play with Play here, since
   * retrying would only be refused again. Otherwise an automatic reconnect
   * counts it as a failed attempt and retries with backoff, and a join
   * started from the menu ends, so the next Enter Universe resumes the same
   * pilot. A reason the protocol does not name fails the pending join closed
   * instead of guessing what the server kept; a refusal for no current
   * pending join (another socket, an older join, or none) answers nothing
   * here, so it is logged and a healthy session carries on.
   */
  private handleResumeRefused(data: unknown): void {
    const refused = readResumeRefused(data);
    const pending = this.unansweredJoin();
    if (pending === undefined) {
      if (refused) {
        logger.warn('NETWORK', 'Ignored a resume refusal without a pending resume', {
          refusal: refused.reason,
        });
      } else {
        logger.error(
          'NETWORK',
          'Ignored an unknown resume refusal without a pending resume',
          new Error('Server sent an unknown resume refusal')
        );
      }
      return;
    }
    if (!refused) {
      this.failCurrentProtocol(new Error('Server sent an unknown resume refusal'));
      return;
    }
    if (!isRetryableResumeRefusal(refused.reason)) {
      this.endPlayingElsewhere();
      return;
    }
    if (this.reconnectedSocket === pending.socket) {
      // An automatic reconnect keeps play: this attempt failed, so the
      // backoff continues from it with the credential kept, and the banner
      // says why until a later attempt resumes the pilot.
      logger.warn('NETWORK', 'Server refused the reconnect for now; retrying', {
        refusal: refused.reason,
        attempt: this.reconnectAttempt,
      });
      this.reconnectRefusal = refused.reason;
      this.retireSocket(pending.socket);
      return;
    }
    this.failJoinCompletion(new Error('Server refused the resume for now'), false, {
      refusal: refused.reason,
      pilotSaved: true,
    });
  }

  /**
   * A join on a reconnected socket completed: the run is over, so its
   * backoff starts afresh and the reconnect is announced. A socket that
   * drops before this keeps the run's attempt count, so the run can end.
   */
  private completeReconnect(): void {
    if (this.reconnectedSocket === null || this.reconnectedSocket !== this.state.socket) {
      return;
    }
    this.reconnectedSocket = null;
    this.reconnectAttempt = 0;
    logger.info('NETWORK', 'Reconnected to server; the pilot rejoined the live field');
    window.dispatchEvent(new CustomEvent('networkReconnected'));
  }

  /** This socket's current join, if the server has not answered it yet. */
  private unansweredJoin(): ConnectionManager['pendingJoin'] {
    const pending = this.pendingJoin;
    return pending !== undefined &&
      pending.socket === this.state.socket &&
      pending.generation === this.joinGeneration &&
      this.joinCompletionPending &&
      !this.joinAcknowledged
      ? pending
      : undefined;
  }

  private resetSnapshotSession(): void {
    this.pendingJoin = undefined;
    this.joinGeneration++;
    resetAtlasState();
    resetResourceMusic();
    stopSatelliteOrbit();
    this.playedLootCollectionIds.clear();
    this.playedTapEjectionIds.clear();
    this.playedLootExplosionIds.clear();
    this.playedSurgeRingIds.clear();
    clearSurgeRings();
    setSpiderField(undefined);
    setRolyPolys();
    setContourBridges();
    this.settlementLevelHeard = null;
    setBeltRecovery();
    this.boltMotion.clear();
    this.clearJoinCompletionTimer();
    this.joinAcknowledged = false;
    this.snapshotDecoder.reset();
    clientPerformance.resetSnapshotWitness();
    this.currentProtocolReady = false;
    this.chargedWeapons = false;
    this.snapshotResyncPending = false;
    this.lastAcceptedSnapshotSequence = 0;
    delete this.serverReleaseId;
    resetDebugHudSession();
  }

  private failCurrentProtocol(error: Error): void {
    this.clearJoinCompletionTimer();
    clientPerformance.recoveryFailed();
    logger.error('NETWORK', 'Current multiplayer protocol is required', error);
    this.disconnect({ reason: 'join-failed' });
    window.dispatchEvent(
      new CustomEvent('networkPermanentlyDisconnected', {
        detail: { reason: 'Current multiplayer protocol is required' },
      })
    );
  }

  private requestSnapshotResync(
    error: unknown,
    metadata?: SnapshotMetadata,
    receivedAt = Date.now()
  ): void {
    clientPerformance.count('messageFailures');
    logger.error(
      'STATE',
      'snapshot_rejected',
      error instanceof Error ? error : new Error('Unknown snapshot error'),
      {
        receivedAt,
        lastAcceptedSequence: this.lastAcceptedSnapshotSequence,
        expectedSequence: this.lastAcceptedSnapshotSequence + 1,
        ...(metadata
          ? {
              receivedSequence: metadata.sequence,
              receivedKind: metadata.kind,
              ...(metadata.baseline !== undefined ? { receivedBaseline: metadata.baseline } : {}),
              ...(metadata.tick !== undefined ? { receivedTick: metadata.tick } : {}),
            }
          : {}),
        ...(this.serverReleaseId != null && this.serverReleaseId !== ''
          ? { serverReleaseId: this.serverReleaseId }
          : {}),
      }
    );
    if (!this.currentProtocolReady) {
      this.failCurrentProtocol(new Error('Snapshot arrived before the current protocol join ack'));
      return;
    }
    if (!this.snapshotResyncPending) {
      this.sendSnapshotResync();
    }
  }

  sendSnapshotResync(options?: { atlas: 'reset' }): boolean {
    if (!this.currentProtocolReady || (this.snapshotResyncPending && !options)) {
      return false;
    }
    // A rejected world queued before same-socket rejoin must be able to
    // request recovery while the new join keeps gameplay commands gated.
    const sent = this.sendPayload({ type: 'snapshotResync', data: options ?? {} });
    if (sent) {
      if (options) {
        this.snapshotDecoder.resetAtlas();
        resetAtlasState();
      }
      this.snapshotResyncPending = true;
      clientPerformance.count('resyncs');
    }
    return sent;
  }

  private handleSnapshot(
    state: ServerGameSnapshot,
    metadata: SnapshotMetadata,
    receivedAt: number,
    atlasSyncing: boolean
  ): void {
    const appliedSocket = this.state.socket;
    try {
      this.snapshotResyncPending = false;
      if (this.lastAcceptedSnapshotSequence === 0) {
        withoutWorldAudio(() => this.applyReceivedSnapshot(state));
      } else {
        this.applyReceivedSnapshot(state);
      }
      setAtlasSyncing(atlasSyncing);
      this.lastAcceptedSnapshotSequence = metadata.sequence;
      // TCP acceptance cannot prove the world was applied. Release the server's
      // bounded pipeline only after all snapshot consumers completed above.
      if (appliedSocket && this.state.socket === appliedSocket && this.currentProtocolReady) {
        // Ordered old-session worlds can arrive while this socket's rejoin is
        // awaiting joined. Their receipts must drain preserved transport debt
        // even while gameplay commands remain gated by joinAcknowledged.
        this.sendPayload({ type: 'snapshotAck', data: { sequence: metadata.sequence } });
      }
      noteDebugSnapshot(metadata.sequence, performance.now());
      clientPerformance.snapshotApplied({
        ownerId: this.getLocalPlayerId(),
        sequence: metadata.sequence,
        kind: metadata.kind,
        gameTime: state.gameTime,
        serverTime: state.serverTime,
      });
    } catch (error) {
      this.requestSnapshotResync(error, metadata, receivedAt);
    }
  }

  private applyReceivedSnapshot(data: ServerGameSnapshot): void {
    const localBefore = PlayerManager.getInstance().getLocalPlayer();
    const wasDead = Boolean(
      localBefore && (localBefore.ship.health <= 0 || localBefore.ship.exploding)
    );
    const applyStarted = clientPerformance.enabled ? performance.now() : 0;
    this.handleSnapshotState(data);
    const localStateApplied =
      (clientPerformance.enabled || this.joinCompletionPending) &&
      Boolean(
        this.localPlayerId &&
          PlayerManager.getInstance().getLocalPlayer() &&
          data.entities?.some((entity) => entity.id === this.localPlayerId)
      );
    if (clientPerformance.enabled) {
      clientPerformance.record('applyMs', performance.now() - applyStarted);
      if (localStateApplied) {
        clientPerformance.stateApplied();
      }
    }
    // The refit a join asks for is part of it: the pilot enters in the ship they fly.
    if (
      this.joinCompletionPending &&
      this.joinAcknowledged &&
      localStateApplied &&
      !this.refitUnanswered
    ) {
      this.clearJoinCompletionTimer();
      this.settleJoinWait(true);
      this.completeReconnect();
      if (this.pilotReplaced) {
        this.pilotReplaced = false;
        window.dispatchEvent(new CustomEvent('networkPilotReplaced'));
      }
    }
    if (!wasDead) {
      return;
    }
    const localAfter = PlayerManager.getInstance().getLocalPlayer();
    if (localAfter && localAfter.ship.health > 0 && !localAfter.ship.exploding) {
      logger.info('STATE', 'player_respawned', {
        receivedAt: Date.now(),
        gameTime: data.gameTime,
        state: captureClientPlayerState(localAfter),
        ...(this.serverReleaseId != null && this.serverReleaseId !== ''
          ? { serverReleaseId: this.serverReleaseId }
          : {}),
      });
    }
  }

  private handleAbilityUsed(data: AbilityUsedEvent): void {
    if (!data.id) {
      return;
    }
    const localPlayer = PlayerManager.getInstance().getLocalPlayer();
    const entity =
      this.allPlayers.get(data.id) ?? (localPlayer?.id === data.id ? localPlayer : undefined);
    if (!entity) {
      return;
    }
    const abilityId = data.abilityId;
    const isHarpoonRelease =
      abilityId === 'harpoon' &&
      data.harpoonTargetId === null &&
      data.utilityFlight?.phase !== 'outbound';
    const isLocalAbility =
      data.id === localPlayer?.id || data.id === this.getLocalPlayerId() || entity.type === 'local';
    if (!isHarpoonRelease) {
      // Tow cues follow authoritative state transitions in Player, shared by
      // ability events and snapshots. Other tools keep their activation cue.
      if (abilityId !== 'harpoon' || !isTowCableUtility(entity.ship)) {
        playCue(abilityId === 'harpoon' ? 'tow-launch' : 'scan', { at: entity.ship.position });
      }
      playLocalHaptic(isLocalAbility, 'ability');
    }
    if (
      isHarpoonRelease &&
      // The pilot's own release sounded when they pressed.
      !(isLocalAbility && this.tools.lineIsLetGo) &&
      !isTowCableUtility(entity.ship) &&
      (entity.ship.harpoonTargetId == null || entity.ship.harpoonTargetId === '')
    ) {
      playCue('tow-release', { at: entity.ship.position });
    }
    if (
      abilityId === 'harpoon' &&
      isHarpoonRelease &&
      isFinitePosition(data.boostIgnitionPosition)
    ) {
      playCue('boost', { at: data.boostIgnitionPosition });
      playLocalHaptic(isLocalAbility, 'asteroidIgnition');
    }
    // The local ship's timers and line come from its rows alone: a row names the command it
    // answers, and this report does not.
    if (!isLocalAbility) {
      entity.updateFromServer({
        ...(data.utilityFlight !== undefined ? { utilityFlight: data.utilityFlight } : {}),
        ...(data.abilityActiveFrames !== undefined
          ? { abilityActiveFrames: data.abilityActiveFrames }
          : {}),
        ...(data.harpoonTargetId !== undefined ? { harpoonTargetId: data.harpoonTargetId } : {}),
        ...(data.harpoonLatchPos !== undefined ? { harpoonLatchPos: data.harpoonLatchPos } : {}),
      });
    }
  }

  /**
   * The server has restarted and counts its ticks from zero again: drop all this page still holds in
   * the old ones. The rest that is kept in ticks (the bolts, the crew's drawn paths, the tools'
   * recharge, where the hull was last placed) goes with every socket.
   */
  private startNewTimeline(): void {
    this.rockMotion.clear();
    resetMeteorClock();
  }

  private handleSnapshotState(data: ServerGameSnapshot): void {
    if (this.netClock.startsNewTimeline(data.gameTime)) {
      this.startNewTimeline();
    }
    setWorldCampaign(data.cooperativeActive, data.campaign, data.gameTime);
    setSpiderField(data.spiderField);
    setRolyPolys(data.rolyPolys);
    setContourBridges(data.contourBridges);
    setBeltRecovery(data.beltRecovery);
    applyTerrainSeed(data.terrainSeed);
    setWorldMapAssets(data.mapAssets);
    if (this.settlementLevelHeard !== null && data.settlement.level > this.settlementLevelHeard) {
      playSettlementMilestone();
    }
    this.settlementLevelHeard = data.settlement.level;
    setSettlement(data.settlement);
    worldFurnaces.replaceLit(data.civicModules);
    setWorldExploration(data.exploration);

    this.netClock.noteSnapshot(
      data.gameTime,
      data.entities?.find((entity) => entity.id === this.localPlayerId)?.playerMotion?.ack
    );
    const timing: SnapshotTiming = {
      tick: data.gameTime,
      renderTick: this.netClock.interpolationTick(),
    };

    // Update local game state from server using unified entity system
    if (data.entities != null) {
      const localPlayer = PlayerManager.getInstance().getLocalPlayer();
      fillSnapshotEntityIds(data.entities, this.snapshotEntityIds);

      // Update entities in place so remotes stay attached across snapshots.
      for (const entityData of data.entities) {
        const isLocalPlayer = entityData.id === this.localPlayerId;
        if (entityData.id === this.flownPilotId) {
          const saved = entityData.unsaved !== true;
          if (saved && !this.flownPilotSaved) {
            // Saved since its joined: this server's release first saved it.
            storeFirstSavedRelease(this.serverReleaseId);
          }
          this.flownPilotSaved = saved;
        }

        let entity = this.allPlayers.get(entityData.id);

        if (!entity) {
          if (isLocalPlayer) {
            // Adopt the game-loop's local player as the single source of truth
            // for the local ship, so server-authoritative state (health, score,
            // cargo, respawn) flows into the same object the game loop renders,
            // collides, and attributes damage with. Align its id to the
            // server-assigned id.
            if (localPlayer) {
              const previousId = localPlayer.id;
              localPlayer.id = entityData.id;
              if (this.localPlayerName) {
                localPlayer.name = this.localPlayerName;
              }
              entity = localPlayer;
              if (previousId && previousId !== entityData.id) {
                this.forgetPlayer(previousId);
              }
            }
          }

          entity ??= createPlayer({
            combatNetwork: this.combatNetwork,
            id: entityData.id,
            name: entityData.name,
            type: 'remote',
            color: entityData.color,
            ...(entityData.kitId !== undefined ? { kitId: entityData.kitId } : {}),
            position: entityData.position,
          });

          this.rememberPlayer(entityData.id, entity);
        } else if (isLocalPlayer && localPlayer && entity !== localPlayer) {
          this.allPlayers.delete(entityData.id);
          const previousId = localPlayer.id;
          localPlayer.id = entityData.id;
          if (this.localPlayerName) {
            localPlayer.name = this.localPlayerName;
          }
          entity = localPlayer;
          this.rememberPlayer(entityData.id, entity);
          if (previousId && previousId !== entityData.id) {
            this.forgetPlayer(previousId);
          }
        }

        // Apply the parsed entity directly — no per-tick snapshot wrapper.
        // Kit / ability / mass stay on the row.
        entityData.spawnProtectionTimer ??= 0;
        entityData.weaponChargeFrames ??= 0;
        entityData.navigationAssistFrames ??= 0;
        entityData.contourDraftFrames ??= 0;
        if (entityData.playerMotion !== undefined) {
          entity.ship.playerMotion = entityData.playerMotion;
        } else {
          delete entity.ship.playerMotion;
        }
        entity.name = entityData.name;
        const loadout = entityData.loadout ?? STOCK_LOADOUT;
        if (!sameLoadout(entity.ship.loadout, loadout)) {
          entity.ship.loadout = loadout;
          entity.ship.shotCooldown = loadoutShotCooldown(entity.ship);
          if (entity.type === 'local') {
            window.dispatchEvent(new CustomEvent('loadoutChanged'));
          }
        }
        if (entityData.botRole) {
          entity.botRole = entityData.botRole;
        } else {
          delete entity.botRole;
        }
        if (entity.type !== 'local') {
          entityData.kitId ??= DEFAULT_SHIP_KIT_ID;
        }
        if (entity.type === 'local') {
          this.tools.reconcile(
            entityData,
            entity.ship,
            data.gameTime,
            Math.round(this.netClock.predictionTick())
          );
        }

        entity.ship.furnaceClockOffsetMs = data.serverTime - Date.now();
        const placedX = entity.ship.position.x;
        const placedY = entity.ship.position.y;
        entity.updateFromServer(entityData, timing);
        if (isLocalPlayer) {
          // The row only places the local hull itself on a respawn or a
          // furnace ride: a teleport, shown at once and never measured as a snap.
          if (
            Math.abs(entity.ship.position.x - placedX) +
              Math.abs(entity.ship.position.y - placedY) >
            0
          ) {
            this.localCorrection.clear();
            this.motionDiagnostics.noteTeleport();
          }
          this.motionReconciliation.rebase(entityData, entity.ship, data.gameTime, Date.now());
          entity.ship.serverOwnsMotion = this.serverMovesHull();
        }

        if (isLocalPlayer && entity.type === 'local') {
          // Snapshots echo older input. Reconcile every live control source after
          // authority and prediction, including death and respawn in either protocol.
          reconcilePlayerInput(entity);
        }
      }

      if (pruneStaleRemotePlayers(this.allPlayers, this.snapshotEntityIds) > 0) {
        this.playerListCache.invalidate();
      }
    }

    // Apply the authoritative field: create unseen roids, then keep pose in sync
    // so late joiners and every client share the same moving asteroids.
    this.applyAuthoritativeAsteroids(data.asteroids, data.gameTime, true);

    LootField.getInstance().applySnapshot(data.loot);
    SatellitePickupManager.getInstance().syncFromServer(data.satellitePickups);
    syncSatelliteOrbit(
      data.satellitePickups.find(
        (pickup) => pickup.ownerId === this.localPlayerId && pickup.state === 'orbiting'
      )
    );
    this.boltMotion.receive(data.playerProjectiles, data.gameTime, this.localPlayerId);
  }

  private handleLootExploded(data: {
    lootId: string;
    position: Position;
    radius: number;
    shooterId: string;
  }): void {
    if (
      !data.lootId ||
      !isFinitePosition(data.position) ||
      !Number.isFinite(data.radius) ||
      !rememberOnce(this.playedLootExplosionIds, data.lootId)
    ) {
      return;
    }

    LootField.getInstance().explode(data.lootId, data.position, data.radius);
    playCue('loot-break', { at: data.position });
  }

  private handleTapEjected(data: unknown): void {
    if (
      typeof data !== 'object' ||
      data === null ||
      Array.isArray(data) ||
      !('lootId' in data) ||
      typeof data.lootId !== 'string' ||
      !data.lootId ||
      !('position' in data) ||
      !isFinitePosition(data.position)
    ) {
      return;
    }
    if (!rememberOnce(this.playedTapEjectionIds, data.lootId)) {
      return;
    }

    playTapEjection(data.position);
  }

  private handleLootCollected(data: unknown): void {
    if (!isLootCollectedEvent(data)) {
      return;
    }
    const isLocal = data.collectorId === this.getLocalPlayerId();
    const collectionId = data.eventId
      ? `event:${data.eventId}`
      : `legacy:${data.lootId}:${data.collectorId}`;
    if (!rememberOnce(this.playedLootCollectionIds, collectionId)) {
      return;
    }

    playLootPickup(data.position);
    playLocalHaptic(isLocal, 'pickup');
  }

  private handleFurnaceDelivery(data: FurnaceDelivery): void {
    if (!data?.furnaceId || !isFinitePosition(data.position)) {
      return;
    }
    window.dispatchEvent(new CustomEvent('furnaceDelivery', { detail: data }));
  }

  private applyAuthoritativeAsteroids(
    asteroids: AsteroidData[],
    tick: number,
    complete = false
  ): void {
    if (complete) {
      setHoldEmptyHarpoonField(false);
    }
    applyAsteroidFieldPartition(
      partitionAsteroidSnapshot(asteroids, readAsteroidBelt(), this.asteroidScratch, complete),
      tick
    );
  }

  private handleJoined(value: unknown): void {
    const pending = this.pendingJoin;
    if (
      !pending ||
      pending.socket !== this.state.socket ||
      pending.generation !== this.joinGeneration ||
      !this.joinCompletionPending
    ) {
      return;
    }
    const joined = readJoined(value);
    this.pendingJoin = undefined;
    if (joined.kind === 'invalid') {
      this.failCurrentProtocol(new Error('Joined acknowledgment is invalid for the pending join'));
      return;
    }
    // A current server answers with the key the join presented. An older one
    // made a key for a keyless join or rotated it on a saved resume; only
    // that key reaches the pilot there, so the browser keeps it, even from a
    // server too old for the shared atlas: after a roll-forward it is still
    // the key that reaches the pilot.
    const issued = joined.kind === 'supported' ? joined.data.resumeToken : joined.resumeToken;
    if (issued !== pending.presented) {
      adoptGuestKey(issued, joined.kind === 'supported' ? joined.data.id : joined.id);
    }
    this.guestKey = issued;
    if (joined.kind === 'unsupported-exploration') {
      this.failCurrentProtocol(new Error('Server update required for the shared atlas protocol'));
      return;
    }
    const data = joined.data;
    this.legacyKeylessJoin = false;
    // The page flew another pilot and the server could not find it: a lost
    // key, a reset world, or an older server during deploy skew made a new one.
    // A pilot the server never saved was forgotten after it left, and a new
    // one under the same key lost nothing.
    const replaced =
      this.flownPilotId !== undefined && this.flownPilotId !== data.id && this.flownPilotSaved;
    this.pilotReplaced ||= replaced;
    if (replaced) {
      logger.error(
        'NETWORK',
        'pilot_replaced',
        new Error(`Joined pilot ${data.id} replaced ${this.flownPilotId ?? ''}`)
      );
    }
    // The server says at once whether this pilot is saved, so a socket that
    // drops before any world still knows; an older server saves every pilot.
    this.flownPilotSaved = data.unsaved !== true;
    this.flownPilotId = data.id;
    storeResumeIdentity(data.name, {
      // An unsaved pilot has no saved credential, so no release saved its key.
      ...(data.unsaved === true
        ? {}
        : releaseField('credentialReleaseId', data.credentialReleaseId ?? data.serverReleaseId)),
      ...releaseField('scoreReleaseId', data.scoreReleaseId),
      ...releaseField('clientReleaseId', getClientReleaseId()),
    });
    this.boltMotion.clear();
    this.snapshotDecoder.reset();
    resetAtlasState();
    clientPerformance.resetSnapshotWitness();
    this.snapshotResyncPending = false;
    // A restored pilot keeps its ID but starts a new motion epoch. The joined
    // acknowledgment is the boundary after which old movement counters expire.
    this.motionReconciliation.reset();
    this.motionReconciliation.awaitAuthoritativePose();
    this.tools.reset();
    this.netClock.resync();
    this.joinAcknowledged = true;
    this.reconnectRefusal = null;
    this.chargedWeapons = data.chargedWeapons === 1;
    this.currentProtocolReady = true;
    if (data.serverReleaseId != null && data.serverReleaseId !== '') {
      this.serverReleaseId = data.serverReleaseId;
    } else {
      delete this.serverReleaseId;
    }
    this.lastDamageStateLogAt = 0;
    setClientLogContext({ playerId: data.id, connectionId: this.connectionId });
    publishPlayerIdentity(data.id);
    logger.info('STATE', 'player_joined', {
      joinedAt: Date.now(),
      playerId: data.id,
      snapshotVersion: SNAPSHOT_VERSION,
      ...(data.unsaved === true ? { unsaved: true } : {}),
      ...(data.serverReleaseId != null && data.serverReleaseId !== ''
        ? { serverReleaseId: data.serverReleaseId }
        : {}),
      ...(data.credentialReleaseId != null && data.credentialReleaseId !== ''
        ? { credentialReleaseId: data.credentialReleaseId }
        : {}),
      ...(data.credentialIssuedAt !== undefined
        ? { credentialIssuedAt: data.credentialIssuedAt }
        : {}),
      ...(data.scoreReleaseId != null && data.scoreReleaseId !== ''
        ? { scoreReleaseId: data.scoreReleaseId }
        : {}),
      ...(data.scoreUpdatedAt !== undefined ? { scoreUpdatedAt: data.scoreUpdatedAt } : {}),
    });

    const keepField = readAsteroidBelt().length > 0;
    if (!keepField) {
      LootField.getInstance().clear();
      SatellitePickupManager.getInstance().clear();
    }
    // Keep the warm belt until the first authoritative snapshot replaces it.

    applyTerrainSeed(data.terrainSeed);

    // Store the local player ID from server response
    const localPlayer = PlayerManager.getInstance().getLocalPlayer();
    if (localPlayer) {
      localPlayer.resetCombatLifecycle();
      if (data.position != null) {
        // A join places the hull where the server holds it: a teleport.
        this.localCorrection.clear();
        this.motionDiagnostics.noteTeleport();
        localPlayer.ship.position.x = data.position.x;
        localPlayer.ship.position.y = data.position.y;
      }
      if (data.name) {
        localPlayer.name = data.name;
        this.localPlayerName = data.name;
      }
    }
    if (data.id) {
      if (localPlayer?.id != null && localPlayer?.id !== '' && localPlayer.id !== data.id) {
        this.forgetPlayer(localPlayer.id);
      }
      this.localPlayerId = data.id;
      if (localPlayer) {
        localPlayer.id = data.id;
      }
    }
    if (localPlayer) {
      const authoritativeKit = data.kitId ?? getSelectedShipKitId();
      if (localPlayer.ship.kitId !== authoritativeKit) {
        applyShipKitToShip(localPlayer.ship, authoritativeKit);
      }
      if (localPlayer.ship.kitId === 'hauler') {
        const utility = 'tow_cable';
        localPlayer.ship.haulerUtility = utility;
        this.sendTool((toolSequence) => ({
          type: 'setHaulerUtility',
          id: localPlayer.id,
          data: { utilityId: utility, toolSequence },
        }));
      }
      if (localPlayer.ship.kitId === 'scout') {
        const utility = 'mineral_scan';
        setScoutUtilityOnHost(localPlayer.ship, utility);
        this.sendTool((toolSequence) => ({
          type: 'setScoutUtility',
          id: localPlayer.id,
          data: { utilityId: utility, toolSequence },
        }));
      }
      // A pilot who comes back with a recharge running reads it from the first world they hear.
      this.tools.adoptNextRow();
      // The title hangar's refit flies with the pilot inside the launch window.
      const refit = getPreferredLoadout();
      this.refitUnanswered = refit !== null;
      if (refit) {
        this.sendMessage({ type: 'setLoadout', id: localPlayer.id, data: { loadout: refit } });
      }
    }
  }

  private handlePlayerLeft(data: PlayerLeave): void {
    logger.info('NETWORK', 'Player left', data as unknown as Record<string, unknown>);
    if (data.id) {
      this.forgetPlayer(data.id);
    }
  }

  private handleAsteroidCreateBatch(data: { asteroids?: unknown }): void {
    if (!Array.isArray(data.asteroids)) {
      return;
    }
    const valid: AsteroidData[] = [];
    for (const row of data.asteroids) {
      if (isAsteroidDto(row)) {
        valid.push(row);
      } else {
        logger.error('NETWORK', 'Rejected invalid asteroid create row', undefined, {
          asteroidId:
            row && typeof row === 'object' && typeof row.id === 'string' ? row.id : '<unknown>',
        });
      }
    }
    // A create batch is current with the newest snapshot this socket applied.
    this.applyAuthoritativeAsteroids(valid, this.netClock.newestSnapshotTick());
  }

  private handleAsteroidDestroyed(data: AsteroidDestroyEvent): void {
    const debris = isBreakDebris(data.debris) ? data.debris : undefined;
    if (data.debris !== undefined && !debris) {
      // The rock still broke: only its dust and sparks are lost with the report.
      logger.error('NETWORK', 'Rejected invalid break debris', undefined, {
        asteroidId: data.asteroidId,
      });
    }
    notifyAsteroidDestroyed({
      asteroidId: data.asteroidId,
      ...(data.origin !== undefined ? { origin: data.origin } : {}),
      ...(debris ? { debris } : {}),
      ...(data.consumedBy === 'furnace' ? { consumedBy: 'furnace' as const } : {}),
      ...(data.cause === 'smash' ? { cause: 'smash' as const } : {}),
      ...(typeof data.breakerId === 'string' ? { breakerId: data.breakerId } : {}),
    });
  }

  /**
   * A durable deposit took a chip; its shatter plays a destruction sound
   * instead. The pilot's own chips ring up front and drive the score; a
   * wingman's ring a layer back.
   */
  private handleAsteroidHit(data: AsteroidHitEvent): void {
    if (
      !data?.asteroidId ||
      !isFinitePosition(data.position) ||
      typeof data.shooterId !== 'string'
    ) {
      return;
    }
    notifyAsteroidHit(data);
    const own = data.shooterId === PlayerManager.getInstance().getLocalPlayer()?.id;
    playRockChip(
      {
        asteroidId: data.asteroidId,
        at: data.position,
        own,
        ...(isAsteroidMaterial(data.material) ? { material: data.material } : {}),
        ...(typeof data.wear === 'number' && Number.isFinite(data.wear) ? { wear: data.wear } : {}),
      },
      performance.now()
    );
  }

  /**
   * Physical contacts near this pilot since the last broadcast, heard through
   * `playImpacts`: hulls and towed cargo knock by how hard they were struck,
   * and loose rocks clatter against each other.
   */
  private handleImpacts(data: unknown): void {
    const impacts = readImpacts(data);
    if (!impacts) {
      logger.warn('NETWORK', 'Ignored a malformed impacts message', { data });
      return;
    }
    const now = performance.now();
    for (const impact of impacts) {
      if (impact.meteor) {
        landMeteor(impact.position, now);
      }
    }
    notifyRockImpacts(impacts);
    playImpacts(impacts, now);
  }

  /**
   * A nearby cable took hold or snapped. A fresh cable flashes taut on its
   * Hauler; a snap cracks where the cargo broke free.
   */
  private handleTowEvent(data: unknown): void {
    const event = readTowEvent(data);
    if (!event) {
      logger.warn('NETWORK', 'Ignored a malformed towEvent message', { data });
      return;
    }
    if (event.kind === 'snap') {
      playCue('tow-snap', { at: event.position });
      return;
    }
    const host = this.allPlayers.get(event.hostId);
    if (host) {
      host.ship.cablePulseAt = performance.now();
    }
  }

  /** A nearby surge rock broke; the server already owns the push this ring draws. */
  private handleSurgeRing(data: unknown): void {
    if (
      typeof data !== 'object' ||
      data === null ||
      !('ringId' in data) ||
      typeof data.ringId !== 'string' ||
      !data.ringId ||
      !('origin' in data) ||
      !isFinitePosition(data.origin) ||
      !rememberOnce(this.playedSurgeRingIds, data.ringId)
    ) {
      return;
    }
    noteSurgeRing(data.origin);
    playCue('boost', { at: data.origin });
  }

  private handleSatellitePickupCollected(data: SatellitePickupCollected): void {
    if (!data?.playerId || !data.pickupId) {
      return;
    }
    if (isFinitePosition(data.position)) {
      playCue('satellite-collect', { at: data.position });
    }
    playLocalHaptic(data.playerId === this.getLocalPlayerId(), 'pickup');
    window.dispatchEvent(new CustomEvent('satellitePickupCollected', { detail: data }));
  }

  private handlePlayerDamaged(data: {
    targetPlayerId: string;
    attackerId: string;
    damage: number;
    remainingHealth: number;
    isDestroyed: boolean;
  }): void {
    logger.debug('NETWORK', 'Player damaged', {
      targetPlayerId: data.targetPlayerId,
      attackerId: data.attackerId,
      damage: data.damage,
      remainingHealth: data.remainingHealth,
      isDestroyed: data.isDestroyed,
    });

    const localPlayer = PlayerManager.getInstance().getLocalPlayer();
    const isLocalTarget = Boolean(
      localPlayer &&
        (localPlayer.id === data.targetPlayerId || this.getLocalPlayerId() === data.targetPlayerId)
    );
    const beforeHealth = isLocalTarget && localPlayer ? localPlayer.ship.health : undefined;

    let targetPlayer = this.allPlayers.get(data.targetPlayerId);
    if (!targetPlayer) {
      if (isLocalTarget && localPlayer) {
        targetPlayer = localPlayer;
        this.rememberPlayer(data.targetPlayerId, localPlayer);
      }
    }
    if (!targetPlayer) {
      logger.warn('NETWORK', 'Player not found for damage', {
        targetPlayerId: data.targetPlayerId,
      });
      return;
    }

    this.applyDamageToLocalPlayerIfTarget(data);

    this.applyAuthoritativeDamageHealth(targetPlayer, data.remainingHealth, data.isDestroyed);

    if (
      isLocalTarget &&
      beforeHealth !== undefined &&
      data.remainingHealth > 0 &&
      data.remainingHealth < beforeHealth
    ) {
      playLocalHaptic(true, 'hit');
    }

    if (data.isDestroyed && !targetPlayer.ship.exploding) {
      targetPlayer.ship.explode();
    }

    if (isLocalTarget) {
      const observedAt = Date.now();
      const shouldLogDamage = data.isDestroyed || observedAt - this.lastDamageStateLogAt >= 1000;
      if (shouldLogDamage) {
        this.lastDamageStateLogAt = observedAt;
        // The server distinguishes a cooperative downing as `player_downed`;
        // this mirror deliberately does not. The discriminator is on the wire —
        // `remainingHealth <= 0` with `isDestroyed` false is a downing, and the
        // record below already carries it as `healthAfter` — but production
        // forwards only `player_died` and `player_respawned`
        // (`src/utils/logForwardPolicy.ts`), so a client row for a downing never
        // ships, and the server record is the authority for damage and death
        // (`docs/diagnostics.md`). A downing reads as `damage_applied` here.
        logger.info('STATE', data.isDestroyed ? 'player_died' : 'damage_applied', {
          observedAt,
          playerId: data.targetPlayerId,
          attackerId: data.attackerId,
          damage: data.damage,
          ...(beforeHealth !== undefined ? { healthBefore: beforeHealth } : {}),
          healthAfter: data.remainingHealth,
          ...(this.serverReleaseId != null && this.serverReleaseId !== ''
            ? { serverReleaseId: this.serverReleaseId }
            : {}),
        });
      }
    }
  }

  /** Keep PlayerManager's local ship in sync when damage hits a network duplicate. */
  private applyDamageToLocalPlayerIfTarget(data: {
    targetPlayerId: string;
    remainingHealth: number;
    isDestroyed: boolean;
    attackerId: string;
  }): void {
    const localPlayer = PlayerManager.getInstance().getLocalPlayer();
    if (!localPlayer) {
      return;
    }
    const isLocalTarget =
      localPlayer.id === data.targetPlayerId || this.getLocalPlayerId() === data.targetPlayerId;
    if (!isLocalTarget) {
      return;
    }

    this.applyAuthoritativeDamageHealth(localPlayer, data.remainingHealth, data.isDestroyed);
    if (data.isDestroyed && !localPlayer.ship.exploding) {
      localPlayer.ship.explode();
    }
  }

  /** Never raise health from playerDamaged — ignored hits echo remainingHealth=100. */
  private applyAuthoritativeDamageHealth(
    player: Player,
    remainingHealth: number,
    isDestroyed: boolean
  ): void {
    if (!shouldApplyDamagedHealth(player.ship.health, remainingHealth, isDestroyed)) {
      return;
    }
    player.ship.health = remainingHealth;
  }
}
