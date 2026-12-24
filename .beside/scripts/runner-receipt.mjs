import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// The final receipt a benchmark run writes once its processes, session and lock
// are gone: scripts/benchmark-runner.sh and benchmarks/loaded-battle.ts call
// `node scripts/runner-receipt.mjs <artifacts> <destination> <mode> <root> <pid>
// <startedAt> <exitCode> <cleanup> <timedOut> <lockHeld> <session> <signal>`.

const digest = (value) => createHash('sha256').update(value).digest('hex');
function atomicJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}
function artifactsIn(directory, excluded) {
  const rows = [];
  for (const item of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (excluded.includes(item.name)) {
      continue;
    }
    const path = join(directory, item.name);
    assert(!item.isSymbolicLink(), `Artifact retention refuses symlinks: ${path}`);
    if (item.isDirectory()) {
      rows.push(...artifactsIn(path, excluded));
    } else {
      const info = lstatSync(path);
      assert(info.isFile(), `Unsupported retained artifact: ${path}`);
      rows.push({ path, bytes: info.size, sha256: digest(readFileSync(path)) });
    }
  }
  return rows;
}
function main([
  home,
  destination,
  mode,
  root,
  pid,
  startedAt,
  code,
  cleanup,
  timedOut,
  lockHeld,
  session,
  signal,
]) {
  const success =
    Number(code) === 0 &&
    cleanup === 'true' &&
    timedOut === 'false' &&
    lockHeld === 'false' &&
    (!session || !existsSync(session)) &&
    !signal;
  const receipt = {
    version: 1,
    kind: 'georoids-runner-final',
    runId: randomUUID(),
    worktree: realpathSync(root),
    mode,
    ownerPid: Number(pid),
    startedAt: Number(startedAt),
    finishedAt: Date.now(),
    exitCode: Number(code),
    cleanupSucceeded: cleanup === 'true',
    timedOut: timedOut === 'true',
    lockReleased: lockHeld === 'false',
    sessionRemoved: !session || !existsSync(session),
    signal,
    success,
    artifactDirectory: home || null,
    artifacts: home ? artifactsIn(home, ['runner.json']) : [],
  };
  if (home) {
    atomicJson(join(home, 'runner.json'), receipt);
  }
  if (destination) {
    atomicJson(destination, receipt);
  }
}
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  }
}
