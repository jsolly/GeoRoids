// Record harness scenarios frame by frame: every clock (the pages', their sound's, the game
// server's and the pilots') moves one 60th of a second, then the picture is taken, then the next
// frame starts. A slow machine takes longer; the clip is always 60 frames a second and in sync.
//
//   node stepped.mjs --out DIR [--checkout DIR] [--dist DIR] [--profiles desktop,phone]
//     [--scenarios mine,rock-field] [--pilots 3] [--dpr N] [--settle S] [--clip-from S]
//     [--clip-seconds S]
//     [--no-sound] [--reduced-motion] [--music on|off] [--port 4330] [--seed N] [--crf 14]
//
//   --profiles     desktop, phone (the default is both) or wide, a 16:9 desktop
//   --dpr          the recorded page's device scale (desktop and wide 1, phone 2)
//   --reduced-motion  the recorded page asks for less motion (prefers-reduced-motion: reduce)
//   --settle       seconds the staged scene runs before the scenario starts (3): the ships finish
//                  appearing and the launch music fades, as they have by then in a live capture
//   --clip-from    seconds after the scene is staged at which the clip starts (0)
//   --clip-seconds record exactly this much: a longer scenario is cut off, a shorter one runs on
//                  (default: the scenario's own length)
//   --dist         a client already built with an empty VITE_WEBSOCKET_URL
//
// It shows how the game looks, moves and sounds. It cannot show real frame times, a stall, or
// how play feels over a network: see "Stepped recordings" in README.md.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  createWriteStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as setTimeoutPromise } from 'node:timers/promises';
import { actions } from './actions.mjs';
import {
  installCueLog,
  installEventLog,
  launchBrowser,
  PROFILES,
  WATCHED_EVENTS,
} from './browser.mjs';
import { CAPTURE_PROFILES, DEFAULT_PROFILES } from './capture-options.mjs';
import { analyzeAudio, cueLogPath, cuesForClip, TO_BT709 } from './media.mjs';
import { Pilot } from './pilot.mjs';
import { readGameState } from './probe.mjs';
import { layoutFor, STAGE_ORIGIN, scenarios } from './scenarios.mjs';
import { Session } from './session.mjs';
import { DEFAULT_CHECKOUT, DEFAULT_SEED } from './stack.mjs';
import { installSteppedAudio, readSteppedAudio, sliceSound, writeWav } from './stepped-audio.mjs';
import { note, SteppedClock, steppedPage, steppedSession } from './stepped-clock.mjs';
import { installPageClock } from './stepped-page.mjs';
import {
  ensureDir,
  exitOnSignals,
  HARNESS_DIR,
  intArg,
  listArg,
  log,
  numArg,
  parseArgs,
  requireCheckout,
  run,
  sleepOn,
  waitForHttp,
} from './util.mjs';

const FPS = 60;
/** The stepped game server's own first instant (server/core/ServerClock.ts), so clocks agree. */
const EPOCH = Date.UTC(2026, 0, 1);
/** Sound the page can hold: the join, the staging and the longest scenario fit well inside it. */
const AUDIO_SECONDS = 300;
/** Longest a page may take to load before its first frame, in real time. */
const LOAD_MS = 120_000;
const RAW_FPS = ['-framerate', String(FPS)];

/** No frame needs this long (hangar, the slowest, takes 2 s), so one that does has stalled. */
const STALL_MS = 60_000;

