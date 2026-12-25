// Plays the co-op session at one profile and records clips with sound.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const profile = process.argv[2];
const here = import.meta.dirname;
const r = spawnSync('node', [`${H}/capture.mjs`, '--client-port', '4340', '--out', `${here}/out-${profile}`,
  '--profiles', profile, '--max-clip-s', '40', '--scenarios',
  'title-screen,fly-cruise,mine-damage,tow-crew,deliver-crew,smash-crew,take-damage-crew'], { stdio: 'inherit' });
console.log('capture exit', r.status);
// A hand-driven solo look: title with sound, preferences, join, hold fire, turn.
const { loadPlaywright, PROFILES, CHROMIUM_ARGS } = await import(`${H}/browser.mjs`);
const { launchBrowser } = await import(`${H}/browser.mjs`);
const { browser } = await launchBrowser({});
const phone = profile === 'phone';
const ctx = await browser.newContext(phone
  ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
  : { viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => {
  window.__starts = [];
  const o = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    window.__starts.push([Math.round(performance.now()), +(this.buffer?.duration ?? 0).toFixed(2), this.loop, this.context.state]);
    return o.apply(this, a);
  };
});
const page = await ctx.newPage();
const dir = `${here}/hand-${profile}`; mkdirSync(dir, { recursive: true });
const shot = (n) => page.screenshot({ path: `${dir}/${n}.jpg`, type: 'jpeg', quality: 85 });
const press = (sel) => phone ? page.tap(sel) : page.click(sel);
await page.goto('http://127.0.0.1:4340/'); await page.waitForTimeout(4000); await shot('title-before-gesture');
const before = await page.evaluate(() => window.__starts.length);
if (phone) await page.touchscreen.tap(195, 300); else await page.mouse.click(700, 300);
await page.waitForTimeout(6000); await shot('title-after-gesture');
const after = await page.evaluate(() => window.__starts.slice());
const text = await page.evaluate(() => document.body.innerText.slice(0, 3000));
await press('#start-game').catch((e) => console.log('start', e.message.split('\n')[0]));
for (let i = 0; i < 8; i++) { await page.waitForTimeout(1500); await shot(`join-${i}`); }
if (!phone) { for (let i = 0; i < 12; i++) { await page.keyboard.press('Space'); await page.waitForTimeout(250); if (i === 4) await shot('fire'); } await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(1200); await page.keyboard.up('ArrowLeft'); await shot('turn'); }
const starts = await page.evaluate(() => window.__starts);
writeFileSync(`${dir}/notes.json`, JSON.stringify({ before, after, text, starts }, null, 1));
await browser.close();
