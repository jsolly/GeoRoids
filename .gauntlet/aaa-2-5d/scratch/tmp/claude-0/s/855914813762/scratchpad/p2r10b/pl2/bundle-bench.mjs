import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const WT = process.env.WT ?? '/home/user/wt-p2-ships';
const { build } = await import(createRequire(WT + '/package.json').resolve('vite').replace(/index\.cjs$/, 'dist/node/index.js'));
const { chromium } = createRequire('/opt/node-tools/')('playwright');
const [, , out, ...files] = process.argv;
const specs = Object.assign({}, ...files.map((f) => JSON.parse(readFileSync(f, 'utf8'))));
const src = readFileSync(new URL('entry-bench.ts', import.meta.url), 'utf8').replaceAll('/WT/', WT + '/');
const id = '\0entry.ts';
const res = await build({ configFile: false, root: WT, logLevel: 'error', publicDir: false,
  plugins: [{ name: 'e', enforce: 'pre', transform: (c, s) => (s.endsWith('scene/shipHulls.ts') ? { code: c.replace('function adoptShip', 'export function adoptShip') } : null), resolveId: (s) => (s === 'virtual:e' ? id : null), load: (s) => (s === id ? { code: src, moduleType: 'ts' } : null) }],
  build: { write: false, minify: false, assetsInlineLimit: 1e9, target: 'esnext', rolldownOptions: { input: 'virtual:e', output: { format: 'iife' } } } });
const code = (Array.isArray(res) ? res[0] : res).output.find((o) => o.type === 'chunk').code;
writeFileSync(process.argv[2], code);
