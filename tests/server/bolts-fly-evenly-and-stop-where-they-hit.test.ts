/* @vitest-environment node */
import { join } from 'node:path';
import { expect, it as test } from 'vitest';
import { GAME, LASER, SHIP } from '../../shared/constants/gameplay';
import { driftRock } from '../../shared/physics/rockStep';
import { hullRadiusForKit } from '../../shared/shipKits';
import { SPIDER } from '../../shared/terrainSpider';
import type { Position } from '../../shared-types';
import type { Laser } from '../../src/entities/laser/Laser';
import type { Ship } from '../../src/entities/ship/Ship';
import { saveCrewWorld } from '../helpers/crew-world';
import {
  actor,
  BoltWatch,
  cruise,
  drawnBoltTarget,
  face,
  flyTogether,
  gap,
  headingTo,
  hold,
  latestFrame,
  PredictingClient,
  placeBoltTarget,
  reflectiveMetalRock,
  rockIn,
  scratchDirectory,
  testWorld,
  westernHiveSac,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** One way, in frames: 150 ms each way, the worst latency the game is tuned for. */
const ONE_WAY_FRAMES = 9;
/** Frames a browser needs to hear a crew and measure its clock: two trips and the delay. */
const WARM_UP_FRAMES = 4 * ONE_WAY_FRAMES;
/** Half its speed: the most a bolt runs fast or slow while it settles where the server has it. */
const EVEN = { min: 0.5, max: 1.5 };
/** How far a bolt fired from rest flies in a frame, in px. */
const BOLT_STRIDE = LASER.SPEED / GAME.FPS;
/** Frames after a bolt is fired at which a crewmate throws the line that takes its rock in tow. */
const THROWN_AT = 23;
/** Frames within which a bolt, even one the server read late, has run onto its place. */
const SETTLED_FRAMES = 90;

test('Bolts fly evenly on every screen while a crewmate throws a line and swaps tools and frames come late', async () => {
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [
        { name: 'Alice', kit: 'scout', at: FIELD },
        { name: 'Bob', kit: 'hauler', at: { x: FIELD.x, y: FIELD.y + 300 } },
      ],
      rocks: [
        { id: 'far', material: 'metal', size: 40, at: { x: FIELD.x - 900, y: FIELD.y } },
        { id: 'cargo', material: 'metal', size: 20, at: { x: FIELD.x - 120, y: FIELD.y + 300 } },
      ],
      joinProtection: false,
    },
  });
  const [alice, bob] = [world.pilot('Alice'), world.pilot('Bob')];
  const shooter = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  const crewmate = new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES);
  const clients = [shooter, crewmate];
  await flyTogether(world, clients, WARM_UP_FRAMES, (client) =>
    client === shooter ? cruise(0) : hold
  );

  const own = new BoltWatch(shooter, alice);
  const crews = new BoltWatch(crewmate, alice);
  const SHOTS = 4;
  const firstFrame = alice.frames.length;
  await flyTogether(
    world,
    clients,
    240,
    (client, frame) => {
      if (client === shooter) {
        if (frame % 25 === 0 && frame < 25 * SHOTS) {
          shooter.fire();
        }
        // The second shot waits a quarter second behind a lost segment: the server reads it late.
        if (frame === 24) {
          shooter.losePose(15);
        }
      } else if (frame === 0) {
        // A throw, and every tool he picks, sends the whole crew a frame out of turn.
        bob.send('useAbility');
      } else if (frame % 7 === 0) {
        bob.send('setHaulerUtility', { utilityId: frame % 2 === 0 ? 'tow_cable' : 'resource_tap' });
      }
      // Frames reach each pilot none, one or two frames late, each in its own order.
      client.stall(client === shooter ? (frame * 2) % 3 : (frame * 5 + 1) % 3);
      return client === shooter ? cruise(0) : hold;
    },
    () => {
      own.record();
      crews.record();
    }
  );
  // The throw and the swaps really did send frames out of turn: some follow the one before by less than two ticks.
  const ticks = alice.frames.slice(firstFrame).map((frame) => frame.tick);
  expect(ticks.filter((tick, index) => tick - (ticks[index - 1] ?? 0) < 2).length).toBeGreaterThan(
    5
  );

  for (const watch of [own, crews]) {
    expect(watch.shots).toHaveLength(SHOTS);
    for (let shot = 0; shot < SHOTS; shot++) {
      const strides = watch.strides(shot);
      expect(strides.length, `shot ${shot}`).toBeGreaterThan(100);
      // No frame holds a bolt still, sends it back or throws it on.
      expect(Math.min(...strides), `shot ${shot}`).toBeGreaterThanOrEqual(EVEN.min - 1e-3);
      expect(Math.max(...strides), `shot ${shot}`).toBeLessThanOrEqual(EVEN.max + 1e-3);
      // Every pilot draws it where the server has it at the tick they draw it at.
      expect(watch.worst(shot, SETTLED_FRAMES), `shot ${shot}`).toBeLessThan(1);
    }
  }
});

