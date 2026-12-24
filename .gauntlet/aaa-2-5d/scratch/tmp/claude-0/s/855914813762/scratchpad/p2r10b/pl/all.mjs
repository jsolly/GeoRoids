import { spawnSync } from 'node:child_process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const here = import.meta.dirname;
for (const args of [[`${here}/bench.mjs`], [`${H}/bounds.mjs`, '--client-port', '4470', '--out', `${here}/bounds`], [`${H}/perf.mjs`, '--client-port', '4470', '--case', 'both', '--seconds', '20', '--out', `${here}/perf.json`]]) {
  const r = spawnSync('node', args, { stdio: 'inherit' });
  console.log(args[0], 'exit', r.status);
}
