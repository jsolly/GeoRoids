// Drawn-bounds probe: how far a parked crew hull's solid pixels reach from its centre, against
// the hit radius the server collides with, on the WebGL2 renderer and on the Canvas 2D twin.
//
//   node bounds.mjs --client-port 4310 [--kits scout,hauler] [--backends webgl2,canvas2d]
//     [--dpr 4] [--threshold 48] [--ink 40] [--out DIR]
//
// Each case starts a fresh world from the stack's seed with two pilots: an observer and the
// subject flying the kit under test. Both brake; the stage parks the subject 150 east of the
// observer, every rock is cleared, and both wait until the parked hulls settle (deploy
// assembly done, engines idle, camera at rest, so the view is centred on the observer at
// zoom 1). The observer's page is screenshotted with the subject parked, then again with the
// subject moved out of view. Pixels whose largest channel changed by more than `--threshold`
// count as changed: the faint headlight cone (alpha 0.10) and idle engine glow stay below it. A
// ship also lights the contour lines round it, so a pixel already brighter than `--ink` with no
// ship there is floor ink and never counts; a line under the hull only leaves a gap in it. Every
// connected piece of those that reaches within 0.9 hit radii of the subject's centre is hull
// (the name label and health bar change too but lie wholly beyond the hull, and are drawn yellow
// in the mask); the farthest hull pixel, in world units, is the drawn reach.
// The art canon (georoids-art/style-guide.md, "Solid extent") asks for 0.95-1.0 of the hit
// radius; one device pixel of antialiasing is reported beside it as `pixelWorld`.
//
// A bank only rolls a hull about its forward axis, which shortens its sideways reach and
// never lengthens it, so the parked (level) hull is the widest it is ever drawn.
// This is a manual measurement, not a test: it prints numbers and writes the masks it
// measured (`<out>/<backend>-<kit>-mask.png`) for review, and records no verdict.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { launchBrowser } from './browser.mjs';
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

/**
 * Fallback hit radii by kit (shared/shipKits.ts `hullRadiusForKit`), used only when the page
 * does not report the subject's own `ship.r`; a checkout that resizes its hulls reports it.
 */
const HIT_RADIUS = { scout: 15, hauler: 30 };
const OPEN_GROUND = { x: 1800, y: -500 };
const SUBJECT_OFFSET = 150;
const AWAY = { x: OPEN_GROUND.x + 4000, y: OPEN_GROUND.y };

