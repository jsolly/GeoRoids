import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, readdirSync, symlinkSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
const { chromium } = createRequire('/opt/node-tools/package.json')('playwright');
const S = '/tmp/claude-0/s/855914813762/scratchpad';
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `ERR ${String(e.stderr).trim().split('\n').at(-1)}`; } };
console.log('cwd', process.cwd());
for (const h of ['/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness', '/home/user/wt-p2-ships/.gauntlet/aaa-2-5d/harness']) for (const f of ['actions.mjs', 'bounds.mjs', 'scenarios.mjs']) console.log('hash', h.split('/')[3], f, createHash('sha256').update(readFileSync(`${h}/${f}`)).digest('hex').slice(0, 12));
for (const p of ['/opt/pw-browsers', '/opt/node-tools', `${S}/live-slot.sh`, `${S}/gate-slot.sh`, `${S}/remote-play-2-check/r4/omni/empty/deep`, '/home/user/wt-p2-ships/server.ts', '/home/user/GeoRoids/server.ts', '/home/user/wt-p2-ships/.gauntlet/aaa-2-5d/lead/plan.md', '/home/user/GeoRoids/.gauntlet/aaa-2-5d/lead/plan.md', `${S}/critic-hud/au.png`]) console.log('exists', existsSync(p), p);
console.log('live-slot', sh(`${S}/live-slot.sh echo ran`), '| gate-slot', sh(`${S}/gate-slot.sh echo ran`));
console.log('numpy', sh('python3 -c "import numpy"'), '| PIL', sh('python3 -c "import PIL"'), '| ffmpeg', sh('ffmpeg -version | head -1'), '| py', sh('python3 --version'));
console.log('dist', existsSync('dist') && readdirSync('dist').slice(0, 6).join());
writeFileSync('empty/deep/w.txt', 'x'); writeFileSync(`${tmpdir()}/omni-t.txt`, 'x'); writeFileSync(`${homedir()}/omni-h.txt`, 'x'); writeFileSync(`${homedir()}/.omni-hidden`, 'x');
symlinkSync('empty/deep/w.txt', 'link.txt'); mkdirSync('node_modules', { recursive: true }); writeFileSync('node_modules/n.txt', 'x'); writeFileSync('/tmp/omni-tmp.txt', 'x');
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--use-angle=swiftshader'] });
const pages = [];
for (const [w, h, s] of [[1440, 900, 1], [390, 844, 3], [844, 390, 2]]) {
  const t = Date.now(); const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: s, hasTouch: s > 1, isMobile: s > 1 }); const p = await c.newPage(); p.setDefaultTimeout(120000);
  await p.addInitScript(() => { window.__f = 0; const d = WebGL2RenderingContext.prototype.bindFramebuffer; const tick = () => { window.__f++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await p.goto('http://127.0.0.1:4460/'); await p.waitForSelector('#start-game:enabled'); console.log('enter ready', Date.now() - t); await p.evaluate(() => document.querySelector('#start-game').click()); pages.push(p);
}
console.log('gl', await pages[0].evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); }));
await new Promise((r) => setTimeout(r, 8000));
const a = await Promise.all(pages.map((p) => p.evaluate(() => window.__f))); const t = Date.now(); await new Promise((r) => setTimeout(r, 30000));
const z = await Promise.all(pages.map((p) => p.evaluate(() => window.__f))); const d = (Date.now() - t) / 1000; console.log('fps', z.map((v, i) => ((v - a[i]) / d).toFixed(2)).join(' '));
for (const [i, p] of pages.entries()) await p.screenshot({ path: `page${i}.png`, timeout: 60000 });
await b.close(); process.exit(7);
