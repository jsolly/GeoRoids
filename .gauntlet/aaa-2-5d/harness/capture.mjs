// Run named scenarios in fresh co-op sessions and save clean frames plus an H.264/AAC clip
// (game audio included) of the observer for each. Every scenario restarts the stack's game
// server on a fresh world from the stack's seed and stages its scene there (scenarios.mjs,
// stage-server.mjs), so each run starts from the same world, with only what it needs.
//
//   node capture.mjs --client-port 4310 --out DIR [--profiles desktop,phone]
//     [--scenarios all|mine,tow] [--pilots 3] [--image-format jpeg|png] [--max-clip-s 20]
//     [--no-sound] [--music on|off] [--keep-raw] [--headed]
//   --stage-only records nothing: it stages each scenario (default: every staged one, crew
//   variants too), watches the crew until spawn protection is over, and prints where each pilot
//   was asked to be and where it came to rest.
//   --music overrides the observer's Music checkbox (default: follows sound), so a
//   run can isolate effects (--music off) or the score (--no-sound --music on).
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { actions } from './actions.mjs';
import { PROFILES } from './browser.mjs';
import { CAPTURE_OPTIONS, checkCaptureValues, DEFAULT_PROFILES } from './capture-options.mjs';
import { requireFreeSpace } from './lifetime.mjs';
import {
  analyzeAudio,
  cueLogPath,
  cuesForClip,
  muxClip,
  soundStarts,
  syncScore,
  visualFlashes,
} from './media.mjs';
import {
  ALL_SCENARIOS,
  layoutFor,
  STAGE_ORIGIN,
  STAGED_SCENARIOS,
  scenarios,
} from './scenarios.mjs';
import { Session } from './session.mjs';
import { restartServer } from './stack.mjs';
import {
  DEFAULT_OUT_ROOT,
  ensureDir,
  exitOnSignals,
  HARNESS_DIR,
  intArg,
  listArg,
  log,
  numArg,
  stamp,
} from './util.mjs';

