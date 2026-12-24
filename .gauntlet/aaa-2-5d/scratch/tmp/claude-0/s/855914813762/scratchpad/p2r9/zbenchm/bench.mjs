
// Frame cost of the ship hulls: the lead's old hulls (base/) against the checkout's, in one page, in turn.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const NEW = '/home/user/wt-p2-ships';
const here = new URL('.', import.meta.url).pathname;
const { build } = await import(createRequire(NEW + '/package.json').resolve('vite').replace(/index\.cjs$/, 'dist/node/index.js'));
const { chromium } = createRequire('/opt/node-tools/')('playwright');
const bundle = async (root, name) => {
  const src = readFileSync(here + 'entry.ts', 'utf8').replaceAll('/WT/', root + '/').replace('NAMESPACE', name);
  const id = '\0entry.ts';
  const res = await build({ configFile: false, root: NEW, logLevel: 'error', publicDir: false,
    plugins: [{ name: 'e', resolveId: (s) => (s === 'virtual:e' ? id : null), load: (s) => (s === id ? { code: src, moduleType: 'ts' } : null) }],
    build: { write: false, minify: false, target: 'esnext', rolldownOptions: { input: 'virtual:e', output: { format: 'iife' } } } });
  return (Array.isArray(res) ? res[0] : res).output.find((o) => o.type === 'chunk').code;
};
const codes = { base: existsSync(here + 'base.mjs') ? readFileSync(here + 'base.mjs', 'utf8') : await bundle(here + '../base', 'base'), now: await bundle(NEW, 'now') };
if (process.argv.includes('--build-only')) { writeFileSync(here + 'base.mjs', codes.base); console.log(codes.base.length, codes.now.length); process.exit(0); }
const ship = (kit, crew, color, x, y, angle, turn) => ({ kit, crew, color, x, y, angle, turn, thrust: 1, fire: 2 });
const crew = [ship('scout', 'local', 'teal', 0, 0, 20, 120), ship('hauler', 'teammate', 'blue', 130, 40, 60, -90), ship('scout', 'teammate', 'pink', -120, 30, 200, 0)];
const NOW_ZOOM = 900 / 550, BASE_ZOOM = 1.40625;
const sizes = { desktop: [1440, 900, 1, true], retina: [1440, 900, 2, true], phone: [390, 844, 3, false] };
const specs = {};
for (const [name, [width, height, dpr, wide]] of Object.entries(sizes)) for (const empty of [false, true]) {
  const at = (zoom) => ({ width, height, dpr, zoom: wide ? zoom : 1, steps: 60, ships: crew, empty });
  specs[name + (empty ? '-empty' : '')] = { base: at(BASE_ZOOM), now: at(NOW_ZOOM) };
}
const mac = process.platform === 'darwin';
const browser = await chromium.launch({ channel: 'chromium', args: mac ? ['--use-angle=metal', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const out = {};
for (const [name, spec] of Object.entries(specs)) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.setContent('<canvas id="a"></canvas><canvas id="b"></canvas>');
  await page.addScriptTag({ content: codes.base });
  await page.addScriptTag({ content: codes.now });
  const r = await page.evaluate(({ spec, rounds, frames }) => {
    const a = globalThis.base(spec.base, document.getElementById('a'));
    const b = globalThis.now(spec.now, document.getElementById('b'));
    const rows = { base: [], now: [] };
    a.batch(frames); b.batch(frames);
    for (let i = 0; i < rounds; i++) { rows.base.push(a.batch(frames)); rows.now.push(b.batch(frames)); }
    return { rows, renderer: b.renderer };
  }, { spec, rounds: mac ? 15 : 3, frames: mac ? 40 : 3 });
  const mid = (v) => v.toSorted((x, y) => x - y)[v.length >> 1];
  const of = (k, f) => +mid(r.rows[k].map((x) => x[f])).toFixed(2);
  out[name] = { base: of('base', 'frame'), now: of('now', 'frame'), cpuBase: of('base', 'cpu'), cpuNow: of('now', 'cpu'), renderer: r.renderer };
  console.log(name, JSON.stringify(out[name]));
  await page.close();
}
writeFileSync(here + (process.argv[2] ?? 'bench') + '.json', JSON.stringify(out, null, 1));
await browser.close();
