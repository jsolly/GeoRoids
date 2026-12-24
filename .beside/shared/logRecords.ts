import type { DiagnosticLogRecord } from '../shared-types';
import { dropLinkQueries } from './queryRedaction';

const LOG_ENVELOPE_VERSION = 1 as const;
export const LOG_LINE_MAX_BYTES = 8192;

type StructuredLogLevel = 'debug' | 'info' | 'warn' | 'error';
type StructuredLogSource = 'client' | 'server';

const SECRET_KEYS = new Set([
  'auth',
  'authentication',
  'authorization',
  'authorizationheader',
  'proxyauthorization',
  'xapikey',
  'bearer',
  'cookie',
  'setcookie',
]);
const PRIVATE_CONTENT_KEYS = new Set([
  'botname',
  'chat',
  'chattext',
  'displayname',
  'messagetext',
  'name',
  'packet',
  'playername',
]);
const MAX_TEXT = 2048;
const MAX_CONTEXT_TEXT = 512;
const MAX_CONTEXT_KEYS = 24;
const MAX_ARRAY_ITEMS = 20;
const MAX_DEPTH = 4;
const NORMALIZED_KEY_PATTERN = /[^a-z0-9]/giu;
const SENSITIVE_KEY_SUFFIX_PATTERN = /(?:credential|credentials|password|secret|token)$/u;
const SENSITIVE_KEY_EXACT_PATTERN = /^(?:apikey|privatekey)$/u;

function cleanText(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const redacted = dropLinkQueries(value)
    .replace(/\b(Bearer)\s+\S+/giu, '$1 [redacted]')
    .replace(
      /\b(authorization|cookie|password|resumeToken|secret|token)\s*[:=]\s*[^\s,;&]+/giu,
      '$1=[redacted]'
    );
  const cleaned = Array.from(redacted, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 31 || (code >= 127 && code <= 159) || code === 8232 || code === 8233
      ? ' '
      : character;
  }).join('');
  return cleaned.slice(0, max);
}

function isSensitiveKey(value: string): boolean {
  const normalized = value.replace(NORMALIZED_KEY_PATTERN, '').toLowerCase();
  return (
    SECRET_KEYS.has(normalized) ||
    SENSITIVE_KEY_SUFFIX_PATTERN.test(normalized) ||
    SENSITIVE_KEY_EXACT_PATTERN.test(normalized)
  );
}

function isPrivateContentKey(value: string): boolean {
  const normalized = value.replace(/[^a-z0-9]/giu, '').toLowerCase();
  return (
    PRIVATE_CONTENT_KEYS.has(normalized) ||
    normalized.startsWith('raw') ||
    normalized.endsWith('packet') ||
    normalized.endsWith('payload')
  );
}

function safeValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>
): string | number | boolean | null | unknown[] | Record<string, unknown> {
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'string') {
    return cleanText(value, MAX_CONTEXT_TEXT) ?? '';
  }
  if (typeof value === 'bigint' || typeof value === 'symbol' || typeof value === 'function') {
    return String(value).slice(0, MAX_CONTEXT_TEXT);
  }
  if (typeof value !== 'object') {
    return String(value).slice(0, MAX_CONTEXT_TEXT);
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  if (value instanceof Error) {
    // The cause chain is what tells a full volume from a corrupt row; keep it,
    // bounded like any other nested value.
    seen.add(value);
    const code = 'code' in value ? value.code : undefined;
    const result: Record<string, unknown> = {
      errorName: cleanText(value.name, 128) ?? 'Error',
      message: cleanText(value.message) ?? '',
      ...(typeof code === 'string' ? { code: cleanText(code, 128) } : {}),
      ...(value.stack ? { stack: cleanText(value.stack) } : {}),
    };
    if (value.cause !== undefined) {
      result['cause'] =
        depth + 1 >= MAX_DEPTH ? '[depth-limit]' : safeValue(value.cause, depth + 1, seen);
    }
    if (value instanceof AggregateError) {
      result['errors'] =
        depth + 1 >= MAX_DEPTH ? '[depth-limit]' : safeValue(value.errors, depth + 1, seen);
    }
    seen.delete(value);
    return result;
  }
  if (depth >= MAX_DEPTH) {
    return '[depth-limit]';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    const result = value.slice(0, MAX_ARRAY_ITEMS).map((item) => safeValue(item, depth + 1, seen));
    seen.delete(value);
    return result;
  }
  const result: Record<string, unknown> = {};
  for (const [rawKey, child] of Object.entries(value).slice(0, MAX_CONTEXT_KEYS)) {
    const key = cleanText(rawKey, 128);
    if (key == null || key === '') {
      continue;
    }
    result[key] =
      isSensitiveKey(key) || isPrivateContentKey(key)
        ? '[redacted]'
        : safeValue(child, depth + 1, seen);
  }
  seen.delete(value);
  return result;
}

