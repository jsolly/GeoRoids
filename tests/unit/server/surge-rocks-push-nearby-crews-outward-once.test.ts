/* @vitest-environment node */
import { assert, expect, test } from 'vitest';
import { AsteroidManager } from '../../../server/core/AsteroidManager';
import type { GameEntity } from '../../../server/core/EntityManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { RNGService } from '../../../server/core/RNGService';
import { sectorDeposits } from '../../../server/world/depositLayout';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { RegionalAsteroidField } from '../../../server/world/RegionalAsteroidField';
import { WorldStore } from '../../../server/world/WorldStore';
import { readSavedSector } from '../../../server/world/worldDataValidation';
import { DEPOSIT_FIELD, SHIP } from '../../../shared/constants/gameplay';
import { civicLot, TOWN_HEARTH } from '../../../shared/furnaces';
import { isAsteroidDto } from '../../../shared/snapshotDto';
import { SURGE, SURGE_LIFETIME_FRAMES, sectorHostsSurge } from '../../../shared/surgeRock';
import { WORLD } from '../../../shared/world';
import type { AsteroidData, Position } from '../../../shared-types';
import { Ship } from '../../../src/entities/ship/Ship';
import { localMotionReconciliation } from '../../support/motionReconciliation';
import { RecordingSocket } from '../../support/recordingSocket';
import {
  GameServerWorld,
  type Pilot,
  useQuietServerConsole,
} from '../scenarios/support/gameServerWorld';

useQuietServerConsole();

/** Independent of the shared helper: four and five times the cruise cap. */
const PUSH = 4 * 1.40625;
const CAP = 5 * 1.40625;
const SCOUT_HULL = SHIP.SIZE / 2;

function rock(id: string, position: Position, surge: boolean): AsteroidData {
  return {
    id,
    position: { ...position },
    velocity: { x: 0, y: 0 },
    size: 24,
    material: 'ice',
    jaggedness: 0.5,
    rotation: 0,
    angularVelocity: 0,
    health: 40,
    maxHealth: 40,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
    ...(surge ? { surge: true as const } : {}),
  };
}

function epoch(actor: GameEntity): number {
  const motion = actor.playerMotion;
  if (!motion) {
    throw new Error(`${actor.id} has no motion session`);
  }
  return motion.epoch;
}

function breakRock(world: GameServerWorld, id: string, shooter: Pilot): void {
  const hit = world.engine.asteroidMining.apply(id, shooter.id);
  expect(hit.outcome).toBe('destroyed');
  // The same delivery the frame gives an authoritative laser hit.
  world.engine.asteroidHitFeedback.emit([hit]);
}

function runRing(world: GameServerWorld): void {
  for (let frame = 0; frame < SURGE_LIFETIME_FRAMES + 5; frame++) {
    world.engine.advanceOneFrame();
  }
}

