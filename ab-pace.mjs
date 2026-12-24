// Frame times of three builds of the hangar on one machine, turn about.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpSync } from 'node:fs';
import { execSync } from 'node:child_process';
import process from 'node:process';
const { launchBrowser, PROFILES } = await import(`${process.env.HARNESS_DIR}/browser.mjs`);
const build = (from, to) => { execSync('npm run build', { cwd: from, stdio: 'inherit' }); cpSync(`${from}/dist`, `${process.cwd()}/pace/${to}`, { recursive: true }); };
build(process.env.BESIDE_DIR, 'base');
build(process.cwd(), 'mine');
const light = 'src/rendering/hangar/hero/heroLight.ts';
writeFileSync(light, readFileSync(light, 'utf8').replace('panelFar: 0.011,', 'panelFar: 0,'));
build(process.cwd(), 'flat');
const here = `${process.cwd()}/pace/`;
mkdirSync(`${process.cwd()}/sout`, { recursive: true });
const T = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json' };
const { browser } = await launchBrowser();
const lines = [];
const say = (t) => { lines.push(t); console.log(t); writeFileSync(`${process.cwd()}/sout/ab.txt`, lines.join('\n')); };
for (const label of ['desktop', 'phone', 'desktop', 'phone']) {
  for (const v of ['base', 'mine', 'flat']) {
    const s = createServer((q, r) => { let f = here + v + decodeURIComponent(q.url.split('?')[0]); if (existsSync(f) && statSync(f).isDirectory()) f += '/index.html'; if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { 'content-type': T[f.split('.').pop()] ?? 'application/octet-stream' }).end(readFileSync(f)); });
    await new Promise((d) => s.listen(0, '127.0.0.1', d));
    const c = await browser.newContext(PROFILES[label].context);
    const p = await c.newPage();
    await p.goto(`http://127.0.0.1:${s.address().port}/`);
    await p.locator('#open-hangar').waitFor();
    await p.waitForTimeout(6000);
    const pace = (ms, q) => p.evaluate(([ms, q]) => new Promise((done) => {
      const start = performance.now(); let last = start; const gaps = [];
      if (q) document.querySelector(q).click();
      const tick = () => { const now = performance.now(); gaps.push(now - last); last = now;
        if (now - start > ms) { const s = [...gaps].sort((x, y) => x - y); const at = (k) => s[Math.floor((s.length - 1) * k)].toFixed(0);
          done(`mean ${((now - start) / gaps.length).toFixed(1)} p50 ${at(0.5)} p95 ${at(0.95)} worst ${s.slice(-4).map((x) => x.toFixed(0)).join(',')}`); } else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }), [ms, q]);
    say(`${label} ${v} title  ${await pace(8000)}`);
    say(`${label} ${v} opens  ${await pace(5000, '#open-hangar')}`);
    await p.waitForTimeout(4000);
    say(`${label} ${v} idle   ${await pace(10000)}`);
    say(`${label} ${v} mount  ${await pace(4000, '[data-hangar-slot="engine"]')}`);
    say(`${label} ${v} hold   ${await pace(6000)}`);
    say(`${label} ${v} hull   ${await pace(4000, '[data-hangar-slot="hull"]')}`);
    say(`${label} ${v} seats  ${await pace(5000, '[data-hangar-action="assemble"]')}`);
    await c.close(); s.close();
  }
}
await browser.close();
