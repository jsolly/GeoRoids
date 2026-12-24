import { readFileSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const here = import.meta.dirname, out = [];
const { browser } = await launchBrowser({ args: ['--ignore-gpu-blocklist', '--enable-gpu'] });
const say = (t) => { out.push(t); console.log(t); };
const setup = () => {
  let ids = 0; crypto.randomUUID ??= () => 'id-' + ids++;
  globalThis.process ??= {}; process.cpuUsage = () => ({ user: 0, system: 0 });
  globalThis.LAB = {
    canvas: (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }),
    glCanvas: (w, h) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); const g = c.getContext.bind(c); c.getContext = (...a) => (globalThis.GL = g(...a)); return c; },
    grab: () => { GL.readPixels(0, 0, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array(4)); return LAB.blank ??= document.createElement('canvas'); },
  };
  const px = new Uint8Array(4); globalThis.GLFIN = () => GL.readPixels(0, 0, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, px);
};
const cases = ['mode=bench&n=24', 'mode=bench&n=0', 'mode=bench&n=24&dpr=2&w=390&h=844', 'mode=bench&n=0&dpr=2&w=390&h=844', 'mode=bench&n=24&dpr=2'];
for (let take = 0; take < 4; take++) for (const q of cases) for (const k of take % 2 ? ['new', 'base'] : ['base', 'new']) {
  const page = await browser.newPage(); page.on('pageerror', (e) => say('ERR ' + e.message));
  const lines = []; page.on('console', (m) => lines.push(m.text()));
  await page.goto('about:blank'); await page.evaluate(setup);
  await page.addScriptTag({ content: readFileSync(`${here}/${k}/lab.js`, 'utf8') });
  await page.evaluate(([k, q]) => globalThis[`LAB_${k}`] ? globalThis[`LAB_${k}`].render(q, k) : eval(`LAB_${k}`).render(q, k), [k, q]);
  if (take === 0 && k === 'new' && q === cases[0]) say(await page.evaluate(() => GL.getParameter(GL.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? GL.RENDERER)));
  say(`${q} | ${lines.filter((l) => l.startsWith('BENCH')).join(' ')}`); await page.close();
}
writeFileSync(`${here}/out/times.txt`, out.join('\n')); await browser.close();