/** `answer`, or the error `stalled` describes once STALL_MS of real time pass without it. */
async function answered(answer, stalled) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, STALL_MS);
  }).then(async () => {
    throw new Error(await stalled());
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Drawn frames a moved finger may take to reach its page: Chromium delivers it with the next. */
const FINGER_FRAMES = 60;

/** Evaluated in the page: where it was last told each finger on it is. */
function installFingerLog() {
  const fingers = new Map();
  Object.defineProperty(window, '__fingers', { value: fingers });
  const where = ({ pointerId, clientX, clientY }) => fingers.set(pointerId, [clientX, clientY]);
  const gone = ({ pointerId }) => fingers.delete(pointerId);
  window.addEventListener('pointerdown', where, { capture: true });
  window.addEventListener('pointermove', where, { capture: true });
  window.addEventListener('pointerup', gone, { capture: true });
  window.addEventListener('pointercancel', gone, { capture: true });
}

/** Evaluated in the page: draws frames until a finger is at `x`, `y`; where they are if none is. */
async function fingerArrives({ x, y, frames }) {
  const there = ([atX, atY]) => Math.hypot(atX - x, atY - y) < 0.5;
  for (let drawn = 0; drawn < frames; drawn++) {
    await window.__stepped.realFrame();
    if ([...window.__fingers.values()].some(there)) {
      return null;
    }
  }
  return JSON.stringify([...window.__fingers.values()]);
}

/** A pilot whose page lives on the recorder's clock. */
class SteppedPilot extends Pilot {
  constructor({ recorder, tag, dpr, ...options }) {
    super(options);
    this.recorder = recorder;
    this.tag = tag;
    this.dpr = dpr;
  }

  async open() {
    const { clock } = this.recorder;
    const recorded = this.recorder.observerTag === this.tag;
    const look = {
      ...this.profile.context,
      deviceScaleFactor: this.dpr ?? this.profile.context.deviceScaleFactor,
    };
    this.context = await this.browser.newContext({
      ...look,
      colorScheme: 'dark',
      reducedMotion: recorded && this.recorder.reducedMotion === true ? 'reduce' : 'no-preference',
      locale: 'en-US',
      timezoneId: 'UTC',
    });
    await this.context.addInitScript(installPageClock, {
      epoch: EPOCH,
      fps: FPS,
      seed: Number(this.tag) * 7919,
      tag: this.tag,
      draws: recorded,
    });
    await this.context.addInitScript(installSteppedAudio, { maxSeconds: AUDIO_SECONDS });
    if (recorded) {
      await this.context.addInitScript(installCueLog);
      await this.context.addInitScript(installHudLog);
      await this.context.addInitScript(`window.__readGameState = ${readGameState}`);
    }
    await this.context.addInitScript(installEventLog, WATCHED_EVENTS);
    await this.context.addInitScript(installFingerLog);
    await this.context.addInitScript(() => {
      window.__moves = [];
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'resize', 'orientationchange']) {
        window.addEventListener(type, (e) => {
          const r = document.querySelector('#gameCanvas')?.getBoundingClientRect();
          window.__moves.push([type, e.pointerId ?? null, e.clientX ?? null, e.clientY ?? null, innerWidth, devicePixelRatio, visualViewport.scale, r?.width ?? 0, r?.left ?? 0]);
        }, { capture: true });
      }
    });
    this.realPage = await this.context.newPage();
    this.watchErrors(this.realPage);
    const session = await this.context.newCDPSession(this.realPage);
    // This session takes the pictures. Chromium scales them down to CSS pixels, or resets the
    // page's scale, unless the session itself holds the metrics Playwright gave its own.
    const { viewport, deviceScaleFactor, isMobile = false } = look;
    await session.send('Emulation.setDeviceMetricsOverride', {
      ...viewport,
      screenWidth: viewport.width,
      screenHeight: viewport.height,
      deviceScaleFactor,
      mobile: isMobile,
      ...(isMobile ? { screenOrientation: { angle: 0, type: 'portraitPrimary' } } : {}),
    });
    this.cdp = steppedSession(session, clock);
    this.shoot = async (format = 'png', quality = undefined) => {
      const { data } = await answered(
        session.send('Page.captureScreenshot', {
          format,
          ...(quality === undefined ? {} : { quality }),
          optimizeForSpeed: true,
        }),
        () => `Stalled at frame ${clock.frame}: Chromium took no picture`
      );
      return Buffer.from(data, 'base64');
    };
    this.page = steppedPage(this.realPage, clock, async ({ path, type, quality }) => {
      writeFileSync(path, await this.shoot(type, quality));
    });
    return this;
  }

  watchErrors(page) {
    page.on('pageerror', (error) => this.errors.push(`pageerror: ${error.message}`));
    page.on('response', (response) => {
      if (response.status() >= 400) {
        this.errors.push(`http ${response.status()}: ${response.url().slice(0, 200)}`);
      }
    });
    page.on('console', (message) => {
      if (message.type() === 'error') {
        if (message.text().includes('Failed to complete server join')) {
          this.joinFailures++;
        }
        this.errors.push(`console: ${message.text().slice(0, 300)}`);
      }
    });
  }

  /**
   * The page loads off the clock; its first frame comes once nothing is left to load or decode.
   * A pilot who enters before the launch sound is decoded gets no launch sound and an early score.
   */
  async title() {
    await this.recorder.clock.track(
      // biome-ignore lint/suspicious/noPlaywrightNetworkidle: not a test's wait; the page's clock stands still, so only its downloads can still change it.
      this.realPage
        .goto(this.baseUrl, { waitUntil: 'networkidle', timeout: LOAD_MS })
        .then(() => this.realPage.evaluate(() => window.__stepped.offClockWork()))
        .then(() => this.recorder.join(this))
    );
    await this.page.locator('#start-game:not([disabled])').waitFor({ timeout: 90_000 });
    // Loading takes real time, so whether its transitions (the switches taking their saved
    // settings) are over by now is chance. They are over in every take's first frame.
    await this.recorder.clock.track(
      this.realPage.evaluate(() => {
        for (const animation of document.getAnimations()) {
          if (animation instanceof CSSTransition) {
            animation.finish();
          }
        }
      })
    );
  }

  /**
   * Chromium keeps a finger's move for the next frame the page draws. Left to the recorder, that is
   * the one `Page.captureScreenshot` draws with the page's scale taken off, and the page is told the
   * finger is at half its place (DPR 2), where it stays while the pilot holds it still. So the page
   * draws a frame of its own first, and a finger that is not where it was sent stops the recording.
   */
  async touchMove(key, point) {
    await super.touchMove(key, point);
    const { clock } = this.recorder;
    const elsewhere = await clock.track(
      answered(
        this.realPage.evaluate(fingerArrives, { x: point.x, y: point.y, frames: FINGER_FRAMES }),
        () => `Stalled at frame ${clock.frame}: the page drew no frame for a moved finger`
      )
    );
    if (elsewhere !== null) {
      throw new Error(
        `Frame ${clock.frame}: the ${key} finger went to ${point.x},${point.y}, but the page has its fingers at ${elsewhere}`
      );
    }
    await this.probe('move', key, point);
  }

  async probe(kind, key, point) {
    const page = await this.recorder.clock.track(this.realPage.evaluate(() => window.__moves.splice(0)));
    (globalThis.__probe ??= []).push({ frame: this.recorder.clock.frame, kind, key, sent: point, page });
  }
  async touchDown(key, point) { await super.touchDown(key, point); await this.probe('down', key, point); }
  async touchUp(key) { await super.touchUp(key); await this.probe('up', key); }

  /** A tap lasts whole frames here; the page stamps each touch with the frame it lands on. */
  async tapAt(key, point, holdMs = 40) {
    await this.touchDown(key, point);
    await this.recorder.clock.sleep(holdMs);
    await this.touchUp(key);
  }

  async play(frame, owed) {
    return await answered(
      this.realPage.evaluate((turn) => window.__stepped.play(turn), { frame, owed }),
      async () => {
        const where = await Promise.race([
          this.realPage.evaluate(() => window.__steppedAt),
          setTimeoutPromise(10_000, 'nowhere, the page answers nothing'),
        ]);
        return `Stalled at frame ${frame} of page ${this.tag}, in: ${where}`;
      }
    );
  }

  async close() {
    await this.context?.close();
    return null;
  }
}

