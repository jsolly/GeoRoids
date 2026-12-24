// Record harness scenarios, or run any command, on GitHub's runners: one machine per scenario
// and profile, all at once, with the output left where a local run would have put it. It needs
// no harness.lock and uses no browser here. See "Remote captures" in ../README.md.
//
//   node remote/remote.mjs capture [--checkout DIR | --commit REV] --out DIR
//     [--profiles desktop,phone] [--scenarios all|mine,tow] [any other capture.mjs option]
//   node remote/remote.mjs run [--checkout DIR | --commit REV] --out DIR --collect DIR
//     [--each A,B] [--beside DIR|REV] -- node path/in/the/tree.mjs --its options
//   node remote/remote.mjs play --checkout DIR --files FOLDER[,FILE] --out DIR
//     [--client-port N] [--build FOLDER] -- node your-script.mjs --its options
//   node remote/remote.mjs fetch RUN_ID --out DIR
//
//   --harness DIR    harness files to use, uncommitted edits included (default: this harness; play:
//                    the lead checkout's, which scratch scripts name)
//   --add A,B        untracked files of the checkout to send as well
//   --stack-args S   (capture, play) options for `stack.mjs start`, as one string
//   --each A,B       (run) one machine per word: the command reads it as $REMOTE_CASE and its
//                    files land in OUT/<word>/
//   --beside X       (run) a second build, from a checkout (with its edits) or a revision: the
//                    command finds it, ready to start, in $BESIDE_DIR
//   --files A,B      (play) scratch scripts to send; the command runs, unedited, in the first folder
//   --client-port N  (play) start the checkout's client and server at the port the script expects
//   --build FOLDER   (play) build the checkout's client into this scratch folder first
//   --runner NAME    mac | mac26 | x64 | arm (default: mac; play: x64); only Macs have a graphics card
//   --draw-crew      (capture) let the extra pilots' unseen pages draw too
//   --minutes N      time limit of each job's own work (default 15); what it has by then comes back
//   --no-wait        print the run and stop; `fetch` collects it later
//   --dry-run        push nothing; list the files that would go public
//
// EVERYTHING SENT IS PUBLIC: it is pushed to the public repository. What goes is the target's
// tree (with its tracked, uncommitted edits) without `.gauntlet/`, and the harness's own scripts.
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { intArg, listArg, log, run, sleep } from '../util.mjs';
import { chooseFiles, missingThere, NOT_RETURNED, SCRATCH_IN_TREE } from './scratch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = 'jsolly/GeoRoids';
/**
 * The one branch every capture is pushed to. Each push starts its own run, found by its commit,
 * so agents never wait for each other, and a branch's runs share one dependency cache.
 */
const BRANCH = 'gauntlet/aaa-2-5d-capture-runs';
const HARNESS_IN_TREE = '.gauntlet/aaa-2-5d/harness';
/** Where a pushed tree holds the second build; runner.mjs moves it out before anything runs. */
const BESIDE_IN_TREE = '.beside';
const WORKFLOW = '.github/workflows/harness-capture.yml';
const RUNNERS = {
  x64: 'ubuntu-24.04',
  arm: 'ubuntu-24.04-arm',
  mac: 'macos-15',
  mac26: 'macos-26',
};
const DEFAULT_RUNNER = 'mac';
const NAME = /^[a-z0-9][a-z0-9-]*$/u;
const EXAMPLE_MATRIX = /^( +job: ).*$/mu;
const PARALLEL_JOBS = /^( +max-parallel: )\d+$/mu;
/** GitHub runs five Mac jobs at once for the whole account: one request leaves two for others. */
const MOST_MACS = 3;
const SCRIPT_FILE = /\.(?:mjs|sh|py)$/u;
const TIMED_OUT = /exceeded the maximum execution time/u;
const LOCAL_PORT = /\b(?:127\.0\.0\.1|localhost):[\d$]/u;
const LOG_STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z /gmu;
const POLL_MS = 10_000;
const MOST_LISTED = 40;
/**
 * Minutes GitHub's limit leaves around the job's own: installing, then sending the files back. A
 * job that hits GitHub's limit returns nothing, so runner.mjs has to stop first.
 */