test('A pilot whose frames stall for a second sees every bolt stop at the rock in its way, and none outfly its reach', async () => {
  // Alice's rock drifts across her line of fire, so a bolt stops where it is, not where it was.
  const boulder = {
    id: 'boulder',
    material: 'metal',
    size: 40,
    at: { x: FIELD.x + 260, y: FIELD.y - 40 },
    velocity: { x: 0, y: 0.6 },
  } as const;
  const world = await testWorld({
    seed: 37,
    scene: {
      pilots: [
        { name: 'Alice', kit: 'scout', at: FIELD },
        { name: 'Bob', kit: 'scout', at: { x: FIELD.x - 300, y: FIELD.y } },
      ],
      rocks: [boulder],
      joinProtection: false,
    },
  });
  const [alice, bob] = [world.pilot('Alice'), world.pilot('Bob')];
  const shooter = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  const crewmate = new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES);
  const clients = [shooter, crewmate];
  await flyTogether(world, clients, WARM_UP_FRAMES, (client) =>
    client === shooter ? face(0) : hold
  );
  const watches = [new BoltWatch(shooter, alice), new BoltWatch(crewmate, alice)];
  const record = () => {
    for (const watch of watches) {
      watch.record();
    }
  };

  // Alice shoots the boulder. Once Bob has heard of the shot, neither browser hears another word
  // for a second, longer than the bolt needs to reach the rock.
  shooter.fire();
  await flyTogether(world, clients, 3 * ONE_WAY_FRAMES, () => hold, record);
  for (const client of clients) {
    client.stall(60);
  }
  const deepest: number[] = [];
  await flyTogether(
    world,
    clients,
    60,
    () => hold,
    () => {
      record();
      for (const client of clients) {
        const rock = client.roid('boulder');
        for (const bolt of client.boltsOf(alice.id)) {
          deepest.push(rock ? gap(bolt.position, rock.position) : 0);
        }
      }
    }
  );
  expect(deepest.length).toBeGreaterThan(30);
  // Bob draws the boulder where it was a tenth of a second ago, a few pixels off its place.
  expect(Math.min(...deepest)).toBeGreaterThan(boulder.size - 6);
  for (const client of clients) {
    expect(client.boltsOf(alice.id)).toEqual([]);
  }

  // She turns away and fires into open space; both browsers stall again and see the bolt spent
  // where the server ends it.
  await flyTogether(world, clients, 90, (client) =>
    client === shooter ? face(Math.PI / 2) : hold
  );
  shooter.fire();
  await flyTogether(world, clients, 220, () => hold, record);
  for (const client of clients) {
    client.stall(120);
  }
  await flyTogether(world, clients, 120, () => hold, record);
  for (const watch of watches) {
    expect(watch.shots).toHaveLength(2);
    const path = watch.shots[1]?.path ?? [];
    const flown = gap(path[0]?.at ?? FIELD, path.at(-1)?.at ?? FIELD);
    expect(flown).toBeGreaterThan(LASER.MAX_TRAVEL_DISTANCE * 0.9);
    expect(flown).toBeLessThan(LASER.MAX_TRAVEL_DISTANCE);
  }
});

