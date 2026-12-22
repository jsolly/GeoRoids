import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync, statfsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sanitizeDebugDiagnostics } from '../../shared/debugReports';
import type {
  DebugJsonValue,
  DebugReportReceipt,
  DebugReportState,
  DebugReportSubmission,
} from '../../shared-types';
import { SERVER_RELEASE_ID } from '../release';
import type { DebugReportConfiguration } from './configuration';

export class ReportStoreError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
  }
}
export interface StoredReport {
  id: string;
  state: DebugReportState;
  receivedAt: string;
  bundle: string;
  integrityHash: string;
  description: string;
  attempts: number;
}
export interface QueueDiagnostics {
  /**
   * Null means the depth is unknown, not empty: the store failed to answer, or
   * the worker has not reported yet. Reporting zero for an unmeasured queue
   * tells an operator reading `/health` that the queue is drained when its depth
   * is in fact unknown. Nothing automated asserts these two fields: the
   * production sanity receipt fetches `/health` but reads only `world.*`, so a
   * wrong depth here is read by a person during an incident, not caught by a
   * check.
   */
  pending: number | null;
  blocked: number | null;
  oldestPendingAt: string | null;
  lastError: string | null;
}
export const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
function rowString(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error('Invalid debug report store row');
  }
  return value;
}
function rowNumber(row: Record<string, unknown>, key: string): number {
  const value = row[key];
  if (typeof value !== 'number') {
    throw new Error('Invalid debug report store count');
  }
  return value;
}
function stateOf(value: unknown): DebugReportState {
  if (value === 'pending' || value === 'blocked' || value === 'delivered') {
    return value;
  }
  throw new Error('Invalid debug report delivery state');
}
/**
 * Only the report worker opens this SQLite connection, and the connection
 * enforces it: `locking_mode=EXCLUSIVE` holds the database lock from the first
 * access until `close()`, so a second connection -- an orphaned or overlapping
 * worker thread -- cannot read, claim or deliver a row; it fails to open with
 * `database is locked`. Nothing waits for the lock (no busy timeout), because
 * a second connection is a defect to surface, not a condition to survive.
 * `DebugReportWorker` constructs a replacement only after its predecessor's
 * `exit`, which is when Node has closed the predecessor's connection.
 */
