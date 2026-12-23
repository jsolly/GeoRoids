import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { measureCase } from './perf.mjs';
import { restartServer, startStack, stopStack } from './stack.mjs';
import { ensureDir, log } from './util.mjs';
const out = ensureDir('diag');
await startStack({ checkout: process.cwd(), 'client-port': 4310 });
const V = { crew60: [3, 1], crew30: [3, 2], crew20: [3, 3], solo: [1, 1] };
const results = [];
for (const round of [0, 1, 2, 3, 4]) for (const [name, [pilots, every]] of Object.entries(V)) {
  await restartServer(4310);
  process.env.CREW_EVERY = String(every);
  const baseUrl = 'http://127.0.0.1:4310/';
  const r = await measureCase('desktop', { baseUrl, observerUrl: baseUrl + '?performance=1&renderDpr=2', pilots, seconds: 20, warmupS: 6, headed: true, undrawnCrew: true });
  results.push({ name, round, load: loadavg()[0], ...r });
  const s = r.summary;
  log(`${name} ${round}: ${r.error ?? `fps ${s.fps} p50 ${s.frameMs.p50} p95 ${s.frameMs.p95} p99 ${s.frameMs.p99} long ${s.longTasks.totalMs} work ${s.pageWorkMs} crew ${JSON.stringify(r.crew)}`}`);
  writeFileSync(join(out, 'diag.json'), JSON.stringify(results, null, 1));
}
await stopStack(4310);
