// PROBE (temporary): what Chromium is doing when a picture never comes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import process from 'node:process';
const OUT = process.env.PROBE_OUT;
const TRACE = process.env.PROBE_TRACE === '1';
const WAIT = 8000;
let n = 0;
const sha = (d) => createHash('sha256').update(Buffer.from(d, 'base64')).digest('hex').slice(0, 16);
const write = (entry) => { mkdirSync(OUT, { recursive: true }); const line = JSON.stringify({ at: new Date(performance.timeOrigin + performance.now()).toISOString(), ...entry }); appendFileSync(`${OUT}/probe.jsonl`, `${line}\n`); process.stderr.write(`PROBE ${line.slice(0, 1500)}\n`); };
const within = async (promise, ms) => { const from = performance.now(); let t; const r = await Promise.race([promise.then((v) => ({ v }), (e) => ({ e: String(e) })), new Promise((done) => { t = setTimeout(() => done(null), ms); })]); clearTimeout(t); return r === null ? { ok: false, ms: Math.round(performance.now() - from) } : { ok: r.e === undefined, error: r.e, value: r.v, ms: Math.round(performance.now() - from) }; };
const sh = (c, a) => { try { return execFileSync(c, a, { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `failed: ${e.message.slice(0, 300)}`; } };
export class Probe {
  async start(browser, page, session) {
    Object.assign(this, { page, session });
    this.root = await browser.newBrowserCDPSession();
    browser.on('disconnected', () => write({ event: 'browser disconnected' }));
    page.on('crash', () => write({ event: 'page crashed' }));
    await this.root.send('Target.setDiscoverTargets', { discover: true });
    this.root.on('Target.targetCrashed', (e) => write({ event: 'targetCrashed', e }));
    this.first = await this.processes();
    const info = await this.root.send('SystemInfo.getInfo');
    write({ event: 'start', processes: this.first, gpu: info.gpu.devices, renderer: info.gpu.auxAttributes?.glRenderer, status: info.gpu.featureStatus, commandLine: info.commandLine });
    await page.addInitScript(() => { window.__lost = 0; addEventListener('webglcontextlost', () => { window.__lost++; }, true); });
    await this.trace();
  }
  async processes() { return (await this.root.send('SystemInfo.getProcessInfo')).processInfo.map(({ type, id, cpuTime }) => ({ type, id, cpuTime })); }
  async trace() {
    if (!TRACE) return;
    await this.root.send('Tracing.start', { transferMode: 'ReturnAsStream', traceConfig: { recordMode: 'recordContinuously', traceBufferSizeInKb: 60000, includedCategories: ['viz', 'cc', 'gpu', 'gpu.angle', 'content', 'renderer_host', 'ui', 'benchmark', 'graphics.pipeline', 'disabled-by-default-viz.surface_id_flow', 'disabled-by-default-viz.surface_lifetime', 'disabled-by-default-cc.debug.scheduler', 'disabled-by-default-viz.debug.overlay_planes'], excludedCategories: ['*'] } });
  }
  async endTrace(name) {
    if (!TRACE) return;
    const done = new Promise((r) => this.root.once('Tracing.tracingComplete', r));
    await this.root.send('Tracing.end');
    const { stream } = await done;
    const parts = [];
    for (;;) { const { data, eof, base64Encoded } = await this.root.send('IO.read', { handle: stream, size: 1 << 20 }); parts.push(Buffer.from(data, base64Encoded ? 'base64' : 'utf8')); if (eof) break; }
    const { gzipSync } = await import('node:zlib');
    writeFileSync(`${OUT}/${name}.json.gz`, gzipSync(Buffer.concat(parts)));
  }
  async shoot(parameters, frame) {
    const sent = performance.now();
    const first = this.session.send('Page.captureScreenshot', parameters);
    let r = await within(first, WAIT);
    if (r.ok || r.error) { if (r.error) { write({ event: 'error', frame, error: r.error }); throw new Error(r.error); } if (r.ms > 2000) write({ event: 'slow', frame, ms: r.ms }); return r.value; }
    const id = ++n;
    write({ event: 'STALL', id, frame, before: this.first, processes: (await within(this.processes(), 5000)).value, page: (await within(this.page.evaluate(() => ({ at: window.__steppedAt, lost: window.__lost, visible: document.visibilityState, contexts: [...document.querySelectorAll('canvas')].map((c) => [c.className, c.width, c.height]), memory: performance.memory?.usedJSHeapSize })), 5000)) });
    write({ event: 'ps', id, ps: sh('bash', ['-c', 'ps -axo pid,rss,%cpu,etime,command | grep -i headless | cut -c1-160']), vm: sh('vm_stat', []) });
    if (process.platform === 'darwin') for (const { type, id: pid } of (await this.processes())) { if (['browser', 'GPU', 'renderer'].includes(type)) writeFileSync(`${OUT}/stall-${id}-${type}-${pid}.txt`, sh('sudo', ['sample', String(pid), '1', '-mayDie'])); }
    await this.endTrace(`stall-${id}`);
    const later = await within(first, 1);
    write({ event: 'after diagnosis', id, answered: later.ok, since: Math.round(performance.now() - sent) });
    const steps = [
      ['real animation frame', () => this.page.evaluate(() => window.__stepped.realFrame())],
      ['repaint', () => this.page.evaluate(() => { const d = document.createElement('i'); d.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;background:#010101;z-index:99999'; document.body.append(d); return window.__stepped.realFrame().then(() => { d.remove(); return window.__stepped.realFrame(); }); })],
    ];
    let got = later.ok ? later.value : null;
    for (const [name, act] of steps) { if (got) break; const did = await within(act(), 5000); const a = await within(first, 5000); write({ event: name, id, did: did.ok, didMs: did.ms, answered: a.ok, ms: a.ms, hash: a.value && sha(a.value.data) }); if (a.ok) got = a.value; }
    if (!got) { const second = this.session.send('Page.captureScreenshot', parameters); const b = await within(second, 10_000); const a = await within(first, 2000); write({ event: 'second request', id, second: b.ok, ms: b.ms, error: b.error, firstToo: a.ok, same: a.ok && b.ok && a.value.data === b.value.data, hash: b.value && sha(b.value.data) }); if (b.ok) got = b.value; }
    if (got) { const again = await within(this.session.send('Page.captureScreenshot', parameters), 10_000); write({ event: 'check picture', id, answered: again.ok, same: again.ok && again.value.data === got.data }); }
    await this.trace();
    if (!got) { write({ event: 'GAVE UP', id, frame }); throw new Error(`probe: no picture at frame ${frame}`); }
    return got;
  }
}
