import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { scenarios } = await import(`${H}/scenarios.mjs`);
const base = scenarios['mine-damage'];
const wing = (name, material, size, at) => ({ name, material, size, look: 2, spin: 0.005, at });
for (const m of ['crystal', 'rubble']) {
  scenarios[`big-${m}`] = {
    ...base,
    stage: (l) => ({
      observer: l.at(0), wingmen: [l.at(-40, 190), l.at(-40, -190)],
      rocks: [
        { name: 'ore', material: m, size: 92, look: 2, spin: 0.004, health: 260, at: l.at(92 + l.profile.standoff + 20) },
        { name: 'left-wing', material: 'metal', size: 26, health: 100000, look: 1, spin: 0.006, at: l.at(200, 190) },
        { name: 'right-wing', material: 'metal', size: 26, health: 100000, look: 2, spin: 0.006, at: l.at(200, -190) },
        wing('x1', m, 40, l.at(-260, 80)), wing('x2', m, 26, l.at(-240, -110)), wing('x3', m === 'crystal' ? 'rubble' : 'crystal', 44, l.at(-130, 330)),
      ],
    }),
  };
}
const [profile, which] = process.argv.slice(2);
const out = join(dirname(fileURLToPath(import.meta.url)), 'rec');
process.argv = [process.argv[0], `${H}/stepped.mjs`, '--out', out, '--checkout', '/home/user/wt-p3-rocks', '--profiles', profile, '--scenarios', which];
await import(`${H}/stepped.mjs`);
