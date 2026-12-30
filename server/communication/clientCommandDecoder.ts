import { EXPLORATION_VERSION } from '../../shared/atlasTransport';
import { isContourLockState } from '../../shared/contourLock';
import { isShipLoadout, type ShipLoadout } from '../../shared/loadout';
import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import { isGuestKey, isPageSessionId } from '../../shared/pilotResume';
import { PLAYER_ID_MAX_BYTES } from '../../shared/player';
import { readReleaseId } from '../../shared/releaseId';
import { isShipKitId } from '../../shared/shipKits';
import { isHaulerUtilityId, isScoutUtilityId } from '../../shared/shipUtilities';
import { ASTEROID_INTERACTIONS_CAPABILITY, SNAPSHOT_VERSION } from '../../shared/snapshotProtocol';
import { storeOffer } from '../../shared/townStore';
import { WORLD } from '../../shared/world';
import type {
  ContourLockState,
  CrewAction,
  HaulerUtilityId,
  PingMessage,
  Position,
  ScoutUtilityId,
  ShipKitId,
  SnapshotAcknowledgement,
  Velocity,
  WeaponChargeAction,
} from '../../shared-types';

type WireRecord = Record<string, unknown>;

const SHOT_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/u;

interface PlayerMovementUpdate {
  position?: Position;
  velocity?: Velocity;
  angle?: number;
  thrusting?: boolean;
  contourLock?: ContourLockState | null;
  overlayHold?: boolean;
}

type JoinDecodeFailure = 'outdated-protocol' | 'invalid-name';

export type ClientCommand =
  | {
      type: 'join';
      id: string;
      name: string;
      position: Position;
      kitId?: ShipKitId;
      cooperativeVersion?: 1;
      worldRemains?: 1;
      /** The browser's guest key; only a cached older client's first join omits it. */
      resumeToken?: string;
      /** This page load's session id; a cached older client sends none. */
      pageSession?: string;
      /**
       * A cached older client (no page session) sent a key that is not a
       * guest key, such as an old stored token: it names no pilot, so the
       * join is answered `sessionExpired`, as that client's own server did.
       */
      staleResumeToken?: true;
      /** The player started this join, so it takes the pilot over. */
      takeover: boolean;
      /** The page holds this hull, so it arrives parked and out of harm. */
      overlayHold: boolean;
      clientReleaseId?: string;
    }
  | { type: 'travelFurnace'; id: string; destinationId: string }
  | { type: 'leave' }
  | { type: 'snapshotResync'; atlasReset: boolean }
  | ({ type: 'snapshotAck' } & SnapshotAcknowledgement)
  | { type: 'crewAction'; id: string; action: CrewAction }
  | { type: 'useAbility'; id: string; toolSequence: number }
  | { type: 'chargeWeapon'; id: string; action: WeaponChargeAction }
  | {
      type: 'setHaulerUtility';
      id: string;
      utilityId: HaulerUtilityId;
      toolSequence: number;
    }
  | {
      type: 'setScoutUtility';
      id: string;
      utilityId: ScoutUtilityId;
      toolSequence: number;
    }
  | {
      type: 'buyStoreItem';
      id: string;
      offerId: string;
    }
  | {
      type: 'setLoadout';
      id: string;
      loadout: ShipLoadout;
    }
  | {
      type: 'update';
      id: string;
      update: PlayerMovementUpdate;
      motionEpoch?: number;
      motionSequence?: number;
      motionTick?: number;
      bounced?: string[];
      kicked?: number;
    }
  | {
      type: 'shoot';
      id: string;
      laserStart: Position;
      laserDirection: Velocity;
      requestId?: string;
    }
  | PingMessage;

type ClientCommandDecodeResult =
  | { ok: true; command: ClientCommand }
  | {
      ok: false;
      messageType?: string;
      error?: string;
      logUnknown?: boolean;
      /**
       * Why a join failed to decode, when it is not other malformed input:
       * `outdated-protocol` is routine, a cached client built for an older
       * protocol, which every deploy produces.
       */
      reason?: JoinDecodeFailure;
    };

function isRecord(value: unknown): value is WireRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): WireRecord {
  return isRecord(value) ? value : {};
}

/** The rocks a pose says its hull bounced off (`PlayerUpdate.bounced`). */
function isBounceList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= SHIP_CONTACT.MAX_BOUNCES &&
    value.every((id) => typeof id === 'string' && id.length > 0)
  );
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readSafeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function readFinitePosition(value: unknown): Position | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const x = readFiniteNumber(value['x']);
  const y = readFiniteNumber(value['y']);
  return x === undefined || y === undefined ? undefined : { x, y };
}