/** Evaluated in the page: decode two PNG screenshots and return the changed pixels near `at`. */
async function changedPixels({ withShip, without, at, reach, inside, threshold, ink }) {
  const decode = async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  };
  const a = await decode(withShip);
  const b = await decode(without);
  const mask = new OffscreenCanvas(a.width, a.height);
  const maskCtx = mask.getContext('2d');
  const out = maskCtx.createImageData(a.width, a.height);
  // Changed pixels, then only the piece joined to the hull's core: the teammate's name label
  // and health bar change too, but they sit apart from the hull, below and above it.
  const changed = new Uint8Array(a.width * a.height);
  for (let i = 0; i < changed.length; i++) {
    const o = i * 4;
    const delta = Math.max(
      Math.abs(a.data[o] - b.data[o]),
      Math.abs(a.data[o + 1] - b.data[o + 1]),
      Math.abs(a.data[o + 2] - b.data[o + 2])
    );
    const floor = Math.max(b.data[o], b.data[o + 1], b.data[o + 2]);
    changed[i] = delta > threshold && floor < ink ? 1 : 0;
    out.data[o] = a.data[o] >> 2;
    out.data[o + 1] = a.data[o + 1] >> 2;
    out.data[o + 2] = a.data[o + 2] >> 2;
    out.data[o + 3] = 255;
  }
  // Split the changed pixels into pieces (two-pixel gaps still join, so an antialiased seam
  // never splits one). A piece that comes within `inside` of the centre is hull; the name label
  // and health bar change too, but they sit wholly beyond it.
  const gap = 2;
  const piece = new Int32Array(changed.length).fill(-1);
  const pieces = [];
  for (let start = 0; start < changed.length; start++) {
    if (!changed[start] || piece[start] >= 0) {
      continue;
    }
    const id = pieces.length;
    const members = [start];
    piece[start] = id;
    let nearest = Number.POSITIVE_INFINITY;
    let farthestHere = 0;
    let farthestPixel = null;
    for (const i of members) {
      const x = i % a.width;
      const y = (i - x) / a.width;
      const distance = Math.hypot(x + 0.5 - at.x, y + 0.5 - at.y);
      nearest = Math.min(nearest, distance);
      if (distance > farthestHere) {
        farthestHere = distance;
        farthestPixel = { x, y };
      }
      for (let dy = -gap; dy <= gap; dy++) {
        for (let dx = -gap; dx <= gap; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= a.width || ny >= a.height) {
            continue;
          }
          const j = ny * a.width + nx;
          if (changed[j] && piece[j] < 0) {
            piece[j] = id;
            members.push(j);
          }
        }
      }
    }
    pieces.push({ nearest, farthest: farthestHere, at: farthestPixel, size: members.length });
  }
  let farthest = 0;
  let farthestAt = null;
  let count = 0;
  for (const entry of pieces) {
    entry.hull = entry.nearest <= inside;
    if (entry.hull) {
      count += entry.size;
      if (entry.farthest > farthest) {
        farthest = entry.farthest;
        farthestAt = entry.at;
      }
    }
  }
  const seen = new Uint8Array(changed.length);
  for (let i = 0; i < changed.length; i++) {
    if (piece[i] >= 0 && pieces[piece[i]].hull) {
      seen[i] = 1;
      out.data[i * 4] = a.data[i * 4];
      out.data[i * 4 + 1] = a.data[i * 4 + 1];
      out.data[i * 4 + 2] = a.data[i * 4 + 2];
    }
  }
  let noise = 0;
  for (let i = 0; i < changed.length; i++) {
    if (changed[i] && !seen[i]) {
      noise++;
      out.data[i * 4] = 255;
      out.data[i * 4 + 1] = 200;
      out.data[i * 4 + 2] = 0;
    }
  }
  maskCtx.putImageData(out, 0, 0);
  if (farthestAt) {
    maskCtx.fillStyle = '#ff00ff';
    maskCtx.fillRect(farthestAt.x - 3, farthestAt.y - 3, 7, 7);
  }
  maskCtx.strokeStyle = '#ff3355';
  maskCtx.beginPath();
  maskCtx.arc(at.x, at.y, reach / 2.5, 0, Math.PI * 2);
  maskCtx.stroke();
  const side = Math.ceil(reach * 2);
  const crop = new OffscreenCanvas(side, side);
  crop.getContext('2d').drawImage(mask, at.x - reach, at.y - reach, side, side, 0, 0, side, side);
  const blob = await crop.convertToBlob({ type: 'image/png' });
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buffer.length; i += 0x8000) {
    binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
  }
  return {
    farthest,
    farthestAt: farthestAt && { dx: farthestAt.x - at.x, dy: farthestAt.y - at.y },
    count,
    noise,
    mask: btoa(binary),
    width: a.width,
    height: a.height,
  };
}

