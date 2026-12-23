// states.mjs PROFILE OUT : one downed pilot, then a dropped connection, as stills.
import { mkdirSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { PROFILES } = await import(H + 'browser.mjs');
const { Session } = await import(H + 'session.mjs');
const { restartServer, stopStack } = await import(H + 'stack.mjs');
const { sleep } = await import(H + 'util.mjs');
const [which, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const phone = PROFILES.phone;
PROFILES.landscape = {
  ...phone,
  label: 'landscape',
  context: { ...phone.context, viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 }, deviceScaleFactor: 2 },
};
const PORT = 4480;
const stack = await restartServer(PORT);
const server = `http://127.0.0.1:${stack.serverPort}`;
const res = await fetch(`${server}/harness/scene`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ worker: false, spiders: false, hazard: { kind: 'meteors', endsInMs: 170_000 } }),
});
console.log('scene', res.status, await res.text());
const session = new Session({
  baseUrl: `http://127.0.0.1:${PORT}/`, observerUrl: `http://127.0.0.1:${PORT}/?performance=1&renderDpr=1`,
  observerProfile: which, observerKit: 'scout', pilots: 2, wingmanKits: ['hauler'], sound: false, outDir: null,
});
const shot = async (name) => { await session.observer.page.screenshot({ path: `${out}/${which}-${name}.png` }); console.log(name); };
try {
  await session.open();
  await session.joinAll({ startWingmen: false });
  // Open ground beside Town Square's intake prompt first, then out in the storm.
  await session.stage({ observer: { x: 1800, y: -500 }, wingmen: [{ x: 2150, y: -420 }], rocks: [], joinProtection: false }, server);
  await session.wingmen[0].brake(true);
  await shot('rest');
  const { observer } = session;
  const mate = session.wingmen[0];
  const mateDown = () => mate.page.evaluate(() => !!document.querySelector('.rescue-panel'));
  await observer.brake(false);
  const reviveBy = Date.now() + 60_000;
  let turn = 0;
  while (Date.now() < reviveBy && !(await mateDown())) {
    const state = await observer.state();
    turn += 0.35;
    await observer.steerToward(state, { x: 1800 + Math.cos(turn) * 260, y: -500 + Math.sin(turn) * 260 });
    await sleep(150);
  }
  const wreck = (await mate.state()).ship;
  const placed = await fetch(`${server}/harness/stage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pilots: { [observer.name]: { x: wreck.x - 70, y: wreck.y + 20 } }, rocks: [] }) });
  console.log('beside', placed.status);
  await observer.brake(true);
  await sleep(700);
  await shot('revive');
  const key = observer.page.locator('[data-revive]');
  await key.dispatchEvent('pointerdown', { pointerId: 9, button: 0, bubbles: true }).catch((e) => console.log(String(e).slice(0, 90)));
  await sleep(1300);
  await shot('reviving');
  await sleep(2200);
  await shot('revived');
  const end = Date.now() + 90_000;
  const pageText = () => session.observer.page.evaluate(() => ({
    downed: !!document.querySelector('.rescue-panel'), incoming: document.querySelector('#incoming-readout')?.textContent }));
  let warned = 0;
  while (Date.now() < end) {
    const t = await pageText();
    if (t.incoming && warned < 3) { warned++; await shot(`incoming-${warned}`); }
    if (t.downed) { break; }
    await sleep(200);
  }
  await sleep(600);
  await shot('downed');
  await session.stage({ observer: { x: 90, y: 0 }, wingmen: [{ x: 250, y: 90 }], rocks: [] }, server).catch((e) => console.log(String(e)));
  await session.observer.page.locator('.rescue-panel button').click({ timeout: 5000 }).catch((e) => console.log(String(e).slice(0, 100)));
  await sleep(3500);
  await shot('town');
  await stopStack(PORT);
  await sleep(1500);
  await shot('reconnecting');
} finally {
  await session.browser?.close();
}
