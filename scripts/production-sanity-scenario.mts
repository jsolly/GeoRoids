import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tsImport } from 'tsx/esm/api';
import WebSocket from 'ws';
import { clientAssetGraph, clientDocumentAssets } from './client-asset-graph.ts';
import type { runNetworkSanity } from './production-sanity-network.mts';
import {
  requireEvidence,
  SanityFailure,
  sanityCause,
  sanityClock,
} from './production-sanity-network.mts';

export const productionUrl = 'https://www.georoids.com/';
const healthUrl = 'https://georoids-production-2403.up.railway.app/health';
// tsImport retains the existing runtime loader without emitting the shared game graph.
// Its return value enters as unknown; validate only the capabilities consumed here.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type VolumeEvidence =
  | { status: 'missing' | 'pending' }
  | { status: 'unavailable'; sampledAt: number }
  | {
      status: 'ok' | 'low';
      sampledAt: number;
      freeBytes: number;
      databaseBytes: number;
      walBytes: number;
      warningBytes: number;
    };

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Retain public disk counters only; never copy the complete health payload. */
function volumeEvidence(value: unknown): VolumeEvidence {
  if (value === undefined) {
    return { status: 'missing' };
  }
  requireEvidence(isRecord(value), 'Malformed world volume diagnostics');
  const status = value['status'];
  if (status === 'pending') {
    return { status };
  }
  const sampledAt = value['sampledAt'];
  requireEvidence(nonnegativeInteger(sampledAt), 'Malformed world volume diagnostics');
  if (status === 'unavailable') {
    return { status, sampledAt };
  }
  const freeBytes = value['freeBytes'];
  const databaseBytes = value['databaseBytes'];
  const walBytes = value['walBytes'];
  const warningBytes = value['warningBytes'];
  requireEvidence(
    (status === 'ok' || status === 'low') &&
      nonnegativeInteger(freeBytes) &&
      nonnegativeInteger(databaseBytes) &&
      nonnegativeInteger(walBytes) &&
      nonnegativeInteger(warningBytes),
    'Malformed world volume diagnostics'
  );
  return { status, sampledAt, freeBytes, databaseBytes, walBytes, warningBytes };
}

type CampaignEvidence = {
  activation: 'missing' | 'disabled' | 'active';
  summary:
    | { status: 'missing' }
    | {
        status: 'available';
        nearbyHiveCount: number;
        clearedCount: number;
        commissionedCount: number;
        hazard: {
          phase: 'quiet' | 'warning' | 'active';
          kind: 'swarm' | 'meteors';
          startsAt: number;
          endsAt: number;
        };
      };
};

