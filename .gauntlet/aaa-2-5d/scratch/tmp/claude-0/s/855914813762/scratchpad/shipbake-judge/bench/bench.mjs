
// Frame cost of the ship hulls: the joined build's hulls against the checkout's, in one page, in turn.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const NEW = '/home/user/wt-ship-bake';
const here = new URL('.', import.meta.url).pathname;
const { build } = await import(createRequire(NEW + '/package.json').resolve('vite').replace(/index\.cjs$/, 'dist/node/index.js'));
const { chromium } = createRequire('/opt/node-tools/')('playwright');
const BAKE = "import { adoptShip } from '/home/user/wt-ship-bake/src/rendering/scene/shipHulls.ts'; import { bakeShip } from '/home/user/wt-ship-bake/src/rendering/scene/shipBake.ts'; for (const fit of [{kitId:'scout',utility:null,loadout:STOCK_LOADOUT},{kitId:'hauler',utility:'tow_cable',loadout:STOCK_LOADOUT},{kitId:'hauler',utility:'resource_tap',loadout:STOCK_LOADOUT}] as any) adoptShip(fit, bakeShip(fit)); (globalThis as any).REFITS = ['engine-torch','engine-vane','laser-lance','frame-bastion','laser-stitcher'].flatMap((id) => [['scout',null],['hauler','tow_cable']].map(([kitId, utility]) => { const slot = id.split('-')[0].replace('frame', 'hull'); const fit: any = { kitId, utility, loadout: { ...STOCK_LOADOUT, [slot]: id } }; const t = performance.now(); adoptShip(fit, bakeShip(fit)); fit.ms = Math.round(performance.now() - t); return fit; }));";
const bundle = async (root, name) => {
  const src = readFileSync(here + 'entry.ts', 'utf8').replaceAll('/WT/', root + '/').replace('NAMESPACE', name).replace('/*BAKE*/', name === 'now' ? BAKE : '');
  const id = '\0entry.ts';
  const res = await build({ configFile: false, root: NEW, logLevel: 'error', publicDir: false,
    plugins: [{ name: 'e', enforce: 'pre', resolveId: (s) => (s === 'virtual:e' ? id : null), transform: (c, s) => (s.endsWith('scene/shipHulls.ts') ? { code: c.replace('function adoptShip', 'export function adoptShip') } : null), load: (s) => (s === id ? { code: src, moduleType: 'ts' } : null) }],
    build: { write: false, minify: false, target: 'esnext', rolldownOptions: { input: 'virtual:e', output: { format: 'iife' } } } });
  return (Array.isArray(res) ? res[0] : res).output.find((o) => o.type === 'chunk').code;
};
const codes = { base: existsSync(here + 'base.mjs') ? readFileSync(here + 'base.mjs', 'utf8') : await bundle('/tmp/claude-0/s/855914813762/scratchpad/shipbake-judge/basewt', 'base'), now: await bundle(NEW, 'now') };
if (process.argv.includes('--build-only')) { writeFileSync(here + 'base.mjs', codes.base); console.log(codes.base.length, codes.now.length); process.exit(0); }
const ship = (kit, crew, color, x, y, angle, turn) => ({ kit, crew, color, x, y, angle, turn, thrust: 1, fire: 2 });
const crew = [ship('scout','local','teal',0,0,20,120), ship('hauler','teammate','blue',130,40,60,-90), ship('scout','teammate','pink',-120,30,200,0), ship('hauler','teammate','lime',-130,-120,120,60), ship('scout','teammate','blue',20,-130,300,-150), ship('hauler','teammate','pink',0,140,0,0), ship('scout','teammate','lime',130,-110,80,200)];
const specs = {
  desktop: { width: 1440, height: 900, dpr: 1, zoom: 1.25, steps: 60, ships: crew },
  retina: { width: 1440, height: 900, dpr: 2, zoom: 1.25, steps: 60, ships: crew },
  phone: { width: 390, height: 844, dpr: 3, zoom: 1, steps: 60, ships: crew },
};
const mac = process.platform === 'darwin' && !process.argv.includes('--soft');
const browser = await chromium.launch({ channel: 'chromium', args: mac ? ['--use-angle=metal', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const out = {};
for (const [name, spec] of Object.entries(specs)) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.setContent('<canvas id="a"></canvas><canvas id="b"></canvas>');
  await page.addScriptTag({ content: codes.base });
  await page.addScriptTag({ content: codes.now });
  const r = await page.evaluate(({ spec, rounds, frames }) => {
    const a = globalThis.base(spec, document.getElementById('a'));
    const b = globalThis.now(spec, document.getElementById('b'));
    const rows = { base: [], now: [] };
    a.batch(frames); b.batch(frames);
    for (let i = 0; i < rounds; i++) { if (i % 2) { rows.now.push(b.batch(frames)); rows.base.push(a.batch(frames)); } else { rows.base.push(a.batch(frames)); rows.now.push(b.batch(frames)); } }
    const arrivals = { base: [], now: [] };
    for (let i = 0; i < 8; i++) for (const n of i % 2 ? ['now', 'base'] : ['base', 'now']) { const c = document.createElement('canvas'); document.body.append(c); const g = globalThis[n](spec, c); arrivals[n].push({ before: Math.max(...g.before), first: g.arrive[0], next: Math.max(...g.arrive.slice(1)) }); c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); c.remove(); }
    return { arrivals, rows, renderer: b.renderer, refits: b.refits() };
  }, { spec, rounds: mac ? 15 : 3, frames: mac ? 40 : 3 });
  const mid = (v) => v.toSorted((x, y) => x - y)[v.length >> 1];
  const of = (k, f) => +mid(r.rows[k].map((x) => x[f])).toFixed(2);
  out[name] = { spread: { base: r.rows.base.map((x) => +x.frame.toFixed(2)), now: r.rows.now.map((x) => +x.frame.toFixed(2)) }, base: of('base', 'frame'), now: of('now', 'frame'), cpuBase: of('base', 'cpu'), cpuNow: of('now', 'cpu'), renderer: r.renderer, arrivals: r.arrivals, refits: r.refits };
  console.log(name, 'base', out[name].base, 'now', out[name].now, 'cpu', out[name].cpuBase, out[name].cpuNow, JSON.stringify(r.arrivals)); for (const q of r.refits) console.log('  refit', q.kit, 'usual', q.usual, 'plainmax', Math.max(...q.plain), 'over', q.over.join(' '), 'bake', q.bakeMs);
  await page.close();
}
writeFileSync(here + (process.argv[2] ?? 'bench') + '.json', JSON.stringify(out, null, 1));
await browser.close();
