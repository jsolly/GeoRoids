// Start, inspect or stop one isolated GeoRoids stack (client + WebSocket game server, and
// optionally the netem impairment proxy) for ANY checkout, on caller-chosen ports.
//
//   node stack.mjs start  [--checkout DIR] [--client-port 4310] [--server-port 4311]
//                         [--mode built|dev] [--playground 1|0] [--seed N] [--netem]
//                         [--netem-port 4312] [--delay 150 --jitter 30 --loss 0.02 --stall MS]
//                         [--live-minutes 120]
//   node stack.mjs status [--client-port 4310]
//   node stack.mjs stop   [--client-port 4310]
//
// Every start gets a fresh disposable world under the stack's state directory, so saved
// worlds never leak between runs. The game server is stage-server.mjs: the checkout's own
// server, seeded with --seed, plus the routes that stage a scenario (capture.mjs restarts it
// before every scenario, so each one starts from the same fresh world). `stop` signals only
// the process groups this stack recorded (pid + /proc start time), never anything found by port.
//
// A stack outlives `start` so that recordings and live play can use it in turn. It stops by
// itself when a process using it is killed, or once nobody has used it for --live-minutes
// (lifetime.mjs).
import { once } from 'node:events';
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { askToStop, hold, keep, pathsInUse, requireFreeSpace, spawnKeeper } from './lifetime.mjs';
import {
  ensureDir,
  GAUNTLET_DIR,
  HARNESS_DIR,
  harnessStateRoot,
  intArg,
  killOwnedGroup,
  log,
  numArg,
  parseArgs,
  portFree,
  processAlive,
  processStart,
  recordOf,
  requireCheckout,
  spawnLogged,
  stamp,
  startLogged,
  waitForHttp,
} from './util.mjs';

export const DEFAULT_CHECKOUT = resolve(GAUNTLET_DIR, '..', '..');
/** The world seed every harness world starts from: the one a fresh production world takes. */
export const DEFAULT_SEED = 0x7ec01d;

/** Folders and logs of runs that nobody stopped or read are deleted once they are this old. */
const LEFTOVER_MS = 60 * 60 * 1000;
const LOGS_MS = 24 * LEFTOVER_MS;
const STACK_FOLDER = /^stack-(\d+)$/u;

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

