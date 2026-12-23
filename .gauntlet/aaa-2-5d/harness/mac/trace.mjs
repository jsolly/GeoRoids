// Where a frame's time goes: a Chromium trace (which thread is busy, doing what) and a sampling
// profile of the page's own JavaScript, each summed per frame.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const CATEGORIES = ['toplevel', 'devtools.timeline', 'gpu', 'gpu.angle', 'viz', 'cc', 'v8', 'v8.execute', 'disabled-by-default-v8.gc', 'disabled-by-default-v8.compile', 'blink.user_timing', 'webaudio', 'skia', 'skia.gpu', 'skia.shaders', 'disabled-by-default-skia', 'disabled-by-default-skia.gpu', 'disabled-by-default-skia.shaders', 'dawn', 'gpu.dawn', 'disabled-by-default-gpu.dawn', 'disabled-by-default-gpu.graphite.dawn', 'disabled-by-default-gpu.angle', 'latencyInfo', 'benchmark', '__metadata'];

export async function startTrace(browser, page, script = true) {
  await browser.startTracing(page, { categories: CATEGORIES });
  const cdp = await page.context().newCDPSession(page);
  if (!script) return { cdp: null };
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
  return { cdp };
}

function top(totals, frames, count) {
  return [...totals]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([name, micros]) => ({ name, msPerFrame: Number((micros / 1000 / frames).toFixed(3)) }));
}

/** Self time by function, from the sampled profile. */
function functions({ nodes, samples, timeDeltas }, frames) {
  const byId = new Map(nodes.map((node) => [node.id, node.callFrame]));
  const totals = new Map();
  for (const [index, id] of samples.entries()) {
    const { functionName, url, lineNumber, columnNumber } = byId.get(id);
    const file = url ? url.slice(url.lastIndexOf('/') + 1) : '';
    const key = `${functionName || '(anonymous)'} ${file}:${lineNumber + 1}:${columnNumber + 1}`;
    totals.set(key, (totals.get(key) ?? 0) + timeDeltas[index]);
  }
  return top(totals, frames, 40);
}

/** Self time of every complete event, by thread. */
function threads(events, frames) {
  const names = new Map();
  const process = new Map();
  const lanes = new Map();
  for (const event of events) {
    const key = `${event.pid}/${event.tid}`;
    if (event.name === 'thread_name') {
      names.set(key, event.args.name);
    } else if (event.name === 'process_name') {
      process.set(event.pid, event.args.name);
    } else if (event.ph === 'X' && event.dur > 0) {
      if (!lanes.has(key)) {
        lanes.set(key, []);
      }
      lanes.get(key).push(event);
    }
  }
  const out = [];
  for (const [key, lane] of lanes) {
    lane.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    const totals = new Map();
    const open = [];
    let busy = 0;
    for (const event of lane) {
      while (open.length > 0 && open.at(-1).end <= event.ts) {
        open.pop();
      }
      totals.set(event.name, (totals.get(event.name) ?? 0) + event.dur);
      if (open.length > 0) {
        const parent = open.at(-1).name;
        totals.set(parent, totals.get(parent) - event.dur);
      } else {
        busy += event.dur;
      }
      open.push({ name: event.name, end: event.ts + event.dur });
    }
    out.push({
      thread: `${process.get(Number(key.split('/')[0])) ?? '?'} ${key} ${names.get(key) ?? '?'}`,
      busyMsPerFrame: Number((busy / 1000 / frames).toFixed(3)),
      top: top(totals, frames, 8),
    });
  }
  return out.sort((a, b) => b.busyMsPerFrame - a.busyMsPerFrame).slice(0, 14);
}

export async function stopTrace({ cdp }, browser, frames, out) {
  const { profile } = cdp ? await cdp.send('Profiler.stop') : { profile: { nodes: [], samples: [], timeDeltas: [], startTime: 0 } };
  const trace = JSON.parse((await browser.stopTracing()).toString('utf8'));
  writeFileSync(join(out, 'trace.json.gz'), gzipSync(JSON.stringify(trace)));
  writeFileSync(join(out, 'profile.json.gz'), gzipSync(JSON.stringify(profile)));
  const summary = {
    threads: threads(trace.traceEvents, frames),
    functions: functions(profile, frames),
  };
  writeFileSync(join(out, 'trace-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  return {
    frames,
    threads: summary.threads.slice(0, 6),
    functions: summary.functions.slice(0, 15),
  };
}
