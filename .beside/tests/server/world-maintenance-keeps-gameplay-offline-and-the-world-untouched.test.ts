/* @vitest-environment node */

import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { expect, test } from 'vitest';
import { WorldStore } from '../../server/world/WorldStore';
import { SNAPSHOT_VERSION } from '../../shared/snapshotProtocol';
import { WORLD } from '../../shared/world';
import { HANG_GUARD_MS } from '../helpers/hang-guard';
import {
  expectMaintenanceHealth,
  idleKeepAlive,
  loopbackConnection,
  scratchDirectory,
  startMaintenance,
} from './server.helpers';

test('An operator can run maintenance, which refuses gameplay and commands, creates no world and closes idle peers on shutdown', async () => {
  const directory = scratchDirectory('maintenance');
  const worldPath = join(directory, 'must-not-exist.sqlite');
  const { child, port, origin } = await startMaintenance(worldPath);
  await expectMaintenanceHealth(origin);
  for (const { method, path } of [
    { method: 'GET', path: '/' },
    { method: 'GET', path: '/status' },
    { method: 'POST', path: '/health' },
    { method: 'POST', path: '/debug' },
    { method: 'POST', path: '/test/reset-world' },
    { method: 'POST', path: '/activate' },
  ]) {
    const response = await fetch(`${origin}${path}`, {
      method,
      ...(method === 'POST' ? { body: 'private-operator-input' } : {}),
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private-operator-input');
  }
  const peer = await loopbackConnection(port);
  peer.setTimeout(HANG_GUARD_MS, () => peer.destroy(new Error('Upgrade response did not close')));
  const capabilities = new URLSearchParams({
    snapshotVersion: String(SNAPSHOT_VERSION),
    asteroidInteractions: '1',
    explorationVersion: '1',
    cooperativeVersion: '1',
  });
  peer.write(
    [
      `GET /ws?${capabilities} HTTP/1.1`,
      'Host: localhost',
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      `Sec-WebSocket-Key: ${Buffer.alloc(16, 1).toString('base64')}`,
      '',
      '',
    ].join('\r\n')
  );
  let upgradeResponse = '';
  for await (const chunk of peer) {
    upgradeResponse += String(chunk);
  }
  expect(upgradeResponse).toBe(
    'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
  );
  // A connection the server has accepted, answered and now holds idle: shutdown must close it.
  const idle = await idleKeepAlive(port);
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
  child.kill('SIGTERM');
  expect(await exited).toEqual([0, null]);
  await idle.closed;
  expect(existsSync(worldPath)).toBe(false);
  expect(readdirSync(directory)).toEqual([]);
});

test('An operator can inspect the existing world while maintenance leaves it byte-identical', async () => {
  const directory = scratchDirectory('maintenance');
  const worldPath = join(directory, 'world.sqlite');
  const store = new WorldStore(worldPath);
  store.checkpoint(
    { seed: 83, startedAt: 10000, generation: WORLD.generation, exploration: [] },
    new Map(),
    [{ id: 'retained-pilot', name: 'Retained pilot', tokenHash: 'b'.repeat(64), score: 7300 }]
  );
  store.close();
  const before = readFileSync(worldPath);
  const files = readdirSync(directory);
  const { child, origin } = await startMaintenance(worldPath);
  await expectMaintenanceHealth(origin);
  expect(readFileSync(worldPath)).toEqual(before);
  expect(readdirSync(directory)).toEqual(files);
  const inspection = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/migrate-cooperative-world.ts', 'inspect', worldPath],
    { encoding: 'utf8', cwd: process.cwd(), timeout: HANG_GUARD_MS }
  );
  expect(inspection.status).toBe(0);
  expect(JSON.parse(inspection.stdout)).toMatchObject({
    mode: 'inspect',
    cooperative: null,
    legacyRowsPreserved: true,
  });
  // A read-only SQLite connection can create WAL/SHM sidecars. Attribute those
  // to the explicit operator command, then prove maintenance changes none of them.
  const inspectedFiles = readdirSync(directory);
  const inspectedBytes = inspectedFiles.map((file) => readFileSync(join(directory, file)));
  await expectMaintenanceHealth(origin);
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
  child.kill('SIGINT');
  expect(await exited).toEqual([0, null]);
  expect(readFileSync(worldPath)).toEqual(before);
  expect(readdirSync(directory)).toEqual(inspectedFiles);
  expect(inspectedFiles.map((file) => readFileSync(join(directory, file)))).toEqual(inspectedBytes);
});

test.each(['SIGTERM', 'SIGINT'])(
  'An operator can stop maintenance with %s as soon as it reports ready',
  async (signal) => {
    const directory = scratchDirectory('maintenance');
    const worldPath = join(directory, 'must-not-exist.sqlite');
    const preload = join(directory, 'signal-at-readiness.mjs');
    // Inject signal dispatch at the observable stdout boundary. This catches
    // ready-before-handlers deterministically rather than racing the OS scheduler.
    writeFileSync(
      preload,
      `
import process from 'node:process';
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...args) => {
  const result = write(chunk, ...args);
  if (String(chunk).includes('"event":"world_maintenance_ready"')) process.emit(${JSON.stringify(signal)});
  return result;
};
`
    );
    const { child } = await startMaintenance(worldPath, preload);
    const result =
      child.exitCode !== null || child.signalCode !== null
        ? [child.exitCode, child.signalCode]
        : await once(child, 'exit', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
    expect(result).toEqual([0, null]);
    expect(existsSync(worldPath)).toBe(false);
  }
);