/** The harness's session with stepped pilots, and no media of its own to collect. */
class SteppedSession extends Session {
  async open() {
    const { recorder, observerProfile, pilots, wingmanKits } = this.options;
    const { browser, executablePath } = await recorder.clock.track(
      // Never --disable-frame-rate-limit: with it Chromium (159) can stop drawing a page for good.
      // Its next frame then waits for an answer to the last one, and a GPU that comes free at the
      // wrong moment sends a frame with no time, which the browser drops unanswered. Every later
      // picture of that page waits for ever, asked again or not.
      launchBrowser({ args: ['--disable-gpu-vsync'] })
    );
    this.browser = browser;
    this.executablePath = executablePath;
    const names = ['Orion', 'Lyra', 'Draco', 'Cygnus', 'Rigel'];
    const crew = Array.from({ length: pilots }, (_, index) => {
      const wingman = index - 1;
      return new SteppedPilot({
        recorder,
        browser,
        tag: String(index + 1),
        profile: index === 0 ? PROFILES[observerProfile] : PROFILES.wingman,
        name: index === 0 ? this.options.observerName : names[wingman % names.length],
        kit: index === 0 ? this.options.observerKit : wingmanKits[wingman % wingmanKits.length],
        baseUrl: index === 0 ? this.options.observerUrl : this.options.baseUrl,
        ...(index === 0 ? { dpr: this.options.dpr } : {}),
        log,
      });
    });
    [this.observer, ...this.wingmen] = crew;
    for (const pilot of crew) {
      await recorder.clock.track(pilot.open());
    }
    await Promise.all(crew.map((pilot) => pilot.title()));
    await this.muteTitle();
    return this;
  }

  async close() {
    this.stopWingmen = true;
    await this.browser?.close();
  }
}

