// The playfield rests under a hangar opened in flight and paints again when it closes.
import { mkdirSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const { browser } = await launchBrowser();
for (const label of ['desktop', 'phone']) {
  const c = await browser.newContext({ ...PROFILES[label].context, viewport: label === 'phone' ? PROFILES.phone.context.viewport : { width: 900, height: 560 } });
  const crew = [];
  const p = await c.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR', String(e)));
  await p.addInitScript(() => {
    window.__n = new Map();
    for (const n of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const o = WebGL2RenderingContext.prototype[n];
      WebGL2RenderingContext.prototype[n] = function (...a) { const k = this.canvas.id || this.canvas.className || 'other'; window.__n.set(k, (window.__n.get(k) ?? 0) + 1); return o.apply(this, a); };
    }
  });
  await p.goto('http://127.0.0.1:4500/');
  const press = (name) => p.evaluate((n) => { const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent && n.test?.(x.textContent) || x.textContent.toLowerCase().includes(n)); b.click(); }, name);
  await p.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => /enter universe/i.test(x.textContent) && !x.disabled), null, { polling: 200 });
  if (label === 'desktop') for (const n of [1, 2]) { const w = await (await browser.newContext({ viewport: { width: 320, height: 240 } })).newPage(); await w.goto('http://127.0.0.1:4500/'); await w.waitForFunction(() => { const b = [...document.querySelectorAll('button')].find((x) => /enter universe/i.test(x.textContent) && !x.disabled); b?.click(); return Boolean(b); }, null, { polling: 200 }); crew.push(w); }
  await press('enter universe');
  await p.waitForTimeout(25000);
  const count = () => p.evaluate(async () => { window.__n.clear(); await new Promise((d) => setTimeout(d, 3000)); return JSON.stringify([...window.__n]); });
  console.log(label, 'flying', await count());
  if (label === 'desktop') await p.keyboard.press('KeyH'); else await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => /hangar/i.test(x.textContent + x.title)).click());
  await p.waitForTimeout(6000);
  console.log(label, 'hangar', await count());
  await p.screenshot({ path: `${out}${label}-hangar.png` });
  await p.evaluate(() => [...document.querySelectorAll('.hangar-dialog button')].find((b) => /close/i.test(b.textContent)).click());
  await p.waitForTimeout(3000);
  console.log(label, 'closed', await count());
  await p.screenshot({ path: `${out}${label}-closed.png` });
  await c.close();
}
await browser.close();
