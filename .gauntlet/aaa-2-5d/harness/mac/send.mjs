// Run commands on GitHub's free Mac runners and bring their files back. See "Smooth clips from
// GitHub's Macs" in ../README.md.
//
//   node mac/send.mjs --out DIR [--runner macos-15] [--minutes 20] [--dry-run]
//     --job 'id=command run inside harness/mac on the Mac' [--job 'id@macos-26=command' ...]
//   node mac/send.mjs --out DIR --fetch RUN_ID
//
// A command writes what it wants back under $MAC_OUT; each job's files land in DIR/<id>/.
//
// EVERYTHING SENT IS PUBLIC: this worktree's files (with tracked edits) without `.gauntlet/`,
// plus the harness's own scripts, pushed as one snapshot commit to the capture branch.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs as parseNodeArgs } from 'node:util';
import { ensureDir, log, run, sleep } from '../util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HARNESS = resolve(HERE, '..');
const ROOT = resolve(HARNESS, '..', '..', '..');
const REPO = 'jsolly/GeoRoids';
const BRANCH = 'gauntlet/aaa-2-5d-capture-mac';
const HARNESS_IN_TREE = '.gauntlet/aaa-2-5d/harness';
const WORKFLOW = '.github/workflows/mac-capture.yml';
/**
 * The free arm64 labels only: a -large or -xlarge Mac costs money even on a public repository, and
 * the free Intel ones cannot install the checkout's pinned tools.
 */
const FREE_RUNNERS = ['macos-latest', 'macos-15', 'macos-26'];
const EXAMPLE_MATRIX = /^( +job: ).*$/mu;
const SCRIPT_FILE = /\.(?:mjs|sh|py|swift|patch)$/u;
const JOB = /^([a-z0-9][a-z0-9-]*)(?:@([a-z0-9-]+))?=(.+)$/su;
const TRAILERS = `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01VVAzJbfuzLaSGFuvYu6Wtm`;

async function gh(path, encoding = 'utf8') {
  for (let attempt = 1; ; attempt++) {
    try {
      return run('gh', ['api', path], { encoding }).stdout;
    } catch (error) {
      if (attempt >= 5) {
        throw error;
      }
      await sleep(3000 * attempt);
    }
  }
}

async function ghJson(path) {
  return JSON.parse(await gh(`repos/${REPO}/${path}`));
}

/** The snapshot's tree, built on a private index so no index in use changes. */
function buildTree(git, jobs) {
  git(['read-tree', 'HEAD']);
  git(['add', '--update', '--', ':/', ':(exclude,top).gauntlet']);
  const dropped = git(['ls-files', '-z', '--', ':(top).gauntlet', ':(top).github/workflows']);
  git(['update-index', '--force-remove', '-z', '--stdin'], { input: dropped });
  const put = (path, blob) =>
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
  for (const [folder, inTree] of [
    [HARNESS, HARNESS_IN_TREE],
    [HERE, `${HARNESS_IN_TREE}/mac`],
  ]) {
    for (const name of readdirSync(folder).filter((entry) => SCRIPT_FILE.test(entry))) {
      put(
        `${inTree}/${name}`,
        git(['hash-object', '-w', '--no-filters', '--', join(folder, name)])
      );
    }
  }
  const template = readFileSync(join(HERE, 'workflow.yml'), 'utf8');
  const workflow = template.replace(EXAMPLE_MATRIX, (_line, key) => key + JSON.stringify(jobs));
  put(WORKFLOW, git(['hash-object', '-w', '--stdin'], { input: workflow }));
  return git(['write-tree']);
}

/**
 * Commit the tree on the capture branch's tip (or, the first time, on the published build
 * branch) and push it, never forced, so unpublished history never leaves this machine.
 */
function push(git, tree, subject) {
  const remote = git(['ls-remote', '--heads', 'origin', BRANCH]).split('\t')[0];
  const parent = remote || git(['rev-parse', 'origin/gauntlet/aaa-2-5d']);
  if (remote) {
    git(['fetch', '--quiet', '--no-tags', 'origin', remote]);
  }
  const commit = git(['commit-tree', tree, '-p', parent], {
    input: `${subject}\n\n${TRAILERS}\n`,
  });
  git(['push', '--quiet', 'origin', `${commit}:refs/heads/${BRANCH}`]);
  return commit;
}