test('breaking a surge rock pushes both nearby pilots outward once at a capped speed', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const resting = world.join('Resting', { x: origin.x + 150, y: origin.y });
    const cruising = world.join('Cruising', { x: origin.x, y: origin.y + 200 });
    const distant = world.join('Distant', {
      x: origin.x - (SURGE.maxRadius + SCOUT_HULL + 40),
      y: origin.y,
    });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    const restingShip = world.entity(resting);
    const cruisingShip = world.entity(cruising);
    const distantShip = world.entity(distant);
    restingShip.velocity = { x: 0, y: 0 };
    // Already flying outward at three times cruise: the push must clamp, not add.
    cruisingShip.velocity = { x: 0, y: 3 * 1.40625 };
    distantShip.velocity = { x: 0, y: 0 };
    const healthBefore = [restingShip.health, cruisingShip.health];
    const restingEpoch = epoch(restingShip);
    const cruisingEpoch = epoch(cruisingShip);
    const distantEpoch = epoch(distantShip);

    breakRock(world, 'surge', distant);
    runRing(world);

    // Exactly one kick each, the change that brings the hull to the push: the
    // browser keeps flying it, so no motion epoch opens and no second push lands.
    const restingKick = restingShip.playerMotion?.kick;
    const cruisingKick = cruisingShip.playerMotion?.kick;
    expect(restingKick?.count).toBe(1);
    expect(restingKick?.x).toBeCloseTo(PUSH, 9);
    expect(restingKick?.y).toBeCloseTo(0, 9);
    expect(cruisingKick?.count).toBe(1);
    expect(cruisingKick?.x).toBeCloseTo(0, 9);
    expect(cruisingKick?.y).toBeCloseTo(CAP - 3 * 1.40625, 9);
    expect(epoch(restingShip)).toBe(restingEpoch);
    expect(epoch(cruisingShip)).toBe(cruisingEpoch);
    expect([restingShip.health, cruisingShip.health]).toEqual(healthBefore);

    // The pilot beyond the ring's full radius is untouched.
    expect(distantShip.velocity).toEqual({ x: 0, y: 0 });
    expect(distantShip.playerMotion?.kick).toBeUndefined();
    expect(epoch(distantShip)).toBe(distantEpoch);

    // The browser folds the kick into the hull it flies, where it already is.
    world.broadcastGameState();
    const seen = world.snapshot(resting).entities.find((row) => row.id === resting.id);
    assert.ok(seen?.playerMotion);
    expect(seen.playerMotion.epoch).toBe(restingEpoch);
    const browser = localMotionReconciliation();
    const hull = new Ship({ kitId: 'scout' });
    hull.position = { ...seen.position };
    hull.velocity = { x: 0, y: 0 };
    const { kick: _pending, ...beforeTheRing } = seen.playerMotion;
    browser.rebase({ ...seen, playerMotion: beforeTheRing }, hull, 1);
    browser.rebase(seen, hull, 2);
    expect(hull.position).toEqual(seen.position);
    expect(hull.velocity.x).toBeCloseTo(PUSH, 9);
    expect(hull.knockbackVelocityLimit).toBeGreaterThanOrEqual(PUSH - 1e-9);
  } finally {
    world.dispose();
  }
});

test('the ring leaves bots, held, travelling, gliding and wrecked ships alone and pushes the free pilot beside them', () => {
  const world = new GameServerWorld();
  try {
    // Furnace travel starts on the Town Square hearth, so the ring breaks beside it.
    const origin = { x: TOWN_HEARTH.position.x + 130, y: TOWN_HEARTH.position.y };
    const free = world.join('Free', { x: origin.x, y: origin.y + 150 });
    const traveller = world.join('Traveller');
    const mapReader = world.join('Map reader', { x: origin.x, y: origin.y - 150 });
    const glider = world.join('Glider', { x: origin.x + 150, y: origin.y });
    const wrecked = world.join('Wrecked', { x: origin.x - 100, y: origin.y + 100 });
    world.clearAsteroids();
    world.engine.spiderField.clear();

    // A real ride: build a street furnace, then board at Town Square.
    const street = civicLot('street-1-0');
    if (!street) {
      throw new Error('Missing street furnace lot');
    }
    const travellerShip = world.entity(traveller);
    travellerShip.position = { ...street.position };
    travellerShip.score = street.cost;
    expect(world.engine.abilities.use(traveller.id)).toBe(true);
    travellerShip.position = { ...TOWN_HEARTH.position };
    expect(world.engine.furnaceTravel.start(traveller.id, street.id)).toBeUndefined();

    // The map or tool picker is open.
    world.engine.pilotSessions.setOverlayHold(mapReader.id, true);

    // Caught a charged contour bridge: the server owns this glide until it lands.
    const now = world.engine.getServerTime();
    const gliderShip = world.entity(glider);
    world.engine.playerMotion.handoffActor(glider.id, now);
    gliderShip.contourTransit = {
      from: { ...gliderShip.position },
      to: { x: gliderShip.position.x + 40, y: gliderShip.position.y },
      target: { height: 0.08, direction: 1 },
      frame: 3,
    };

    // Exploded a moment ago.
    const wreckedShip = world.entity(wrecked);
    wreckedShip.spawnProtectionTimer = 0;
    expect(world.engine.shipDamage.apply(wrecked.id, 'asteroid', 1_000).applied).toBe(true);
    expect(wreckedShip.health).toBe(0);

    const bot = world.engine.entityManager.addBot('surge-worker', {
      x: origin.x + 100,
      y: origin.y + 100,
    });

    const freeShip = world.entity(free);
    freeShip.velocity = { x: 0, y: 0 };
    gliderShip.velocity = { x: 0.5, y: 0 };
    bot.velocity = { x: 0, y: 0.25 };
    const sitters = [
      { name: 'bot', ship: bot },
      { name: 'traveller', ship: travellerShip },
      { name: 'map reader', ship: world.entity(mapReader) },
      { name: 'glider', ship: gliderShip },
      { name: 'wrecked', ship: wreckedShip },
    ].map(({ name, ship }) => ({
      name,
      ship,
      velocity: { ...ship.velocity },
      epoch: ship.playerMotion?.epoch,
    }));
    // Every one of them sits inside the ring's reach.
    for (const { name, ship } of sitters) {
      const distance = Math.hypot(ship.position.x - origin.x, ship.position.y - origin.y);
      expect(distance, name).toBeLessThan(SURGE.maxRadius);
    }
    const freeEpoch = epoch(freeShip);

    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    breakRock(world, 'surge', free);
    // Step only the ring, so bot steering, the furnace ride and the glide's
    // own motion cannot move anyone: every change below is the ring's.
    for (let frame = 0; frame < SURGE_LIFETIME_FRAMES; frame++) {
      world.engine.surgeRings.advance(now);
    }

    expect(freeShip.playerMotion?.kick?.x).toBeCloseTo(0, 9);
    expect(freeShip.playerMotion?.kick?.y).toBeCloseTo(PUSH, 9);
    expect(epoch(freeShip)).toBe(freeEpoch);
    expect(
      sitters.map(({ name, ship }) => ({
        name,
        velocity: ship.velocity,
        epoch: ship.playerMotion?.epoch,
      }))
    ).toEqual(
      sitters.map(({ name, velocity, epoch: before }) => ({ name, velocity, epoch: before }))
    );
    // The rides themselves carry on.
    expect(travellerShip.furnaceTransit?.destinationId).toBe(street.id);
    expect(gliderShip.contourTransit?.frame).toBe(3);
  } finally {
    world.dispose();
  }
});