export class DebugReportStore {
  private readonly db: DatabaseSync;
  private lastError: string | null = null;
  private readonly databaseBytes: number;
  constructor(private readonly config: DebugReportConfiguration) {
    mkdirSync(dirname(config.path), { recursive: true });
    this.databaseBytes = config.limits?.databaseBytes ?? 128 * 1024 * 1024;
    this.db = new DatabaseSync(config.path);
    try {
      // First, before anything reads the file, so the lock covers every access.
      this.db.exec('PRAGMA locking_mode=EXCLUSIVE');
      const pageRow = this.db.prepare('PRAGMA page_size').get();
      const pageSize = pageRow ? rowNumber(pageRow, 'page_size') : 4096;
      this.db.exec(`PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        PRAGMA wal_autocheckpoint=256; PRAGMA journal_size_limit=16777216;
        PRAGMA max_page_count=${Math.max(1, Math.floor(this.databaseBytes / pageSize))};
        CREATE TABLE IF NOT EXISTS reports (
          id TEXT PRIMARY KEY, input_hash TEXT NOT NULL, receipt_hash TEXT NOT NULL,
          state TEXT NOT NULL, received_at TEXT NOT NULL, payload TEXT,
          description TEXT, integrity_hash TEXT NOT NULL, commands TEXT,
          task_id TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS reports_due ON reports(state,next_at);
        CREATE TABLE IF NOT EXISTS rate_counters (
          scope TEXT NOT NULL, bucket INTEGER NOT NULL, count INTEGER NOT NULL,
          PRIMARY KEY(scope,bucket)
        );`);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  accept(
    submission: DebugReportSubmission,
    address: string,
    health: DebugJsonValue,
    now = Date.now()
  ): DebugReportReceipt {
    const inputHash = digest(JSON.stringify(submission));
    const receiptHash = digest(submission.receiptToken);
    const duplicate = this.db
      .prepare('SELECT input_hash,receipt_hash,state FROM reports WHERE id=?')
      .get(submission.id);
    if (duplicate) {
      if (duplicate['input_hash'] !== inputHash || duplicate['receipt_hash'] !== receiptHash) {
        throw new ReportStoreError(
          409,
          'This report identity was already used for different content.'
        );
      }
      return { id: submission.id, state: stateOf(duplicate['state']) };
    }
    this.checkCapacity();
    const hour = Math.floor(now / 3_600_000);
    const day = Math.floor(now / 86_400_000);
    const limits = [
      [`address:${digest(address)}`, hour, 3],
      ['global', day, 30],
    ] satisfies [string, number, number][];
    const rejectIfLimited = (): void => {
      for (const [scope, bucket, maximum] of limits) {
        const counter = this.db
          .prepare('SELECT count FROM rate_counters WHERE scope=? AND bucket=?')
          .get(scope, bucket);
        if (counter && rowNumber(counter, 'count') >= maximum) {
          throw new ReportStoreError(
            429,
            'Debug report submission limit reached. Keep your local copy and try later.'
          );
        }
      }
    };
    // Reserve the expensive attempt durably before sanitizing. Failed redaction or
    // later storage checks spend the same budget, including across process restarts.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      rejectIfLimited();
      for (const [scope, bucket] of limits) {
        this.db
          .prepare(
            'INSERT INTO rate_counters(scope,bucket,count) VALUES(?,?,1) ON CONFLICT(scope,bucket) DO UPDATE SET count=count+1'
          )
          .run(scope, bucket);
      }
      this.db
        .prepare(
          "DELETE FROM rate_counters WHERE (scope='global' AND bucket<?) OR (scope!='global' AND bucket<?)"
        )
        .run(day - 1, hour - 1);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    const receivedAt = new Date(now).toISOString();
    const secrets = [submission.receiptToken];
    const diagnostics = sanitizeDebugDiagnostics(submission.diagnostics, secrets);
    const safeHealth = sanitizeDebugDiagnostics(
      { state: { serverHealth: health }, recentLogs: [] },
      secrets
    );
    // The receipt token is the status capability. It must not ride along in stdout.
    const playerDescription = submission.description.replaceAll(submission.receiptToken, '*');
    const collapsed = playerDescription.replace(/\s+/gu, ' ').trim();
    const excerpt = (collapsed || `Debug report ${submission.id}`).slice(0, 100);
    const bundle = JSON.stringify({
      version: 1,
      id: submission.id,
      submittedAt: submission.submittedAt,
      receivedAt,
      releaseId: SERVER_RELEASE_ID,
      excerpt,
      description: playerDescription,
      diagnostics,
      serverHealth: safeHealth.state['serverHealth'],
    });
    const integrityHash = digest(bundle);
    const description = playerDescription;
    const storedBytes = Buffer.byteLength(bundle) + Buffer.byteLength(description);
    this.checkCapacity(storedBytes);
    const pending = this.db
      .prepare(
        `SELECT COALESCE(SUM(
            COALESCE(length(CAST(payload AS BLOB)),0)
            + COALESCE(length(CAST(commands AS BLOB)),0)
            + COALESCE(length(CAST(description AS BLOB)),0)
          ),0) AS bytes, COUNT(*) AS count
          FROM reports WHERE payload IS NOT NULL`
      )
      .get();
    if (
      !pending ||
      rowNumber(pending, 'bytes') + storedBytes >
        (this.config.limits?.pendingBytes ?? 100 * 1024 * 1024) ||
      rowNumber(pending, 'count') >= (this.config.limits?.pendingCount ?? 200)
    ) {
      throw new ReportStoreError(
        503,
        'Debug report storage is full. Keep your local copy and try later.'
      );
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          'INSERT INTO reports(id,input_hash,receipt_hash,state,received_at,payload,description,integrity_hash) VALUES(?,?,?,?,?,?,?,?)'
        )
        .run(
          submission.id,
          inputHash,
          receiptHash,
          'pending',
          receivedAt,
          bundle,
          description,
          integrityHash
        );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.checkpoint();
    return { id: submission.id, state: 'pending' };
  }

  status(id: string, token: string): DebugReportReceipt | null {
    const row = this.db.prepare('SELECT receipt_hash,state FROM reports WHERE id=?').get(id);
    if (!row) {
      return null;
    }
    const actual = Buffer.from(digest(token));
    const expected = Buffer.from(rowString(row, 'receipt_hash'));
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return null;
    }
    return { id, state: stateOf(row['state']) };
  }
  next(now = Date.now()): StoredReport | null {
    const row = this.db
      .prepare(
        "SELECT * FROM reports WHERE state!='delivered' AND next_at<=? ORDER BY received_at LIMIT 1"
      )
      .get(now);
    if (!row) {
      return null;
    }
    return {
      id: rowString(row, 'id'),
      state: stateOf(row['state']),
      receivedAt: rowString(row, 'received_at'),
      bundle: rowString(row, 'payload'),
      integrityHash: rowString(row, 'integrity_hash'),
      description: typeof row['description'] === 'string' ? row['description'] : '',
      attempts: rowNumber(row, 'attempts'),
    };
  }
  defer(id: string, blocked: boolean, message: string, nextAt: number): void {
    this.lastError = message;
    this.db
      .prepare('UPDATE reports SET state=?,attempts=attempts+1,next_at=? WHERE id=?')
      .run(blocked ? 'blocked' : 'pending', nextAt, id);
    this.checkpoint();
  }
  delivered(id: string): void {
    this.db
      .prepare(
        "UPDATE reports SET state='delivered',payload=NULL,description=NULL,commands=NULL WHERE id=?"
      )
      .run(id);
    this.lastError = null;
    this.db.exec('PRAGMA incremental_vacuum');
    this.checkpoint();
  }
  diagnostics(): QueueDiagnostics {
    const row = this.db
      .prepare(
        "SELECT COALESCE(SUM(state='pending'),0) AS pending,COALESCE(SUM(state='blocked'),0) AS blocked,MIN(CASE WHEN state!='delivered' THEN received_at END) AS oldest FROM reports"
      )
      .get();
    if (!row) {
      throw new Error('Missing debug queue statistics');
    }
    return {
      pending: rowNumber(row, 'pending'),
      blocked: rowNumber(row, 'blocked'),
      oldestPendingAt: typeof row['oldest'] === 'string' ? row['oldest'] : null,
      lastError: this.lastError,
    };
  }
  private checkCapacity(incomingBytes = 0): void {
    const stats = statfsSync(dirname(this.config.path));
    if (
      stats.bavail * stats.bsize <
      (this.config.limits?.minimumFreeBytes ?? 256 * 1024 * 1024) + incomingBytes * 2
    ) {
      throw new ReportStoreError(503, 'Insufficient space to save debug reports.');
    }
    let wal = 0;
    try {
      wal = statSync(`${this.config.path}-wal`).size;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    }
    if (wal > 16 * 1024 * 1024) {
      this.checkpoint();
      wal = statSync(`${this.config.path}-wal`).size;
    }
    const freePages = this.db.prepare('PRAGMA freelist_count').get();
    const reusableBytes = freePages
      ? rowNumber(freePages, 'freelist_count') *
        rowNumber(this.db.prepare('PRAGMA page_size').get() ?? {}, 'page_size')
      : 0;
    if (
      (statSync(this.config.path).size >= this.databaseBytes && reusableBytes < incomingBytes) ||
      wal > 16 * 1024 * 1024
    ) {
      throw new ReportStoreError(503, 'Debug report database is full.');
    }
  }
  private checkpoint(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
  close(): void {
    this.checkpoint();
    this.db.close();
  }
}