async function findRun(commit) {
  for (let tries = 0; tries < 40; tries++) {
    const { workflow_runs: runs } = await ghJson(`actions/runs?head_sha=${commit}`);
    for (const other of runs.filter((entry) => entry.path !== WORKFLOW)) {
      log(`WARNING: the push also started ${other.path}`);
    }
    const mine = runs.find((entry) => entry.path === WORKFLOW);
    if (mine !== undefined) {
      return mine;
    }
    await sleep(3000);
  }
  throw new Error(`GitHub started no run for ${commit}`);
}

/** Copy one artifact's plain files into a new folder. */
async function unpack(artifact, into) {
  const scratch = mkdtempSync(join(tmpdir(), 'mac-artifact-'));
  try {
    const zip = join(scratch, 'artifact.zip');
    writeFileSync(zip, await gh(`repos/${REPO}/actions/artifacts/${artifact.id}/zip`, 'buffer'));
    rmSync(into, { recursive: true, force: true });
    // Info-ZIP drops leading slashes and `..` from member names itself.
    run('unzip', ['-q', zip, '-d', ensureDir(into)]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function collect(runId, out) {
  const done = new Set();
  let failed = 0;
  for (;;) {
    const { status } = await ghJson(`actions/runs/${runId}`);
    const { jobs } = await ghJson(`actions/runs/${runId}/jobs?per_page=100`);
    for (const job of jobs.filter((entry) => entry.status === 'completed' && !done.has(entry.id))) {
      const { artifacts } = await ghJson(`actions/runs/${runId}/artifacts?per_page=100`);
      const artifact = artifacts.find((entry) => entry.name === job.name);
      if (artifact !== undefined) {
        await unpack(artifact, join(out, job.name));
      }
      done.add(job.id);
      failed += job.conclusion === 'success' ? 0 : 1;
      const waited = (Date.parse(job.started_at) - Date.parse(job.created_at)) / 1000;
      const ran = (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000;
      process.stdout.write(`${job.conclusion}  ${job.name}  queued ${waited}s, ran ${ran}s\n`);
    }
    if (status === 'completed' && done.size === jobs.length) {
      break;
    }
    await sleep(10_000);
  }
  process.stdout.write(`files: ${out}\n`);
  process.exitCode = failed > 0 ? 1 : 0;
}

const { values: options } = parseNodeArgs({
  options: {
    out: { type: 'string' },
    runner: { type: 'string', default: 'macos-15' },
    minutes: { type: 'string', default: '20' },
    job: { type: 'string', multiple: true, default: [] },
    fetch: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});
if (options.out === undefined) {
  throw new Error('--out is required');
}
const out = ensureDir(resolve(options.out));
if (options.fetch !== undefined) {
  await collect(options.fetch, out);
} else {
  const jobs = options.job.map((text) => {
    const [, id, runner = options.runner, command] = JOB.exec(text) ?? [];
    if (id === undefined) {
      throw new Error(`--job ${text}: expected id=command or id@runner=command`);
    }
    if (!FREE_RUNNERS.includes(runner)) {
      throw new Error(`Runner ${runner}: use one of ${FREE_RUNNERS.join(', ')}`);
    }
    return { id, runner, minutes: Number(options.minutes), command };
  });
  const scratch = mkdtempSync(join(tmpdir(), 'mac-send-'));
  const index = join(scratch, 'index');
  const git = (args, extra = {}) =>
    run('git', ['-C', ROOT, ...args], {
      ...extra,
      env: { ...process.env, GIT_INDEX_FILE: index },
    }).stdout.trim();
  try {
    const tree = buildTree(git, jobs);
    if (options['dry-run']) {
      process.stdout.write(`${git(['ls-tree', '-r', '--name-only', tree])}\n`);
    } else {
      const names = jobs.map(({ id }) => id).join(', ');
      const commit = push(git, tree, `chore(capture): run ${names} on a Mac runner`);
      const { id, html_url: url } = await findRun(commit);
      log(`run ${url} (collect again with --fetch ${id})`);
      await collect(id, out);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