const SPARE_MINUTES = 30;
/** GitHub ends every job after six hours. */
const MOST_MINUTES = 360 - SPARE_MINUTES;
const TRAILERS = `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01VVAzJbfuzLaSGFuvYu6Wtm`;
const TEXT = { type: 'string' };
const FLAG = { type: 'boolean' };
const SEND_OPTIONS = {
  out: TEXT,
  checkout: TEXT,
  commit: TEXT,
  harness: TEXT,
  add: TEXT,
  runner: TEXT,
  minutes: TEXT,
  'no-wait': FLAG,
  'dry-run': FLAG,
};
/** Options this tool reads itself; `capture` hands every other one to capture.mjs. */
const OWN_OPTIONS = {
  capture: {
    ...SEND_OPTIONS,
    profiles: TEXT,
    scenarios: TEXT,
    'stack-args': TEXT,
    'draw-crew': FLAG,
  },
  run: { ...SEND_OPTIONS, collect: TEXT, each: TEXT, beside: TEXT },
  play: {
    ...SEND_OPTIONS,
    files: TEXT,
    'client-port': TEXT,
    'stack-args': TEXT,
    build: TEXT,
  },
  fetch: { out: TEXT },
};

const runFile = promisify(execFile);

/** Any `gh api` call; GitHub and the proxy drop one now and then, so a failure is tried again. */
async function gh(path, { binary = false, tries = 5 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { stdout } = await runFile('gh', ['api', path], {
        encoding: binary ? 'buffer' : 'utf8',
        maxBuffer: 1024 * 1024 * 1024,
      });
      return stdout;
    } catch (error) {
      if (attempt >= tries) {
        throw new Error(`gh api ${path} failed: ${String(error.stderr ?? error).slice(0, 500)}`, {
          cause: error,
        });
      }
      await sleep(2000 * attempt);
    }
  }
}

async function ghJson(path) {
  return JSON.parse(await gh(`repos/${REPO}/${path}`));
}

/** Git in the target checkout, on a private index, so no index or working tree in use changes. */
function gitIn(checkout, indexFile) {
  return (args, options = {}) =>
    run('git', ['-C', checkout, ...args], {
      ...options,
      env: { ...process.env, GIT_INDEX_FILE: indexFile },
    }).stdout.trim();
}

/** The target's files in the private index: a commit's, or the checkout's with its edits. */
function indexTarget(git, options, checkout, indexFile) {
  if (options.commit !== undefined) {
    const commit = git(['rev-parse', '--verify', `${options.commit}^{commit}`]);
    git(['read-tree', commit]);
    return { commit, edited: [] };
  }
  const commit = git(['rev-parse', 'HEAD']);
  const real = run('git', ['-C', checkout, 'rev-parse', '--git-path', 'index']).stdout.trim();
  copyFileSync(resolve(checkout, real), indexFile);
  if (git(['ls-files', '--unmerged']) !== '') {
    throw new Error(`${checkout} has unresolved merge conflicts`);
  }
  git(['add', '--update', '--', ':/', ':(exclude,top).gauntlet']);
  for (const file of listArg(options.add, [])) {
    if (relative(checkout, resolve(checkout, file)).startsWith('..')) {
      throw new Error(`--add ${file} is outside ${checkout}`);
    }
    git(['add', '--', file]);
  }
  const untracked = git([
    'ls-files',
    '--others',
    '--exclude-standard',
    '--',
    ':(exclude,top).gauntlet',
  ]);
  if (untracked !== '') {
    log(`not sent, because Git does not track them (--add sends one):\n${untracked}`);
  }
  const edited = git(['diff', '--cached', '--name-only', commit, '--', ':(exclude,top).gauntlet']);
  return { commit, edited: edited === '' ? [] : edited.split('\n') };
}

/** What was sent, by commit and whether it had edits. */
function described({ commit, edited }) {
  return `${commit}${edited.length > 0 ? ' with uncommitted edits' : ''}`;
}