function readJoinPosition(value: unknown): Position | undefined {
  if (value === undefined) {
    return { x: 0, y: 0 };
  }
  const position = readFinitePosition(value);
  return position && Math.hypot(position.x, position.y) <= WORLD.radius ? position : undefined;
}

function invalid(
  messageType: string,
  error?: string,
  reason?: JoinDecodeFailure
): ClientCommandDecodeResult {
  return {
    ok: false,
    messageType,
    ...(error !== undefined ? { error } : {}),
    ...(reason !== undefined ? { reason } : {}),
  };
}

function decodeUpdate(id: string, fields: WireRecord): ClientCommandDecodeResult {
  const rawPosition = fields['position'];
  const rawVelocity = fields['velocity'];
  const rawAngle = fields['angle'];
  const rawThrusting = fields['thrusting'];
  const rawContourLock = fields['contourLock'];
  const rawOverlayHold = fields['overlayHold'];
  const position = readFinitePosition(rawPosition);
  const velocity = readFinitePosition(rawVelocity);
  const angle = readFiniteNumber(rawAngle);
  const thrusting = typeof rawThrusting === 'boolean' ? rawThrusting : undefined;
  const contourLock =
    rawContourLock === null || isContourLockState(rawContourLock) ? rawContourLock : undefined;

  if (
    !id ||
    (rawPosition !== undefined && position === undefined) ||
    (rawVelocity !== undefined && velocity === undefined) ||
    (rawAngle !== undefined && angle === undefined) ||
    (rawThrusting !== undefined && thrusting === undefined) ||
    (rawContourLock !== undefined && contourLock === undefined) ||
    (rawOverlayHold !== undefined && typeof rawOverlayHold !== 'boolean')
  ) {
    return invalid('update', !id ? 'Missing player ID' : 'Invalid player movement update');
  }

  const update: PlayerMovementUpdate = {
    ...(position !== undefined ? { position } : {}),
    ...(velocity !== undefined ? { velocity } : {}),
    ...(angle !== undefined ? { angle } : {}),
    ...(thrusting !== undefined ? { thrusting } : {}),
    ...(contourLock !== undefined ? { contourLock } : {}),
    ...(typeof rawOverlayHold === 'boolean' ? { overlayHold: rawOverlayHold } : {}),
  };
  const motionEpoch = readSafeInteger(fields['motionEpoch']);
  const motionSequence = readSafeInteger(fields['motionSequence']);
  const rawMotionTick = fields['motionTick'];
  const motionTick = readSafeInteger(rawMotionTick);
  if (rawMotionTick !== undefined && (motionTick === undefined || motionTick < 0)) {
    return invalid('update', 'Invalid motion tick');
  }
  const bounced = fields['bounced'];
  if (bounced !== undefined && !isBounceList(bounced)) {
    return invalid('update', 'Invalid list of rocks bounced off');
  }
  const kicked = readSafeInteger(fields['kicked']);
  if (fields['kicked'] !== undefined && (kicked === undefined || kicked < 0)) {
    return invalid('update', 'Invalid count of kicks felt');
  }
  return {
    ok: true,
    command: {
      type: 'update',
      id,
      update,
      ...(motionEpoch !== undefined ? { motionEpoch } : {}),
      ...(motionSequence !== undefined ? { motionSequence } : {}),
      ...(motionTick !== undefined ? { motionTick } : {}),
      ...(bounced !== undefined ? { bounced } : {}),
      ...(kicked !== undefined ? { kicked } : {}),
    },
  };
}

/** The number a page gives a command that uses or changes its tool: 1, 2, 3 on each socket. */
function readToolSequence(value: unknown): number | undefined {
  const sequence = readSafeInteger(value);
  return sequence !== undefined && sequence > 0 ? sequence : undefined;
}

/** Kit selection is authoritative at join; extra request fields are ignored. */
function decodeUseAbility(id: string, rawSequence: unknown): ClientCommandDecodeResult {
  if (!id) {
    return invalid('useAbility', 'Missing player ID for useAbility');
  }
  const toolSequence = readToolSequence(rawSequence);
  return toolSequence === undefined
    ? invalid('useAbility', 'Invalid tool sequence')
    : { ok: true, command: { type: 'useAbility', id, toolSequence } };
}

