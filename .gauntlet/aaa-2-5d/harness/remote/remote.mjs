// Record harness scenarios, or run any command, on GitHub's runners: one machine per scenario
// and profile, all at once, with the output left where a local run would have put it. It needs
// no harness.lock and uses no browser here. See "Remote captures" in ../README.md.
//
//   node remote/remote.mjs capture [--checkout DIR | --commit REV] --out DIR
//     [--profiles desktop,phone] [--scenarios all|mine,tow] [any other capture.mjs option]
//   node remote/remote.mjs run [--checkout DIR | --commit REV] --out DIR --collect DIR [--stack]
//     [--each A,B] -- node path/in/the/tree.mjs --its options
//   node remote/remote.mjs fetch RUN_ID --out DIR
//
//   --harness DIR    harness files to use, uncommitted edits included (default: this harness)
//   --add A,B        untracked files of the checkout to send as well
//   --stack-args S   options for `stack.mjs start`, as one string
//   --each A,B       (run) one machine per word: the command reads it as $REMOTE_CASE and its
//                    files land in OUT/<word>/
//   --runner NAME    mac (default) | mac26 | x64 | arm; only the Macs have a graphics card
//   --draw-crew      (capture) let the extra pilots' unseen pages draw too
//   --minutes N      time limit of each job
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
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { intArg, listArg, log, parseArgs, run, sleep } from '../util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = 'jsolly/GeoRoids';
/**
 * The one branch every capture is pushed to. Each push starts its own run, found by its commit,
 * so agents never wait for each other, and a branch's runs share one dependency cache.
 */
const BRANCH = 'gauntlet/aaa-2-5d-capture-runs';
const HARNESS_IN_TREE = '.gauntlet/aaa-2-5d/harness';
const WORKFLOW = '.github/workflows/harness-capture.yml';
const RUNNERS = {
  x64: 'ubuntu-24.04',
  arm: 'ubuntu-24.04-arm',
  mac: 'macos-15',
  mac26: 'macos-26',
};
const DEFAULT_RUNNER = 'mac';
const PROFILE_NAMES = ['desktop', 'phone'];
const NAME = /^[a-z0-9][a-z0-9-]*$/u;
const EXAMPLE_MATRIX = /^( +job: ).*$/mu;
const SCRIPT_FILE = /\.(?:mjs|sh|py)$/u;
const LOG_STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z /gmu;
const POLL_MS = 10_000;
const TRAILERS = `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01VVAzJbfuzLaSGFuvYu6Wtm`;
/** Options this tool reads itself; `capture` hands every other one to capture.mjs. */
const OWN_OPTIONS = new Set(
  '_ checkout commit harness add out profiles scenarios stack-args runner minutes draw-crew no-wait dry-run'.split(
    ' '
  )
);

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

/** The files the runner needs from the harness: its scripts, and this folder's own. */
function harnessFiles(harness) {
  const files = readdirSync(harness)
    .filter((name) => SCRIPT_FILE.test(name))
    .map((name) => [join(harness, name), `${HARNESS_IN_TREE}/${name}`]);
  for (const name of [
    'runner.mjs',
    'picture.mjs',
    'sound-lag.mjs',
    'undrawn-crew.mjs',
    'setup.mjs',
  ]) {
    files.push([join(HERE, name), `${HARNESS_IN_TREE}/remote/${name}`]);
  }
  return files;
}

/**
 * The tree to push: the target without `.gauntlet` (plans, reference stills and verdicts stay
 * here) and without its workflows (so this push can start no other), plus the harness, the
 * request and the capture workflow.
 */
function buildTree(git, harness, request) {
  const dropped = git(['ls-files', '-z', '--', ':(top).gauntlet', ':(top).github/workflows']);
  git(['update-index', '--force-remove', '-z', '--stdin'], { input: dropped });
  const put = (path, blob) =>
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
  for (const [from, to] of harnessFiles(harness)) {
    put(to, git(['hash-object', '-w', '--no-filters', '--', from]));
  }
  const write = (path, text) => put(path, git(['hash-object', '-w', '--stdin'], { input: text }));
  write(`${HARNESS_IN_TREE}/remote/request.json`, `${JSON.stringify(request, null, 2)}\n`);
  const matrix = request.jobs.map(({ id, runner, minutes }) => ({ id, runner, minutes }));
  const template = readFileSync(join(HERE, 'workflow.yml'), 'utf8');
  if (!EXAMPLE_MATRIX.test(template)) {
    throw new Error('workflow.yml has no `job:` matrix line to fill in');
  }
  write(
    WORKFLOW,
    template.replace(EXAMPLE_MATRIX, (_line, key) => key + JSON.stringify(matrix))
  );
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
    if (recorded) {
      // As capture.mjs does: a new take of a scenario replaces the last one's frames.
      const frames = join(out, job.profile, 'frames');
      for (const name of existsSync(frames) ? readdirSync(frames) : []) {
        if (name.startsWith(`${job.scenario}--`)) {
          rmSync(join(frames, name));
        }
      }
    }
    copyPlainFiles(from, out, recorded ? 'summary.json' : null);
    if (recorded) {
      return await mergeSummary(JSON.parse(readFileSync(join(from, 'summary.json'), 'utf8')), out);
    }
    return null;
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

function jobLine(job, taken) {
  const seconds = Math.round((Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000);
  const parts = [
    job.conclusion === 'success' ? 'ok  ' : 'FAIL',
    job.name.padEnd(28),
    `${seconds}s`,
  ];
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
      const taken = artifact === undefined ? null : await unpack(artifact, out);
      done.set(job.id, { job, line: jobLine(job, taken) });
      log(`${done.size}/${jobs.length} ${jobLine(job, taken)}`);
    }
    if (status === 'completed' && done.size === jobs.length) {
      break;
    }
    await sleep(POLL_MS);
  }
  const results = [...done.values()].toSorted((a, b) => a.job.name.localeCompare(b.job.name));
  process.stdout.write(`${results.map(({ line }) => line).join('\n')}\n\nfiles: ${out}\n`);
  const failed = results.filter(({ job }) => job.conclusion !== 'success');
  for (const { job } of failed) {
    const text = (await gh(`repos/${REPO}/actions/jobs/${job.id}/logs`)).replaceAll(LOG_STAMP, '');
    process.stderr.write(
      `\n--- ${job.name}: ${job.conclusion}; end of its log (${job.html_url})\n`
    );
    process.stderr.write(`${tailOf(text)}\n`);
  }
  if (failed.length > 0 || results.length === 0) {
    process.exitCode = 1;
  }
}

