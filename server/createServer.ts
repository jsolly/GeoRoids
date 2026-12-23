import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { type WebSocket, WebSocketServer } from 'ws';
import { getServerLogDiagnostics, logger, writeServerDiagnostic } from '../setup/serverLogger';
import { ASTEROID_INTERACTIONS_CAPABILITY, SNAPSHOT_VERSION } from '../shared/snapshotProtocol';
import {
  CONNECTION_ADMISSION_WINDOW_MS,
  connectionLimitsDisabled,
  createConnectionAdmission,
} from './communication/connectionAdmission';
import { shouldLogInboundGameplayMessage } from './communication/inboundMessageLog';
import { GameplayMessageBudget } from './communication/messageBudget';
import { WebSocketCore } from './communication/WebSocketCore';
import { readServerConfiguration } from './configuration';
import { GameEngine } from './core/GameEngine';
import { MAX_PLAYERS } from './core/pilotSeats';
import { SteppedServerClock } from './core/ServerClock';
import { DebugReportWorker } from './debugReports/client';
import {
  type DebugReportConfiguration,
  readDebugReportConfiguration,
} from './debugReports/configuration';
import { createDebugReportHttp } from './debugReports/http';
import { buildHealthResponse } from './health';
import {
  acquireServerPerformanceMetrics,
  releaseServerPerformanceMetrics,
  serverPerformanceMetrics,
  serverPerformanceMetricsEnabled,
} from './performanceMetrics';
import { SERVER_RELEASE_ID } from './release';
import { ClientLogger, type createClientLogger } from './services/ClientLogger';
import { BROADCAST_EVERY_FRAMES } from './services/GameStateBroadcaster';
import { createStaticClient } from './staticClient';
import { renderStatusPage } from './statusPage';
import {
  acceptTestPost,
  areTestHttpEndpointsEnabled,
  handleTestResetWorld,
} from './testHttpHandlers';
import { openWorldPersistence } from './world/openWorldPersistence';

/**
 * How the world moves. `realtime`, the production default, runs the 60 Hz game loop and the
 * 30 Hz broadcast on timers against the real clock. `manual` runs neither: the server's clock is
 * a `SteppedServerClock` and the world, its broadcasts and its saves advance only through
 * `step(frames)`, so a scenario plays the same frames on every run.
 */
type LoopOptions =
  | {
      loop?: 'realtime';
      clock?: never;
      /** The new world's seed, `TERRAIN.DEFAULT_SEED` when absent; a saved world keeps its own. */
      seed?: number;
    }
  | {
      loop: 'manual';
      /** The stepped clock; give one to keep time running on across a restart. */
      clock?: SteppedServerClock;
      /**
       * The new world's seed, named by every scenario so its rocks, spawns and drops are the same
       * on every run; a saved world keeps its own.
       */
      seed: number;
    };

type CreateServerOptions = LoopOptions & {
  port?: number;
  nodeEnv?: string;
  worldPath?: string;
  localPlayground?: boolean;
  /** Built client directory served from this origin; set only for preview environments. */
  serveClientFrom?: string;
  /** Explicit transport injection; the production entry keeps compression disabled. */
  perMessageDeflate?: false | WebSocket.PerMessageDeflateOptions;
  /** Isolated report store for owned tests; false never touches real reporting storage. */
  debugReports?: DebugReportConfiguration | false;
  /** Explicit admission policy for owned tests; production uses environment defaults. */
  connectionAdmission?: ReturnType<typeof createConnectionAdmission>;
  /** Explicit client log ingress service for owned tests; production uses the shared ClientLogger. */
  clientLogger?: ReturnType<typeof createClientLogger>;
};

function serveServerBanner(req: IncomingMessage, res: ServerResponse): void {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('GeoRoids Game Server - Running');
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
}

