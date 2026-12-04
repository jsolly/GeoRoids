import {
  CLIENT_LOG_LOSS_REPORT_MESSAGE,
  type ClientLogLossCounts,
  clientLogLossReportContext,
  createLogRecord,
  LOG_LINE_MAX_BYTES,
  parseLogRecord,
  stringifyLogRecord,
} from '../../shared/logRecords';
import { getClientReleaseId } from './buildInfo';
import { getClientLogContext } from './clientLogContext';
import { logsWebSocketUrlFromGameplay } from './logsWebSocketUrl';

/*
 * Delivery contract: best effort, with no receipt.
 *
 * The receiver sends no acknowledgement, so handing a record to
 * `WebSocket.send` is not delivery. The forwarder owns a record only until that
 * handoff; afterwards it can still be lost without any acknowledgement:
 *
 * - in the browser's send buffer, when the socket closes first. The forwarder
 *   observes this from `bufferedAmount` at close and counts the newest handed
 *   records that cover it as unsent at close;
 * - in transit or in the receiver's socket buffer, which neither side observes;
 * - at the receiver, which counts its own rate-limit closures, frames discarded
 *   after it ended a socket, full-queue drops and failed writes
 *   (`server/services/ClientLogger.ts`).
 *
 * Before the handoff, records lost to the bounded queue are counted as lost
 * locally. Both browser counts travel to the receiver in the next loss report
 * (`CLIENT_LOG_LOSS_REPORT_MESSAGE`), on the socket open when they are counted
 * or else the next one to open; records still queued when the forwarder stops
 * or the page unloads are discarded uncounted. See docs/diagnostics.md
 * "Boundaries and loss".
 */

type QueuedLine = { line: string; bytes: number };
/** One wire frame handed to a socket, and the loss counts it reported, if it is a loss report. */
type Handoff = { wireBytes: number; lostLocally: number; unsentAtClose: number };
type SocketHandoffs = { entries: Handoff[]; bytes: number };

let ws: WebSocket | null = null;
let messageQueue: QueuedLine[] = [];
let queuedBytes = 0;
let reconnectTimer: number | null = null;
let handshakeTimer: number | null = null;
let isInitialized = false;
let lostLocallyCount = 0;
let reportedLostLocallyCount = 0;
let unsentAtCloseCount = 0;
let reportedUnsentAtCloseCount = 0;
let handedToSocketCount = 0;
const handoffsBySocket = new WeakMap<WebSocket, SocketHandoffs>();
let transportFailureReported = false;
let lastSocketAttemptAt = 0;

const MAX_QUEUE_BYTES = 256 * 1024;
export const MIN_SOCKET_GAP_MS = 5000;
const HANDSHAKE_TIMEOUT_MS = 10_000;
const MAX_SOCKET_BUFFERED_BYTES = 64 * 1024;

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function normalizeLine(line: string): QueuedLine {
  let normalized = line;
  if (byteLength(normalized) > LOG_LINE_MAX_BYTES) {
    const parsed = parseLogRecord(line);
    normalized = stringifyLogRecord(
      createLogRecord({
        timestamp: parsed?.timestamp ?? new Date().toISOString(),
        source: 'client',
        level: parsed?.level ?? 'warn',
        releaseId: parsed?.releaseId ?? getClientReleaseId(),
        category: parsed?.category ?? 'LOG_FORWARD',
        message: parsed?.message ?? 'Oversized client log record',
        context: { truncated: true },
        ...getClientLogContext(),
      })
    );
  }
  return { line: normalized, bytes: byteLength(normalized) };
}

function enqueue(item: QueuedLine): void {
  if (item.bytes > MAX_QUEUE_BYTES) {
    lostLocallyCount++;
    return;
  }
  while (queuedBytes + item.bytes > MAX_QUEUE_BYTES && messageQueue.length > 0) {
    const dropped = messageQueue.shift();
    queuedBytes -= dropped?.bytes ?? 0;
    lostLocallyCount++;
  }
  messageQueue.push(item);
  queuedBytes += item.bytes;
  if (lostLocallyCount % 100 === 1) {
    reportTransportFailure('Client log queue lost records before handing them to a socket', {
      lostLocallyCount,
      queuedBytes,
    });
  }
}

function reportTransportFailure(message: string, context?: Record<string, unknown>): void {
  if (transportFailureReported) {
    return;
  }
  transportFailureReported = true;
  try {
    console.error(`[LOG_FORWARD] ${message}`, context ?? {});
  } catch {
    // A broken console must not interrupt gameplay.
  }
}

function clearHandshakeTimer(): void {
  if (handshakeTimer !== null) {
    clearTimeout(handshakeTimer);
    handshakeTimer = null;
  }
}