/** Add a second build to the private index, from a checkout or a revision of the target's repository. */
function indexBeside(git, beside, checkout, scratch) {
  const folder = existsSync(beside);
  const from = folder
    ? run('git', ['-C', resolve(beside), 'rev-parse', '--show-toplevel']).stdout.trim()
    : checkout;
  const index = join(scratch, 'beside-index');
  const besideGit = gitIn(from, index);
  const target = indexTarget(besideGit, folder ? {} : { commit: beside }, from, index);
  const lockfile = (inGit) => inGit(['ls-files', '--stage', '--', ':(top)package-lock.json']);
  if (lockfile(besideGit) !== lockfile(git)) {
    throw new Error(
      `--beside ${beside} has another package-lock.json, and both builds use one node_modules`
    );
  }
  const dropped = besideGit(['ls-files', '-z', '--', ':(top).gauntlet', ':(top).github']);
  besideGit(['update-index', '--force-remove', '-z', '--stdin'], { input: dropped });
  git(['read-tree', `--prefix=${BESIDE_IN_TREE}/`, besideGit(['write-tree'])]);
  return described(target);
}

function harnessScripts(harness) {
  return readdirSync(harness).filter((name) => SCRIPT_FILE.test(name));
}

/** The files the runner needs from the harness: its scripts, and this folder's own. */
function harnessFiles(harness) {
  const files = harnessScripts(harness).map((name) => [
    join(harness, name),
    `${HARNESS_IN_TREE}/${name}`,
  ]);
  for (const name of [
    'runner.mjs',
    'picture.mjs',
    'sound-lag.mjs',
    'undrawn-crew.mjs',
    'scratch.mjs',
    'setup.mjs',
  ]) {
    files.push([join(HERE, name), `${HARNESS_IN_TREE}/remote/${name}`]);
  }
  return files;
}

/**
 * The tree to push: the target without `.gauntlet` (plans, reference stills and verdicts stay
 * here) and without its workflows (so this push can start no other), plus the harness, the
 * request, the capture workflow and an agent's scratch files.
 */
function buildTree(git, harness, request, scratchFiles) {
  const dropped = git(['ls-files', '-z', '--', ':(top).gauntlet', ':(top).github/workflows']);
  git(['update-index', '--force-remove', '-z', '--stdin'], { input: dropped });
  const put = (path, blob, mode = '100644') =>
    git(['update-index', '--add', '--cacheinfo', `${mode},${blob},${path}`]);
  const scratch = scratchFiles.map((file) => [file, `${SCRATCH_IN_TREE}${file}`]);
  for (const [from, to] of [...harnessFiles(harness), ...scratch]) {
    const mode = statSync(from).mode & 0o100 ? '100755' : '100644';
    put(to, git(['hash-object', '-w', '--no-filters', '--', from]), mode);
  }
  const write = (path, text) => put(path, git(['hash-object', '-w', '--stdin'], { input: text }));
  write(`${HARNESS_IN_TREE}/remote/request.json`, `${JSON.stringify(request, null, 2)}\n`);
  const matrix = request.jobs.map(({ id, runner, minutes }) => ({
    id,
    runner,
    minutes: minutes + SPARE_MINUTES,
  }));
  const template = readFileSync(join(HERE, 'workflow.yml'), 'utf8');
  if (!EXAMPLE_MATRIX.test(template)) {
    throw new Error('workflow.yml has no `job:` matrix line to fill in');
  }
  if (!PARALLEL_JOBS.test(template)) {
    throw new Error('workflow.yml has no `max-parallel:` line to fill in');
  }
  const workflow = template.replace(EXAMPLE_MATRIX, (_line, key) => key + JSON.stringify(matrix));
  const usesMacs = matrix.some(({ runner }) => runner.startsWith('macos'));
  write(WORKFLOW, usesMacs ? workflow.replace(PARALLEL_JOBS, `$1${MOST_MACS}`) : workflow);
  return git(['write-tree']);
}

/**
 * Commit the tree on top of the capture branch and push it, never forced. Its parents are the
 * branch's tip and the newest commit of the target that is already on GitHub, so a push never
 * publishes the target's unpushed history, only this one snapshot. Another agent's push in
 * between makes this one a non-fast-forward: rebuild on the new tip and try again.
 */
