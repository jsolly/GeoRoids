import { mkdirSync, writeFileSync } from 'node:fs';
import { Frames, lagGameSockets, sentOnGameSockets, type Device } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { joinAs, openGame } from './game.helpers';

const [kit, lagName] = (process.env['REMOTE_CASE'] ?? 'hauler-200').split('-') as ['hauler' | 'scout', string];
const LAGS: Record<string, [number, number]> = { '0': [0, 0], '80': [80, 0], '200': [200, 0], j120: [0, 120], j80: [80, 120] };
const [ms, jitter] = LAGS[lagName] ?? [0, 0];
const RT = Math.ceil(((ms + jitter) * 2) / 16.67) + 6;
const AT = { x: 700, y: 300 };
const RING = Array.from({ length: 12 }, (_, i) => ({
  x: AT.x + 180 * Math.cos((i * Math.PI) / 6), y: AT.y + 180 * Math.sin((i * Math.PI) / 6) }));
const TOOLS = kit === 'hauler'
  ? [['TOW CABLE', 'Digit1'], ['RESOURCE TAP', 'Digit2'], ['ARM ASTEROID BOOST', 'Digit3']]
  : [['MINERAL SCAN', 'Digit1'], ['SURVEY PROBE', 'Digit2']];

for (const device of ('half-desktop,phone').split(',') as Device[]) {
  test.concurrent(`${kit} ${lagName} ${device}`, { timeout: 2_300_000 }, async ({ game, browser }) => {
    const pilot = await openGame(browser, game, device, device === 'phone' ? 52 : 51);
    const { page } = pilot;
    const phone = device === 'phone';
    await page.evaluate(() => {
      const w = globalThis as unknown as { __t: string[] };
      w.__t = [];
      for (const C of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) {
        const f = C.prototype.fillText;
        C.prototype.fillText = function (this: never, ...a: never[]) {
          w.__t.push(String(a[0]));
          return (f as unknown as (...x: never[]) => void).apply(this, a);
        } as never;
      }
    });
    const frames = new Frames([page], game);
    const out: Record<string, unknown[]> = {};
    let id = '';
    const read = () => page.evaluate(() => {
      const w = globalThis as unknown as { __t: string[] };
      const t = w.__t; w.__t = [];
      const b = document.querySelector('#touch-ability') as HTMLElement;
      const chip = document.querySelector('#equipment-chip') as HTMLElement | null;
      return {
        n: b.querySelector('.tool-name')?.textContent?.trim() ?? '',
        e: Number(b.style.getPropertyValue('--action-energy')),
        c: chip ? Number(chip.style.getPropertyValue('--action-energy')) : null,
        cl: chip?.querySelector('.pad-label')?.textContent?.trim() ?? null,
        t: t.filter((x) => /READY|ACTIVE|%$|TOW|TAP|BOOST|SCAN|PROBE|→/.test(x)),
      };
    });
    let tapAt = { x: 195, y: 422 };
    const uses = async () => (await sentOnGameSockets(page)).filter((m) => m.includes('useAbility')).length;
    const use = () => (phone ? page.touchscreen.tap(tapAt.x, tapAt.y) : page.keyboard.press('KeyE'));
    const pick = async (key: string) => {
      await page.keyboard.press(key);
    };
    const swap = async () => {
      if (phone) { const b = await page.locator('#equipment-chip').boundingBox();
        if (b) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      } else { await page.mouse.wheel(0, 120); }
    };
    const rec = async (name: string, count: number, at: Record<number, () => Promise<unknown>> = {}) => {
      const log = (out[name] ??= []);
      for (let f = 0; f < count; f++) {
        if (at[f]) { await frames.act(at[f] as () => Promise<unknown>); log.push({ mark: f }); }
        await frames.play(1);
        log.push({ ...(await read()), s: game.peek(id) });
      }
    };
    const last = (name: string) => out[name]?.at(-1) as { n: string; e: number; t: string[]; s: Record<string, unknown> };
    const untilSeen = async (name: string, ok: (r: ReturnType<typeof last>) => boolean, max: number) => {
      for (let f = 0; f < max; f++) { await rec(name, 1); if (ok(last(name))) return true; }
      (out[name] ??= []).push({ mark: 'NEVER' });
      return false;
    };
    /** Everything back to rest: rocks out, nothing attached, tool chosen, timers clear. */
    const reset = async (tool: number, rocks = true) => {
      game.boulders(40, []);
      const [name, key] = TOOLS[tool] as [string, string];
      const other = TOOLS[(tool + 1) % TOOLS.length] as [string, string];
      await frames.play(RT);
      await frames.act(() => pick(other[1]));
      await frames.act(() => pick(key));
      await frames.play(RT);
      game.place(id, AT);
      game.recharge(id);
      if (rocks) game.boulders(46, RING);
      await frames.play(RT + 10);
      const r = await read();
      if (r.n !== name || r.e !== 1) out[`RESET? ${name} ${Object.keys(out).length}`] = [r, game.peek(id)];
    };
    const save = () => {
      mkdirSync('results', { recursive: true });
      writeFileSync(`results/${device}.json`, JSON.stringify({ kit, ms, jitter, device, out, errors: [...new Set(pilot.errors)] }));
    };
    try {
      await frames.act(() => joinAs(page, 'Ada', ...(kit === 'hauler' ? (['hauler'] as const) : [])));
      id = await pilot.seen.pilotId();
      game.salvage(id, ...((kit === 'hauler' ? ['resource_tap', 'boost_coupling'] : ['survey_probe']) as never[]));
      await frames.act(() => page.keyboard.down('KeyS'));
      game.place(id, AT);
      game.boulders(40, []);
      await lagGameSockets(page, ms, jitter);
      if (!phone) await page.mouse.move(620, 360);
      await frames.play(RT + 60);
      if (phone) {
        const n = await uses();
        for (const dy of [0, -25, 25, -50, 50, -75, 75, -100, 100]) {
          tapAt = { x: 195, y: 422 + dy };
          await frames.act(use);
          await frames.play(RT + 2);
          if ((await uses()) > n) break;
        }
        out['tapAt'] = [tapAt];
        await frames.play(120);
      }
      for (let t = 0; t < TOOLS.length; t++) {
        const [name] = TOOLS[t] as [string, string];
        const k = (c: string) => `${name} | ${c}`;
        const full = name === 'MINERAL SCAN' ? 130 + RT : 195 + 2 * RT;
        await reset(t);
        await rec(k('stay, then again at READY'), full, { 0: use });
        if (name !== 'MINERAL SCAN') {
          if (kit === 'hauler') { // let the cargo go first
            await rec(k('release when ready'), 2 * RT + 12, { 0: use });
          }
          await rec(k('again when ready'), 2 * RT + 40, { 0: use });
        }
        // Mashing the tool: every press must leave the page agreeing with the server in the end.
        await reset(t);
        for (const every of [5, 17]) {
          const at: Record<number, () => Promise<unknown>> = {};
          for (let f = 0; f < 330; f += every) at[f] = use;
          await rec(k(`mash every ${every}`), 330, at);
          await rec(k(`mash every ${every}`), RT + 40);
        }
        if (name === 'SURVEY PROBE') {
          await reset(t);
          await frames.act(use);
          for (let i = 0; i < 3; i++) {
            await rec(k('again the frame READY shows'), 10);
            await untilSeen(k('again the frame READY shows'), (r) => r.t.includes('READY'), 260);
            await rec(k('again the frame READY shows'), 1, { 0: use });
          }
          await rec(k('again the frame READY shows'), RT + 30);
        }
        await reset(t);
        await rec(k('switch at once'), 2 * RT + 40, { 0: async () => { await use(); await swap(); } });
        await reset(t);
        await rec(k('switch 3 later'), 2 * RT + 40, { 0: use, 3: swap });
        await reset(t);
        await rec(k('switch and back'), 2 * RT + 40, { 0: use, 3: swap, 6: () => pick(TOOLS[t]?.[1] as string) });
        await reset(t);
        game.refuseNext();
        await rec(k('refused'), RT + 40, { 0: use });
        await rec(k('refused, then again'), RT + 40, { 0: use });
        await reset(t);
        await rec(k('press while cooling'), 2 * RT + 50, { 0: use, 2: use, 12: use });
        if (kit === 'hauler') {
          await reset(t, name !== 'TOW CABLE');
          await rec(k('no rock/miss'), RT + 60, { 0: use });
          await reset(t);
          await frames.act(use);
          await untilSeen(k('recall or release as soon as offered'), (r) => /RECALL|RELEASE|IGNITE/.test(r.n), RT + 20);
          await rec(k('recall or release as soon as offered'), 2 * RT + 40, { 0: use });
          // Hold the cargo past its recharge, then let go and grab again.
          for (const gap of [6, 20]) {
            await reset(t);
            await frames.act(use);
            await frames.play(RT + 20);
            game.recharge(id);
            await rec(k(`release, fire ${gap} later`), RT + 8, {});
            await rec(k(`release, fire ${gap} later`), 2 * RT + 40, { 0: use, [gap]: use });
          }
          await reset(t);
          await frames.act(use);
          await frames.play(RT + 20);
          await rec(k('switch with cargo'), 2 * RT + 40, { 0: swap });
        } else {
          await reset(t);
          await rec(k('fire 40 before other tool ready'), 2 * RT + 40, { 0: use, 1: swap, 8: use });
        }
        save();
      }
    } finally {
      save();
      await pilot.context.close();
    }
  });
}