/** The checkout's stage server, holding its world still between frames and serving the client. */
async function startServer({ checkout, dist, port, seed, dir }) {
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', join(HARNESS_DIR, 'stage-server.mjs')].concat(
      ['--checkout', checkout, '--seed', String(seed)],
      ['--client', dist]
    ),
    {
      cwd: checkout,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(port),
        GEOROIDS_LOCAL_PLAYGROUND: '1',
        GEOROIDS_WORLD_PATH: join(dir, 'world.sqlite'),
        GEOROIDS_TEST_LOG_DIR: join(dir, 'server-logs'),
        SERVER_LOG_LEVEL: 'warn',
      },
    }
  );
  const serverLog = createWriteStream(join(dir, 'server.log'));
  child.stdout.pipe(serverLog);
  child.stderr.pipe(serverLog);
  await waitForHttp(`http://127.0.0.1:${port}/health`, { label: 'stepped game server' });
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
        await once(child, 'exit');
      }
    },
  };
}

async function post(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  if (!response.ok) {
    throw new Error(`${url}: ${answer.error}`);
  }
  return answer;
}

/** In the page: every word and plate painted on the HUD canvas this frame, in CSS pixels. */
function installHudLog() {
  const log = { words: [], plates: [] };
  window.__hudLog = log;
  const proto = CanvasRenderingContext2D.prototype;
  const hud = (ctx) => ctx.canvas.id === 'gameCanvas';
  const dpr = (ctx) => ctx.canvas.width / ctx.canvas.clientWidth;
  let box = null;
  const extend = (ctx, ...points) => {
    const m = ctx.getTransform();
    const k = dpr(ctx);
    for (const [x, y] of points) {
      const px = (m.a * x + m.c * y + m.e) / k;
      const py = (m.b * x + m.d * y + m.f) / k;
      box ??= [px, py, px, py];
      box = [
        Math.min(box[0], px),
        Math.min(box[1], py),
        Math.max(box[2], px),
        Math.max(box[3], py),
      ];
    }
  };
  const wrap = (name, before) => {
    const native = proto[name];
    proto[name] = function (...args) {
      if (hud(this)) {
        before(this, args);
      }
      return native.apply(this, args);
    };
  };
  wrap('beginPath', () => {
    box = null;
  });
  wrap('moveTo', (ctx, [x, y]) => extend(ctx, [x, y]));
  wrap('lineTo', (ctx, [x, y]) => extend(ctx, [x, y]));
  wrap('roundRect', (ctx, [x, y, w, h]) => extend(ctx, [x, y], [x + w, y + h]));
  wrap('arc', (ctx, [x, y, r]) => extend(ctx, [x - r, y - r], [x + r, y + r]));
  const PLATES = {
    'rgba(0, 0, 6, 0.42)': 'panel',
    'rgba(3, 8, 20, 0.82)': 'name',
    'rgba(3, 6, 16, 0.86)': 'threat',
    'rgba(28, 2, 10, 0.86)': 'threat',
    'rgba(3, 6, 16, 0.94)': 'threat',
    'rgba(4, 8, 20, 0.88)': 'edge',
    'rgba(4, 8, 20, 0.72)': 'edge',
    'rgba(20, 0, 6, 0.92)': 'hull',
    'rgba(20, 10, 2, 0.72)': 'rescue',
  };
  wrap('fill', (ctx) => {
    const style = String(ctx.fillStyle);
    const hit = Object.keys(PLATES).find((ink) => {
      const [r, g, b, a] = ink.match(/[\d.]+/gu).map(Number);
      const have = style.match(/[\d.]+/gu)?.map(Number) ?? [];
      return have[0] === r && have[1] === g && have[2] === b && Math.abs((have[3] ?? 1) - a) < 0.01;
    });
    if (hit !== undefined && box !== null && ctx.globalAlpha > 0.05) {
      log.plates.push([PLATES[hit], ...box.map(Math.round), Number(ctx.globalAlpha.toFixed(2))]);
    }
  });
  wrap('fillText', (ctx, [text, x, y]) => {
    if (ctx.globalAlpha < 0.05) {
      return;
    }
    const m = ctx.getTransform();
    const k = dpr(ctx);
    log.words.push([
      String(text),
      Math.round((m.a * x + m.e) / k),
      Math.round((m.d * y + m.f) / k),
      Math.round((Number.parseFloat(/([\d.]+)px/u.exec(ctx.font)?.[1] ?? '0') * m.a * 10) / k) / 10,
    ]);
  });
}

