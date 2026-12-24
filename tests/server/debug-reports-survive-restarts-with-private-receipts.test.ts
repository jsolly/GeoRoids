/* @vitest-environment node */
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { DebugReportSubmission } from '../../shared-types';
import {
  expectWholeReportInLog,
  previewClient,
  recordedReport,
  reportServer,
  scratchDirectory,
  waitUntilDelivered,
} from './server.helpers';

// Each scenario's report store lives in a scratch directory made before its server starts, so the
// directory is removed only after every server the scenario started has closed its store.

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

test('An operator can keep every debug route out of search indexes on a server that serves no client', async () => {
  const directory = scratchDirectory('report-noindex');
  const { origin } = await reportServer(join(directory, 'reports.sqlite'));
  for (const route of ['/debug', '/debug/', '/debug/?incident=test', '/debug/index.html']) {
    const response = await fetch(`${origin}${route}`);
    expect(response.status).toBe(404);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  }
  expect((await fetch(`${origin}/health`)).headers.get('X-Robots-Tag')).toBeNull();
});

test('A pilot can save a debug report while disconnected, and the restarted server logs it once without its receipt', async () => {
  const directory = scratchDirectory('report-http');
  const path = join(directory, 'reports.sqlite');
  const logPath = join(directory, 'stdout-log.txt');
  const submission = recordedReport(report, 'ab'.repeat(32));
  const first = await reportServer(path);
  const saved = await fetch(`${first.origin}/debug-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://www.georoids.com' },
    body: JSON.stringify(submission),
  });
  expect(saved.status).toBe(202);
  expect(saved.headers.get('Access-Control-Allow-Origin')).toBe('https://www.georoids.com');
  expect(await saved.json()).toEqual({ id: submission.id, state: 'pending' });
  await first.shutdown();
  const second = await reportServer(path, { logPath });
  await waitUntilDelivered(second.origin, submission);
  expectWholeReportInLog(logPath, submission);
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
  const health = await fetch(`${second.origin}/health`);
  expect(health.status).toBe(200);
  expect(await health.json()).toMatchObject({
    debugReportPosts: { requests: 1, outcomes: { accepted: 1 } },
    world: { players: 0 },
  });
  await second.shutdown();
  const third = await reportServer(path, { logPath });
  await waitUntilDelivered(third.origin, submission);
  expect(readFileSync(logPath)).toEqual(logged);
});

test('An operator can see foreign origins and malformed reports refused while the game stays healthy', async () => {
  const directory = scratchDirectory('report-rejections');
  const { origin } = await reportServer(join(directory, 'reports.sqlite'));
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

test('An operator can count sixty-one refused report posts without the health page naming who sent them', async () => {
  const directory = scratchDirectory('report-observation');
  const { origin } = await reportServer(join(directory, 'reports.sqlite'));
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

test('A pilot on a preview can save a debug report from the preview’s own origin and keep the receipt private', async () => {
  const directory = scratchDirectory('preview-report');
  const { origin } = await reportServer(join(directory, 'reports.sqlite'), {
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
  const status = await fetch(`${origin}/debug-reports/${report.id}`, {
    headers: { Origin: browserOrigin, Authorization: `Bearer ${report.receiptToken}` },
  });
  expect(status.status).toBe(200);
  expect(status.headers.get('Access-Control-Allow-Origin')).toBe(browserOrigin);
  expect(await status.json()).toEqual({ id: report.id, state: 'pending' });
  const hidden = await fetch(`${origin}/debug-reports/${report.id}`, {
    headers: { Origin: browserOrigin, Authorization: `Bearer ${'b'.repeat(64)}` },
  });
  expect(hidden.status).toBe(404);
  expect(await hidden.text()).not.toContain(report.description);
});

test('An operator can rely on a preview refusing reports from foreign or malformed origins, even with a forged forwarded host', async () => {
  const directory = scratchDirectory('preview-report-origins');
  const world = await reportServer(join(directory, 'reports.sqlite'), {
    nodeEnv: 'production',
    serveClientFrom: previewClient(directory),
  });
  const { origin } = world;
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
  // The worker loads `tsx` on its own thread, so a /health read taken straight after startup can
  // land before the queue has ever been counted. Wait for the worker's first measured depth, then
  // assert it is empty: zero against an unmeasured queue proves nothing.
  const worker = world.server.reportWorker;
  if (worker === undefined) {
    throw new Error('This server has no debug report worker');
  }
  await worker.measuredForTesting();
  const health = await fetch(`${origin}/health`);
  expect(health.status).toBe(200);
  expect(await health.json()).toMatchObject({ debugReports: { pending: 0, blocked: 0 } });
});

test('An operator can rely on production accepting reports only from an allowed origin when it serves no client', async () => {
  const directory = scratchDirectory('production-report-origins');
  const { origin } = await reportServer(join(directory, 'reports.sqlite'), {
    nodeEnv: 'production',
  });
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
