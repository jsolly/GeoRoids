// Compare the frame times of two builds on this machine's graphics card: several takes of each,
// taken turn about in the same scene, beside the spread between takes of one build. Meant for a
// GitHub Mac through remote/remote.mjs; see "Frame times" in README.md.
//
//   node frame-times.mjs --new DIR --old DIR --out DIR [--takes 6]
//     [--cases desktop-perf,desktop-smash-crew]
//
//   --new, --old  two checkouts, each with a node_modules
//   --cases       <desktop|phone>-perf is perf.mjs's flight through the seeded world, by one pilot
//                 alone and at full processor speed; <profile>-<scenario> is any staged scene of
//                 scenarios.mjs, with its crew
//
// Nothing is filmed. Writes takes.json (every take, failed ones too) and comparison.md, which it
// also prints. A software renderer is refused. Exits 1 when any take failed, never because the
// builds differ.
import { cpSync, existsSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { actions } from './actions.mjs';
import { launchBrowser, PROFILES } from './browser.mjs';
import { CAPTURE_PROFILES } from './capture-options.mjs';
import { measureCase, CASES as PERF_CASES, timeFrames } from './perf.mjs';
import { layoutFor, STAGE_ORIGIN, scenarios } from './scenarios.mjs';
import { Session } from './session.mjs';
import { restartServer, startStack, stopStack } from './stack.mjs';
import {
  ensureDir,
  exitOnSignals,
  HARNESS_DIR,
  intArg,
  listArg,
  log,
  parseArgs,
  requireCheckout,
} from './util.mjs';

const PORTS = { old: 4310, new: 4320 };
/** In a simulation two equal builds seemed to differ in 1 of 90 cases at 6 takes, 23 at 5 and 6 at 4. */
const FEWEST_TAKES = 5;
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/iu;
/** Only a headed Chromium held 60 frames a second on GitHub's Macs. */
const HEADED = true;
/** One fixed sharpness: the game would otherwise draw a slower build in fewer pixels. */
const PAGE_OPTIONS = '?performance=1&renderDpr=2';

/** What is compared; `worse` is the direction that means a slower build. */
const MEASURES = [
  { name: 'Frames a second', worse: -1, read: (take) => take.fps },
  { name: 'Frame time p50, ms', worse: 1, read: (take) => take.frameMs.p50 },
  { name: 'Frame time p95, ms', worse: 1, read: (take) => take.frameMs.p95 },
  { name: 'Frame time p99, ms', worse: 1, read: (take) => take.frameMs.p99 },
  { name: 'Longest frame, ms', worse: 1, read: (take) => take.frameMs.max },
  {
    name: 'Long page tasks, ms a second',
    worse: 1,
    read: (take) => take.longTasks.totalMs / take.seconds,
  },
  { name: 'Page work a frame, ms', worse: 1, read: (take) => take.pageWorkMs },
];

/** Playing a build at 60 frames a second in a software renderer says nothing about its speed. */
async function requireGraphicsCard() {
  const { browser } = await launchBrowser({ headed: HEADED });
  try {
    const page = await browser.newPage();
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const debug = gl?.getExtension('WEBGL_debug_renderer_info');
      return debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null;
    });
    if (renderer === null || SOFTWARE.test(renderer)) {
      throw new Error(`No graphics card: WebGL2 here is ${renderer ?? 'missing'}. Use a Mac.`);
    }
    return renderer;
  } finally {
    await browser.close();
  }
}

function parseCase(id) {
  const [profile] = id.split('-', 1);
  const scene = id.slice(profile.length + 1);
  const known = scene === 'perf' ? Object.keys(PERF_CASES) : CAPTURE_PROFILES;
  if (!(known.includes(profile) && (scene === 'perf' || scenarios[scene]?.stage))) {
    throw new Error(
      `Unknown case ${id}: use <${Object.keys(PERF_CASES).join('|')}>-perf or <${CAPTURE_PROFILES.join('|')}>-<staged scenario>`
    );
  }
  return { id, profile, scene };
}

/**
 * One pilot, not perf.mjs's three: three pages in the full world keep all three cores of GitHub's
 * Macs busy, and the measured one then ran anywhere from 14 to 35 frames a second. Nor its 4x
 * processor slowdown on a phone: that alone filled the page's thread, and 8 ms wasted on every
 * frame went unseen.
 */
async function takePerf(profile, urls) {
  const result = await measureCase(profile, {
    ...urls,
    pilots: 1,
    throttle: 1,
    seconds: 20,
    warmupS: 6,
    headed: HEADED,
  });
  if (result.error) {
    throw new Error(result.error);
  }
  return { ...result.summary, crew: result.crew, pageErrors: result.pageErrors };
}

