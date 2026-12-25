// Does the first key set in a slab hold play? Stands the rescue panel's own key in a slab over a phone's game.
import process from 'node:process'; import { readFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness'; const { launchBrowser, PROFILES } = await import(`${H}/browser.mjs`); const { Pilot } = await import(`${H}/pilot.mjs`); const { sleep, log } = await import(`${H}/util.mjs`);
const take = process.argv[2]; const { browser } = await launchBrowser({ headed: process.platform === 'darwin' });
const pilot = new Pilot({ browser, profile: PROFILES.phone, name: 'Vega', kit: 'hauler', baseUrl: 'http://127.0.0.1:4480/', log }); pilot.context = await browser.newContext({ ...pilot.profile.context, colorScheme: 'dark' }); pilot.page = await pilot.context.newPage(); const { page } = pilot;
await pilot.title(); await sleep(5000); await pilot.join({ sound: false, music: false }); await pilot.waitForArrival(30_000); await sleep(3000);
const show = (id, hope, origin, look) => page.evaluate(([id, hope, origin, look]) => new Promise((done) => {
  const box = document.createElement('section'); box.id = id; box.className = 'hud-slab'; box.style.cssText = `position:fixed;left:40px;top:${hope ? 420 : 300}px;width:300px;height:100px;z-index:60;padding:20px`;
  const key = document.createElement('button'); key.className = 'hud-key'; key.textContent = 'Respawn now'; key.style.cssText = 'height:44px;padding:0 20px'; if (look) { key.style.background = look; key.style.borderColor = '#fde68a'; } if (origin === 'pad') key.style.backgroundClip = 'padding-box'; if (origin === 'soft') key.style.borderColor = 'rgb(253 230 138 / 99%)'; box.append(key);
  let n = 0, last = null; const d = []; const start = performance.now(); const t = (now) => { if (last !== null) d.push(Math.round(now - last)); last = now; if (n++ === 20) document.querySelector('#gameArea').append(box); if (now - start > 3000) done({ before: Math.max(...d.slice(0, 19)), after: Math.max(...d.slice(19)) }); else requestAnimationFrame(t); }; requestAnimationFrame(t); }), [id, hope, origin, look]);
const trace = `/tmp/key-${take}.json`; await browser.startTracing(page, { path: trace, categories: ['disabled-by-default-skia', 'disabled-by-default-skia.gpu', 'disabled-by-default-skia.shaders', 'skia', 'skia.gpu', 'skia.shaders', 'gpu', 'disabled-by-default-gpu.graphite.dawn', 'blink.user_timing', 'toplevel'] });
const fix = take.split('-')[0]; const out = [];
await page.evaluate(() => performance.mark('phase:key')); out.push(await show('k1', false, '', '')); await sleep(800);
await page.evaluate(() => performance.mark('phase:hope')); out.push(await show('k2', true, fix, 'linear-gradient(180deg, #fbbf24, #b45309)')); await sleep(500);
await browser.stopTracing(); console.log('RESULT', take, JSON.stringify(out));
const t = JSON.parse(readFileSync(trace)); const ev = t.traceEvents ?? t; const L = ev.filter((e) => e.name.startsWith('phase:'));
for (const e of ev) if (e.name === 'createGraphicsPipeline') { const l = L.filter((x) => x.ts <= e.ts).at(-1); if (l) console.log('PIPE', take, l.name, Math.round((e.ts - l.ts) / 1000), e.args.desc); }
for (const e of ev) if (/CommandBuffer::Flush/.test(e.name) && e.dur > 60000) console.log('FLUSH', take, Math.round((e.ts - L[0].ts) / 1000), Math.round(e.dur / 1000));
for (const id of ['k1', 'k2']) await page.locator(`#${id} .hud-key`).screenshot({ path: `${id}-${take}.png` });
await browser.close();
