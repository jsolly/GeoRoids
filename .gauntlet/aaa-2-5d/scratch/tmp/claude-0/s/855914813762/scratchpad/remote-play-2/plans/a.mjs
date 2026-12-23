import { readFileSync } from 'node:fs';
for (const f of ['/home/user/wt-p2-ships/.gauntlet/aaa-2-5d/lead/plan.md','/home/user/wt-p2-ships/.gauntlet/aaa-2-5d/harness/bounds.mjs','/home/user/wt-p2-ships/shared/world.ts','/home/user/GeoRoids/.gauntlet/aaa-2-5d/lead/plan.md'])
  try { console.log(f, readFileSync(f).length); } catch (e) { console.log(e.message); }
