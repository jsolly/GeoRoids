import { readFileSync } from 'node:fs';
const { launchBrowser } = await import('/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs');
const { browser } = await launchBrowser({ args: [] });
const page = await browser.newPage(); page.on('pageerror', (e) => console.log(e.message));
await page.route('https://bench.localhost/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto('https://bench.localhost/');
await page.evaluate((s) => { globalThis.SCENE = s; }, JSON.parse(readFileSync('scene.json', 'utf8')));
await page.addScriptTag({ type: 'module', content: readFileSync('bundle-new.js', 'utf8') });
await page.addScriptTag({ content: readFileSync('page.js', 'utf8') });
await page.waitForFunction(() => globalThis.builds?.new);

import { writeFileSync } from 'node:fs';
for (const mode of ['on','off']) { const u = await page.evaluate((mode) => { const f = makeFrame('new', 'desktop', { w: 1200, h: 675, fly: 'free', seconds: 2, at: { x: 2500, y: 1000 } }); if (mode==='off') f.surgeCount = 0; if (mode==='on') globalThis.S=[...f.surges.slice(0,12*400)].map(v=>+v.toFixed(2)); const o = open('new','all',1200,675,4,1); const r = shot(o,f,1); shut(o); return r; }, mode); writeFileSync('out/d-'+mode+'.png', Buffer.from(u.split(',')[1],'base64')); }
const S = await page.evaluate(()=>S); for (let i=0;i<S.length/12;i++) if (S[i*12+7]) console.log(i, S.slice(i*12,i*12+12).join(' '));
await browser.close();