function getLogsWebSocketUrl(): string {
  return logsWebSocketUrlFromGameplay(
    import.meta.env.VITE_WEBSOCKET_URL,
    location.host || location.hostname || 'localhost:3001',
    location.protocol === 'https:'
  );
}

function unreportedLosses(): ClientLogLossCounts {
  return {
    lostLocally: lostLocallyCount - reportedLostLocallyCount,
    unsentAtClose: unsentAtCloseCount - reportedUnsentAtCloseCount,
  };
}

function pendingDelivery(): boolean {
  const losses = unreportedLosses();
  return messageQueue.length > 0 || losses.lostLocally !== 0 || losses.unsentAtClose !== 0;
}

/**
 * Remembers a frame handed to `socket`. Older frames are dropped from the
 * record once the newer ones alone cover `bufferedAmount`: those older bytes
 * have left the browser's send buffer.
 */
function recordHandoff(socket: WebSocket, handoff: Handoff): void {
  let handoffs = handoffsBySocket.get(socket);
  if (!handoffs) {
    handoffs = { entries: [], bytes: 0 };
    handoffsBySocket.set(socket, handoffs);
  }
  handoffs.entries.push(handoff);
  handoffs.bytes += handoff.wireBytes;
  let oldest = handoffs.entries[0];
  while (oldest && handoffs.bytes - oldest.wireBytes >= socket.bufferedAmount) {
    handoffs.entries.shift();
    handoffs.bytes -= oldest.wireBytes;
    oldest = handoffs.entries[0];
  }
}

/**
 * Counts the handed records a closed socket never transmitted: the newest
 * frames that cover its final `bufferedAmount`, which per the WebSocket
 * standard does not reset when the connection closes. A loss report among
 * them returns its counts to the unreported total.
 */
function accountClosedSocket(socket: WebSocket): void {
  const handoffs = handoffsBySocket.get(socket);
  handoffsBySocket.delete(socket);
  let untransmitted = socket.bufferedAmount;
  if (!handoffs || untransmitted <= 0) {
    return;
  }
  for (let index = handoffs.entries.length - 1; index >= 0 && untransmitted > 0; index--) {
    const handoff = handoffs.entries[index];
    if (!handoff) {
      break;
    }
    untransmitted -= handoff.wireBytes;
    unsentAtCloseCount++;
    reportedLostLocallyCount -= handoff.lostLocally;
    reportedUnsentAtCloseCount -= handoff.unsentAtClose;
  }
  reportTransportFailure('Log transport closed before sending handed records', {
    unsentAtCloseCount,
  });
}

function transportBusy(): boolean {
  return (
    ws?.readyState === WebSocket.OPEN ||
    ws?.readyState === WebSocket.CONNECTING ||
    ws?.readyState === WebSocket.CLOSING
  );
}

function scheduleReconnect(): void {
  if (!isInitialized || reconnectTimer !== null || transportBusy() || !pendingDelivery()) {
    return;
  }
  const elapsed = lastSocketAttemptAt === 0 ? MIN_SOCKET_GAP_MS : Date.now() - lastSocketAttemptAt;
  const delay = Math.max(0, MIN_SOCKET_GAP_MS - elapsed);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, delay);
}

