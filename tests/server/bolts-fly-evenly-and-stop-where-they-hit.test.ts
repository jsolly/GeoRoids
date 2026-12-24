/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { LASER } from '../../shared/constants/gameplay';
import {
  BoltWatch,
  cruise,
  face,
  flyTogether,
  gap,
  hold,
  PredictingClient,
  reflectiveMetalRock,
  rockIn,
  testWorld,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** One way, in frames: 150 ms each way, the worst latency the game is tuned for. */
const ONE_WAY_FRAMES = 9;
/** Frames a browser needs to hear a crew and measure its clock: two trips and the delay. */
const WARM_UP_FRAMES = 4 * ONE_WAY_FRAMES;
/** Half its speed: the most a bolt runs fast or slow while it settles where the server has it. */
const EVEN = { min: 0.5, max: 1.5 };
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