test('an ordinary rock breaks without a ring or a push', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const pilot = world.join('Pilot', { x: origin.x + 100, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('plain', origin, false));
    const ship = world.entity(pilot);
    ship.velocity = { x: 0, y: 0 };
    const before = epoch(ship);
    pilot.socket.clear();

    breakRock(world, 'plain', pilot);
    runRing(world);
    world.broadcastGameState();

    expect(pilot.socket.received('asteroidDestroy')).toHaveLength(1);
    expect(pilot.socket.received('surgeRing')).toEqual([]);
    expect(ship.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(ship)).toBe(before);
  } finally {
    world.dispose();
  }
});

test('a split surge rock leaves ordinary fragments that release no ring of their own', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const pilot = world.join('Pilot', { x: origin.x + 300, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert({
      ...rock('rubble-surge', origin, true),
      material: 'rubble',
      size: 40,
    });

    const hit = world.engine.asteroidMining.apply('rubble-surge', pilot.id);
    expect(hit.outcome).toBe('destroyed');
    expect(hit.newAsteroids).toHaveLength(3);
    expect(hit.newAsteroids.filter((piece) => 'surge' in piece)).toEqual([]);
    expect(world.engine.surgeRings.drainIgnitions()).toHaveLength(1);

    const [fragment] = hit.newAsteroids;
    if (!fragment) {
      throw new Error('The rubble surge rock left no fragment');
    }
    expect(world.engine.asteroidMining.apply(fragment.id, pilot.id).outcome).toBe('destroyed');
    expect(world.engine.surgeRings.drainIgnitions()).toEqual([]);
  } finally {
    world.dispose();
  }
});

test('only pilots within interest hear the ring', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const near = world.join('Near', { x: origin.x + 1_000, y: origin.y });
    const far = world.join('Far', { x: origin.x + WORLD.interestRadius + 500, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    near.socket.clear();
    far.socket.clear();

    breakRock(world, 'surge', near);
    world.engine.advanceOneFrame();
    world.broadcastGameState();

    expect(near.socket.received('surgeRing').map((message) => message.data)).toEqual([
      { ringId: 'surge:1', asteroidId: 'surge', origin },
    ]);
    // The shatter itself is world-wide; the ring is not.
    expect(far.socket.received('asteroidDestroy')).toHaveLength(1);
    expect(far.socket.received('surgeRing')).toEqual([]);

    // A ring is announced once, not on every broadcast it lives through.
    near.socket.clear();
    world.engine.advanceOneFrame();
    world.broadcastGameState();
    expect(near.socket.received('surgeRing')).toEqual([]);
  } finally {
    world.dispose();
  }
});

