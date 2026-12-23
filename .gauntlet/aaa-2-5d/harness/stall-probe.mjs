// TEMPORARY diagnosis of screenshots that never come back. Not to be committed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { log } from './util.mjs';

const real = globalThis.setTimeout;
const CATEGORIES = [
  'viz', 'cc', 'gpu', 'gpu.angle', 'benchmark', 'renderer', 'renderer_host', 'content', 'headless', 'ui', 'compositor-worker',
  'disabled-by-default-viz.surface_id_flow', 'disabled-by-default-viz.gpu_composite_time',
  'disabled-by-default-cc.debug.scheduler', 'disabled-by-default-viz.debug.overlay_planes',
  'disabled-by-default-devtools.timeline.frame', 'devtools.timeline.frame', 'cc.debug.scheduler',
  'graphics.pipeline', 'input', 'latencyInfo', 'toplevel.flow', 'devtools', 'browser', 'navigation', 'sequence_manager', 'toplevel',
];
const within = (ms, promise) =>
  Promise.race([
    Promise.resolve(promise).then(
      (value) => ({ value }),
      (error) => ({ error: String(error?.message ?? error) })
    ),
    new Promise((done) => real(() => done({ late: ms }), ms)),
  ]);
const sh = (name, args) => {
  try {
    return execFileSync(name, args, { encoding: 'utf8', timeout: 40_000, maxBuffer: 1 << 28 });
  } catch (error) {
    return `${name}: ${error.message}\n${error.stdout ?? ''}`;
  }
};

export async function startProbe({ browser, page, session }) {
  const dir = resolve(process.env.PROBE_OUT ?? 'sout/probe');
  mkdirSync(dir, { recursive: true });
  const top = await browser.newBrowserCDPSession();
  const notes = [];
  const say = (what, value) => {
    const line = `${new Date(performance.timeOrigin + performance.now()).toISOString()} ${what}: ${typeof value === 'string' ? value : JSON.stringify(value)}`;
    notes.push(line);
    log(`PROBE ${line.slice(0, 600)}`);
    writeFileSync(join(dir, 'notes.txt'), `${notes.join('\n')}\n`);
  };
  page.on('crash', () => say('page crash', ''));
  browser.on('disconnected', () => say('browser disconnected', ''));
  await session.send('Inspector.enable');
  session.on('Inspector.targetCrashed', () => say('target crashed', ''));
  const gpu = async () => {
    const { value } = await within(5000, top.send('SystemInfo.getInfo'));
    return { device: value?.gpu?.devices?.[0], features: value?.gpu?.featureStatus, renderer: value?.gpu?.auxAttributes?.glRenderer, command: value?.commandLine };
  };
  say('gpu', await gpu());
  const tracing = process.env.PROBE_TRACE === '1';
  if (tracing) {
    await top.send('Tracing.start', {
      transferMode: 'ReturnAsStream',
      traceConfig: { recordMode: 'recordContinuously', traceBufferSizeInKb: 60_000, includedCategories: CATEGORIES },
    });
  }
  const processes = async () => (await within(5000, top.send('SystemInfo.getProcessInfo'))).value?.processInfo ?? [];
  say('processes', await processes());
  const context = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('canvas')];
      return all.map((c) => [c.className, c.id, c.width, c.height, c.isConnected, (c.getContext('webgl2') ?? null)?.isContextLost?.() ?? null]);
    });
  let shots = 0;
  const costs = [];
  return {
    async shot(ask, frame) {
      const started = performance.now();
      const first = ask();
      let outcome = await within(8000, first);
      if (outcome.late === undefined) {
        shots++;
        costs.push(Math.round(performance.now() - started));
        if (outcome.error) throw new Error(outcome.error);
        return outcome.value;
      }
      say('STALL', { frame, shots, last: costs.slice(-10) });
      say('processes', await processes());
      say('page answers', await within(3000, page.evaluate(() => window.__steppedAt)));
      const list = await processes();
      for (const { type, id } of list) {
        writeFileSync(join(dir, `sample-${type}-${id}.txt`), sh('sample', [String(id), '2', '-mayDie']));
      }
      say('memory', sh('bash', ['-c', 'vm_stat | head -12; sysctl vm.swapusage; ps -axo pid,rss,%cpu,command | grep -i headless | cut -c1-140']));
      if (tracing) {
        const done = new Promise((ready) => top.once('Tracing.tracingComplete', ready));
        await within(5000, top.send('Tracing.end'));
        const { value } = await within(60_000, done);
        if (value?.stream) {
          const parts = [];
          for (;;) {
            const chunk = await top.send('IO.read', { handle: value.stream, size: 1 << 20 });
            parts.push(Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8'));
            if (chunk.eof) break;
          }
          writeFileSync(join(dir, 'trace.json'), Buffer.concat(parts));
        }
        say('trace', { lost: value?.dataLossOccurred });
      }
      const settled = async (what) => {
        outcome = await within(50, first);
        say(`first request after ${what}`, outcome.late ? 'still waiting' : 'ANSWERED');
      };
      await settled('watching');
      say('contexts', await within(3000, context()));
      await settled('asking contexts');
      say('real animation frame', await within(5000, page.evaluate(() => window.__stepped.realFrame().then(() => 'came'))));
      await settled('a real animation frame');
      const at = performance.now();
      const second = await within(10_000, ask());
      say('second request', { came: Boolean(second.value), error: second.error, ms: Math.round(performance.now() - at) });
      await settled('a second request');
      if (second.value) return second.value;
      const forced = await within(5000, page.evaluate(() => {
        const dot = document.createElement('div');
        dot.style.cssText = 'position:fixed;left:0;top:0;width:3px;height:3px;background:red;z-index:9999999';
        document.body.append(dot);
        return window.__stepped.realFrame().then(() => 'painted');
      }));
      say('forced repaint', forced);
      await settled('a forced repaint');
      const third = await within(10_000, ask());
      say('third request', { came: Boolean(third.value), error: third.error });
      say('gpu', await gpu());
      const other = await browser.newContext().then((made) => made.newPage());
      const elsewhere = await within(15_000, other.screenshot());
      say('screenshot of another page', { came: Boolean(elsewhere.value), error: elsewhere.error });
      await settled('all');
      throw new Error(`PROBE: stalled at frame ${frame}`);
    },
  };
}
