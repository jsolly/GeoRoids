// Shared helpers for the judging harness: argument parsing, ports, owned processes and paths.
// Plain Node, no dependencies beyond the repository's own node_modules.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
export const GAUNTLET_DIR = resolve(HARNESS_DIR, '..');
export const DEFAULT_OUT_ROOT = join(GAUNTLET_DIR, 'harness-out');

/**
 * Whether the module at `url` is the script Node was started with. Real paths, because remote
 * play lays the harness out as links and Node names a module by the file behind the link.
 */
export function isMain(url) {
  const script = process.argv[1];
  return (
    script !== undefined &&
    existsSync(script) &&
    realpathSync(script) === realpathSync(fileURLToPath(url))
  );
}

const FLAG = /^--([^=]+)(?:=(.*))?$/u;
const FRACTION = /\.\d+Z$/u;

/** Parse `--key value`, `--key=value` and bare `--flag` into an object; positionals go to `_`. */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let index = 0; index < argv.length; index++) {
    const match = FLAG.exec(argv[index]);
    if (!match) {
      out._.push(argv[index]);
      continue;
    }
    const key = match[1];
    if (match[2] !== undefined) {
      out[key] = match[2];
    } else if (index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
      out[key] = argv[index + 1];
      index++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

export function intArg(value, fallback) {
  if (value === undefined || value === true) {
    return fallback;
  }
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected an integer, got ${value}`);
  }
  return parsed;
}

export function numArg(value, fallback) {
  if (value === undefined || value === true) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number, got ${value}`);
  }
  return parsed;
}

export function listArg(value, fallback) {
  if (value === undefined || value === true) {
    return fallback;
  }
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

let pause = delay;

/** Sleep on another clock from here on: a stepped recording's pilots wait in frames (stepped.mjs). */
export function sleepOn(clock) {
  pause = clock;
}

export function sleep(ms) {
  return pause(ms);
}

export function ensureDir(path) {
  mkdirSync(path, { recursive: true });
  return path;
}

export function opaqueId(bytes = 6) {
  return randomBytes(bytes).toString('hex');
}

/** Cryptographically shuffled copy. */
export function shuffled(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const pick = randomBytes(4).readUInt32BE(0) % (index + 1);
    [copy[index], copy[pick]] = [copy[pick], copy[index]];
  }
  return copy;
}

export function stamp() {
  return new Date().toISOString().replaceAll(':', '').replace(FRACTION, 'Z');
}

/** Resolves true when nothing listens on 127.0.0.1:port. */
export function portFree(port) {
  return new Promise((resolvePort) => {
    const probe = createServer();
    probe.once('error', () => resolvePort(false));
    probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      probe.close(() => resolvePort(true));
    });
  });
}

export async function waitForHttp(url, { timeoutMs = 120_000, label = url } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (response.ok) {
        return response;
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(400);
  }
  throw new Error(`${label} did not become healthy within ${timeoutMs} ms (${lastError})`);
}

/** Linux process start time in clock ticks since boot (field 22 of /proc/<pid>/stat). */
export function processStart(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return fields[19] ?? null;
  } catch {
    return null;
  }
}

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Start a detached child in its own process group with output appended to a log file. */
export function startLogged(command, args, { cwd, env, logFile }) {
  ensureDir(dirname(logFile));
  return spawn('bash', ['-c', 'exec "$@" >>"$HARNESS_LOG" 2>&1', 'harness', command, ...args], {
    cwd,
    env: { ...env, HARNESS_LOG: logFile },
    detached: true,
    stdio: 'ignore',
  });
}

/** What `killOwnedGroup` needs to recognize a child later. */
export function recordOf(child) {
  return { pid: child.pid, start: processStart(child.pid) };
}

/** `startLogged` for a child that outlives this process; returns its record. */
export function spawnLogged(command, args, options) {
  const child = startLogged(command, args, options);
  child.unref();
  return recordOf(child);
}

/** Kill a process group we recorded, only while its pid still carries the recorded start time. */
export async function killOwnedGroup(record, { graceMs = 5000 } = {}) {
  if (!record?.pid) {
    return 'missing';
  }
  if (!processAlive(record.pid)) {
    return 'gone';
  }
  if (record.start && processStart(record.pid) !== record.start) {
    return 'pid-reused';
  }
  const signalGroup = (signal) => {
    try {
      process.kill(-record.pid, signal);
    } catch {
      try {
        process.kill(record.pid, signal);
      } catch {
        // Already gone.
      }
    }
  };
  signalGroup('SIGTERM');
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && processAlive(record.pid)) {
    await sleep(100);
  }
  if (processAlive(record.pid)) {
    signalGroup('SIGKILL');
    return 'killed';
  }
  // The group leader exited; sweep any straggler in the group.
  signalGroup('SIGKILL');
  return 'stopped';
}

export function harnessStateRoot() {
  return process.env.HARNESS_STATE_ROOT ?? join(tmpdir(), 'georoids-harness');
}

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0 && options.allowFailure !== true) {
    throw new Error(
      `${command} ${args.join(' ')} exited ${result.status}\n${(result.stderr ?? '').slice(-4000)}`
    );
  }
  return result;
}

export function requireCheckout(dir) {
  const root = resolve(dir);
  if (!existsSync(join(root, 'package.json')) || !existsSync(join(root, 'server.ts'))) {
    throw new Error(`${root} is not a GeoRoids checkout (package.json and server.ts expected)`);
  }
  if (!existsSync(join(root, 'node_modules', '.bin', 'astro'))) {
    throw new Error(
      `${root}/node_modules is missing. Run \`npm ci\` (or \`npm run worktree:init\`) in that checkout first.`
    );
  }
  return root;
}

export function log(...parts) {
  process.stderr.write(`[harness ${new Date().toISOString().slice(11, 23)}] ${parts.join(' ')}\n`);
}

/**
 * Exit promptly on SIGINT/SIGTERM. Playwright's own handler closes the browser but leaves
 * the script running, which would keep a killed capture alive with a stack stopped under it.
 */
export function exitOnSignals() {
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    process.once(signal, () => {
      log(`${signal}: exiting`);
      process.exit(code);
    });
  }
}