test('A pilot on a slow phone sees a bolt stop at the boulder it strikes, never come out of the far side', async () => {
  const boulder = { x: FIELD.x + 160, y: FIELD.y };
  const world = await testWorld({
    seed: 37,
    scene: {
      pilots: [{ name: 'West', kit: 'scout', at: FIELD }],
      rocks: [{ id: 'boulder', material: 'metal', size: 40, at: boulder }],
      joinProtection: false,
    },
  });
  const west = world.pilot('West');
  const client = new PredictingClient(west, await west.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  // Sixty, ten and three repaints a second: on the slowest a bolt crosses the boulder between two.
  for (const framesPerPaint of [1, 6, 20]) {
    client.labour(framesPerPaint);
    await flyTogether(world, [client], 2 * framesPerPaint, () => face(0));
    const health = rockIn(await west.frame(), 'boulder').health;
    client.fire();
    const along: number[] = [];
    await flyTogether(
      world,
      [client],
      120,
      () => face(0),
      () => {
        along.push(...client.boltsOf(west.id).map((bolt) => bolt.position.x));
      }
    );
    expect(along.length, `${framesPerPaint} frames a paint`).toBeGreaterThan(0);
    expect(Math.max(...along), `${framesPerPaint} frames a paint`).toBeLessThan(
      boulder.x - 40 + LASER.HIT_RADIUS
    );
    expect(rockIn(await west.frame(), 'boulder').health).toBeLessThan(health);
  }
});

test('A pilot sees a bolt bounce off a mirror rock at once, and fly on where the server has it', async () => {
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('mirror', { x: FIELD.x + 160, y: FIELD.y + 6 })
  );
  const alice = world.pilot('Alice');
  const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  const watch = new BoltWatch(client, alice);
  client.fire();
  await flyTogether(
    world,
    [client],
    120,
    () => hold,
    () => watch.record()
  );
  expect(watch.shots).toHaveLength(1);
  // The bolt really turned: it ends the scene far from the straight line it left on.
  const path = watch.shots[0]?.path ?? [];
  expect(Math.max(...path.map(({ at }) => at.x))).toBeLessThan(FIELD.x + 160);
  expect(gap(path.at(-1)?.at ?? FIELD, path[0]?.at ?? FIELD)).toBeGreaterThan(50);
  // No frame through the bounce or after it moves the bolt further than its speed carries it.
  expect(Math.max(...watch.strides(0))).toBeLessThan(EVEN.max);
  expect(watch.worst(0, 60)).toBeLessThan(1);
});

test('A pilot’s bolt that bounces off a mirror rock their page had not heard of flies on where the crew sees it, not where it was headed', async () => {
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  const alice = world.pilot('Alice');
  const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  const watch = new BoltWatch(client, alice);
  client.fire();
  let mirror = 0;
  await flyTogether(
    world,
    [client],
    150,
    () => hold,
    (frame) => {
      if (frame === 3 * ONE_WAY_FRAMES) {
        // The mirror turns up right in front of the server's bolt. Alice's page has its own a trip
        // ahead, and hears of the mirror once that is through.
        mirror = (world.engine.laserCombat.shots()[0]?.position.x ?? 0) + 28;
        world.engine.asteroidLifecycle.insert(
          reflectiveMetalRock('mirror', { x: mirror, y: FIELD.y + 6 })
        );
      }
      watch.record();
    }
  );
  expect(world.engine.laserCombat.shots()[0]?.bounces).toBe(1);
  expect(Math.max(...(watch.shots[0]?.path ?? []).map(({ at }) => at.x))).toBeGreaterThan(
    mirror + 15
  );
  expect(watch.worst(0, 100)).toBeLessThan(1);
});

test('A bolt that a mirror rock drifts into from the side is thrown clear of it once, and flies on', async () => {
  const mirror = reflectiveMetalRock('mirror', { x: FIELD.x + 160, y: FIELD.y + 100 });
  // A square of flat sides, one of them drifting broadside onto the line the bolt flies along.
  mirror.rotation = Math.PI / 4;
  mirror.velocity = { x: 0, y: -1 };
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  world.engine.asteroidLifecycle.insert(mirror);
  const alice = world.pilot('Alice');
  const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  const shot = client.fire();
  await flyTogether(world, [client], 150, () => hold);
  const [flown] = world.engine.laserCombat.shots();
  expect(flown?.bounces).toBe(1);
  expect(flown?.velocity.y).toBeLessThan(0);
  expect(client.boltsOf(alice.id)).toEqual([shot]);
  expect(shot.position.y).toBeLessThan(FIELD.y - 50);
});

