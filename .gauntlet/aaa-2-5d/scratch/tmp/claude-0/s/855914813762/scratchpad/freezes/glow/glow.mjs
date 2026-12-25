// What a dock key's lit state costs the first time, by how its glow is painted. One cold browser a take.
import { readFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness'; const { launchBrowser } = await import(`${H}/browser.mjs`);
const rim = 'inset 1px 1px 0 rgb(226 232 240/24%),inset -1.5px -1.5px 0 var(--r)';
const lit = 'inset 0 0 0 2px #5eead4'; const blur = 'inset 0 0 14px rgb(45 212 191/45%)';
const slab = 'linear-gradient(180deg,rgb(203 213 225/12%),rgb(203 213 225/0%) 55%),linear-gradient(160deg,rgb(23 36 58/94%),rgb(6 10 22/94%))';
const variants = {
  colour: 'color:#99f6e4', ring: `color:#99f6e4;box-shadow:${lit}`, blur: `box-shadow:${rim},${blur}`, whole: `color:#99f6e4;box-shadow:${lit},${blur}`,
  edges: `color:#99f6e4;box-shadow:${lit};background:linear-gradient(90deg,rgb(45 212 191/22%),transparent 14px),linear-gradient(270deg,rgb(45 212 191/22%),transparent 14px),linear-gradient(0deg,rgb(45 212 191/22%),transparent 14px),linear-gradient(180deg,rgb(45 212 191/22%),transparent 14px),${slab}`,
  warmed: `color:#99f6e4;box-shadow:${lit},${blur}`,
};
for (const take of [1, 2, 3]) for (const [name, css] of Object.entries(variants)) {
  execFileSync('bash', ['cold.sh'], { stdio: 'ignore' });
  const { browser } = await launchBrowser({ headed: true, args: ['--window-position=0,0'] });
  const page = await (await browser.newContext({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1 })).newPage();
  await page.setContent(`<style>body{background:#123;margin:0}#c{position:fixed;inset:0}.k{--r:rgb(94 234 212/60%);position:absolute;left:600px;width:108px;height:66px;clip-path:polygon(9px 0,100% 0,100% calc(100% - 9px),calc(100% - 9px) 100%,0 100%,0 9px);background:${slab};box-shadow:${rim};color:#5eead4;font:700 16px sans-serif;border:0}.on{${css}}#w{position:absolute;left:0;top:0;width:40px;height:40px;opacity:.01;${name === 'warmed' ? `box-shadow:${blur}` : ''}}</style><canvas id=c width=900 height=600></canvas><div id=w></div><button class=k id=a style="top:300px"><svg width=24 height=24 viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=2.2><circle cx=12 cy=12 r=10 /></svg>Lock</button><button class=k id=b style="top:400px">Brake</button>`);
  const long = await (async () => {
    await page.evaluate(() => { const g = document.querySelector('#c').getContext('webgl2'); const f = (window.f = []); const t = (n) => { f.push(n); g.clearColor((n / 1000) % 1, 0.1, 0.2, 1); g.clear(g.COLOR_BUFFER_BIT); requestAnimationFrame(t); }; requestAnimationFrame(t); });
    await page.waitForTimeout(2500);
    await browser.startTracing(page, { path: 't.json', screenshots: false, categories: ['-*', 'disabled-by-default-skia.shaders', 'gpu', 'blink.user_timing'] });
    await page.waitForTimeout(500);
    return page.evaluate(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms)); const from = performance.now(); performance.mark('lit'); document.querySelector('#a').classList.add('on'); await w(1500); const f = window.f.filter((x) => x > from - 40); return Math.round(Math.max(...f.slice(1).map((x, i) => x - f[i]))); });
  })();
  await browser.stopTracing();
  if (take === 1) await page.screenshot({ path: `glow-${name}.png`, clip: { x: 590, y: 290, width: 130, height: 90 } });
  await browser.close();
  const { traceEvents: ev } = JSON.parse(readFileSync('t.json', 'utf8')); const at = ev.find((e) => e.name === 'lit').ts;
  const after = ev.filter((e) => e.ts > at); const flush = Math.max(0, ...after.filter((e) => e.name?.endsWith('CHROMIUM::Flush')).map((e) => e.dur / 1000));
  console.log(`${name} take ${take}: longest frame ${long} ms, longest flush ${flush.toFixed(0)} ms, ${after.filter((e) => e.name === 'createGraphicsPipeline').map((e) => `${(e.dur / 1000).toFixed(0)}ms ${e.args.desc}`).join(' | ')}`);
}
execFileSync('rm', ['-f', 't.json']);