async function takeScene(name, profile, urls, serverPort) {
  const scenario = scenarios[name];
  const origin = `http://127.0.0.1:${serverPort}`;
  const { worker = false, spiders = false, hazard } = scenario;
  const response = await fetch(`${origin}/harness/scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worker, spiders, ...(hazard ? { hazard } : {}) }),
  });
  if (!response.ok) {
    throw new Error(`The stage server refused the scene: ${await response.text()}`);
  }
  const session = new Session({
    ...urls,
    observerProfile: profile,
    observerKit: scenario.observerKit ?? 'scout',
    wingmanKits: scenario.wingmanKits ?? ['hauler', 'scout'],
    pilots: scenario.pilots ?? 3,
    outDir: null,
    headed: HEADED,
    lightCrew: true,
  });
  let summary;
  let pageErrors;
  try {
    await session.open();
    await session.joinAll({ startWingmen: false });
    const scene = scenario.stage(layoutFor(PROFILES[profile], STAGE_ORIGIN));
    const stage = await session.stage(scene, origin);
    session.startWingmen();
    const { observer } = session;
    const ctx = {
      session,
      observer,
      stage,
      memo: {},
      log,
      capture: async () => undefined,
      mark: () => undefined,
    };
    const notes = [];
    const stopTiming = await timeFrames(observer);
    for (const step of scenario.steps) {
      const { reason } = (await actions[step.action](ctx, step)) ?? {};
      if (reason !== undefined) {
        notes.push(`${step.action}: ${reason}`);
      }
    }
    summary = { ...(await stopTiming()), notes };
    summary.crew = { shots: session.wingmen.map((pilot) => pilot.shots) };
  } finally {
    pageErrors = (await session.close()).errors;
  }
  return { ...summary, pageErrors };
}

/** One take of a case on one build, on a fresh world from the same seed. */
async function take({ profile, scene }, build) {
  const { serverPort } = await restartServer(PORTS[build]);
  const baseUrl = `http://127.0.0.1:${PORTS[build]}/`;
  const urls = { baseUrl, observerUrl: baseUrl + PAGE_OPTIONS };
  const load = loadavg()[0];
  const measured = await (scene === 'perf'
    ? takePerf(profile, urls)
    : takeScene(scene, profile, urls, serverPort));
  return { ...measured, load };
}

function spreadOf(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const half = sorted.length >> 1;
  const middle = sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
  return { low: sorted[0], middle, high: sorted.at(-1) };
}

/**
 * The builds differ in a measure only when every take of one lies beyond every take of the other;
 * takes that overlap are what one build does by itself. The middles must also be 2% apart,
 * because the browser's frame clock rounds to 0.1 ms. `hidden` is the largest change that takes
 * spread like these could still have missed: an overlap alone does not show that the builds match.
 */
export function compare(takes) {
  return MEASURES.map(({ name, worse, read }) => {
    const before = spreadOf(takes.old.map(read));
    const after = spreadOf(takes.new.map(read));
    const apart = after.low > before.high || after.high < before.low;
    const change = after.middle - before.middle;
    const differs = apart && Math.abs(change) > 0.02 * Math.abs(before.middle);
    const hidden = Math.max(
      before.high - before.middle + after.middle - after.low,
      before.middle - before.low + after.high - after.middle
    );
    return { name, before, after, change, hidden, verdict: differs ? change * worse > 0 : null };
  });
}

function table(rows) {
  const number = (value) => value.toFixed(1);
  const cell = ({ low, middle, high }) => `${number(middle)} (${number(low)} to ${number(high)})`;
  const lines = rows.map(({ name, before, after, change, hidden, verdict }) => {
    const signed = `${change > 0 ? '+' : ''}${number(change)}`;
    const said =
      verdict === null
        ? `none seen; could miss up to ${number(hidden)}`
        : `${verdict ? 'WORSE' : 'BETTER'}, ${signed}`;
    return `| ${name} | ${cell(before)} | ${cell(after)} | ${said} |`;
  });
  return [
    '| Middle take (lowest to highest) | Old | New | New against old |',
    '| --- | --- | --- | --- |',
    ...lines,
  ].join('\n');
}

function crewLine(takes) {
  const all = [...takes.old, ...takes.new];
  const crews = all.map(({ crew }) => crew.shots.length);
  if (crews[0] === 0) {
    return 'Crew: none, one pilot alone.';
  }
  const { low, high } = spreadOf(all.flatMap(({ crew }) => crew.shots));
  const shots = low === high ? low : `${low} to ${high}`;
  return `Crew: ${crews[0]} more pilots, each a real game page of the same build, joined and flown by the harness, that skips its drawing and runs at half the frame rate; shots fired by each in a take: ${shots}.`;
}

/** Takes in which a page reported an error, by build; takes.json holds the errors themselves. */
function pageErrorLines(takes) {
  return Object.entries(takes).flatMap(([build, list]) => {
    const failing = list.filter(({ pageErrors }) => Object.values(pageErrors).flat().length > 0);
    return failing.length === 0
      ? []
      : ['', `Pages reported errors in ${failing.length} of ${list.length} takes of ${build}.`];
  });
}

function report({ id }, takes, failures) {
  const lines = [`## ${id}`, ''];
  const enough = ['old', 'new'].every((build) => takes[build].length >= FEWEST_TAKES);
  if (enough) {
    const rows = compare(takes);
    const differing = rows.filter(({ verdict }) => verdict !== null);
    lines.push(
      differing.length === 0
        ? 'No difference seen between the builds. The last column says how large a change these takes could miss.'
        : `The builds differ in: ${differing.map(({ name }) => name.toLowerCase()).join('; ')}.`,
      '',
      table(rows),
      '',
      `${takes.old.length} takes of old, ${takes.new.length} of new. ${crewLine(takes)}`
    );
  } else {
    lines.push(
      `Not compared: ${takes.old.length} good takes of old and ${takes.new.length} of new, and it takes ${FEWEST_TAKES} of each.`
    );
  }
  lines.push(...pageErrorLines(takes));
  for (const { build, number, error } of failures) {
    lines.push('', `FAILED: ${build} take ${number}: ${error.split('\n')[0]}`);
  }
  return lines.join('\n');
}

/** Old then new, then new then old, so a machine that slows down or speeds up favours neither. */
async function measure(what, count) {
  const takes = { old: [], new: [] };
  const all = [];
  // Take 0 warms the machine and is left out: the first take of a job was usually the slowest.
  for (let number = 0; number <= count; number++) {
    for (const build of number % 2 === 0 ? ['old', 'new'] : ['new', 'old']) {
      const entry = { case: what.id, build, number };
      all.push(entry);
      try {
        Object.assign(entry, await take(what, build));
        if (number > 0) {
          takes[build].push(entry);
        }
        log(
          `${what.id} ${build} ${number === 0 ? 'warm-up' : `take ${number}`}: ${entry.fps} fps, p50 ${entry.frameMs.p50} p95 ${entry.frameMs.p95} p99 ${entry.frameMs.p99} max ${entry.frameMs.max} ms, page work ${entry.pageWorkMs} ms a frame, load ${entry.load.toFixed(1)}`
        );
      } catch (error) {
        entry.error = error.stack ?? String(error);
        log(`${what.id} ${build} take ${number} FAILED: ${entry.error}`);
      }
    }
  }
  return { takes, all };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const count = intArg(options.takes, 6);
  if (count < FEWEST_TAKES) {
    throw new Error(`--takes must be at least ${FEWEST_TAKES}`);
  }
  const cases = listArg(options.cases, ['desktop-perf', 'desktop-smash-crew']).map(parseCase);
  const builds = { old: requireCheckout(options.old), new: requireCheckout(options.new) };
  const out = ensureDir(resolve(options.out));
  const renderer = await requireGraphicsCard();
  const all = [];
  const reports = [];
  try {
    for (const [build, checkout] of Object.entries(builds)) {
      await startStack({ checkout, 'client-port': PORTS[build] });
    }
    for (const what of cases) {
      const measured = await measure(what, count);
      all.push(...measured.all);
      const failures = measured.all.filter(({ error }) => error !== undefined);
      reports.push(report(what, measured.takes, failures));
    }
  } finally {
    for (const [build, port] of Object.entries(PORTS)) {
      const { logs } = await stopStack(port);
      if (logs !== undefined && existsSync(logs)) {
        cpSync(logs, join(out, `logs-${build}`), { recursive: true });
      }
    }
    const machine = { cpu: cpus()[0]?.model, cores: cpus().length, renderer };
    writeFileSync(join(out, 'takes.json'), `${JSON.stringify({ machine, takes: all }, null, 2)}\n`);
  }
  const text = `${reports.join('\n\n')}\n\nMachine: ${cpus().length} cores, ${renderer}.\n`;
  writeFileSync(join(out, 'comparison.md'), text);
  process.stdout.write(`\n${text}`);
  if (all.some(({ error }) => error !== undefined)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === join(HARNESS_DIR, 'frame-times.mjs')) {
  exitOnSignals();
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
