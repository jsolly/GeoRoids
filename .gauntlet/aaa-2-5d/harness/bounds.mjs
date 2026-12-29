// Drawn-bounds probe: how far a flying crew hull's solid pixels reach from its centre, and how
// much of its hit circle they cover, against the hit radius the server collides with.
//
//   node stack.mjs start --checkout DIR --client-port 4310 --mode dev
//   node bounds.mjs --client-port 4310 [--kits scout,hauler] [--backends webgl2,canvas2d]
//     [--profiles desktop,phone] [--seconds 90] [--out DIR]
//
// The hull is measured alone, out of a real flight. One pilot weaves round the compass on open
// ground. Every so often the page paints the frame it is about to show four more times with
// nothing in it but the hull: with and without the hull, over a dark ground and over a light
// one. Where the ground does not show through the hull, the hull is solid. Floor lines, name
// tags, exhaust, muzzle flashes and shadows are never in those pictures, and the light a hull
// throws adds as much over either ground, so none of them can count. All four are painted
// inside one frame of the game, so the hull has the same heading, bank and place in each.
//
// A run ends when every one of the eight headings has been seen near level, and a hard bank to
// each side at least three times. It fails if `--seconds` pass first. The art canon
// (georoids-art/style-guide.md, "Solid extent") asks for a reach of 0.95 to 1.0 of the hit
// radius at every heading and bank; `pixel` is the size of one measured pixel in the same unit.
//
// It needs a machine that draws fast: without a graphics card the pages, above all the Canvas 2D
// twin's, draw too few frames to meet every pose in `--seconds`, and the run fails. Use a Mac:
//   remote.mjs play --runner mac --client-port 4310 "--stack-args=--mode dev" ... -- node bounds.mjs ...
//
// It needs a `--mode dev` stack, whose modules the page can import. This is a manual
// measurement, not a test: it prints numbers, writes one picture per kind of pose with the hit
// circle in red and the farthest pixel in magenta, and records no verdict.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { launchBrowser, PROFILES } from './browser.mjs';
import { Pilot } from './pilot.mjs';
import { restartServer } from './stack.mjs';
import {
  DEFAULT_OUT_ROOT,
  ensureDir,
  exitOnSignals,
  intArg,
  listArg,
  log,
  parseArgs,
  sleep,
  stamp,
} from './util.mjs';

const OPEN_GROUND = { x: 1800, y: -500 };
const PILOT = 'Vega';
const DEGREE = Math.PI / 180;
const SECTORS = 8;
/** A hull is level up to the first of these banks, and in a hard one from the second. */
const LEVEL = 4 * DEGREE;
const HARD = 14 * DEGREE;
const HARD_BANKS = 3;
/** Small windows at a high pixel ratio: a Scout's hit radius is then at least 45 pixels. */
const VIEWS = {
  desktop: {
    ...PROFILES.desktop,
    context: { viewport: { width: 640, height: 520 }, deviceScaleFactor: 4 },
  },
  phone: PROFILES.phone,
};

/** Evaluated in the page: from now on `window.__bounds.take({ least, most })` resolves to the
 * next drawn hull whose bank is between the two. */
