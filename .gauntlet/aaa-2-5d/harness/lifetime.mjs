// How long a stack lives, and what stays of it on disk.
//
// Every stack has one keeper process (`stack.mjs keep`). Whoever uses the stack (`stack.mjs
// start` while it builds, then each recording, sync, perf or live-play script) holds an open
// loopback connection to that keeper. The system closes the connection when its process dies,
// however it dies, so nothing polls and nothing needs a chance to clean up:
//
//   - a user that dies by a signal (kill, `timeout`, Ctrl-C): the keeper stops the whole stack
//     and deletes the run's folders;
//   - a user that ends by itself, even with an error, first says `done`: the stack stays up for
//     the next user, and the keeper stops it once nobody has used it for its lifetime.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync, readdirSync, readFileSync, readlinkSync, statfsSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import process from 'node:process';
import { HARNESS_DIR, log, processStart } from './util.mjs';

const MIN_FREE_BYTES = 5e9;

/** Start the detached keeper of one run; `args` are the options of `stack.mjs keep`. */
export async function spawnKeeper(args, logFile) {
  const output = openSync(logFile, 'a');
  const child = spawn(process.execPath, [join(HARNESS_DIR, 'stack.mjs'), 'keep', ...args], {
    cwd: HARNESS_DIR,
    detached: true,
    stdio: ['ignore', output, output, 'ipc'],
  });
  closeSync(output);
  const port = await Promise.race([
    once(child, 'message').then(([message]) => message),
    once(child, 'exit').then(() => {
      throw new Error(`The stack's keeper did not start; see ${logFile}`);
    }),
  ]);
  const keeper = { pid: child.pid, start: processStart(child.pid), port };
  // The keeper ends with this channel until somebody holds it, so hold it before letting go.
  await hold(keeper);
  child.disconnect();
  child.unref();
  return keeper;
}

/** The keeper's side: watch the users' connections and call `stop({ keepLogs })` once. */
export function keep({ liveMs, stop }) {
  const sockets = new Set();
  const users = new Set();
  let lifetime = null;
  let ending = null;
  const end = (why, options) => {
    ending ??= (async () => {
      clearTimeout(lifetime);
      log(`stopping the stack: ${why}`);
      const result = await stop(options);
      server.close();
      for (const socket of sockets) {
        socket.write(JSON.stringify(result));
        socket.destroySoon();
      }
    })();
  };
  const server = createServer((socket) => {
    let done = false;
    sockets.add(socket);
    socket.on('data', (chunk) => {
      const words = chunk.toString().split('\n');
      if (words.includes('hold') && ending === null) {
        users.add(socket);
        clearTimeout(lifetime);
        socket.write('held');
      }
      done ||= words.includes('done');
      if (words.includes('stop')) {
        end('asked to', { keepLogs: true });
      }
    });
    socket.on('error', (error) => log(`a connection broke: ${error.message}`));
    socket.on('close', () => {
      sockets.delete(socket);
      if (!users.delete(socket) || users.size > 0 || ending !== null) {
        return;
      }
      if (done) {
        lifetime = setTimeout(() => end('its lifetime ended', { keepLogs: false }), liveMs);
      } else {
        end('its user died', { keepLogs: false });
      }
    });
  });
  server.listen(0, '127.0.0.1', () => process.send(server.address().port));
  process.once('disconnect', () => {
    if (users.size === 0) {
      end('its starter died', { keepLogs: false });
    }
  });
  process.once('SIGTERM', () => end('SIGTERM', { keepLogs: true }));
}

const held = new Set();

/** Tie the stack to this process until it exits. Returns false when it already was. */
export async function hold(keeper) {
  if (held.has(keeper.pid)) {
    return false;
  }
  const socket = connect(keeper.port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write('hold\n');
  const [answer] = await once(socket, 'data');
  if (answer.toString() !== 'held') {
    throw new Error('The stack is stopping; start it again.');
  }
  // The stack may be stopped under this process; its own requests then fail and say so.
  socket.on('error', () => {});
  socket.unref();
  held.add(keeper.pid);
  process.once('exit', (code) => {
    // Above 128 a signal ended this process (exitOnSignals), which counts as dying.
    if (code <= 128) {
      socket.write('done\n');
    }
  });
  return true;
}

/** Ask the keeper to stop its stack; resolves with what it stopped once all of it is gone. */
export async function askToStop(keeper) {
  const socket = connect(keeper.port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write('stop\n');
  return JSON.parse((await socket.toArray()).join(''));
}

/** Fail before a run fills the disk. */
export function requireFreeSpace(dir) {
  const { bavail, bsize } = statfsSync(dir);
  const free = bavail * bsize;
  if (free < MIN_FREE_BYTES) {
    throw new Error(
      `Only ${(free / 1e9).toFixed(1)} GB is free on the disk that holds ${dir}; a harness run needs ${MIN_FREE_BYTES / 1e9} GB. Free some space, then start again.`
    );
  }
}

/**
 * Every path another running process names in its arguments, environment, working directory or
 * open files, as one searchable text; null on a system without /proc.
 */
export function pathsInUse() {
  let pids;
  try {
    pids = readdirSync('/proc').filter(
      (name) => Number.parseInt(name, 10) > 0 && name !== String(process.pid)
    );
  } catch {
    return null;
  }
  const seen = [];
  const collect = (read) => {
    try {
      seen.push(read());
    } catch {
      // The process ended, or closed the file, while this looked.
    }
  };
  for (const pid of pids) {
    const dir = join('/proc', pid);
    collect(() => readFileSync(join(dir, 'cmdline'), 'utf8'));
    collect(() => readFileSync(join(dir, 'environ'), 'utf8'));
    collect(() => readlinkSync(join(dir, 'cwd')));
    collect(() => {
      for (const fd of readdirSync(join(dir, 'fd'))) {
        collect(() => readlinkSync(join(dir, 'fd', fd)));
      }
      return '';
    });
  }
  return seen.join('\n');
}