test('A bolt never jumps on a crewmate’s screen when a rock it is flying past is gone', async () => {
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [
        { name: 'Alice', kit: 'scout', at: FIELD },
        { name: 'Bob', kit: 'scout', at: { x: FIELD.x + 200, y: FIELD.y + 160 } },
      ],
      rocks: [
        {
          id: 'passed',
          material: 'metal',
          size: 30,
          at: { x: FIELD.x + 100, y: FIELD.y + 45 },
          velocity: { x: 1, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const [alice, bob] = [world.pilot('Alice'), world.pilot('Bob')];
  const shooter = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  const crewmate = new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES);
  const clients = [shooter, crewmate];
  await flyTogether(world, clients, WARM_UP_FRAMES, (client) =>
    client === shooter ? face(0) : hold
  );
  const watch = new BoltWatch(crewmate, alice);
  shooter.fire();
  await flyTogether(
    world,
    clients,
    150,
    () => hold,
    (frame) => {
      if (frame === 75) {
        // The bolt is beside the rock, drawn where Bob has the rock rather than where it flies.
        expect(watch.worst(0, 0)).toBeGreaterThan(8);
        world.engine.asteroidLifecycle.remove('passed');
      }
      watch.record();
    }
  );
  expect(crewmate.roid('passed')).toBeUndefined();
  expect(Math.min(...watch.strides(0))).toBeGreaterThan(EVEN.min);
  expect(Math.max(...watch.strides(0))).toBeLessThan(EVEN.max);
});

test('A bolt fired at a rock drifting at the pilot stops at its face on every screen, and is never drawn inside it', async () => {
  // Head on, then across the line of fire: the rock's own drift carries its edge over the bolt.
  const lanes = [
    { velocity: { x: -1, y: 0 }, y: FIELD.y },
    { velocity: { x: 0, y: 1 }, y: FIELD.y - 100 },
  ];
  const SIZE = 40;
  for (const [lane, { velocity, y }] of lanes.entries()) {
    // A pixel or two along decides whether the edge crosses the bolt in its stride or between two.
    for (const along of [0, 0.37, 0.74, 4.07, 4.44]) {
      const world = await testWorld({
        seed: 37,
        scene: {
          pilots: [
            { name: 'Alice', kit: 'scout', at: FIELD },
            { name: 'Bob', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 300 } },
          ],
          rocks: [
            {
              id: 'boulder',
              material: 'metal',
              size: SIZE,
              at: { x: FIELD.x + 260 + along, y },
              velocity,
            },
          ],
          joinProtection: false,
        },
      });
      const [alice, bob] = [world.pilot('Alice'), world.pilot('Bob')];
      const clients = [
        new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES),
        new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES),
      ];
      const [shooter] = clients;
      await flyTogether(world, clients, WARM_UP_FRAMES, (client) =>
        client === shooter ? face(0) : hold
      );
      const health = rockIn(await alice.frame(), 'boulder').health;
      shooter?.fire();
      const nearest = clients.map(() => Number.POSITIVE_INFINITY);
      const drawn = new Map<PredictingClient, Laser>();
      await flyTogether(
        world,
        clients,
        120,
        () => hold,
        () => {
          for (const [index, client] of clients.entries()) {
            const rock = client.roid('boulder');
            for (const bolt of client.boltsOf(alice.id)) {
              drawn.set(client, bolt);
              const from = rock ? gap(bolt.position, rock.position) : 0;
              nearest[index] = Math.min(nearest[index] ?? 0, from);
            }
          }
        }
      );
      const scene = `lane ${lane}, ${along} px along`;
      expect(rockIn(await alice.frame(), 'boulder').health, scene).toBeLessThan(health);
      // The hit shape is a circle of flat sides, which stray 1% inside it: each page shows the blow
      // land on it...
      for (const client of clients) {
        const blow = drawn.get(client)?.landing;
        expect(blow?.targetId, scene).toBe('boulder');
        expect(gap(blow?.at ?? FIELD, { x: 0, y: 0 }), scene).toBeGreaterThan(SIZE * 0.99);
      }
      for (const from of nearest) {
        // ...and no page draws the bolt past it.
        expect(from, scene).toBeGreaterThan(SIZE * 0.99 - 0.5);
        // One frame of the bolt and the rock closing on each other, and no more, short of the face.
        expect(from, scene).toBeLessThan(SIZE + BOLT_STRIDE + 1.5);
      }
    }
  }
});

