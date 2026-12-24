// Static server for a built GeoRoids client plus the same-origin `/ws`, `/logs` and
// `/debug-reports` routes the dev server proxies. Upgrades are piped as raw TCP, so the
// game protocol (whatever version) passes through untouched.
//
// node serve.mjs --root <dist> --port <client port> --upstream <host:port>
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { extname, join, normalize, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from './util.mjs';

const args = parseArgs(process.argv.slice(2));
const root = resolve(String(args.root));
const port = Number(args.port);
const [upstreamHost, upstreamPortText] = String(args.upstream).split(':');
const upstreamPort = Number(upstreamPortText);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.wasm': 'application/wasm',
};

/** Edge-injected analytics scripts that do not exist in a local build. */
const VERCEL_EDGE_SCRIPTS = /^\/_vercel\/(speed-insights|insights)\//u;
const PROXIED = ['/ws', '/logs', '/debug-reports', '/health'];

function proxied(pathname) {
  return PROXIED.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function resolveFile(pathname) {
  const decoded = decodeURIComponent(pathname);
  const candidate = normalize(join(root, decoded));
  if (!candidate.startsWith(root)) {
    return null;
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return candidate;
  }
  const index = join(candidate, 'index.html');
  if (existsSync(index)) {
    return index;
  }
  return null;
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://harness.local');
  if (proxied(url.pathname)) {
    const upstream = request(
      {
        host: upstreamHost,
        port: upstreamPort,
        method: req.method,
        path: req.url,
        headers: req.headers,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );
    upstream.on('error', () => {
      res.writeHead(502).end('upstream unavailable');
    });
    req.pipe(upstream);
    return;
  }
  const file = resolveFile(url.pathname);
  if (!file && VERCEL_EDGE_SCRIPTS.test(url.pathname)) {
    // Vercel serves its analytics scripts at the edge; locally an empty script keeps
    // the console free of a 404 that would otherwise show up in every run's errors.
    res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
    res.end('');
    return;
  }
  if (!file) {
    const missing = resolveFile('/404.html');
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    if (missing) {
      createReadStream(missing).pipe(res);
    } else {
      res.end('not found');
    }
    return;
  }
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
});

server.on('upgrade', (req, socket, head) => {
  const upstream = connect(upstreamPort, upstreamHost, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let index = 0; index < req.rawHeaders.length; index += 2) {
      lines.push(`${req.rawHeaders[index]}: ${req.rawHeaders[index + 1]}`);
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head.length > 0) {
      upstream.write(head);
    }
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.setNoDelay(true);
  socket.setNoDelay(true);
  const close = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on('error', close);
  socket.on('error', close);
  upstream.on('close', close);
  socket.on('close', close);
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`serve: http://127.0.0.1:${port}/ -> ${root} (upstream ${args.upstream})\n`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