async function stage(serverOrigin, pilots) {
  const response = await fetch(`${serverOrigin}/harness/stage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pilots, rocks: [] }),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`Staging failed: ${body.error ?? response.status}`);
  }
  return body;
}

async function measure({ browser, options, backend, kit, outDir }) {
  const stack = await restartServer(options.clientPort);
  const serverOrigin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${serverOrigin}/harness/scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worker: false, spiders: false }),
  });
  const query = new URLSearchParams({ performance: '1', renderDpr: 'native' });
  if (backend === 'canvas2d') {
    query.set('worldRenderer', 'canvas2d');
  }
  const baseUrl = `${options.baseUrl}?${query}`;
  const profile = {
    label: 'bounds',
    touch: false,
    context: { viewport: { width: 640, height: 520 }, deviceScaleFactor: options.dpr },
    video: null,
  };
  const observer = new Pilot({ browser, profile, name: 'Vega', kit: 'scout', baseUrl, log });
  const subject = new Pilot({
    browser,
    profile: { ...profile, context: { viewport: { width: 640, height: 520 } } },
    name: 'Orion',
    kit,
    baseUrl,
    log,
  });
  try {
    await observer.open();
    await subject.open();
    await Promise.all([observer.title(), subject.title()]);
    for (const pilot of [subject, observer]) {
      await pilot.join({ sound: false, music: false });
      await pilot.skipFlyIn();
      await pilot.brake(true);
    }
    const parked = { x: OPEN_GROUND.x + SUBJECT_OFFSET, y: OPEN_GROUND.y };
    const near = (a, b) => a && Math.hypot(a.x - b.x, a.y - b.y) <= 2;
    const settle = async (subjectAt) => {
      await stage(serverOrigin, { Vega: OPEN_GROUND, Orion: subjectAt });
      await observer.waitFor(
        (view) =>
          near(view?.ship, OPEN_GROUND) &&
          near(
            view.players.find((player) => player.name === 'Orion'),
            subjectAt
          ),
        20_000,
        'the parked crew'
      );
      // Deploy assembly (700 ms), engine wind-down and the camera spring all finish well inside this.
      await sleep(2500);
    };
    await settle(parked);
    const state = await observer.state(0);
    const other = state.players.find((player) => player.name === 'Orion');
    const shot = async () =>
      (
        await observer.page.screenshot({ type: 'png', scale: 'device', animations: 'disabled' })
      ).toString('base64');
    const withShip = await shot();
    await settle(AWAY);
    const without = await shot();
    const dpr = options.dpr;
    const at = {
      x: (state.screen.cx + (other.x - state.ship.x)) * dpr,
      y: (state.screen.cy + (other.y - state.ship.y)) * dpr,
    };
    const hit = Number.isFinite(other?.r) && other.r > 0 ? other.r : HIT_RADIUS[kit];
    const result = await observer.page.evaluate(changedPixels, {
      withShip,
      without,
      at,
      reach: hit * 2.5 * dpr,
      inside: hit * 0.9 * dpr,
      threshold: options.threshold,
      ink: options.ink,
    });
    writeFileSync(join(outDir, `${backend}-${kit}-mask.png`), Buffer.from(result.mask, 'base64'));
    const reach = result.farthest / dpr;
    const row = {
      backend,
      kit,
      hitRadius: hit,
      drawnReach: Number(reach.toFixed(2)),
      ratio: Number((reach / hit).toFixed(3)),
      pixelWorld: Number((1 / dpr).toFixed(3)),
      hullPixels: result.count,
      changedOutside: result.noise,
      farthestPixel: result.farthestAt,
      errors: [...observer.errors, ...subject.errors],
    };
    log(
      `${backend} ${kit}: reach ${row.drawnReach} of hit ${hit} (${row.ratio}), ` +
        `${row.hullPixels} hull px, ${row.changedOutside} changed px apart from the hull`
    );
    return row;
  } finally {
    await subject.close().catch(() => undefined);
    await observer.close().catch(() => undefined);
  }
}

async function main() {
  exitOnSignals();
  const args = parseArgs(process.argv.slice(2));
  const clientPort = intArg(args['client-port'], 4310);
  const options = {
    clientPort,
    baseUrl: `http://127.0.0.1:${clientPort}/`,
    dpr: intArg(args.dpr, 4),
    threshold: intArg(args.threshold, 48),
    ink: intArg(args.ink, 40),
  };
  const outDir = ensureDir(args.out ?? join(DEFAULT_OUT_ROOT, `bounds-${stamp()}`));
  const kits = listArg(args.kits, ['scout', 'hauler']);
  const backends = listArg(args.backends, ['webgl2', 'canvas2d']);
  const { browser } = await launchBrowser();
  const rows = [];
  try {
    for (const backend of backends) {
      for (const kit of kits) {
        rows.push(await measure({ browser, options, backend, kit, outDir }));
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
