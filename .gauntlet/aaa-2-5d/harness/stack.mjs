// Start, inspect or stop one isolated GeoRoids stack (client + WebSocket game server, and
// optionally the netem impairment proxy) for ANY checkout, on caller-chosen ports.
//
//   node stack.mjs start  [--checkout DIR] [--client-port 4310] [--server-port 4311]
//                         [--mode built|dev] [--playground 1|0] [--netem]
//                         [--netem-port 4312] [--delay 150 --jitter 30 --loss 0.02 --stall MS]
//   node stack.mjs status [--client-port 4310]
//   node stack.mjs stop   [--client-port 4310]
//
// Every start gets a fresh disposable world under the stack's state directory, so saved
// worlds never leak between runs. `stop` signals only the process groups this stack
// recorded (pid + /proc start time), never anything found by port.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import {
  ensureDir,
  GAUNTLET_DIR,
  HARNESS_DIR,
  harnessStateRoot,
  intArg,
  killOwnedGroup,
  log,
  parseArgs,
  portFree,
  processAlive,
  processStart,
  requireCheckout,
  run,
  spawnLogged,
  stamp,
  waitForHttp,
} from './util.mjs';

export const DEFAULT_CHECKOUT = resolve(GAUNTLET_DIR, '..', '..');

function stateDirFor(clientPort) {
  return join(harnessStateRoot(), `stack-${clientPort}`);
}