/** The snapshot decoder owns domain validation; project only bounded public scalars. */
function campaignEvidence(snapshot: Record<string, unknown>): CampaignEvidence {
  const active = snapshot['cooperativeActive'];
  requireEvidence(
    active === undefined || typeof active === 'boolean',
    'Malformed public campaign activation'
  );
  const activation = active === undefined ? 'missing' : active === true ? 'active' : 'disabled';
  const campaign = snapshot['campaign'];
  if (campaign === undefined) {
    return { activation, summary: { status: 'missing' } };
  }
  requireEvidence(isRecord(campaign), 'Malformed public campaign summary');
  const hives = campaign['hives'];
  const cleared = campaign['cleared'];
  const commissioned = campaign['commissioned'];
  const hazard = campaign['hazard'];
  requireEvidence(
    Array.isArray(hives) &&
      Array.isArray(cleared) &&
      Array.isArray(commissioned) &&
      isRecord(hazard),
    'Malformed public campaign summary'
  );
  const phase = hazard['phase'];
  const kind = hazard['kind'];
  const startsAt = hazard['startsAt'];
  const endsAt = hazard['endsAt'];
  requireEvidence(
    (phase === 'quiet' || phase === 'warning' || phase === 'active') &&
      (kind === 'swarm' || kind === 'meteors') &&
      nonnegativeInteger(startsAt) &&
      nonnegativeInteger(endsAt),
    'Malformed public campaign summary'
  );
  return {
    activation,
    summary: {
      status: 'available',
      nearbyHiveCount: hives.length,
      clearedCount: cleared.length,
      commissionedCount: commissioned.length,
      hazard: { phase, kind, startsAt, endsAt },
    },
  };
}
const protocol: unknown = await tsImport('../shared/snapshotProtocol.ts', import.meta.url);
requireEvidence(isRecord(protocol), 'Local snapshot protocol module is malformed');
const capability = protocol['ASTEROID_INTERACTIONS_CAPABILITY'];
const snapshotVersion = protocol['SNAPSHOT_VERSION'];
const Decoder = protocol['SnapshotDecoder'];
requireEvidence(
  typeof capability === 'number' &&
    typeof snapshotVersion === 'number' &&
    typeof Decoder === 'function',
  'Local snapshot protocol capabilities are unavailable'
);
const ASTEROID_INTERACTIONS_CAPABILITY = capability;
const SNAPSHOT_VERSION = snapshotVersion;
const DecoderClass = Decoder;
const socketUrl = `wss://georoids-production-2403.up.railway.app/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=${ASTEROID_INTERACTIONS_CAPABILITY}&explorationVersion=1`;
const gameplay: unknown = await tsImport('../shared/constants/gameplay.ts', import.meta.url);
requireEvidence(isRecord(gameplay), 'Local gameplay constants are malformed');
const game = gameplay['GAME'];
const laser = gameplay['LASER'];
requireEvidence(isRecord(game) && isRecord(laser), 'Local gameplay constants are unavailable');
function hasNumericProperty<Key extends string>(
  value: Record<string, unknown>,
  key: Key
): value is Record<string, unknown> & Record<Key, number> {
  return typeof value[key] === 'number';
}
requireEvidence(
  hasNumericProperty(game, 'FPS') && hasNumericProperty(laser, 'SPEED'),
  'Local gameplay motion constants are unavailable'
);
// Preserve the original live constant objects rather than copying their numeric values.
const GAME = game;
const LASER = laser;

type NetworkOptions = Parameters<typeof runNetworkSanity>[0];
type NetworkContext = Parameters<NetworkOptions['scenario']['sanity']>[0];
type Clock = NonNullable<NetworkOptions['clock']>;
type Timer = ReturnType<Clock['setTimeout']>;
type VerifyHttp = NetworkContext['verifyHttp'];
interface ClientReadiness {
  verifyHttp: VerifyHttp;
  clock?: Clock;
  signal?: AbortSignal | undefined;
  readinessMs?: number;
  pollMs?: number;
}
interface SanityOptions {
  expectedSha: string | undefined;
  verifyHttp: VerifyHttp;
  artifacts?: string | null;
  observations?: NetworkContext['observations'];
  createSocket?: NetworkContext['createSocket'];
  clock?: Clock;
  signal?: AbortSignal | undefined;
  clientReadinessMs?: number;
  clientPollMs?: number;
}
interface Vector2 {
  x: number;
  y: number;
}
type SanityCommand =
  | { type: 'snapshotAck'; data: { sequence: number } }
  | {
      type: 'join';
      id: string;
      data: {
        name: string;
        position: Vector2;
        kitId: 'scout';
        snapshotVersion: number;
        asteroidInteractions: number;
        explorationVersion: 1;
        cooperativeVersion: 1;
        clientReleaseId: string | undefined;
        resumeToken: string;
        pageSession: string;
        takeover: true;
      };
    }
  | { type: 'leave' }
  | {
      type: 'update';
      id: string;
      data: {
        position: Vector2;
        velocity: Vector2;
        angle: number;
        thrusting: false;
        contourLock: null;
        overlayHold: false;
        motionEpoch: number;
        motionSequence: number;
      };
    }
  | {
      type: 'shoot';
      id: string;
      data: { laserStart: Vector2; laserDirection: Vector2; requestId: string };
    };
