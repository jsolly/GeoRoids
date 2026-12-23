// Scratch: the unchanged fly-turns scene, live, with every frame of Lyra's page logged.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const H = process.env.HARNESS_DIR;
const from = (name) => import(pathToFileURL(join(H, `${name}.mjs`)).href);
const { Session } = await from('session');
const { restartServer } = await from('stack');
const { scenarios, layoutFor, STAGE_ORIGIN } = await from('scenarios');
const { PROFILES } = await from('browser');
const port = Number(process.env.HARNESS_CLIENT_PORT);
const runs = [];
for (const profile of ['desktop', 'desktop', 'desktop', 'phone']) {
  const stack = await restartServer(port);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', body: '{"worker":false,"spiders":false}' });
  const session = new Session({ baseUrl: `http://127.0.0.1:${port}/`, observerProfile: profile, observerKit: 'scout', wingmanKits: ['hauler', 'scout'], pilots: 3, outDir: null, sound: false });
  const run = { profile };
  try {
    await session.open();
    await session.joinAll({ startWingmen: false });
    const lyra = session.wingmen[1];
    await lyra.page.evaluate(() => {
      window.__track = [];
      const look = () => {
        const ship = window.gameController?.getCurrPlayer?.()?.ship;
        if (ship) {
          const rocks = window.gameController.getCurrRoidBelt().getRoids();
          let near = null;
          for (const r of rocks) {
            const gap = Math.hypot(r.position.x - ship.position.x, r.position.y - ship.position.y) - r.r - ship.r;
            if (!near || gap < near.gap) near = { id: r.id, gap };
          }
          window.__track.push([Math.round(performance.now()), +ship.position.x.toFixed(2), +ship.position.y.toFixed(2), ship.spawnProtectionTimer ?? 0, ship.blinkCount ?? 0, near?.id, near && +near.gap.toFixed(2)]);
        }
        requestAnimationFrame(look);
      };
      look();
    });
    const scene = scenarios['fly-turns'].stage(layoutFor(PROFILES[profile], STAGE_ORIGIN));
    try { await session.stage(scene, origin); run.staged = 'passed'; } catch (e) { run.staged = e.message; }
    await new Promise((r) => setTimeout(r, 5000));
    run.track = await lyra.page.evaluate(() => window.__track);
  } catch (e) { run.error = e.stack; }
  await session.close();
  runs.push(run);
  const spot = profile === 'phone' ? [1925, -460] : [1760, -670];
  const at = (run.track ?? []).findIndex((t) => Math.hypot(t[1] - spot[0], t[2] - spot[1]) < 6);
  console.log(profile, run.staged ?? run.error, 'first frames at the spot:');
  for (const t of (run.track ?? []).slice(Math.max(0, at - 1), at + 16)) console.log(' ', JSON.stringify(t));
  console.log('  last', JSON.stringify(run.track?.at(-1)));
}
mkdirSync('sout', { recursive: true });
writeFileSync('sout/repro.json', JSON.stringify(runs));