function detachLogContext(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) {
    return undefined;
  }
  const detached = safeValue(value, 0, new WeakSet());
  return Array.isArray(detached)
    ? { values: detached }
    : typeof detached === 'object' && detached != null
      ? detached
      : { value: detached };
}

function cleanId(value: unknown): string | undefined {
  const cleaned = cleanText(value, 128);
  return cleaned != null && cleaned !== '' ? cleaned : undefined;
}

/** The timestamp of a record that named none: the Unix epoch, as `toISOString` writes it. */
const UNIX_EPOCH = '1970-01-01T00:00:00.000Z';

export function createLogRecord(input: {
  timestamp: string;
  source: StructuredLogSource;
  level: StructuredLogLevel;
  releaseId: string;
  message: string;
  category?: string;
  context?: unknown;
  sessionId?: string;
  playerId?: string;
  connectionId?: string;
  receivedAt?: string;
  receiverReleaseId?: string;
}): DiagnosticLogRecord {
  const context = detachLogContext(input.context);
  const sessionId = cleanId(input.sessionId);
  const playerId = cleanId(input.playerId);
  const connectionId = cleanId(input.connectionId);
  const receiverReleaseId = cleanId(input.receiverReleaseId);
  return {
    version: LOG_ENVELOPE_VERSION,
    timestamp: cleanText(input.timestamp, 64) ?? UNIX_EPOCH,
    source: input.source,
    level: input.level,
    releaseId: cleanId(input.releaseId) ?? 'unknown',
    message: cleanText(input.message) ?? '',
    ...(input.category != null && input.category !== ''
      ? { category: cleanText(input.category, 64) ?? '' }
      : {}),
    ...(context && Object.keys(context).length > 0 ? { context } : {}),
    ...(sessionId != null && sessionId !== '' ? { sessionId } : {}),
    ...(playerId != null && playerId !== '' ? { playerId } : {}),
    ...(connectionId != null && connectionId !== '' ? { connectionId } : {}),
    ...(input.receivedAt != null && input.receivedAt !== ''
      ? { receivedAt: cleanText(input.receivedAt, 64) ?? '' }
      : {}),
    ...(receiverReleaseId != null && receiverReleaseId !== '' ? { receiverReleaseId } : {}),
  };
}

export function parseLogRecord(line: string): DiagnosticLogRecord | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const receivedAt =
    typeof record['receivedAt'] === 'string' && Number.isFinite(Date.parse(record['receivedAt']))
      ? record['receivedAt']
      : undefined;
  if (
    record['version'] !== LOG_ENVELOPE_VERSION ||
    !['client', 'server'].includes(String(record['source'])) ||
    !['debug', 'info', 'warn', 'error'].includes(String(record['level'])) ||
    typeof record['timestamp'] !== 'string' ||
    !Number.isFinite(Date.parse(record['timestamp'])) ||
    typeof record['message'] !== 'string'
  ) {
    return undefined;
  }
  return createLogRecord({
    timestamp: record['timestamp'],
    source: record['source'] as StructuredLogSource,
    level: record['level'] as StructuredLogLevel,
    releaseId: typeof record['releaseId'] === 'string' ? record['releaseId'] : 'unknown',
    message: record['message'],
    ...(typeof record['category'] === 'string' ? { category: record['category'] } : {}),
    ...('context' in record ? { context: record['context'] } : {}),
    ...(typeof record['sessionId'] === 'string' ? { sessionId: record['sessionId'] } : {}),
    ...(typeof record['playerId'] === 'string' ? { playerId: record['playerId'] } : {}),
    ...(typeof record['connectionId'] === 'string' ? { connectionId: record['connectionId'] } : {}),
    ...(receivedAt != null && receivedAt !== '' ? { receivedAt } : {}),
    ...(typeof record['receiverReleaseId'] === 'string'
      ? { receiverReleaseId: record['receiverReleaseId'] }
      : {}),
  });
}

