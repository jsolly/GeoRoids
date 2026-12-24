// take.mjs PORT PROFILE OUT [THROTTLE] : one play on a fresh world; launch, staged busy flight, then a long straight run.
import { writeFileSync } from 'node:fs';
import process from 'node:process';
const H = '/home/user/wt-join-r5/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H + 'session.mjs');
const { actions } = await import(H + 'actions.mjs');
const { PROFILES } = await import(H + 'browser.mjs');
const { layoutFor, STAGE_ORIGIN, scenarios } = await import(H + 'scenarios.mjs');
const { restartServer } = await import(H + 'stack.mjs');
const { sleep } = await import(H + 'util.mjs');
const [port, profile, out, throttle = '1'] = process.argv.slice(2);
const stack = await restartServer(Number(port));
const origin = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"worker":false,"spiders":false}' });
const base = `http://127.0.0.1:${port}/`;
const session = new Session({ baseUrl: base, observerUrl: `${base}?performance=1`, observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: null, sound: true, music: true });
const result = { port, profile, at: {} };
const recorder = () => {
  const log = (window.__ab = { frames: [], tasks: [], gpu: [], timer: null });
  let gl = null, ext = null, active = null; const waiting = [];
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const c = get.call(this, kind, ...rest);
    if (kind === 'webgl2' && c) { const e = c.getExtension('EXT_disjoint_timer_query_webgl2'); log.timer = e !== null; if (e) { if (gl !== c) { active = null; waiting.length = 0; } gl = c; ext = e; } }
    return c;
  };
  const tick = (now) => {
    log.frames.push(now);
    if (gl && !gl.isContextLost()) {
      if (active) { gl.endQuery(ext.TIME_ELAPSED_EXT); waiting.push([now, active]); }
      while (waiting.length && gl.getQueryParameter(waiting[0][1], gl.QUERY_RESULT_AVAILABLE)) { const [t, q] = waiting.shift(); log.gpu.push([Math.round(t), gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6]); gl.deleteQuery(q); }
      active = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, active);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  new PerformanceObserver((l) => { for (const e of l.getEntries()) log.tasks.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] });
};
let code = 0;
try {
  const pageGoto = session.open.bind(session);
  await pageGoto();
  const o = session.observer;
  await o.context.addInitScript(recorder);
  await o.title(); await session.muteTitle();
  const now = () => o.page.evaluate(() => Math.round(performance.now()));
  const cdp = await o.context.newCDPSession(o.page);
  if (Number(throttle) > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(throttle) });
  await sleep(1500);
  for (const w of session.wingmen) { await w.join({ sound: false, music: false }); await w.skipFlyIn(); await w.brake(true); }
  session.wingmenJoined = true;
  result.at.enter = await now();
  await o.join({ sound: true, music: true });
  await o.waitForArrival();
  result.at.arrived = await now();
  await o.brake(true);
  const layout = layoutFor(PROFILES[profile], STAGE_ORIGIN);
  // The dense staged field, whole, with the crew flying and firing in it.
  const scene = scenarios['fly-cruise'].stage(layout);
  const extra = [];
  for (let i = 0; i < 14; i++) { const a = i * 2.39996, d = 360 + 14 * i; extra.push({ name: `x${i}`, material: ['rubble', 'ice', 'metal', 'crystal'][i % 4], size: 16 + ((i * 13) % 30), spin: 0.004 + 0.001 * (i % 8), ...(i % 4 === 2 ? { health: 100000 } : {}), at: { x: scene.observer.x + Math.cos(a) * d, y: scene.observer.y + 260 + Math.sin(a) * d * 1.0 } }); }
  const spots = [scene.observer, ...scene.wingmen];
  const rocks = [...scene.rocks];
  for (const r of extra) if (spots.every((p) => Math.hypot(p.x - r.at.x, p.y - r.at.y) > r.size + 110) && rocks.every((q) => Math.hypot(q.at.x - r.at.x, q.at.y - r.at.y) > q.size + r.size + 20)) rocks.push(r);
  result.rocks = rocks.length;
  await session.stage({ ...scene, rocks }, origin);
  session.startWingmen();
  session.setWingmen({ mode: 'follow', fire: true });
  const ctx = { session, observer: o, memo: {}, log: () => undefined, capture: async () => undefined, mark: () => undefined };
  await o.brake(false);
  await sleep(1500);
  await o.page.evaluate(() => window.georoidsPerformance?.read(true));
  result.at.busy = await now();
  await actions.cruise(ctx, { ms: 16000, radius: 260, fire: true });
  result.at.busyEnd = await now();
  result.metrics = await o.page.evaluate(() => { const r = window.georoidsPerformance?.read(true); return r && { metrics: Object.fromEntries(Object.entries(r.metrics).map(([k, v]) => { const s = [...v.values].sort((a, b) => a - b); return [k, { n: v.count, p50: s[s.length >> 1], p95: s[Math.floor(s.length * 0.95)], max: v.max, mean: v.sum / v.count }]; })), renderer: r.renderer, presentation: r.presentation }; });
  // Straight out over ground nobody has seen yet.
  result.at.far = await now();
  const from = await o.state();
  const end = Date.now() + 9000;
  while (Date.now() < end) { const s = await o.state(); await o.steerToward(s, { x: s.ship.x + 400, y: from.ship.y + 900 }); await sleep(80); }
  result.at.farEnd = await now();
  result.far = await o.page.evaluate(() => { const r = window.georoidsPerformance?.read(); return r && { renderer: r.renderer }; });
  Object.assign(result, await o.page.evaluate(() => window.__ab));
} catch (error) { result.error = error.stack ?? String(error); code = 1; }
const closed = await session.close().catch((e) => ({ errors: { close: String(e) } }));
result.errors = closed.errors;
writeFileSync(out, JSON.stringify(result));
const f = result.frames ?? [];
const win = (a, b) => { const v = []; for (let i = 1; i < f.length; i++) if (f[i] >= a && f[i] < b) v.push(f[i] - f[i - 1]); v.sort((x, y) => x - y); const t = (result.tasks ?? []).filter((x) => x[0] >= a && x[0] < b); const g = (result.gpu ?? []).filter((x) => x[0] >= a && x[0] < b).map((x) => x[1]).sort((x, y) => x - y); return `n${v.length} p50 ${v[v.length >> 1]?.toFixed(1)} p95 ${v[Math.floor(v.length * 0.95)]?.toFixed(1)} max ${v.at(-1)?.toFixed(0)} long ${t.length}/${t.reduce((s, x) => s + x[1], 0)}ms gpu ${g[g.length >> 1]?.toFixed(2)}`; };
const a = result.at;
console.log(out.split('/').at(-1), result.error?.split('\n')[0] ?? '', '| launch', win(a.enter, a.arrived + 1500), '| busy', win(a.busy, a.busyEnd), '| far', win(a.far, a.farEnd), '| timer', result.timer, 'cpu', result.metrics?.metrics?.['play.frameCpuMs']?.p50, JSON.stringify(result.errors));
process.exit(code);