async function pushTree(git, tree, target, subject) {
  const url = git(['remote', 'get-url', '--push', 'origin']);
  const message = `${subject}\n\nSnapshot of ${target}, recorded by the judging harness.\n\n${TRAILERS}\n`;
  for (let attempt = 1; attempt <= 10; attempt++) {
    const remote = new Map(
      git(['ls-remote', '--heads', url])
        .split('\n')
        .map((line) => line.split('\t').toReversed())
    );
    const tip = remote.get(`refs/heads/${BRANCH}`);
    if (tip !== undefined) {
      git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--refmap=', url, tip]);
    }
    const parents = tip === undefined ? [] : [tip];
    const published = publishedAncestor(git, target, [...remote.values()]);
    if (published !== null && !(tip !== undefined && isAncestor(git, published, tip))) {
      parents.push(published);
    }
    const commit = git(['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent])], {
      input: message,
    });
    try {
      git(['push', '--quiet', url, `${commit}:refs/heads/${BRANCH}`]);
      return commit;
    } catch (error) {
      const now = git(['ls-remote', url, `refs/heads/${BRANCH}`]).split('\t')[0];
      if (now === commit) {
        return commit;
      }
      if (now === (tip ?? '')) {
        throw error;
      }
      log('another capture was pushed first; trying again on top of it');
      await sleep(1000 + Math.random() * 3000);
    }
  }
  throw new Error(`Could not push to ${BRANCH}: other captures kept getting there first`);
}

function isAncestor(git, older, newer) {
  try {
    git(['merge-base', '--is-ancestor', older, newer]);
    return true;
  } catch {
    return false;
  }
}

