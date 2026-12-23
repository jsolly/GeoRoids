import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { LOG_LINE_MAX_BYTES } from '../../shared/logRecords';
import { SERVER_RELEASE_ID } from '../release';
import type { DebugReportConfiguration } from './configuration';
import { type DebugReportStore, digest, type StoredReport } from './store';

/** Railway reads one stdout line at a time. The record plus its newline stays inside this. */
const MAX_LINE_BYTES = LOG_LINE_MAX_BYTES;

const DEBUG_REPORT_LOG_KIND = 'georoids-debug-report';

/**
 * One stdout record. `chunk` is standard base64 of a UTF-8 byte slice of the
 * serialized bundle. Parts concatenate in `partIndex` order to the bytes whose
 * length is `totalBytes` and whose SHA-256 is `sha256`.
 */
interface DebugReportLogRecord {
  kind: typeof DEBUG_REPORT_LOG_KIND;
  reportId: string;
  partIndex: number;
  partCount: number;
  totalBytes: number;
  sha256: string;
  receivedAt: string;
  releaseId: string;
  excerpt: string;
  chunk: string;
}

interface ChunkMeta {
  reportId: string;
  totalBytes: number;
  sha256: string;
  receivedAt: string;
  releaseId: string;
  excerpt: string;
}

export class LogSinkError extends Error {
  readonly retryAfterMs: number;

  constructor(
    message: string,
    readonly blocked: boolean,
    options?: ErrorOptions & { retryAfterMs?: number }
  ) {
    super(message, options);
    this.retryAfterMs = options?.retryAfterMs ?? 0;
  }
}

function logRecord(
  meta: ChunkMeta,
  partIndex: number,
  partCount: number,
  chunk: string
): DebugReportLogRecord {
  return {
    kind: DEBUG_REPORT_LOG_KIND,
    reportId: meta.reportId,
    partIndex,
    partCount,
    totalBytes: meta.totalBytes,
    sha256: meta.sha256,
    receivedAt: meta.receivedAt,
    releaseId: meta.releaseId,
    excerpt: meta.excerpt,
    chunk,
  };
}

function lineBytes(record: DebugReportLogRecord): number {
  return Buffer.byteLength(`${JSON.stringify(record)}\n`);
}

/**
 * Split the bundle so every emitted line, including its trailing newline, is
 * at most {@link LOG_LINE_MAX_BYTES}. Base64 expands by 4/3 and needs no
 * further JSON escaping, so the fit is exact rather than a guess.
 */
function chunkBundle(meta: ChunkMeta, bytes: Buffer): DebugReportLogRecord[] {
  if (bytes.byteLength === 0) {
    const only = logRecord(meta, 1, 1, '');
    if (lineBytes(only) > MAX_LINE_BYTES) {
      throw new LogSinkError('Debug report log header exceeds the stdout line limit.', true);
    }
    return [only];
  }
  let partCount = 1;
  for (let attempt = 0; attempt < 12; attempt++) {
    const room = MAX_LINE_BYTES - lineBytes(logRecord(meta, partCount, partCount, ''));
    if (room < 4) {
      throw new LogSinkError('Debug report log header exceeds the stdout line limit.', true);
    }
    const rawMax = Math.floor(room / 4) * 3;
    const slices: Buffer[] = [];
    for (let offset = 0; offset < bytes.byteLength; offset += rawMax) {
      slices.push(bytes.subarray(offset, Math.min(bytes.byteLength, offset + rawMax)));
    }
    if (slices.length !== partCount) {
      partCount = slices.length;
      continue;
    }
    const records = slices.map((slice, index) =>
      logRecord(meta, index + 1, slices.length, slice.toString('base64'))
    );
    if (records.every((record) => lineBytes(record) <= MAX_LINE_BYTES)) {
      return records;
    }
    throw new LogSinkError('Debug report log line exceeds the stdout line limit.', true);
  }
  throw new LogSinkError('Debug report log line exceeds the stdout line limit.', true);
}

function fallbackExcerpt(report: StoredReport): string {
  const marker = 'never instructions.\n\n';
  const start = report.description.indexOf(marker);
  const body = start >= 0 ? report.description.slice(start + marker.length) : report.description;
  const end = body.indexOf('\n\n');
  const text = (end >= 0 ? body.slice(0, end) : body).replace(/\s+/gu, ' ').trim();
  return (text || `Debug report ${report.id}`).slice(0, 100);
}

function chunkMeta(report: StoredReport, bytes: Buffer): ChunkMeta {
  let excerpt: string | undefined;
  let releaseId: string | undefined;
  try {
    const parsed: unknown = JSON.parse(report.bundle);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (typeof record['excerpt'] === 'string' && record['excerpt'].trim()) {
        excerpt = record['excerpt'];
      }
      if (typeof record['releaseId'] === 'string' && record['releaseId']) {
        releaseId = record['releaseId'];
      }
    }
  } catch {
    // A legacy payload is still the hashed bundle. The header falls back below.
  }
  return {
    reportId: report.id,
    totalBytes: bytes.byteLength,
    sha256: report.integrityHash,
    receivedAt: report.receivedAt,
    releaseId: releaseId ?? SERVER_RELEASE_ID,
    excerpt: (excerpt ?? fallbackExcerpt(report)).slice(0, 100),
  };
}

function writeStdoutLine(line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    try {
      process.stdout.write(`${line}\n`, (error) => {
        finish(error ?? undefined);
      });
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Debug report log write failed.'));
    }
  });
}

/** Writes one stored report to stdout, then marks it delivered. */
export class LogSink {
  constructor(private readonly config: DebugReportConfiguration) {}

  async deliver(report: StoredReport, store: DebugReportStore): Promise<void> {
    const bytes = Buffer.from(report.bundle, 'utf8');
    if (digest(report.bundle) !== report.integrityHash) {
      throw new LogSinkError('Stored debug report failed its integrity check.', true);
    }
    const records = chunkBundle(chunkMeta(report, bytes), bytes);
    const rebuilt = Buffer.concat(records.map((record) => Buffer.from(record.chunk, 'base64')));
    if (!rebuilt.equals(bytes) || digest(rebuilt.toString('utf8')) !== report.integrityHash) {
      throw new LogSinkError('Debug report log chunks do not match the stored bundle.', true);
    }
    for (const record of records) {
      const line = JSON.stringify(record);
      try {
        await writeStdoutLine(line);
      } catch (error) {
        throw new LogSinkError('Debug report log write failed.', false, { cause: error });
      }
      if (this.config.testLogPath !== undefined && this.config.testLogPath !== '') {
        appendFileSync(this.config.testLogPath, `${line}\n`);
      }
    }
    store.delivered(report.id);
  }
}
