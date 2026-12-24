// Two builds on one Mac, takes turn about: the title, the hangar, the launch and first flight (one
// pilot, plain page), then flight with the graphics card waited for after every frame.
//   node speed.mjs OUT NEWDIR OLDDIR TAKES CASE...   CASE = launch-desktop | gpu-phone | ...
import { mkdirSync, writeFileSync } from 'node:fs';
const H = process.env.HARNESS_DIR;
const { launchBrowser, PROFILES } = await import(`${H}/browser.mjs`);
const { Pilot } = await import(`${H}/pilot.mjs`);
const { measureCase } = await import(`${H}/perf.mjs`);
const { Session } = await import(`${H}/session.mjs`);
const { restartServer, startStack, stopStack } = await import(`${H}/stack.mjs`);
const [out, NEW, OLD, count, ...cases] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const PORT = { old: 4310, new: 4320 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const OPTS = '?performance=1&renderDpr=2';

/** In the page: after every frame that drew, wait for the graphics card; keep [script, whole] ms. */
function gpuProbe() {
  const seen = new Map();
  const samples = [];
  window.__gpu = samples;
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const gl = get.call(this, kind, ...rest);
    if (gl && kind === 'webgl2' && !seen.has(gl)) {
      seen.set(gl, false);
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'blitFramebuffer']) {
        const plain = gl[name];
        gl[name] = function (...args) { seen.set(gl, true); return plain.apply(gl, args); };
      }
    }
    return gl;
  };
  const raf = window.requestAnimationFrame.bind(window);
  const pixel = new Uint8Array(4);
  window.requestAnimationFrame = (work) => raf((now) => {
    const from = performance.now();
    work(now);
    const script = performance.now() - from;
    for (const [gl, drew] of seen) {
      if (!drew) continue;
      seen.set(gl, false);
      const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      const pack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
      samples.push([Math.round(script * 100) / 100, Math.round((performance.now() - from) * 100) / 100]);
    }
  });
}

let probing = false;
let gpu = null;
const open = Pilot.prototype.open;
Pilot.prototype.open = async function () {
  const self = await open.call(this);
  if (probing) await this.context.addInitScript(gpuProbe);
  return self;
};
const close = Session.prototype.close;
Session.prototype.close = async function () {
  if (probing) gpu = await this.observer.page.evaluate(() => window.__gpu.slice(-900)).catch(() => null);
  return close.call(this);
};

const frames = async (page, ms, act) => {
  await page.evaluate(() => window.__harnessPerf.start());
  if (act) await act();
  await wait(ms);
  const raw = await page.evaluate(() => window.__harnessPerf.stop());
  const gaps = raw.frames.slice(1).map((t, i) => Math.round((t - raw.frames[i]) * 10) / 10);
  return { gaps, long: raw.longTasks.map((t) => Math.round(t.duration)) };
};

async function launch(profile, url) {
  const { browser } = await launchBrowser({ headed: true });
  const p = new Pilot({ browser, profile: PROFILES[profile], name: 'Vega', kit: 'scout', baseUrl: url, log: () => undefined });
  try {
    await p.open();
    await p.title();
    await wait(4000);
    const title = await frames(p.page, 6000);
    const hangar = await frames(p.page, 9000, () => p.press('#open-hangar'));
    await p.page.keyboard.press('Escape');
    await wait(3000);
    const enter = await frames(p.page, 9000, () => p.press('#start-game'));
    const flight = await frames(p.page, 6000);
    return { title, hangar, enter, flight, errors: p.errors };
  } finally {
    await browser.close();
  }
}

const all = [];
const save = () => writeFileSync(`${out}/takes.json`, JSON.stringify(all));
for (const [build, checkout] of [['old', OLD], ['new', NEW]]) await startStack({ checkout, 'client-port': PORT[build] });
try {
  for (const name of cases) {
    const [kind, profile] = name.split('-');
    for (let n = 0; n <= Number(count); n++) {
      for (const build of n % 2 === 0 ? ['old', 'new'] : ['new', 'old']) {
        const row = { name, build, n };
        try {
          await restartServer(PORT[build]);
          const base = `http://127.0.0.1:${PORT[build]}/`;
          if (kind === 'launch') {
            Object.assign(row, await launch(profile, base + OPTS));
          } else {
            probing = true;
            const r = await measureCase(profile, { baseUrl: base, observerUrl: base + OPTS, pilots: 1, throttle: 1, seconds: 14, warmupS: 5, headed: true });
            probing = false;
            Object.assign(row, { summary: r.summary, error: r.error, errors: r.pageErrors, gpu });
          }
        } catch (e) { row.error = e.stack; probing = false; }
        all.push(row); save();
        const mid = (v) => v?.toSorted((a, b) => a - b)[v.length >> 1];
        console.log(name, build, n, row.error ?? '', kind === 'launch' ? ['title', 'hangar', 'enter', 'flight'].map((k) => row[k] && `${k} p50 ${mid(row[k].gaps)} max ${Math.max(...row[k].gaps)} long ${row[k].long.length}`).join(' | ') : `script ${mid(row.gpu?.map((g) => g[0]))} whole ${mid(row.gpu?.map((g) => g[1]))} n ${row.gpu?.length}`);
      }
    }
  }
} finally { for (const port of Object.values(PORT)) await stopStack(port); }
