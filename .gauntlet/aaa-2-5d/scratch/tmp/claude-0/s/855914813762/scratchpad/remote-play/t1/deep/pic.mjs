import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node-tools/')('playwright');
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 400, height: 200 } });
await p.setContent('<h1>hello</h1><canvas></canvas>');
console.log(await p.evaluate(() => { const g = document.querySelector('canvas').getContext('webgl2'); const e = g?.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'none'; }));
await p.screenshot({ path: 'deep/out/hello.png' }); await b.close();