test('a pilot near the deadly world rim is never pushed toward it', () => {
  const world = new GameServerWorld();
  try {
    // Just inside the rim guard band, with the rock farther in.
    const edge = { x: WORLD.radius - SURGE.rimGuard + 50, y: 0 };
    const origin = { x: edge.x - 200, y: 0 };
    const pilot = world.join('Edge', edge);
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    const ship = world.entity(pilot);
    ship.velocity = { x: 0, y: 0 };
    const before = epoch(ship);

    breakRock(world, 'surge', pilot);
    runRing(world);

    expect(ship.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(ship)).toBe(before);
  } finally {
    world.dispose();
  }
});

test('a ring in flight does not survive a restart, while the surge rock itself is saved', () => {
  const store = new WorldStore(':memory:');
  const origin = { x: 600, y: -400 };
  const waiting = { x: origin.x + 380, y: origin.y };
  const engine = new GameEngine(123, undefined, new InlineWorldPersistence(store));
  let restored: GameEngine | undefined;
  try {
    const socket = new RecordingSocket();
    const pilot = engine.addPlayer('pilot', 'Pilot', socket, waiting);
    engine.pilotSessions.register({ actor: pilot, socket });
    pilot.position = { ...waiting };
    for (const row of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(row.id);
    }
    engine.asteroidLifecycle.insert(rock('surge-broken', origin, true));
    engine.asteroidLifecycle.insert(rock('surge-kept', { x: origin.x, y: origin.y - 300 }, true));
    expect(engine.asteroidMining.apply('surge-broken', pilot.id).outcome).toBe('destroyed');
    // The front is still far short of the waiting pilot when the process stops.
    for (let frame = 0; frame < 10; frame++) {
      engine.advanceOneFrame();
    }
    expect(pilot.velocity).toEqual({ x: 0, y: 0 });
    engine.checkpointer.checkpoint();
    engine.stopGameLoop();

    restored = new GameEngine(123, undefined, new InlineWorldPersistence(store));
    const resumedSocket = new RecordingSocket();
    const resumed = restored.addPlayer('returning', 'Returning', resumedSocket, waiting);
    restored.pilotSessions.register({ actor: resumed, socket: resumedSocket });
    resumed.position = { ...waiting };
    resumed.velocity = { x: 0, y: 0 };
    const before = epoch(resumed);
    expect(restored.asteroidManager.getAsteroid('surge-kept')?.surge).toBe(true);
    expect(restored.asteroidManager.getAsteroid('surge-broken')).toBeUndefined();

    for (let frame = 0; frame < SURGE_LIFETIME_FRAMES; frame++) {
      restored.advanceOneFrame();
    }
    expect(restored.surgeRings.drainIgnitions()).toEqual([]);
    expect(resumed.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(resumed)).toBe(before);

    // The saved surge rock still works after the restart.
    expect(restored.asteroidMining.apply('surge-kept', resumed.id).outcome).toBe('destroyed');
    expect(restored.surgeRings.drainIgnitions()).toEqual([
      {
        ringId: 'surge-kept:1',
        asteroidId: 'surge-kept',
        origin: { x: origin.x, y: origin.y - 300 },
      },
    ]);
  } finally {
    engine.stopGameLoop();
    restored?.stopGameLoop();
  }
});