/** The newest commit in the target's history that some branch on GitHub already contains. */
function publishedAncestor(git, target, tips) {
  const known = tips.filter((tip) => {
    try {
      git(['cat-file', '-e', `${tip}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  });
  if (known.length === 0) {
    return null;
  }
  const newest = git(['rev-list', '--max-count=1', target, '--not', ...known]);
  if (newest === '') {
    return target;
  }
  const edge = git(['rev-list', '--boundary', target, '--not', ...known])
    .split('\n')
    .find((line) => line.startsWith('-'));
  return edge?.slice(1) ?? null;
}

/** Unpack one job's artifact into a new folder and copy its plain files, and only those, to `out`. */
async function unpack(artifact, out) {
  const scratch = mkdtempSync(join(tmpdir(), 'harness-remote-'));
  try {
    const zip = join(scratch, 'artifact.zip');
    writeFileSync(
      zip,
      await gh(`repos/${REPO}/actions/artifacts/${artifact.id}/zip`, { binary: true })
    );
    const names = run('unzip', ['-Z1', zip]).stdout.split('\n').filter(Boolean);
    if (names.some((name) => name.startsWith('/') || name.split('/').includes('..'))) {
      throw new Error(`Artifact ${artifact.name} holds a path outside its folder`);
    }
    const from = join(scratch, 'files');
    run('unzip', ['-q', zip, '-d', from]);
    const job = JSON.parse(
      readFileSync(join(from, 'remote-logs', `${artifact.name}.json`), 'utf8')
    );
    const recorded = job.kind === 'capture' && existsSync(join(from, 'summary.json'));
    if (job.kind === 'capture' && existsSync(join(from, job.profile, 'frames'))) {
      // As capture.mjs does: a new take of a scenario replaces the last one's frames.
      const frames = join(out, job.profile, 'frames');
      for (const name of existsSync(frames) ? readdirSync(frames) : []) {
        if (name.startsWith(`${job.scenario}--`)) {
          rmSync(join(frames, name));
        }
      }
    }
    copyPlainFiles(from, out, recorded ? 'summary.json' : null);
    const taken = recorded
      ? await mergeSummary(JSON.parse(readFileSync(join(from, 'summary.json'), 'utf8')), out)
      : null;
    return { taken, played: job.played };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function copyPlainFiles(from, to, except = null) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    const info = lstatSync(source);
    if (info.isDirectory()) {
      copyPlainFiles(source, join(to, name));
    } else if (info.isFile() && name !== except) {
      copyFileSync(source, join(to, name));
    }
  }
}

/**
 * Put a job's run into the folder's one summary.json, replacing an earlier take of the same
 * scenario and profile. A lock folder keeps two commands that share an output folder apart.
 */
async function mergeSummary(taken, out) {
  const file = join(out, 'summary.json');
  const lock = join(out, '.summary-lock');
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 30_000) {
        rmdirSync(lock);
      }
      await sleep(200);
    }
  }
  try {
    const summary = existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : { ...taken, runs: [] };
    const taking = new Set(taken.runs.map((entry) => `${entry.profile}/${entry.scenario}`));
    summary.runs = summary.runs
      .filter((entry) => !taking.has(`${entry.profile}/${entry.scenario}`))
      .concat(taken.runs);
    summary.finishedAt = taken.finishedAt;
    writeFileSync(`${file}.new`, `${JSON.stringify(summary, null, 2)}\n`);
    renameSync(`${file}.new`, file);
  } finally {
    rmdirSync(lock);
  }
  return taken.runs[0];
}

/** This push's run, and a check that the push started no other workflow. */
async function findRun(commit) {
  for (let tries = 0; tries < 30; tries++) {
    const { workflow_runs: runs } = await ghJson(`actions/runs?head_sha=${commit}`);
    const others = runs.filter((entry) => entry.path !== WORKFLOW);
    if (others.length > 0) {
      log(`WARNING: the push also started ${others.map((entry) => entry.path).join(', ')}`);
    }
    const mine = runs.find((entry) => entry.path === WORKFLOW);
    if (mine !== undefined) {
      return mine;
    }
    await sleep(3000);
  }
  throw new Error(`GitHub started no run for ${commit} on ${BRANCH}`);
}

function jobLine(job, ok, { taken, played } = {}) {
  const seconds = Math.round((Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000);
  const good = ok && !played?.exitCode;
  const parts = [good ? 'ok  ' : 'FAIL', job.name.padEnd(28), `${seconds}s`];
  if (played) {
    parts.push(
      `script started ${played.startedAfter}s after the command`,
      `ran ${played.seconds}s`,
      `exit ${played.exitCode}`,
      `${played.files.length} files`
    );
  }
  if (taken) {
    const { clip } = taken;
    parts.push(
      `frames=${taken.frames.length}`,
      `distinctFps=${clip?.picture?.distinctFps ?? '-'}`,
      `audible=${clip?.audible ?? '-'}`,
      `lufs=${clip?.audio?.integratedLufs ?? '-'}`,
      `soundLagMs=${clip?.soundLagMs ?? '-'}`
    );
  }
  return parts.join('  ');
}

/** Wait for a run, moving each job's files into `out` as soon as that job ends. */
async function collect(runId, out) {
  const done = new Map();
  const empty = new Set();
  for (;;) {
    const { status } = await ghJson(`actions/runs/${runId}`);
    const { jobs } = await ghJson(`actions/runs/${runId}/jobs?per_page=100`);
    const ended = jobs.filter((job) => job.status === 'completed' && !done.has(job.id));
    const { artifacts } =
      ended.length === 0
        ? { artifacts: [] }
        : await ghJson(`actions/runs/${runId}/artifacts?per_page=100`);
    for (const job of ended) {
      const artifact = artifacts.find((entry) => entry.name === job.name);
      if (artifact === undefined && job.conclusion === 'success' && !empty.has(job.id)) {
        // Look once more: GitHub may list the files a moment after the job ends.
        empty.add(job.id);
        continue;
      }
      const back = artifact === undefined ? undefined : await unpack(artifact, out);
      // Every job sends back at least its log folder, so one with no files has failed.
      const ok = job.conclusion === 'success' && artifact !== undefined;
      const outcome = `${job.conclusion}${artifact === undefined ? ', but it left no files' : ''}`;
      const line = jobLine(job, ok, back);
      done.set(job.id, { job, ok, outcome, line, played: back?.played });
      log(`${done.size}/${jobs.length} ${line}`);
    }
    if (status === 'completed' && done.size === jobs.length) {
      break;
    }
    await sleep(POLL_MS);
  }
  const results = [...done.values()].toSorted((a, b) => a.job.name.localeCompare(b.job.name));
  process.stdout.write(`${results.map(({ line }) => line).join('\n')}\n\nfiles: ${out}\n`);
  for (const { played } of results.filter((result) => result.played)) {
    const more = played.files.length - MOST_LISTED;
    const rest = more > 0 ? [`and ${more} more, all named in remote-logs/play.json`] : [];
    const listed = [...played.files.slice(0, MOST_LISTED), ...rest];
    process.stdout.write(`  ${listed.join('\n  ')}\nnot returned if written: ${NOT_RETURNED}\n`);
    process.stdout.write(`\n${readFileSync(join(out, played.output), 'utf8')}`);
    process.exitCode = played.exitCode;
  }
  const failed = results.filter(({ ok }) => !ok);
  for (const { job, outcome } of failed) {
    process.stderr.write(`\n--- ${job.name}: ${outcome} (${job.html_url})\n`);
    process.stderr.write(await githubSays(job));
    const text = (await gh(`repos/${REPO}/actions/jobs/${job.id}/logs`)).replaceAll(LOG_STAMP, '');
    process.stderr.write(`end of its log:\n${tailOf(text)}\n`);
  }
  if (failed.length > 0 || results.length === 0) {
    process.exitCode = 1;
  }
}

/** GitHub's notes on a failed job: a job it stopped itself is otherwise only "cancelled". */
async function githubSays(job) {
  const notes = (await ghJson(`check-runs/${job.id}/annotations`)).map(({ message }) => message);
  const lines = notes.map((message) => `GitHub says: ${message}\n`);
  if (notes.some((message) => TIMED_OUT.test(message))) {
    const step = job.steps.find(({ conclusion }) => conclusion === 'cancelled');
    lines.push(
      `GitHub's own time limit, not --minutes, stopped it in the step "${step?.name}". Run it again.\n`
    );
  }
  return lines.join('');
}

/**
 * The end of what the job's own step printed (`setup.mjs` or `runner.mjs`), up to the error: the
 * steps after it only clean up. A job with no error keeps the upload step, which says what it found.
 */
function tailOf(text) {
  const lines = text.split('\n');
  const error = lines.findLastIndex((line) => line.startsWith('##[error]'));
  const end = error < 0 ? lines.indexOf('Post job cleanup.') : error + 1;
  const from = lines.findLastIndex((line) => line.startsWith('##[group]Run node '));
  return lines.slice(Math.max(0, from), end).slice(-80).join('\n');
}

/** The harness's own account of what its capture.mjs accepts. */
function captureModule(harness) {
  return import(pathToFileURL(join(harness, 'capture-options.mjs')));
}

/** The names in a comma-separated option, each once: a name is one job and one folder. */
function onceEach(what, value) {
  const names = listArg(value, []);
  const again = names.find((name, index) => names.indexOf(name) !== index);
  if (again !== undefined) {
    throw new Error(`${what} ${again} is named twice`);
  }
  return names;
}

/** The names in a comma-separated option, every one of them known. */
function knownNames(what, value, known) {
  const names = onceEach(what, value);
  const bad = names.length === 0 ? `"${value}"` : names.find((name) => !known.includes(name));
  if (bad !== undefined) {
    throw new Error(`Unknown ${what} ${bad}; known: ${known.join(', ')}`);
  }
  return names;
}

async function captureJobs(options, harness, defaults) {
  const { ALL_SCENARIOS, scenarios } = await import(pathToFileURL(join(harness, 'scenarios.mjs')));
  const { CAPTURE_PROFILES, DEFAULT_PROFILES } = await captureModule(harness);
  const all = options.scenarios === undefined || options.scenarios === 'all';
  const names = all
    ? ALL_SCENARIOS
    : knownNames('scenario', options.scenarios, Object.keys(scenarios));
  const profiles =
    options.profiles === undefined
      ? DEFAULT_PROFILES
      : knownNames('profile', options.profiles, CAPTURE_PROFILES);
  return profiles.flatMap((profile) =>
    names.map((scenario) => ({ id: `${profile}-${scenario}`, profile, scenario, ...defaults }))
  );
}

/** What capture.mjs should be told: every option that is not this tool's own. */
function captureArgs(options) {
  return Object.entries(options)
    .filter(([key]) => !Object.hasOwn(OWN_OPTIONS.capture, key))
    .map(([key, value]) => (value === true ? `--${key}` : `--${key}=${value}`));
}

function requireOption(options, name) {
  if (typeof options[name] !== 'string') {
    throw new Error(`--${name} is required`);
  }
  return options[name];
}

/** The harness of the checkout every worktree belongs to: scratch scripts name that one. */
function leadHarness(checkout) {
  const common = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
  const { stdout } = run('git', ['-C', checkout, ...common]);
  return join(dirname(stdout.trim()), HARNESS_IN_TREE);
}

/** Say so when a harness that the scripts can name here is not what they will find there. */
function tellOtherHarness(path, sent) {
  if (!existsSync(path)) {
    return;
  }
  const names = new Set([...harnessScripts(path), ...harnessScripts(sent)]);
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);
  const other = [...names].filter((name) => read(join(path, name)) !== read(join(sent, name)));
  if (other.length > 0) {
    log(
      `on GitHub, ${path} is a copy of ${sent}; the one here differs in ${other.join(', ')} (--harness DIR sends another)`
    );
  }
}

/** The scratch scripts to send, told to the agent before they are, and what the runner lays out. */
function scratchRequest(options, checkout, harness, lead, command) {
  const { cwd, files, folders, kept, text } = chooseFiles(listArg(options.files, []), command);
  log(`sending these scripts, which become public:\n  ${files.join('\n  ')}`);
  for (const [reason, paths] of kept) {
    const kinds = [...new Set(paths.map((path) => extname(path) || basename(path)))];
    const which = paths.map((path) => relative(cwd, path));
    log(
      `stays here, ${reason}: ${paths.length > 5 ? `${paths.length} files (${kinds.join(' ')})` : which.join(', ')}`
    );
  }
  const own = join(checkout, HARNESS_IN_TREE);
  for (const path of new Set([lead, own])) {
    tellOtherHarness(path, harness);
  }
  const links = [
    [checkout, '.'],
    [harness, HARNESS_IN_TREE],
    [lead, HARNESS_IN_TREE],
  ];
  const missing = missingThere(text, [...links.map(([path]) => path), own, ...files, cwd]);
  if (missing.length > 0) {
    log(
      `the scripts also name these, which will not be there (a folder below /tmp will be, but empty):\n  ${missing.join('\n  ')}`
    );
  }
  if (options['client-port'] === undefined && LOCAL_PORT.test(text)) {
    log(
      'WARNING: no stack will be started, because --client-port is missing, but the scripts name a port of this machine; unless they start its server themselves, stop this and add --client-port N'
    );
  }
  // The script may write to any of them.
  folders.push(
    ...missing.filter((path) => path.startsWith('/tmp/') && statSync(path).isDirectory())
  );
  const build = options.build && resolve(options.build);
  return { files, scratch: { cwd, folders, links, build } };
}

async function buildRequest(kind, options, words, harness) {
  const runner = RUNNERS[options.runner ?? (kind === 'play' ? 'x64' : DEFAULT_RUNNER)];
  if (runner === undefined) {
    throw new Error(`--runner must be one of ${Object.keys(RUNNERS).join(', ')}`);
  }
  const minutes = Number(options.minutes ?? 15);
  if (!(Number.isInteger(minutes) && minutes >= 1 && minutes <= MOST_MINUTES)) {
    throw new Error(`--minutes must be a whole number from 1 to ${MOST_MINUTES}`);
  }
  const defaults = { runner, minutes };
  const stackArgs = String(options['stack-args'] ?? '')
    .split(' ')
    .filter(Boolean);
  if (kind === 'capture') {
    if (words.length > 0) {
      throw new Error(`capture takes no command after --; "${words.join(' ')}" would be ignored`);
    }
    const { checkCaptureValues } = await captureModule(harness);
    checkCaptureValues(options);
    const jobs = await captureJobs(options, harness, defaults);
    return {
      kind,
      jobs,
      stackArgs,
      captureArgs: captureArgs(options),
      drawCrew: options['draw-crew'] === true,
    };
  }
  if (words.length === 0) {
    throw new Error('Give the command after --');
  }
  // One word is a shell command line; several are an argument list, quoted back into one.
  const command =
    words.length === 1
      ? words[0]
      : words.map((word) => `'${word.replaceAll("'", String.raw`'\''`)}'`).join(' ');
  if (kind === 'play') {
    const port = options['client-port'] === undefined ? null : intArg(options['client-port']);
    if (port === null && stackArgs.length > 0) {
      throw new Error('--stack-args needs --client-port: without a port no stack is started');
    }
    return { kind, jobs: [{ id: 'play', ...defaults }], port, stackArgs, command };
  }
  const cases = onceEach('--each', options.each);
  const odd = cases.find((word) => !NAME.test(word));
  if (odd !== undefined) {
    throw new Error(`--each ${odd}: use lower-case letters, digits and dashes`);
  }
  return {
    kind,
    jobs:
      cases.length === 0
        ? [{ id: 'command', ...defaults }]
        : cases.map((word) => ({ id: `command-${word}`, case: word, ...defaults })),
    collect: requireOption(options, 'collect'),
    command,
  };
}

function harnessOf(options) {
  return resolve(options.harness ?? join(HERE, '..'));
}

/** The command's options. Anything unknown is an error: a typo would ask for the wrong jobs. */
async function readOptions(kind, args) {
  const own = OWN_OPTIONS[kind];
  if (own === undefined) {
    throw new Error('Use capture, run, play or fetch; see "Remote captures" in the harness README');
  }
  if (kind !== 'capture') {
    return parseArgs({ args, options: own, allowPositionals: kind === 'fetch' });
  }
  const { harness } = parseArgs({ args, options: { ...own }, strict: false }).values;
  const { CAPTURE_OPTIONS } = await captureModule(
    harnessOf({ harness: harness === true ? undefined : harness })
  );
  // The job's stack has its own port, so --client-port is as unknown here as a typo.
  const { 'client-port': _port, ...accepted } = CAPTURE_OPTIONS;
  return parseArgs({ args, options: { ...accepted, ...own } });
}

/** Old pictures beside a new log mislead. The scripts' own folder may be `out`: agents do that. */
function checkOut(out, options) {
  const old = existsSync(out)
    ? readdirSync(out, { recursive: true }).filter((name) => {
        const info = lstatSync(join(out, name));
        // Empty: the shell has just made it for this command's own output.
        return info.isFile() && info.size > 0;
      })
    : [];
  if (old.length === 0) {
    return;
  }
  const folderOf = (path) =>
    statSync(path, { throwIfNoEntry: false })?.isFile() ? dirname(path) : path;
  if (!listArg(options.files, []).some((path) => folderOf(resolve(path)) === out)) {
    throw new Error(`--out ${out} already holds ${old.length} files; name a new folder`);
  }
  log(`${out} keeps its old files: only those listed at the end are from this run`);
}

async function send(kind, options, words) {
  const checkout = run('git', [
    '-C',
    resolve(options.checkout ?? join(HERE, '..')),
    'rev-parse',
    '--show-toplevel',
  ]).stdout.trim();
  const lead = leadHarness(checkout);
  const useLead = kind === 'play' && options.harness === undefined && existsSync(lead);
  const harness = useLead ? lead : harnessOf(options);
  const request = await buildRequest(kind, options, words, harness);
  request.askedAt = Date.now();
  let scratchFiles = [];
  if (kind === 'play') {
    const chosen = scratchRequest(options, checkout, harness, lead, request.command);
    scratchFiles = chosen.files;
    request.scratch = chosen.scratch;
  }
  const scratch = mkdtempSync(join(tmpdir(), 'harness-remote-'));
  try {
    const index = join(scratch, 'index');
    const git = gitIn(checkout, index);
    const indexed = indexTarget(git, options, checkout, index);
    const { commit: target, edited } = indexed;
    if (edited.length > 0) {
      log(`sending ${target.slice(0, 7)} with ${edited.length} uncommitted edits of ${checkout}`);
    }
    request.target = described(indexed);
    if (options.beside !== undefined) {
      request.beside = indexBeside(git, options.beside, checkout, scratch);
    }
    const tree = buildTree(git, harness, request, scratchFiles);
    if (options['dry-run'] === true) {
      process.stdout.write(`${git(['ls-tree', '-r', '--name-only', tree])}\n`);
      return null;
    }
    const what =
      kind === 'capture' ? `record ${request.jobs.length} harness scenarios` : 'run a command';
    return await pushTree(git, tree, target, `chore(capture): ${what} at ${target.slice(0, 7)}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const [kind, ...rest] = process.argv.slice(2);
  const split = rest.indexOf('--');
  const { values: options, positionals } = await readOptions(
    kind,
    split < 0 ? rest : rest.slice(0, split)
  );
  const words = split < 0 ? [] : rest.slice(split + 1);
  const out = resolve(requireOption(options, 'out'));
  if (kind === 'fetch') {
    await collect(intArg(positionals[0]), out);
    return;
  }
  if (kind === 'play') {
    checkOut(out, options);
    log(
      'usually 1 to 2 minutes until your script starts (longer if Macs are all busy), then its own time'
    );
  }
  const commit = await send(kind, options, words);
  if (commit === null) {
    return;
  }
  const { id, html_url: url } = await findRun(commit);
  const again = `node ${fileURLToPath(import.meta.url)} fetch ${id} --out ${out}`;
  log(`run ${url}\n  if this command is cut off, collect its files with: ${again}`);
  if (options['no-wait'] !== true) {
    await collect(id, out);
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
