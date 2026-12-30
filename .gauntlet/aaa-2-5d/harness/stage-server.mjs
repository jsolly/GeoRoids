// The harness's game server: the checkout's own createServerInstance on the realtime loop,
// started from a fixed seed, plus two loopback-only routes that stage a scenario's world.
//
//   node --import tsx stage-server.mjs --checkout DIR --seed N
//   (cwd = the checkout; PORT, NODE_ENV, GEOROIDS_* as server.ts reads them)
//   --client DIR   also serve the built client in DIR and hold the world still: it moves one
//                  60th of a second for each POST /harness/frame (stepped.mjs)
//
//   POST /harness/scene  { worker, spiders }   before anyone joins: the world's standing rules
//   POST /harness/stage  { pilots, rocks, holdField, satelliteFor, cargo, hulls, rolyPolys }
//                                              after the crew joined: place everything, now
//   POST /harness/wreck  { pilot }             destroy that pilot's ship by one blow, as a rock does
//   POST /harness/crew   { pilots }            where the server has each named pilot, and the
//                                              bodies its hull touches
//
// A stage runs between two frames (the HTTP handler and the game loop share one thread), so
// every pilot, rock and pickup moves at once. It uses the engine's test hooks only:
// placeActorForTesting puts a pilot down at rest with a new motion epoch (the page snaps to
// it), the asteroid field wakes the sectors around the placed pilots and every awake rock is
// removed, then the scene's rocks are inserted. A removed rock regrows only beyond
// REGROWTH_HIDDEN_DISTANCE (2,800) of every pilot; a scene that must hold only its own rocks
// for its whole run (`holdField`) also holds the field's once-a-second step, so no sector wakes,
// regrows or recovers a belt slot after the stage and nothing the harness did not place enters
// the action however far the crew flies or however long it plays. Loot is cleared and satellite
// pickups are parked far away, as the server scenarios' test world does. A scene whose rocks
// overlap a hull or each other is refused, by name, before anything moves: the game eases the hull
// off the rock, at once or when its spawn protection ends, so the pilot would not stay on its spot.
// The serve.mjs client proxy does not forward /harness/, so only the harness (on loopback)
// reaches these routes.

import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './util.mjs';

const args = parseArgs(process.argv.slice(2));
const checkout = String(args.checkout);
const seed = Number(args.seed);
if (!Number.isSafeInteger(seed)) {
  throw new Error('--seed must be an integer');
}

const fromCheckout = (path) => import(pathToFileURL(join(checkout, path)).href);
const { readServerConfiguration } = await fromCheckout('server/configuration.ts');
const { createServerInstance } = await fromCheckout('server/createServer.ts');
const { sectorDeposits } = await fromCheckout('server/world/depositLayout.ts');
const { hullRadiusForKit } = await fromCheckout('shared/shipKits.ts');
const { parkSatellitePickups } = await fromCheckout('scripts/harness/satellitePickups.ts');
const { METEOR } = await fromCheckout('shared/meteors.ts');
const { rockMiningHealth, takesManyLaserHits } = await fromCheckout('shared/asteroidScale.ts');
const { legacyWorldDigest, migrateCooperativeWorld } = await fromCheckout(
  'server/world/cooperativeSchema.ts'
);

const configuration = readServerConfiguration();
const stepped = typeof args.client === 'string';
const server = createServerInstance({
  port: configuration.port,
  nodeEnv: configuration.nodeEnv,
  localPlayground: configuration.localPlayground,
  worldPath: process.env.GEOROIDS_WORLD_PATH,
  seed,
  ...(stepped ? { loop: 'manual', serveClientFrom: args.client, debugReports: false } : {}),
});
const engine = server.gameEngine;

/** Where parked satellite pickups wait: far outside every staged scene. */
const PICKUP_PARKING = { x: 20_000, y: 20_000 };

/** The fields of a plain deposit; a row with any other (a phenomenon, rider, glowtoy) is special. */
const PLAIN_FIELDS = new Set([
  'id',
  'position',
  'velocity',
  'size',
  'material',
  'health',
  'maxHealth',
  'rotation',
  'angularVelocity',
  'jaggedness',
  'vertices',
  'offsets',
]);

