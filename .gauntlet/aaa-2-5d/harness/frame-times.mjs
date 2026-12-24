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
// also prints. A software renderer is refused. A take whose scene missed a step is thrown out and
// tried again, up to TRIES_PER_TAKE tries for each take asked for. Exits 1 when a take failed or a
// case ran out of tries, never because the builds differ.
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
  intArg,
  isMain,
  listArg,
  log,
  parseArgs,
  requireCheckout,
} from './util.mjs';

const PORTS = { old: 4310, new: 4320 };
/**
 * Chance alone puts every take of one build beyond the other's in at most 1 of 57 cases at 6 takes
 * (eight rows, each 2 in 924), 1 of 15 at 5 and 1 of 4 at 4.
 */
const FEWEST_TAKES = 5;
/** Enough for 6 whole takes where 6 of 10 miss, as smash-crew did while its crew rocks could break. */
const TRIES_PER_TAKE = 5;
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/iu;
/** Only a headed Chromium held 60 frames a second on GitHub's Macs. */
const HEADED = true;
/** One fixed sharpness: the game would otherwise draw a slower build in fewer pixels. */
const PAGE_OPTIONS = '?performance=1&renderDpr=2';

const FRAME_RATE = 'Frames a second';
const WORK_A_FRAME = 'Page work a frame, ms';
const WORK_A_SECOND = 'Page work a second, ms';
/** Past this the page's thread is as good as full: perf.mjs's slowed phone did 913 ms a second. */
const FULL_THREAD_MS = 850;

/** What is compared; `worse` is the direction that means a slower build. */
const MEASURES = [
  { name: FRAME_RATE, worse: -1, read: (take) => take.fps },
  { name: 'Frame time p50, ms', worse: 1, read: (take) => take.frameMs.p50 },
  { name: 'Frame time p95, ms', worse: 1, read: (take) => take.frameMs.p95 },
  { name: 'Frame time p99, ms', worse: 1, read: (take) => take.frameMs.p99 },
  { name: 'Longest frame, ms', worse: 1, read: (take) => take.frameMs.max },
  {
    name: 'Long page tasks, ms a second',
    worse: 1,
    read: (take) => take.longTasks.totalMs / take.seconds,
  },
  { name: WORK_A_FRAME, worse: 1, read: (take) => take.pageWorkMs },
  // The work a frame takes swings with the frame rate from take to take; this hardly does.
  { name: WORK_A_SECOND, worse: 1, read: (take) => take.pageWorkMs * take.fps },
];

/** Playing a build at 60 frames a second in a software renderer says nothing about its speed. */
async function requireGraphicsCard() {
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    throw new Error('No graphics card: this Linux machine has no display. Use a Mac.');
  }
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
    let missed;
    const stopTiming = await timeFrames(observer);
    for (const step of scenario.steps) {
      const { reason } = (await actions[step.action](ctx, step)) ?? {};
      if (reason !== undefined) {
        missed = `${step.action}: ${reason}`;
        break;
      }
    }
    summary = { ...(await stopTiming()), ...(missed === undefined ? {} : { missed }) };
    summary.crew = { shots: session.wingmen.map((pilot) => pilot.shots) };
  } finally {
    pageErrors = (await session.close()).errors;
  }
  return { ...summary, pageErrors };
}

/**
 * One take of a case on one build, on a fresh world from the same seed. `missed` names the step its
 * scene did not get done: such a take showed other work than a whole one and is not compared.
 */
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
 *
 * Work a second is frames a second times work a frame, so once the frame rates differ it only
 * repeats that, and backwards: the build that draws fewer frames would look the better one. It
 * then gets no verdict, and `followsRate` says why.
 */
