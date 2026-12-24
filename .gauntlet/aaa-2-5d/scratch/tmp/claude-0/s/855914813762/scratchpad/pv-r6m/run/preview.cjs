// Plays the live Railway preview the way a new pilot would, and measures real frame times.
const { chromium, devices } = require('playwright');
const url = 'https://georoids-preview-9313.up.railway.app';
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: process.platform === 'linux' ? [] : ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  for (const mode of ['desktop', 'phone']) {
    const phone = mode === 'phone';
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
    const ctx = await browser.newContext(phone ? iphone : { viewport: { width: 1024, height: 640 } });
    const page = await ctx.newPage(); page.setDefaultTimeout(180000);
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });
    page.on('response', (r) => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
    const shot = async (n) => { await page.screenshot({ path: `${mode}-${n}.png` }); console.log(mode, n); };
    const frames = (ms) => page.evaluate((ms) => new Promise((done) => {
      const t = []; let last = performance.now(); const end = last + ms;
      const tick = (now) => { t.push(now - last); last = now; now < end ? requestAnimationFrame(tick) : done(t); };
      requestAnimationFrame(tick);
    }), ms).then((t) => { if (t.length < 4) return { frames: t.length, note: 'too few to average' }; t = t.slice(2).sort((a, b) => a - b); const q = (p) => +t[Math.floor((t.length - 1) * p)].toFixed(1);
      return { frames: t.length, fps: +(1000 * t.length / t.reduce((a, b) => a + b, 0)).toFixed(1), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) }; });
    await page.goto(url, { waitUntil: 'load' }); await page.waitForTimeout(4000);
    console.log(mode, 'renderer', await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const x = g?.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'none'; }));
    await shot('1-title'); console.log(mode, 'title frames', JSON.stringify(await frames(4000)));
    await page.getByRole('textbox').first().fill('PreviewCheck');
    await page.getByRole('button', { name: /enter universe/i }).first().click();
    await page.waitForTimeout(2500); await shot('2-launch'); await page.waitForTimeout(20000); await shot('3-spawn');
    const measured = frames(16000);
    if (phone) {
      const v = page.viewportSize();
      for (const [x, y] of [[0.5, 0.25], [0.75, 0.35], [0.3, 0.3], [0.6, 0.2], [0.5, 0.4]]) { await page.touchscreen.tap(v.width * x, v.height * y); await page.waitForTimeout(2200); }
      await shot('4-fly');
    } else {
      for (let lap = 0; lap < 3; lap++) {
        await page.keyboard.down('ArrowUp'); await page.waitForTimeout(1800); await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(500);
        await page.keyboard.up('ArrowLeft'); await page.keyboard.up('ArrowUp'); await page.keyboard.down('Space'); await page.waitForTimeout(900);
        await shot(`4-fire-${lap}`); await page.keyboard.up('Space');
      }
    }
    console.log(mode, 'play frames', JSON.stringify(await measured));
    await shot('5-end'); console.log(mode, JSON.stringify({ errors: [...new Set(errors)] })); await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message.slice(0, 800)); process.exit(1); });
