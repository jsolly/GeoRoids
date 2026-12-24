import { spawnSync } from 'node:child_process';
for (const s of ['pace.mjs','hitch.mjs']) spawnSync(process.execPath,[new URL('./'+s,import.meta.url).pathname],{stdio:'inherit'});
