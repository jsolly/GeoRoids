import { Worker } from 'node:worker_threads';
import { logger } from '../../setup/serverLogger';
import { WorldStore } from './WorldStore';
import {
  CommitStats,
  type LoadedWorld,
  type WorldCheckpoint,
  type WorldPersistence,
  type WorldPersistenceDiagnostics,
  type WorldVolumeDiagnostics,
  WorldWriterUnreleasedError,
} from './worldPersistence';
import {
  deserializeWorkerError,
  type WorldStoreWorkerReply,
  type WorldStoreWorkerRequest,
} from './worldStoreWorkerProtocol';

/**
 * How long the worker gets to commit what it holds and close. Railway stops a
 * service ten seconds after SIGTERM: two go to the transports, 1.5 s to the
 * engine's wait for an in-flight commit, this to the worker, and the client
 * and server log flushes need a second each after it.
 */
const SHUTDOWN_TIMEOUT_MS = 3_500;
/** A batch that has not committed after this long is a hung worker, not a slow disk. */
const BATCH_STALL_TIMEOUT_MS = 30_000;
const STALL_WATCH_INTERVAL_MS = 5_000;
/** The engine coalesces flushes while one is pending; more than this means it is not draining. */
const MAX_PENDING_REQUESTS = 4;

/**
 * `terminate()` cannot interrupt a worker inside a synchronous SQLite call,
 * so a wedged writer must not be able to hold shutdown past its budget.
 * Resolves true when the thread released, false when the wait ran out; the
 * caller reports the latter so the process ends without joining the thread.
 */
function terminateWithin(worker: Worker, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = Number.isFinite(timeoutMs)
      ? setTimeout(() => resolve(false), timeoutMs)
      : undefined;
    deadline?.unref();
    const settle = (): void => {
      clearTimeout(deadline);
      resolve(true);
    };
    worker.terminate().then(settle, settle);
  });
}

interface PendingRequest {
  type: 'persist' | 'reset';
  /** Monotonic time the request was handed over, for the stall watchdog. */
  postedAt: number;
}

/**
 * `WorldPersistence` whose SQLite writer lives on a worker thread.
 *
 * The game thread opens the database once to load the saved world, then only
 * ever hands batches to the worker, so a commit and its fsync can never block
 * a simulation frame. Requests are applied in order and each is answered
 * once; a failure is reported once and the adapter stays failed, matching the
 * engine's fail-closed contract. A worker that stops answering is a failure
 * too: pending requests are watched, so the loop can never keep trusting
 * memory behind a dead writer.
 */
export class WorkerWorldPersistence implements WorldPersistence {
  private worker: Worker | undefined;
  private watchdog: NodeJS.Timeout | undefined;
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly idleWaiters: Array<() => void> = [];
  private readonly stats = new CommitStats();
  private failure: Error | undefined;
  private failureHandler: ((error: Error) => void) | undefined;
  private closing: Promise<void> | undefined;
  private readonly stallTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private volume: WorldVolumeDiagnostics = { status: 'pending' };

  constructor(
    private readonly path: string,
    options: { stallTimeoutMs?: number; shutdownTimeoutMs?: number } = {}
  ) {
    if (path === ':memory:') {
      throw new Error('An in-memory world cannot be shared with a worker thread');
    }
    // Both infinite on the manual loop: a test world waits for its writer however slow the disk
    // is, and its test runner bounds a hang.
    this.stallTimeoutMs = options.stallTimeoutMs ?? BATCH_STALL_TIMEOUT_MS;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  }

  /**
   * Read the saved world on this thread, then start the writer. Starting it
   * here, once the loading connection is closed, surfaces a worker that
   * cannot open the database before the first player joins.
   */
  load(): LoadedWorld {
    const store = new WorldStore(this.path);
    let loaded: LoadedWorld;
    try {
      loaded = store.load();
    } finally {
      store.close();
    }
    this.ensureWorker();
    return loaded;
  }

  persist(batch: WorldCheckpoint): void {
    this.send({
      type: 'persist',
      id: this.nextRequestId++,
      world: batch.world,
      economy: batch.economy,
      cooperative: batch.cooperative,
      sectors: batch.sectors,
      pilots: [...batch.pilots],
    });
  }

  reset(): void {
    this.send({ type: 'reset', id: this.nextRequestId++ });
  }

  onFailure(handler: (error: Error) => void): void {
    this.failureHandler = handler;
    if (this.failure) {
      handler(this.failure);
    }
  }