export function parseClientLogRecord(line: string): DiagnosticLogRecord | undefined {
  const record = parseLogRecord(line);
  return record?.source === 'client' ? record : undefined;
}

function truncateUtf8(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  let result = '';
  let bytes = 0;
  for (const character of value) {
    const characterBytes = encoder.encode(character).byteLength;
    if (bytes + characterBytes > maxBytes) {
      break;
    }
    result += character;
    bytes += characterBytes;
  }
  return result;
}

export function stringifyLogRecord(envelope: DiagnosticLogRecord): string {
  const rendered = JSON.stringify(envelope);
  if (new TextEncoder().encode(rendered).byteLength <= LOG_LINE_MAX_BYTES) {
    return rendered;
  }
  return JSON.stringify({
    ...envelope,
    message: truncateUtf8(envelope.message, 1024),
    context: { truncated: true },
  });
}

/**
 * Message of the browser's client-log loss report. The forwarder sends it on an
 * open socket after records were lost in the browser, with a context built by
 * `clientLogLossReportContext`; the receiver adds the deltas that
 * `readClientLogLossReport` returns to the browser-reported counters in
 * `/health`. See docs/diagnostics.md "Boundaries and loss".
 */
export const CLIENT_LOG_LOSS_REPORT_MESSAGE = 'Client log records lost before reaching the server';

/** Browser client-log record losses, by where the browser lost them. */
export type ClientLogLossCounts = {
  /** Records the bounded browser queue dropped before any socket took them. */
  lostLocally: number;
  /** Records handed to a socket that were still in its send buffer when it closed. */
  unsentAtClose: number;
};

/** The context a loss report carries on the wire; only the two deltas feed the receiver. */
type ClientLogLossReportContext = {
  lostLocallyRecords: number;
  lostLocallySinceLastReport: number;
  unsentAtCloseRecords: number;
  unsentAtCloseSinceLastReport: number;
  handedToSocketRecords: number;
};

/**
 * Builds a loss report's context from the forwarder's running totals and the
 * losses no earlier report carried. `handedToSocket` counts handoffs, never
 * deliveries.
 */
export function clientLogLossReportContext(
  totals: ClientLogLossCounts & { handedToSocket: number },
  sinceLastReport: ClientLogLossCounts
): ClientLogLossReportContext {
  return {
    lostLocallyRecords: totals.lostLocally,
    lostLocallySinceLastReport: sinceLastReport.lostLocally,
    unsentAtCloseRecords: totals.unsentAtClose,
    unsentAtCloseSinceLastReport: sinceLastReport.unsentAtClose,
    handedToSocketRecords: totals.handedToSocket,
  };
}

const MAX_REPORTED_LOSS_DELTA = 1_000_000;

/**
 * One browser-reported loss delta. The cap limits a single report's
 * contribution to 1,000,000; any client can still forge reports, so the
 * counters these deltas feed are reported, not verified.
 */
function reportedLossDelta(value: unknown): number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_REPORTED_LOSS_DELTA
    ? value
    : 0;
}

/**
 * The deltas a received loss report adds to the browser-reported counters, or
 * `undefined` when the record is not a loss report. A delta that is not a safe
 * integer from 1 to 1,000,000 adds nothing.
 */
export function readClientLogLossReport(
  record: DiagnosticLogRecord
): ClientLogLossCounts | undefined {
  if (record.category !== 'STATE' || record.message !== CLIENT_LOG_LOSS_REPORT_MESSAGE) {
    return;
  }
  const context: Partial<Record<keyof ClientLogLossReportContext, unknown>> = record.context ?? {};
  return {
    lostLocally: reportedLossDelta(context.lostLocallySinceLastReport),
    unsentAtClose: reportedLossDelta(context.unsentAtCloseSinceLastReport),
  };
}
