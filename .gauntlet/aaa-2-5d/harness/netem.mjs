// Tiny TCP impairment proxy for WebSocket play.
//
// node netem.mjs --listen 4320 --target 127.0.0.1:4311 [--delay 150] [--jitter 30]
//   [--loss 0.02] [--stall <ms>] [--seed 1] [--stats <file.json>]
//
// Each direction is delayed independently by `delay` ms one way plus uniform jitter in
// [-jitter, +jitter]. TCP cannot drop bytes, so "loss" is modelled the way a lost segment
// looks to the application: with probability `loss` per forwarded chunk, that chunk and
// everything queued behind it (head-of-line blocking) is held for an extra `stall` ms,
// default 2 x delay + 100 ms (about one RTT for fast retransmit plus the dup-ACK wait at
// 30 Hz). Order is always preserved, as in TCP.
import { writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import process from 'node:process';
import { numArg, parseArgs } from './util.mjs';

const args = parseArgs(process.argv.slice(2));
const listenPort = Number(args.listen);
const [targetHost, targetPortText] = String(args.target ?? '127.0.0.1:3001').split(':');
const targetPort = Number(targetPortText);
const delayMs = numArg(args.delay, 150);
const jitterMs = numArg(args.jitter, 30);
const loss = numArg(args.loss, 0.02);
const stallMs = numArg(args.stall, 2 * delayMs + 100);
let seed = numArg(args.seed, 1) >>> 0 || 1;

function random() {
  // xorshift32: reproducible impairment for a given seed.
  seed ^= seed << 13;
  seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  seed >>>= 0;
  return seed / 4294967296;
}

const stats = {
  delayMs,
  jitterMs,
  loss,
  stallMs,
  connections: 0,
  chunks: { up: 0, down: 0 },
  bytes: { up: 0, down: 0 },
  stalls: { up: 0, down: 0 },
  maxQueueMs: { up: 0, down: 0 },
};

/**
 * Forward `from` to `to` through an ordered, delayed queue. One timer drains the
 * queue head first: separate timers per chunk can fire out of order, because Node
 * schedules each from its loop's cached clock while `due` is read from a live one,
 * and a swapped pair of chunks corrupts the WebSocket framing they carry.
 */
function impair(from, to, direction) {
  let lastDue = 0;
  const queue = [];
  let timer = null;
  let ended = false;
  const pump = () => {
    timer = null;
    const now = performance.now();
    while (queue.length > 0 && queue[0].due <= now) {
      const { chunk } = queue.shift();
      if (!to.destroyed) {
        to.write(chunk);
      }
    }
    if (queue.length > 0) {
      timer = setTimeout(pump, Math.max(0, queue[0].due - now));
    } else if (ended && !to.destroyed) {
      to.end();
    }
  };
  from.on('data', (chunk) => {
    const now = performance.now();
    let due = now + delayMs + (random() * 2 - 1) * jitterMs;
    if (random() < loss) {
      due += stallMs;
      stats.stalls[direction]++;
    }
    // Never reorder: a later chunk cannot overtake an earlier, stalled one.
    due = Math.max(due, lastDue);
    lastDue = due;
    stats.chunks[direction]++;
    stats.bytes[direction] += chunk.length;
    stats.maxQueueMs[direction] = Math.max(stats.maxQueueMs[direction], due - now);
    queue.push({ due, chunk });
    if (timer === null) {
      timer = setTimeout(pump, Math.max(0, queue[0].due - now));
    }
  });
  from.on('end', () => {
    ended = true;
    if (timer === null) {
      pump();
    }
  });
}

const server = createServer((client) => {
  stats.connections++;
  client.setNoDelay(true);
  const upstream = connect(targetPort, targetHost);
  upstream.setNoDelay(true);
  impair(client, upstream, 'up');
  impair(upstream, client, 'down');
  const close = () => {
    client.destroy();
    upstream.destroy();
  };
  client.on('error', close);
  upstream.on('error', close);
  client.on('close', () => setTimeout(close, delayMs + jitterMs + stallMs));
  upstream.on('close', () => setTimeout(close, delayMs + jitterMs + stallMs));
});

function writeStats() {
  if (typeof args.stats === 'string') {
    writeFileSync(args.stats, `${JSON.stringify(stats, null, 2)}\n`);
  }
}

const statsTimer = setInterval(writeStats, 2000);
statsTimer.unref();

server.listen(listenPort, '127.0.0.1', () => {
  process.stdout.write(
    `netem: 127.0.0.1:${listenPort} -> ${targetHost}:${targetPort} delay ${delayMs}±${jitterMs} ms, loss ${loss} as ${stallMs} ms stalls\n`
  );
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    writeStats();
    server.close();
    process.exit(0);
  });
}
