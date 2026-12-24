// Plays the HUD loop with three pilots: node play.mjs <profile[,profile]> <scenario[,scenario]> <out>
import process from 'node:process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { scenarios, layoutFor } = await import(`${H}/scenarios.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { sleep } = await import(`${H}/util.mjs`);
const shots = async (ctx, name, times) => {
  const t0 = Date.now();
  for (const t of times) {
    await sleep(Math.max(0, t - (Date.now() - t0)));
    await ctx.capture(`${name}-${t}`);
  }
};
actions.useScan = async (ctx, s) => { await ctx.observer.tool(); await shots(ctx, s.name ?? 'scan', [250, 1200, 3000]); };
actions.lock = async (ctx) => { await ctx.observer.toggleContourLock(); await shots(ctx, 'lock', [200, 1000]); };
actions.hangarPeek = async (ctx) => {
  const o = ctx.observer;
  if (o.touch) {
    await o.releaseAll();
    await o.tapElement(o.page.getByRole('button', { name: /hangar/i }).first());
  } else await o.page.keyboard.press('KeyH');
  await shots(ctx, 'hangar', [500, 1800]);
  await o.page.keyboard.press('Escape');
  await sleep(800);
  await ctx.capture('hangar-closed');
};
actions.restage = async (ctx, s) => {
  ctx.session.setWingmen({ mode: 'idle', fire: false });
  await sleep(300);
  const { PROFILES } = await import(H + '/browser.mjs');
  const profile = PROFILES[ctx.session.options.observerProfile];
  ctx.stage = await ctx.session.stage(s.scene(layoutFor(profile, TOWN), profile), ctx.session.serverOrigin);
  await sleep(500);
};
const crewAt = (t, x, lane) => [t.at(x - 60, lane), t.at(x - 60, -lane)];
const haulBack = (t, p) => ({
  observer: t.at(-620), wingmen: crewAt(t, -620, p.followDistance), cargo: 300,
  rocks: [{ name: 'cargo', material: 'crystal', ore: 'crystal', size: 34, surveyedBy: ['Orion', 'Lyra'], at: t.at(-620 - 192) }],
});
const crashRow = (t, p) => ({
  observer: t.at(900), wingmen: crewAt(t, 900, p.followDistance), cargo: 300,
  rocks: [{ name: 'wall', material: 'metal', size: 50, health: 100000, at: t.at(1330) }, { name: 'wall2', material: 'metal', size: 50, health: 100000, at: t.at(500, 0) }],
});
const TOWN = { x: 0, y: 0 };
scenarios.fullloop = {
  description: 'Mine, tow, deliver, cruise and crash with two wingmen.',
  observerKit: 'hauler', wingmanKits: ['scout', 'hauler'],
  stage: (layout) => {
    const town = layoutFor(layout.profile, TOWN);
    const lane = layout.profile.followDistance;
    const a = (x, y = 0) => town.at(x - 620, y);
    const side = layout.profile.touch ? 150 : 260;
    return {
      observer: a(0), wingmen: [a(-60, lane), a(-60, -lane)],
      rocks: [
        { name: 'cargo', material: 'crystal', ore: 'crystal', size: 34, surveyedBy: ['Orion', 'Lyra'], at: a(-192) },
        { name: 'ore', material: 'metal', size: 34, health: 160, at: a(210, side) },
        { name: 'wall', material: 'metal', size: 50, health: 100000, at: a(1250, 0) },
      ],
    };
  },
  steps: [
    { action: 'wingmen', mode: 'idle' },
    { action: 'waitVulnerable' },
    { action: 'mine', rock: 'ore', captures: { approach: 'mine-0', hit: 'mine-hit', break: 'mine-break', after: 'mine-after' } },
    { action: 'restage', scene: haulBack },
    { action: 'tow', rock: 'cargo', dragMs: 0, captures: { aim: 'aim', attach: 'attach' } },
    { action: 'wingmen', mode: 'follow', fire: false },
    { action: 'deliver', furnace: TOWN, captures: { approach: 'approach', delivered: 'delivered', after: 'after' } },
    { action: 'capture', name: 'landed', delayMs: 900 },
    { action: 'wait', ms: 1500 },
    { action: 'restage', scene: crashRow },
    { action: 'waitVulnerable' },
    { action: 'wingmen', mode: 'follow', fire: false },
    { action: 'ram', rock: 'wall', captures: { impact: 'crash', after: 'crash-after' } },
    { action: 'wait', ms: 900 },
    { action: 'ram', rock: 'wall2', captures: { impact: 'crash2', after: 'crash2-after' } },
    { action: 'wait', ms: 1500 },
  ],
};
scenarios.freeplay = {
  description: 'Unstaged field: scan, lock, mining cruise, split crew, hangar and map.',
  observerKit: 'scout', wingmanKits: ['hauler', 'scout'],
  steps: [
    { action: 'wingmen', mode: 'follow', fire: true },
    { action: 'cruise', ms: 5000, radius: 420, fire: true, captures: [{ atMs: 2500, name: 'cruise-1' }, { atMs: 4600, name: 'cruise-2' }] },
    { action: 'useScan' },
    { action: 'lock' },
    { action: 'cruise', ms: 7000, radius: 420, fire: true, captures: [{ atMs: 2000, name: 'mine-1' }, { atMs: 4500, name: 'mine-2' }, { atMs: 6600, name: 'mine-3' }] },
    { action: 'wingmen', mode: 'follow', fire: false, spread: [9, 1] },
    { action: 'cruise', ms: 7000, radius: 420, captures: [{ atMs: 4000, name: 'split-1' }, { atMs: 6800, name: 'split-2' }] },
    { action: 'hangarPeek' },
    { action: 'universeMap', capture: 'map' },
  ],
};
const [profiles, names, out] = process.argv.slice(2);
process.argv = [process.argv[0], `${H}/capture.mjs`, '--client-port', '4480', '--out', out, '--profiles', profiles, '--scenarios', names, '--max-clip-s', '45'];
await import(`${H}/capture.mjs`);