test('A crewmate’s bolt that a knocked rock slides across ends there or flies by on a pilot’s screen as it does for the crew, though the rock is slowing down', async () => {
  // From a hair ahead of the rock, through its middle, to a hair behind it.
  const fates = new Set<string>();
  for (const start of [-228, -226, -224, -202, -180, -178]) {
    const world = await testWorld({
      seed: 37,
      scene: {
        pilots: [
          { name: 'Alice', kit: 'scout', at: FIELD },
          { name: 'Bob', kit: 'scout', at: { x: FIELD.x + 250, y: FIELD.y + 120 } },
        ],
        rocks: [],
        joinProtection: false,
      },
    });
    const [alice, bob] = [world.pilot('Alice'), world.pilot('Bob')];
    const clients = [
      new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES),
      new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES),
    ];
    const [shooter, watcher] = clients;
    await flyTogether(world, clients, WARM_UP_FRAMES, (client) =>
      client === shooter ? face(0) : hold
    );
    shooter?.fire();
    // Knocked hard, the rock comes down across the line of fire as the bolt gets there.
    world.addRock({
      id: 'knocked',
      material: 'metal',
      size: 16,
      at: { x: FIELD.x + 160, y: FIELD.y + start },
      velocity: { x: 0, y: 6 },
    });
    let last = FIELD.x;
    let missing = 0;
    await flyTogether(
      world,
      clients,
      110,
      () => hold,
      () => {
        const [bolt] = watcher?.boltsOf(alice.id) ?? [];
        if (bolt) {
          last = bolt.position.x;
        } else if (last > FIELD.x) {
          missing += 1;
        }
      }
    );
    const { health, maxHealth } = rockIn(await alice.frame(), 'knocked');
    const struck = health < maxHealth;
    fates.add(struck ? 'struck' : 'missed');
    const scene = `rock from ${start}, ${struck ? 'struck' : 'missed'}`;
    if (struck) {
      // On the rock, never past it.
      expect(last, scene).toBeLessThan(FIELD.x + 160 + 16);
    } else {
      // A bolt that flies by is there on every frame, never shown ending at the rock.
      expect(missing, scene).toBe(0);
      expect(last, scene).toBeGreaterThan(FIELD.x + 200);
    }
  }
  expect(fates).toEqual(new Set(['missed', 'struck']));
});

test('A pilot can shoot past a crumbling piece of rock their page last heard was bigger, still hit it square on, and shoot through the place where it was', async () => {
  // Wide of the piece's edge as it is, but not of the edge it had when the news left; dead on; and
  // dead on once its time is up.
  const shots = [
    { aside: 5.5, early: 8, struck: false },
    { aside: 0, early: 8, struck: true },
    { aside: 0, early: -4, struck: false },
  ];
  for (const { aside, early, struck } of shots) {
    const rock = { x: FIELD.x + 260, y: FIELD.y };
    const world = await testWorld({
      seed: 62,
      scene: {
        pilots: [
          { name: 'Alice', kit: 'scout', at: FIELD },
          { name: 'Breaker', kit: 'scout', at: { x: rock.x + 40, y: rock.y + 148 } },
        ],
        rocks: [{ id: 'rock', material: 'ice', size: 40, at: rock, cracked: true }],
        joinProtection: false,
      },
    });
    const alice = world.pilot('Alice');
    const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
    await flyTogether(world, [client], WARM_UP_FRAMES, () => hold);
    await world.fire(world.pilot('Breaker'), 'rock');
    /** Where the piece will be when a bolt fired now has flown to it, and how many ticks that takes. */
    const lead = () => {
      const piece = client.roid('fragment-1');
      if (!piece?.fragment) {
        return undefined;
      }
      const { position, velocity, angularVelocity, fragment } = structuredClone(piece);
      const met = { position, velocity, angularVelocity, fragment: piece.fragment };
      const nose = (4 / 3) * hullRadiusForKit('scout');
      const flight = Math.round((gap(client.ship.position, position) - nose) / BOLT_STRIDE);
      driftRock(met, flight);
      return { at: met.position, ticks: flight, expiresAt: fragment?.expiresAt ?? 0 };
    };
    const aim = (hull: Ship) => {
      const at = lead()?.at ?? rock;
      const turn = Math.asin(aside / gap(hull.position, at));
      return face(headingTo(hull.position, at) + turn)(hull);
    };
    // Fire as the bolt will reach the piece `early` ticks before its time is up.
    let place: Position | undefined;
    let furthest = 0;
    let deepest = 0;
    let gone = false;
    await flyTogether(
      world,
      [client],
      260,
      () => aim,
      () => {
        const next = lead();
        if (!place && next) {
          if (client.clock.predictionTick() + next.ticks < next.expiresAt - early) {
            return;
          }
          place = next.at;
          client.fire();
        }
        const [bolt] = client.boltsOf(alice.id);
        const piece = client.roid('fragment-1');
        if (bolt && piece?.fragment && client.clock.predictionTick() < piece.fragment.expiresAt) {
          deepest = Math.max(deepest, piece.r - gap(bolt.position, piece.position));
        }
        if (place && bolt) {
          furthest = Math.max(furthest, gap(bolt.position, FIELD) - gap(place, FIELD));
        } else if (place && furthest < 60) {
          gone = true;
        }
      }
    );
    const scene = `${aside} px aside, ${early} ticks early`;
    expect(gone, scene).toBe(struck);
    expect(furthest > 60, scene).toBe(!struck);
    // The piece is drawn as big as it is, so a bolt that flies by never crosses it.
    expect(deepest, scene).toBeLessThan(0.5);
  }
});