/**
 * Natural outlines for staged rocks, by material: the plain deposits of this seed's sectors
 * around the origin, in a fixed order, so a staged rock looks like the field's own rocks and
 * the same on every run.
 */
function outlines() {
  const byMaterial = new Map();
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      for (const row of sectorDeposits(seed, x, y)) {
        if (!Object.keys(row).every((key) => PLAIN_FIELDS.has(key))) {
          continue;
        }
        const list = byMaterial.get(row.material) ?? [];
        list.push(row);
        byMaterial.set(row.material, list);
      }
    }
  }
  return byMaterial;
}
const OUTLINES = outlines();

/**
 * A rock of the scene: a natural outline of its material at the size and place asked, at rest
 * unless the entry gives it a `velocity` or `spin`.
 */
function stagedRock(entry) {
  const choices = OUTLINES.get(entry.material);
  if (!choices?.length) {
    throw new Error(`No natural ${entry.material} outline in seed ${seed}`);
  }
  const look = choices[(entry.look ?? 0) % choices.length];
  // A checkout without this rule by name is not checked.
  if (entry.health !== undefined && takesManyLaserHits?.(entry) === false) {
    throw new Error(
      `${entry.name}: ${entry.material} of size ${entry.size} breaks on its first bolt whatever its health; stage metal or a larger rock`
    );
  }
  // The outline is borrowed from a rock of another size; its health is not.
  const maxHealth = entry.health ?? rockMiningHealth?.(entry) ?? look.health;
  // Optional `damage` (0 to 1): the share of its health the rock has already lost.
  const health = Math.max(1, Math.round(maxHealth * (1 - (entry.damage ?? 0))));
  return {
    id: `stage-${entry.name}`,
    position: { x: entry.at.x, y: entry.at.y },
    // Optional drift (world units a frame) and spin (radians a frame); absent, it rests.
    velocity: { x: entry.velocity?.x ?? 0, y: entry.velocity?.y ?? 0 },
    size: entry.size,
    material: look.material,
    health,
    maxHealth,
    rotation: look.rotation,
    angularVelocity: entry.spin ?? 0,
    jaggedness: look.jaggedness,
    vertices: look.vertices,
    offsets: [...look.offsets],
    // Optional `ore`: what the rock is worth at a furnace. Without it the id decides, as in the
    // field, and two rocks in three turn out barren. Optional `surveyedBy`: the names of the
    // pilots whose scan found it, who are paid for it too.
    ...(entry.ore === undefined ? {} : { ore: entry.ore }),
    ...(entry.surveyedBy === undefined
      ? {}
      : { surveyedBy: entry.surveyedBy.map((name) => humanByName(name).id) }),
  };
}

function humanByName(name) {
  const matches = engine.getAllPlayers().filter((actor) => actor.name === name && actor.ws);
  if (matches.length !== 1) {
    throw new Error(`Expected one connected pilot named ${name}, found ${matches.length}`);
  }
  return matches[0];
}

/** Replace one frame step of the engine with nothing, loudly if the engine has changed shape. */
function holdFrameStep(owner, label) {
  if (typeof owner?.advance !== 'function') {
    throw new Error(`The engine has no ${label} frame step to hold; update stage-server.mjs`);
  }
  owner.advance = () => undefined;
}

/**
 * The world's standing rules, set before the first pilot joins. Unless the scene asks for
 * them, it has no AI Worker (it arrives five seconds into an inhabited world and flies among
 * the rocks) and no spiders (nest guards wake around rocks near a pilot and bite hulls and tow
 * lines; roamers and belt crawlers follow). Each is held at its one frame step, BotFleet.advance
 * and SpiderField.advance, so neither is ever made; with `holdFieldStep` below, these are the
 * only engine internals the harness reaches.
 */
const HALF_HOUR_MS = 30 * 60_000;
const HAZARD_ACTIVE_MS = 3 * 60_000;
/** How long before its hazard moment a scene waits for its crew: far from any active window. */
const HAZARD_WAIT_MS = 10 * 60_000;

/** The server time a live scene with a hazard has to be at when it is staged; else null. */
let hazardMoment = null;