function readState(clientPort) {
  const file = join(stateDirFor(clientPort), 'stack.json');
  if (!existsSync(file)) {
    return null;
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

function liveProcesses(state) {
  return Object.fromEntries(
    Object.entries(state.processes ?? {}).map(([name, record]) => [
      name,
      processAlive(record.pid) && processStart(record.pid) === record.start,
    ])
  );
}

export async function stopStack(clientPort) {
  const state = readState(clientPort);
  if (state === null) {
    return { clientPort, stopped: false, reason: 'no recorded stack' };
  }
  const outcome = {};
  // Client first so no page reconnects while the server goes away.
  for (const name of ['client', 'netem', 'server']) {
    if (state.processes?.[name]) {
      outcome[name] = await killOwnedGroup(state.processes[name]);
    }
  }
  // The world and the built client are disposable; logs stay for inspection.
  for (const dir of [state.worldDir, state.distDir]) {
    if (typeof dir === 'string' && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  rmSync(join(stateDirFor(clientPort), 'stack.json'), { force: true });
  return { clientPort, stopped: true, outcome, logs: state.logDir };
}

export async function startStack(options) {
  const checkout = requireCheckout(options.checkout ?? DEFAULT_CHECKOUT);
  const clientPort = intArg(options['client-port'], 4310);
  const serverPort = intArg(options['server-port'], clientPort + 1);
  const netem = options.netem === true || options.netem === '1';
  const netemPort = intArg(options['netem-port'], clientPort + 2);
  const mode = options.mode ?? 'built';
  const playground = String(options.playground ?? '1');
  if (!['built', 'dev'].includes(mode)) {
    throw new Error('--mode must be built or dev');
  }
  const existing = readState(clientPort);
  if (existing !== null && Object.values(liveProcesses(existing)).some(Boolean)) {
    throw new Error(
      `A harness stack is already recorded on client port ${clientPort}; stop it first (node stack.mjs stop --client-port ${clientPort}).`
    );
  }
  for (const port of [clientPort, serverPort, ...(netem ? [netemPort] : [])]) {
    if (!(await portFree(port))) {
      throw new Error(`Port ${port} is already in use; choose other ports.`);
    }
  }
  const stateDir = ensureDir(stateDirFor(clientPort));
  const runId = stamp();
  const logDir = ensureDir(join(stateDir, `logs-${runId}`));
  const worldDir = ensureDir(join(stateDir, `world-${runId}`));
  const state = {
    checkout,
    mode,
    clientPort,
    serverPort,
    netem: netem
      ? {
          port: netemPort,
          delay: options.delay ?? 150,
          jitter: options.jitter ?? 30,
          loss: options.loss ?? 0.02,
          stall: options.stall ?? null,
        }
      : null,
    playground: playground === '1',
    worldDir,
    logDir,
    startedAt: new Date().toISOString(),
    processes: {},
    clientUrl: `http://127.0.0.1:${clientPort}/`,
    serverHealth: `http://127.0.0.1:${serverPort}/health`,
  };
  const save = () =>
    writeFileSync(join(stateDir, 'stack.json'), `${JSON.stringify(state, null, 2)}\n`);
  const baseEnv = { ...process.env };
  // The checkout's own .env.local must not steer the stack; everything is explicit here.
  delete baseEnv.VITEST;
  try {
    if (mode === 'built') {
      const distDir = join(stateDir, `dist-${runId}`);
      log(`building client from ${checkout} into ${distDir}`);
      run(
        join(checkout, 'node_modules', '.bin', 'astro'),
        ['build', '--config', 'config/app/astro.ts', '--outDir', distDir],
        {
          cwd: checkout,
          env: {
            ...baseEnv,
            VITE_WEBSOCKET_URL: '',
            GEOROIDS_TEST_SESSION_DIR: stateDir,
            ASTRO_TELEMETRY_DISABLED: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      state.distDir = distDir;
    }
    log(`starting game server on ${serverPort}`);
    state.processes.server = spawnLogged(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: checkout,
      logFile: join(logDir, 'server.log'),
      env: {
        ...baseEnv,
        NODE_ENV: 'development',
        PORT: String(serverPort),
        GEOROIDS_LOCAL_PLAYGROUND: playground,
        GEOROIDS_WORLD_PATH: join(worldDir, 'world.sqlite'),
        GEOROIDS_DEBUG_REPORTS_ENABLED: '0',
        GEOROIDS_DEBUG_REPORTS_PATH: join(worldDir, 'debug-reports.sqlite'),
        GEOROIDS_TEST_LOG_DIR: join(logDir, 'server-logs'),
        SERVER_LOG_LEVEL: options['server-log-level'] ?? 'warn',
      },
    });
    save();
    await waitForHttp(state.serverHealth, { label: 'game server /health', timeoutMs: 90_000 });
    let upstreamPort = serverPort;
    if (netem) {
      log(`starting netem on ${netemPort}`);
      const netemArgs = [
        join(HARNESS_DIR, 'netem.mjs'),
        '--listen',
        String(netemPort),
        '--target',
        `127.0.0.1:${serverPort}`,
        '--delay',
        String(state.netem.delay),
        '--jitter',
        String(state.netem.jitter),
        '--loss',
        String(state.netem.loss),
        '--stats',
        join(logDir, 'netem-stats.json'),
      ];
      if (state.netem.stall !== null) {
        netemArgs.push('--stall', String(state.netem.stall));
      }
      state.processes.netem = spawnLogged(process.execPath, netemArgs, {
        cwd: HARNESS_DIR,
        logFile: join(logDir, 'netem.log'),
        env: baseEnv,
      });
      upstreamPort = netemPort;
      save();
    }
    log(`starting ${mode} client on ${clientPort}`);
    if (mode === 'built') {
      state.processes.client = spawnLogged(
        process.execPath,
        [
          join(HARNESS_DIR, 'serve.mjs'),
          '--root',
          state.distDir,
          '--port',
          String(clientPort),
          '--upstream',
          `127.0.0.1:${upstreamPort}`,
        ],
        { cwd: HARNESS_DIR, logFile: join(logDir, 'client.log'), env: baseEnv }
      );
    } else {
      state.processes.client = spawnLogged(
        join(checkout, 'node_modules', '.bin', 'astro'),
        [
          'dev',
          '--config',
          'config/app/astro.ts',
          '--ignore-lock',
          '--port',
          String(clientPort),
          '--host',
          '127.0.0.1',
        ],
        {
          cwd: checkout,
          logFile: join(logDir, 'client.log'),
          env: {
            ...baseEnv,
            NODE_ENV: 'development',
            VITE_WEBSOCKET_URL: '',
            GEOROIDS_TEST_VITE_PORT: String(clientPort),
            GEOROIDS_TEST_SERVER_PORT: String(upstreamPort),
            GEOROIDS_TEST_SESSION_DIR: stateDir,
            ASTRO_TELEMETRY_DISABLED: '1',
          },
        }
      );
    }
    save();
    await waitForHttp(state.clientUrl, { label: 'client', timeoutMs: 120_000 });
    save();
    return state;
  } catch (error) {
    save();
    await stopStack(clientPort);
    throw new Error(`Stack failed to start; logs in ${logDir}`, { cause: error });
  }
}

export function stackStatus(clientPort) {
  const state = readState(clientPort);
  if (state === null) {
    return { clientPort, running: false };
  }
  return { ...state, running: liveProcesses(state) };
}

async function main() {
  const [command = 'status', ...rest] = process.argv.slice(2);
  const options = parseArgs(rest);
  const clientPort = intArg(options['client-port'], 4310);
  if (command === 'start') {
    const state = await startStack(options);
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    process.stdout.write(
      `\nclient: ${state.clientUrl}\nserver: ${state.serverHealth}\nstop:   node ${join(HARNESS_DIR, 'stack.mjs')} stop --client-port ${state.clientPort}\n`
    );
  } else if (command === 'stop') {
    process.stdout.write(`${JSON.stringify(await stopStack(clientPort), null, 2)}\n`);
  } else if (command === 'status') {
    process.stdout.write(`${JSON.stringify(stackStatus(clientPort), null, 2)}\n`);
  } else {
    throw new Error(`Unknown command ${command}; use start, status or stop`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(HARNESS_DIR, 'stack.mjs')) {
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    if (error.cause) {
      process.stderr.write(`cause: ${error.cause.stack ?? error.cause}\n`);
    }
    process.exitCode = 1;
  });
}
