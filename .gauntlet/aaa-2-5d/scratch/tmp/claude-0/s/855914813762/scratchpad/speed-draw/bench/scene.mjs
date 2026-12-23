// node scene.mjs : the rock-field stage as plain data
import { writeFileSync } from 'node:fs';
import { scenarios, layoutFor, STAGE_ORIGIN } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/scenarios.mjs';
import { PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const out = {};
for (const p of ['desktop', 'phone']) out[p] = scenarios['rock-field'].stage(layoutFor(PROFILES[p], STAGE_ORIGIN));
writeFileSync(new URL('./scene.json', import.meta.url), JSON.stringify(out));
console.log(out.desktop.rocks.length, JSON.stringify(out.desktop.rocks[1]), out.desktop.observer);