  whenIdle(): Promise<void> {
    if (this.pending.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  /** Commits everything handed over, then rejects if any request ever failed. */
  shutdown(): Promise<void> {
    if (this.closing !== undefined) {
      return this.closing;
    }
    this.stopWatchdog();
    const worker = this.worker;
    const failed = (): Promise<void> =>
      this.failure ? Promise.reject(this.failure) : Promise.resolve();
    if (!worker) {
      this.closing = failed();
      return this.closing;
    }
    if (this.failure) {
      const failure = this.failure;
      this.closing = terminateWithin(worker, this.shutdownTimeoutMs).then((released) => {
        throw released
          ? failure
          : new WorldWriterUnreleasedError('World store worker did not release the database', {
              cause: failure,
            });
      });
      return this.closing;
    }
    this.closing = new Promise<void>((resolve, reject) => {
      const deadline = Number.isFinite(this.shutdownTimeoutMs)
        ? setTimeout(() => {
            void worker.terminate();
            reject(
              new WorldWriterUnreleasedError(
                'World store worker did not close in time; pending world writes were lost'
              )
            );
          }, this.shutdownTimeoutMs)
        : undefined;
      worker.once('exit', () => {
        clearTimeout(deadline);
        resolve();
      });
      worker.postMessage({
        type: 'shutdown',
        id: this.nextRequestId++,
      } satisfies WorldStoreWorkerRequest);
    }).then(failed);
    return this.closing;
  }

  diagnostics(): WorldPersistenceDiagnostics {
    return {
      ...this.stats.diagnostics('worker', this.pending.size, this.failure !== undefined),
      volume: { ...this.volume },
    };
  }

  private send(request: Exclude<WorldStoreWorkerRequest, { type: 'shutdown' }>): void {
    if (this.failure) {
      throw this.failure;
    }
    if (this.closing !== undefined) {
      throw new Error('World persistence is shutting down');
    }
    if (this.pending.size >= MAX_PENDING_REQUESTS) {
      this.fail(new Error('World store worker is not keeping up with world batches'));
      throw this.failure;
    }
    this.pending.set(request.id, { type: request.type, postedAt: globalThis.performance.now() });
    this.ensureWorker().postMessage(request);
  }

  private ensureWorker(): Worker {
    if (this.worker) {
      return this.worker;
    }
    // The worker file is TypeScript like the rest of the server; tsx loads it
    // the same way the entrypoint is loaded, under Node and under Vitest.
    const worker = new Worker(new URL('./worldStoreWorker.ts', import.meta.url), {
      name: 'world-store',
      workerData: { path: this.path },
      execArgv: ['--import', 'tsx'],
    });
    worker.on('message', (reply: WorldStoreWorkerReply) => this.receive(reply));
    worker.on('error', (error: unknown) =>
      this.fail(
        error instanceof Error ? error : new Error(`World store worker error: ${String(error)}`)
      )
    );
    worker.on('exit', (code) => {
      // Only shutdown ends the worker on purpose; any other exit, even a clean
      // one, leaves requests unanswered.
      if (this.closing === undefined) {
        this.fail(new Error(`World store worker exited unexpectedly with code ${code}`));
      }
    });
    this.worker = worker;
    if (Number.isFinite(this.stallTimeoutMs)) {
      this.watchdog = setInterval(() => this.failIfStalled(), STALL_WATCH_INTERVAL_MS);
      this.watchdog.unref();
    }
    return worker;
  }

  private failIfStalled(): void {
    let oldest = Number.POSITIVE_INFINITY;
    for (const { postedAt } of this.pending.values()) {
      oldest = Math.min(oldest, postedAt);
    }
    const waitedMs = globalThis.performance.now() - oldest;
    if (waitedMs <= this.stallTimeoutMs) {
      return;
    }
    this.fail(
      new Error(`World store worker unresponsive; a batch has waited ${Math.round(waitedMs)} ms`)
    );
    void this.worker?.terminate();
  }

  private stopWatchdog(): void {
    if (this.watchdog) {
      clearInterval(this.watchdog);
      this.watchdog = undefined;
    }
  }

  private receive(reply: WorldStoreWorkerReply): void {
    switch (reply.type) {
      case 'volume': {
        const previous = this.volume;
        this.volume = reply.volume;
        if (this.volume.status === 'low' && previous.status !== 'low') {
          logger.warn('WORLD', 'world_volume_low', {
            ...this.volume,
            action: 'Expand the world volume or remove reviewed non-world files before it fills',
          });
        } else if (
          this.volume.status === 'unavailable' &&
          (previous.status !== 'unavailable' || previous.errorCode !== this.volume.errorCode)
        ) {
          logger.error('WORLD', 'world_volume_inspection_failed', {
            ...this.volume,
            action: 'Check the configured world volume mount, file access and filesystem',
          });
        }
        return;
      }
      case 'done': {
        const request = this.pending.get(reply.id);
        this.pending.delete(reply.id);
        if (request?.type === 'persist') {
          this.stats.recordCommit(reply.durationMs);
        }
        this.settleIdle();
        return;
      }
      case 'failed':
        if (reply.id !== undefined) {
          this.pending.delete(reply.id);
        }
        this.fail(deserializeWorkerError(reply.error));
        return;
      default:
        this.fail(new Error(`Unknown world store reply ${JSON.stringify(reply)}`));
    }
  }

  private settleIdle(): void {
    if (this.pending.size > 0) {
      return;
    }
    for (const resolve of this.idleWaiters.splice(0)) {
      resolve();
    }
  }

  private fail(error: Error): void {
    if (this.failure) {
      return;
    }
    this.failure = error;
    this.stopWatchdog();
    this.pending.clear();
    this.settleIdle();
    this.failureHandler?.(error);
  }
}
