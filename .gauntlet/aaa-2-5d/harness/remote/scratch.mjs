// An agent's own scratch scripts on another machine, unedited: which of its files may be sent
// (here), and the paths those scripts name (on the runner). Used by `remote.mjs play`.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';

/** Where the sent files travel in the pushed tree, each under its own absolute path. */
export const SCRATCH_IN_TREE = '.gauntlet/aaa-2-5d/scratch';
const SCRIPT = /\.(?:[cm]?[jt]s|sh|py|glsl|wgsl)$/u;
/** What a script may read, but a report may be too. */
const DATA = /\.(?:json|html|css)$/u;
const PRIVATE_DATA = /verdict|note|key|secret|token|credential|finding|report|critique/iu;
/** A script's name says less: `keys.mjs` presses keys, `report.py` prints a table. */
const PRIVATE_SCRIPT = /(?:^|[-_.])(?:verdicts?|findings?|critique|secrets?|credentials?)[-_.\d]/iu;
/**
 * Keys an agent may leave in a script by mistake: known shapes, a login in an address, and a long
 * literal in a request header, after an option like --token, or given to a name that ends like
 * RAILWAY_TOKEN (with a digit in it where the name alone says little, as in `storageKey`).
 */
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/u,
  /\b(?:gh[oprsu]_|github_pat_|glpat-|npm_|sk-|xox[abprs]-|AKIA|ASIA|AIza|eyJhbGci)[\w-]{16,}/u,
  /\b[a-z]+:\/\/[\w-]+:[^\s:/@$'"`{]{8,}@/u,
  /\bBearer\s+[\w.~+/-]{20,}/u,
  /--[a-z-]*(?:token|key|secret|password)[\s=]+["']?[\w.~+/-]{20,}/u,
  /(?:TOKEN|SECRET|PASSWORD)(?:=|["']?\s*[=:]\s*["'`])[\w+/-]{20,}/u,
  /(?:TOKEN|KEY|SECRET|PASSWORD)["']?\s*[=:]\s*["'`]?(?=[\w+/-]*\d)[\w+/-]{20,}/u,
  /(?:token|key|secret|password)["']?\s*[=:]\s*["'`](?=[\w+/-]*\d)[\w+/-]{20,}/iu,
];
const MOST_BYTES = 2 * 1024 * 1024;
const MOST_FILES = 300;
const NAMED_PATH = /\/(?:home|tmp)\/[\w./@-]*[\w@-]/gu;
/** The lock, the slot scripts and the browsers that `layOut` provides or a script makes. */
const PROVIDED = /\/(?:pw|harness\.lock|[a-z]+-slot\.sh)$/u;
const SCRATCHPAD = /^.*?\/scratchpad(?=\/|$)/u;
/** Characters GitHub refuses in the name of a file it keeps; one would lose all of them. */
const REFUSED_IN_NAMES = /[":<>|*?\r\n]/gu;

/** Why a file must stay here, or null. An agent's folder also holds pictures, logs and notes. */
function reasonToKeep(file) {
  const real = realpathSync(file);
  if (!real.startsWith('/tmp/')) {
    return 'a link to a file outside /tmp';
  }
  if (real !== file) {
    const reason = reasonToKeep(real);
    if (reason !== null) {
      return reason;
    }
  }
  if (SCRIPT.test(file)) {
    if (PRIVATE_SCRIPT.test(basename(file))) {
      return 'named like a key or a verdict';
    }
  } else {
    if (!DATA.test(file)) {
      return 'not a script';
    }
    if (PRIVATE_DATA.test(basename(file))) {
      return 'may be a key or a verdict';
    }
  }
  return statSync(file).size > MOST_BYTES ? 'over 2 MB' : null;
}

/**
 * Every file below a folder, without packages, other checkouts and built games. The folders it
 * passes go to `folders`: a script expects those it writes to, however empty of scripts.
 */
function filesBelow(folder, keep, folders) {
  folders.push(folder);
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.name === 'node_modules' || existsSync(join(path, 'pyvenv.cfg'))) {
      return [];
    }
    if (entry.isSymbolicLink()) {
      if (statSync(path, { throwIfNoEntry: false })?.isFile()) {
        return [path];
      }
      keep('a link to a folder or to nothing', path);
      return [];
    }
    if (entry.isFile()) {
      return [path];
    }
    if (!entry.isDirectory() || entry.name.startsWith('.')) {
      return [];
    }
    if (existsSync(join(path, '.git'))) {
      keep('another checkout', path);
      return [];
    }
    if (existsSync(join(path, 'client-assets.json'))) {
      keep('a built game: --build FOLDER makes it there from --checkout', path);
      return [];
    }
    return filesBelow(path, keep, folders);
  });
}

/** Where most of too many scripts sit: usually a source copy that the command does not need. */
function largestPart(files, named) {
  const counts = new Map();
  for (const file of files) {
    const top = named.find((path) => file.startsWith(`${path}/`)) ?? dirname(file);
    const [first, ...rest] = relative(top, file).split('/');
    const part = rest.length > 0 ? join(top, first) : top;
    counts.set(part, (counts.get(part) ?? 0) + 1);
  }
  const [part, count] = [...counts].toSorted((a, b) => b[1] - a[1])[0];
  return `${count} of them in ${part}`;
}

/**
 * The files to send for `--files`, and the folder the command runs in: the first one named. A
 * folder gives its scripts, and the data files beside one that they or the command mention
 * (reports sit in folders of their own); a file named itself is sent, or refused aloud. `kept`
 * says what stays here, by reason, and `folders` what to make there for the script to write in.
 */
export function chooseFiles(named, command) {
  const paths = named.map((name) => resolve(name));
  const kept = new Map();
  const keep = (reason, path) => kept.set(reason, [...(kept.get(reason) ?? []), path]);
  const files = new Set();
  const folders = [];
  const data = [];
  for (const path of paths) {
    if (!(path.startsWith('/tmp/') && existsSync(path))) {
      throw new Error(`--files ${path}: name an existing scratch file or folder below /tmp`);
    }
    const isFolder = statSync(path).isDirectory();
    for (const file of isFolder ? filesBelow(path, keep, folders) : [path]) {
      const reason = reasonToKeep(file);
      if (reason !== null && !isFolder) {
        throw new Error(
          `--files ${path} is refused, because all that is sent is public: ${reason}`
        );
      }
      if (reason !== null) {
        keep(reason, file);
      } else if (isFolder && !SCRIPT.test(file)) {
        data.push(file);
      } else {
        files.add(file);
      }
    }
  }
  if (files.size === 0) {
    throw new Error('--files holds no scripts');
  }
  if (files.size > MOST_FILES) {
    throw new Error(
      `--files holds ${files.size} scripts, more than ${MOST_FILES}, ${largestPart([...files], paths)}; name what the command needs`
    );
  }
  const text = [command, ...[...files].map((file) => readFileSync(file, 'utf8'))].join('\n');
  const scriptFolders = new Set([...files].map((file) => dirname(file)));
  for (const file of data) {
    if (scriptFolders.has(dirname(file)) && text.includes(basename(file))) {
      files.add(file);
    } else {
      keep('not beside a script that names it (--files FOLDER,FILE sends it)', file);
    }
  }
  const hasKey = (words) => SECRETS.some((shape) => shape.test(words));
  const secret = [...files].find((file) => hasKey(readFileSync(file, 'utf8')));
  if (secret !== undefined || hasKey(command)) {
    throw new Error(`${secret ?? 'The command'} holds what looks like a key; nothing was sent`);
  }
  const cwd = statSync(paths[0]).isDirectory() ? paths[0] : dirname(paths[0]);
  return { cwd, files: [...files], folders, kept, text };
}

/** Paths the scripts name that exist here and will not be there: a hint, not a refusal. */
export function missingThere(text, present) {
  const names = new Set(text.match(NAMED_PATH));
  return [...names].filter(
    (path) =>
      existsSync(path) &&
      !PROVIDED.test(path) &&
      !present.some(
        (there) =>
          path === there ||
          // Of a checkout, all but its plans and pictures is sent.
          (path.startsWith(`${there}/`) && !path.startsWith(`${there}/.gauntlet/`))
      ) &&
      // A parent of something present, such as the scratchpad itself, is there too.
      !present.some((there) => there.startsWith(`${path}/`))
  );
}

function sudo(...args) {
  const { status } = spawnSync('sudo', args, { stdio: 'inherit' });
  if (status !== 0) {
    throw new Error(`sudo ${args.join(' ')} exited ${status}`);
  }
}

/**
 * On the runner: the sent files at their own paths, and links at the paths they expect of the
 * agents' machine. The slot scripts only run their command: this machine has no other user.
 */
export function layOut({ cwd, folders, links }, root) {
  if (process.platform === 'darwin') {
    // macOS reserves /home for network homes; given up, it is an ordinary folder.
    sudo(
      'sh',
      '-c',
      "sed -i.old '/^.home/d' /etc/auto_master; automount -c; umount /home; mkdir -p /System/Volumes/Data/home"
    );
  }
  const copied = spawnSync('cp', ['-R', `${join(root, SCRATCH_IN_TREE, 'tmp')}/.`, '/tmp/']);
  if (copied.status !== 0) {
    throw new Error(`Could not lay out the scratch files: ${copied.stderr}`);
  }
  for (const folder of [cwd, ...folders]) {
    mkdirSync(folder, { recursive: true });
  }
  const shared = SCRATCHPAD.exec(cwd)?.[0] ?? dirname(cwd);
  for (const name of ['live-slot.sh', 'gate-slot.sh']) {
    writeFileSync(join(shared, name), '#!/usr/bin/env bash\nexec "$@"\n', { mode: 0o755 });
  }
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
  for (const [path, target] of [
    ...links.map(([from, inTree]) => [from, join(root, inTree)]),
    ['/opt/pw-browsers', browsers],
    [join(shared, 'pw'), browsers],
    ['/opt/node-tools/node_modules', join(root, 'node_modules')],
  ]) {
    if (!existsSync(path)) {
      sudo('mkdir', '-p', dirname(path));
      sudo('ln', '-s', target, path);
    }
  }
}

/** What `keepWritten` leaves behind; told with every result, so that no file goes missing unsaid. */
export const NOT_RETURNED =
  "links, node_modules, .git, the checkout's dist and .astro, hidden files of the home folder, and anything outside /tmp, os.tmpdir(), /home/user and the home folder";
const PACKAGES = /^(?:node_modules|\.git)$/u;

/** The files written since then; `skip` matches names in the folder itself. */
function changedBelow(folder, since, skip = PACKAGES) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    // Other users' folders in /tmp.
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (skip.test(entry.name)) {
      return [];
    }
    if (entry.isDirectory()) {
      return changedBelow(path, since);
    }
    return entry.isFile() && (statSync(path, { throwIfNoEntry: false })?.ctimeMs ?? 0) >= since
      ? [path]
      : [];
  });
}

/**
 * Copy every file written since then to `into`, which mirrors the folder the command ran in; the
 * rest lands in elsewhere/ under its full path here. Returns their names. See NOT_RETURNED.
 */
export function keepWritten({ cwd, links: [[checkout]] }, root, since, into) {
  const kept = [];
  for (const [folder, here, skip] of [
    ['/tmp', '/tmp'],
    // The stack's state (its logs come back by themselves) and what browsers leave there.
    [process.env.TMPDIR, '/tmp', /^(?:georoids-harness|playwright.*|\.?(?:org|com)\..*)$/u],
    [root, checkout, /^(?:node_modules|dist|\.git|\.astro)$/u],
    ['/home/user', '/home/user'],
    // GitHub keeps the checkout and its own program and logs there too.
    [homedir(), homedir(), /^(?:\..*|work|extracted|actions-runner|runners|Library)$/u],
  ]) {
    for (const from of changedBelow(folder, since, skip)) {
      const path = join(here, relative(folder, from));
      const inside = relative(cwd, path);
      const name = inside.startsWith('..') ? join('elsewhere', path) : inside;
      const to = join(into, name.replaceAll(REFUSED_IN_NAMES, '_'));
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to);
      kept.push(relative(into, to));
    }
  }
  return kept;
}
