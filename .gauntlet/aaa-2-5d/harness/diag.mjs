import { spawnSync, fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';
import { measureCase } from './perf.mjs';
import { takeScene } from './frame-times.mjs';
import { restartServer, startStack, stopStack } from './stack.mjs';
import { ensureDir, log } from './util.mjs';
if (process.argv[2] === 'probe') {
  const spin = () => { let x = 1; for (let i = 0; i < 3_000_000; i++) x = (x * 1103515245 + 12345) % 2147483648; return x; };
  for (let i = 0; i < 50; i++) spin();
  const rows = [];
  setInterval(() => { const c = process.threadCpuUsage(); const t = performance.now(); spin(); const w = performance.now() - t; const d = process.threadCpuUsage(c); rows.push([Date.now(), w, (d.user + d.system) / 1000]); }, 500);
  process.on('message', (m) => { process.send(rows.filter((r) => r[0] >= m.from && r[0] <= m.to)); });
} else {
const out = ensureDir('diag');
const probe = fork(fileURLToPath(import.meta.url), ['probe']);
const ask = (from, to) => new Promise((r) => { probe.once('message', r); probe.send({ from, to }); });
const med = (v) => v.toSorted((a, b) => a - b)[v.length >> 1];
const secs = (t) => t.split(':').reduce((a, b) => a * 60 + Number(b), 0);
const ps = () => new Map(spawnSync('ps', ['-Axo', 'pid=,time=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).stdout.split('\n').filter(Boolean).map((l) => { const m = l.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/); return [m[1], [secs(m[2]), m[3].match(/--type=(\S+)/)?.[1] ?? m[3].split(' -')[0].split('/').at(-1).slice(0, 40)]]; }));
const sys = () => cpus().reduce((a, c) => ({ busy: a.busy + c.times.user + c.times.sys + c.times.nice, sys: a.sys + c.times.sys, idle: a.idle + c.times.idle }), { busy: 0, sys: 0, idle: 0 });
await startStack({ checkout: process.cwd(), 'client-port': 4310 });
const baseUrl = 'http://127.0.0.1:4310/';
const urls = { baseUrl, observerUrl: baseUrl + '?performance=1&renderDpr=2' };
const perf = async (pilots) => { const r = await measureCase('desktop', { ...urls, pilots, seconds: 20, warmupS: 6, headed: true, undrawnCrew: true }); if (r.error) throw new Error(r.error); return { ...r.summary, crew: r.crew }; };
process.env.CREW_EVERY = '2';
const V = { crew30: () => perf(3), solo: () => perf(1), smash: (port) => takeScene('smash-crew', 'desktop', urls, port) };
const results = [];
for (let round = 0; round < 7; round++) {
  if (round === 4) log(spawnSync('sudo', ['-n', 'mdutil', '-a', '-i', 'off'], { encoding: 'utf8' }).stdout);
  for (const [name, take] of Object.entries(V)) {
    const { serverPort } = await restartServer(4310);
    const row = { name, round };
    const a = ps(), sa = sys(), t = Date.now();
    try { Object.assign(row, await take(serverPort)); } catch (e) { row.error = e.stack; }
    const s = (Date.now() - t) / 1000, sb = sys();
    const by = {};
    for (const [pid, [c, n]] of ps()) { const d = (c - (a.get(pid)?.[0] ?? 0)) / s; by[n] = (by[n] ?? 0) + d; }
    row.shares = Object.entries(by).filter((x) => x[1] > 0.015).sort((x, y) => y[1] - x[1]).map(([n, v]) => [n, +v.toFixed(2)]);
    row.busy = (sb.busy - sa.busy) / 1000 / s; row.sys = (sb.sys - sa.sys) / 1000 / s; row.idle = (sb.idle - sa.idle) / 1000 / s;
    const p = await ask(t, Date.now());
    row.probe = { wall: med(p.map((x) => x[1])), cpu: med(p.map((x) => x[2])), min: Math.min(...p.map((x) => x[2])), n: p.length };
    row.load = loadavg()[0];
    results.push(row);
    log(`${name} ${round}: ${row.error ?? `fps ${row.fps} work ${row.pageWorkMs} probe ${JSON.stringify(row.probe)} busy ${row.busy.toFixed(2)} sys ${row.sys.toFixed(2)} idle ${row.idle.toFixed(2)}`} ${JSON.stringify(row.shares.slice(0, 12))}`);
    writeFileSync(join(out, 'diag.json'), JSON.stringify(results, null, 1));
  }
}
probe.kill();
await stopStack(4310);
}
