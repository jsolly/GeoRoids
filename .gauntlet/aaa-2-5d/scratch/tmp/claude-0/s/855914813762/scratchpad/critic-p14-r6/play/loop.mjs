// Plays one full loop with three pilots and saves pictures of every state.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { scenarios, layoutFor, STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { sleep } = await import(`${H}/util.mjs`);
const profile = process.argv[2];
const PORT = 4480;
const base = `http://127.0.0.1:${PORT}/?performance=1&renderDpr=2`;
const out = new URL(`./out-${profile}/`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const report = [];
const note = (...a) => { report.push(a); console.log(...a.map((x) => typeof x === 'string' ? x : JSON.stringify(x))); };

async function play(name, scenario, body) {
  const stack = await restartServer(PORT);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worker: false, spiders: false, ...(scenario?.hazard ? { hazard: scenario.hazard } : {}) }) });
  const session = new Session({ baseUrl: `http://127.0.0.1:${PORT}/`, observerUrl: base, observerProfile: profile,
    observerKit: scenario?.observerKit ?? 'scout', wingmanKits: ['hauler', 'scout'], pilots: 3, outDir: null, prefix: '', sound: true });
  let n = 0;
  const shot = async (label) => {
    const id = String(n++).padStart(2, '0');
    await session.observer.page.screenshot({ path: `${out}${name}-${id}-${label}.jpg`, type: 'jpeg', quality: 88 });
  };
  const ctx = { session, memo: {}, log: console.log, capture: shot, mark: (m) => session.mark(m) };
  try {
    await session.open();
    ctx.observer = session.observer;
    await session.joinAll({ startWingmen: !scenario });
    if (scenario) {
      ctx.stage = await session.stage(scenario.stage(layoutFor(PROFILES[profile], STAGE_ORIGIN)), origin);
      session.startWingmen();
    }
    const burst = async (label, ms, every = 450) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { const t = Date.now(); await shot(label); await sleep(Math.max(0, every - (Date.now() - t))); }
    };
    const step = async (s) => note(name, s.action, (await actions[s.action](ctx, s)) ?? {});
    await body({ session, ctx, pilot: session.observer, shot, burst, step });
  } catch (e) { note(name, 'ERR', String(e.stack ?? e).slice(0, 600)); await shot('err').catch(() => {}); }
  const c = await session.close();
  note(name, 'page errors', c.errors);
}
const fire = async (p, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await p.state();
    if (s?.ship) { const r = s.rocks[0]; if (r) await p.fire(s, r); }
    await sleep(260);
  }
};

await play('field', null, async ({ session, pilot, shot, burst, step, ctx }) => {
  await burst('spawn', 2500);
  note('controls', await pilot.page.evaluate(() => [...document.querySelectorAll('button,[role=button]')].map((b) => {
    const r = b.getBoundingClientRect(); return { t: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 40), id: b.id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  }).filter((b) => b.w > 0)));
  session.setWingmen({ mode: 'follow', fire: true });
  await Promise.all([step({ action: 'cruise', ms: 12000, radius: 420, fire: true }), burst('cruise', 12000, 900)]);
  await pilot.brake(true);
  await Promise.all([fire(pilot, 6000), burst('mine', 6000, 500)]);
  await pilot.tool(); await burst('scan', 3500, 500);
  await pilot.brake(false);
  await pilot.toggleContourLock(); await burst('lock', 2500, 500);
  await pilot.toggleContourLock();
  session.setWingmen({ mode: 'follow', fire: false, spread: [9, 1] });
  await Promise.all([step({ action: 'cruise', ms: 9000, radius: 420 }), burst('split', 9000, 1500)]);
  await step({ action: 'universeMap', capture: 'map' });
  await pilot.page.keyboard.press('Escape'); await sleep(700); await shot('mapclosed');
  if (profile === 'phone') {
    await pilot.page.setViewportSize({ width: 844, height: 390 }); await sleep(1200); await burst('landscape', 1500);
    await pilot.page.setViewportSize({ width: 390, height: 844 }); await sleep(800);
  } else {
    await pilot.page.setViewportSize({ width: 1024, height: 640 }); await sleep(1200); await shot('small');
    await pilot.page.setViewportSize({ width: 2560, height: 1080 }); await sleep(1200); await shot('ultrawide');
  }
});
for (const name of ['hud-haul', 'hud-spill', 'hud-busy']) {
  const sc = scenarios[name];
  await play(name, sc, async ({ step, burst }) => {
    let done = false;
    const all = (async () => { for (const s of sc.steps) await step(s); })().finally(() => { done = true; });
    const loop = (async () => { while (!done) await burst('b', 500, 420); })();
    await all; await loop; await burst('end', 1500);
  });
}
writeFileSync(`${out}report.json`, JSON.stringify(report, null, 1));
const r = spawnSync('node', [`${H}/capture.mjs`, '--client-port', String(PORT), '--out', `${out}cap`, '--profiles', profile, '--scenarios', 'hud-rescue,hud-downed,hud-dodge,tow-crew'], { stdio: 'inherit' });
console.log('capture exit', r.status);
