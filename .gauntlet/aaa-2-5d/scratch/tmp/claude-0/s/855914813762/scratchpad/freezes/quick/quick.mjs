// Shuts the hangar early on a first visit and opens it again. node quick.mjs <desktop|phone> <tag> <port> <openMs>
import { writeFileSync } from 'node:fs'; import process from 'node:process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { launchBrowser, PROFILES } = await import(`${H}/browser.mjs`); const { Pilot } = await import(`${H}/pilot.mjs`); const { restartServer } = await import(`${H}/stack.mjs`); const { sleep, log } = await import(`${H}/util.mjs`);
const [profile, tag, port, openMs] = process.argv.slice(2); await restartServer(Number(port));
const { browser } = await launchBrowser({ headed: true, args: ['--window-position=0,0'] });
const pilot = new Pilot({ browser, profile: PROFILES[profile], name: 'Vega', kit: 'hauler', baseUrl: `http://127.0.0.1:${port}/`, log });
pilot.context = await browser.newContext({ ...pilot.profile.context, colorScheme: 'dark', reducedMotion: 'no-preference' });
await pilot.context.addInitScript(() => { const f = []; window.__f = f; window.__door = []; let open = false; const tick = (n) => { f.push(n); const s = document.querySelector('[data-motion]') !== null; if (s !== open) window.__door.push([Math.round(n), s]); open = s; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
pilot.page = await pilot.context.newPage(); pilot.page.on('pageerror', (e) => pilot.errors.push(e.message)); pilot.page.on('console', (m) => { if (m.type() === 'error') pilot.errors.push(m.text().slice(0, 200)); });
if (pilot.touch) pilot.cdp = await pilot.context.newCDPSession(pilot.page);
await pilot.title(); await pilot.selectShip('hauler'); await sleep(3000); await pilot.join({ sound: false, music: false }); await pilot.waitForArrival(30_000); await sleep(1500);
const now = () => pilot.page.evaluate(() => performance.now()); const at = {};
at.open1 = await now(); await pilot.page.keyboard.press('KeyH'); await sleep(Number(openMs)); at.close1 = await now(); await pilot.page.keyboard.press('KeyH'); await sleep(1500);
at.open2 = await now(); await pilot.page.keyboard.press('KeyH'); await sleep(6000); await pilot.page.screenshot({ path: `quick-${profile}-${tag}.png` }); at.close2 = await now(); await pilot.page.keyboard.press('KeyH'); await sleep(1500);
const { f, door } = await pilot.page.evaluate(() => ({ f: window.__f, door: window.__door })); const worst = (a, b) => Math.round(Math.max(0, ...f.slice(1).map((t, i) => (t > a && t <= b ? t - f[i] : 0))));
console.log('RESULT', profile, tag, 'open1', worst(at.open1, at.close1), 'close1', worst(at.close1, at.open2), 'open2', worst(at.open2, at.close2), 'doors', JSON.stringify(door.map(([t, s]) => [t - Math.round(at.open1), s])), 'open2 at', Math.round(at.open2 - at.open1), 'errors', JSON.stringify(pilot.errors));
await browser.close();