test('A pilot’s bolt ends on their own screen at the spider, silk, beacon or hive sac it strikes, before the server’s word of it is back', async () => {
  const AHEAD = 260;
  for (const kind of ['spider', 'silk', 'beacon', 'sac'] as const) {
    const at = kind === 'sac' ? westernHiveSac() : { x: FIELD.x + AHEAD, y: FIELD.y };
    const path = kind === 'sac' ? join(scratchDirectory('hive'), 'world.sqlite') : ':memory:';
    if (kind === 'sac') {
      saveCrewWorld(path);
    }
    const world = await testWorld({
      seed: 37,
      path,
      scene: {
        pilots: [{ name: 'Alice', kit: 'scout', at: { x: at.x - AHEAD, y: at.y } }],
        rocks: [],
        joinProtection: false,
      },
    });
    if (kind === 'sac') {
      // Within a second of a pilot coming near, the hive there wakes.
      await world.step(60);
    } else {
      placeBoltTarget(world, kind, at);
    }
    const alice = world.pilot('Alice');
    const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
    await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
    client.fire();
    let nearest = Number.POSITIVE_INFINITY;
    let landed = 0;
    let flownByServer = 0;
    await flyTogether(
      world,
      [client],
      150,
      () => hold,
      (frame) => {
        const target = drawnBoltTarget(client, kind);
        for (const bolt of client.boltsOf(alice.id)) {
          landed = frame + 1;
          if (target) {
            nearest = Math.min(nearest, gap(bolt.position, target.at) - target.radius);
          }
        }
        if (world.engine.laserCombat.shots().length > 0) {
          flownByServer = frame + 1;
        }
      }
    );
    // The last frame it is drawn on is its last whole step short of what it strikes; the spider
    // comes at it by two frames' run with each snapshot...
    const run = kind === 'spider' ? 2 * SPIDER.HUNT_SPEED : 0;
    expect(nearest, kind).toBeGreaterThan(0);
    expect(nearest, kind).toBeLessThan(BOLT_STRIDE + run + 0.5);
    // ...and the page has it strike there before word that the server's did could be back.
    expect(landed, kind).toBeGreaterThan(0);
    expect(landed, kind).toBeLessThan(flownByServer + ONE_WAY_FRAMES);
  }
});

