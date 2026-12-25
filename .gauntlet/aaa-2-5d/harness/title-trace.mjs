// Which native work holds the title's main thread: node title-trace.mjs --builds a=DIR,b=DIR --out DIR [--seconds 25] [--headed 1]
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { launchBrowser, PROFILES } from './browser.mjs';
import { startStack, stopStack } from './stack.mjs';
import { ensureDir, exitOnSignals, listArg, parseArgs, sleep } from './util.mjs';
const o = parseArgs(process.argv.slice(2)); const out = ensureDir(resolve(o.out)); exitOnSignals();
for (const [i, word] of listArg(o.builds, []).entries()) {
  const [name, dir] = word.split('='); const port = 4310 + i * 10;
  await startStack({ checkout: resolve(dir), 'client-port': port });
  const { browser } = await launchBrowser({ headed: o.headed === '1' });
  try {
    const context = await browser.newContext({ ...PROFILES[o.profile ?? 'desktop'].context, reducedMotion: 'no-preference' });
    const page = await context.newPage();
    await browser.startTracing(page, { categories: ['toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'gpu', 'viz', 'cc', 'blink', 'v8.execute', 'ipc', 'blink.user_timing'] });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'commit' });
    await sleep(Number(o.seconds ?? 25) * 1000);
    const state = await Promise.race([page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); return { painted: !!document.querySelector('canvas[data-painted]'), cards: document.querySelectorAll('.ship-card img.render').length, parallel: !!gl?.getExtension('KHR_parallel_shader_compile') }; }), sleep(20000)]);
    const { traceEvents } = JSON.parse(await browser.stopTracing());
    const active = new Set(traceEvents.filter((f) => f.name === 'FunctionCall').map((f) => f.pid));
    const main = traceEvents.find((e) => e.name === 'thread_name' && e.args.name === 'CrRendererMain' && active.has(e.pid));
    const mine = traceEvents.filter((e) => e.pid === main.pid && e.tid === main.tid && e.ph === 'X' && e.dur > 20_000).toSorted((a, b) => a.ts - b.ts || b.dur - a.dur);
    const zero = traceEvents.reduce((z, e) => (e.ts > 0 && e.pid === main.pid ? Math.min(z, e.ts) : z), Infinity);
    const lines = [`== ${name} ${JSON.stringify(state)}`]; const stack = [];
    for (const e of mine) { while (stack.length && stack.at(-1) <= e.ts) stack.pop(); lines.push(`${((e.ts - zero) / 1000) | 0} ${'  '.repeat(stack.length)}${e.name} ${(e.dur / 1000) | 0}${e.args?.data?.functionName ? ` ${e.args.data.functionName}` : ''}`); stack.push(e.ts + e.dur); }
    writeFileSync(join(out, `${name}-trace.txt`), lines.join('\n')); console.log(lines[0]);
  } finally { await browser.close(); await stopStack(port); }
}
