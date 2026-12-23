// Lose and restore the world canvas's WebGL2 context in a live session; the 2D twin must
// paint the world into the HUD canvas meanwhile, and WebGL2 must resume without a reload.
import { writeFileSync } from 'node:fs';
import process from 'node:process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(`${H}session.mjs`);
const { sleep } = await import(`${H}util.mjs`);
const [profile = 'desktop', outDir = '.'] = process.argv.slice(2);
const session = new Session({ baseUrl: 'http://127.0.0.1:4310/', observerProfile: profile, observerKit: 'scout', pilots: 2, outDir: null, sound: false, music: false });
const result = { profile, steps: [] };
const probe = () => {
  const world = document.querySelector('#worldCanvas');
  const hud = document.querySelector('#gameCanvas');
  const copy = document.createElement('canvas');
  copy.width = hud.width;
  copy.height = hud.height;
  const c = copy.getContext('2d');
  c.drawImage(hud, 0, 0);
  const data = c.getImageData(0, 0, copy.width, copy.height).data;
  // Share of HUD pixels that are opaque: near 0 while WebGL2 draws the world below, near 1
  // while the 2D twin paints the world into the HUD canvas.
  let opaque = 0;
  let n = 0;
  for (let i = 3; i < data.length; i += 4 * 97) {
    n++;
    if (data[i] > 250) opaque++;
  }
  const gl = world.getContext('webgl2');
  const ship = window.gameController?.playerManager?.getLocalShip?.() ?? null;
  return {
    worldCanvas: { width: world.width, height: world.height, display: getComputedStyle(world).visibility + '/' + getComputedStyle(world).display },
    contextLost: gl ? gl.isContextLost() : 'no-gl',
    hudOpaqueShare: Number((opaque / n).toFixed(3)),
    navigations: performance.getEntriesByType('navigation').length,
    timeOrigin: performance.timeOrigin,
    ship: ship ? { x: Math.round(ship.position.x), y: Math.round(ship.position.y) } : null,
  };
};
try {
  await session.open();
  await session.joinAll();
  const page = session.observer.page;
  await sleep(3000);
  result.steps.push({ step: 'before', ...(await page.evaluate(probe)) });
  await page.screenshot({ path: `${outDir}/${profile}-1-before.png` });
  await page.evaluate(() => {
    window.__lose = document.querySelector('#worldCanvas').getContext('webgl2').getExtension('WEBGL_lose_context');
    window.__lose.loseContext();
  });
  await sleep(1500);
  result.steps.push({ step: 'lost', ...(await page.evaluate(probe)) });
  await page.screenshot({ path: `${outDir}/${profile}-2-lost.png` });
  await page.evaluate(() => window.__lose.restoreContext());
  await sleep(2500);
  result.steps.push({ step: 'restored', ...(await page.evaluate(probe)) });
  await page.screenshot({ path: `${outDir}/${profile}-3-restored.png` });
} catch (error) {
  result.error = error.stack ?? String(error);
} finally {
  const closed = await session.close();
  result.pageErrors = closed.errors;
}
writeFileSync(`${outDir}/${profile}-context-loss.json`, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 1));
