// node build.mjs CHECKOUT NAME : bundle the checkout's world renderer and scene builder for bench.html
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
const [, , ROOT, NAME] = process.argv;
const here = dirname(fileURLToPath(import.meta.url));
const req = createRequire(join(ROOT, 'package.json'));
const { build } = await import(join(ROOT, 'node_modules/vite/dist/node/index.js'));
const j = (p) => JSON.stringify(join(ROOT, p));
const ENTRY = `import { HeroRaster } from ${j('src/rendering/hangar/hero/heroRaster.ts')}; import { OPEN_MOOD, LAMP_OUT } from ${j('src/rendering/hangar/hero/heroLight.ts')}; globalThis.H ??= {}; globalThis.H[${JSON.stringify(NAME)}] = { HeroRaster, OPEN_MOOD, LAMP_OUT };`;
const r = await build({ configFile: false, logLevel: 'warn', root: ROOT,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'e', resolveId: (id) => (id === 'virtual:b' ? '\0b' : null), load: (id) => (id === '\0b' ? ENTRY : null) }],
  build: { write: false, minify: false, emptyOutDir: false, target: 'esnext', rolldownOptions: { input: 'virtual:b', output: { format: 'es', codeSplitting: false } } } });
const out = (Array.isArray(r) ? r : [r]).flatMap((o) => o.output).filter((c) => c.type === 'chunk');
if (out.length !== 1) throw new Error('chunks ' + out.length);
writeFileSync(join(here, `hr-${NAME}.js`), out[0].code.replace(/^\/\/(#(end)?region| \.\.).*$/gm, ''));
console.log(NAME, out[0].code.length);