/**
 * Move the server clock on to `at`. Forward only: the game refuses a clock that goes back. The
 * loop then counts from there, or it would try to catch up on the time skipped.
 */
function moveClockTo(at) {
  engine.serverClock.wallOriginMs += at - engine.getServerTime();
  engine.clockPrimed = false;
}

/**
 * Optional `hazard {kind: 'meteors'|'swarm', endsInMs}`: turn the cooperative campaign on and
 * have the stage be `endsInMs` before that kind's next active window ends, so the HUD's event
 * line counts it down and meteors fall. Windows alternate by UTC half hour
 * (shared/worldHazards.ts); pages follow the server's clock through the time every frame carries.
 * A live crew can take half a minute to join, and a countdown that ran meanwhile had meteors wreck
 * the pilots before the clip began. So on the realtime loop the clock first moves to ten minutes
 * short of that moment, and the stage moves it the rest of the way. A stepped crew joins in under a
 * second, so its clock goes there at once: the hazard scenes are tuned to the storm this opens, and
 * one that opened at the stage would aim each meteor at another pilot.
 */
async function startHazard(hazard) {
  if (hazard.kind !== 'meteors' && hazard.kind !== 'swarm') {
    throw new Error(`Unknown hazard ${hazard.kind}`);
  }
  const clock = engine.serverClock;
  if (typeof clock?.wallOriginMs !== 'number' || engine.cooperative?.activated === undefined) {
    throw new Error(
      'The engine has no server clock or campaign to stage a hazard; update stage-server.mjs'
    );
  }
  // The game saves this world from a thread of its own, and the migration refuses a file that
  // changes under it: let the save under way end. The next one starts in a later task.
  await engine.checkpointer.whenIdle();
  const now = engine.getServerTime();
  let start = Math.ceil(now / HALF_HOUR_MS) * HALF_HOUR_MS;
  if ((Math.floor(start / HALF_HOUR_MS) % 2 === 0) !== (hazard.kind === 'swarm')) {
    start += HALF_HOUR_MS;
  }
  // The campaign saves into its own tables: migrate and activate the disposable world file the
  // way scripts/migrate-cooperative-world.ts does, before the engine checkpoints a campaign row.
  // The timeout is for that thread's own start, when it opens the file.
  const db = new DatabaseSync(process.env.GEOROIDS_WORLD_PATH, { timeout: 10_000 });
  try {
    migrateCooperativeWorld(db, legacyWorldDigest(db));
    db.exec('UPDATE cooperative_schema SET activated=1 WHERE version=1');
  } finally {
    db.close();
  }
  const moment = start + HAZARD_ACTIVE_MS - (hazard.endsInMs ?? 35_000);
  if (stepped) {
    moveClockTo(moment);
  } else {
    hazardMoment = moment;
    while (hazardMoment - HAZARD_WAIT_MS < now) {
      hazardMoment += 2 * HALF_HOUR_MS;
    }
    moveClockTo(hazardMoment - HAZARD_WAIT_MS);
  }
  engine.cooperative.enabled = true;
  if (hazard.bearings !== undefined) {
    aimMeteors(hazard);
  }
  return { kind: hazard.kind, serverTime: engine.getServerTime() };
}

/**
 * Optional `bearings` (degrees on the screen, 0 = east, 90 = south) of a meteor hazard: in place
 * of the storm's own meteors, one falls on `target` from each bearing in turn, `gapMs` apart from
 * the stage on, and the target's hull is whole again before each.
 */
let aimedFrom = null;
function aimMeteors({ bearings, target, gapMs = 3600 }) {
  const { hazards } = engine;
  const advance = hazards.advance.bind(hazards);
  let sent = 0;
  hazards.advance = (now) => {
    advance(now);
    hazards.meteors = hazards.meteors.filter(({ id }) => id.startsWith('meteor:aimed:'));
    if (aimedFrom === null || sent >= bearings.length || now < aimedFrom + sent * gapMs) {
      return;
    }
    const pilot = humanByName(target);
    engine.updatePlayer(pilot.id, { health: pilot.maxHealth ?? 100 });
    const angle = (bearings[sent] * Math.PI) / 180;
    sent += 1;
    hazards.meteors.push({
      id: `meteor:aimed:${sent}`,
      position: {
        x: pilot.position.x + Math.cos(angle) * METEOR.spawnDistance,
        y: pilot.position.y + Math.sin(angle) * METEOR.spawnDistance,
      },
      velocity: { x: -Math.cos(angle) * METEOR.speed, y: -Math.sin(angle) * METEOR.speed },
      expiresAt: now + METEOR.lifetimeMs,
    });
  };
}

