import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const WT = process.env.WT ?? '/home/user/wt-p2-ships';
const { build } = await import(createRequire(WT + '/package.json').resolve('vite').replace(/index\.cjs$/, 'dist/node/index.js'));
const { chromium } = createRequire('/opt/node-tools/')('playwright');
const [, , specFile, out] = process.argv;
const specs = JSON.parse(readFileSync(specFile, 'utf8'));
const src = readFileSync(new URL('entry.ts', import.meta.url), 'utf8').replaceAll('/WT/', WT + '/');
const id = '\0entry.ts';
const res = await build({ configFile: false, root: WT, logLevel: 'error', publicDir: false,
  plugins: [{ name: 'e', resolveId: (s) => (s === 'virtual:e' ? id : null), load: (s) => (s === id ? { code: src, moduleType: 'ts' } : null) }],
  build: { write: false, minify: false, target: 'esnext', rolldownOptions: { input: 'virtual:e', output: { format: 'iife' } } } });
const code = (Array.isArray(res) ? res[0] : res).output.find((o) => o.type === 'chunk').code;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const [name, spec] of Object.entries(specs)) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message)); page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
  await page.setContent('<canvas id="c"></canvas>');
  await page.addScriptTag({ content: code });
  const r = await page.evaluate((s) => globalThis.draw(s), spec);
  writeFileSync(`${out}-${name}.png`, Buffer.from(r.url.split(',')[1], 'base64'));
  console.log(name, JSON.stringify(r.stats ?? {}).slice(0, 160));
  await page.close();
}
await browser.close();