async function installProbe() {
  const { canvasManager } = await import('/src/rendering/canvasSurface.ts');
  const world = canvasManager.world;
  const present = world.present.bind(world);
  let waiting = null;

  /** The crew's hulls in a frame as [row, bank, pieces still flying in], on either kind of build. */
  const hullsOf = (frame) => {
    if (frame.hulls) {
      return frame.hulls.map((row) => ({ x: row.x, y: row.y, bank: row.bank, spread: row.spread }));
    }
    const stride = frame.meshes.length / frame.capacity.meshes;
    return [...frame.heroRows.subarray(0, frame.heroCount)].map((index) => {
      const row = frame.meshes.subarray(index * stride, (index + 1) * stride);
      return { x: row[0], y: row[1], bank: row[6], spread: row[17] };
    });
  };

  /** Run `body` with `object[name]` replaced, which must exist: a renamed part must fail loudly. */
  const withPart = (object, name, value, body) => {
    if (!(object && name in object)) {
      throw new Error(`bounds.mjs does not know this build: it has no ${name}`);
    }
    const own = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, { value, configurable: true });
    try {
      return body();
    } finally {
      delete object[name];
      if (own) {
        Object.defineProperty(object, name, own);
      }
    }
  };

  const measure = (hud, ratio, now) => {
    const frame = world.frame;
    const ship = window.gameController.getCurrPlayer().ship;
    const [hull, ...others] = hullsOf(frame);
    const { least, most } = waiting.bank;
    if (!hull || hull.spread > 0 || hull.bank < least || hull.bank > most) {
      return null;
    }
    if (others.length > 0) {
      throw new Error('bounds.mjs measures one ship flying alone, and there are more on screen');
    }
    const gl = world.gl !== null;
    const canvas = gl ? world.canvas : hud.canvas;
    const view = frame.view;
    const pixels = (canvas.width / view.width) * view.zoom;
    const hit = ship.r;
    const half = Math.ceil(hit * 1.8 * pixels);
    const centre = {
      x: canvas.width / 2 + (hull.x - view.centerX) * pixels,
      y: canvas.height / 2 + (hull.y - view.centerY) * pixels,
    };
    const left = Math.round(centre.x - half);
    const top = Math.round(centre.y - half);
    const side = half * 2;
    if (left < 0 || top < 0 || left + side > canvas.width || top + side > canvas.height) {
      return null;
    }
    const copy = new OffscreenCanvas(side, side).getContext('2d', { willReadFrequently: true });
    const line = frame.floorLines.slice(0, 12);
    const paint = (light) => {
      const [x, y] = [view.centerX, view.centerY];
      const wide = 2 * Math.max(view.width, view.height);
      frame.floorLines.set([x - wide, y, x + wide, y, wide, 0, light, light, light, 1, 0, 0]);
      present(hud, ratio, now);
      copy.clearRect(0, 0, side, side);
      copy.drawImage(canvas, left, top, side, side, 0, 0, side, side);
      return copy.getImageData(0, 0, side, side);
    };
    const over = () => [paint(0), paint(0.4)];
    const bare = {
      contours: [],
      floor: null,
      floorLineCount: 1,
      // Relics, crates and other crafts' parts: a hull drawn as a mesh is moved into row 0.
      meshCount: frame.hulls ? 0 : 1,
      rockCount: 0,
      lineCount: 0,
      ribbonSegmentCount: 0,
      surgeCount: 0,
      floorLightCount: 0,
      floorFlashCount: 0,
      burstLightCount: 0,
      headlightCount: 0,
    };
    const only = (parts, body) =>
      Object.entries(parts).reduceRight(
        (inner, [name, value]) =>
          () =>
            withPart(frame, name, value, inner),
        body
      )();
    const hullFirst = (body) => {
      if (frame.hulls) {
        return body();
      }
      const stride = frame.meshes.length / frame.capacity.meshes;
      const row = frame.heroRows[0];
      const first = frame.meshes.slice(0, stride);
      frame.meshes.copyWithin(0, row * stride, (row + 1) * stride);
      frame.heroRows[0] = 0;
      try {
        return body();
      } finally {
        frame.meshes.set(first);
        frame.heroRows[0] = row;
      }
    };
    const none = frame.hulls ? { hulls: [] } : { heroCount: 0, meshCount: 0 };
    const noShadow = (body) =>
      gl
        ? withPart(world.gl.heroes, 'drawShadows', () => 0, body)
        : withPart(world.twin, 'paintShadows', () => undefined, body);
    // The shade a ship flies in (absent from older builds) dims the ground, so it would read as hull.
    const [shader, pool] = gl ? [world.gl.heroes, 'drawPools'] : [world.twin.hulls, 'paintPools'];
    const noPool = (body) =>
      shader && pool in shader ? withPart(shader, pool, () => 0, body) : body();
    const noSparks = (body) =>
      withPart(frame.particles, 'spawned', 0, () =>
        gl ? body() : withPart(world.twin, 'paintParticles', () => undefined, body)
      );
    const [with_, without] = noShadow(() =>
      noPool(() =>
        noSparks(() => hullFirst(() => [only(bare, over), only({ ...bare, ...none }, over)]))
      )
    );
    frame.floorLines.set(line);

    const sum = ({ data }, o) => data[o] + data[o + 1] + data[o + 2];
    const picture = new ImageData(side, side);
    let farthest = { reach: 0, x: 0, y: 0 };
    let covered = 0;
    let edge = 0;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const o = (y * side + x) * 4;
        const ground = sum(without[1], o) - sum(without[0], o);
        if (ground < 90) {
          throw new Error(`The light ground is only ${ground} of 765 brighter than the dark one`);
        }
        const solid = 1 - (sum(with_[1], o) - sum(with_[0], o)) / ground;
        const distance = Math.hypot(left + x + 0.5 - centre.x, top + y + 0.5 - centre.y);
        covered += Math.min(1, Math.max(0, solid));
        const shown = solid >= 0.5 ? 1 : 0.35;
        for (let c = 0; c < 3; c++) {
          picture.data[o + c] = with_[1].data[o + c] * shown;
        }
        picture.data[o + 3] = 255;
        if (solid >= 0.5) {
          // The pixel's own coverage says how far across it the edge runs.
          const reach = distance + Math.min(1, solid) - 0.5;
          if (reach > farthest.reach) {
            farthest = { reach, x, y };
          }
          edge += x === 0 || y === 0 || x === side - 1 || y === side - 1 ? 1 : 0;
        }
      }
    }
    const unread =
      farthest.reach === 0 || edge > 0
        ? `The hull could not be read: ${edge} solid pixels on the picture's edge`
        : null;
    return {
      unread,
      heading: -ship.angle,
      bank: hull.bank,
      hit,
      ratio: farthest.reach / pixels / hit,
      fill: covered / (Math.PI * (hit * pixels) ** 2),
      pixel: 1 / pixels / hit,
      offset: Math.hypot(hull.x - ship.position.x, hull.y - ship.position.y) / hit,
      zoom: view.zoom,
      backend: gl ? 'webgl2' : 'canvas2d',
      picture: () => {
        copy.putImageData(picture, 0, 0);
        copy.lineWidth = 2;
        copy.strokeStyle = '#ff3355';
        copy.beginPath();
        copy.arc(centre.x - left, centre.y - top, hit * pixels, 0, Math.PI * 2);
        copy.stroke();
        copy.fillStyle = '#ff00ff';
        copy.fillRect(farthest.x - 3, farthest.y - 3, 7, 7);
        return copy.canvas.convertToBlob({ type: 'image/png' });
      },
    };
  };

  world.present = (hud, ratio, now) => {
    if (waiting) {
      try {
        const pose = measure(hud, ratio, now);
        if (pose) {
          waiting.resolve(pose);
          waiting = null;
        }
      } catch (error) {
        waiting.reject(error);
        waiting = null;
      }
    }
    return present(hud, ratio, now);
  };
  window.__bounds = {
    take: async (bank) => {
      const { picture, ...pose } = await new Promise((resolve, reject) => {
        waiting = { resolve, reject, bank };
      });
      const bytes = new Uint8Array(await (await picture()).arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return { ...pose, picture: btoa(binary) };
    },
  };
}

