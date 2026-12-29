// Runs on the GitHub runner before the job: the checkout's npm packages, its Playwright's
// Chromium, and ffmpeg. The workflow caches node_modules, ~/.cache/capture and, on Linux, the
// Ubuntu packages in ~/.cache/system-packages.
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

const cache = join(homedir(), '.cache', 'capture');
const browsers = join(cache, 'browsers');
const env = {
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH: browsers,
  HOMEBREW_CACHE: join(cache, 'brew'),
  HOMEBREW_NO_AUTO_UPDATE: '1',
  HOMEBREW_NO_INSTALL_CLEANUP: '1',
};

function sh(command, args) {
  const { status } = spawnSync(command, args, { env, stdio: ['ignore', 'inherit', 'inherit'] });
  if (status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited ${status}`);
  }
}

const playwright = (...args) => sh(process.execPath, ['node_modules/playwright/cli.js', ...args]);

/** Chromium's libraries and `names`, from the cache or, on a new machine image, from Ubuntu. */
function installSystemPackages(names) {
  const kept = join(homedir(), '.cache', 'system-packages');
  const install = ['apt-get', 'install', '-y', '-qq', '--no-install-recommends'];
  const packagesIn = (folder) =>
    readdirSync(folder)
      .filter((name) => name.endsWith('.deb'))
      .map((name) => join(folder, name));
  if (process.env.SYSTEM_HIT === 'true') {
    sh('sudo', ['dpkg', '--install', '--auto-deconfigure', ...packagesIn(kept)]);
    return;
  }
  sh('sudo', ['apt-get', 'clean']);
  playwright('install-deps', 'chromium');
  sh('sudo', [...install, ...names]);
  mkdirSync(kept, { recursive: true });
  sh('cp', [...packagesIn('/var/cache/apt/archives'), kept]);
}

/** Start each headless shell below `folder` through these lines, whatever flags a script passes. */
function wrapShells(folder, lines) {
  for (const name of readdirSync(folder, { recursive: true })) {
    const shell = join(folder, name);
    if (name.endsWith('/chrome-headless-shell') && !existsSync(`${shell}.real`)) {
      renameSync(shell, `${shell}.real`);
      writeFileSync(shell, `#!/bin/bash\n${lines}\n`, { mode: 0o755 });
    }
  }
}

/**
 * Chromium's own software WebGL gives three pages of the game 0.2 frames a second here, and often
 * never opens the third; Mesa's lavapipe gives them 1 to 2. Only WebGL goes to it: the scripts'
 * swiftshader flags would send all drawing to software Vulkan. Only for `play`, in a copy of the
 * cached browsers, so that recordings keep Chromium's own pictures.
 */
function useLavapipe() {
  const drivers = '/usr/share/vulkan/icd.d';
  const lavapipe = readdirSync(drivers).find((name) => name.startsWith('lvp_icd'));
  const copy = join(process.env.RUNNER_TEMP, 'browsers');
  sh('cp', ['-al', browsers, copy]);
  wrapShells(
    copy,
    `for arg; do
  shift
  case $arg in --use-gl=swiftshader* | --use-gl=angle) ;; *) set -- "$@" "$arg" ;; esac
done
unset VK_DRIVER_FILES
export VK_ICD_FILENAMES=${join(drivers, lavapipe)}
# Smooth heights from 8-bit textures, as SwiftShader has them.
export GALLIVM_PERF=no_aos_sampling LP_PERF=no_rast_linear
exec "$0.real" "$@" --use-angle=vulkan --ignore-gpu-blocklist --disable-gpu-compositing \\
  --disable-gpu-rasterization --disable-accelerated-2d-canvas --disable-gpu-watchdog`
  );
  return copy;
}

const { kind } = JSON.parse(readFileSync(new URL('request.json', import.meta.url), 'utf8'));
let used = browsers;
mkdirSync(cache, { recursive: true });
if (process.env.CACHE_HIT !== 'true') {
  sh('npm', ['ci', '--no-audit', '--no-fund']);
  playwright('install', 'chromium', 'ffmpeg');
}
if (process.platform === 'darwin') {
  // Spotlight would index the new files for minutes, on up to a third of a core the job needs.
  sh('sudo', ['mdutil', '-a', '-i', 'off']);
  if (spawnSync('ffmpeg', ['-version']).status !== 0) {
    sh('brew', ['install', '--quiet', 'ffmpeg']);
  }
  if (kind === 'play') {
    // The agents' scripts were written on Linux.
    sh('brew', ['install', '--quiet', 'bash', 'coreutils', 'gnu-sed', 'flock']);
    for (const name of ['coreutils', 'gnu-sed']) {
      appendFileSync(process.env.GITHUB_PATH, `/opt/homebrew/opt/${name}/libexec/gnubin\n`);
    }
  }
  // It draws WebGL in software unless told to use the Mac's graphics card.
  wrapShells(browsers, 'exec "$0.real" "$@" --use-angle=metal');
} else {
  installSystemPackages(kind === 'play' ? ['ffmpeg', 'mesa-vulkan-drivers'] : ['ffmpeg']);
  if (kind === 'play') {
    used = useLavapipe();
  }
}
appendFileSync(process.env.GITHUB_ENV, `PLAYWRIGHT_BROWSERS_PATH=${used}\n`);