test('A bolt a mirror rock throws at a crewmate ends at their hull on the shooter’s screen, not beyond it', async () => {
  // The mirror's face turns a bolt flying east to fly north or south; Bob is parked there.
  const mirror = { x: FIELD.x + 160, y: FIELD.y + 6 };
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [
        { name: 'Alice', kit: 'scout', at: FIELD },
        { name: 'Bob', kit: 'hauler', at: { x: mirror.x - 19, y: FIELD.y - 160 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  world.engine.asteroidLifecycle.insert(reflectiveMetalRock('mirror', mirror));
  const [alice, bob] = [world.pilot('Alice'), world.pilot('Bob')];
  const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  const hull = actor(await bob.frame(), bob.id);
  client.fire();
  let nearest = Number.POSITIVE_INFINITY;
  await flyTogether(
    world,
    [client],
    150,
    () => hold,
    () => {
      for (const bolt of client.boltsOf(alice.id)) {
        nearest = Math.min(nearest, gap(bolt.position, hull.position));
      }
    }
  );
  expect(actor(await bob.frame(), bob.id).health).toBeLessThan(hull.health);
  const edge = hullRadiusForKit('hauler') + LASER.HIT_RADIUS;
  expect(nearest).toBeGreaterThan(edge);
  expect(nearest).toBeLessThan(edge + BOLT_STRIDE + 0.5);
});

test('A pilot’s bolt vanishes with the word that it struck a rock their page had not heard of, and a shot the server refuses with the refusal', async () => {
  const world = await testWorld({
    seed: 37,
    scene: {
      pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  const alice = world.pilot('Alice');
  const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  client.fire();
  await flyTogether(world, [client], 3 * ONE_WAY_FRAMES, () => hold);
  const [shot] = world.engine.laserCombat.shots();
  if (!shot) {
    throw new Error('The server never flew the shot');
  }
  // A chip of a rock broken elsewhere drifts across just ahead of the server's bolt. By the time
  // Alice's page hears of it, the page's own bolt is long past the place.
  const chip = { x: shot.position.x + 16, y: shot.position.y };
  world.addRock({ id: 'chip', material: 'rubble', size: 12, at: chip });
  await flyTogether(world, [client], 4, () => hold);
  expect(world.engine.laserCombat.shots()).toHaveLength(0);
  expect(client.boltsOf(alice.id)).toHaveLength(1);
  expect(client.boltsOf(alice.id)[0]?.position.x).toBeGreaterThan(chip.x + 12);
  await flyTogether(world, [client], ONE_WAY_FRAMES, () => hold);
  expect(client.boltsOf(alice.id)).toHaveLength(0);

  // Alice's page fires two more than her guns hold, all in one frame: her server flies the rest.
  for (let shots = 0; shots < SHIP.MAX_LASERS + 2; shots++) {
    client.fire();
  }
  await flyTogether(world, [client], ONE_WAY_FRAMES, () => hold);
  expect(client.boltsOf(alice.id)).toHaveLength(SHIP.MAX_LASERS + 2);
  await flyTogether(world, [client], ONE_WAY_FRAMES + 2, () => hold);
  expect(world.engine.laserCombat.shots()).toHaveLength(SHIP.MAX_LASERS);
  expect(client.boltsOf(alice.id)).toHaveLength(SHIP.MAX_LASERS);
});

test('Bolts pass through a rock a Hauler has in tow, on the Hauler’s screen and on a crewmate’s, though it was free when the crewmate’s page last heard', async () => {
  const cargo = { x: FIELD.x + 120, y: FIELD.y };
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [
        { name: 'Bob', kit: 'hauler', at: FIELD },
        { name: 'Alice', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 60 } },
      ],
      rocks: [{ id: 'cargo', material: 'metal', size: 20, at: cargo }],
      joinProtection: false,
    },
  });
  const [bob, alice] = [world.pilot('Bob'), world.pilot('Alice')];
  const hauler = new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES);
  const crewmate = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
  const clients = [hauler, crewmate];
  const aim = (client: PredictingClient) => {
    const rock = client.roid('cargo');
    return face(rock ? headingTo(client.ship.position, rock.position) : 0);
  };
  /** How far past the rock, seen from their own hull, the last bolt `client` fired is drawn. */
  const beyond = (client: PredictingClient): number => {
    const rock = client.roid('cargo');
    const bolt = client.boltsOf(client.pilot.id).at(-1);
    const hull = client.ship.position;
    return rock && bolt ? gap(bolt.position, hull) - gap(rock.position, hull) : 0;
  };
  bob.send('setHaulerUtility', { utilityId: 'tow_cable' });
  await flyTogether(world, clients, WARM_UP_FRAMES, aim);

  // Alice's bolt reaches the rock on her screen as Bob's line reaches it on the server's. Her page
  // has it strike, then hears that the rock is in tow and the bolt lives, and flies it on.
  crewmate.fire();
  let struck = false;
  let furthest = 0;
  await flyTogether(world, clients, 160, aim, (frame) => {
    if (frame === THROWN_AT) {
      bob.send('useAbility');
    }
    struck ||= crewmate.boltsOf(alice.id).length === 0;
    furthest = Math.max(furthest, struck ? beyond(crewmate) : 0);
  });
  expect(actor(latestFrame(bob), bob.id).harpoonTargetId).toBe('cargo');
  expect(struck).toBe(true);
  expect(furthest).toBeGreaterThan(60);

  // From then on both pages fly a bolt straight through, drawn on every frame. Alice's first is
  // still on its way out.
  for (const client of clients) {
    client.fire();
  }
  await flyTogether(world, clients, 90, aim, () => {
    expect(clients.map((client) => client.boltsOf(client.pilot.id).length)).toEqual([1, 2]);
  });
  for (const client of clients) {
    expect(beyond(client), client.pilot.name).toBeGreaterThan(60);
  }
  expect(rockIn(await bob.frame(), 'cargo').health).toBe(
    rockIn(latestFrame(alice), 'cargo').health
  );
});

test('A pilot whose ship lies against a rock can shoot it, though their guns stand inside its outline or past its far side', async () => {
  // The guns stand a third of the hull's radius out from it: past the middle of a rock of up to
  // 12 px at a Scout's nose or 15 px at a Hauler's, and past the whole of one of half that.
  for (const [kit, sizes] of [
    ['scout', [5, 6, 8, 10, 12, 40]],
    ['hauler', [5, 7, 8, 10, 12, 14, 40]],
  ] as const) {
    for (const size of sizes) {
      const rock = `${kit} against a rock of ${size} px`;
      const world = await testWorld({
        seed: 37,
        scene: {
          pilots: [{ name: 'Alice', kit, at: FIELD }],
          rocks: [
            {
              id: 'touching',
              material: 'metal',
              size,
              at: { x: FIELD.x + size + hullRadiusForKit(kit) + 0.5, y: FIELD.y },
            },
          ],
          joinProtection: false,
        },
      });
      const alice = world.pilot('Alice');
      const client = new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES);
      await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
      const { health, position } = rockIn(await alice.frame(), 'touching');
      const shot = client.fire();
      expect(shot.position.x, rock).toBeGreaterThan(position.x - size);
      // It lands at once on Alice's screen, and is never seen again.
      await flyTogether(
        world,
        [client],
        3 * ONE_WAY_FRAMES,
        () => hold,
        () => expect(client.boltsOf(alice.id), rock).toEqual([])
      );
      expect(shot.landing?.targetId, rock).toBe('touching');
      const struck = latestFrame(alice).state.asteroids.find(({ id }) => id === 'touching');
      expect(struck?.health ?? 0, rock).toBeLessThan(health);
    }
  }
});

