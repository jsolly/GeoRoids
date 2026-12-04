import { LOG_LINE_MAX_BYTES, parseClientLogRecord } from '../../shared/logRecords';

export interface ForwardedDiagnosticRecord {
  category?: string;
  level?: string;
  message?: string;
  context?: {
    attempt?: number;
    reportLimitReached?: boolean;
    error?: {
      message?: string;
      stack?: string;
      cause?: { message?: string; stack?: string };
    };
  };
}

export class FakeLogSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeLogSocket[] = [];
  static attempts = 0;
  static throwOnConstruct = false;

  readonly url: string;
  readyState = FakeLogSocket.CONNECTING;
  bufferedAmount = 0;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(url: string) {
    FakeLogSocket.attempts++;
    if (FakeLogSocket.throwOnConstruct) {
      throw new Error('log WebSocket failed');
    }
    this.url = url;
    FakeLogSocket.instances.push(this);
  }

  open(): void {
    this.readyState = FakeLogSocket.OPEN;
    this.onopen?.();
  }

  send(message: string): void {
    this.sent.push(message);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeLogSocket.CLOSED;
    this.onclose?.({ code: 1000, reason: 'closed' });
  }
}

export function installFakeLogSocket(): () => void {
  const originalGlobalWebSocket = globalThis.WebSocket;
  const originalWindowWebSocket = window.WebSocket;
  FakeLogSocket.instances = [];
  FakeLogSocket.attempts = 0;
  FakeLogSocket.throwOnConstruct = false;
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeLogSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeLogSocket,
  });
  return () => {
    Object.defineProperty(globalThis, 'WebSocket', {
      configurable: true,
      writable: true,
      value: originalGlobalWebSocket,
    });
    Object.defineProperty(window, 'WebSocket', {
      configurable: true,
      writable: true,
      value: originalWindowWebSocket,
    });
  };
}

export function readForwardedLogRecords(socket: FakeLogSocket): ForwardedDiagnosticRecord[] {
  return socket.sent.map((raw) => {
    const wire = JSON.parse(raw) as { type: string; data: { line: string } };
    if (wire.type !== 'clientLog') {
      throw new Error(`Expected clientLog envelope, received ${wire.type}`);
    }
    const byteLength = new TextEncoder().encode(wire.data.line).byteLength;
    if (byteLength > LOG_LINE_MAX_BYTES) {
      throw new Error(`Forwarded log exceeded ${LOG_LINE_MAX_BYTES} bytes (${byteLength})`);
    }
    const parsed = parseClientLogRecord(wire.data.line);
    if (!parsed) {
      throw new Error(`Forwarded line failed client log parsing: ${wire.data.line}`);
    }
    return JSON.parse(wire.data.line) as ForwardedDiagnosticRecord;
  });
}