/** A fresh world from the stack's seed, with the scenario's standing rules set before anyone joins. */
async function freshWorld(options, scenario) {
  const stack = await restartServer(options.clientPort);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  const response = await fetch(`${origin}/harness/scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      worker: scenario.worker === true,
      spiders: scenario.spiders === true,
      ...(scenario.hazard ? { hazard: scenario.hazard } : {}),
    }),
  });
  if (!response.ok) {
    throw new Error(`The stage server refused the scene: ${await response.text()}`);
  }
  return { origin, seed: stack.seed, world: stack.worlds };
}

async function runScenario({ name, scenario, profile, options, outDir }) {
  const session = new Session({
    baseUrl: options.baseUrl,
    // This machine renders in software, so the quality governor would drop a phone to one world
    // pixel per three screen pixels. A judged frame must show what a phone that keeps up shows.
    observerUrl:
      options.renderDpr === 'governed'
        ? options.baseUrl
        : `${options.baseUrl}?performance=1&renderDpr=${options.renderDpr}${process.env.CAPTURE_QUERY ?? ''}`,
    observerProfile: profile,
    observerKit: scenario.observerKit ?? 'scout',
    wingmanKits: scenario.wingmanKits ?? ['hauler', 'scout'],
    pilots: scenario.pilots ?? options.pilots,
    outDir: options.stageOnly ? null : outDir,
    prefix: `${name}--`,
    sound: options.sound,
    ...(options.music === undefined ? {} : { music: options.music }),
    imageFormat: options.imageFormat,
    headed: options.headed,
  });
  const memo = {};
  const ctx = {
    session,
    memo,
    log,
    capture: (frame) => session.capture(frame),
    mark: (mark) => session.mark(mark),
  };
  const report = { scenario: name, profile, description: scenario.description, steps: [] };
  const started = Date.now();
  try {
    const world = await freshWorld(options, scenario);
    report.world = {
      seed: world.seed,
      worker: scenario.worker === true,
      spiders: scenario.spiders === true,
      ...(scenario.hazard ? { hazard: scenario.hazard } : {}),
    };
    await session.open();
    ctx.observer = session.observer;
    if ((scenario.join ?? 'auto') === 'auto') {
      await session.joinAll({ startWingmen: !scenario.stage });
      if (scenario.stage) {
        const scene = scenario.stage(layoutFor(PROFILES[profile], STAGE_ORIGIN));
        ctx.stage = await session.stage(scene, world.origin);
        report.world.stage = ctx.stage;
        if (options.stageOnly) {
          report.rest = await session.watchRest(scene);
        } else {
          session.startWingmen();
        }
      }
    }
    session.mark('clip-start');
    for (const step of options.stageOnly ? [] : scenario.steps) {
      const action = actions[step.action];
      if (!action) {
        throw new Error(`Unknown action ${step.action} in scenario ${name}`);
      }
      const stepStarted = Date.now();
      // An action says whether its moment happened only to steer the rest of its choreography.
      // A real-time run is not a verdict (its timing varies run to run), so the summary keeps
      // what was measured and the action's note, never a pass or fail.
      const { achieved: _steering, reason, ...measured } = (await action(ctx, step)) ?? {};
      report.steps.push({
        action: step.action,
        ms: Date.now() - stepStarted,
        ...measured,
        ...(reason === undefined ? {} : { note: reason }),
      });
      if (reason !== undefined) {
        log(`${name}/${profile}: ${step.action}: ${reason}`);
      }
    }
  } catch (error) {
    report.error = error.stack ?? String(error);
    log(`${name}/${profile} failed: ${error.message}`);
  }
  session.mark('clip-end');
  let closed = null;
  try {
    closed = await session.close();
  } catch (error) {
    report.closeError = String(error);
  }
  report.frames = session.frames.map((frame) => ({
    ...frame,
    file: frame.file.slice(outDir.length + 1),
  }));
  report.marks = session.marks;
  report.pageErrors = closed?.errors ?? {};
  report.audioCapture = {
    recordings: (closed?.audio?.results ?? []).map((recording) => ({
      startedEpoch: recording.startedEpoch,
      requestedEpoch: recording.requestedEpoch,
      bytes: recording.bytes,
      mimeType: recording.mimeType,
    })),
    errors: closed?.audio?.errors ?? [],
  };
  if (closed?.video && existsSync(closed.video)) {
    const clipsDir = ensureDir(join(outDir, 'clips'));
    // A scenario that marks its own moment (`clip-start-join`) keeps the clip's head from there;
    // any other long clip keeps its tail.
    const ownMark = session.marks.find((mark) => mark.name.startsWith('clip-start-'));
    const startMark = ownMark ?? session.marks.find((mark) => mark.name === 'clip-start');
    const endMark = session.marks.findLast((mark) => mark.name === 'clip-end');
    let startEpoch = (startMark?.epoch ?? closed.videoStartEpoch) - 300;
    let endEpoch = endMark.epoch + 300;
    if ((endEpoch - startEpoch) / 1000 > options.maxClipS) {
      if (ownMark) {
        endEpoch = startEpoch + options.maxClipS * 1000;
      } else {
        startEpoch = endEpoch - options.maxClipS * 1000;
      }
    }
    const clip = join(clipsDir, `${name}.mp4`);
    try {
      report.clip = {
        file: clip.slice(outDir.length + 1),
        ...muxClip({
          video: closed.video,
          videoStartEpoch: closed.videoStartEpoch,
          audio: closed.audio,
          startEpoch,
          endEpoch,
          out: clip,
          workDir: join(outDir, '.work', name),
        }),
        bytes: statSync(clip).size,
      };
      // Every buffer the page started, on the clip's own timeline (seconds from its start).
      const clipSeconds = (endEpoch - startEpoch) / 1000;
      report.clip.sounds = (closed.audio?.sounds ?? [])
        .map(({ epoch, ...sound }) => ({ ...sound, t: Math.round(epoch - startEpoch) / 1000 }))
        .filter((sound) => sound.t >= 0 && sound.t <= clipSeconds);
      const soundLines = report.clip.sounds.map(
        (sound) =>
          `${sound.t.toFixed(3)}  ${sound.file ?? '?'}${sound.loop ? ' (loop)' : ''}  x${sound.rate}`
      );
      writeFileSync(join(clipsDir, `${name}-sounds.txt`), `${soundLines.join('\n')}\n`);
      const audio = analyzeAudio(clip);
      delete audio.envelope50ms;
      report.clip.audio = audio;
      report.clip.audible = audio.hasAudio && (audio.activeShare ?? 0) > 0.05;
      // The page's own log of when each sound started, on the clip's timeline, beside the clip.
      const cueLog = closed.cues
        ? cuesForClip(closed.cues, { startEpoch, durationS: report.clip.duration })
        : null;
      if (cueLog) {
        const cueFile = cueLogPath(clip);
        writeFileSync(cueFile, `${JSON.stringify(cueLog, null, 2)}\n`);
        report.clip.cueLog = {
          file: cueFile.slice(outDir.length + 1),
          cues: cueLog.cues.length,
          dropped: cueLog.dropped,
          errors: cueLog.errors,
        };
      }
      // Sync read both ways: from the cue log when there is one, and from RMS onsets, which
      // miss most impacts under the score and are kept only for comparison.
      const { flashes } = visualFlashes(clip);
      const rms = soundStarts(audio, null);
      report.clip.sync = {
        rmsOnsets: syncScore(rms.times, flashes, 0.12, rms.source),
        ...(cueLog
          ? { cueLog: syncScore(soundStarts(audio, cueLog).times, flashes, 0.12, 'cue-log') }
          : {}),
      };
    } catch (error) {
      report.clipError = String(error);
    }
    if (options.keepRaw) {
      // Out of `.video-raw`, which is deleted below and which a GitHub job does not send back.
      renameSync(closed.video, join(clipsDir, `${name}.raw.webm`));
    } else {
      rmSync(closed.video, { force: true });
    }
  }
  rmSync(join(outDir, '.work', name), { recursive: true, force: true });
  report.seconds = Math.round((Date.now() - started) / 1000);
  return report;
}

async function main() {
  const { values: options } = parseArgs({ options: CAPTURE_OPTIONS });
  checkCaptureValues(options);
  const clientPort = intArg(options['client-port'], 4310);
  const settings = {
    clientPort,
    baseUrl: `http://127.0.0.1:${clientPort}/`,
    pilots: intArg(options.pilots, 3),
    sound: options['no-sound'] !== true,
    music: options.music === undefined ? undefined : options.music === 'on',
    imageFormat: options['image-format'] ?? 'jpeg',
    keepRaw: options['keep-raw'] === true,
    headed: options.headed === true,
    maxClipS: numArg(options['max-clip-s'], 20),
    renderDpr: options['render-dpr'] ?? '2',
    stageOnly: options['stage-only'] === true,
  };
  const profiles = listArg(options.profiles, DEFAULT_PROFILES);
  const every = settings.stageOnly ? STAGED_SCENARIOS : ALL_SCENARIOS;
  const names =
    options.scenarios === undefined || options.scenarios === 'all'
      ? every
      : listArg(options.scenarios, every);
  for (const name of names) {
    if (!scenarios[name]) {
      throw new Error(`Unknown scenario ${name}; known: ${ALL_SCENARIOS.join(', ')}`);
    }
    if (settings.stageOnly && !scenarios[name].stage) {
      throw new Error(`${name} has no staged scene to check`);
    }
  }
  const out = resolve(options.out ?? join(DEFAULT_OUT_ROOT, `capture-${stamp()}`));
  ensureDir(out);
  log(`capturing ${names.join(', ')} for ${profiles.join(', ')} into ${out}`);
  const summary = {
    harness: HARNESS_DIR,
    verdict: 'none',
    verdictNote:
      'Real-time captures for a person to judge: frames, clips, audio and measurements. Nothing here passes or fails; the deterministic checks are the scenarios in tests/.',
    startedAt: new Date().toISOString(),
    settings,
    runs: [],
  };
  // Re-running some scenarios into an existing output replaces just those runs.
  const previous = join(out, 'summary.json');
  if (existsSync(previous)) {
    const rerun = new Set(profiles.flatMap((profile) => names.map((name) => `${profile}/${name}`)));
    summary.runs = JSON.parse(readFileSync(previous, 'utf8')).runs.filter(
      (run) => !rerun.has(`${run.profile}/${run.scenario}`)
    );
  }
  for (const profile of profiles) {
    const outDir = ensureDir(join(out, profile));
    for (const name of names) {
      log(`--- ${profile} / ${name}`);
      // Outside runScenario, which records an error and lets the next scenario run.
      requireFreeSpace(out);
      const framesDir = join(outDir, 'frames');
      if (existsSync(framesDir)) {
        for (const file of readdirSync(framesDir)) {
          if (file.startsWith(`${name}--`)) {
            rmSync(join(framesDir, file));
          }
        }
      }
      const report = await runScenario({
        name,
        scenario: scenarios[name],
        profile,
        options: settings,
        outDir,
      });
      summary.runs.push(report);
      writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
      log(
        `${profile}/${name}: ${report.error === undefined ? 'captured' : 'harness error'}; frames ${report.frames.length}; clip ${report.clip ? `${(report.clip.bytes / 1e6).toFixed(1)} MB, audible ${report.clip.audible}` : 'none'}`
      );
    }
    rmSync(join(outDir, '.video-raw'), { recursive: true, force: true });
    rmSync(join(outDir, '.work'), { recursive: true, force: true });
  }
  summary.finishedAt = new Date().toISOString();
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  const at = ({ x, y }) => `(${x.toFixed(2)}, ${y.toFixed(2)})`;
  const recorded = (run) =>
    `${run.profile.padEnd(8)} ${run.scenario.padEnd(14)} ${run.error === undefined ? '   ' : 'ERR'} frames=${run.frames.length} pilotsOnScreen=${run.frames.map((frame) => frame.pilotsOnScreen ?? '-').join('/')} audible=${run.clip?.audible ?? '-'} lufs=${run.clip?.audio?.integratedLufs ?? '-'}`;
  const staged = (run) =>
    (run.rest ?? [{ pilot: '-' }]).map(({ pilot, asked, got, shown }) =>
      [run.scenario, run.profile, pilot]
        .concat(asked === undefined ? run.error.split('\n')[0] : [asked, got, shown].map(at))
        .join(' | ')
    );
  const rows = settings.stageOnly
    ? [
        'scenario | profile | pilot | asked | server has | page shows',
        ...summary.runs.flatMap(staged),
      ]
    : summary.runs.map(recorded);
  process.stdout.write(`${rows.join('\n')}\n\nsummary: ${join(out, 'summary.json')}\n`);
  const bytes = folderBytes(out);
  process.stdout.write(`output size: ${(bytes / 1e6).toFixed(1)} MB\n`);
  const broken = summary.runs.filter((run) => run.error !== undefined);
  if (broken.length > 0) {
    throw new Error(
      `${broken.length} of ${summary.runs.length} recordings hit a harness error: ${broken.map((run) => `${run.profile}/${run.scenario}`).join(', ')}`
    );
  }
}

function folderBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? folderBytes(path) : statSync(path).size;
  }
  return total;
}

exitOnSignals();
main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
