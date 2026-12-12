import { describe, expect, test } from 'vitest';
import { AsteroidManager } from '../../../server/core/AsteroidManager';
import { RNGService } from '../../../server/core/RNGService';
import { ActiveBodySet, type PairSource } from '../../../shared/physics/activeBodies';
import {
  asteroidBodyInto,
  asteroidMass,
  type ContactBody,
  emptyContactBody,
  PHYSICS,
  ROCK_SEPARATION,
  shipBodyInto,
} from '../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../shared/physics/contact';
import { getShipKit } from '../../../shared/shipKits';
import type { AsteroidData, AsteroidMaterial } from '../../../shared-types';

function rock(
  id: string,
  x: number,
  y: number,
  options: { size?: number; vx?: number; vy?: number; material?: AsteroidMaterial } = {}
): AsteroidData {
  return {
    id,
    position: { x, y },
    velocity: { x: options.vx ?? 0, y: options.vy ?? 0 },
    size: options.size ?? 20,
    material: options.material ?? 'rubble',
    rotation: 0,
    angularVelocity: 0,
    health: 40,
    maxHealth: 40,
    jaggedness: 0.4,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

/** A free disc with explicit response values, for the textbook cases. */
function disc(
  x: number,
  y: number,
  vx: number,
  vy: number,
  mass: number,
  radius: number,
  restitution: number,
  friction = 0
): ContactBody {
  return {
    position: { x, y },
    velocity: { x: vx, y: vy },
    spin: 0,
    radius,
    invMass: 1 / mass,
    invInertia: 2 / (mass * radius * radius),
    restitution,
    friction,
  };
}

function momentum(bodies: ContactBody[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const body of bodies) {
    x += body.velocity.x / body.invMass;
    y += body.velocity.y / body.invMass;
  }
  return { x, y };
}

/** Linear plus spin angular momentum about the origin. */
function angularMomentum(bodies: ContactBody[]): number {
  let total = 0;
  for (const body of bodies) {
    const mass = 1 / body.invMass;
    total += mass * (body.position.x * body.velocity.y - body.position.y * body.velocity.x);
    total += body.invInertia > 0 ? body.spin / body.invInertia : 0;
  }
  return total;
}

function kineticEnergy(bodies: ContactBody[]): number {
  let total = 0;
  for (const body of bodies) {
    const mass = 1 / body.invMass;
    total += 0.5 * mass * (body.velocity.x ** 2 + body.velocity.y ** 2);
    total += body.invInertia > 0 ? (0.5 * body.spin ** 2) / body.invInertia : 0;
  }
  return total;
}

/** A brute-force pair source over a few rocks, standing in for the spatial index. */
function rocksSource(rocks: AsteroidData[], searches: string[] = []): PairSource<AsteroidData> {
  return {
    body: (id) => rocks.find((candidate) => candidate.id === id),
    near: (body, _margin, visit) => {
      searches.push(body.id);
      for (const candidate of rocks) {
        visit(candidate);
      }
    },
    fill: (out, body) => {
      asteroidBodyInto(out, body);
      return true;
    },
  };
}

/** One tick of pair tests; returns the pairs that resolved, as `first|second` ids. */
function collideOnce(
  awake: ActiveBodySet<AsteroidData>,
  source: PairSource<AsteroidData>,
  fastest: number
): string[] {
  const pairs: string[] = [];
  awake.collide(source, fastest, (a, b) => pairs.push(`${a.id}|${b.id}`));
  return pairs;
}

/** Move every rock one tick; returns the furthest any moved, as the belt pass reports. */
function drift(rocks: AsteroidData[]): number {
  let fastest = 0;
  for (const body of rocks) {
    body.position.x += body.velocity.x;
    body.position.y += body.velocity.y;
    body.rotation += body.angularVelocity;
    fastest = Math.max(fastest, Math.hypot(body.velocity.x, body.velocity.y));
  }
  return fastest;
}

describe('Rocks trade momentum and spin when they touch', () => {
  test('an elastic head-on contact conserves momentum and energy and swaps equal speeds', () => {
    const a = disc(0, 0, 2, 0, 400, 20, 1);
    const b = disc(39.5, 0, -1, 0, 400, 20, 1);
    const before = momentum([a, b]);
    const energy = kineticEnergy([a, b]);

    const contact = emptyContactResult();
    expect(resolveContact(a, b, ROCK_SEPARATION, contact)).toBe(true);

    expect(a.velocity.x).toBeCloseTo(-1, 12);
    expect(b.velocity.x).toBeCloseTo(2, 12);
    expect(momentum([a, b]).x).toBeCloseTo(before.x, 9);
    expect(momentum([a, b]).y).toBeCloseTo(before.y, 9);
    expect(kineticEnergy([a, b])).toBeCloseTo(energy, 9);
    // Closing at 3 px per tick, 400-unit bodies: the impulse is m·Δv = 400 × 3.
    expect(contact.impulse).toBeCloseTo(1200, 9);
    expect(contact.normalX).toBeCloseTo(1, 12);
  });

  test('an elastic contact between unequal masses conserves momentum along both axes', () => {
    const a = disc(0, 0, 1.5, 0.4, 900, 30, 1);
    const b = disc(40, 22, -0.3, -0.2, 250, 20, 1);
    const before = momentum([a, b]);
    const energy = kineticEnergy([a, b]);

    expect(resolveContact(a, b, ROCK_SEPARATION, emptyContactResult())).toBe(true);

    const after = momentum([a, b]);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(kineticEnergy([a, b])).toBeCloseTo(energy, 9);
  });

  test('a glancing blow sets both rocks spinning while a square one does not', () => {
    // Rough rubble grazes a second rubble rock off-centre.
    const glancing = [
      asteroidBodyInto(emptyContactBody(), rock('a', 0, 0, { vx: 2 })),
      asteroidBodyInto(emptyContactBody(), rock('b', 30, 25)),
    ] as const;
    const square = [
      asteroidBodyInto(emptyContactBody(), rock('c', 0, 0, { vx: 2 })),
      asteroidBodyInto(emptyContactBody(), rock('d', 39.5, 0)),
    ] as const;
    const before = angularMomentum([...glancing]);

    // No position correction here, so the orbital part of the angular
    // momentum only changes through the impulses being checked.
    expect(
      resolveContact(
        glancing[0],
        glancing[1],
        { fraction: 0, maxPush: 0, moves: 'both' },
        emptyContactResult()
      )
    ).toBe(true);
    expect(resolveContact(square[0], square[1], ROCK_SEPARATION, emptyContactResult())).toBe(true);

    // Friction acts at the shared contact point, equal and opposite, from
    // opposite sides of it, so it turns both rocks the same way, like two
    // wheels rubbing past each other; angular momentum is only exchanged.
    expect(glancing[0].spin).toBeGreaterThan(0.001);
    expect(glancing[1].spin).toBeGreaterThan(0.001);
    expect(angularMomentum([...glancing])).toBeCloseTo(before, 6);
    expect(square[0].spin).toBe(0);
    expect(square[1].spin).toBe(0);
  });

  test('a heavy metal rock shoulders a light ice rock aside, and ice bounces off metal', () => {
    const metal = rock('metal', 0, 0, { size: 40, material: 'metal', vx: 1 });
    const ice = rock('ice', 54.5, 0, { size: 15, material: 'ice' });
    expect(asteroidMass(metal)).toBeGreaterThan(asteroidMass(ice) * 10);
    const heavy = asteroidBodyInto(emptyContactBody(), metal);
    const light = asteroidBodyInto(emptyContactBody(), ice);
    const contact = emptyContactResult();
    expect(resolveContact(heavy, light, ROCK_SEPARATION, contact)).toBe(true);
    // The metal rock keeps rolling forward; the ice flies off faster than it came.
    expect(metal.velocity.x).toBeGreaterThan(0.8);
    expect(ice.velocity.x).toBeGreaterThan(1);
    expect(contact.deltaB).toBeGreaterThan(contact.deltaA * 10);

    const striker = rock('striker', 0, 0, { size: 15, material: 'ice', vx: 1 });
    const anvil = rock('anvil', 54.5, 0, { size: 40, material: 'metal' });
    expect(
      resolveContact(
        asteroidBodyInto(emptyContactBody(), striker),
        asteroidBodyInto(emptyContactBody(), anvil),
        ROCK_SEPARATION,
        emptyContactResult()
      )
    ).toBe(true);
    expect(striker.velocity.x).toBeLessThan(0);
    expect(anvil.velocity.x).toBeGreaterThan(0);
    expect(anvil.velocity.x).toBeLessThan(0.2);
  });

  test('a Hauler outweighs a Scout, so the same rock barely moves a Hauler', () => {
    expect(getShipKit('hauler').mass).toBeGreaterThan(getShipKit('scout').mass * 2);
    const speeds = (['scout', 'hauler'] as const).map((kitId) => {
      const ship = { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 } };
      const body = shipBodyInto(emptyContactBody(), ship, kitId, 15);
      const incoming = asteroidBodyInto(
        emptyContactBody(),
        rock(`rock-${kitId}`, 34.5, 0, { vx: -1.5 })
      );
      expect(resolveContact(body, incoming, ROCK_SEPARATION, emptyContactResult())).toBe(true);
      // A hull never spins from a contact; the pilot keeps the heading.
      expect(body.spin).toBe(0);
      return Math.abs(ship.velocity.x);
    });
    expect(speeds[0]).toBeGreaterThan((speeds[1] ?? 0) * 2);
  });

  test('sleeping rocks pass no pair test until an awake rock touches one', () => {
    // Two drifters overlap far from anyone: asleep, nothing resolves them.
    const sleeperA = rock('sleeper-a', 1000, 0, { vx: 0.5 });
    const sleeperB = rock('sleeper-b', 1030, 0, { vx: -0.5 });
    // An awake rock closes on a third, sleeping one.
    const striker = rock('striker', 0, 0, { vx: 1 });
    const target = rock('target', 50, 0);
    const rocks = [sleeperA, sleeperB, striker, target];
    const awake = new ActiveBodySet<AsteroidData>();
    awake.wake(striker);
    const contacts: string[] = [];

    for (let tick = 0; tick < 20; tick++) {
      const fastest = drift(rocks);
      awake.collide(rocksSource(rocks), fastest, (a, b) => contacts.push(`${a.id}|${b.id}`));
    }

    expect(awake.has('sleeper-a')).toBe(false);
    expect(awake.has('sleeper-b')).toBe(false);
    expect(sleeperA.velocity.x).toBe(0.5);
    expect(sleeperB.velocity.x).toBe(-0.5);
    // The touch woke the target and pushed it along.
    expect(contacts[0]).toBe('striker|target');
    expect(contacts.some((pair) => pair.includes('sleeper'))).toBe(false);
    expect(awake.has('target')).toBe(true);
    expect(target.velocity.x).toBeGreaterThan(0.5);
  });

  test('a rock nothing touches again falls asleep after the sleep delay', () => {
    const lone = rock('lone', 0, 0, { vx: 0.2 });
    const awake = new ActiveBodySet<AsteroidData>();
    awake.wake(lone);
    for (let tick = 0; tick < PHYSICS.SLEEP_FRAMES - 1; tick++) {
      awake.collide(rocksSource([lone]), drift([lone]), () => undefined);
    }
    expect(awake.has(lone.id)).toBe(true);
    awake.collide(rocksSource([lone]), drift([lone]), () => undefined);
    expect(awake.has(lone.id)).toBe(false);
    expect(awake.size).toBe(0);
  });

  test('an awake rock with open space around it skips searching until drift could close the gap', () => {
    // 40 px of open space, closing at 1 px per tick.
    const seeker = rock('seeker', 0, 0, { vx: 0.5 });
    const drifter = rock('drifter', 80, 0, { vx: -0.5 });
    const rocks = [seeker, drifter];
    const awake = new ActiveBodySet<AsteroidData>();
    awake.wake(seeker);
    const searches: string[] = [];
    let deepest = 0;
    let contactTick = -1;

    for (let tick = 0; tick < 60 && contactTick < 0; tick++) {
      const fastest = drift(rocks);
      deepest = Math.max(deepest, 40 - (drifter.position.x - seeker.position.x));
      if (collideOnce(awake, rocksSource(rocks, searches), fastest).length > 0) {
        contactTick = tick;
      }
    }

    // The contact still lands on the first tick the circles touch...
    expect(contactTick).toBeGreaterThan(35);
    expect(deepest).toBeLessThanOrEqual(2);
    expect(seeker.velocity.x).toBeLessThan(0);
    // ...but the search ran only a handful of times on the way in.
    expect(searches.length).toBeLessThan(10);
    expect(searches.length).toBeGreaterThan(1);
  });

  test('a crowd jostling in a pen never lets an awake pair pass through', () => {
    // Fifty rocks at the drift ceiling in a pen with mirrored walls: lists go
    // stale constantly, from drift, from contact shoves and from walls.
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const pen = 420;
    const rocks: AsteroidData[] = [];
    for (let i = 0; i < 50; i++) {
      const heading = random() * Math.PI * 2;
      const speed = PHYSICS.DRIFT_CEILING * (0.4 + 0.6 * random());
      rocks.push(
        rock(`crowd-${i}`, (i % 7) * 60, Math.floor(i / 7) * 60, {
          size: 10 + random() * 16,
          vx: Math.cos(heading) * speed,
          vy: Math.sin(heading) * speed,
        })
      );
    }
    const awake = new ActiveBodySet<AsteroidData>();
    const source = rocksSource(rocks);
    let deepest = 0;
    let contacts = 0;

    for (let tick = 0; tick < 600; tick++) {
      const fastest = drift(rocks);
      for (const body of rocks) {
        for (const axis of ['x', 'y'] as const) {
          if (body.position[axis] < 0 || body.position[axis] > pen) {
            body.velocity[axis] = -body.velocity[axis];
          }
        }
        // A hull keeps the whole pen in view.
        awake.wake(body, 0);
      }
      contacts += collideOnce(awake, source, fastest).length;
      if (tick < 120) {
        continue; // the starting grid overlaps; let it settle first
      }
      for (let i = 0; i < rocks.length; i++) {
        for (let j = i + 1; j < rocks.length; j++) {
          const a = rocks[i];
          const b = rocks[j];
          if (a && b) {
            const gap = Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y);
            deepest = Math.max(deepest, a.size + b.size - gap);
          }
        }
      }
    }

    expect(contacts).toBeGreaterThan(500);
    // A pair caught every tick never sinks past one tick of closing plus the
    // correction it is still working off; a missed pair sinks a further 4.5 px
    // (two rocks at the ceiling) every tick it is missed.
    expect(deepest).toBeLessThan(2);
  });

  test('a rock shoved across open space by contact corrections still meets what it reaches', () => {
    // A small rock buried in a big one is pushed out, a few px a tick, by
    // position correction alone: nothing has any velocity, so drift never
    // spends a margin. Its list was built when the far rock lay well outside it.
    const buried = rock('buried', 0, 0, { size: 10, material: 'ice' });
    const host = rock('host', -0.5, 0, { size: 100, material: 'metal' });
    const far = rock('far', 125, 0, { size: 20 });
    const rocks = [buried, host, far];
    const awake = new ActiveBodySet<AsteroidData>();
    let deepest = 0;
    let met = -1;

    for (let tick = 0; tick < 40; tick++) {
      for (const body of rocks) {
        awake.wake(body, 0);
      }
      const pairs = collideOnce(awake, rocksSource(rocks), drift(rocks));
      if (met < 0 && pairs.some((pair) => pair.includes('far') && pair.includes('buried'))) {
        met = tick;
      }
      const gap = Math.hypot(
        far.position.x - buried.position.x,
        far.position.y - buried.position.y
      );
      deepest = Math.max(deepest, buried.size + far.size - gap);
    }

    expect(met).toBeGreaterThan(5);
    // Caught the tick it arrives, so it never sinks past one shove.
    expect(deepest).toBeLessThan(ROCK_SEPARATION.maxPush + 1);
  });

  test('two awake rocks closing head-on from just outside each list still meet', () => {
    // Each list is built with the other rock just beyond the margin, and the
    // pair closes at twice the fastest rock's speed.
    const gap = PHYSICS.SCAN_MARGIN + 6;
    const left = rock('left', 0, 0, { vx: 1 });
    const right = rock('right', 40 + gap, 0, { vx: -1 });
    const rocks = [left, right];
    const awake = new ActiveBodySet<AsteroidData>();
    awake.wake(left);
    awake.wake(right);
    awake.collide(rocksSource(rocks), 0, () => undefined);
    let met = -1;

    for (let tick = 1; tick < 60 && met < 0; tick++) {
      if (collideOnce(awake, rocksSource(rocks), drift(rocks)).length > 0) {
        met = tick;
      }
    }

    // The first tick the circles overlap rather than just meet.
    expect(met).toBe(gap / 2 + 1);
    expect(left.velocity.x).toBeLessThan(0);
    expect(right.velocity.x).toBeGreaterThan(0);
  });

  test('a rock that drifts in long after the pass that moved it fell asleep is still met', () => {
    // The belt barely drifts, so drift alone would leave the watcher's list
    // standing for hundreds of ticks. A rock is set down beside it, lists the
    // watcher, falls asleep, and only then drifts the last stretch in.
    const watcher = rock('watcher', 0, 0);
    const wanderer = rock('wanderer', 200, 0, { vx: -0.05 });
    const rocks = [watcher, wanderer];
    const awake = new ActiveBodySet<AsteroidData>();
    let met = -1;

    for (let tick = 0; tick < 800 && met < 0; tick++) {
      awake.wake(watcher, 0);
      if (tick === 10) {
        // An edit moves it outside the belt pass; that wakes it with a spent margin.
        wanderer.position.x = 60;
        awake.wake(wanderer);
      }
      if (collideOnce(awake, rocksSource(rocks), drift(rocks)).length > 0) {
        met = tick;
      }
    }

    expect(awake.has(wanderer.id)).toBe(true); // the contact woke it again
    expect(met).toBeGreaterThan(10 + PHYSICS.SLEEP_FRAMES);
    expect(wanderer.position.x - watcher.position.x).toBeGreaterThan(
      watcher.size + wanderer.size - 1
    );
  });

  test('identical belts collide to identical results', () => {
    function run(): AsteroidData[] {
      const manager = new AsteroidManager(new RNGService(5));
      // A packed cluster of mixed minerals, all moving: many contacts per tick.
      const materials: AsteroidMaterial[] = ['ice', 'rubble', 'crystal', 'metal'];
      for (let i = 0; i < 24; i++) {
        const angle = i * 2.399;
        manager.addAsteroid(
          rock(`cluster-${i}`, Math.cos(angle) * (40 + i * 9), Math.sin(angle) * (40 + i * 9), {
            size: 12 + (i % 5) * 6,
            material: materials[i % 4] ?? 'rubble',
            vx: -Math.cos(angle) * 0.9,
            vy: -Math.sin(angle) * 0.9,
          })
        );
      }
      for (let tick = 0; tick < 240; tick++) {
        manager.updateMotion();
        if (tick % PHYSICS.WAKE_REFRESH_FRAMES === 0) {
          manager.wakeAround({ x: 0, y: 0 }, PHYSICS.WAKE_RADIUS);
        }
        manager.collideAwake(new Set(), () => undefined);
      }
      return manager.getAllAsteroids();
    }

    const first = run();
    const second = run();
    expect(second).toEqual(first);
    // The cluster really interacted: rocks spin and none kept its inbound heading.
    expect(first.filter((body) => body.angularVelocity !== 0).length).toBeGreaterThan(10);
  });
});
