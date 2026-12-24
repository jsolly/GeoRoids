import { createLogRecord, stringifyLogRecord } from '../../shared/logRecords';
import { LOGGING } from '../constants';
import { clientLogLevel } from '../constants/user-preferences';
import { getClientReleaseId } from './buildInfo';
import { getClientLogContext } from './clientLogContext';
import { shouldForwardClientLog } from './logForwardPolicy';
import { LogLevel, shouldEmitLog } from './logLevel';

function describeForwardingFailure(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return 'unknown forwarding error';
  }
}

function levelName(level: LogLevel): 'debug' | 'info' | 'warn' | 'error' {
  return LogLevel[level].toLowerCase() as 'debug' | 'info' | 'warn' | 'error';
}

type LogForwarderModule = {
  forwardLogToServer: (line: string) => void;
  startClientLogForwarder: () => void;
  stopClientLogForwarder: () => void;
};

class Logger {
  private static forwardingFailureReported = false;
  private static instance: Logger;
  private currentLevel: LogLevel;
  private readonly recentDiagnostics: string[] = [];
  private readonly forwardingLeases = new Map<symbol, LogForwarderModule | undefined>();
  private runtimeGeneration = 0;
  private activeForwarder: LogForwarderModule | undefined;
  private static forwarderLoad: Promise<LogForwarderModule> | null = null;

  private constructor() {
    this.currentLevel = LogLevel.INFO;
    this.applyConfiguredLogLevel();
  }

  public static getInstance(): Logger {
    if (Logger.instance == null) {
      Logger.instance = new Logger();
    }
    return Logger.instance;
  }

  /** Apply the route-scoped diagnostic verbosity. */
  applyConfiguredLogLevel(): void {
    const configured = clientLogLevel();
    this.currentLevel =
      configured === 'debug'
        ? LogLevel.DEBUG
        : configured === 'warn'
          ? LogLevel.WARN
          : LogLevel.INFO;
  }

  debug(category: string, message: string, context?: Record<string, unknown>): void {
    this.log(LogLevel.DEBUG, category, message, context);
  }

  info(category: string, message: string, context?: Record<string, unknown>): void {
    this.log(LogLevel.INFO, category, message, context);
  }

  warn(category: string, message: string, context?: Record<string, unknown>): void {
    this.log(LogLevel.WARN, category, message, context);
  }

  error(category: string, message: string, error?: Error, context?: Record<string, unknown>): void {
    this.log(LogLevel.ERROR, category, message, context, error);
  }

  getRecentDiagnostics(): string[] {
    return [...this.recentDiagnostics];
  }

  private log(
    level: LogLevel,
    category: string,
    message: string,
    context?: Record<string, unknown>,
    error?: Error
  ): void {
    if (!shouldEmitLog(level, this.currentLevel)) {
      return;
    }
    const record = createLogRecord({
      timestamp: new Date().toISOString(),
      source: 'client',
      level: levelName(level),
      releaseId: getClientReleaseId(),
      category,
      message,
      context: error ? { ...context, error } : context,
      ...getClientLogContext(),
    });
    const line = stringifyLogRecord(record);
    if (level <= LogLevel.WARN || category === 'STATE') {
      this.recentDiagnostics.push(line);
      if (this.recentDiagnostics.length > 80) {
        this.recentDiagnostics.shift();
      }
    }

    if (LOGGING.WRITE_TO_CONSOLE) {
      this.writeToConsole(level, line);
    }

    if (
      LOGGING.FORWARD_TO_SERVER &&
      shouldForwardClientLog(levelName(level), category, import.meta.env.PROD, message)
    ) {
      this.forwardToServer(line);
    }
  }

  private loadForwarder(): Promise<LogForwarderModule> {
    Logger.forwarderLoad ??= import('./logForwarder').catch((error: unknown) => {
      Logger.forwarderLoad = null;
      throw error;
    });
    return Logger.forwarderLoad;
  }

  attachForwarding(forwarder?: LogForwarderModule): () => void {
    if (this.forwardingLeases.size === 0) {
      Logger.forwardingFailureReported = false;
    }
    const lease = Symbol('log-forwarding');
    this.forwardingLeases.set(lease, forwarder);
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.releaseForwardingLease(lease);
    };
  }

  private releaseForwardingLease(lease: symbol): void {
    if (!this.forwardingLeases.delete(lease) || this.forwardingLeases.size > 0) {
      return;
    }
    this.runtimeGeneration++;
    const forwarder = this.activeForwarder;
    this.activeForwarder = undefined;
    Logger.forwardingFailureReported = false;
    if (forwarder) {
      try {
        forwarder.stopClientLogForwarder?.();
      } catch (error) {
        this.reportForwardingFailure(error);
      }
    }
  }

  private resolveProvidedForwarder(): LogForwarderModule | undefined {
    for (const provided of this.forwardingLeases.values()) {
      if (provided !== undefined) {
        return provided;
      }
    }
    return undefined;
  }

  private deliverToForwarder(forwarder: LogForwarderModule, line: string): void {
    try {
      this.activeForwarder = forwarder;
      forwarder.startClientLogForwarder();
      forwarder.forwardLogToServer(line);
      Logger.forwardingFailureReported = false;
    } catch (error) {
      this.reportForwardingFailure(error);
    }
  }

  private reportForwardingFailure(error: unknown): void {
    if (Logger.forwardingFailureReported) {
      return;
    }
    Logger.forwardingFailureReported = true;
    try {
      console.error(
        `[LOG_FORWARD] Client log forwarding unavailable: ${describeForwardingFailure(error)}`
      );
    } catch {
      // Console implementations are outside the logger contract.
    }
  }

  private forwardToServer(line: string): void {
    if (this.forwardingLeases.size === 0) {
      return;
    }
    const provided = this.activeForwarder ?? this.resolveProvidedForwarder();
    if (provided !== undefined) {
      this.deliverToForwarder(provided, line);
      return;
    }
    const generation = this.runtimeGeneration;
    this.loadForwarder()
      .then((forwarder) => {
        if (this.forwardingLeases.size === 0 || generation !== this.runtimeGeneration) {
          return;
        }
        this.deliverToForwarder(forwarder, line);
      })
      .catch((error: unknown) => {
        if (this.forwardingLeases.size === 0 || generation !== this.runtimeGeneration) {
          return;
        }
        this.reportForwardingFailure(error);
      });
  }

  private writeToConsole(level: LogLevel, line: string): void {
    try {
      switch (level) {
        case LogLevel.ERROR:
          console.error(line);
          break;
        case LogLevel.WARN:
          console.warn(line);
          break;
        case LogLevel.INFO:
          console.info(line);
          break;
        case LogLevel.DEBUG:
          console.debug(line);
          break;
        default:
          throw new Error(`Unexpected log level: ${level}`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Unexpected log level:')) {
        throw error;
      }
      // Console implementations are outside the logger contract.
    }
  }
}

export const logger = Logger.getInstance();
