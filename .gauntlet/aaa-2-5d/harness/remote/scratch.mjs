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
import { basename, dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';

/** Where the sent files travel in the pushed tree, each under its own absolute path. */
export const SCRATCH_IN_TREE = '.gauntlet/aaa-2-5d/scratch';
const SCRIPT = /\.(?:[cm]?[jt]s|sh|py|glsl|wgsl)$/u;
/** What a script may read, but a report may be too. */
const DATA = /\.(?:json|html|css)$/u;
const PRIVATE_DATA = /verdict|note|key|secret|token|credential/iu;
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:gh[oprsu]_|github_pat_|sk-ant-|AKIA)[\w-]{16,}/u;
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
  if (!SCRIPT.test(file)) {
    if (!DATA.test(file)) {
      return 'not a script';
    }
    if (PRIVATE_DATA.test(basename(file))) {
      return 'may be a key or a verdict';
    }
  }
  return statSync(file).size > MOST_BYTES ? 'over 2 MB' : null;
}

/** Every plain file below a folder, without packages, other checkouts and built games. */
function filesBelow(folder, keep) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isFile()) {
      return [path];
    }
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) {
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
    return filesBelow(path, keep);
  });
}

/**
 * The files to send for `--files`, and the folder the command runs in: the first one named. A
 * folder gives its scripts, and the data files beside one that they or the command mention
 * (reports sit in folders of their own); a file named itself is sent, or refused aloud. `kept`
 * says what stays here, by reason.
 */
export function chooseFiles(named, command) {
  const paths = named.map((name) => resolve(name));
  const kept = new Map();
  const keep = (reason, path) => kept.set(reason, [...(kept.get(reason) ?? []), path]);
  const files = new Set();
  const data = [];
  for (const path of paths) {
    if (!(path.startsWith('/tmp/') && existsSync(path))) {
      throw new Error(`--files ${path}: name an existing scratch file or folder below /tmp`);
    }
    const isFolder = statSync(path).isDirectory();
    for (const file of isFolder ? filesBelow(path, keep) : [path]) {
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
  if (files.size === 0 || files.size > MOST_FILES) {
    throw new Error(`--files holds ${files.size} scripts; name what the command needs`);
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
  const secret = [...files].find((file) => SECRET.test(readFileSync(file, 'utf8')));
  if (secret !== undefined || SECRET.test(command)) {
    throw new Error(`${secret ?? 'The command'} holds what looks like a key; nothing was sent`);
  }
  const cwd = statSync(paths[0]).isDirectory() ? paths[0] : dirname(paths[0]);
  return { cwd, files: [...files], kept, text };
}

/** Paths the scripts name that exist here and will not exist there: a hint, not a refusal. */
export function missingThere(text, present) {
  const names = new Set(text.match(NAMED_PATH));
  return [...names].filter(
    (path) =>
      existsSync(path) &&
      !PROVIDED.test(path) &&
      !present.some((there) => path === there || path.startsWith(`${there}/`)) &&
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
export function layOut({ cwd, links }, root) {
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
  mkdirSync(cwd, { recursive: true });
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

function changedBelow(folder, since) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    // Other users' folders in /tmp.
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return changedBelow(path, since);
    }
    return entry.isFile() && (statSync(path, { throwIfNoEntry: false })?.ctimeMs ?? 0) >= since
      ? [path]
      : [];
  });
}

/**
 * Copy every file written since then in /tmp or, unless Git ignores it, in the checkout. `into`
 * mirrors the folder the command ran in; the rest lands in elsewhere/ under its full path.
 */
export function keepWritten({ cwd, links: [[checkout]] }, root, since, into) {
  const listed = spawnSync(
    'git',
    ['-C', root, 'ls-files', '-z', '--others', '--modified', '--exclude-standard'],
    { encoding: 'utf8' }
  );
  const inCheckout = listed.stdout
    .split('\0')
    .filter((name) => name !== '' && existsSync(join(root, name)))
    .filter((name) => statSync(join(root, name)).ctimeMs >= since)
    .map((name) => [join(root, name), join(checkout, name)]);
  const written = [...changedBelow('/tmp', since).map((path) => [path, path]), ...inCheckout];
  for (const [from, path] of written) {
    const inside = relative(cwd, path);
    const name = inside.startsWith('..') ? join('elsewhere', path) : inside;
    const to = join(into, name.replaceAll(REFUSED_IN_NAMES, '_'));
    mkdirSync(dirname(to), { recursive: true });
    cpSync(realpathSync(from), to);
  }
  return written.length;
}
