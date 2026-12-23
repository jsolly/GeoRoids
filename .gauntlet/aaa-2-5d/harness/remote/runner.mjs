// Runs on the GitHub runner: one job of a remote.mjs request, against the checkout around it.
// Everything it writes under $REMOTE_OUT becomes the job's artifact, laid out as the output
// folder of a local run, plus `remote-logs/`.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { constants, cpus, loadavg } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { harnessStateRoot } from '../util.mjs';
import { pictureRate } from './picture.mjs';
import { keepWritten, layOut } from './scratch.mjs';
import { soundLag } from './sound-lag.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HARNESS = resolve(HERE, '..');
const ROOT = resolve(HARNESS, '..', '..', '..');

const request = JSON.parse(readFileSync(join(HERE, 'request.json'), 'utf8'));
const job = request.jobs.find((entry) => entry.id === process.env.JOB_ID);
if (job === undefined) {
  throw new Error(`No job ${process.env.JOB_ID} in request.json`);
}
const PORT = String(request.port ?? 4310);
const out = resolve(process.env.REMOTE_OUT);
const logs = join(out, 'remote-logs');
mkdirSync(logs, { recursive: true });
const stackLogs = join(logs, job.id);
// GitHub's own limit is later (SPARE_MINUTES in remote.mjs): past that one no file comes back.
const deadline = Date.now() + job.minutes * 60_000;

/** Run a command, killed outright at the job's limit so what it has written can still be sent. */
function limited(name, args, options) {
  const ran = spawnSync(name, args, {
    cwd: ROOT,
    stdio: 'inherit',
    timeout: Math.max(1, deadline - Date.now()),
    killSignal: 'SIGKILL',
    ...options,
  });
  if (ran.error?.code === 'ETIMEDOUT') {
    throw new Error(`Stopped at the job's ${job.minutes}-minute limit (--minutes)`);
  }
  return ran;
}

function tool(name, args, nodeArgs = []) {
  return limited(process.execPath, [...nodeArgs, join(HARNESS, `${name}.mjs`), ...args]);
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

/** Stop the stack and keep its client and server logs, also those of one that never came up. */
function stopStack() {
  spawnSync(process.execPath, [join(HARNESS, 'stack.mjs'), 'stop', '--client-port', PORT], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  const state = join(harnessStateRoot(), `stack-${PORT}`);
  for (const name of existsSync(state) ? readdirSync(state) : []) {
    if (name.startsWith('logs-')) {
      cpSync(join(state, name), stackLogs, { recursive: true });
    }
  }
}

/** Do the work beside a running stack, whose logs are kept however either of them ends. */
async function withStack(work) {
  try {
    startStack();
    return await work();
  } finally {
    stopStack();
  }
}

function printServerLog() {
  const file = join(stackLogs, 'server.log');
  if (existsSync(file)) {
    const end = readFileSync(file, 'utf8').trimEnd().split('\n').slice(-30).join('\n');
    process.stderr.write(`--- end of server.log\n${end}\n---\n`);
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

async function capture() {
  const ran = await withStack(() =>
    tool(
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
    )
  );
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

/** Copy what the command left in --collect to where its case's files go. */
function keepCollected(collect) {
  const into = job.case === undefined ? out : join(out, job.case);
  if (existsSync(collect)) {
    mkdirSync(into, { recursive: true });
    for (const name of readdirSync(collect)) {
      cpSync(join(collect, name), join(into, name), { recursive: true, dereference: true });
    }
  } else {
    process.stderr.write(`The command wrote no ${request.collect}\n`);
  }
}

/** Move the second build out of the first, whose own build would otherwise read its files. */
function placeBeside() {
  const beside = join(dirname(ROOT), 'beside');
  renameSync(join(ROOT, '.beside'), beside);
  symlinkSync(join(ROOT, 'node_modules'), join(beside, 'node_modules'));
  return beside;
}

function command() {
  const collect = resolve(ROOT, request.collect);
  const beside = request.beside === undefined ? {} : { BESIDE_DIR: placeBeside() };
  let ran;
  try {
    ran = limited('bash', ['-c', request.command], {
      env: {
        ...process.env,
        ...beside,
        REMOTE_COLLECT: collect,
        REMOTE_CASE: job.case ?? '',
        HARNESS_DIR: HARNESS,
      },
    });
  } finally {
    keepCollected(collect);
  }
  if (ran.status !== 0) {
    throw new Error(`The command exited ${ran.status ?? ran.signal}`);
  }
}

/** Run an agent's scratch script where its paths work, and keep all it wrote and printed. */
async function play() {
  const { scratch } = request;
  // Away from /tmp, so that what is new there was written by the script on purpose.
  process.env.TMPDIR = join(process.env.RUNNER_TEMP, 'tmp');
  mkdirSync(process.env.TMPDIR, { recursive: true });
  layOut(scratch, ROOT);
  if (scratch.build) {
    if (limited('npm', ['run', 'build']).status !== 0) {
      throw new Error('The client did not build');
    }
    cpSync(join(ROOT, 'dist'), scratch.build, { recursive: true });
  }
  const output = join('remote-logs', 'play.log');
  const work = async () => {
    const started = Date.now();
    const print = openSync(join(out, output), 'w');
    const script = spawn('bash', ['-c', request.command], {
      cwd: scratch.cwd,
      // The session's machine finds packages such as playwright from any folder this way.
      env: { ...process.env, NODE_PATH: join(ROOT, 'node_modules') },
      detached: true,
      stdio: ['ignore', print, print],
    });
    let late = false;
    const limit = setTimeout(() => {
      late = true;
      process.kill(-script.pid, 'SIGKILL');
    }, deadline - started);
    const [code, signal] = await once(script, 'exit');
    clearTimeout(limit);
    const seconds = Math.round((Date.now() - started) / 1000);
    if (late) {
      writeFileSync(print, `Stopped at the job's ${job.minutes}-minute limit (--minutes)\n`);
    }
    about.played = {
      exitCode: late ? 124 : (code ?? 128 + constants.signals[signal]),
      startedAfter: Math.round((started - request.askedAt) / 1000),
      seconds,
      files: keepWritten(scratch, ROOT, started, out),
      output,
    };
    saveAbout();
  };
  await (request.port === null ? work() : withStack(work));
}

const { id, profile, scenario } = job;
const { kind, target, beside } = request;
const about = { kind, id, profile, scenario, target, beside, ...machine() };
const saveAbout = () =>
  writeFileSync(join(logs, `${id}.json`), `${JSON.stringify(about, null, 2)}\n`);
saveAbout();
try {
  await { capture, run: command, play }[request.kind]();
} catch (error) {
  printServerLog();
  // Without a stack trace, which would push the tool's own last words out of the reported tail.
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