/** Evaluated in the page each recorded frame: where things are, to check motion against. */
function readFrame() {
  const state = window.__readGameState(700);
  window.__boltIds ??= { of: new WeakMap(), next: 1 };
  const { of } = window.__boltIds;
  const bolts = [];
  const network = window.gameController?.getNetworkManager?.();
  const hud = { words: window.__hudLog.words.splice(0), plates: window.__hudLog.plates.splice(0) };
  for (const { ship } of network?.getAllPlayers?.() ?? []) {
    for (const bolt of ship.lasers ?? []) {
      if (!of.has(bolt)) {
        of.set(bolt, window.__boltIds.next++);
      }
      if (bolt.explodeTime === 0) {
        bolts.push([of.get(bolt), bolt.position.x, bolt.position.y]);
      }
    }
  }
  return (
    state && {
      ship: [state.ship.x, state.ship.y, state.ship.angle, state.ship.health],
      players: state.players.map(({ name, x, y }) => [name, x, y]),
      rocks: state.rocks.map(({ id, x, y, health }) => [id, x, y, health]),
      bolts,
      hud,
      clientTick: network?.netClock?.frame ?? null,
      cues: window.__harnessCues?.cues.length ?? 0,
    }
  );
}

/**
 * How each rock the wingmen were given to mine fared: the hits it took, the frames (counted from
 * the clip's start) of the first and last, the longest wait between two, and when it broke.
 */
function readCrewMining(frames, steps) {
  const targets = new Set(steps.flatMap((step) => (step.fire === true ? step.targets : []) ?? []));
  return Object.fromEntries(
    [...targets].map((name) => {
      const health = frames.map((frame) => frame.staged[name]);
      const hits = health.flatMap((now, at) => (at > 0 && now < health[at - 1] ? [at] : []));
      const gaps = hits.slice(1).map((at, index) => at - hits[index]);
      const broke = health.indexOf(undefined);
      return [
        name,
        {
          hits: hits.length,
          firstHit: hits[0] ?? null,
          lastHit: hits.at(-1) ?? null,
          longestWait: Math.max(0, ...gaps),
          broke: broke < 0 ? null : broke,
        },
      ];
    })
  );
}

/**
 * What the recorded frames say about time: the world's steps, repeated pictures, and whether
 * each bolt flew as far in a frame as in the one before (its speed is its own: a bolt carries
 * its ship's). The page's own simulation counts its steps in `clientTick`.
 */
function readMotion(frames) {
  const pairs = frames.slice(1).map((frame, index) => [frames[index], frame]);
  const lastSteps = new Map();
  let boltSteps = 0;
  const uneven = [];
  for (const [before, after] of pairs) {
    const were = new Map((before.bolts ?? []).map(([id, ...at]) => [id, at]));
    for (const [id, x, y] of after.bolts ?? []) {
      const from = were.get(id);
      if (from === undefined) {
        continue;
      }
      const step = Math.hypot(x - from[0], y - from[1]);
      const last = lastSteps.get(id);
      lastSteps.set(id, step);
      if (last === undefined) {
        continue;
      }
      boltSteps++;
      if (Math.abs(step - last) > last * 0.1) {
        uneven.push({
          frame: after.frame,
          bolt: id,
          last: Number(last.toFixed(3)),
          step: Number(step.toFixed(3)),
        });
      }
    }
  }
  return {
    worldSteps: [...new Set(pairs.map(([before, after]) => after.gameTime - before.gameTime))],
    clientSteps: [
      ...new Set(
        pairs
          .filter(([before]) => before.clientTick != null)
          .map(([before, after]) => after.clientTick - before.clientTick)
      ),
    ],
    samePicture: pairs.filter(([before, after]) => before.hash === after.hash).length,
    boltSteps,
    unevenBoltSteps: uneven,
  };
}

/** Plays frames on every page and the server, and keeps the picture of the ones in the clip. */
class Recorder {
  constructor({ clock, origin, dir, settle, fromFrames, maxFrames, crf, reducedMotion }) {
    Object.assign(this, { clock, origin, dir, settle, fromFrames, maxFrames, crf, reducedMotion });
    this.observerTag = '1';
    this.pilots = [];
    this.owed = {};
    this.stagedAt = null;
    this.firstFrame = null;
    this.frames = [];
    this.costs = [];
  }

  /** A loaded page takes part from the next frame, in tag order whatever loaded first. */
  join(pilot) {
    this.pilots.push(pilot);
    this.pilots.sort((a, b) => Number(a.tag) - Number(b.tag));
  }

  get observer() {
    return this.pilots.find((pilot) => pilot.tag === this.observerTag);
  }

