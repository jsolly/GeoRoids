// Time one staged, still scene on the graphics card, pass by pass: after every game frame the
// page reads one pixel back, so the time until it answers is the frame's own drawing time.
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { launchBrowser, PROFILES } from './browser.mjs';
import { layoutFor, scenarios, STAGE_ORIGIN } from './scenarios.mjs';
import { Session } from './session.mjs';
import { restartServer } from './stack.mjs';
import { sleep } from './util.mjs';

const [, , port, profileName, dpr, scene, out] = process.argv;
if (dpr === '2') {
  PROFILES.desktop.context.deviceScaleFactor = profileName === 'desktop' ? 2 : 1;
}

function instrument() {
  const B = { mode: 'all', on: false, rows: [], draws: 0, gl: null, names: {} };
  window.__bench = B;
  const P = WebGL2RenderingContext.prototype;
  const kinds = new WeakMap();
  const locs = new WeakMap();
  const shaders = new WeakMap();
  let current = null;
  const put = (s) => s.replace(/void main\(\)/u, 'uniform highp float u_bench;\nvoid main()');
  const src = P.shaderSource;
  P.shaderSource = function (shader, text) {
    let kind = null;
    let t = text;
    const frag = this.getShaderParameter(shader, this.SHADER_TYPE) === this.FRAGMENT_SHADER;
    if (frag && text.includes('u_dustStreak')) {
      kind = 'composite';
      t = put(text.replace('if (scene.a < 0.999) {', 'if (u_bench < 0.5 && scene.a < 0.999) {'));
      if (t === text) B.names.compositeMiss = true;
    } else if (frag && text.includes('uniform vec4 u_rim')) {
      kind = 'rim';
      if (text.includes('i <= 5')) t = put(text.replace('i <= 5', 'i <= (u_bench > 0.5 ? 1 : 5)'));
    } else if (frag && text.includes('u_glowAlpha')) kind = 'lines';
    else if (!frag && /uniform highp sampler2D u_forms/u.test(text)) kind = 'rocks';
    else if (!frag && text.includes('0: lit bodies; 1: cast shadow')) kind = 'rocks';
    else if (frag && text.includes('uniform sampler2D u_surface; // open sky')) kind = 'hero';
    else if (frag && text.includes('u_threshold')) kind = 'bloom';
    else if (frag && text.includes('u_direction')) kind = 'bloom';
    if (kind) shaders.set(shader, kind);
    B.names[kind ?? 'other'] = (B.names[kind ?? 'other'] ?? 0) + 1;
    return src.call(this, shader, t);
  };
  const attach = P.attachShader;
  P.attachShader = function (program, shader) {
    if (shaders.has(shader)) kinds.set(program, shaders.get(shader));
    return attach.call(this, program, shader);
  };
  const use = P.useProgram;
  P.useProgram = function (program) {
    current = program;
    return use.call(this, program);
  };
  const SKIP = { noRocks: 'rocks', noHero: 'hero', noLines: 'lines', noRimQuad: 'rim', noBloom: 'bloom' };
  for (const name of ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced']) {
    const draw = P[name];
    P[name] = function (...args) {
      B.draws++;
      B.gl = this;
      const kind = current ? kinds.get(current) : null;
      if (kind && SKIP[B.mode] === kind) return undefined;
      if (kind === 'composite' || kind === 'rim') {
        if (!locs.has(current)) locs.set(current, this.getUniformLocation(current, 'u_bench'));
        const off = (kind === 'composite' && B.mode === 'noFloor') || (kind === 'rim' && B.mode === 'rim1');
        this.uniform1f(locs.get(current), off ? 1 : 0);
      }
      return draw.apply(this, args);
    };
  }
  const raf = window.requestAnimationFrame.bind(window);
  const px = new Uint8Array(4);
  let last = 0;
  window.requestAnimationFrame = (cb) =>
    raf((t) => {
      const before = B.draws;
      const s = performance.now();
      cb(t);
      if (B.draws === before) return;
      const e = performance.now();
      if (B.on) {
        if (B.sync) {
          const gl = B.gl;
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        }
        B.rows.push([B.mode, e - s, performance.now() - e, last ? s - last : 0]);
      }
      last = s;
    });
}

