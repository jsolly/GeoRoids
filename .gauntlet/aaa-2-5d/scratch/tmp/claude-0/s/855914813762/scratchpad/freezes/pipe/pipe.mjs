// Which shaders each kind of 2D mark and each lit key asks Skia for.
import { writeFileSync, readFileSync } from 'node:fs'; const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { launchBrowser } = await import(`${H}/browser.mjs`);
const { browser } = await launchBrowser({ headed: true, args: ['--window-position=0,0'] });
const page = await (await browser.newContext({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1 })).newPage();
await page.setContent(`<style>body{background:#123;margin:0}.k{position:absolute;display:none;height:36px;width:97.5px;border:1px solid #ccfbf1;border-radius:8px;background:linear-gradient(180deg,#99f6e4,#2dd4bf);box-shadow:inset 0 1px 0 rgb(255 255 255/60%)}.on{display:block}</style><canvas id=c width=400 height=300></canvas>
<div class=k id=k1 style="left:420px;top:20px"></div><div class=k id=k2 style="left:420.5px;top:80.3px;box-shadow:none"></div><div class=k id=k3 style="left:420px;top:140px;box-shadow:none;border:0"></div><div class=k id=k4 style="left:420px;top:200px;box-shadow:none;background:#2dd4bf"></div><div class=k id=k5 style="left:420px;top:260px;border-radius:0"></div><div class=k id=k6 style="left:420px;top:320px;background:none"></div>`);
await page.waitForTimeout(1500);
await browser.startTracing(page, { path: 'pipe-trace.json', screenshots: false, categories: ['-*', 'disabled-by-default-skia.shaders', 'blink.user_timing', 'gpu'] });
const names = await page.evaluate(async () => {
  const c = document.querySelector('#c'); const ctx = c.getContext('2d'); const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const names = [];
  const g = ctx.createLinearGradient(0, 0, 0, 60); g.addColorStop(0, '#99f6e4'); g.addColorStop(1, '#2dd4bf');
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  const marks = {
    clipRectHalf: (f) => { rr(80, 70, 40, 40, 8); ctx.clip(); ctx.fillStyle = f; ctx.fillRect(70, 60, 30, 30); },
    clipRectHalfOff: (f) => { rr(80, 70, 40, 40, 8); ctx.clip(); ctx.fillStyle = f; ctx.fillRect(70.3, 60.3, 30, 30); },
    clipOffRectOff: (f) => { rr(80.5, 70.3, 40, 40, 8); ctx.clip(); ctx.fillStyle = f; ctx.fillRect(70.3, 60.3, 30, 30); },
    clipRectInside: (f) => { rr(80.5, 70.3, 40, 40, 8); ctx.clip(); ctx.fillStyle = f; ctx.fillRect(81.5, 71.3, 38, 38); },
    clipRRectInside: (f) => { rr(80.5, 70.3, 40, 40, 8); ctx.clip(); ctx.fillStyle = f; rr(81.5, 71.3, 38, 38, 4); ctx.fill(); },
    clipRRectOver: (f) => { rr(80, 70, 40, 40, 8); ctx.clip(); ctx.fillStyle = f; rr(70, 60, 30, 30, 5); ctx.fill(); },
    clipRectWhole: (f) => { rr(80, 70, 40, 40, 8); ctx.clip(); ctx.fillStyle = f; ctx.fillRect(70, 60, 80, 80); },
    ring: (f) => { ctx.fillStyle = f; rr(80, 70, 40, 40, 8); ctx.roundRect(81, 71, 38, 38, 7); ctx.fill('evenodd'); },
    clipStroke: (f) => { rr(80, 70, 40, 40, 8); ctx.clip(); ctx.strokeStyle = f; ctx.lineWidth = 2; rr(80, 71, 40, 40, 8); ctx.stroke(); },
    clipRectThick: (f) => { rr(80.5, 70.3, 97.5, 36, 8); ctx.clip(); ctx.fillStyle = f; ctx.fillRect(80.5, 70.3, 97.5, 1); },
  };
  for (const [paint, f] of [['grad', g], ['solid', '#0f766e']]) for (const [name, draw] of Object.entries(marks)) for (const load of ['', '+load']) {
    if (!load) ctx.clearRect(0, 0, 400, 300);
    const label = `${name}:${paint}${load}`; names.push(label); performance.mark(`mark:${label}`);
    ctx.save(); draw(f); ctx.restore(); (await createImageBitmap(c)).close(); await wait(120);
  }
  for (const id of ['k3', 'k4', 'k5', 'k6', 'k2', 'k1']) { performance.mark(`mark:dom-${id}`); document.querySelector(`#${id}`).classList.add('on'); await wait(300); }
  return names;
});
await browser.stopTracing(); await browser.close();
const { traceEvents: ev } = JSON.parse(readFileSync('pipe-trace.json', 'utf8')); const seen = ev.filter((e) => e.name?.startsWith('mark:') || /createGraphicsPipeline|GraphitePipeline/.test(e.name ?? '') || (e.name?.endsWith('CHROMIUM::Flush') && e.dur > 20000)).sort((a, b) => a.ts - b.ts);
const out = seen.map((e) => e.name.startsWith('mark:') ? `\n${e.name}` : `   ${((e.dur ?? 0) / 1000).toFixed(0)}ms ${e.name} ${JSON.stringify(e.args).slice(0, 330)}`).join('\n'); writeFileSync('pipe.txt', out); console.log(out);