  async playFrame(frame) {
    const started = performance.now();
    const turns = await Promise.all(
      this.pilots.map((pilot) => pilot.play(frame, this.owed[pilot.tag] ?? 0))
    );
    const played = performance.now();
    for (const [index, pilot] of this.pilots.entries()) {
      pilot.errors.push(...turns[index].errors);
    }
    const inClip = this.stagedAt !== null && frame >= this.stagedAt + this.fromFrames;
    const sent = Object.fromEntries(
      this.pilots.map((pilot, index) => [pilot.tag, turns[index].sent])
    );
    const [world, state] = await Promise.all([
      post(`${this.origin}/harness/frame`, { sent }),
      inClip ? this.takePicture() : null,
    ]);
    this.owed = world.owed;
    if (!inClip) {
      this.costs.push({ inClip, total: performance.now() - started });
      return false;
    }
    this.firstFrame ??= frame;
    this.frames.push({
      frame,
      gameTime: world.gameTime,
      staged: world.staged,
      meteors: world.meteors,
      ...state,
    });
    this.costs.push({
      inClip,
      total: performance.now() - started,
      play: played - started,
      pages: turns.map((turn) => Math.round(turn.frameMs)),
      sound: turns.map((turn) => Math.round(turn.soundMs)),
      picture: state.pictureMs,
    });
    return this.frames.length >= this.maxFrames;
  }

  async takePicture() {
    const started = performance.now();
    const state = await this.observer.realPage.evaluate(readFrame);
    const picture = await this.observer.shoot('png');
    const pictureMs = performance.now() - started;
    this.encoder ??= this.startEncoder();
    if (!this.encoder.stdin.write(picture)) {
      await once(this.encoder.stdin, 'drain');
    }
    return { ...state, pictureMs, bytes: picture.length, hash: sha(picture) };
  }

  startEncoder() {
    this.video = join(this.dir, 'video.mp4');
    const encoder = spawn(
      'ffmpeg',
      ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', ...RAW_FPS].concat(
        ['-c:v', 'png', '-i', '-', '-vf', TO_BT709, '-r', String(FPS)],
        ['-c:v', 'libx264', '-preset', 'fast', '-crf', String(this.crf), this.video]
      ),
      { stdio: ['pipe', 'inherit', 'inherit'] }
    );
    this.encoded = once(encoder, 'close');
    return encoder;
  }

  /** The clip: the frames' picture with the page's sound over exactly the same time. */
  async finish(clip) {
    if (this.encoder === undefined) {
      return null;
    }
    this.encoder.stdin.end();
    const [code] = await this.encoded;
    if (code !== 0) {
      throw new Error(`ffmpeg exited ${code}`);
    }
    const from = this.firstFrame / FPS;
    const seconds = this.frames.length / FPS;
    // The sound of the last frame's screen time is rendered by one more frame.
    await this.observer.play(this.clock.frame + 1, 0);
    const sound = sliceSound(await readSteppedAudio(this.observer.realPage), from, from + seconds);
    // The samples as rendered, 32-bit float: AAC hides which ones two takes disagree on.
    const wav = clip.replace(/\.mp4$/u, '.wav');
    writeWav(wav, sound);
    const quiet = ['-y', '-hide_banner', '-loglevel', 'error'];
    const encoding = ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-map_metadata', '-1'];
    run('ffmpeg', [
      ...[...quiet, '-i', this.video, '-i', wav],
      ...['-map', '0:v', '-map', '1:a', ...encoding, '-movflags', '+faststart', clip],
    ]);
    const { samples } = sound;
    const hash = sha(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
    const startEpoch = EPOCH + from * 1000;
    return { seconds, frames: this.frames.length, startEpoch, samples: hash };
  }
}

function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

/** Hashes of every decoded picture and of the decoded sound, to compare two takes. */
function decodedHashes(clip) {
  const hash = (stream) =>
    sha(run('ffmpeg', ['-v', 'error', '-i', clip, '-map', stream, '-f', 'framemd5', '-']).stdout);
  return { video: hash('0:v'), audio: hash('0:a') };
}

function middle(values) {
  return Math.round(values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0);
}