test('the last pilot leaving stops a ring, so returning crews are not pushed by it', () => {
  const world = new GameServerWorld();
  try {
    const origin = { x: 600, y: -400 };
    const leaver = world.join('Leaver', { x: origin.x + 380, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    breakRock(world, 'surge', leaver);
    world.engine.advanceOneFrame();
    world.disconnect(leaver);
    world.engine.removePlayer(leaver.id);
    expect(world.engine.pause.paused()).toBe(true);

    const returning = world.join('Returning', { x: origin.x + 380, y: origin.y });
    const ship = world.entity(returning);
    ship.velocity = { x: 0, y: 0 };
    const before = epoch(ship);
    runRing(world);
    expect(ship.velocity).toEqual({ x: 0, y: 0 });
    expect(epoch(ship)).toBe(before);
  } finally {
    world.dispose();
  }
});

test('about one sector in six hosts a single surge rock, always in the same undecorated slot', () => {
  const seed = 0x5eed;
  let hosts = 0;
  let sectors = 0;
  for (let y = -8; y <= 8; y++) {
    for (let x = -8; x <= 8; x++) {
      sectors++;
      const rows = sectorDeposits(seed, x, y);
      const surges = rows.filter((row) => row.surge === true);
      expect(surges.length).toBeLessThanOrEqual(1);
      const [surge] = surges;
      if (!surge) {
        continue;
      }
      hosts++;
      // Only a sector the shared hash names may carry one.
      expect(sectorHostsSurge(x, y, seed)).toBe(true);
      // A marked slot keeps its generated identity and carries no other marker.
      expect(surge.id.startsWith(`deposit-${seed}-${x}-${y}-`)).toBe(true);
      expect(surge.phenomenon).toBeUndefined();
      expect(surge.glowtoy).toBeUndefined();
      expect(surge.contourRider).toBeUndefined();
      const again = sectorDeposits(seed, x, y).find((row) => row.id === surge.id);
      expect(again).toEqual(surge);
    }
  }
  // Counted from the generated rows alone, so the hash cannot decide both sides:
  // near one in six means between one in eight and one in five.
  expect(hosts / sectors).toBeGreaterThan(1 / 8);
  expect(hosts / sectors).toBeLessThan(1 / 5);
});

test('a mined surge rock regrows out of sight in its home slot, still a surge rock', () => {
  // Seed 82 hosts a surge rock in the launch sector.
  const seed = 82;
  const t0 = 1_790_000_000_000;
  const slot = sectorDeposits(seed, 0, 0).find((row) => row.surge === true);
  if (!slot) {
    throw new Error('Sector 0,0 should host a surge rock for seed 82');
  }
  // Just beyond the no-regrowth square, while the slot's sector stays awake.
  const observer = {
    x: slot.position.x - DEPOSIT_FIELD.REGROWTH_HIDDEN_DISTANCE - 50,
    y: slot.position.y,
  };
  const field = new RegionalAsteroidField(seed);
  const manager = new AsteroidManager(new RNGService(seed));
  field.update(manager, [observer], t0);
  const home = structuredClone(manager.getAsteroid(slot.id));
  expect(home?.surge).toBe(true);

  manager.removeAsteroid(slot.id);
  expect(field.update(manager, [observer], t0 + DEPOSIT_FIELD.REGROWTH_INTERVAL_MS - 1)).toEqual(
    []
  );
  const grown = field.update(manager, [observer], t0 + DEPOSIT_FIELD.REGROWTH_INTERVAL_MS);
  expect(grown.map((row) => row.id)).toEqual([slot.id]);
  expect(manager.getAsteroid(slot.id)).toEqual(home);
});

test('a surge rock arrives in snapshots and loads from saves as a strict marker that older readers ignore', () => {
  const world = new GameServerWorld();
  try {
    // The fixture client decodes through the live, validating snapshot decoder.
    const origin = { x: 600, y: -400 };
    const watcher = world.join('Watcher', { x: origin.x + 200, y: origin.y });
    world.clearAsteroids();
    world.engine.asteroidLifecycle.insert(rock('surge', origin, true));
    world.broadcastGameState();
    const seen = world.snapshot(watcher).asteroids.find((sent) => sent.id === 'surge');
    expect(seen?.surge).toBe(true);
  } finally {
    world.dispose();
  }

  const row = rock('marker', { x: 0, y: 0 }, true);
  const [loaded] = readSavedSector('0,0', [structuredClone(row)]);
  expect(loaded?.surge).toBe(true);
  // The marker is exactly `true`; no other value or payload rides on it.
  for (const surge of [false, 1, 'true', null, {}, { strength: 9 }]) {
    expect(isAsteroidDto({ ...row, surge })).toBe(false);
    expect(() => readSavedSector('0,0', [{ ...row, surge }])).toThrow(
      'Saved sector 0,0 asteroid 0 is invalid'
    );
  }

  // Code from before surge rocks lists no `surge` key, and an asteroid shape
  // ignores keys it does not list, so an older client or server reads this row
  // as an ordinary rock in either deploy order.
  const { surge: _marker, ...ordinary } = row;
  expect(isAsteroidDto({ ...ordinary, aKeyFromALaterRelease: { any: 'payload' } })).toBe(true);
  // `phenomenon` keeps the rule it had then and refuses a kind it does not know:
  // carried there, the marker would make older clients reject every snapshot
  // and an older server refuse the saved sector.
  const inPhenomenon = { ...ordinary, phenomenon: { kind: 'surge' } };
  expect(isAsteroidDto(inPhenomenon)).toBe(false);
  expect(() => readSavedSector('0,0', [inPhenomenon])).toThrow(
    'Saved sector 0,0 asteroid 0 is invalid'
  );
});
