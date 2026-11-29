import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { RawData } from 'ws';
import { RotatingLogFile } from '../../setup/rotatingLogFile';
import { emitExternalLogRecord, logger } from '../../setup/serverLogger';
import {
  createLogRecord,
  LOG_LINE_MAX_BYTES,
  parseClientLogRecord,
  stringifyLogRecord,
} from '../../shared/logRecords';
import type { DiagnosticLogRecord } from '../../shared-types';
import { SERVER_RELEASE_ID } from '../release';

const FIELDS = new Set(['level', 'line', 'sessionId', 'userAgent', 'pageUrl']);
export const CLIENT_LOG_QUOTA_WINDOW_MS = 60_000;
export const CLIENT_LOG_MESSAGES_PER_SOCKET_PER_WINDOW = 120;
export const CLIENT_LOG_BYTES_PER_SOCKET_PER_WINDOW = 256 * 1024;
/**
 * Process-wide sliding-window ceiling across all `/logs` sockets and reconnects.
 *
 * `client.log` keeps one 10 MiB active segment plus one 10 MiB `.1` rotation
 * (20 MiB total). Bounding admitted ingress (and written disk bytes) to 1 MiB
 * and 600 messages per sliding 60-second window carries full-fleet bursts
 * (`MAX_PLAYERS` = 100 -> 6 messages and ~10.2 KiB per pilot per minute) while
 * guaranteeing at least 10 minutes of retained evidence on disk even under
 * continuous saturation across reconnects and concurrent sockets.
 */
export const CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW = 600;
export const CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW = 1024 * 1024;
const QUEUE_MAX_BYTES = 256 * 1024;
const FLUSH_TIMEOUT_MS = 1000;

type Payload = {
  record: DiagnosticLogRecord;
  sessionId: string;
  userAgent?: string;
  pageUrl?: string;
};
type Quota = { startedAt: number; messages: number; bytes: number };
type QueuedLine = { value: string; bytes: number };
type ClientLogFrameResult = 'accepted' | 'invalid' | 'malformed' | 'rate-limited' | 'queue-full';
type ClientLogDiagnostics = {
  accepted: number;
  invalid: number;
  rateLimited: number;
  aggregateRateLimited: number;
  droppedRecords: number;
  clientReportedDroppedRecords: number;
  queuedBytes: number;
  writeErrors: number;
  lastWriteErrorAt?: string;
};