interface MotionPilot {
  id: string;
  health: number;
  exploding: unknown;
  position: { x: number; y: number };
  angle: number;
  playerMotion: { epoch: number; ack: number };
}
function motionPilot(value: unknown): value is MotionPilot {
  if (!isRecord(value)) {
    return false;
  }
  const position = value['position'];
  const motion = value['playerMotion'];
  return (
    typeof value['id'] === 'string' &&
    typeof value['health'] === 'number' &&
    typeof value['angle'] === 'number' &&
    isRecord(position) &&
    typeof position['x'] === 'number' &&
    typeof position['y'] === 'number' &&
    isRecord(motion) &&
    typeof motion['epoch'] === 'number' &&
    typeof motion['ack'] === 'number'
  );
}
interface Evidence {
  serverReleaseId: unknown;
  acceptedSnapshots: number;
  admission: {
    playerId: string;
    snapshotVersion: number;
    asteroidInteractions: number;
    explorationVersion: 1;
  } | null;
  movement: { epoch: number; sequence: number; acknowledged: number; displacement: number } | null;
  shot: { requestId: string; projectileId: string | null; acknowledged: boolean } | null;
  socketClosed: boolean;
  closeCode: number | null;
  /**
   * How the server answered the sanity's one join, a current client's join
   * with a client-made guest key: `current` echoed the key with a server-made
   * `pilot-` id. Any other answer fails the sanity and leaves this null.
   */
  guestKeyAdmission: 'current' | null;
  error?: string;
  cleanupError?: string;
}
function createDecoder(): {
  readMessage(text: string, admission: { acceptSnapshots: boolean }): unknown;
} {
  const decoder: unknown = Reflect.construct(DecoderClass, ['live']);
  requireEvidence(isRecord(decoder), 'Local snapshot decoder is malformed');
  const read = decoder['readMessage'];
  requireEvidence(typeof read === 'function', 'Local snapshot decoder cannot read messages');
  return {
    readMessage(text, admission): unknown {
      const decoded: unknown = Reflect.apply(read, decoder, [text, admission]);
      return decoded;
    },
  };
}