test('A Hauler who has just lit a boost on the rock at their nose can shoot on through it', async () => {
  const SIZE = 20;
  const world = await testWorld({
    seed: 37,
    scene: {
      pilots: [{ name: 'Bob', kit: 'hauler', at: FIELD }],
      rocks: [
        {
          id: 'cargo',
          material: 'metal',
          size: SIZE,
          at: { x: FIELD.x + SIZE + hullRadiusForKit('hauler') + 1, y: FIELD.y },
        },
      ],
      joinProtection: false,
    },
  });
  const bob = world.pilot('Bob');
  // A Hauler who has picked up a Boost Coupling.
  world.engine.updatePlayer(bob.id, { equipment: ['boost_coupling'] });
  bob.send('setHaulerUtility', { utilityId: 'boost_coupling' });
  const client = new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  // Couples to the rock and lights the boost at once.
  bob.send('useAbility');
  bob.send('useAbility');
  await flyTogether(world, [client], 2 * ONE_WAY_FRAMES + 2, () => hold);
  const lit = rockIn(await bob.frame(), 'cargo');
  expect(lit.boost?.phase).toBe('burning');

  const shot = client.fire();
  expect(gap(shot.position, lit.position)).toBeLessThan(SIZE);
  // Bob sees it fly on every frame, and it flies on the server too from the frame it is heard.
  await flyTogether(
    world,
    [client],
    40,
    () => hold,
    (frame) => {
      expect(client.boltsOf(bob.id), `frame ${frame}`).toHaveLength(1);
      expect(world.engine.laserCombat.shots(), `frame ${frame}`).toHaveLength(
        frame + 1 < ONE_WAY_FRAMES ? 0 : 1
      );
    }
  );
  expect(rockIn(await bob.frame(), 'cargo').health).toBe(lit.health);
});

test('A pilot can shoot a chip of rock that has drifted half under their nose', async () => {
  const world = await testWorld({
    seed: 37,
    scene: {
      pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  const alice = world.pilot('Alice');
  const client = new PredictingClient(alice, await alice.frame(), 0);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  const rim = hullRadiusForKit('scout');
  world.addRock({
    id: 'chip',
    material: 'metal',
    size: 12,
    at: { x: FIELD.x + rim - 2, y: FIELD.y },
  });
  const { health } = rockIn(await alice.frame(), 'chip');
  client.fire();
  await flyTogether(world, [client], 1, () => hold);
  const struck = (await alice.frame()).state.asteroids.find(({ id }) => id === 'chip');
  expect(struck?.health ?? 0).toBeLessThan(health);
});

test('A pilot can shoot their way out from under a mirror rock that has rolled over their guns', async () => {
  const world = await testWorld({
    seed: 37,
    scene: {
      pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  const alice = world.pilot('Alice');
  const client = new PredictingClient(alice, await alice.frame(), 1);
  await flyTogether(world, [client], WARM_UP_FRAMES, () => face(0));
  // Its near face lies just ahead of the guns, which point out through it.
  const mirror = reflectiveMetalRock('mirror', { x: FIELD.x + 40, y: FIELD.y });
  mirror.rotation = Math.PI / 4;
  world.engine.asteroidLifecycle.insert(mirror);
  const shot = client.fire();
  expect(shot.position.x).toBeLessThan(mirror.position.x + mirror.size * Math.SQRT1_2);
  await flyTogether(world, [client], 20, () => hold);
  const [flown] = world.engine.laserCombat.shots();
  expect(flown?.bounces).toBe(0);
  expect(flown?.position.x).toBeGreaterThan(FIELD.x + 90);
});
