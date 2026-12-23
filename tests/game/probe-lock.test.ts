// @ts-nocheck
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect } from 'vitest';
import { delayGameSockets, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame } from './game.helpers';

const [, kit, ms, kind, part] = (process.env.REMOTE_CASE ?? 'lock-scout-0-rest-0').split('-');
const ONE_WAY = Number(ms);
const RT = Math.ceil((2 * ONE_WAY * 60) / 1000) + 4;
const OUT = `results/${process.env.REMOTE_CASE}`;
mkdirSync('results', { recursive: true });

test('lock', async ({ game, browser }) => {
  const pilot = await openGame(browser, game, 'phone', 8);
  const { page } = pilot;
  const { keyboard } = page;
  const frames = new Frames([page], game);
  const rows = [];
  const read = () =>
    page.evaluate(() => {
      const s = globalThis.__pilot.ship;
      const pad = document.querySelector('#touch-contour-lock');
      return {
        obs: s.contourLockObstacle(), locked: s.contourLock !== null,
        x: s.position.x, y: s.position.y, vx: s.velocity.x, vy: s.velocity.y,
        a: s.angle, knock: s.knockbackVelocityLimit, r: s.r, owns: s.serverOwnsMotion, tid: s.harpoonTargetId,
        title: pad?.getAttribute('title'), label: pad?.getAttribute('aria-label'), off: pad?.disabled,
      };
    });
  const id0 = async () => pilot.seen.pilotId();
  await frames.act(() => joinAs(page, 'Ada', kit === 'hauler' ? 'hauler' : undefined));
  const id = await id0();
  await frames.act(() => keyboard.press('KeyD'));
  await frames.play(3);
  await frames.act(() => keyboard.down('KeyS'));
  await frames.play(5);
  await delayGameSockets(page, ONE_WAY);
  await frames.play(RT);
  game.engine.updatePlayer(id, { spawnProtectionTimer: 0 });
  const srv = () => { const p = game.engine.getPlayer(id); return { l: p.contourLock != null, hp: p.health }; };
  const box = await page.locator('#touch-contour-lock').boundingBox();
  const tap = () => frames.act(() => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2));
  const heal = () => game.engine.updatePlayer(id, { health: game.engine.getPlayer(id).maxHealth ?? 100 });
  const unlock = async () => {
    if ((await read()).locked) { await frames.act(() => keyboard.press('ShiftLeft')); await frames.play(2); }
  };
  let forcedFrom = null;
  const force = async () => {
    forcedFrom = (await read()).obs;
    await page.evaluate(() => { globalThis.__pilot.ship.contourLockObstacle = () => null; });
    await frames.act(() => keyboard.press('ShiftLeft'));
    await page.evaluate(() => { delete globalThis.__pilot.ship.contourLockObstacle; });
  };
  const ride = async (rock) => {
    const start = await read();
    let len = 0;
    let end = null;
    let near = 1e9;
    let srvEnd = null;
    let jump = 0; let prev = start;
    for (let f = 1; f <= 42; f++) {
      await frames.play(1);
      const s = await read();
      near = Math.min(near, Math.hypot(s.x - rock.x, s.y - rock.y) - s.r - 40);
      jump = Math.max(jump, Math.hypot(s.x - prev.x, s.y - prev.y)); prev = s;
      if (s.locked && end === null) len = f;
      else if (end === null) end = { f, obs: s.obs, knock: s.knock };
      if (f > RT && !srv().l && srvEnd === null && s.locked) srvEnd = f;
    }
    return { locked0: start.locked, len, end, near, srvEnd, jump, moved: Math.hypot(prev.x - start.x, prev.y - start.y), last: { label: prev.label, locked: prev.locked, title: prev.title } };
  };
  const place = async (at, rocks, angle) => {
    await unlock();
    heal();
    game.place(id, at);
    game.leaveBouldersAt(...rocks);
    await frames.play(RT + 4);
    if (angle !== undefined) await page.evaluate((a) => { const s = globalThis.__pilot.ship; s.angle = a; s.angularVelocity = 0; }, angle);
    await frames.play(8);
  };
  // Spots with a contour in reach.
  const spots = [{ x: 795, y: 300 }];
  let seed = 7 + Number(part) * 31;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const want = kind === 'rest' ? 3 : 2;
  for (let i = 0; i < 40 && spots.length < want + (part === '0' ? 0 : 1); i++) {
    const at = { x: Math.round(700 + rnd() * 900), y: Math.round(-600 + rnd() * 1200) };
    await place(at, []);
    if ((await read()).obs === null) spots.push(at);
  }
  if (part !== '0') spots.shift();
  const flush = (done) => writeFileSync(`${OUT}.json`, JSON.stringify({ case: process.env.REMOTE_CASE, done, spots, rows, errors: pilot.errors }));
  if (kind === 'rest') {
    for (const spot of spots)
      for (const depth of [0.1, 1, 4])
        for (let d = 0; d < 24; d++) {
          const th = (d * 15 * Math.PI) / 180;
          const angle = ((d * 7) % 24) * (Math.PI / 12);
          const r = (await read()).r;
          const rock = { x: spot.x + Math.cos(th) * (r + 40 - depth), y: spot.y + Math.sin(th) * (r + 40 - depth) };
          await place(spot, [rock], angle);
          const flick = [];
          for (let i = 0; i < 6; i++) { flick.push(((await read()).obs ?? 'ok')[0]); await frames.play(1); }
          await frames.act(() => keyboard.up('KeyS'));
          const before = await read();
          const base = { spot, depth, d, obs: before.obs, title: before.title, off: before.off, flick: flick.join(''), gap: Math.hypot(before.x - rock.x, before.y - rock.y) - r - 40 };
          if (before.off && before.obs === null) await frames.act(() => keyboard.press('ShiftLeft'));
          else await tap();
          const real = await ride(rock);
          let forced = null;
          if (!real.locked0) {
            await frames.act(() => keyboard.down('KeyS'));
            await place(spot, [rock], angle);
            await frames.act(() => keyboard.up('KeyS'));
            await force();
            forced = { ...(await ride(rock)), from: forcedFrom };
          }
          rows.push({ ...base, real, forced });
          await frames.act(() => keyboard.down('KeyS'));
          flush(false);
        }
  } else {
    // Real bumps: fly into the rock, square and glancing, then lock on as soon as the pad lets it.
    for (const spot of spots)
      for (const off of [0, 22, -40])
        for (let d = 0; d < 24; d++)
          for (const mode of ['first', 'late', 'forced']) {
            const th = (d * 15 * Math.PI) / 180;
            const r = (await read()).r;
            const from = { x: spot.x - Math.cos(th) * 130 - Math.sin(th) * off, y: spot.y - Math.sin(th) * 130 + Math.cos(th) * off };
            const rock = { x: spot.x + Math.cos(th) * (r + 40), y: spot.y + Math.sin(th) * (r + 40) };
            await place(from, [rock], -th);
            await frames.act(() => keyboard.up('KeyS'));
            let hit = -1; let pressed = null; let sawRock = 0; let lies = 0;
            const trail = [];
            let wait = mode === 'late' ? 6 : 0;
            for (let f = 0; f < 110; f++) {
              await frames.play(1);
              const s = await read();
              if (hit < 0 && (s.knock > 0 && s.obs === 'not-free')) hit = f;
              if (hit >= 0) {
                trail.push(s.obs);
                if (s.obs === 'rock') sawRock++;
                if (mode === 'forced' ? s.obs === 'rock' : s.obs === null && wait-- <= 0) { pressed = { f: f - hit, title: s.title, off: s.off }; break; }
                if (f - hit > 60) break;
              }
              if (hit < 0 && f > 80) break;
            }
            let real = null;
            if (pressed) {
              if (mode === 'forced') await force();
              else await frames.act(() => keyboard.press('ShiftLeft'));
              const body = game.engine.asteroidManager.getAllAsteroids()[0];
              real = await ride(body ? body.position : rock);
            }
            rows.push({ spot, off, d, mode, hit, pressed, sawRock, trail: trail.map((t) => (t ?? 'ok')[0]).join(''), real });
            await frames.act(() => keyboard.down('KeyS'));
            flush(false);
            if (mode === 'first' && sawRock === 0 && hit < 0) break;
          }
  }
  flush(true);
  expect(pilot.errors).toEqual([]);
  await pilot.context.close();
}, 40 * 60_000);
