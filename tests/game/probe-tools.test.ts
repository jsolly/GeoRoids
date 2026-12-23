// @ts-nocheck
import { mkdirSync, writeFileSync } from 'node:fs';
import { delayGameSockets, Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame } from './game.helpers';

const [, kit, ms, device, jitter, only] = (process.env.REMOTE_CASE ?? 'tools-hauler-80-desk-0').split('-');
const ONE_WAY = Number(ms);
const RT = Math.ceil((2 * (ONE_WAY + Number(jitter ?? 0)) * 60) / 1000) + 4;
const OUT = `results/${process.env.REMOTE_CASE}`;
mkdirSync('results', { recursive: true });

test('tools', async ({ game, browser }) => {
  const phone = device === 'phone';
  const pilot = await openGame(browser, game, phone ? 'phone' : 'half-desktop', 34);
  const { page } = pilot;
  const { keyboard } = page;
  const frames = new Frames([page], game);
  await frames.act(() => joinAs(page, 'Ada', kit === 'hauler' ? 'hauler' : undefined));
  const id = await pilot.seen.pilotId();
  const tools = kit === 'hauler' ? ['tow_cable', 'resource_tap', 'boost_coupling'] : ['mineral_scan', 'survey_probe'];
  game.salvage(id, ...tools.slice(1));
  await frames.act(() => keyboard.down('KeyS'));
  const BERTH = { x: -60, y: -40 };
  const NEAR = { x: 100, y: -40 };
  game.place(id, BERTH);
  game.leaveBouldersAt(NEAR);
  await delayGameSockets(page, ONE_WAY);
  await frames.play(RT + 10);
  const srv = () => {
    const p = game.engine.getPlayer(id);
    return { cd: p.abilityCooldownFrames, t: p.harpoonTargetId ?? null, fl: p.utilityFlight?.phase ?? null, u: p.haulerUtility ?? p.scoutUtility };
  };
  const read = () =>
    page.evaluate(() => {
      const s = globalThis.__pilot.ship;
      const m = globalThis.__hud.meter;
      const b = document.querySelector('#touch-ability');
      const c = document.querySelector('#equipment-chip');
      return {
        m: m.tool, mc: m.left, tow: m.tow, cd: s.abilityCooldownFrames, t: s.harpoonTargetId ?? null, fl: s.utilityFlight?.phase ?? null,
        w: b?.querySelector('.tool-name')?.textContent?.trim(), r: Number(b?.style.getPropertyValue('--action-energy')),
        c: c?.querySelector('.pad-label')?.textContent?.trim(), cr: c ? Number(c.style.getPropertyValue('--action-energy')) : null,
        act: s.abilityActiveFrames,
        q: (globalThis.__cues ?? []).splice(0).filter((c) => /tow|scan|probe|boost|tick/.test(c)).join(),
      };
    });
  const out = [];
  let steps = 0;
  const reset = async (tool, rock) => {
    const e = game.engine.getPlayer(id);
    // Finish what is held the way a pilot does: switch away and back.
    const n = tools.indexOf(tool);
    await frames.play(RT);
    await frames.act(() => keyboard.press(`Digit${((n + 1) % tools.length) + 1}`));
    await frames.play(RT);
    game.recharge(id);
    game.place(id, BERTH);
    game.leaveBouldersAt(...(rock ? [NEAR] : []));
    await frames.act(() => keyboard.press(`Digit${n + 1}`));
    await frames.play(RT + 8);
    game.recharge(id);
    await frames.play(RT + 8);
    void e;
  };
  /** script: [frame, action]; actions: E, 1..3, sky (rock gone), rock, rc (server recharge) */
  const run = async (name, tool, rock, script, total) => {
    await reset(tool, rock);
    const start = { ...(await read()), s: srv() };
    const trace = [];
    const queue = [...script];
    for (let f = 0; f <= total; f++) {
      while (queue.length && queue[0][0] === f) {
        const [, a] = queue.shift();
        if (a === 'E') await frames.act(() => keyboard.press('KeyE'));
        else if (a === 'EE') await frames.act(async () => { await keyboard.press('KeyE'); await keyboard.press('KeyE'); });
        else if (a === 'sky') game.leaveBouldersAt();
        else if (a === 'rock') game.leaveBouldersAt(NEAR);
        else if (a === 'rc') game.recharge(id);
        else if (a === 'chip') await frames.act(() => page.locator('#equipment-chip').tap());
        else if (a === 'wheel') await frames.act(async () => { await page.mouse.move(320, 250); await page.mouse.wheel(0, 120); });
        else await frames.act(() => keyboard.press(`Digit${a}`));
      }
      if (jitter && Number(jitter) > 0) await delayGameSockets(page, ONE_WAY + ((steps * 7919) % Number(jitter)));
      steps++;
      await frames.play(1);
      trace.push({ ...(await read()), s: srv() });
    }
    out.push({ name, tool, rock, script, start, trace });
    if (out.length % 12 === 0) writeFileSync(`${OUT}.json`, JSON.stringify({ case: process.env.REMOTE_CASE, RT, out, errors: pilot.errors }));
  };
  const H = 2 * RT + 40;
  for (const [n, tool] of tools.entries()) {
    if (only !== undefined && Number(only) !== n) continue;
    const other = ((n + 1) % tools.length) + 1;
    const own = n + 1;
    const rocks = tool === 'tow_cable' || kit === 'scout' ? [true, false] : [true, false];
    for (const rock of rocks) {
      await run('fire', tool, rock, [[0, 'E']], 200 + RT);
      await run('double-same', tool, rock, [[0, 'EE']], H);
      for (const k of [1, 2, 5, 9, 15]) await run(`double+${k}`, tool, rock, [[0, 'E'], [k, 'E']], H);
      await run('triple', tool, rock, [[0, 'E'], [4, 'E'], [8, 'E']], H + 160);
      await run('mash', tool, rock, Array.from({ length: 40 }, (_, i) => [i * 6, 'E']), 260);
    }
    await run('refused', tool, true, [[0, 'E'], [0, 'sky']], H);
    await run('refused-again', tool, true, [[0, 'E'], [0, 'sky'], [5, 'E'], [RT + 12, 'rock'], [RT + 20, 'E']], H + RT + 60);
    await run('refused-inflight', tool, true, [[0, 'sky'], [0, 'E'], [1, 'rock'], [6, 'E']], H);
    for (const k of [0, 1, 3, 6, 12]) {
      await run(`switch-fire+${k}`, tool, true, [[0, String(other)], [k, 'E']], H);
      await run(`fire-switch+${k}`, tool, true, [[0, 'E'], [k, String(other)], [k + 3, 'E']], H);
      await run(`switch-back-fire+${k}`, tool, true, [[0, String(other)], [2, String(own)], [2 + k, 'E']], H);
    }
    if (kit === 'hauler') {
      const T = 60 + RT; // held, then recharged
      const hold = [[0, 'E'], [T - RT - 6, 'rc']];
      for (const k of [0, 1, 3, 6, 12, 24]) {
        await run(`release-fire+${k}`, tool, true, [...hold, [T, 'E'], [T + k, 'E']], T + H);
        if (k > 0 && k < 13) await run(`release-fire-release+${k}`, tool, true, [...hold, [T, 'E'], [T + k, 'E'], [T + 2 * k, 'E']], T + H);
        if (k > 0 && k < 13) await run(`release-switch-fire+${k}`, tool, true, [...hold, [T, 'E'], [T + k, String(other)], [T + 2 * k, 'E']], T + H);
        await run(`hold-switch-fire+${k}`, tool, true, [...hold, [T, String(other)], [T + k, 'E']], T + H);
      }
      await run('release-fire-nothing', tool, true, [...hold, [T, 'E'], [T, 'sky'], [T + 5, 'E']], T + H);
      await run('release-cooling-fire', tool, true, [[0, 'E'], [RT + 10, 'E'], [RT + 14, 'E'], [RT + 30, 'E']], H + 160);
      await run('lost-then-release', tool, true, [...hold, [T, 'sky'], [T, 'E'], [T + 5, 'E']], T + H);
      await run('fire-recall-fire', tool, false, [[0, 'E'], [6, 'E'], [12, 'E']], H + 160);
      await run('fire-recall-rc-fire', tool, false, [[0, 'E'], [RT + 2, 'E'], [RT + 3, 'rc'], [2 * RT + 6, 'E'], [2 * RT + 20, 'E']], H + 160);
    }
  }
  if (only !== undefined && only !== '0') {
    // the wheel and chip runs go with the first tool
  } else if (phone) {
    for (const k of [0, 3, 8]) await run(`chip-fire+${k}`, tools[0], true, [[0, 'chip'], [k, 'E']], H);
    if (kit === 'hauler') await run('hold-chip', tools[0], true, [[0, 'E'], [RT + 30, 'chip'], [RT + 33, 'E']], H + 60);
  } else {
    for (const k of [0, 3, 8]) await run(`wheel-fire+${k}`, tools[0], true, [[0, 'wheel'], [k, 'E']], H);
  }
  writeFileSync(`${OUT}.json`, JSON.stringify({ case: process.env.REMOTE_CASE, RT, done: true, out, errors: pilot.errors }));
  await pilot.context.close();
}, 40 * 60_000);