/** The end of a job's log, up to the failing step: the steps after it only clean up. */
function tailOf(text) {
  const lines = text.split('\n');
  const at = lines.findLastIndex((line) => line.startsWith('##[error]'));
  return lines
    .slice(0, at < 0 ? undefined : at + 1)
    .slice(-40)
    .join('\n');
}

async function captureJobs(options, harness, defaults) {
  const { ALL_SCENARIOS, scenarios } = await import(pathToFileURL(join(harness, 'scenarios.mjs')));
  const all = options.scenarios === undefined || options.scenarios === 'all';
  const names = all ? ALL_SCENARIOS : listArg(options.scenarios, []);
  const profiles = listArg(options.profiles, PROFILE_NAMES);
  for (const name of names) {
    if (!(Object.hasOwn(scenarios, name) && NAME.test(name))) {
      throw new Error(`Unknown scenario ${name}; known: ${Object.keys(scenarios).join(', ')}`);
    }
  }
  for (const profile of profiles) {
    if (!PROFILE_NAMES.includes(profile)) {
      throw new Error(`Unknown profile ${profile}; known: ${PROFILE_NAMES.join(', ')}`);
    }
  }
  return profiles.flatMap((profile) =>
    names.map((scenario) => ({ id: `${profile}-${scenario}`, profile, scenario, ...defaults }))
  );
}

/** What capture.mjs should be told: every option that is not this tool's own. */
function captureArgs(options) {
  return Object.entries(options)
    .filter(([key]) => !OWN_OPTIONS.has(key))
    .flatMap(([key, value]) => (value === true ? [`--${key}`] : [`--${key}`, String(value)]));
}

function requireOption(options, name) {
  if (typeof options[name] !== 'string') {
    throw new Error(`--${name} is required`);
  }
  return options[name];
}

async function buildRequest(kind, options, words, harness) {
  const runner = RUNNERS[options.runner ?? DEFAULT_RUNNER];
  if (runner === undefined) {
    throw new Error(`--runner must be one of ${Object.keys(RUNNERS).join(', ')}`);
  }
  const defaults = { runner, minutes: intArg(options.minutes, 15) };
  const stackArgs = String(options['stack-args'] ?? '')
    .split(' ')
    .filter(Boolean);
  if (kind === 'capture') {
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
  const cases = listArg(options.each, []);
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
    stack: options.stack === true,
    stackArgs,
    collect: requireOption(options, 'collect'),
    // One word is a shell command line; several are an argument list, quoted back into one.
    command:
      words.length === 1
        ? words[0]
        : words.map((word) => `'${word.replaceAll("'", String.raw`'\''`)}'`).join(' '),
  };
}

async function send(kind, options, words) {
  const checkout = run('git', [
    '-C',
    resolve(options.checkout ?? join(HERE, '..')),
    'rev-parse',
    '--show-toplevel',
  ]).stdout.trim();
  const harness = resolve(options.harness ?? join(HERE, '..'));
  const request = await buildRequest(kind, options, words, harness);
  const scratch = mkdtempSync(join(tmpdir(), 'harness-remote-'));
  try {
    const index = join(scratch, 'index');
    const git = gitIn(checkout, index);
    const { commit: target, edited } = indexTarget(git, options, checkout, index);
    if (edited.length > 0) {
      log(`sending ${target.slice(0, 7)} with ${edited.length} uncommitted edits of ${checkout}`);
    }
    request.target = `${target}${edited.length > 0 ? ' with uncommitted edits' : ''}`;
    const tree = buildTree(git, harness, request);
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
  const options = parseArgs(split < 0 ? rest : rest.slice(0, split));
  const words = split < 0 ? [] : rest.slice(split + 1);
  if (!['capture', 'run', 'fetch'].includes(kind)) {
    throw new Error('Use capture, run or fetch; see "Remote captures" in the harness README');
  }
  const out = resolve(requireOption(options, 'out'));
  if (kind === 'fetch') {
    await collect(intArg(options._[0]), out);
    return;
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
