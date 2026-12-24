import { spawnSync } from 'node:child_process';
const r = spawnSync('node', ['/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/sync.mjs', '--client-port', '4470', '--out', new URL('./sync', import.meta.url).pathname], { stdio: 'inherit' });
process.exit(r.status ?? 1);
