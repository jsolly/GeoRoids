import { mkdirSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
mkdirSync('out', { recursive: true });
const { browser } = await launchBrowser();
const open = async (label) => {
  const c = await browser.newContext(PROFILES[label].context);
  const p = await c.newPage();
  p.on('pageerror', (e) => console.log(label, 'ERROR', e.message));
  await p.goto('http://127.0.0.1:4500/');
  await p.locator('#open-hangar').click();
  await p.waitForFunction(() => document.querySelector('[data-hangar]')?.dataset.backend);
  const still = () => p.waitForFunction(() => document.querySelector('.hangar-stage')?.dataset.motion === 'still', null, { timeout: 60000 });
  const shot = async (n) => { await still(); await p.waitForTimeout(1100); await still(); await p.screenshot({ path: `out/${label}-${n}.png` }); };
  return { c, p, shot };
};
{ // phone: where taps on the ship land, before and after a pinch
  const { c, p, shot } = await open('phone');
  await shot('whole');
  const box = await p.locator('.hangar-stage').boundingBox();
  console.log('stage box', JSON.stringify(box));
  const cdp = await c.newCDPSession(p);
  const probe = async (name) => {
    const rows = [];
    for (let y = 0.1; y < 0.95; y += 0.08) {
      let row = `${(box.y + box.height * y).toFixed(0).padStart(4)} `;
      for (let x = 0.08; x < 1; x += 0.12) {
        const at = { x: box.x + box.width * x, y: box.y + box.height * y };
        const top = await p.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.hangar-stage'), at);
        if (!top) { row += '   covered'; continue; }
        await p.touchscreen.tap(at.x, at.y);
        await p.waitForTimeout(150);
        const got = await p.locator('[data-hangar]').getAttribute('data-selected');
        row += (got || '-').padStart(10);
        if (got) { await p.touchscreen.tap(box.x + 6, box.y + 60); await p.waitForTimeout(100);
          const act = p.locator('[data-hangar-action="assemble"]'); if (await act.count()) { await act.click(); await p.waitForTimeout(1500); } }
      }
      rows.push(row);
    }
    console.log(name + '\n' + rows.join('\n'));
  };
  await probe('before a pinch');
  const m = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const pt = (id, dx) => ({ x: m.x + dx, y: m.y, id, radiusX: 6, radiusY: 6, force: 1 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(1, -90)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(1, -90), pt(2, 90)] });
  for (const r of [70, 50, 40, 30]) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(1, -r), pt(2, r)] }); await p.waitForTimeout(100); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [pt(1, -30)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [pt(2, 30)] });
  await probe('after a pinch');
  await c.close();
}
for (const label of ['desktop', 'phone']) {
  const { c, p, shot } = await open(label);
  const hit = (q) => p.locator(q).click();
  if (label === 'phone') { await hit('[data-hangar-slot="engine"]'); await p.locator('[data-hangar-card="engine-torch"] .module-look').click(); await shot('scout-engine-torch'); await p.locator('[data-hangar-action="assemble"]').click(); }
  await hit('[data-hangar-tab="satellites"]'); await p.waitForTimeout(500); await shot('satellites');
  await hit('[data-hangar-tab="ship"]');
  await p.getByRole('button', { name: 'Hauler', exact: true }).click(); await p.waitForTimeout(500); await shot('hauler');
  await hit('[data-hangar-slot="hull"]'); await shot('hauler-hull');
  await p.locator('[data-hangar-card="frame-bastion"] .module-look').click(); await shot('hauler-bastion');
  await c.close();
}
await browser.close();
