// Three pages of the live game in one browser, once per way of drawing WebGL: seconds to a
// clickable #start-game, then frames per second with all three playing.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus } from 'node:os';
const { chromium } = createRequire('/opt/node-tools/package.json')('playwright');
import { restartServer } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const port = 4488;
const here = '/tmp/claude-0/s/855914813762/scratchpad/remote-play-2/bench/';
mkdirSync(`${here}out`, { recursive: true });
const { existsSync } = await import('node:fs');
let real = chromium.executablePath();
if (existsSync(`${real}.real`)) real += '.real';
spawnSync('bash', ['-c', 'sudo apt-get install -y -qq --no-install-recommends mesa-vulkan-drivers; ls /usr/share/vulkan/icd.d; dpkg -s mesa-vulkan-drivers | grep Version'], { stdio: 'inherit' });
const icd = execFileSync('bash', ['-c', 'ls /usr/share/vulkan/icd.d/lvp_icd*.json | head -1'], { encoding: 'utf8' }).trim();
console.log(cpus()[0].model, cpus().length, real, icd);
const DROP = `for arg do shift; case $arg in --use-gl=swiftshader*|--use-angle=swiftshader*|--use-gl=angle) ;; *) set -- "$@" "$arg" ;; esac; done\n`;
const LVP = (threads) => `${DROP}unset VK_DRIVER_FILES\nexport VK_ICD_FILENAMES=${icd} GALLIVM_PERF=no_aos_sampling LP_PERF=no_rast_linear\n${threads === '' ? '' : `export LP_NUM_THREADS=${threads}\n`}set -- "$@" --use-angle=vulkan --ignore-gpu-blocklist --disable-gpu-compositing --disable-gpu-rasterization --disable-accelerated-2d-canvas --disable-gpu-watchdog\n`;
const all = { stock: '', drop: DROP, lvp: LVP(''), lvp0: LVP('0'), lvp2: LVP('2') };
const names = process.argv.slice(2);
const profiles = [
  ['desk', { viewport: { width: 1440, height: 900 } }],
  ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }],
  ['land', { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
];
const cpu = () => {
  const sum = {};
  for (const line of execFileSync('ps', ['-eo', 'times=,args='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n')) {
    const m = /^ *(\d+) (.*)$/.exec(line);
    if (!m) continue;
    const kind = /--type=([\w-]+)/.exec(m[2])?.[1] ?? (/server\.ts/.test(m[2]) ? 'server' : null);
    if (kind) sum[kind] = (sum[kind] ?? 0) + Number(m[1]);
  }
  return sum;
};
const rows = [];
for (const name of names) {
  await restartServer(port);
  const shell = `${here}out/${name}.sh`;
  writeFileSync(shell, `#!/bin/bash\n${all[name]}exec "${real}" "$@"\n`, { mode: 0o755 });
  const row = { name };
  const t0 = Date.now();
  const b = await chromium.launch({ executablePath: shell, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const pages = [];
  try {
    for (const [n, opt] of profiles) {
      const p = await (await b.newContext(opt)).newPage();
      p.on('pageerror', (e) => console.log(name, n, 'pageerror', e.message));
      const t = Date.now();
      await p.goto(`http://127.0.0.1:${port}/`);
      await p.waitForSelector('#start-game:not([disabled])', { timeout: 120000 });
      const ready = Date.now();
      if (opt.hasTouch) await p.locator('#start-game').tap({ timeout: 120000 }); else await p.locator('#start-game').click({ timeout: 120000 });
      row[n] = `${((ready - t) / 1000).toFixed(1)}s+${((Date.now() - ready) / 1000).toFixed(1)}s`;
      pages.push([n, p]);
      if (n === 'desk') row.gl = await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g?.getExtension('WEBGL_debug_renderer_info'); return g ? g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER) : 'none'; });
      await p.waitForTimeout(6000);
    }
    const before = cpu();
    const fps = await Promise.all(pages.map(([, p]) => p.evaluate(() => new Promise((done) => { let n = 0; const s = performance.now(); const f = () => { n++; const d = performance.now() - s; if (d > 10000) done((n / d * 1000).toFixed(1)); else requestAnimationFrame(f); }; requestAnimationFrame(f); }))));
    const after = cpu();
    row.fps = pages.map(([n], i) => `${n} ${fps[i]}`).join(', ');
    row.cpu = Object.entries(after).map(([k, v]) => `${k} ${v - (before[k] ?? 0)}s`).join(', ');
    const t = Date.now();
    for (const [n, p] of pages) await p.screenshot({ path: `${here}out/${name}-${n}.png` });
    row.shots = `${((Date.now() - t) / 1000).toFixed(1)}s`;
  } catch (e) { row.error = e.message.split('\n')[0]; }
  await b.close().catch(() => {});
  row.total = `${((Date.now() - t0) / 1000).toFixed(0)}s`;
  rows.push(row);
  console.log(JSON.stringify(row));
}
writeFileSync(`${here}out/rows.json`, JSON.stringify(rows, null, 1));
process.exit(0);