/** Replaced in one step, so a process killed while saving never leaves half a record. */
function saveState(state) {
  const file = join(stateDirFor(state.clientPort), 'stack.json');
  writeFileSync(`${file}.new`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.new`, file);
}

/** The stamp every folder of the recorded run carries. */
function runIdOf(state) {
  return basename(state.logDir).slice('logs-'.length);
}

function removeIfEmpty(dir) {
  try {
    rmdirSync(dir);
  } catch (error) {
    if (!['ENOTEMPTY', 'ENOENT'].includes(error.code)) {
      throw error;
    }
  }
}

/**
 * Stop one run's processes and delete its folders. Its logs stay when asked, and so does a folder
 * another process still uses, such as a build that `stepped.mjs --dist` serves, until a later sweep.
 */
async function tearDown(clientPort, runId, { keepLogs }) {
  const stateDir = stateDirFor(clientPort);
  const ofThisRun = () => {
    const state = readState(clientPort);
    return state !== null && runIdOf(state) === runId ? state : null;
  };
  const processes = ofThisRun()?.processes ?? {};
  const outcome = {};
  // Client first so no page reconnects while the server goes away.
  for (const name of ['build', 'client', 'netem', 'server']) {
    if (processes[name]) {
      outcome[name] = await killOwnedGroup(processes[name]);
    }
  }
  const inUse = pathsInUse();
  for (const kind of keepLogs ? ['world', 'dist', 'cache'] : ['world', 'dist', 'cache', 'logs']) {
    const folder = join(stateDir, `${kind}-${runId}`);
    if (!inUse?.includes(folder)) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  if (ofThisRun() !== null) {
    rmSync(join(stateDir, 'stack.json'));
  }
  removeIfEmpty(stateDir);
  return { clientPort, stopped: true, outcome, logs: join(stateDir, `logs-${runId}`) };
}

/**
 * Clear what earlier runs left: a recorded run with no live process, or whose keeper was killed,
 * and old folders that no record names. A stack with a live process keeps its whole folder.
 */
async function sweep() {
  const root = ensureDir(harnessStateRoot());
  const inUse = pathsInUse();
  for (const name of readdirSync(root)) {
    const clientPort = STACK_FOLDER.exec(name)?.[1];
    if (clientPort === undefined) {
      continue;
    }
    const state = readState(clientPort);
    if (state !== null) {
      const live = liveProcesses(state);
      if (live.keeper ?? Object.values(live).some(Boolean)) {
        continue;
      }
      await tearDown(clientPort, runIdOf(state), { keepLogs: true });
    }
    const stateDir = join(root, name);
    // Without /proc nothing shows whether an unrecorded folder is in use, so it stays.
    if (inUse === null || inUse.includes(`${stateDir}/`) || !existsSync(stateDir)) {
      continue;
    }
    for (const entry of readdirSync(stateDir)) {
      const path = join(stateDir, entry);
      const age = Date.now() - statSync(path).mtimeMs;
      if (age > (entry.startsWith('logs-') ? LOGS_MS : LEFTOVER_MS)) {
        rmSync(path, { recursive: true, force: true });
      }
    }
    removeIfEmpty(stateDir);
  }
}

/** The environment every server start inherits; the checkout's own .env.local must not steer it. */
function serverBaseEnv() {
  const env = { ...process.env };
  delete env.VITEST;
  return env;
}

/** Start the stack's game server on `state.worldDir` and wait until /health answers. */
async function spawnServer(state, baseEnv) {
  log(`starting game server on ${state.serverPort} (seed ${state.seed})`);
  state.processes.server = spawnLogged(
    process.execPath,
    [
      '--import',
      'tsx',
      join(HARNESS_DIR, 'stage-server.mjs'),
      '--checkout',
      state.checkout,
      '--seed',
      String(state.seed),
    ],
    {
      cwd: state.checkout,
      logFile: join(state.logDir, 'server.log'),
      env: {
        ...baseEnv,
        NODE_ENV: 'development',
        PORT: String(state.serverPort),
        GEOROIDS_LOCAL_PLAYGROUND: state.playground ? '1' : '0',
        GEOROIDS_WORLD_PATH: join(state.worldDir, 'world.sqlite'),
        GEOROIDS_DEBUG_REPORTS_ENABLED: '0',
        GEOROIDS_DEBUG_REPORTS_PATH: join(state.worldDir, 'debug-reports.sqlite'),
        GEOROIDS_TEST_LOG_DIR: join(state.logDir, 'server-logs'),
        SERVER_LOG_LEVEL: state.serverLogLevel,
      },
    }
  );
  saveState(state);
  await waitForHttp(state.serverHealth, { label: 'game server /health', timeoutMs: 90_000 });
}

/**
 * Tie the running stack on this port to this process: if the process is killed, the stack stops
 * with it. Every script that uses a stack calls this, most of them through `restartServer`.
 */
export async function useStack(clientPort) {
  const state = readState(clientPort);
  const live = state === null ? {} : liveProcesses(state);
  if (!(live.client && live.keeper)) {
    throw new Error(
      `No running harness stack on client port ${clientPort}. A stack stops when a recording on it is killed, or when nobody has used it for its --live-minutes. Start one: node ${join(HARNESS_DIR, 'stack.mjs')} start --client-port ${clientPort} --checkout DIR`
    );
  }
  if (await hold(state.processes.keeper)) {
    requireFreeSpace(harnessStateRoot());
  }
  return state;
}

/**
 * Stop the stack's game server and start it again on a fresh world from the same seed, so the
 * next scenario starts from exactly the world the last one did. The client keeps running.
 */
export async function restartServer(clientPort) {
  const state = await useStack(clientPort);
  await killOwnedGroup(state.processes.server);
  rmSync(state.worldDir, { recursive: true, force: true });
  state.worlds = (state.worlds ?? 0) + 1;
  state.worldDir = ensureDir(join(dirname(state.worldDir), String(state.worlds)));
  await spawnServer(state, serverBaseEnv());
  return state;
}

export async function stopStack(clientPort) {
  const state = readState(clientPort);
  if (state === null) {
    return { clientPort, stopped: false, reason: 'no recorded stack' };
  }
  // The keeper stops its own stack, so a stop and a dying user never do it twice at once.
  return liveProcesses(state).keeper
    ? await askToStop(state.processes.keeper)
    : await tearDown(clientPort, runIdOf(state), { keepLogs: true });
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
  const liveMinutes = numArg(options['live-minutes'], 120);
  if (liveMinutes <= 0) {
    throw new Error('--live-minutes must be above 0');
  }
  await sweep();
  requireFreeSpace(harnessStateRoot());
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
  const worldDir = ensureDir(join(stateDir, `world-${runId}`, '0'));
  const cacheDir = join(stateDir, `cache-${runId}`);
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
    seed: intArg(options.seed, DEFAULT_SEED),
    serverLogLevel: options['server-log-level'] ?? 'warn',
    worldDir,
    logDir,
    liveMinutes,
    startedAt: new Date().toISOString(),
    processes: {},
    clientUrl: `http://127.0.0.1:${clientPort}/`,
    serverHealth: `http://127.0.0.1:${serverPort}/health`,
  };
  const save = () => saveState(state);
  const baseEnv = serverBaseEnv();
  state.processes.keeper = await spawnKeeper(
    ['--client-port', clientPort, '--run', runId, '--live-minutes', liveMinutes].map(String),
    join(logDir, 'keeper.log')
  );
  save();
  try {
    if (mode === 'built') {
      const distDir = join(stateDir, `dist-${runId}`);
      log(`building client from ${checkout} into ${distDir}`);
      const buildLog = join(logDir, 'build.log');
      const build = startLogged(
        join(checkout, 'node_modules', '.bin', 'astro'),
        ['build', '--config', 'config/app/astro.ts', '--outDir', distDir],
        {
          cwd: checkout,
          env: {
            ...baseEnv,
            VITE_WEBSOCKET_URL: '',
            GEOROIDS_TEST_SESSION_DIR: cacheDir,
            ASTRO_TELEMETRY_DISABLED: '1',
          },
          logFile: buildLog,
        }
      );
      state.processes.build = recordOf(build);
      save();
      const [code] = await once(build, 'exit');
      state.processes.build = undefined;
      if (code !== 0) {
        throw new Error(`astro build failed\n${readFileSync(buildLog, 'utf8').slice(-4000)}`);
      }
      state.distDir = distDir;
    }
    await spawnServer(state, baseEnv);
    save();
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
            GEOROIDS_TEST_SESSION_DIR: cacheDir,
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
      `\nclient: ${state.clientUrl}\nserver: ${state.serverHealth}\nlives:  until ${state.liveMinutes} minutes after its last use, or until a process using it is killed\nstop:   node ${join(HARNESS_DIR, 'stack.mjs')} stop --client-port ${state.clientPort}\n`
    );
  } else if (command === 'stop') {
    process.stdout.write(`${JSON.stringify(await stopStack(clientPort), null, 2)}\n`);
  } else if (command === 'status') {
    process.stdout.write(`${JSON.stringify(stackStatus(clientPort), null, 2)}\n`);
  } else if (command === 'keep') {
    keep({
      liveMs: numArg(options['live-minutes']) * 60_000,
      stop: (how) => tearDown(clientPort, options.run, how),
    });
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
