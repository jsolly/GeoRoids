// Runs on the GitHub runner: one job of a remote.mjs request, against the checkout around it.
// Everything it writes under $REMOTE_OUT becomes the job's artifact, laid out as the output
// folder of a local run, plus `remote-logs/`.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pictureRate } from './picture.mjs';
import { soundLag } from './sound-lag.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HARNESS = resolve(HERE, '..');
const ROOT = resolve(HARNESS, '..', '..', '..');
const PORT = '4310';

const request = JSON.parse(readFileSync(join(HERE, 'request.json'), 'utf8'));
const job = request.jobs.find((entry) => entry.id === process.env.JOB_ID);
if (job === undefined) {
  throw new Error(`No job ${process.env.JOB_ID} in request.json`);
}
const out = resolve(process.env.REMOTE_OUT);
const logs = join(out, 'remote-logs');
mkdirSync(logs, { recursive: true });

function tool(name, args, nodeArgs = []) {
  return spawnSync(process.execPath, [...nodeArgs, join(HARNESS, `${name}.mjs`), ...args], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

function startStack() {
  const started = tool('stack', [
    'start',
    '--checkout',
    ROOT,
    '--client-port',
    PORT,
    ...request.stackArgs,
  ]);
  if (started.status !== 0) {
    throw new Error('The stack did not start');
  }
}

/** Stop the stack and keep its client and server logs. */
function stopStack() {
  const stopped = spawnSync(
    process.execPath,
    [join(HARNESS, 'stack.mjs'), 'stop', '--client-port', PORT],
    { cwd: ROOT, encoding: 'utf8' }
  );
  const from = /"logs": "([^"]+)"/u.exec(stopped.stdout ?? '')?.[1];
  if (from !== undefined && existsSync(from)) {
    cpSync(from, join(logs, job.id), { recursive: true });
  }
}

function machine() {
  return {
    runner: job.runner,
    cpu: cpus()[0]?.model ?? 'unknown',
    cores: cpus().length,
    load: loadavg()[0],
  };
}

function capture() {
  startStack();
  const ran = tool(
    'capture',
    [
      '--client-port',
      PORT,
      '--out',
      out,
      '--profiles',
      job.profile,
      '--scenarios',
      job.scenario,
      ...request.captureArgs,
    ],
    request.drawCrew ? [] : ['--import', pathToFileURL(join(HERE, 'undrawn-crew.mjs')).href]
  );
  stopStack();
  const file = join(out, 'summary.json');
  if (ran.status !== 0 || !existsSync(file)) {
    throw new Error(`capture.mjs exited ${ran.status}`);
  }
  const summary = JSON.parse(readFileSync(file, 'utf8'));
  for (const run of summary.runs) {
    run.remote = { ...machine(), target: request.target };
    if (run.clip) {
      const clip = join(out, job.profile, run.clip.file);
      const { changes: _changes, ...picture } = pictureRate(clip);
      run.clip.picture = picture;
      run.clip.soundLagMs = soundLag(clip);
    }
  }
  writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
  const [run] = summary.runs;
  const broken = run.error ?? run.closeError ?? run.clipError;
  if (broken !== undefined) {
    throw new Error(`The harness reported: ${broken}`);
  }
}

function command() {
  if (request.stack) {
    startStack();
  }
  const collect = resolve(ROOT, request.collect);
  const ran = spawnSync('bash', ['-c', request.command], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      REMOTE_COLLECT: collect,
      REMOTE_CASE: job.case ?? '',
      HARNESS_DIR: HARNESS,
      HARNESS_CLIENT_PORT: PORT,
      HARNESS_BASE_URL: `http://127.0.0.1:${PORT}/`,
    },
  });
  if (request.stack) {
    stopStack();
  }
  const into = job.case === undefined ? out : join(out, job.case);
  if (existsSync(collect)) {
    mkdirSync(into, { recursive: true });
    for (const name of readdirSync(collect)) {
      cpSync(join(collect, name), join(into, name), { recursive: true, dereference: true });
    }
  } else {
    process.stderr.write(`The command wrote no ${request.collect}\n`);
  }
  if (ran.status !== 0) {
    throw new Error(`The command exited ${ran.status ?? ran.signal}`);
  }
}

const { id, profile, scenario } = job;
const about = { kind: request.kind, id, profile, scenario, target: request.target, ...machine() };
writeFileSync(join(logs, `${id}.json`), `${JSON.stringify(about, null, 2)}\n`);
try {
  if (request.kind === 'capture') {
    capture();
  } else {
    command();
  }
} catch (error) {
  // Without a stack trace, which would push the tool's own last words out of the reported tail.
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