export function decodeClientCommand(message: unknown): ClientCommandDecodeResult {
  if (!isRecord(message)) {
    return { ok: false, error: 'Invalid message format' };
  }

  const type = readString(message['type']);
  if (type === undefined) {
    return { ok: false, error: 'Unknown message type: undefined', logUnknown: true };
  }
  const payload = asRecord(message['data']);
  const id = readString(message['id']) ?? readString(payload['id']) ?? '';
  const name = readString(message['name']) ?? readString(payload['name']) ?? '';
  const fields: WireRecord = { ...payload, ...message };
  delete fields['type'];
  delete fields['id'];
  delete fields['name'];
  delete fields['data'];

  switch (type) {
    case 'join': {
      if (
        !id ||
        !name ||
        Buffer.byteLength(id) > PLAYER_ID_MAX_BYTES ||
        Buffer.byteLength(name) > 64 ||
        [...id, ...name].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
      ) {
        return invalid(type, 'Player ID or name is missing or invalid', 'invalid-name');
      }
      const kitOffer = message['kitId'] ?? payload['kitId'];
      const snapshotOffer = message['snapshotVersion'] ?? payload['snapshotVersion'];
      const asteroidInteractionsOffer =
        message['asteroidInteractions'] ?? payload['asteroidInteractions'];
      const remainsOffer = message['worldRemains'] ?? payload['worldRemains'];
      if (remainsOffer !== undefined && remainsOffer !== 1) {
        return invalid(type, 'Invalid world remains capability');
      }
      const pageSession = message['pageSession'] ?? payload['pageSession'];
      if (pageSession !== undefined && !isPageSessionId(pageSession)) {
        return invalid(type, 'Invalid page session');
      }
      // A current client's key is always well formed, so a malformed one is
      // refused loudly. A cached older client may hold a token from before
      // guest keys (uppercase hex included); it matches no pilot, as on main.
      const rawToken = message['resumeToken'] ?? payload['resumeToken'];
      const resumeToken = isGuestKey(rawToken) ? rawToken : undefined;
      const staleResumeToken = rawToken !== undefined && resumeToken === undefined;
      if (staleResumeToken && pageSession !== undefined) {
        return invalid(type, 'Invalid guest key');
      }
      const takeover = message['takeover'] ?? payload['takeover'];
      if (takeover !== undefined && takeover !== true) {
        return invalid(type, 'Invalid takeover request');
      }
      const overlayHold = message['overlayHold'] ?? payload['overlayHold'];
      if (overlayHold !== undefined && overlayHold !== true) {
        return invalid(type, 'Invalid overlay hold');
      }
      if (
        snapshotOffer !== SNAPSHOT_VERSION ||
        (message['explorationVersion'] ?? payload['explorationVersion']) !== EXPLORATION_VERSION ||
        asteroidInteractionsOffer !== ASTEROID_INTERACTIONS_CAPABILITY
      ) {
        return invalid(type, 'Client update required; refresh GeoRoids', 'outdated-protocol');
      }
      const position = readJoinPosition(fields['position']);
      if (!position) {
        return invalid(type, 'Join position is outside the world or invalid');
      }
      const clientReleaseId = readReleaseId(
        message['clientReleaseId'] ?? payload['clientReleaseId']
      );
      return {
        ok: true,
        command: {
          type,
          id,
          name,
          position,
          ...(isShipKitId(kitOffer) ? { kitId: kitOffer } : {}),
          ...(payload['cooperativeVersion'] === 1 ? { cooperativeVersion: 1 as const } : {}),
          ...(remainsOffer === 1 ? { worldRemains: 1 } : {}),
          ...(resumeToken === undefined ? {} : { resumeToken }),
          ...(staleResumeToken ? { staleResumeToken: true as const } : {}),
          ...(pageSession === undefined ? {} : { pageSession }),
          takeover: takeover === true,
          overlayHold: overlayHold === true,
          ...(clientReleaseId != null && clientReleaseId !== '' ? { clientReleaseId } : {}),
        },
      };
    }
    case 'snapshotAck': {
      const sequence = readSafeInteger(fields['sequence']);
      return sequence !== undefined && sequence > 0
        ? { ok: true, command: { type, sequence } }
        : invalid(type, 'Invalid applied snapshot acknowledgment');
    }
    case 'snapshotResync':
      if (fields['atlas'] !== undefined && fields['atlas'] !== 'reset') {
        return invalid(type, 'Invalid atlas recovery request');
      }
      return { ok: true, command: { type, atlasReset: fields['atlas'] === 'reset' } };
    case 'leave':
      return { ok: true, command: { type } };
    case 'ping': {
      const probeId = message['probeId'];
      if (
        probeId !== undefined &&
        (typeof probeId !== 'number' || !Number.isSafeInteger(probeId) || probeId < 1)
      ) {
        return { ok: false, error: 'Invalid ping probeId' };
      }
      return { ok: true, command: { type, ...(typeof probeId === 'number' ? { probeId } : {}) } };
    }
    case 'update':
      return decodeUpdate(id, fields);
    case 'crewAction': {
      if (!id) {
        return invalid(type, 'Missing crew action owner');
      }
      const kind = fields['kind'];
      if (kind === 'release' || kind === 'give-up' || kind === 'withdraw-supply') {
        return { ok: true, command: { type, id, action: { kind } } };
      }
      if (kind !== 'revive') {
        return invalid(type, 'Invalid crew action');
      }
      const targetId = readNonEmptyString(fields['targetId']);
      return targetId != null && targetId !== '' && targetId.length <= 128
        ? { ok: true, command: { type, id, action: { kind, targetId } } }
        : invalid(type, 'Invalid rescue target');
    }
    case 'useAbility':
      return decodeUseAbility(id, fields['toolSequence']);
    case 'chargeWeapon': {
      const action = fields['action'];
      return id && (action === 'start' || action === 'release' || action === 'cancel')
        ? { ok: true, command: { type, id, action } }
        : invalid(type, 'Invalid charge action');
    }
    case 'travelFurnace': {
      const destinationId = fields['destinationId'];
      return id &&
        typeof destinationId === 'string' &&
        destinationId.length > 0 &&
        destinationId.length <= 128
        ? { ok: true, command: { type, id, destinationId } }
        : invalid(type, 'Invalid furnace travel request');
    }
    case 'setHaulerUtility': {
      if (!id) {
        return invalid(type, 'Missing player ID for setHaulerUtility');
      }
      const utilityId = fields['utilityId'];
      const toolSequence = readToolSequence(fields['toolSequence']);
      if (toolSequence === undefined) {
        return invalid(type, 'Invalid tool sequence');
      }
      return isHaulerUtilityId(utilityId)
        ? { ok: true, command: { type, id, utilityId, toolSequence } }
        : invalid(type, 'Invalid Hauler utility');
    }
    case 'setScoutUtility': {
      if (!id) {
        return invalid(type, 'Missing player ID for setScoutUtility');
      }
      const utilityId = fields['utilityId'];
      const toolSequence = readToolSequence(fields['toolSequence']);
      if (toolSequence === undefined) {
        return invalid(type, 'Invalid tool sequence');
      }
      return isScoutUtilityId(utilityId)
        ? { ok: true, command: { type, id, utilityId, toolSequence } }
        : invalid(type, 'Invalid Scout utility');
    }
    case 'setLoadout': {
      if (!id) {
        return invalid(type, 'Missing player ID for setLoadout');
      }
      const loadout = fields['loadout'];
      return isShipLoadout(loadout)
        ? { ok: true, command: { type, id, loadout } }
        : invalid(type, 'Invalid ship loadout');
    }
    case 'buyStoreItem': {
      if (!id) {
        return invalid(type, 'Missing player ID for buyStoreItem');
      }
      const offerId = fields['offerId'];
      return typeof offerId === 'string' && storeOffer(offerId)
        ? { ok: true, command: { type, id, offerId } }
        : invalid(type, 'Invalid store offer');
    }
    case 'shoot': {
      if (!id) {
        return invalid(type, 'Missing player ID for shoot');
      }
      const rawRequestId = fields['requestId'];
      if (
        rawRequestId !== undefined &&
        (typeof rawRequestId !== 'string' ||
          rawRequestId.length < 1 ||
          rawRequestId.length > 64 ||
          !SHOT_REQUEST_ID_PATTERN.test(rawRequestId))
      ) {
        return invalid(type, 'Invalid shoot request ID');
      }
      const laserStart = readFinitePosition(fields['laserStart']);
      const laserDirection = readFinitePosition(fields['laserDirection']);
      return laserStart && laserDirection
        ? {
            ok: true,
            command: {
              type,
              id,
              laserStart,
              laserDirection,
              ...(typeof rawRequestId === 'string' ? { requestId: rawRequestId } : {}),
            },
          }
        : invalid(type, 'Missing finite laser coordinates for shoot');
    }
    default:
      return {
        ok: false,
        messageType: type,
        error: `Unknown message type: ${type}`,
        logUnknown: true,
      };
  }
}