async function openGround(clientPort) {
  const stack = await restartServer(clientPort);
  if (stack.mode !== 'dev') {
    throw new Error('bounds.mjs needs a stack started with --mode dev');
  }
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  const post = async (path, body) => {
    const response = await fetch(`${origin}/harness/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`/harness/${path} answered ${response.status}: ${await response.text()}`);
    }
  };
  await post('scene', { worker: false, spiders: false });
  return () => post('stage', { pilots: { [PILOT]: OPEN_GROUND }, rocks: [] });
}

const poseKind = ({ heading, bank }) => {
  if (Math.abs(bank) >= HARD) {
    return bank > 0 ? 'left' : 'right';
  }
  if (Math.abs(bank) > LEVEL) {
    return 'leaning';
  }
  const turn = heading / (2 * Math.PI);
  return `level-${(Math.round((turn - Math.floor(turn)) * SECTORS) % SECTORS) * (360 / SECTORS)}`;
};

/** Every kind of pose a run needs, and how many of each. */
const NEEDED = new Map([
  ...Array.from({ length: SECTORS }, (_, i) => [`level-${(i * 360) / SECTORS}`, 1]),
  ['left', HARD_BANKS],
  ['right', HARD_BANKS],
]);

/** Fly until every kind of pose has been measured: straight at each heading, then hard turns. */
async function flight(pilot, seconds, outDir) {
  const poses = [];
  const missing = () =>
    [...NEEDED]
      .filter(([kind, n]) => poses.filter((pose) => pose.kind === kind).length < n)
      .map(([kind]) => kind);
  const deadline = Date.now() + seconds * 1000;
  const take = (bank) => pilot.page.evaluate((within) => window.__bounds.take(within), bank);
  // Steered again and again, because the hull moves on the screen under a finger that rests.
  const fly = async (headingFrom, ms) => {
    const until = Date.now() + ms;
    do {
      const state = await pilot.state(0);
      const heading = headingFrom(-state.ship.angle);
      await pilot.steerToward(state, {
        x: state.ship.x + Math.cos(heading) * 200,
        y: state.ship.y + Math.sin(heading) * 200,
      });
      await sleep(50);
    } while (Date.now() < until);
  };
  for (let turn = 0; missing().length > 0; turn++) {
    if (Date.now() > deadline) {
      const seen = poses.map(
        ({ heading, bank }) => `${Math.round(heading / DEGREE)}/${Math.round(bank / DEGREE)}`
      );
      throw new Error(
        `After ${seconds} s these poses were never seen: ${missing().join(', ')}; ` +
          `heading/bank in degrees of the ${poses.length} that were: ${seen.join(' ')}. ` +
          'A machine with no graphics card is too slow for this: run it on a Mac'
      );
    }
    const kinds = missing();
    const kind = kinds[turn % kinds.length];
    let pose;
    if (kind.startsWith('level-')) {
      const heading = Number(kind.slice('level-'.length)) * DEGREE;
      await fly(() => heading, 900);
      pose = await take({ least: -LEVEL, most: LEVEL });
    } else {
      // The page measures the first hull it sees in the bank, while the pointer keeps a third of
      // a turn ahead of the nose to hold it there.
      const side = kind === 'right' ? 1 : -1;
      const banked = side > 0 ? { least: -2, most: -HARD } : { least: HARD, most: 2 };
      const taken = take(banked).then((found) => {
        pose = found;
      });
      while (!pose && Date.now() < deadline) {
        await fly((heading) => heading + side * 120 * DEGREE, 0);
        await Promise.race([taken, sleep(0)]);
      }
      if (!pose) {
        continue;
      }
    }
    if (pose.unread) {
      const path = join(outDir, 'unread.png');
      writeFileSync(path, Buffer.from(pose.picture, 'base64'));
      throw new Error(`${pose.unread}; see ${path}`);
    }
    poses.push({ ...pose, kind: poseKind(pose) });
  }
  return poses;
}

async function measure({ browser, options, backend, kit, view, outDir }) {
  const park = await openGround(options.clientPort);
  const query = new URLSearchParams({ performance: '1', renderDpr: 'native' });
  if (backend === 'canvas2d') {
    query.set('worldRenderer', 'canvas2d');
  }
  const pilot = new Pilot({
    browser,
    profile: VIEWS[view],
    name: PILOT,
    kit,
    baseUrl: `http://127.0.0.1:${options.clientPort}/?${query}`,
    log,
  });
  try {
    await pilot.open();
    await pilot.title();
    await pilot.join({ sound: false, music: false });
    await pilot.skipFlyIn();
    await park();
    await pilot.page.evaluate(installProbe);
    const poses = await flight(pilot, options.seconds, outDir);
    const drawnBy = new Set(poses.map((pose) => pose.backend));
    if (drawnBy.size !== 1 || !drawnBy.has(backend)) {
      throw new Error(`Asked for ${backend}, but the page drew with ${[...drawnBy].join(' and ')}`);
    }
    const saved = new Set();
    for (const pose of poses) {
      if (!saved.has(pose.kind)) {
        saved.add(pose.kind);
        const name = `${view}-${backend}-${kit}-${pose.kind}.png`;
        writeFileSync(join(outDir, name), Buffer.from(pose.picture, 'base64'));
      }
    }
    const range = (kinds, field) => {
      const values = poses.filter(({ kind }) => kinds(kind)).map((pose) => pose[field]);
      return [Math.min(...values), Math.max(...values)].map((value) => Number(value.toFixed(3)));
    };
    const level = (kind) => kind.startsWith('level-');
    const banked = (kind) => kind === 'left' || kind === 'right';
    const row = {
      view,
      backend,
      kit,
      hitRadius: poses[0].hit,
      level: { ratio: range(level, 'ratio'), fill: range(level, 'fill') },
      banked: { ratio: range(banked, 'ratio'), fill: range(banked, 'fill') },
      all: { ratio: range(() => true, 'ratio'), fill: range(() => true, 'fill') },
      deepestBankDegrees: Math.round(Math.max(...poses.map((p) => Math.abs(p.bank))) / DEGREE),
      pixel: range(() => true, 'pixel')[1],
      offCentre: range(() => true, 'offset')[1],
      poses: poses.map(({ picture, unread, ...pose }) => pose),
      errors: pilot.errors,
    };
    const text = ([least, most]) => `${least} to ${most}`;
    log(
      `${view} ${backend} ${kit}: reach ${text(row.level.ratio)} of the hit radius level, ` +
        `${text(row.banked.ratio)} banked up to ${row.deepestBankDegrees} degrees; ` +
        `covers ${text(row.all.fill)} of the hit circle; ${poses.length} poses, ` +
        `pixel ${row.pixel}, drawn up to ${row.offCentre} off the hit circle's centre`
    );
    return row;
  } finally {
    await pilot.close().catch(() => undefined);
  }
}

async function main() {
  exitOnSignals();
  const args = parseArgs(process.argv.slice(2));
  const options = {
    clientPort: intArg(args['client-port'], 4310),
    seconds: intArg(args.seconds, 90),
  };
  const outDir = ensureDir(args.out ?? join(DEFAULT_OUT_ROOT, `bounds-${stamp()}`));
  const { browser } = await launchBrowser();
  const rows = [];
  try {
    for (const view of listArg(args.profiles, Object.keys(VIEWS))) {
      for (const backend of listArg(args.backends, ['webgl2', 'canvas2d'])) {
        for (const kit of listArg(args.kits, ['scout', 'hauler'])) {
          rows.push(await measure({ browser, options, backend, kit, view, outDir }));
        }
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(
    join(outDir, 'bounds.json'),
    `${JSON.stringify({ verdict: 'none', rows }, null, 2)}\n`
  );
  log(`wrote ${join(outDir, 'bounds.json')}`);
}

await main();