const med = (v, q = 0.5) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? Number(s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(2)) : null;
};

const stack = await restartServer(Number(port));
const origin = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
const session = new Session({
  baseUrl: `http://127.0.0.1:${port}/`,
  observerUrl: `http://127.0.0.1:${port}/?performance=1&renderDpr=2`,
  observerProfile: profileName, observerKit: 'scout', pilots: 3, outDir: null, sound: false, music: false,
});
const result = { port, profileName, dpr, scene };
try {
  // The observer's page is instrumented before the game loads.
  const open = PROFILES[profileName];
  const { Pilot } = await import('./pilot.mjs');
  const original = Pilot.prototype.title;
  Pilot.prototype.title = async function () {
    if (this.profile === open) await this.page.addInitScript(instrument);
    return original.call(this);
  };
  await session.open();
  await session.joinAll({ startWingmen: false });
  await session.stage(scenarios[scene].stage(layoutFor(PROFILES[profileName], STAGE_ORIGIN)), origin);
  await sleep(4000);
  const page = session.observer.page;
  const modes = ['all', 'noFloor', 'noRocks', 'noHero', 'noRimQuad', 'rim1', 'noLines', 'noBloom'];
  const count = Number(process.env.ROUNDS ?? 5);
  const plain = [];
  for (let round = 0; round < count; round++) {
    for (const mode of [...modes.slice(round % 8), ...modes.slice(0, round % 8)]) {
      await page.evaluate((m) => { __bench.mode = m; __bench.sync = true; __bench.on = false; }, mode);
      await sleep(150);
      await page.evaluate(() => { __bench.on = true; });
      await sleep(700);
      await page.evaluate(() => { __bench.on = false; });
    }
    await page.evaluate(() => { __bench.mode = 'all'; __bench.sync = false; __bench.kept = __bench.rows; __bench.rows = []; __bench.on = true; });
    await sleep(1200);
    plain.push(...(await page.evaluate(() => { __bench.on = false; const r = __bench.rows; __bench.rows = __bench.kept; return r; })));
  }
  const { rows, names } = await page.evaluate(() => ({ rows: __bench.rows, names: __bench.names }));
  result.names = names;
  result.table = Object.fromEntries(modes.map((m) => {
    const r = rows.filter((x) => x[0] === m);
    return [m, { n: r.length, cpu: med(r.map((x) => x[1])), gpu: med(r.map((x) => x[2])), gpuP25: med(r.map((x) => x[2]), 0.25), gpuP95: med(r.map((x) => x[2]), 0.95) }];
  }));
  result.plain = { n: plain.length, interval: med(plain.map((x) => x[3])), p95: med(plain.map((x) => x[3]), 0.95), cpu: med(plain.map((x) => x[1])), cpuP95: med(plain.map((x) => x[1]), 0.95) };
  const metrics = await page.evaluate(() => window.georoidsPerformance?.read() ?? null);
  result.gpuStats = metrics?.renderer ?? metrics?.gpu ?? null;
  result.canvas = await page.evaluate(() => { const c = document.querySelector('#gameCanvas'); return [c.width, c.height, innerWidth, innerHeight, devicePixelRatio]; });
  await page.screenshot({ path: out.replace('.json', '.jpg'), type: 'jpeg', quality: 80 });
} catch (error) {
  result.error = (error.stack ?? String(error)).slice(0, 800);
}
const closed = await session.close().catch((e) => ({ errors: String(e) }));
result.errors = closed.errors;
writeFileSync(out, JSON.stringify(result, null, 1));
console.log(port, profileName, dpr, scene, JSON.stringify(result.table), JSON.stringify(result.plain), result.error ?? '', JSON.stringify(result.errors));
process.exit(0);
