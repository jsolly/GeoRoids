// Runs on the GitHub runner before the job: the checkout's npm packages, its Playwright's
// Chromium, and ffmpeg. The workflow caches node_modules and ~/.cache/capture.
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

/**
 * The headless shell draws WebGL in software unless told to use the Mac's graphics card. A
 * wrapper tells it for every script that starts it, whatever flags the script passes.
 */
function useGraphicsCard() {
  for (const name of readdirSync(browsers, { recursive: true })) {
    const shell = join(browsers, name);
    if (name.endsWith('/chrome-headless-shell') && !existsSync(`${shell}.real`)) {
      renameSync(shell, `${shell}.real`);
      writeFileSync(shell, '#!/bin/bash\nexec "$0.real" "$@" --use-angle=metal\n', { mode: 0o755 });
    }
  }
}

mkdirSync(cache, { recursive: true });
appendFileSync(process.env.GITHUB_ENV, `PLAYWRIGHT_BROWSERS_PATH=${browsers}\n`);
if (process.env.CACHE_HIT !== 'true') {
  sh('npm', ['ci', '--no-audit', '--no-fund']);
  playwright('install', 'chromium', 'ffmpeg');
}
if (process.platform === 'darwin') {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) {
    sh('brew', ['install', '--quiet', 'ffmpeg']);
  }
  if (JSON.parse(readFileSync(new URL('request.json', import.meta.url), 'utf8')).kind === 'play') {
    // The agents' scripts were written on Linux.
    sh('brew', ['install', '--quiet', 'bash', 'coreutils', 'gnu-sed', 'flock']);
    for (const name of ['coreutils', 'gnu-sed']) {
      appendFileSync(process.env.GITHUB_PATH, `/opt/homebrew/opt/${name}/libexec/gnubin\n`);
    }
  }
  useGraphicsCard();
} else {
  playwright('install-deps', 'chromium');
  sh('sudo', ['apt-get', 'install', '-y', '-qq', '--no-install-recommends', 'ffmpeg']);
}