function documentAssets(html: string): { modules: string[]; assets: string[] } {
  requireEvidence(
    /<html\b/iu.test(html) && /<canvas\b[^>]*\bid=["']gameCanvas["']/iu.test(html),
    'Published client document is malformed'
  );
  const { modules, assets } = clientDocumentAssets(html);
  return {
    modules: modules.map((path) => new URL(`/${path}`, productionUrl).href),
    assets: assets.map((path) => new URL(`/${path}`, productionUrl).href),
  };
}

export async function waitForClientAssets({
  verifyHttp,
  clock = sanityClock,
  signal,
  readinessMs = 120000,
  pollMs = 5000,
}: ClientReadiness): Promise<{ assetCount: number }> {
  const deadline = clock.now() + readinessMs;
  for (;;) {
    try {
      signal?.throwIfAborted();
      const document = await verifyHttp(productionUrl);
      requireEvidence(
        /^text\/html\b/iu.test(document.headers.get('content-type') ?? ''),
        'Client document content type is invalid'
      );
      const { modules, assets: documentFiles } = documentAssets(await document.text());
      const attributed = await (
        await verifyHttp(new URL('/client-assets.json', productionUrl).href)
      ).json();
      const reachable = clientAssetGraph(
        attributed,
        modules.map((url) => new URL(url).pathname.slice(1))
      );
      const assets = [
        ...new Set([
          ...documentFiles,
          ...reachable.map((path) => new URL(path, productionUrl).href),
        ]),
      ];
      for (const url of assets) {
        const response = await verifyHttp(url);
        const javascript = url.endsWith('.js');
        requireEvidence(
          javascript
            ? /^(?:application|text)\/javascript\b/iu.test(
                response.headers.get('content-type') ?? ''
              )
            : /^text\/css\b/iu.test(response.headers.get('content-type') ?? ''),
          'Client bundle asset content type is invalid'
        );
        const body = await response.text();
        requireEvidence(body.length > 0, 'Client bundle asset is empty');
      }
      return { assetCount: assets.length };
    } catch (error) {
      signal?.throwIfAborted();
      if (clock.now() >= deadline) {
        throw new SanityFailure(
          error instanceof SanityFailure
            ? `Client asset readiness deadline: ${error.message}`
            : 'Client asset readiness deadline',
          { cause: error }
        );
      }
      await clock.sleep(Math.min(pollMs, deadline - clock.now()), signal);
    }
  }
}

async function waitForEvidence(
  predicate: () => unknown,
  description: string,
  { clock, signal }: { clock: Clock; signal?: AbortSignal | undefined }
): Promise<void> {
  const deadline = clock.now() + 10000;
  const ready = (): boolean => Boolean(predicate());
  while (!ready()) {
    signal?.throwIfAborted();
    requireEvidence(clock.now() < deadline, `Missing authoritative ${description}`);
    await clock.sleep(Math.min(50, deadline - clock.now()), signal);
  }
}

export async function sanity({
  expectedSha,
  verifyHttp,
  artifacts,
  observations = [],
  createSocket = (url, options) => new WebSocket(url, options),
  clock = sanityClock,
  signal,
  clientReadinessMs = 120000,
  clientPollMs = 5000,
}: SanityOptions): Promise<void> {
  const client = await waitForClientAssets({
    verifyHttp,
    clock,
    signal,
    readinessMs: clientReadinessMs,
    pollMs: clientPollMs,
  });
  observations.push({ source: 'client-assets', ...client });
  const evidence: Evidence = {
    serverReleaseId: null,
    acceptedSnapshots: 0,
    admission: null,
    movement: null,
    shot: null,
    socketClosed: false,
    closeCode: null,
    guestKeyAdmission: null,
  };
  let outcomeFailure: unknown;
  let socket: ReturnType<NonNullable<NetworkContext['createSocket']>> | undefined;
  let closing = false;
  let admitted = false;
  let state: { entities: unknown[] } | undefined;
  let wireFailure: SanityFailure | undefined;
  let closeResolve: () => void;
  const closed = new Promise<void>((resolveClosed) => {
    closeResolve = resolveClosed;
  });
  // The sanity's one pilot joins as a current client does: a client-made guest
  // key, a page session id (also the join id) and `takeover`. A current server
  // makes a pilot for the unknown key and names it in `joined`. A pilot is
  // saved only once it has progress, which this one is not meant to earn (a
  // shot that happens to hit a rock names it in a saved mining history, which
  // does), so it is normally forgotten a couple of minutes after it leaves;
  // healthy persistence is read from `/health` (worker mode, no failure),
  // never from this pilot's row.
  const guestKey = randomBytes(32).toString('hex'),
    pageSession = randomBytes(16).toString('hex'),
    shotRequestId = randomUUID();
  let pilotId: string | undefined;
  const decoder = createDecoder();
  let movementSequence: number;
  let movementEpoch: number;
  const checkHealth = async () => {
    const health: unknown = await (await verifyHttp(healthUrl)).json();
    if (health === null || health === undefined) {
      throw new TypeError('Malformed production health data');
    }
    const healthFields = isRecord(health) ? health : undefined;
    const world = healthFields?.['world'];
    const persistence = isRecord(world) ? world['persistence'] : undefined;
    const loop = isRecord(world) ? world['loop'] : undefined;
    requireEvidence(
      isRecord(persistence) && persistence['mode'] === 'worker',
      'Persistent world worker is required'
    );
    requireEvidence(persistence['failed'] === false, 'Persistent world worker failed');
    requireEvidence(isRecord(loop) && loop['stalls'] === 0, 'Game loop has stalled');
    observations.push({
      source: 'server-health',
      releaseSha: healthFields?.['releaseId'],
      persistenceMode: 'worker',
      persistenceFailed: false,
      stalls: 0,
      volume: volumeEvidence(persistence['volume']),
    });
  };
  const checkWire = () => {
    if (wireFailure) {
      throw wireFailure;
    }
    signal?.throwIfAborted();
  };
  const send = (message: SanityCommand): void => {
    checkWire();
    requireEvidence(
      socket !== undefined && socket.readyState === WebSocket.OPEN,
      'Gameplay socket is not open'
    );
    socket.send(JSON.stringify(message));
  };
  const player = (): Record<string, unknown> | undefined =>
    state?.entities.find(
      (entity): entity is Record<string, unknown> =>
        pilotId !== undefined && isRecord(entity) && entity['id'] === pilotId
    );
  const abort = () => {
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      closing = true;
      socket.terminate();
    }
  };
  try {
    await checkHealth();
    socket = createSocket(socketUrl, {
      origin: new URL(productionUrl).origin,
      handshakeTimeout: 15000,
      maxPayload: 1024 * 1024,
    });
    socket.on('error', (error) => {
      wireFailure ??= new SanityFailure('Gameplay socket transport failed', {
        cause: sanityCause(error),
      });
    });
    socket.on('close', (code) => {
      evidence.socketClosed = true;
      evidence.closeCode = Number.isInteger(code) && code >= 1000 && code <= 4999 ? code : null;
      if (!closing) {
        wireFailure ??= new SanityFailure('Gameplay socket closed before verification');
      }
      closeResolve();
    });
    socket.on('open', () => {
      try {
        send({
          type: 'join',
          id: pageSession,
          data: {
            name: `Sanity${pageSession.slice(-12)}`,
            position: { x: 0, y: 0 },
            kitId: 'scout',
            snapshotVersion: SNAPSHOT_VERSION,
            asteroidInteractions: ASTEROID_INTERACTIONS_CAPABILITY,
            explorationVersion: 1,
            cooperativeVersion: 1,
            clientReleaseId: expectedSha,
            resumeToken: guestKey,
            pageSession,
            takeover: true,
          },
        });
      } catch (error) {
        wireFailure ??= new SanityFailure('Gameplay join could not be sent', {
          cause: sanityCause(error),
        });
      }
    });
    socket.on('message', (payload) => {
      if (closing) {
        return;
      }
      try {
        const decoded = decoder.readMessage(
          typeof payload === 'string'
            ? payload
            : Buffer.isBuffer(payload)
              ? payload.toString('utf8')
              : payload.toString(),
          { acceptSnapshots: admitted }
        );
        requireEvidence(isRecord(decoded), 'Malformed gameplay protocol message');
        if (decoded['kind'] === 'snapshot-rejected') {
          throw new SanityFailure('Gameplay snapshot failed current protocol validation', {
            cause: decoded['error'],
          });
        }
        if (decoded['kind'] === 'snapshot') {
          const snapshot = decoded['state'];
          const metadata = decoded['metadata'];
          requireEvidence(
            isRecord(snapshot) &&
              Array.isArray(snapshot['entities']) &&
              isRecord(metadata) &&
              typeof metadata['sequence'] === 'number',
            'Malformed gameplay protocol message'
          );
          if (evidence.acceptedSnapshots === 0) {
            observations.push({ source: 'initial-campaign-state', ...campaignEvidence(snapshot) });
          }
          state = { entities: snapshot['entities'] };
          evidence.acceptedSnapshots++;
          send({ type: 'snapshotAck', data: { sequence: metadata['sequence'] } });
          return;
        }
        const message = decoded['message'];
        if (!isRecord(message)) {
          return;
        }
        const data = message['data'];
        if (message['type'] === 'joined') {
          requireEvidence(
            !admitted &&
              isRecord(data) &&
              typeof data['id'] === 'string' &&
              data['id'].startsWith('pilot-') &&
              data['id'] !== pageSession &&
              data['snapshotVersion'] === SNAPSHOT_VERSION &&
              data['asteroidInteractions'] === ASTEROID_INTERACTIONS_CAPABILITY &&
              data['explorationVersion'] === 1,
            'Gameplay join admission is incomplete or mismatched'
          );
          requireEvidence(
            data['resumeToken'] === guestKey,
            'Current-client admission did not echo its guest key'
          );
          evidence.serverReleaseId = data['serverReleaseId'] ?? null;
          pilotId = data['id'];
          admitted = true;
          evidence.guestKeyAdmission = 'current';
          evidence.admission = {
            playerId: pilotId,
            snapshotVersion: SNAPSHOT_VERSION,
            asteroidInteractions: ASTEROID_INTERACTIONS_CAPABILITY,
            explorationVersion: 1,
          };
        } else if (message['type'] === 'shotAcknowledged') {
          requireEvidence(
            isRecord(data) &&
              typeof data['requestId'] === 'string' &&
              (data['projectileId'] === null ||
                (typeof data['projectileId'] === 'string' && data['projectileId'].length > 0)),
            'Malformed authoritative shot acknowledgement'
          );
          if (evidence.shot != null && data['requestId'] === shotRequestId) {
            requireEvidence(
              data['projectileId'] !== null,
              'Authoritative server rejected the sanity shot'
            );
            evidence.shot.projectileId = data['projectileId'];
            evidence.shot.acknowledged = true;
          }
        } else if (message['type'] === 'sessionExpired') {
          // A server from before guest keys answers the unknown key this way.
          // A client deployment cannot prove the server release is live.
          throw new SanityFailure('Server predates guest keys: the server release is not live');
        } else if (message['type'] === 'error' || message['type'] === 'resumeRefused') {
          throw new SanityFailure('Authoritative server rejected gameplay admission or command');
        }
      } catch (error) {
        wireFailure ??=
          error instanceof SanityFailure
            ? error
            : new SanityFailure('Malformed gameplay protocol message', {
                // JSON.parse diagnostics can embed a private socket payload.
                cause:
                  error instanceof SyntaxError
                    ? new Error('Gameplay JSON parsing failed')
                    : sanityCause(error),
              });
      }
    });
    signal?.addEventListener('abort', abort, { once: true });
    await waitForEvidence(
      () => {
        checkWire();
        return admitted && evidence.acceptedSnapshots >= 2 && player();
      },
      'join and snapshots',
      { clock, signal }
    );
    const flownPilot = pilotId;
    requireEvidence(
      flownPilot !== undefined,
      'Gameplay join admission is incomplete or mismatched'
    );
    // Allow normal server-time travel credit, then use the latest authoritative
    // epoch and ack. The snapshot must acknowledge this exact submitted pose.
    await clock.sleep(250, signal);
    checkWire();
    const initial = player();
    const exploding = Boolean(initial?.['exploding']);
    requireEvidence(
      motionPilot(initial) &&
        initial.health > 0 &&
        !exploding &&
        Number.isSafeInteger(initial.playerMotion?.epoch) &&
        Number.isSafeInteger(initial.playerMotion?.ack),
      'Current pilot motion admission is missing'
    );
    movementEpoch = initial.playerMotion.epoch;
    movementSequence = initial.playerMotion.ack + 1;
    requireEvidence(
      Number.isSafeInteger(movementSequence),
      'Motion acknowledgement sequence overflowed'
    );
    const origin = { ...initial.position },
      initialAngle = initial.angle;
    const position = { x: origin.x + 6, y: origin.y };
    const angle = Math.atan2(Math.sin(initialAngle + 0.02), Math.cos(initialAngle + 0.02));
    send({
      type: 'update',
      id: flownPilot,
      data: {
        position,
        velocity: { x: 0, y: 0 },
        angle,
        thrusting: false,
        contourLock: null,
        overlayHold: false,
        motionEpoch: movementEpoch,
        motionSequence: movementSequence,
      },
    });
    await waitForEvidence(
      () => {
        checkWire();
        const current = player();
        if (!motionPilot(current)) {
          return false;
        }
        return (
          current.playerMotion.epoch === movementEpoch &&
          current.playerMotion.ack >= movementSequence &&
          Math.hypot(current.position.x - origin.x, current.position.y - origin.y) > 5 &&
          Math.hypot(current.position.x - position.x, current.position.y - position.y) < 0.2 &&
          Math.abs(
            Math.atan2(
              Math.sin(current.angle - initialAngle),
              Math.cos(current.angle - initialAngle)
            )
          ) > 0.01
        );
      },
      'acknowledged ship movement',
      { clock, signal }
    );
    const accepted = player();
    requireEvidence(motionPilot(accepted), 'Current pilot motion admission is missing');
    evidence.movement = {
      epoch: movementEpoch,
      sequence: movementSequence,
      acknowledged: accepted.playerMotion.ack,
      displacement: Math.hypot(accepted.position.x - origin.x, accepted.position.y - origin.y),
    };
    const current = accepted;
    evidence.shot = { requestId: shotRequestId, projectileId: null, acknowledged: false };
    send({
      type: 'shoot',
      id: flownPilot,
      data: {
        laserStart: { ...current.position },
        laserDirection: { x: LASER['SPEED'] / GAME['FPS'], y: 0 },
        requestId: shotRequestId,
      },
    });
    await waitForEvidence(
      () => {
        checkWire();
        return evidence.shot?.acknowledged;
      },
      'accepted shot acknowledgement',
      { clock, signal }
    );
    await checkHealth();
    checkWire();
    observations.push({
      source: 'authoritative-gameplay',
      acceptedSnapshots: evidence.acceptedSnapshots,
      motionEpoch: movementEpoch,
      motionSequence: movementSequence,
      acceptedShot: true,
    });
  } catch (error) {
    evidence.error =
      error instanceof SanityFailure ? error.message : 'Production gameplay verification failed';
    outcomeFailure = error;
  } finally {
    let cleanupFailure: SanityFailure | undefined;
    try {
      signal?.removeEventListener('abort', abort);
      if (socket && socket.readyState !== WebSocket.CLOSED) {
        closing = true;
        let graceTimer: Timer | undefined;
        let closeTimer: Timer | undefined;
        const timeout = new Promise<never>((_, reject) => {
          closeTimer = clock.setTimeout(() => {
            reject(new SanityFailure('Owned gameplay socket close was not observed'));
          }, 10000);
          graceTimer = clock.setTimeout(() => {
            cleanupFailure = new SanityFailure('Owned gameplay socket required forced termination');
            socket?.terminate();
          }, 9000);
        });
        try {
          try {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'leave' }));
              socket.close(1000, 'Sanity complete');
            } else {
              socket?.terminate();
            }
          } catch (error) {
            cleanupFailure = new SanityFailure('Owned gameplay socket cleanup failed', {
              cause: sanityCause(error),
            });
            socket?.terminate();
          }
          await Promise.race([closed, timeout]);
        } finally {
          clock.clearTimeout(graceTimer);
          clock.clearTimeout(closeTimer);
        }
      }
      if (socket) {
        requireEvidence(evidence.socketClosed, 'Owned gameplay socket close was not observed');
        if (!cleanupFailure) {
          requireEvidence(evidence.closeCode === 1000, 'Owned gameplay socket closed abnormally');
        }
      }
    } catch (error) {
      cleanupFailure =
        error instanceof SanityFailure
          ? error
          : new SanityFailure('Owned gameplay socket cleanup failed', {
              cause: sanityCause(error),
            });
      evidence.cleanupError = cleanupFailure.message;
    }
    if (cleanupFailure) {
      evidence.cleanupError = cleanupFailure.message;
    }
    outcomeFailure ??= wireFailure;
    const errorRecorded = Boolean(evidence.error);
    if (wireFailure && !errorRecorded) {
      evidence.error = wireFailure.message;
    }
    const artifactDirectory = artifacts ?? '';
    const retainArtifacts = Boolean(artifactDirectory);
    if (retainArtifacts) {
      await writeFile(
        join(artifactDirectory, 'gameplay-server.json'),
        `${JSON.stringify(evidence, null, 2)}\n`
      );
    }
    outcomeFailure ??= cleanupFailure;
  }
  const failed = Boolean(outcomeFailure);
  if (failed) {
    throw outcomeFailure;
  }
}