async function applyScene(scene) {
  if (scene.worker !== true) {
    holdFrameStep(engine.bots, 'AI fleet');
  }
  if (scene.spiders !== true) {
    holdFrameStep(engine.spiderField, 'spider field');
    engine.spiderField.clear();
  }
  const hazard = scene.hazard ? await startHazard(scene.hazard) : null;
  return { worker: scene.worker === true, spiders: scene.spiders === true, hazard };
}

/**
 * Hold the asteroid field's once-a-second step (`AsteroidField.advanceRegions`: wake sectors
 * round the pilots, regrow mined deposits out of sight, recover belt slots), so the staged
 * rocks are the only rocks for the rest of the run. The sectors the stage woke stay awake, so
 * a checkpoint never puts a staged rock to sleep while it stays within 2,800 of where the crew
 * was placed.
 */
function holdFieldStep() {
  const field = engine.asteroidField;
  if (typeof field?.advanceRegions !== 'function') {
    throw new Error('The engine has no asteroid field step to hold; update stage-server.mjs');
  }
  field.advanceRegions = () => undefined;
}

/** Store a parked satellite with `actor`; the server's next frame puts it into orbit. */
function giveSatellite(actor) {
  const pickups = engine.satellitePickupManager;
  if (!pickups.getAllPickups().some(({ id }) => pickups.collect(id, actor) !== null)) {
    throw new Error(`No loose satellite for ${actor.name}`);
  }
}

const spot = ({ x, y }) => `(${x.toFixed(2)}, ${y.toFixed(2)})`;

/** How far apart two round bodies' edges are; below zero they overlap. */
function gapBetween(a, b) {
  return Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) - a.radius - b.radius;
}

/** Refuse a scene whose rocks overlap a pilot's hull or each other. Ships pass through ships. */
function requireClearOfRocks(hulls, rocks) {
  const overlaps = rocks.flatMap((rock, index) =>
    [...hulls, ...rocks.slice(0, index)]
      .map((body) => ({ body, gap: gapBetween(body, rock) }))
      .filter(({ gap }) => gap < 0)
      .map(
        ({ body, gap }) =>
          `${body.name} cannot rest at ${spot(body.at)}: rock ${rock.name} (radius ${rock.radius}) at ${spot(rock.at)} overlaps it by ${(-gap).toFixed(1)}`
      )
  );
  if (overlaps.length > 0) {
    throw new Error(overlaps.join('; '));
  }
}

/** A hull this close to a rock is held off by it (the game leaves a resting overlap of 0.25). */
const TOUCHING = 1;

/** Where the server has each named pilot; null for one whose page is not connected. */
function readCrew({ pilots }) {
  const rocks = engine.asteroidManager.getAllAsteroids().map((rock) => ({
    name: rock.id,
    at: rock.position,
    radius: rock.size,
  }));
  return Object.fromEntries(
    pilots.map((name) => {
      const actor = engine.getAllPlayers().find((player) => player.name === name && player.ws);
      if (actor === undefined) {
        return [name, null];
      }
      const hull = {
        at: actor.position,
        radius: hullRadiusForKit(actor.kitId),
      };
      const touching = rocks
        .filter((rock) => gapBetween(hull, rock) < TOUCHING)
        .map((rock) => `rock ${rock.name} (radius ${rock.radius}) at ${spot(rock.at)}`);
      const { x, y } = actor.position;
      const protectedFrames = actor.spawnProtectionTimer ?? 0;
      return [
        name,
        {
          x,
          y,
          kit: actor.kitId,
          protectedFrames,
          onRail: actor.contourLock !== null,
          touching,
        },
      ];
    })
  );
}

/** The staged rocks' ids by the scene's names for them. */
let stagedIds = {};