async function record({ name, profile, options, out }) {
  const scenario = scenarios[name];
  const dir = mkdtempSync(join(tmpdir(), 'stepped-'));
  const outDir = ensureDir(join(out, profile));
  const clipsDir = ensureDir(join(outDir, 'clips'));
  const report = { scenario: name, profile, description: scenario.description, steps: [] };
  const started = performance.now();
  const clock = new SteppedClock({ fps: FPS, epoch: EPOCH });
  const server = await startServer({ ...options, dir });
  const machineNow = Date.now;
  const machineFetch = globalThis.fetch;
  const { origin } = server;
  const recorder = new Recorder({ clock, origin, dir, ...options });
  const session = new SteppedSession({
    recorder,
    baseUrl: `${origin}/`,
    observerUrl: `${origin}/?performance=1&renderDpr=2`,
    observerProfile: profile,
    observerKit: scenario.observerKit ?? 'scout',
    wingmanKits: scenario.wingmanKits ?? ['hauler', 'scout'],
    pilots: scenario.pilots ?? options.pilots,
    dpr: options.dpr ?? (profile === 'phone' ? 2 : 1),
    outDir,
    prefix: `${name}--`,
    sound: options.sound,
    ...(options.music === undefined ? {} : { music: options.music }),
  });
  try {
    // The harness's own scripts read the time and wait through these three.
    sleepOn((ms) => clock.sleep(ms));
    Date.now = () => clock.now();
    globalThis.fetch = (...args) => clock.track(machineFetch(...args));
    const work = playScenario({ name, scenario, profile, session, recorder, report, origin });
    await clock.run(work, (frame) => recorder.playFrame(frame));
  } catch (error) {
    report.error = error.stack ?? String(error);
    log(`${name}/${profile} failed: ${error.message}`);
  } finally {
    sleepOn((ms) => new Promise((done) => setTimeout(done, ms)));
    Date.now = machineNow;
    globalThis.fetch = machineFetch;
  }
  try {
    await finishReport({ name, clipsDir, session, recorder, report });
  } catch (error) {
    report.clipError = error.stack ?? String(error);
  }
  await session.close().catch((error) => log(`closing: ${error.message}`));
  await server.stop();
  report.seconds = Math.round((performance.now() - started) / 1000);
  report.probe = globalThis.__probe;
  report.serverLog = readFileSync(join(dir, 'server.log'), 'utf8').slice(-4000);
  rmSync(dir, { recursive: true, force: true });
  return report;
}

/** The scenario as capture.mjs runs it, on the recorder's clock. */
async function playScenario({ name, scenario, profile, session, recorder, report, origin }) {
  await post(`${origin}/harness/scene`, {
    worker: scenario.worker === true,
    spiders: scenario.spiders === true,
    ...(scenario.hazard ? { hazard: scenario.hazard } : {}),
  });
  await session.open();
  const ctx = {
    session,
    observer: session.observer,
    memo: {},
    log,
    capture: (frame) => session.capture(frame),
    mark: (mark) => session.mark(mark),
  };
  if ((scenario.join ?? 'auto') === 'auto') {
    await session.joinAll({ startWingmen: !scenario.stage });
    if (scenario.stage) {
      const scene = scenario.stage(layoutFor(PROFILES[profile], STAGE_ORIGIN));
      ctx.stage = await session.stage(scene, origin);
      await recorder.clock.sleep(recorder.settle * 1000);
      session.startWingmen();
    }
  }
  note(recorder.clock, `${name}/${profile} is staged; recording`);
  session.mark('clip-start');
  recorder.stagedAt = recorder.clock.frame + 1;
  for (const step of scenario.steps) {
    const from = recorder.clock.frame;
    const {
      achieved: _steering,
      reason,
      ...measured
    } = (await actions[step.action](ctx, step)) ?? {};
    report.steps.push({
      action: step.action,
      frames: [from - recorder.stagedAt + 1, recorder.clock.frame - recorder.stagedAt + 1],
      ...measured,
      ...(reason === undefined ? {} : { note: reason }),
    });
    note(recorder.clock, `${step.action} done${reason === undefined ? '' : `: ${reason}`}`);
  }
  session.mark('clip-end');
  if (Number.isFinite(recorder.maxFrames)) {
    // The recorder stops the clock itself once the clip has all its frames.
    const last = recorder.stagedAt + recorder.fromFrames + recorder.maxFrames;
    await recorder.clock.sleep(((last - recorder.clock.frame) * 1000) / FPS);
  }
}

