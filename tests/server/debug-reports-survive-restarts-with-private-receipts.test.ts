/* @vitest-environment node */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { createServerInstance } from '../../server/createServer';
import { SERVER_RELEASE_ID } from '../../server/release';
import type { DebugReportSubmission } from '../../shared-types';

const servers: ReturnType<typeof createServerInstance>[] = [];
const directories: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const report: DebugReportSubmission = {
  version: 1,
  id: '12345678-1234-4123-8123-123456789abc',
  receiptToken: 'a'.repeat(64),
  description: 'Ship movement stopped while the socket was disconnected.',
  submittedAt: '2026-10-15T12:00:00.000Z',
  diagnostics: {
    state: {
      version: 1,
      capturedAt: '2026-10-15T11:59:00.000Z',
      sessionId: 'disconnected-page',
      connected: false,
    },
    recentLogs: [],
  },
};

async function start(
  path: string,
  options: {
    nodeEnv?: 'test' | 'production';
    serveClientFrom?: string;
    holdDelivery?: boolean;
    testLogPath?: string;
  } = {}
) {
  const server = createServerInstance({
    port: 0,
    nodeEnv: options.nodeEnv ?? 'test',
    ...(options.serveClientFrom === undefined ? {} : { serveClientFrom: options.serveClientFrom }),
    debugReports: {
      path,
      ...(options.holdDelivery === true ? { holdDelivery: true } : {}),
      ...(options.testLogPath === undefined ? {} : { testLogPath: options.testLogPath }),
      limits: { minimumFreeBytes: 0 },
    },
  });
  servers.push(server);
  return { server, origin: `http://127.0.0.1:${await server.listening}` };
}

test('debug route variants remain excluded from indexing without static client serving', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-report-noindex-'));
  directories.push(directory);
  const { origin } = await start(join(directory, 'reports.sqlite'));
  for (const route of ['/debug', '/debug/', '/debug/?incident=test', '/debug/index.html']) {
    const response = await fetch(`${origin}${route}`);
    expect(response.status).toBe(404);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  }
  expect((await fetch(`${origin}/health`)).headers.get('X-Robots-Tag')).toBeNull();
});

const LOG_LINE_MAX_BYTES = 8192;

function recordedReport(token: string): DebugReportSubmission {
  return {
    ...report,
    receiptToken: token,
    description: `${token} Ship "stopped" with \\\\ a disconnected socket. ${'detail '.repeat(400)}`,
    diagnostics: {
      ...report.diagnostics,
      state: { ...report.diagnostics.state, browser: 'B'.repeat(12_000) },
    },
  };
}

async function waitUntilDelivered(
  origin: string,
  submission: DebugReportSubmission
): Promise<void> {
  await vi.waitFor(
    async () => {
      const status = await fetch(`${origin}/debug-reports/${submission.id}`, {
        headers: { Authorization: `Bearer ${submission.receiptToken}` },
      });
      expect(status.status).toBe(200);
      expect(await status.json()).toEqual({ id: submission.id, state: 'delivered' });
    },
    { timeout: 20_000, interval: 50 }
  );
}

function reconstructLog(path: string, submission: DebugReportSubmission): void {
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0);
  expect(lines.length).toBeGreaterThan(1);
  const parts = lines.map((line) => {
    expect(Buffer.byteLength(`${line}\n`)).toBeLessThanOrEqual(LOG_LINE_MAX_BYTES);
    const value: unknown = JSON.parse(line);
    expect(value).toEqual(expect.any(Object));
    return value as Record<string, unknown>;
  });
  const [first] = parts;
  if (!first) {
    throw new Error('Missing debug report log');
  }
  expect(first['kind']).toBe('georoids-debug-report');
  expect(first['reportId']).toBe(submission.id);
  expect(first['releaseId']).toBe(SERVER_RELEASE_ID);
  expect(first['receivedAt']).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u));
  const partCount = first['partCount'];
  expect(partCount).toEqual(expect.any(Number));
  expect(partCount as number).toBeGreaterThan(1);
  expect(partCount).toBe(parts.length);
  const ordered = [...parts].sort(
    (left, right) => Number(left['partIndex']) - Number(right['partIndex'])
  );
  const indexes = ordered.map((part) => part['partIndex']);
  expect(indexes).toEqual(Array.from({ length: ordered.length }, (_, index) => index + 1));
  for (const part of parts) {
    expect(part['partCount']).toBe(partCount);
    expect(part['totalBytes']).toBe(first['totalBytes']);
    expect(part['sha256']).toBe(first['sha256']);
    expect(part['receivedAt']).toBe(first['receivedAt']);
    expect(part['releaseId']).toBe(first['releaseId']);
    expect(part['excerpt']).toBe(first['excerpt']);
    expect(part['reportId']).toBe(submission.id);
  }
  const bytes = Buffer.concat(ordered.map((part) => Buffer.from(String(part['chunk']), 'base64')));
  expect(bytes.byteLength).toBe(first['totalBytes']);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(first['sha256']);
  const bundle = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
  expect(bundle['id']).toBe(submission.id);
  expect(bundle['releaseId']).toBe(SERVER_RELEASE_ID);
  expect(bundle['description']).toEqual(expect.any(String));
  expect(String(bundle['description'])).not.toContain(submission.receiptToken);
  expect(String(bundle['description'])).toContain('disconnected socket');
  expect(bundle['excerpt']).toBe(first['excerpt']);
  expect(String(first['excerpt'])).not.toContain(submission.receiptToken);
  expect(String(first['excerpt']).length).toBeLessThanOrEqual(100);
  const serialized = readFileSync(path, 'utf8');
  expect(serialized).not.toContain(submission.receiptToken);
  expect(serialized).not.toContain('TODOIST_API_TOKEN');
  expect(serialized).not.toContain('api.todoist.com');
}