/** Each staged rock's health by name; a rock that broke is missing. */
function stagedHealth() {
  return Object.fromEntries(
    Object.entries(stagedIds).flatMap(([name, id]) => {
      const rock = engine.asteroidManager.getAsteroid(id);
      return rock ? [[name, rock.health]] : [];
    })
  );
}

/** Optional `rolyPolys [{x, y}]`: the only roly-polys awake now, each walking from its spot. */
function placeRolyPolys(spots) {
  const animals = engine.rolyPolys?.animals;
  if (!(animals instanceof Map)) {
    throw new Error('The engine has no roly-polys to place; update stage-server.mjs');
  }
  animals.clear();
  for (const [index, { x, y }] of spots.entries()) {
    const id = `roly-poly:stage-${index}`;
    animals.set(id, {
      state: { id, position: { x, y }, velocity: { x: 0, y: 0 }, phase: 'walking' },
      rollsUntil: 0,
      direction: 1,
    });
  }
}

/** Place the crew, clear the sky, insert the scene's rocks; all between two frames. */
function applyStage(stage) {
  const crew = Object.entries(stage.pilots ?? {}).map(([name, at]) => {
    const actor = humanByName(name);
    return { name, at, radius: hullRadiusForKit(actor.kitId), actor };
  });
  requireClearOfRocks(
    crew,
    (stage.rocks ?? []).map(({ name, at, size }) => ({
      name,
      at,
      radius: size,
    }))
  );
  if (hazardMoment !== null) {
    if (engine.getServerTime() > hazardMoment) {
      throw new Error('The crew took longer to join than the scene waits for its hazard');
    }
    moveClockTo(hazardMoment);
    hazardMoment = null;
  }
  const now = engine.getServerTime();
  const pilots = {};
  for (const { name, at, actor } of crew) {
    if (!engine.playerMotion.placeActorForTesting(actor.id, at, now)) {
      throw new Error(`${name} could not be placed`);
    }
    if (stage.joinProtection === false) {
      engine.updatePlayer(actor.id, { spawnProtectionTimer: 0 });
    }
    // Optional `cargo {name: ore}`: ore already in that pilot's hold, so a hit has a load to spill.
    if (stage.cargo?.[name] !== undefined) {
      engine.updatePlayer(actor.id, { cargo: stage.cargo[name] });
    }
    // Optional `hulls {name: share}`: how much of that pilot's hull is left (0 to 1).
    if (stage.hulls?.[name] !== undefined) {
      engine.updatePlayer(actor.id, {
        health: Math.max(1, Math.round((actor.maxHealth ?? 100) * stage.hulls[name])),
      });
    }
    pilots[name] = { id: actor.id, x: at.x, y: at.y };
  }
  engine.asteroidField.ensure();
  for (const existing of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(existing.id);
  }
  if (stage.holdField === true) {
    holdFieldStep();
  }
  const rocks = {};
  for (const entry of stage.rocks ?? []) {
    const row = stagedRock(entry);
    engine.asteroidLifecycle.insert(row);
    rocks[entry.name] = {
      id: row.id,
      x: row.position.x,
      y: row.position.y,
      r: row.size,
      material: row.material,
      health: row.health,
    };
  }
  aimedFrom = now + 1000;
  stagedIds = Object.fromEntries(Object.entries(rocks).map(([name, { id }]) => [name, id]));
  engine.lootManager.clear();
  parkSatellitePickups(engine.satellitePickupManager, PICKUP_PARKING);
  if (stage.rolyPolys !== undefined) {
    placeRolyPolys(stage.rolyPolys);
  }
  if (stage.satelliteFor !== undefined) {
    giveSatellite(humanByName(stage.satelliteFor));
  }
  return {
    seed,
    gameTime: engine.getDiagnostics().gameTime,
    pilots,
    rocks,
    rolyPolys: stage.rolyPolys ?? [],
    holdField: stage.holdField === true,
  };
}

/** The last is how 127.0.0.1 reads on a machine with IPv6, where the server listens on both. */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** What each stepped page's game sockets carried, by the tag they name (stepped-page.mjs). */
const wires = new Map();
function wireOf(tag) {
  const wire = wires.get(tag) ?? { inbox: [], arrived: 0, sent: 0, sending: 0, wake: null };
  wires.set(tag, wire);
  return wire;
}

