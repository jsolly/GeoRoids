import { defineConfig } from '/home/user/wt-p16-hangar/node_modules/vite/dist/node/index.js';
export default defineConfig({ root: '/tmp/claude-0/s/855914813762/scratchpad/p16still', publicDir: false, build: { outDir: 'bundle', emptyOutDir: true, minify: false, assetsInlineLimit: 0, rollupOptions: { input: 'entry.ts', output: { entryFileNames: 'entry.js' } }, target: 'esnext' } });
