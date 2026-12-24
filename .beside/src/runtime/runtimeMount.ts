import { boundedDiagnosticError, isErrorInstance } from '../../shared/stateDiagnostics';
import { installGlobalErrorLogging } from '../utils/globalErrorLogging';
import { logger } from '../utils/Logger';
import {
  forwardLogToServer,
  startClientLogForwarder,
  stopClientLogForwarder,
} from '../utils/logForwarder';

const DEFAULT_INITIALIZATION_ERROR = 'The game could not initialize.';
const MAX_STARTUP_ERROR_REPORTS = 5;

function buildStartupCause(error: unknown): { cause: Error; message: string } {
  try {
    const cause = boundedDiagnosticError(error, DEFAULT_INITIALIZATION_ERROR);
    const message = isErrorInstance(error) ? cause.message : DEFAULT_INITIALIZATION_ERROR;
    return { cause, message };
  } catch (failure) {
    reportGuardFailure('extract startup cause failed', failure);
    return {
      cause: new Error(DEFAULT_INITIALIZATION_ERROR),
      message: DEFAULT_INITIALIZATION_ERROR,
    };
  }
}

function reportGuardFailure(stage: string, error: unknown): void {
  try {
    const detail = boundedDiagnosticError(error, 'Unknown startup diagnostic failure').message;
    console.error(`[STARTUP_DIAGNOSTICS] ${stage}: ${detail}`);
  } catch {
    // Broken console implementations cannot block startup or retry recovery.
  }
}

function runGuarded(stage: string, action: () => void): void {
  try {
    action();
  } catch (error) {
    reportGuardFailure(stage, error);
  }
}

function attachShellDiagnostics(): () => void {
  let releaseForwarding: (() => void) | undefined;
  let releaseGlobalErrors: (() => void) | undefined;
  runGuarded('attach forwarding failed', () => {
    releaseForwarding = logger.attachForwarding({
      startClientLogForwarder,
      stopClientLogForwarder,
      forwardLogToServer,
    });
  });
  runGuarded('install global error logging failed', () => {
    releaseGlobalErrors = installGlobalErrorLogging();
  });
  return () => {
    runGuarded('release global error logging failed', () => releaseGlobalErrors?.());
    releaseGlobalErrors = undefined;
    runGuarded('release forwarding failed', () => releaseForwarding?.());
    releaseForwarding = undefined;
  };
}

/** Startup owns only initialization. User gestures never wait on this promise. */
export type RuntimeMountState<Runtime> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly runtime: Runtime }
  | { readonly kind: 'error'; readonly message: string };

export function mountRuntime<Runtime extends { dispose(): void }>(
  initialize: (signal: AbortSignal) => Promise<Runtime>,
  present: (state: RuntimeMountState<Runtime>) => void
): { retry(): void; dispose(): void } {
  let disposed = false;
  let attempt: AbortController | undefined;
  let runtime: Runtime | undefined;
  let failed = false;
  let attempts = 0;
  let reportedFailures = 0;
  const releaseDiagnostics = attachShellDiagnostics();

  const start = (): void => {
    attempt?.abort();
    const current = new AbortController();
    attempt = current;
    failed = false;
    const currentAttempt = ++attempts;
    present({ kind: 'loading' });
    void Promise.resolve()
      .then(() => {
        current.signal.throwIfAborted();
        return initialize(current.signal);
      })
      .then(
        (result) => {
          if (disposed || current.signal.aborted) {
            result.dispose();
            return;
          }
          runtime = result;
          present({ kind: 'ready', runtime: result });
        },
        (error: unknown) => {
          if (disposed || current.signal.aborted) {
            return;
          }
          failed = true;
          const { cause, message } = buildStartupCause(error);
          if (reportedFailures < MAX_STARTUP_ERROR_REPORTS) {
            reportedFailures++;
            // Shell-level forwarding is already attached with the static forwarder,
            // so both stale-chunk dynamic import rejections and createGameRuntime
            // initialization exceptions produce bounded, redacted remote records
            // without requiring the runtime to attach first.
            runGuarded('report startup failure failed', () => {
              logger.error('RUNTIME', 'Game runtime failed to initialize', cause, {
                attempt: currentAttempt,
                ...(reportedFailures === MAX_STARTUP_ERROR_REPORTS
                  ? { reportLimitReached: true }
                  : {}),
              });
            });
          }
          present({ kind: 'error', message });
        }
      );
  };

  start();
  return {
    retry() {
      if (!disposed && failed) {
        start();
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      attempt?.abort();
      try {
        runtime?.dispose();
      } finally {
        runtime = undefined;
        releaseDiagnostics();
      }
    },
  };
}
