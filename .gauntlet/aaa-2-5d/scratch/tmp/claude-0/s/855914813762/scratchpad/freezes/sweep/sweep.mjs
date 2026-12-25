// Plays every HUD scene in one browser and lists each shader built after the first launch, with the graphics flush that held it.
// node sweep.mjs <desktop|phone> <tag> scene...
import { createReadStream, unlinkSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import process from 'node:process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { actions } = await import(`${H}/actions.mjs`);
const { launchBrowser, PROFILES, installEventLog, WATCHED_EVENTS, skipDrawing, runEveryNthFrame } = await import(`${H}/browser.mjs`);
const { layoutFor, STAGE_ORIGIN, scenarios } = await import(`${H}/scenarios.mjs`);
const { Session } = await import(`${H}/session.mjs`);
const { Pilot } = await import(`${H}/pilot.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { sleep, log } = await import(`${H}/util.mjs`);
const [profile, tag, ...names] = process.argv.slice(2);
const baseUrl = 'http://127.0.0.1:4480/';
const { browser } = await launchBrowser({ headed: true, args: ['--window-position=0,0'] });
const { browser: aside } = await launchBrowser({ headed: true, args: ['--window-position=1500,700', '--window-size=300,300'] });
const keeper = await (await browser.newContext()).newPage();
const traceFile = `s-${profile}-${tag}.json`;
await browser.startTracing(keeper, { path: traceFile, screenshots: false, categories: ['-*', 'disabled-by-default-skia.shaders', 'gpu'] });
const frameLog = () => { const f = []; window.__f = f; const tick = (now) => { f.push(performance.timeOrigin + now); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  const c = []; window.__c = c; const say = (n) => (n.nodeType === 1 ? `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}.${n.getAttribute('class') ?? ''}`.slice(0, 120) : '');
  new MutationObserver((l) => { for (const m of l) { const at = Date.now(); if (m.type === 'attributes') { if ((m.target.getAttribute(m.attributeName) ?? '') !== (m.oldValue ?? '')) c.push([at, `${m.attributeName} ${say(m.target)} was ${(m.oldValue ?? '').slice(0, 100)}`]); } else for (const n of m.addedNodes) if (say(n)) c.push([at, `+ ${say(n)}`]); } }).observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'hidden', 'aria-pressed', 'disabled', 'data-state'] }); };
const changes = [];
const phases = []; const slow = [];
// Wall-clock and trace times are tied together by a known pipeline-free flush order: performance.timeOrigin + now is wall time in ms, trace ts is monotonic us.
const monotonic = () => Number(process.hrtime.bigint() / 1000n);
const phase = (name) => { phases.push({ name, at: Date.now(), ts: monotonic() }); log('phase', name); };
for (const name of names) {
  const scenario = scenarios[name];
  const { serverPort } = await restartServer(4480);
  const origin = `http://127.0.0.1:${serverPort}`;
  const r = await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: scenario.worker === true, spiders: scenario.spiders === true, ...(scenario.hazard ? { hazard: scenario.hazard } : {}) }) });
  if (!r.ok) throw new Error(await r.text());
  const session = new Session({ baseUrl, observerProfile: profile, observerKit: scenario.observerKit ?? 'scout', wingmanKits: scenario.wingmanKits ?? ['hauler', 'scout'], pilots: scenario.pilots ?? 3, outDir: null, headed: true, sound: true });
  session.browser = browser;
  const open = async (pilot, scripts) => {
    pilot.context = await pilot.browser.newContext({ ...pilot.profile.context, colorScheme: 'dark', reducedMotion: 'no-preference' });
    for (const [fn, arg] of scripts) await pilot.context.addInitScript(fn, arg);
    pilot.page = await pilot.context.newPage();
    if (pilot.touch) pilot.cdp = await pilot.context.newCDPSession(pilot.page);
  };
  const observer = new Pilot({ browser, profile: PROFILES[profile], name: 'Vega', kit: session.options.observerKit, baseUrl, log });
  session.observer = observer;
  session.wingmen = Array.from({ length: session.options.pilots - 1 }, (_, i) => new Pilot({ browser: aside, profile: PROFILES.wingman, name: ['Orion', 'Lyra'][i], kit: session.options.wingmanKits[i % session.options.wingmanKits.length], baseUrl, log }));
  let failure = null;
  try {
    phase(`${name}:open`);
    await open(observer, [[installEventLog, WATCHED_EVENTS], [frameLog]]);
    for (const w of session.wingmen) await open(w, [[skipDrawing], [runEveryNthFrame, 3]]);
    await Promise.all([observer, ...session.wingmen].map((p) => p.title()));
    await sleep(4000);
    phase(`${name}:launch`);
    await session.joinAll({ startWingmen: !scenario.stage, skipObserverFlyIn: false });
    phase(`${name}:play`);
    const ctx = { session, observer, memo: {}, log, capture: async () => undefined, mark: () => undefined };
    if (scenario.stage) { ctx.stage = await session.stage(scenario.stage(layoutFor(PROFILES[profile], STAGE_ORIGIN)), origin); session.startWingmen(); }
    phase(`${name}:steps`);
    await Promise.race([
      (async () => { for (const step of scenario.steps) { const out = await actions[step.action](ctx, step); if (out?.reason) log(`${name}: ${step.action}: ${out.reason}`); } })(),
      sleep(75_000).then(() => { throw new Error('scene ran over 75 s'); }),
    ]);
  } catch (error) { failure = error.message; log(`${name} failed: ${failure}`); }
  phase(`${name}:end`);
  const frames = await observer.page.evaluate(() => window.__f).catch(() => []);
  changes.push(...(await observer.page.evaluate(() => window.__c).catch(() => [])));
  const from = phases.find((p) => p.name === `${name}:play`)?.at ?? Infinity;
  frames.forEach((at, i) => { if (i && at > from && at - frames[i - 1] > 100) slow.push({ scene: name, at, ms: Math.round(at - frames[i - 1]) }); });
  session.stopWingmen = true;
  await Promise.allSettled(session.wingmanLoops ?? []);
  await Promise.allSettled([observer, ...session.wingmen].map((p) => p.context.close()));
}
await browser.stopTracing(); await browser.close(); await aside.close();
writeFileSync(`phases-${profile}-${tag}.json`, JSON.stringify({ phases, slow }));
const ev = []; for await (const line of createInterface({ input: createReadStream(traceFile) })) { if (/createGraphicsPipeline|CommandBuffer::Flush|DoEndRasterCHROMIUM::Flush/.test(line)) { const text = line.replace(/^\{?"traceEvents":\[/, '').replace(/^\[/, '').replace(/[,\]\}]*$/, ''); let e = null; for (const end of ['', '}', '}}', '}}}']) { try { e = JSON.parse(text + end); break; } catch { /* a closing brace short */ } } if (!e) throw new Error(`unread: ${line.slice(0, 300)}`); if (e.name === 'createGraphicsPipeline' || e.dur > 1000) ev.push(e); } }
const start = phases[1].ts; const w = (ts) => { const p = phases.filter((q) => q.ts <= ts).at(-1); return p ? `${p.name}+${((ts - p.ts) / 1000).toFixed(0)}` : 'before'; };
const flushes = ev.filter((e) => e.dur > 1000 && /CommandBuffer::Flush|DoEndRasterCHROMIUM::Flush/.test(e.name));
const out = [`phases ${JSON.stringify(phases)}`, `slow ${JSON.stringify(slow)}`];
for (const e of ev.filter((x) => x.name === 'createGraphicsPipeline').sort((a, b) => a.ts - b.ts)) {
  const f = flushes.filter((x) => x.pid === e.pid && x.tid === e.tid && x.ts <= e.ts && x.ts + x.dur >= e.ts).map((x) => x.dur / 1000);
  out.push(`${e.ts < start ? 'title ' : ''}${w(e.ts)} flush ${Math.round(Math.max(0, ...f))} pipe ${Math.round((e.dur ?? 0) / 1000)} ${e.args?.desc ?? ''}`);
}
for (const f of flushes) if (f.dur > 90_000) out.push(`FLUSH ${w(f.ts)} ${Math.round(f.dur / 1000)} ms ${f.name} pid ${f.pid}${changes.filter(([at]) => { const p = phases.filter((q) => q.ts <= f.ts).at(-1); const wall = p.at + (f.ts - p.ts) / 1000; return at <= wall + 20 && at > wall - 250; }).map(([, x]) => `\n     ${x}`).slice(-14).join('')}`);
writeFileSync(`sweep-${profile}-${tag}.txt`, out.join('\n')); console.log(out.join('\n')); unlinkSync(traceFile);