interface ClientLogIngressOptions {
  readonly windowMs?: number;
  readonly perSocketMessagesPerWindow?: number;
  readonly perSocketBytesPerWindow?: number;
  readonly aggregateMessagesPerWindow?: number;
  readonly aggregateBytesPerWindow?: number;
  readonly now?: () => number;
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive safe integer, received ${String(value)}`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, maxBytes: number): string | undefined {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > maxBytes) {
    return;
  }
  return Array.from(value, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 31 || (code >= 127 && code <= 159) || code === 8232 || code === 8233
      ? ' '
      : character;
  }).join('');
}

function sanitize(value: unknown): Payload | undefined {
  if (!isRecord(value) || Object.keys(value).some((key) => !FIELDS.has(key))) {
    return;
  }
  const line = value['line'];
  if (typeof line !== 'string' || Buffer.byteLength(line, 'utf8') > LOG_LINE_MAX_BYTES) {
    return;
  }
  const record = parseClientLogRecord(line);
  if (!record || value['level'] !== record.level) {
    return;
  }
  const sessionId = text(value['sessionId'] ?? 'unknown-session', 128);
  const userAgent = text(value['userAgent'], 512);
  const rawPageUrl = text(value['pageUrl'], 2048);
  let pageUrl: string | undefined;
  if (rawPageUrl != null && rawPageUrl !== '') {
    try {
      const url = new URL(rawPageUrl);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        pageUrl = `${url.origin}${url.pathname}`;
      }
    } catch {
      pageUrl = undefined;
    }
  }
  if (sessionId == null || sessionId === '') {
    return;
  }
  if (value['userAgent'] !== undefined && userAgent === undefined) {
    return;
  }
  if (value['pageUrl'] !== undefined && rawPageUrl === undefined) {
    return;
  }
  return {
    record,
    sessionId,
    ...(userAgent != null && userAgent !== '' ? { userAgent } : {}),
    ...(pageUrl ? { pageUrl } : {}),
  };
}

function rawFrameBytes(rawData: RawData | string): number {
  if (typeof rawData === 'string') {
    return Buffer.byteLength(rawData, 'utf8');
  }
  if (Buffer.isBuffer(rawData)) {
    return rawData.byteLength;
  }
  if (Array.isArray(rawData)) {
    let total = 0;
    for (const chunk of rawData) {
      total += chunk.byteLength;
    }
    return total;
  }
  return rawData.byteLength;
}

function decodeRawFrame(rawData: RawData | string): string {
  if (typeof rawData === 'string') {
    return rawData;
  }
  if (Buffer.isBuffer(rawData)) {
    return rawData.toString('utf8');
  }
  if (Array.isArray(rawData)) {
    return Buffer.concat(rawData).toString('utf8');
  }
  return Buffer.from(rawData).toString('utf8');
}

function receivedRecord(payload: Payload): DiagnosticLogRecord {
  const receivedAt = new Date().toISOString();
  return createLogRecord({
    ...payload.record,
    source: 'client',
    sessionId: payload.sessionId,
    receivedAt,
    receiverReleaseId: SERVER_RELEASE_ID,
    context: {
      ...payload.record.context,
      ...(payload.userAgent != null && payload.userAgent !== ''
        ? { userAgent: payload.userAgent }
        : {}),
      ...(payload.pageUrl != null && payload.pageUrl !== '' ? { pageUrl: payload.pageUrl } : {}),
    },
  });
}

export function createClientLogger(options: ClientLogIngressOptions = {}) {
  const windowMs = positiveInteger(options.windowMs ?? CLIENT_LOG_QUOTA_WINDOW_MS, 'windowMs');
  const perSocketMessagesLimit = positiveInteger(
    options.perSocketMessagesPerWindow ?? CLIENT_LOG_MESSAGES_PER_SOCKET_PER_WINDOW,
    'perSocketMessagesPerWindow'
  );
  const perSocketBytesLimit = positiveInteger(
    options.perSocketBytesPerWindow ?? CLIENT_LOG_BYTES_PER_SOCKET_PER_WINDOW,
    'perSocketBytesPerWindow'
  );
  const aggregateMessagesLimit = positiveInteger(
    options.aggregateMessagesPerWindow ?? CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW,
    'aggregateMessagesPerWindow'
  );
  const aggregateBytesLimit = positiveInteger(
    options.aggregateBytesPerWindow ?? CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW,
    'aggregateBytesPerWindow'
  );
  const nowFn = options.now ?? Date.now;

  const quotas = new WeakMap<object, Quota>();
  const aggregateTimestamps = new Float64Array(aggregateMessagesLimit);
  const aggregateEntryBytes = new Float64Array(aggregateMessagesLimit);
  let aggregateHead = 0;
  let aggregateSize = 0;
  let aggregateBytes = 0;
  let lastRawNow: number | null = null;
  let monotonicNow = 0;

  const queue: QueuedLine[] = [];
  let queuedBytes = 0;
  let drainPromise: Promise<void> | null = null;
  const clientLogFile = new RotatingLogFile('client.log');
  let accepted = 0;
  let invalid = 0;
  let rateLimited = 0;
  let aggregateRateLimited = 0;
  let droppedRecords = 0;
  let clientReportedDroppedRecords = 0;
  let writeErrors = 0;
  let lastWriteErrorAt: string | undefined;
  let writeFailureSinceFlush = false;
  let lastAggregateRateLimitWarnAt: number | null = null;
  let lastQueueErrorAt: number | null = null;
  let lastWriteErrorReportedAt: number | null = null;

  function currentTimeMs(): number {
    const raw = nowFn();
    if (!Number.isFinite(raw)) {
      return monotonicNow;
    }
    if (lastRawNow === null) {
      lastRawNow = raw;
      monotonicNow = raw;
      return monotonicNow;
    }
    if (raw >= lastRawNow) {
      monotonicNow += raw - lastRawNow;
    }
    lastRawNow = raw;
    return monotonicNow;
  }

  function evictExpiredAggregate(now: number): void {
    while (aggregateSize > 0) {
      const oldest = aggregateTimestamps[aggregateHead] ?? 0;
      if (now - oldest < windowMs) {
        break;
      }
      aggregateBytes -= aggregateEntryBytes[aggregateHead] ?? 0;
      aggregateHead = (aggregateHead + 1) % aggregateMessagesLimit;
      aggregateSize -= 1;
    }
  }

  function reportAggregateRateLimit(now: number): void {
    if (lastAggregateRateLimitWarnAt !== null && now - lastAggregateRateLimitWarnAt < windowMs) {
      return;
    }
    lastAggregateRateLimitWarnAt = now;
    logger.warn('LOGGING', 'Aggregate client log ingress budget exceeded', {
      rateLimited,
      aggregateRateLimited,
      windowMs,
      aggregateMessagesLimit,
      aggregateBytesLimit,
    });
  }

  function rejectIfOverQuota(source: object, now: number, rawBytes: number): boolean {
    evictExpiredAggregate(now);
    const existing = quotas.get(source);
    const activeSocket = existing && now - existing.startedAt < windowMs ? existing : undefined;
    const currentSocketMessages = activeSocket ? activeSocket.messages : 0;
    const currentSocketBytes = activeSocket ? activeSocket.bytes : 0;

    if (
      currentSocketMessages + 1 > perSocketMessagesLimit ||
      currentSocketBytes + rawBytes > perSocketBytesLimit
    ) {
      rateLimited += 1;
      return true;
    }
    if (
      aggregateSize + 1 > aggregateMessagesLimit ||
      aggregateBytes + rawBytes > aggregateBytesLimit
    ) {
      rateLimited += 1;
      aggregateRateLimited += 1;
      reportAggregateRateLimit(now);
      return true;
    }
    return false;
  }

  function commitQuotaCharge(
    source: object,
    now: number,
    socketBytes: number,
    aggregateChargeBytes: number
  ): void {
    let quota = quotas.get(source);
    if (!quota || now - quota.startedAt >= windowMs) {
      quota = { startedAt: now, messages: 0, bytes: 0 };
      quotas.set(source, quota);
    }
    quota.messages += 1;
    quota.bytes += socketBytes;

    const tail = (aggregateHead + aggregateSize) % aggregateMessagesLimit;
    aggregateTimestamps[tail] = now;
    aggregateEntryBytes[tail] = aggregateChargeBytes;
    aggregateSize += 1;
    aggregateBytes += aggregateChargeBytes;
  }

  function reportWriteFailure(error: unknown, recordDropped = false): void {
    writeFailureSinceFlush = true;
    writeErrors += 1;
    if (recordDropped) {
      droppedRecords += 1;
    }
    lastWriteErrorAt = new Date().toISOString();
    const now = currentTimeMs();
    if (lastWriteErrorReportedAt !== null && now - lastWriteErrorReportedAt < windowMs) {
      return;
    }
    lastWriteErrorReportedAt = now;
    logger.error('LOGGING', 'Failed to write forwarded client log', { error });
  }

  async function drain(): Promise<void> {
    const filePath = clientLogFile.path;
    try {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
    } catch (error) {
      reportWriteFailure(error);
    }
    while (queue.length > 0) {
      const line = queue.shift();
      if (!line) {
        continue;
      }
      try {
        await clientLogFile.rotateFor(line.bytes);
        await fs.appendFile(filePath, line.value, 'utf8');
        clientLogFile.recordWritten(line.bytes);
      } catch (error) {
        reportWriteFailure(error, true);
      } finally {
        queuedBytes -= line.bytes;
      }
    }
  }

  function startDrain(): void {
    if (drainPromise) {
      return;
    }
    const current = drain().catch(reportWriteFailure);
    drainPromise = current;
    void current.finally(() => {
      if (drainPromise === current) {
        drainPromise = null;
      }
      if (queue.length > 0) {
        startDrain();
      }
    });
  }

  function logClientFrame(rawData: RawData | string, source: object): ClientLogFrameResult {
    const now = currentTimeMs();
    const bytes = rawFrameBytes(rawData);
    if (rejectIfOverQuota(source, now, bytes)) {
      return 'rate-limited';
    }
    let message: unknown;
    try {
      message = JSON.parse(decodeRawFrame(rawData));
    } catch {
      commitQuotaCharge(source, now, bytes, bytes);
      invalid += 1;
      return 'malformed';
    }
    if (
      typeof message !== 'object' ||
      message === null ||
      Array.isArray(message) ||
      !('type' in message) ||
      message.type !== 'clientLog'
    ) {
      commitQuotaCharge(source, now, bytes, bytes);
      invalid += 1;
      return 'invalid';
    }
    const payload = sanitize('data' in message ? message.data : undefined);
    if (!payload) {
      commitQuotaCharge(source, now, bytes, bytes);
      invalid += 1;
      return 'invalid';
    }
    const record = receivedRecord(payload);
    const value = `${stringifyLogRecord(record)}\n`;
    const writtenBytes = Buffer.byteLength(value, 'utf8');
    const effectiveAggregateBytes = Math.max(bytes, writtenBytes);
    if (aggregateBytes + effectiveAggregateBytes > aggregateBytesLimit) {
      rateLimited += 1;
      aggregateRateLimited += 1;
      reportAggregateRateLimit(now);
      return 'rate-limited';
    }
    commitQuotaCharge(source, now, bytes, effectiveAggregateBytes);

    if (
      record.category === 'STATE' &&
      record.message === 'Client log records dropped before delivery' &&
      typeof record.context?.['droppedSinceLastReport'] === 'number'
    ) {
      const reported = record.context['droppedSinceLastReport'];
      if (Number.isSafeInteger(reported) && reported > 0 && reported <= 1_000_000) {
        clientReportedDroppedRecords += reported;
      }
    }
    if (
      record.level === 'warn' ||
      record.level === 'error' ||
      (record.level === 'info' && record.category === 'STATE')
    ) {
      emitExternalLogRecord(record);
    }
    if (queuedBytes + writtenBytes > QUEUE_MAX_BYTES) {
      droppedRecords += 1;
      if (lastQueueErrorAt === null || now - lastQueueErrorAt >= windowMs) {
        lastQueueErrorAt = now;
        logger.error('LOGGING', 'Client log queue full; dropping forwarded logs', {
          droppedRecords,
        });
      }
      return 'queue-full';
    }
    accepted += 1;
    queue.push({ value, bytes: writtenBytes });
    queuedBytes += writtenBytes;
    startDrain();
    return 'accepted';
  }

  async function flushPending(timeoutMs = FLUSH_TIMEOUT_MS): Promise<boolean> {
    const boundedTimeoutMs = Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs) : FLUSH_TIMEOUT_MS;
    const pending = drainPromise;
    if (!pending) {
      const succeeded = !writeFailureSinceFlush;
      writeFailureSinceFlush = false;
      return succeeded;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const completed = await Promise.race([
        pending.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), boundedTimeoutMs);
        }),
      ]);
      if (!completed) {
        reportWriteFailure(
          new Error(`Forwarded client log flush timed out after ${boundedTimeoutMs} ms`)
        );
        return false;
      }
      const succeeded = !writeFailureSinceFlush;
      writeFailureSinceFlush = false;
      return succeeded;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  function getDiagnostics(): ClientLogDiagnostics {
    return {
      accepted,
      invalid,
      rateLimited,
      aggregateRateLimited,
      droppedRecords,
      clientReportedDroppedRecords,
      queuedBytes,
      writeErrors,
      ...(lastWriteErrorAt != null && lastWriteErrorAt !== '' ? { lastWriteErrorAt } : {}),
    };
  }

  return {
    logClientFrame,
    flushPending,
    getDiagnostics,
  };
}

export const ClientLogger = createClientLogger();
