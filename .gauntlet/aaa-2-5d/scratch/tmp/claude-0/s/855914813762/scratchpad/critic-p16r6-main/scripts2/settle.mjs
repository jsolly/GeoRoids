import { mkdirSync, writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { launchBrowser, PROFILES } = await import(`${H}/browser.mjs`);
const { Pilot } = await import(`${H}/pilot.mjs`);
const { useStack } = await import(`${H}/stack.mjs`);
await useStack(4500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { browser } = await launchBrowser({});
const log = [];
for (const [name, profile, reduced] of [['desktop', PROFILES.desktop, false], ['phone', PROFILES.phone, false], ['reduced', PROFILES.desktop, true], ['landscape', PROFILES.landscape, false]]) {
  const out = `${import.meta.dirname}/out-${name}`; mkdirSync(out, { recursive: true });
  const o = new Pilot({ browser, profile, name: 'Vega', kit: 'scout', baseUrl: 'http://127.0.0.1:4500/' });
  try {
    await o.open(); const p = o.page; if (reduced) await p.emulateMedia({ reducedMotion: 'reduce' });
    await o.title();
    const shot = (n) => p.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 88 });
    const still = async (label) => { const t = Date.now(); await sleep(120); let ok = true; await p.waitForFunction(() => (document.querySelector('.hangar-stage')?.dataset.motion ?? 'still') === 'still', undefined, { timeout: 25000 }).catch(() => { ok = false; }); log.push([name, label, ok ? Date.now() - t : 'never still']); await sleep(150); };
    const press = (sel) => o.press(sel);
    await press('#open-hangar'); await p.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout: 20000 }); await still('hero'); await shot('hero');
    const drag = async (dx) => { const b = await p.locator('.hangar-stage').boundingBox(); const x = b.x + b.width * .6, y = b.y + b.height * .5; if (o.touch) { await o.touchDown('d', { x, y }); for (let i = 1; i <= 12; i++) { await o.touchMove('d', { x: x + dx * i / 12, y }); await sleep(16); } await o.touchUp('d'); } else { await p.mouse.move(x, y); await p.mouse.down(); for (let i = 1; i <= 12; i++) { await p.mouse.move(x + dx * i / 12, y); await sleep(16); } await p.mouse.up(); await p.mouse.move(720, 60); } };
    const kits = name === 'desktop' || name === 'phone' ? ['scout', 'hauler'] : ['scout'];
    for (const kit of kits) {
      if (kit === 'hauler') { const b = p.locator('[data-hangar] button', { hasText: /^hauler$/i }).first(); await (o.touch ? b.tap() : b.click()); await still('to-hauler'); }
      await press('[data-hangar-action="explode"]'); await still(`${kit}-explode`); await shot(`${kit}-exploded`);
      for (const pass of name === 'reduced' || name === 'landscape' ? ['front'] : ['front', 'turned']) {
        if (pass === 'turned') { await drag(o.touch ? -170 : -330); await still(`${kit}-drag`); await shot(`${kit}-turned-exploded`); }
        for (const slot of ['hull', 'engine', 'laser', kit === 'scout' ? 'scanner' : 'towRig']) { await press(`[data-hangar-slot="${slot}"]`); await still(`${kit}-${pass}-${slot}`); await shot(`${kit}-${pass}-${slot}`); }
        const last = kit === 'scout' ? 'scanner' : 'towRig'; await press(`[data-hangar-slot="${last}"]`); await still(`${kit}-${pass}-deselect`);
      }
      await press('[data-hangar-action="assemble"]'); await sleep(450); await shot(`${kit}-seat450`); await still(`${kit}-assemble`);
    }
    if (name === 'desktop') { // stage click targets
      await press('[data-hangar-action="explode"]'); await still('x');
      const hits = []; const b = await p.locator('.hangar-stage').boundingBox();
      for (let gx = .3; gx < 1; gx += .07) for (let gy = .2; gy < .9; gy += .1) { await p.mouse.move(b.x + b.width * gx, b.y + b.height * gy); await sleep(60); hits.push([gx.toFixed(2), gy.toFixed(1), await p.evaluate(() => getComputedStyle(document.querySelector('.hangar-stage')).cursor)]); }
      log.push(['cursor', JSON.stringify(hits)]);
    }
  } catch (e) { log.push([name, 'ERR', e.message.slice(0, 300)]); }
  log.push([name, 'errors', JSON.stringify(o.errors)]); await o.close().catch(() => 0);
}
writeFileSync(`${import.meta.dirname}/log.json`, JSON.stringify(log, null, 0)); await browser.close(); console.log(log.map((l) => l.join(' ')).join('\n')); process.exit(0);