/**
 * Hold what the pages send until the next frame reads it. Pages play a frame side by side, so
 * their messages arrive in any order; the frame reads them page by page.
 */
function holdMessages() {
  server.wss.prependListener('connection', (ws, req) => {
    const tag = new URL(req.url ?? '/', 'http://localhost').searchParams.get('wire');
    if (tag === null) {
      return;
    }
    const wire = wireOf(tag);
    const emit = ws.emit.bind(ws);
    ws.emit = (event, ...rest) => {
      if (event !== 'message') {
        return emit(event, ...rest);
      }
      wire.inbox.push(() => emit(event, ...rest));
      wire.arrived++;
      wire.wake?.();
      return true;
    };
    const send = ws.send.bind(ws);
    ws.send = (...rest) => {
      if (ws.readyState === ws.OPEN) {
        wire.sent++;
      }
      const written = typeof rest.at(-1) === 'function' ? rest.pop() : undefined;
      wire.sending++;
      send(...rest, (error) => {
        wire.sending--;
        written?.(error);
        wire.wake?.();
      });
    };
  });
}

/** Until `ready` holds for this wire; everything that can change it wakes it. */
async function wireUntil(wire, ready) {
  while (!ready(wire)) {
    await new Promise((resolve) => {
      wire.wake = resolve;
    });
  }
}

/**
 * Until every message sent is written out. The game offers a page no snapshot while its last one
 * is still being written, and a live server always has time to write between two tasks: reading a
 * message and playing a tick back to back would drop the tick's own snapshot.
 */
async function written() {
  for (const wire of wires.values()) {
    await wireUntil(wire, ({ sending }) => sending === 0);
  }
}

/** One frame: read everything the pages sent (`sent`, by tag, in this order), then step once. */
async function playFrame({ sent }) {
  for (const [tag, count] of Object.entries(sent)) {
    const wire = wireOf(tag);
    await wireUntil(wire, ({ arrived }) => arrived >= count);
    for (const read of wire.inbox.splice(0)) {
      read();
      await written();
    }
  }
  server.step(1);
  await written();
  return {
    gameTime: engine.getSimulationClock().gameTime,
    staged: stagedHealth(),
    meteors: engine.hazards.snapshot().map(({ id, position }) => [id, position.x, position.y]),
    owed: Object.fromEntries(Object.keys(sent).map((tag) => [tag, wireOf(tag).sent])),
  };
}

/** One blow no hull survives. In a world with its crew campaign on, that downs the pilot instead. */
function wreckPilot({ pilot }) {
  const { id } = humanByName(pilot);
  engine.updatePlayer(id, { spawnProtectionTimer: 0 });
  if (!engine.shipDamage.apply(id, 'asteroid', 10_000).applied) {
    throw new Error(`${pilot} took no damage`);
  }
  return { pilot };
}

const ROUTES = {
  '/harness/scene': applyScene,
  '/harness/stage': applyStage,
  '/harness/crew': readCrew,
  '/harness/wreck': wreckPilot,
  ...(stepped ? { '/harness/frame': playFrame } : {}),
};
if (stepped) {
  holdMessages();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

const [gameRoutes] = server.httpServer.listeners('request');
server.httpServer.removeAllListeners('request');
server.httpServer.on('request', (req, res) => {
  const route = ROUTES[req.url ?? ''];
  if (!route) {
    gameRoutes(req, res);
    return;
  }
  if (req.method !== 'POST' || !LOOPBACK.has(req.socket.remoteAddress ?? '')) {
    res.writeHead(403).end();
    return;
  }
  readJson(req)
    .then(route)
    .then((result) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    })
    .catch((error) => {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    });
});

let stopping = false;
function stop() {
  if (stopping) {
    return;
  }
  stopping = true;
  server.close().then(
    () => process.exit(0),
    (error) => {
      process.stderr.write(`${error?.stack ?? error}\n`);
      process.exit(1);
    }
  );
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
await server.listening;
process.stdout.write(`stage server on ${server.getPort()} (seed ${seed})\n`);