export function createServerInstance(options: CreateServerOptions = {}) {
  const configuration = readServerConfiguration();
  const PORT = options.port ?? configuration.port;
  const NODE_ENV = options.nodeEnv ?? configuration.nodeEnv;
  const reportConfiguration =
    options.debugReports === false
      ? undefined
      : (options.debugReports ?? readDebugReportConfiguration(process.env, NODE_ENV));
  // The manual loop waits for the report worker however slow the machine is: no request, close
  // or handover deadline decides an outcome there, and the test runner bounds a hang.
  const reportDeadlines =
    options.loop === 'manual'
      ? {
          requestDeadlineMs: Number.POSITIVE_INFINITY,
          closeDeadlineMs: Number.POSITIVE_INFINITY,
          handoverDeadlineMs: Number.POSITIVE_INFINITY,
        }
      : {};
  const reportWorker =
    reportConfiguration !== undefined
      ? new DebugReportWorker(reportConfiguration, reportDeadlines)
      : undefined;
  const reportHttp = createDebugReportHttp(reportWorker, {
    ...(options.loop === 'manual' ? { requestDeadlineMs: Number.POSITIVE_INFINITY } : {}),
    sameOriginClient: Boolean(options.serveClientFrom),
    allowedOrigins: [
      'https://www.georoids.com',
      ...(NODE_ENV !== 'production' ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : []),
      ...(process.env['RAILWAY_PUBLIC_DOMAIN']
        ? [`https://${process.env['RAILWAY_PUBLIC_DOMAIN']}`]
        : []),
    ],
    railwayIngress: NODE_ENV === 'production' && Boolean(process.env['RAILWAY_ENVIRONMENT_ID']),
    health: () => {
      const world = gameEngine.getDiagnostics();
      const persistence = world.persistence;
      return {
        releaseId: SERVER_RELEASE_ID,
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        healthy: gameEngine.checkpointer.healthy(),
        world: {
          isPaused: world.isPaused,
          gameTime: world.gameTime,
          players: world.players,
          asteroids: world.asteroids,
          loot: world.loot,
          satellitePickups: world.satellitePickups,
          loop: { ...world.loop },
          persistence: persistence
            ? {
                mode: persistence.mode,
                pendingBatches: persistence.pendingBatches,
                committedBatches: persistence.committedBatches,
                failed: persistence.failed,
                lastCommitMs: persistence.lastCommitMs ?? null,
                lastCommittedAt: persistence.lastCommittedAt ?? null,
              }
            : null,
        },
      };
    },
  });
  const logClients = new Set<WebSocket>();
  const reservedLogSockets = new Set<IncomingMessage>();
  const clientLogger = options.clientLogger ?? ClientLogger;
  const loggingDiagnostics = () => ({
    activeLogClients: logClients.size,
    clientIngress: clientLogger.getDiagnostics(),
    connectionAdmission: admission.diagnostics(),
    gameplayIngress: messageBudget.diagnostics(),
    serverWriter: getServerLogDiagnostics(),
  });

  // Routes the server does not own: the game server banner, or a preview's built client.
  const serveUnmatched =
    options.serveClientFrom === undefined
      ? serveServerBanner
      : createStaticClient(options.serveClientFrom);

  // Create HTTP server for health checks
  const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    const pathname = req.url?.split('?', 1)[0];
    if (pathname === '/debug' || pathname?.startsWith('/debug/')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    if (reportHttp.handle(req, res)) {
      return;
    }
    // Add CORS headers for production
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    // Handle preflight OPTIONS request
    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    // Log all incoming requests for debugging
    logger.debug('📥 HTTP Request:', {
      method: req.method,
      url: req.url,
      headers: req.headers,
    });

    if (req.url === '/health') {
      const health = buildHealthResponse(
        gameEngine,
        loggingDiagnostics(),
        serverPerformanceMetricsEnabled() ? serverPerformanceMetrics.read() : undefined
      );
      res.writeHead(health.statusCode, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ...health.body,
          debugReports: reportWorker?.diagnostics() ?? { enabled: false },
          debugReportPosts: reportHttp.observation(),
        })
      );
      return;
    }

    if (req.url === '/test/reset-world') {
      handleTestResetWorld(req, res, NODE_ENV, gameEngine);
      return;
    }

    if (req.url === '/ws' || req.url === '/logs') {
      res.writeHead(426, { 'Content-Type': 'text/plain' });
      res.end('WebSocket connections should use ws:// protocol');
      return;
    }

    if (req.url === '/test-server-log') {
      if (!acceptTestPost(req, res, NODE_ENV)) {
        return;
      }
      void writeServerDiagnostic('Test server log triggered from /status page')
        .then((written) => {
          res.writeHead(written ? 200 : 503, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: written ? 'success' : 'error',
              message: written
                ? 'Test server log written to server.log'
                : 'Server log write failed',
              timestamp: new Date().toISOString(),
            })
          );
        })
        .catch((error) => {
          logger.error('Failed to complete server log diagnostic', error);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'error', message: 'Server log diagnostic failed' }));
        });
      return;
    }

    if (req.url === '/status') {
      const acceptHeader = req.headers.accept || '';
      const userAgent = req.headers['user-agent'] || '';
      const prefersJson =
        userAgent.includes('curl') ||
        userAgent.includes('wget') ||
        userAgent.includes('httpie') ||
        acceptHeader.includes('application/json');

      const host = req.headers.host || `localhost:${PORT}`;
      const forwardedProto = req.headers['x-forwarded-proto'];
      const protocol =
        (typeof forwardedProto === 'string' ? forwardedProto : forwardedProto?.[0]) ||
        ('encrypted' in req.socket && req.socket.encrypted ? 'https' : 'http');
      const wsProtocol = protocol === 'https' ? 'wss' : 'ws';

      if (prefersJson) {
        // Mirror /health: a failed world commit makes the server unhealthy and gameplay unavailable.
        const healthy = gameEngine.checkpointer.healthy();
        res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
        const serverStats = {
          timestamp: new Date().toISOString(),
          server: {
            status: healthy ? 'healthy' : 'unhealthy',
            uptime: process.uptime(),
            port: getPort(),
            nodeEnv: NODE_ENV,
          },
          websockets: {
            game: {
              endpoint: `${wsProtocol}://${host}/ws`,
              status: healthy ? 'available' : 'unavailable',
              description: 'Gameplay WebSocket for network functionality',
            },
            logs: {
              endpoint: `${wsProtocol}://${host}/logs`,
              status: 'available',
              description: 'Log forwarding WebSocket for client logs',
            },
          },
          connections: {
            currentPlayers: gameEngine.getPlayerCount(),
            maxPlayers: MAX_PLAYERS,
            activeLogClients: logClients.size,
            maxConcurrentLogSockets: admission.maxConcurrentLogSockets,
          },
          logging: loggingDiagnostics(),
          endpoints: {
            health: `${protocol}://${host}/health`,
            status: `${protocol}://${host}/status`,
            gameWs: `${wsProtocol}://${host}/ws`,
            logWs: `${wsProtocol}://${host}/logs`,
          },
          version: {
            node: process.version,
            platform: process.platform,
            arch: process.arch,
          },
        };
        res.end(JSON.stringify(serverStats, null, 2));
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderStatusPage(areTestHttpEndpointsEnabled(NODE_ENV)));
      }
      return;
    }

    serveUnmatched(req, res);
  });

  // Test and development runs skip both the connection and per-message budgets.
  const limitsDisabled = connectionLimitsDisabled({
    nodeEnv: NODE_ENV,
    ...(process.env['NODE_ENV'] ? { processNodeEnv: process.env['NODE_ENV'] } : {}),
    ...(process.env['VITEST'] ? { vitest: process.env['VITEST'] } : {}),
  });
  const admission = options.connectionAdmission ?? createConnectionAdmission(limitsDisabled);
  const logQuotaClosed = new WeakSet<WebSocket>();

  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: 64 * 1024,
    perMessageDeflate: options.perMessageDeflate ?? false,
    verifyClient: (info, done) => {
      let url: URL;
      try {
        url = new URL(info.req.url ?? '/', 'http://localhost');
      } catch {
        done(false, 400, 'Invalid WebSocket URL');
        return;
      }
      if (
        url.pathname !== '/logs' &&
        (url.searchParams.get('snapshotVersion') !== String(SNAPSHOT_VERSION) ||
          url.searchParams.get('explorationVersion') !== '1' ||
          url.searchParams.get('asteroidInteractions') !== String(ASTEROID_INTERACTIONS_CAPABILITY))
      ) {
        // Reject before open: clients without the supported capability otherwise
        // reset their retry counter on every successful upgrade and reconnect forever.
        done(false, 426, 'Client update required; refresh GeoRoids');
        return;
      }
      const rawSocket = info.req.socket;
      if (url.pathname === '/logs' && rawSocket.destroyed) {
        done(false, 400, 'Socket already closed');
        return;
      }
      const clientIp = rawSocket.remoteAddress || 'unknown';
      const admissionDecision = admission.admit(
        clientIp,
        url.pathname,
        admissionTime(),
        reservedLogSockets.size
      );
      if (!admissionDecision.accepted) {
        if (admissionDecision.firstRejection) {
          logger.warn(
            admissionDecision.lane === 'logs'
              ? admissionDecision.reason === 'concurrency-limit'
                ? `🚫 Concurrent log socket limit reached from ${clientIp} (${admissionDecision.count}/${admissionDecision.limit})`
                : `🚫 Rate limited log connection from ${clientIp} (${admissionDecision.count}/${admissionDecision.limit})`
              : `🚫 Rate limited connection attempt from ${clientIp} (${admissionDecision.count}/${admissionDecision.limit})`
          );
        }
        done(
          false,
          429,
          admissionDecision.lane === 'logs'
            ? admissionDecision.reason === 'concurrency-limit'
              ? 'Log connection concurrency limit exceeded'
              : 'Log connection rate limit exceeded'
            : 'Rate limit exceeded'
        );
        return;
      }
      if (url.pathname === '/logs') {
        const req = info.req;
        reservedLogSockets.add(req);
        rawSocket.once('close', () => {
          reservedLogSockets.delete(req);
        });
      }
      done(true);
    },
  });
  // Per-connection inbound message budget, on the same footing as the
  // connection limiter: a flood cannot load the single game loop, and honest
  // 60 Hz clients stay well inside it. Off in test/dev like the IP limiter.
  // The manual loop counts its windows on the stepped clock, like connection admission.
  const messageBudget = new GameplayMessageBudget(
    options.loop === 'manual' ? { now: admissionTime } : {}
  );

  // Debug logging for environment detection
  if (limitsDisabled) {
    logger.info('🧪 Development/Test environment detected - rate limiting disabled', {
      NODE_ENV,
      VITEST: process.env['VITEST'],
      NODE_ENV_ENV: process.env['NODE_ENV'],
    });
  }
  if (options.loop === 'manual' && !Number.isSafeInteger(options.seed)) {
    // A JavaScript caller can omit what the type requires; a manual world without its own seed
    // would quietly play the production default instead of the scenario's.
    throw new TypeError('A server on the manual loop needs an integer seed');
  }
  const manualClock =
    options.loop === 'manual' ? (options.clock ?? new SteppedServerClock()) : undefined;
  /**
   * The time connection admission counts its windows in: the monotonic clock in production, and
   * on the manual loop the stepped clock, so a window passes only as frames are stepped.
   */
  function admissionTime(): number {
    return manualClock === undefined ? performance.now() : manualClock.now();
  }
  // Housekeeping only: admission reads its windows on every upgrade, so the manual loop skips it.
  const cleanupInterval =
    manualClock === undefined
      ? setInterval(() => {
          admission.prune(performance.now());
        }, CONNECTION_ADMISSION_WINDOW_MS)
      : undefined;

  wss.on('error', (error) => {
    logger.error('❌ WebSocket server error:', error);
  });

  const persistence =
    options.worldPath != null && options.worldPath !== ''
      ? openWorldPersistence(
          options.worldPath,
          manualClock === undefined
            ? {}
            : {
                shutdownTimeoutMs: Number.POSITIVE_INFINITY,
                stallTimeoutMs: Number.POSITIVE_INFINITY,
              }
        )
      : undefined;
  const gameEngine = new GameEngine(
    options.seed,
    manualClock,
    persistence,
    NODE_ENV === 'development' && options.localPlayground === true
  );
  acquireServerPerformanceMetrics();
  if (manualClock === undefined) {
    gameEngine.startGameLoop();
  }
  gameEngine.pause.pauseIfEmpty();
  const wsCore = new WebSocketCore(
    gameEngine,
    manualClock === undefined ? undefined : () => gameEngine.getServerTime()
  );
  gameEngine.asteroidHitFeedback.setListener((hits) => {
    wsCore.getMessageHandler().broadcastAppliedAsteroidHits(hits);
  });
  if (manualClock === undefined) {
    wsCore.startPeriodicGameStateBroadcast();
  }

  /**
   * On the manual loop, plays `frames` game ticks: each lets one tick of server time pass and
   * runs one frame (its saves on their own frame cadence included), and every second frame
   * sends pilots the broadcast the 30 Hz timer would.
   */
  function step(frames: number): void {
    if (manualClock === undefined) {
      throw new Error('Only a server on the manual loop can be stepped');
    }
    if (!Number.isSafeInteger(frames) || frames < 0) {
      throw new RangeError('Step a whole, non-negative number of frames');
    }
    for (let frame = 0; frame < frames; frame++) {
      manualClock.tick();
      gameEngine.advanceOneFrame();
      if (
        gameEngine.getSimulationClock().gameTime % BROADCAST_EVERY_FRAMES === 0 &&
        gameEngine.getPlayerCount() > 0
      ) {
        wsCore.getBroadcaster().broadcastGameState();
      }
    }
  }

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url ?? '/', 'http://localhost').pathname;

    if (url === '/logs') {
      logClients.add(ws);
      const releaseLogSocket = (): void => {
        logClients.delete(ws);
        reservedLogSockets.delete(req);
      };
      const endLogSocket = (warn: boolean): void => {
        logQuotaClosed.add(ws);
        if (warn) {
          logger.warn('Rejected malformed client log message');
        }
        ws.terminate();
      };
      // Best-effort ingress with no acknowledgement: ClientLogger counts every
      // record frame it drops, and counts as frames, unparsed, whatever still
      // arrives after this socket was ended. See its delivery contract.
      ws.on('message', (data) => {
        if (logQuotaClosed.has(ws)) {
          clientLogger.discardFrameAfterClose();
          return;
        }
        const result = clientLogger.logClientFrame(data, ws);
        if (result === 'malformed') {
          endLogSocket(true);
        } else if (result === 'invalid' || result === 'rate-limited') {
          endLogSocket(false);
        }
      });
      ws.on('close', releaseLogSocket);
      ws.on('error', (error) => {
        logger.error('❌ Log WebSocket error:', error);
      });
      return;
    }

    if (url === '/ws') {
      logger.info('🔌 New player connected');
      ws.on('message', (data) => {
        const rawData = String(data);
        if (!limitsDisabled) {
          const decision = messageBudget.admit(ws, Buffer.byteLength(rawData, 'utf8'));
          if (decision !== 'ok') {
            // Only the first over-budget frame acts: terminate (a flooder need
            // not be owed the close handshake, which it can ignore for 30 s
            // while every frame re-logs) and log once. Later frames drop silently.
            if (decision === 'rate-limited') {
              const offender = gameEngine.getPlayerBySocket(ws);
              logger.warn('STATE', 'ws_message_budget_exceeded', {
                releaseId: SERVER_RELEASE_ID,
                ...(offender ? { playerId: offender.id } : {}),
              });
              ws.terminate();
            }
            return;
          }
        }
        try {
          const message = JSON.parse(rawData);
          if (shouldLogInboundGameplayMessage(message.type)) {
            logger.debug('SERVER: Received WebSocket message', {
              type: message.type,
              id: message.id,
            });
          }
          wsCore.handleClientMessage(message, ws);
        } catch (error) {
          logger.error(
            'Failed to parse WebSocket message',
            { rawDataByteLength: Buffer.byteLength(rawData, 'utf8') },
            error instanceof Error ? error : new Error(String(error))
          );
          wsCore.sendError(ws, 'Invalid message format');
        }
      });
      ws.on('close', () => {
        const player = gameEngine.getPlayerBySocket(ws);
        const resumable = gameEngine.pilotSessions.transportClosed(ws);
        logger.info('STATE', 'Gameplay transport closed', {
          ...(player ? { playerId: player.id } : {}),
          resumable,
          gameTime: gameEngine.getDiagnostics().gameTime,
          releaseId: SERVER_RELEASE_ID,
        });
        if (resumable) {
          return;
        }
        for (const connectedPlayer of gameEngine.getAllPlayers()) {
          if (connectedPlayer.ws === ws) {
            wsCore.removePlayer(connectedPlayer.id);
            break;
          }
        }
      });
      ws.on('error', (error) => {
        logger.error('❌ WebSocket error:', error);
      });
      return;
    }

    logger.warn('❌ Unknown WebSocket path:', url);
    ws.close(1008, 'Unknown path');
  });

  function getPort(): number {
    const address = httpServer.address();
    if (address && typeof address === 'object') {
      return address.port;
    }
    return PORT;
  }

  const listening = new Promise<number>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(PORT, () => {
      httpServer.off('error', reject);
      const actualPort = getPort();
      logger.info(`✅ Server listening on port ${actualPort}`);
      resolve(actualPort);
    });
  });

  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    if (closing !== undefined) {
      return closing;
    }
    if (cleanupInterval !== undefined) {
      clearInterval(cleanupInterval);
    }
    wsCore.stopPeriodicGameStateBroadcast();
    gameEngine.stopGameLoop();
    releaseServerPerformanceMetrics();
    const stopTransports = new Promise<void>((resolve, reject) => {
      // Production gives the transports two of Railway's ten SIGTERM seconds. A manual world
      // waits for its sockets however long the machine takes; the test runner bounds a hang.
      const deadline =
        manualClock === undefined
          ? setTimeout(() => {
              for (const socket of wss.clients) {
                socket.terminate();
              }
              httpServer.closeAllConnections();
              reject(new Error('Server shutdown timed out; remaining connections were terminated'));
            }, 2000)
          : undefined;
      const stopWebSockets = new Promise<void>((done, fail) => {
        wss.close((error) => (error ? fail(error) : done()));
        for (const socket of wss.clients) {
          socket.close(1001, 'Server shutting down');
        }
      });
      const stopHttp = new Promise<void>((done, fail) => {
        httpServer.close((error) => {
          if (error && !('code' in error && error.code === 'ERR_SERVER_NOT_RUNNING')) {
            fail(error);
          } else {
            done();
          }
        });
      });
      void Promise.all([stopWebSockets, stopHttp]).then(
        () => {
          clearTimeout(deadline);
          resolve();
        },
        (error) => {
          clearTimeout(deadline);
          reject(error);
        }
      );
    });
    closing = (async () => {
      // Whether the sockets closed or were terminated at the deadline, the
      // departing pilots are captured by now; flush the final batch and wait
      // for its commit before the process can exit. The engine bounds both
      // its wait for the writer and the writer's close, so a hung writer
      // cannot hold the process past Railway's SIGTERM window either.
      const errors: Error[] = [];
      try {
        await stopTransports;
      } catch (error) {
        errors.push(
          error instanceof Error ? error : new Error('Server shutdown failed', { cause: error })
        );
      }
      try {
        await gameEngine.checkpointer.shutdown(
          manualClock === undefined ? undefined : Number.POSITIVE_INFINITY
        );
      } catch (cause) {
        errors.push(new Error('Persistent world checkpoint failed', { cause }));
      }
      if (reportWorker) {
        try {
          await reportWorker.close();
        } catch (cause) {
          errors.push(new Error('Debug report worker shutdown failed', { cause }));
        }
      }
      if (
        !(await clientLogger.flushPending(
          manualClock === undefined ? undefined : Number.POSITIVE_INFINITY
        ))
      ) {
        errors.push(new Error('Timed out flushing forwarded client logs'));
      }
      if (errors.length === 1) {
        throw errors[0];
      }
      if (errors.length > 1) {
        throw new AggregateError(errors, 'Server shutdown did not complete cleanly');
      }
    })();
    return closing;
  }

  logger.info(`🚀 Starting ${NODE_ENV} game server on port ${PORT}`);

  return {
    httpServer,
    wss,
    wsCore,
    gameEngine,
    /** The debug report worker, when reporting is configured. */
    reportWorker,
    listening,
    getPort,
    step,
    close,
  };
}

throw new Error('deliberate boot crash: proof for the recorder');
