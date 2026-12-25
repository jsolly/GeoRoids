import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire('/home/user/wt-p14-hud/package.json');
const { chromium } = require('playwright');
const out = {};
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, w, h, touch] of [['desktop', 1440, 900, false], ['phone', 390, 844, true]]) {
  const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  const p = await c.newPage();
  await p.addInitScript(() => {
    const P = CanvasRenderingContext2D.prototype;
    const st = new WeakMap(); const seen = (window.__seen = {});
    const g = (x) => { let s = st.get(x); if (!s) { s = { path: [], clip: [[]], depth: 0 }; st.set(x, s); } return s; };
    const wrap = (n, f) => { const o = P[n]; P[n] = function (...a) { f(this, a, n); return o.apply(this, a); }; };
    wrap('beginPath', (x) => { g(x).path = []; });
    for (const n of ['arc', 'roundRect', 'rect', 'ellipse', 'moveTo', 'lineTo', 'closePath']) wrap(n, (x) => g(x).path.push(n));
    wrap('save', (x) => { const s = g(x); s.clip.push([...s.clip.at(-1)]); });
    wrap('restore', (x) => { const s = g(x); if (s.clip.length > 1) s.clip.pop(); });
    wrap('clip', (x) => { const s = g(x); s.clip.at(-1).push(s.path.join('+')); });
    const note = (x, a, n) => {
      const s = g(x); const clips = s.clip.at(-1);
      if (clips.length !== 1 || !/^(arc|roundRect|ellipse)$/.test(clips[0])) return;
      if (typeof x.fillStyle !== 'string') return;
      const k = `${n} in ${clips[0]} on ${x.canvas.id || x.canvas.className || 'offscreen'}`;
      seen[k] ??= { at: Math.round(performance.now()), stack: new Error().stack.split('\n').slice(2, 7).join(' | ') };
    };
    wrap('fillRect', note); wrap('fill', (x, a, n) => { if (g(x).path.join('+') === 'rect') note(x, a, n); });
  });
  await p.goto('http://127.0.0.1:4480/');
  await p.locator('input').first().fill(`Find${name}`, { timeout: 120000 });
  await p.waitForTimeout(8000);
  for (let k = 0; k < 40 && !(await p.evaluate(() => document.querySelector('#touch-controls')?.hidden === false)); k++) {
    await p.locator('#start-game').evaluate((e) => e.click()).catch(() => {});
    await p.waitForTimeout(2000);
  }
  out[`${name}-in`] = await p.evaluate(() => document.querySelector('#touch-controls')?.hidden);
  await p.waitForTimeout(8000);
  out[`${name}-rounded`] = await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && parseFloat(getComputedStyle(e).borderTopLeftRadius) > 0).map((e) => { const c = getComputedStyle(e); return [e.tagName, e.id || e.className, c.borderRadius, c.backgroundColor, c.borderWidth, c.overflow].join(' ; '); }));
  const cdp = await c.newCDPSession(p);
  const layers = await new Promise((done) => { cdp.on('LayerTree.layerTreeDidChange', (e) => e.layers && done(e.layers)); cdp.send('DOM.enable').then(() => cdp.send('LayerTree.enable')); });
  const found = [];
  for (const l of layers) {
    try {
      const { snapshotId } = await cdp.send('LayerTree.makeSnapshot', { layerId: l.layerId });
      const { commandLog } = await cdp.send('LayerTree.snapshotCommandLog', { snapshotId });
      let clip = 0;
      commandLog.forEach((k, i) => { if (/clipRRect|clipRoundRect/i.test(k.method)) clip = i; if (clip && /^(drawRect|drawPaint|drawColor|drawIRect)$/i.test(k.method) && i - clip < 4 && !JSON.stringify(k.params).includes('shader')) found.push({ layer: [l.width, l.height], node: l.backendNodeId, clip: commandLog[clip].params, draw: k }); });
      (out[`${name}-methods`] ??= {})[l.layerId] = { size: [l.width, l.height], at: [l.offsetX, l.offsetY], n: commandLog.length, methods: [...new Set(commandLog.map((k) => k.method))] };
    } catch (e) { found.push({ layer: [l.width, l.height], error: String(e).slice(0, 120) }); }
  }
  out[name] = { canvas: await p.evaluate(() => window.__seen), dom: found };
  writeFileSync('found.json', JSON.stringify(out, null, 1));
  await c.close();
}
await b.close();
