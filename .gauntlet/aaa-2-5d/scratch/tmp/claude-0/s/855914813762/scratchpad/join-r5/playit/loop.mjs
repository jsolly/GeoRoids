// loop.mjs PROFILE SCENARIO TIMES
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const [, , profile, scenario, times = '3'] = process.argv;
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const here = new URL('.', import.meta.url).pathname;
for (let n = 0; n < Number(times); n++) {
  const out = `${here}out/${scenario}-${profile}-${n}`;
  mkdirSync(out, { recursive: true });
  const run = spawnSync('node', ['capture.mjs', '--client-port', '4470', '--profiles', profile, '--scenarios', scenario, '--out', out], { cwd: H, stdio: 'inherit', timeout: 300000 });
  console.log('DONE', n, run.status);
}
