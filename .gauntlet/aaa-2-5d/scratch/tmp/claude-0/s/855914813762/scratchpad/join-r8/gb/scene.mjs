import { writeFileSync } from 'node:fs';
import { scenarios, layoutFor, STAGE_ORIGIN } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/scenarios.mjs';
import { PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const out = {};
for (const p of ['desktop', 'phone']) { out[p] = scenarios['rock-field'].stage(layoutFor(PROFILES[p], STAGE_ORIGIN));
  for (const s of ['fly-turns', 'mine-damage']) out[p + ':' + s] = scenarios[s].stage(layoutFor(PROFILES[p], STAGE_ORIGIN)); }
writeFileSync(new URL('./scene.json', import.meta.url), JSON.stringify(out));
for (const k in out) console.log(k, out[k].rocks.length, JSON.stringify(out[k].observer), out[k].wingmen.length);
