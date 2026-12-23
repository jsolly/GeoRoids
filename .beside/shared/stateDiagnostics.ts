import type { Position, Velocity } from '../shared-types';

const MAX_ERROR_TEXT = 2048;

interface DiagnosticActorState {
  position: Position;
  velocity: Velocity;
  angle: number;
  health: number;
  maxHealth: number;

  score: number;
  exploding: boolean;
  respawnTimer?: number;
  spawnProtectionTimer?: number;
}

type ActorStateSource = DiagnosticActorState;

/** A small immutable view for logs; never pass mutable actor/snapshot rows to the logger. */
export function captureDiagnosticActorState(source: ActorStateSource): DiagnosticActorState {
  return {
    position: { x: source.position.x, y: source.position.y },
    velocity: { x: source.velocity.x, y: source.velocity.y },
    angle: source.angle,
    health: source.health,
    maxHealth: source.maxHealth,

    score: source.score,
    exploding: source.exploding,
    ...(source.respawnTimer !== undefined ? { respawnTimer: source.respawnTimer } : {}),
    ...(source.spawnProtectionTimer !== undefined
      ? { spawnProtectionTimer: source.spawnProtectionTimer }
      : {}),
  };
}

function boundedText(value: string, max = MAX_ERROR_TEXT): string {
  return Array.from(value.replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/gu, '$1'), (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 31 || (code >= 127 && code <= 159) ? ' ' : character;
  })
    .join('')
    .slice(0, max);
}

/** How many `cause` links (and `AggregateError` members) a diagnostic error keeps. */
const MAX_ERROR_CAUSE_DEPTH = 4;
const MAX_AGGREGATE_ERRORS = 8;

function isInstanceOf<T extends new (...args: never[]) => unknown>(
  value: unknown,
  ctor: T
): value is InstanceType<T> {
  try {
    return value instanceof ctor;
  } catch {
    return false;
  }
}

export function isErrorInstance(value: unknown): value is Error {
  return isInstanceOf(value, Error);
}

function readErrorProperty(value: object, key: string): unknown {
  try {
    return (value as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function readBoundedAggregateMembers(rawErrors: unknown, depth: number): Error[] | undefined {
  if (!Array.isArray(rawErrors)) {
    return undefined;
  }
  const rawLength = readErrorProperty(rawErrors, 'length');
  const count =
    typeof rawLength === 'number' && Number.isFinite(rawLength) && rawLength > 0
      ? Math.min(Math.floor(rawLength), MAX_AGGREGATE_ERRORS)
      : 0;
  const members: Error[] = [];
  for (let index = 0; index < count; index++) {
    const member = readErrorProperty(rawErrors, String(index));
    members.push(boundedDiagnosticError(member, 'Unknown error', depth + 1));
  }
  return members;
}

/**
 * Preserve a useful error, its `cause` chain and `AggregateError` members
 * without serializing arbitrary rejected objects or URL secrets.
 */
export function boundedDiagnosticError(value: unknown, fallback: string, depth = 0): Error {
  if (!isErrorInstance(value)) {
    const raw = typeof value === 'string' ? boundedText(value) : '';
    return new Error(raw.trim().length > 0 ? raw : boundedText(fallback));
  }
  const rawCause = readErrorProperty(value, 'cause');
  const options =
    rawCause !== undefined && depth < MAX_ERROR_CAUSE_DEPTH
      ? { cause: boundedDiagnosticError(rawCause, 'Unknown cause', depth + 1) }
      : {};
  const rawMessage = readErrorProperty(value, 'message');
  const trimmedMessage = typeof rawMessage === 'string' ? boundedText(rawMessage) : '';
  const message = trimmedMessage.trim().length > 0 ? trimmedMessage : boundedText(fallback);
  const rawErrors =
    isInstanceOf(value, AggregateError) && depth < MAX_ERROR_CAUSE_DEPTH
      ? readErrorProperty(value, 'errors')
      : undefined;
  const members = readBoundedAggregateMembers(rawErrors, depth);
  const error =
    members !== undefined
      ? new AggregateError(members, message, options)
      : new Error(message, options);
  const rawName = readErrorProperty(value, 'name');
  error.name = boundedText(
    typeof rawName === 'string' && rawName.length > 0 ? rawName : 'Error',
    128
  );
  const rawStack = readErrorProperty(value, 'stack');
  if (typeof rawStack === 'string' && rawStack.length > 0) {
    error.stack = boundedText(rawStack);
  }
  const rawCode = readErrorProperty(value, 'code');
  if (typeof rawCode === 'string' && rawCode.length > 0) {
    Object.assign(error, { code: boundedText(rawCode, 128) });
  }
  return error;
}