export function compare(takes) {
  const rows = MEASURES.map(({ name, worse, read }) => {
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
  const ratesDiffer = rows.find(({ name }) => name === FRAME_RATE).verdict !== null;
  return rows.map((row) =>
    ratesDiffer && row.name === WORK_A_SECOND ? { ...row, verdict: null, followsRate: true } : row
  );
}

function table(rows) {
  const number = (value) => value.toFixed(1);
  const cell = ({ low, middle, high }) => `${number(middle)} (${number(low)} to ${number(high)})`;
  const verdictOf = ({ change, hidden, verdict, followsRate }) => {
    if (followsRate) {
      return 'no verdict: it follows the frame rate, which differs';
    }
    return verdict === null
      ? `none seen; could miss up to ${number(hidden)}`
      : `${verdict ? 'WORSE' : 'BETTER'}, ${change > 0 ? '+' : ''}${number(change)}`;
  };
  const lines = rows.map((row) => {
    const { name, before, after } = row;
    return `| ${name} | ${cell(before)} | ${cell(after)} | ${verdictOf(row)} |`;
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

/** The longest and shortest of these takes, and the middle one, in seconds. */
function lengthOf(takes) {
  const { low, middle, high } = spreadOf(takes.map(({ seconds }) => seconds));
  return `${middle.toFixed(1)} s (${low.toFixed(1)} to ${high.toFixed(1)})`;
}

/**
 * How much more page work a frame could have gone unseen: what the sharper of the two work rows
 * could miss, with work a second spread over the frames of the slowest take. Null once a page's
 * thread is full: its work a second then cannot grow, and its work a frame only follows the rate.
 */
function hiddenWork(rows) {
  const row = (wanted) => rows.find(({ name }) => name === wanted);
  const second = row(WORK_A_SECOND);
  if (Math.max(second.before.middle, second.after.middle) > FULL_THREAD_MS) {
    return null;
  }
  const { before, after } = row(FRAME_RATE);
  return Math.min(row(WORK_A_FRAME).hidden, second.hidden / Math.min(before.low, after.low));
}

function headline(rows) {
  const differing = rows.filter(({ verdict }) => verdict !== null);
  if (differing.length > 0) {
    return `The builds differ in: ${differing.map(({ name }) => name.toLowerCase()).join('; ')}.`;
  }
  const hidden = hiddenWork(rows);
  return hidden === null
    ? "No difference seen between the builds, but the page's thread was full, so extra page work shows only as a lower frame rate. The last column says how large a change these takes could miss."
    : `No difference of more than about ${hidden.toFixed(1)} ms of page work a frame. A smaller one could have been missed; the last column says how large a change each row could miss.`;
}

function report({ id }, { takes, all, wanted }) {
  const builds = Object.keys(takes);
  const lines = [`## ${id}`, ''];
  for (const build of builds) {
    if (takes[build].length < wanted) {
      const tried = all.filter((entry) => entry.build === build && entry.number > 0).length;
      lines.push(
        `FAILED: ${takes[build].length} of ${wanted} whole takes of ${build}; ${tried} of its ${wanted * TRIES_PER_TAKE} tries used.`,
        ''
      );
    }
  }
  if (builds.every((build) => takes[build].length >= FEWEST_TAKES)) {
    const rows = compare(takes);
    lines.push(
      headline(rows),
      '',
      table(rows),
      '',
      `${takes.old.length} takes of old, ${takes.new.length} of new. ${crewLine(takes)}`,
      '',
      `Take length: old ${lengthOf(takes.old)}, new ${lengthOf(takes.new)}.`
    );
  } else {
    lines.push(
      `Not compared: ${takes.old.length} good takes of old and ${takes.new.length} of new, and it takes ${FEWEST_TAKES} of each.`
    );
  }
  lines.push(...missedLines(all), ...pageErrorLines(takes));
  for (const { build, number, error } of all) {
    if (error !== undefined) {
      lines.push('', `FAILED: ${build} take ${number}: ${error.split('\n')[0]}`);
    }
  }
  return lines.join('\n');
}

/** The takes thrown out because their scene missed a step; the warm-up is not among them. */
function missedLines(all) {
  const missed = all.filter((entry) => entry.missed !== undefined && entry.number > 0);
  return missed.length === 0
    ? []
    : [
        '',
        `Thrown out, ${missed.length} takes with a missed step:`,
        '',
        ...missed.map(
          ({ build, number, seconds, missed: step }) =>
            `- ${build} take ${number}, after ${seconds.toFixed(1)} s: ${step}`
        ),
      ];
}

/**
 * Old then new, then new then old, so a machine that slows down or speeds up favours neither. A
 * take with a missed step is tried again at once, in its own turn.
 */
async function measure(what, wanted) {
  const takes = { old: [], new: [] };
  const all = [];
  const tries = { old: 0, new: 0 };
  /** False once this build has no tries left. */
  const turn = async (build, number) => {
    while (number === 0 || tries[build] < wanted * TRIES_PER_TAKE) {
      tries[build] += number === 0 ? 0 : 1;
      const entry = { case: what.id, build, number };
      all.push(entry);
      const name = `${what.id} ${build} ${number === 0 ? 'warm-up' : `take ${number}`}`;
      try {
        Object.assign(entry, await take(what, build));
      } catch (error) {
        entry.error = error.stack ?? String(error);
        log(`${name} FAILED: ${entry.error}`);
        return true;
      }
      log(
        `${name}: ${entry.seconds} s, ${entry.fps} fps, p50 ${entry.frameMs.p50} p95 ${entry.frameMs.p95} p99 ${entry.frameMs.p99} max ${entry.frameMs.max} ms, page work ${entry.pageWorkMs} ms a frame, load ${entry.load.toFixed(1)}`
      );
      if (entry.missed !== undefined) {
        log(`${name} THROWN OUT: ${entry.missed}`);
      } else if (number > 0) {
        takes[build].push(entry);
      }
      if (entry.missed === undefined || number === 0) {
        return true;
      }
    }
    return false;
  };
  // Take 0 warms the machine and is left out: the first take of a job was usually the slowest.
  for (let number = 0; number <= wanted; number++) {
    for (const build of number % 2 === 0 ? ['old', 'new'] : ['new', 'old']) {
      if (!(await turn(build, number))) {
        log(`${what.id} stops here: ${build} has used its ${tries[build]} tries`);
        return { takes, all, wanted };
      }
    }
  }
  return { takes, all, wanted };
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
  let short = false;
  try {
    for (const [build, checkout] of Object.entries(builds)) {
      await startStack({ checkout, 'client-port': PORTS[build] });
    }
    for (const what of cases) {
      const measured = await measure(what, count);
      all.push(...measured.all);
      short ||= Object.values(measured.takes).some((list) => list.length < count);
      reports.push(report(what, measured));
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
  if (short || all.some(({ error }) => error !== undefined)) {
    process.exitCode = 1;
  }
}

if (isMain(import.meta.url)) {
  exitOnSignals();
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