function retireSocket(socket: WebSocket): void {
  if (ws !== socket) {
    return;
  }
  clearHandshakeTimer();
  ws = null;
  socket.onopen = null;
  socket.onerror = null;
  // A retired socket still flushes its send buffer before closing; count what it could not.
  socket.onclose = () => {
    accountClosedSocket(socket);
    reportAfterClose();
  };
  try {
    socket.close();
  } catch (error) {
    reportTransportFailure('Failed to close retired log transport; reconnecting', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  scheduleReconnect();
}

function wirePayload(item: QueuedLine): string {
  const record = parseLogRecord(item.line);
  const context = getClientLogContext();
  return JSON.stringify({
    type: 'clientLog',
    timestamp: Date.now(),
    data: {
      sessionId: record?.sessionId ?? context.sessionId,
      level: record?.level ?? 'info',
      line: item.line,
      userAgent: navigator.userAgent,
      pageUrl: `${location.origin}${location.pathname}`,
    },
  });
}

/**
 * Hands one record to the socket. `true` means only that `send` accepted it,
 * not that the receiver did; see the delivery contract above.
 */
function handToSocket(
  socket: WebSocket,
  item: QueuedLine,
  reported: ClientLogLossCounts = { lostLocally: 0, unsentAtClose: 0 }
): boolean {
  if (socket.bufferedAmount > MAX_SOCKET_BUFFERED_BYTES) {
    reportTransportFailure('Log transport backpressure; retaining records for reconnect', {
      bufferedBytes: socket.bufferedAmount,
    });
    retireSocket(socket);
    return false;
  }
  try {
    const payload = wirePayload(item);
    socket.send(payload);
    handedToSocketCount++;
    recordHandoff(socket, { wireBytes: byteLength(payload), ...reported });
    transportFailureReported = false;
    return true;
  } catch (error) {
    reportTransportFailure('Failed to send client log; retaining it for reconnect', {
      error: error instanceof Error ? error.message : String(error),
    });
    retireSocket(socket);
    return false;
  }
}

function sendLossReport(socket: WebSocket): boolean {
  const losses = unreportedLosses();
  if (losses.lostLocally === 0 && losses.unsentAtClose === 0) {
    return true;
  }
  const item = normalizeLine(
    stringifyLogRecord(
      createLogRecord({
        timestamp: new Date().toISOString(),
        source: 'client',
        level: 'error',
        releaseId: getClientReleaseId(),
        category: 'STATE',
        message: CLIENT_LOG_LOSS_REPORT_MESSAGE,
        context: clientLogLossReportContext(
          {
            lostLocally: lostLocallyCount,
            unsentAtClose: unsentAtCloseCount,
            handedToSocket: handedToSocketCount,
          },
          losses
        ),
        ...getClientLogContext(),
      })
    )
  );
  if (!handToSocket(socket, item, losses)) {
    return false;
  }
  reportedLostLocallyCount += losses.lostLocally;
  reportedUnsentAtCloseCount += losses.unsentAtClose;
  return true;
}

function flushQueue(socket: WebSocket): void {
  while (messageQueue.length > 0) {
    if (ws !== socket || socket.readyState !== WebSocket.OPEN) {
      return;
    }
    const item = messageQueue[0];
    if (!item || !handToSocket(socket, item)) {
      return;
    }
    messageQueue.shift();
    queuedBytes -= item.bytes;
  }
}

/** Hands an open socket the unreported losses first, then the queued records. */
function deliverPending(socket: WebSocket): void {
  if (sendLossReport(socket)) {
    flushQueue(socket);
  }
}

/**
 * Reports what a socket's close just counted. A socket retired earlier can
 * finish closing after its replacement opened, so the losses go on that open
 * replacement; otherwise the next socket reports them.
 */
function reportAfterClose(): void {
  if (ws?.readyState === WebSocket.OPEN) {
    deliverPending(ws);
    return;
  }
  scheduleReconnect();
}

function connectWebSocket(): void {
  if (!isInitialized || transportBusy() || reconnectTimer !== null) {
    return;
  }
  if (lastSocketAttemptAt !== 0 && Date.now() - lastSocketAttemptAt < MIN_SOCKET_GAP_MS) {
    scheduleReconnect();
    return;
  }
  ws = null;

  try {
    lastSocketAttemptAt = Date.now();
    const socket = new WebSocket(getLogsWebSocketUrl());
    ws = socket;
    handshakeTimer = window.setTimeout(() => {
      if (ws === socket && socket.readyState === WebSocket.CONNECTING) {
        reportTransportFailure('Log transport handshake timed out; retaining queued records');
        retireSocket(socket);
      }
    }, HANDSHAKE_TIMEOUT_MS);
    socket.onopen = () => {
      if (ws === socket) {
        clearHandshakeTimer();
        transportFailureReported = false;
        deliverPending(socket);
      }
    };
    socket.onclose = (event) => {
      accountClosedSocket(socket);
      if (ws === socket) {
        clearHandshakeTimer();
        ws = null;
        reportTransportFailure('Log transport disconnected', {
          code: event.code,
          reason: event.reason,
        });
      }
      reportAfterClose();
    };
    socket.onerror = () => {
      if (ws === socket) {
        reportTransportFailure(
          'Log transport socket error; retaining queued records for reconnect'
        );
        retireSocket(socket);
      }
    };
  } catch (error) {
    clearHandshakeTimer();
    ws = null;
    reportTransportFailure('Failed to create log transport', {
      error: error instanceof Error ? error.message : String(error),
    });
    scheduleReconnect();
  }
}

export function startClientLogForwarder(): void {
  if (isInitialized) {
    return;
  }
  isInitialized = true;
  connectWebSocket();
}

export function stopClientLogForwarder(): void {
  isInitialized = false;
  clearHandshakeTimer();
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws) {
    const socket = ws;
    ws = null;
    socket.onopen = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch (error) {
      reportTransportFailure(
        'Failed to close log transport during stop; discarding queued records',
        {
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }
  messageQueue = [];
  queuedBytes = 0;
  reportedLostLocallyCount = lostLocallyCount;
  reportedUnsentAtCloseCount = unsentAtCloseCount;
  lastSocketAttemptAt = 0;
}

export function forwardLogToServer(line: string): void {
  const item = normalizeLine(line);
  if (ws?.readyState === WebSocket.OPEN && handToSocket(ws, item)) {
    return;
  }
  enqueue(item);
  scheduleReconnect();
}