test('a disconnected browser saves through HTTP, then the restarted server logs it without a Todoist credential', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-report-http-'));
  directories.push(directory);
  const path = join(directory, 'reports.sqlite');
  const logPath = join(directory, 'stdout-log.txt');
  const submission = recordedReport('ab'.repeat(32));
  const first = await start(path, { holdDelivery: true, testLogPath: logPath });
  const saved = await fetch(`${first.origin}/debug-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://www.georoids.com' },
    body: JSON.stringify(submission),
  });
  expect(saved.status).toBe(202);
  expect(saved.headers.get('Access-Control-Allow-Origin')).toBe('https://www.georoids.com');
  expect(await saved.json()).toEqual({ id: submission.id, state: 'pending' });
  await first.server.close();
  const second = await start(path, { testLogPath: logPath });
  await waitUntilDelivered(second.origin, submission);
  reconstructLog(logPath, submission);
  const logged = readFileSync(logPath);
  const duplicate = await fetch(`${second.origin}/debug-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(submission),
  });
  expect(duplicate.status).toBe(202);
  expect(await duplicate.json()).toEqual({ id: submission.id, state: 'delivered' });
  const hidden = await fetch(`${second.origin}/debug-reports/${submission.id}`, {
    headers: { Authorization: `Bearer ${'b'.repeat(64)}` },
  });
  expect(hidden.status).toBe(404);
  expect(await hidden.text()).not.toContain('disconnected socket');
  await vi.waitFor(
    async () => {
      const health = await fetch(`${second.origin}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({
        debugReports: { pending: 0, blocked: 0 },
        debugReportPosts: { requests: 1, outcomes: { accepted: 1 } },
        world: { players: 0 },
      });
    },
    { timeout: 20_000, interval: 50 }
  );
  await second.server.close();
  const third = await start(path, { testLogPath: logPath });
  await waitUntilDelivered(third.origin, submission);
  expect(readFileSync(logPath)).toEqual(logged);
});

test('invalid origins and malformed reports are refused without making the game unhealthy', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-report-rejections-'));
  directories.push(directory);
  const { origin } = await start(join(directory, 'reports.sqlite'));
  const forbidden = await fetch(`${origin}/debug-reports`, {
    method: 'POST',
    headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
  expect(forbidden.status).toBe(403);
  expect(forbidden.headers.get('Access-Control-Allow-Origin')).toBeNull();
  const malformed = await fetch(`${origin}/debug-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  expect(malformed.status).toBe(400);
  const health = await fetch(`${origin}/health`);
  expect(health.status).toBe(200);
  expect(await health.json()).toMatchObject({
    debugReportPosts: { requests: 2, outcomes: { clientRejected: 2 } },
  });
  const malformedTargetStatus = await new Promise<number>((resolve, reject) => {
    const req = request(`${origin}/`, { path: '//[/' }, (res) => {
      res.resume();
      res.once('end', () => resolve(res.statusCode ?? 0));
    });
    req.once('error', reject);
    req.end();
  });
  expect(malformedTargetStatus).toBe(400);
  expect((await fetch(`${origin}/health`)).status).toBe(200);
});

test('sixty-one rejected POST attempts keep their responses while other report routes stay outside observation', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-report-observation-'));
  directories.push(directory);
  const { origin } = await start(join(directory, 'reports.sqlite'));
  for (let index = 0; index < 61; index++) {
    const response = await fetch(`${origin}/debug-reports?ignored=private`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'X-Real-IP': `192.0.2.${index + 1}` },
      body: 'private report content',
    });
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: 'Reports require application/json' });
  }
  for (const path of ['/debug-reports', '/debug-reports/', `/debug-reports/${report.id}`]) {
    const response = await fetch(`${origin}${path}`);
    await response.text();
  }
  const trailingPost = await fetch(`${origin}/debug-reports/`, { method: 'POST' });
  expect(trailingPost.status).toBe(405);
  await trailingPost.text();
  const health = await fetch(`${origin}/health`);
  const data = await health.text();
  expect(JSON.parse(data)).toMatchObject({
    debugReportPosts: {
      mode: 'observe-only',
      requests: 61,
      outcomes: { accepted: 0, rateLimited: 0, clientRejected: 61, aborted: 0 },
      unattributedRequests: 0,
      capacityExcludedRequests: 0,
    },
  });
  expect(data).not.toContain('192.0.2.');
  expect(data).not.toContain('127.0.0.1');
  expect(data).not.toContain('private');
  expect(data).not.toContain(report.receiptToken);
});