async function finishReport({ name, clipsDir, session, recorder, report }) {
  const clip = join(clipsDir, `${name}.mp4`);
  report.frames = session.frames.map(({ file, ...frame }) => ({
    ...frame,
    file: file.slice(clipsDir.length - 'clips'.length),
  }));
  report.marks = session.marks;
  const crew = [session.observer, ...(session.wingmen ?? [])].filter(Boolean);
  report.pageErrors = Object.fromEntries(crew.map((pilot) => [pilot.name, pilot.errors]));
  const made = await recorder.finish(clip);
  if (made === null) {
    return;
  }
  writeFileSync(
    join(clipsDir, `${name}.frames.jsonl`),
    `${recorder.frames.map((frame) => JSON.stringify(frame)).join('\n')}\n`
  );
  const cueLog = await recorder.observer.realPage.evaluate(() => {
    const { cues, errors, dropped, latency } = window.__harnessCues;
    return { cues, errors, dropped, latency };
  });
  const cues = cuesForClip(cueLog, {
    startEpoch: made.startEpoch,
    durationS: made.seconds,
    heard:
      'Heard sound starts within 2.7 ms of t; do not add the latency below, which is only what the page was told.',
  });
  writeFileSync(cueLogPath(clip), `${JSON.stringify(cues, null, 2)}\n`);
  const { envelope50ms: _envelope, ...audio } = analyzeAudio(clip);
  const shot = recorder.costs.filter((cost) => cost.inClip);
  report.clip = {
    file: `clips/${name}.mp4`,
    ...made,
    bytes: statSync(clip).size,
    decoded: decodedHashes(clip),
    motion: readMotion(recorder.frames),
    crewMining: readCrewMining(recorder.frames, scenarios[name].steps),
    audio,
    cues: cues.cues.length,
  };
  report.cost = {
    framesBeforeClip: recorder.costs.length - shot.length,
    msBeforeClip: middle(recorder.costs.filter((cost) => !cost.inClip).map(({ total }) => total)),
    msPerFrame: middle(shot.map(({ total }) => total)),
    msPlay: middle(shot.map(({ play }) => play)),
    msPicture: middle(shot.map(({ picture }) => picture)),
    msPages: crew.map((_, index) => middle(shot.map(({ pages }) => pages[index]))),
    msSound: middle(shot.map(({ sound }) => sound[0])),
    slowest: Math.round(Math.max(...shot.map(({ total }) => total))),
  };
}

function buildClient(checkout, dir) {
  const dist = join(dir, 'dist');
  log(`building client from ${checkout}`);
  run(
    join(checkout, 'node_modules', '.bin', 'astro'),
    ['build', '--config', 'config/app/astro.ts', '--outDir', dist],
    {
      cwd: checkout,
      env: { ...process.env, VITE_WEBSOCKET_URL: '', ASTRO_TELEMETRY_DISABLED: '1' },
    }
  );
  return dist;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const names = listArg(args.scenarios, ['mine']);
  const profiles = listArg(args.profiles, DEFAULT_PROFILES);
  const unknown = names.find((name) => !Object.hasOwn(scenarios, name));
  if (unknown !== undefined || profiles.some((name) => !CAPTURE_PROFILES.includes(name))) {
    throw new Error(
      `Unknown scenario or profile; profiles: ${CAPTURE_PROFILES.join(', ')}; scenarios: ${Object.keys(scenarios).join(', ')}`
    );
  }
  if (typeof args.out !== 'string') {
    throw new Error('--out is required');
  }
  const out = ensureDir(resolve(args.out));
  const checkout = requireCheckout(args.checkout ?? DEFAULT_CHECKOUT);
  const scratch = mkdtempSync(join(tmpdir(), 'stepped-client-'));
  const seconds = numArg(args['clip-seconds'], Number.POSITIVE_INFINITY);
  const options = {
    checkout,
    dist: typeof args.dist === 'string' ? resolve(args.dist) : buildClient(checkout, scratch),
    port: intArg(args.port, 4330),
    seed: intArg(args.seed, DEFAULT_SEED),
    pilots: intArg(args.pilots, 3),
    dpr: numArg(args.dpr, undefined),
    sound: args['no-sound'] !== true,
    reducedMotion: args['reduced-motion'] === true,
    music: args.music === undefined ? undefined : args.music === 'on',
    settle: numArg(args.settle, 3),
    fromFrames: Math.round(numArg(args['clip-from'], 0) * FPS),
    maxFrames: Math.round(seconds * FPS),
    crf: intArg(args.crf, 14),
  };
  const file = join(out, 'stepped.json');
  const taken = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  let failed = false;
  try {
    for (const profile of profiles) {
      for (const name of names) {
        const report = await record({ name, profile, options, out });
        failed ||= [report.error, report.clipError].some((error) => error !== undefined);
        const at = taken.findIndex((run) => run.scenario === name && run.profile === profile);
        taken.splice(at < 0 ? taken.length : at, at < 0 ? 0 : 1, report);
        writeFileSync(file, `${JSON.stringify(taken, null, 2)}\n`);
        log(`${profile}/${name}: ${JSON.stringify({ ...report.clip, audio: undefined })}`);
        log(`${profile}/${name}: ${JSON.stringify(report.cost)} in ${report.seconds} s`);
        log(report.error ?? report.clipError ?? 'recorded');
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (failed) {
    process.exitCode = 1;
  }
}

exitOnSignals();
main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