function previewClient(directory: string): string {
  const root = join(directory, 'client');
  mkdirSync(root);
  writeFileSync(join(root, 'index.html'), '<title>Owned preview client</title>');
  return root;
}

test('a preview browser saves a report from its own origin and keeps its receipt private', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-preview-report-'));
  directories.push(directory);
  const { origin } = await start(join(directory, 'reports.sqlite'), {
    nodeEnv: 'production',
    serveClientFrom: previewClient(directory),
  });
  // Railway terminates TLS before forwarding the browser's HTTPS Origin to Node.
  const browserOrigin = origin.replace('http:', 'https:');
  for (const allowedOrigin of [origin, browserOrigin]) {
    const preflight = await fetch(`${origin}/debug-reports`, {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(allowedOrigin);
  }
  const saved = await fetch(`${origin}/debug-reports`, {
    method: 'POST',
    headers: { Origin: browserOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
  expect(saved.status).toBe(202);
  expect(saved.headers.get('Access-Control-Allow-Origin')).toBe(browserOrigin);
  expect(await saved.json()).toEqual({ id: report.id, state: 'pending' });
  await waitUntilDelivered(origin, report);
  const status = await fetch(`${origin}/debug-reports/${report.id}`, {
    headers: { Origin: browserOrigin, Authorization: `Bearer ${report.receiptToken}` },
  });
  expect(status.status).toBe(200);
  expect(status.headers.get('Access-Control-Allow-Origin')).toBe(browserOrigin);
  expect(await status.json()).toEqual({ id: report.id, state: 'delivered' });
  const hidden = await fetch(`${origin}/debug-reports/${report.id}`, {
    headers: { Origin: browserOrigin, Authorization: `Bearer ${'b'.repeat(64)}` },
  });
  expect(hidden.status).toBe(404);
  expect(await hidden.text()).not.toContain(report.description);
});

test('preview reporting refuses foreign and malformed origins even with a forged forwarded host', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-preview-report-origins-'));
  directories.push(directory);
  const { origin } = await start(join(directory, 'reports.sqlite'), {
    nodeEnv: 'production',
    serveClientFrom: previewClient(directory),
  });
  const host = new URL(origin).host;
  for (const refusedOrigin of [
    'https://attacker.example',
    'null',
    'not-an-origin',
    `ftp://${host}`,
    `http://user@${host}`,
    `${origin}/`,
    `${origin}/debug`,
    `${origin}?report=1`,
    `${origin}#report`,
    'http://127.0.0.1',
  ]) {
    const response = await fetch(`${origin}/debug-reports`, {
      method: 'OPTIONS',
      headers: { Origin: refusedOrigin, 'X-Forwarded-Host': 'attacker.example' },
    });
    expect(response.status, refusedOrigin).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin'), refusedOrigin).toBeNull();
  }
  const forbiddenUpload = await fetch(`${origin}/debug-reports`, {
    method: 'POST',
    headers: {
      Origin: 'https://attacker.example',
      'X-Forwarded-Host': 'attacker.example',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(report),
  });
  expect(forbiddenUpload.status).toBe(403);
  expect(forbiddenUpload.headers.get('Access-Control-Allow-Origin')).toBeNull();
  // The worker loads `tsx` on its own thread, so a /health read taken straight
  // after startup can land before the queue has ever been counted. Wait for a
  // measured depth, then assert it is empty. Asserting zero against an
  // unmeasured queue proves nothing -- it is what a fabricated zero used to
  // hide. The deadline bounds a failure; it is not a speed assertion.
  await vi.waitFor(
    async () => {
      const health = await fetch(`${origin}/health`);
      expect(health.status).toBe(200);
      const body = (await health.json()) as {
        debugReports?: { pending: number | null; blocked: number | null };
      };
      expect(body.debugReports?.pending).toBe(0);
      expect(body.debugReports?.blocked).toBe(0);
    },
    { timeout: 20_000, interval: 100 }
  );
});

test('production reporting still requires an explicitly allowed origin when it serves no client', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-production-report-origins-'));
  directories.push(directory);
  const { origin } = await start(join(directory, 'reports.sqlite'), { nodeEnv: 'production' });
  const forbidden = await fetch(`${origin}/debug-reports`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
  expect(forbidden.status).toBe(403);
  expect(forbidden.headers.get('Access-Control-Allow-Origin')).toBeNull();
  const saved = await fetch(`${origin}/debug-reports`, {
    method: 'POST',
    headers: { Origin: 'https://www.georoids.com', 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
  expect(saved.status).toBe(202);
  expect(saved.headers.get('Access-Control-Allow-Origin')).toBe('https://www.georoids.com');
  expect(await saved.json()).toEqual({ id: report.id, state: 'pending' });
});
