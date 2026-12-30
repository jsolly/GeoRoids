/* @vitest-environment node */
import { join } from 'node:path';
import { expect, it as test } from 'vitest';
import { GAME } from '../../shared/constants/gameplay';
import { FRAGMENT } from '../../shared/physics/fragments';
import { createGuestKey, createPageSessionId } from '../../shared/pilotResume';
import { sectorAt, WORLD } from '../../shared/world';
import type { AsteroidDestroyEvent, Position } from '../../shared-types';
import {
  centroid,
  depositsIn,
  fragmentsIn,
  framesAfter,
  ringAround,
  rockIn,
  scratchDirectory,
  testWorld,
} from './server.helpers';

// A rock big enough breaks into a ring of tumbling fragments the server simulates: they carry
// the rock's drift and spin, fly apart, knock into what they meet, settle and vanish within a few
// seconds. Every pilot near the break sees the same pieces; none is ever saved, mined or towed.

/** Open field far from Town Square's furnace intake and the landmark belt, inside one sector. */
const FIELD = { x: -9_000, y: 9_000 };
/** Satellite pickups wait out of every shot's way. */
const PICKUPS = { x: FIELD.x - 2_400, y: FIELD.y - 2_400 };
/** A large ice rock: one shot breaks it, and it is big enough to throw fragments. */
const LARGE = 46;
/** The Wiki's "about three seconds", bounded either side, in frames. */
const LIFETIME_FRAMES = { atLeast: 120, atMost: 240 };

/** The z of `a` × `b`. */
function cross(a: Position, b: Position): number {
  return a.x * b.y - a.y * b.x;
}

function minus(a: Position, b: Position): Position {
  return { x: a.x - b.x, y: a.y - b.y };
}

test('A pilot who shatters a drifting, spinning ice rock sees its fragments carry the drift and spin and fly apart', async () => {
  const at = { x: FIELD.x + 140, y: FIELD.y };
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [{ name: 'Miner', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'spinner',
          material: 'ice',
          size: LARGE,
          cracked: true,
          at,
          velocity: { x: 0.4, y: 0.2 },
          spin: 0.03,
        },
      ],
      pickupsAt: PICKUPS,
    },
  });
  const miner = world.pilot('Miner');

  await world.shoot(miner, 'spinner');
  const whole = miner.frames.findLast((frame) =>
    frame.state.asteroids.some((row) => row.id === 'spinner')
  );
  if (!whole) {
    throw new Error('The miner never saw the rock');
  }
  const parent = rockIn(whole, 'spinner');
  const thrown = fragmentsIn(await miner.frame());

  expect(thrown.length).toBeGreaterThanOrEqual(2);
  // Between them the pieces carry exactly the rock's drift and spin.
  const drift = centroid(thrown.map((piece) => piece.velocity));
  expect(drift.x).toBeCloseTo(parent.velocity.x, 2);
  expect(drift.y).toBeCloseTo(parent.velocity.y, 2);
  const spin = thrown.reduce((sum, piece) => sum + piece.angularVelocity, 0) / thrown.length;
  expect(spin).toBeCloseTo(parent.angularVelocity, 3);
  const middle = centroid(thrown.map((piece) => piece.position));
  for (const piece of thrown) {
    const arm = minus(piece.position, middle);
    const relative = minus(piece.velocity, drift);
    // Each flies outward from the break…
    expect(arm.x * relative.x + arm.y * relative.y).toBeGreaterThan(0);
    // …and keeps the sideways speed its point on the spinning rock had: spin times lever arm.
    expect(cross(arm, relative) / (arm.x * arm.x + arm.y * arm.y)).toBeCloseTo(
      parent.angularVelocity,
      3
    );
  }
});

test('A pilot sees the fragments of a rock broken inside a ring of metal rocks bounce off them and shove them', async () => {
  const core = { x: FIELD.x + 150, y: FIELD.y };
  // Seven metal rocks ring the core; the gap faces the pilot, so the shot gets in.
  const cage = ringAround(core, 8, 100, [4]).map((spot, index) => ({
    id: `cage-${index}`,
    material: 'metal' as const,
    size: 30,
    at: spot,
  }));
  const world = await testWorld({
    seed: 73,
    scene: {
      pilots: [{ name: 'Miner', kit: 'scout', at: FIELD }],
      rocks: [{ id: 'core', material: 'ice', size: LARGE, cracked: true, at: core }, ...cage],
      pickupsAt: PICKUPS,
    },
  });
  const miner = world.pilot('Miner');

  await world.shoot(miner, 'core');
  const broke = (await miner.frame()).tick;
  const felt = miner.impacts.length;
  await world.step(60);

  const after = framesAfter(miner, broke);
  const outward = (piece: { position: Position; velocity: Position }): number => {
    const arm = minus(piece.position, core);
    return (arm.x * piece.velocity.x + arm.y * piece.velocity.y) / Math.hypot(arm.x, arm.y);
  };
  const ids = new Set(after.flatMap((frame) => fragmentsIn(frame).map((piece) => piece.id)));
  const bounced = [...ids].filter((id) => {
    const track = after.flatMap((frame) => fragmentsIn(frame).filter((piece) => piece.id === id));
    const out = track.findIndex((piece) => outward(piece) > 0);
    return out >= 0 && track.slice(out).some((piece) => outward(piece) < 0);
  });
  expect(ids.size).toBeGreaterThanOrEqual(2);
  expect(bounced.length * 2).toBeGreaterThanOrEqual(ids.size);
  // The blows land on the ring, and the pilot feels rocks knock together there.
  const knocks = miner.impacts
    .slice(felt)
    .filter((impact) => impact.kinds[0] === 'rock' && impact.kinds[1] === 'rock');
  expect(knocks.length).toBeGreaterThan(0);
  // The metal took the fragments' momentum: some of the ring now drifts away from the core.
  const last = after.at(-1);
  if (!last) {
    throw new Error('The miner saw no frame after the break');
  }
  expect(depositsIn(last).some((row) => row.id.startsWith('cage-') && outward(row) > 0)).toBe(true);
});

test('A pilot sees fragments slow to rest, shrink, and vanish on the frame the server scheduled', async () => {
  const world = await testWorld({
    seed: 79,
    scene: {
      pilots: [{ name: 'Miner', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'settler',
          material: 'ice',
          size: LARGE,
          cracked: true,
          at: { x: FIELD.x + 140, y: FIELD.y },
        },
      ],
      pickupsAt: PICKUPS,
    },
  });
  const miner = world.pilot('Miner');

  await world.shoot(miner, 'settler');
  const first = await miner.frame();
  const thrown = fragmentsIn(first);
  const expiresAt = thrown[0]?.fragment?.expiresAt;
  if (expiresAt === undefined) {
    throw new Error('The break threw no fragment');
  }
  // One break, one schedule, about three seconds long.
  expect(thrown.every((piece) => piece.fragment?.expiresAt === expiresAt)).toBe(true);
  expect(expiresAt - first.tick).toBeGreaterThanOrEqual(LIFETIME_FRAMES.atLeast - 1);
  expect(expiresAt - first.tick).toBeLessThanOrEqual(LIFETIME_FRAMES.atMost);

  await world.step(expiresAt - first.tick + 2);
  const after = framesAfter(miner, first.tick);
  const ids = thrown.map((piece) => piece.id);
  for (const frame of after) {
    expect(fragmentsIn(frame).map((piece) => piece.id)).toEqual(frame.tick < expiresAt ? ids : []);
  }
  const lastSeen = after.findLast((frame) => frame.tick < expiresAt);
  if (!lastSeen) {
    throw new Error('The miner saw no frame before the fragments went');
  }
  for (const [index, piece] of fragmentsIn(lastSeen).entries()) {
    const start = thrown[index];
    if (!start) {
      throw new Error(`Fragment ${piece.id} appeared from nowhere`);
    }
    // Settled to a crawl, and smaller than it was thrown, so it fades out rather than pops.
    expect(Math.hypot(piece.velocity.x, piece.velocity.y)).toBeLessThan(
      Math.hypot(start.velocity.x, start.velocity.y) * 0.1
    );
    expect(Math.abs(piece.angularVelocity)).toBeLessThan(Math.abs(start.angularVelocity));
    expect(piece.size).toBeLessThan(start.size);
  }
});

test('A crew restarting the server while fragments fly finds the deposits it saved and no fragment', async () => {
  const path = join(scratchDirectory('fragments'), 'world.sqlite');
  const keeper = { x: FIELD.x, y: FIELD.y - 400 };
  const world = await testWorld({
    seed: 83,
    path,
    scene: {
      pilots: [{ name: 'Miner', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'shattered',
          material: 'ice',
          size: LARGE,
          cracked: true,
          at: { x: FIELD.x + 140, y: FIELD.y },
        },
        { id: 'keeper', material: 'ice', size: 20, at: keeper },
      ],
      pickupsAt: PICKUPS,
    },
  });
  await world.shoot(world.pilot('Miner'), 'shattered');
  await world.step(10);
  expect(fragmentsIn(await world.pilot('Miner').frame()).length).toBeGreaterThan(0);

  // The once-a-second save lands while the fragments are still flying.
  await world.save();
  await world.restart({ seed: 83, path });
  const back = await world.join('Miner', 'scout', createGuestKey(), createPageSessionId());
  world.place(back, FIELD);
  // The field's sectors wake on the once-a-second pass after the pilot arrives.
  await world.step(GAME.FPS + 10);
  const seen = await back.frame();

  expect(fragmentsIn(seen)).toEqual([]);
  expect(seen.state.asteroids.some((row) => row.id === 'keeper')).toBe(true);
  expect(seen.state.asteroids.some((row) => row.id === 'shattered')).toBe(false);
});

test('A pilot who breaks a rock and flies off before its fragments settle comes back to a sector that slept and saved without them', async () => {
  const path = join(scratchDirectory('fragments-sleep'), 'world.sqlite');
  const keeper = { x: FIELD.x, y: FIELD.y - 400 };
  // Far enough that the field's sector leaves the pilot's wake range on the next once-a-second pass.
  const away = { x: FIELD.x, y: FIELD.y - 10_000 };
  expect(Math.abs(sectorAt(away).y - sectorAt(FIELD).y) * WORLD.sectorSize).toBeGreaterThan(
    WORLD.interestRadius + WORLD.sectorSize
  );
  const world = await testWorld({
    seed: 107,
    path,
    scene: {
      pilots: [{ name: 'Miner', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'shattered',
          material: 'ice',
          size: LARGE,
          cracked: true,
          at: { x: FIELD.x + 140, y: FIELD.y },
        },
        { id: 'keeper', material: 'ice', size: 20, at: keeper },
      ],
      pickupsAt: PICKUPS,
    },
  });
  const miner = world.pilot('Miner');
  await world.shoot(miner, 'shattered');
  const thrown = fragmentsIn(await miner.frame());
  const expiresAt = thrown[0]?.fragment?.expiresAt;
  if (expiresAt === undefined) {
    throw new Error('The break threw no fragment');
  }
  expect(thrown.every((piece) => sectorAt(piece.position).id === sectorAt(FIELD).id)).toBe(true);

  // The pilot is gone (a respawn, a contour hop) while the fragments still fly: the field's sector
  // goes to sleep on the next once-a-second pass, and the once-a-second save writes it.
  world.place(miner, away);
  await world.step(GAME.FPS + 2);
  // Back before the fragments' scheduled end: the sector wakes with its saved rocks and no fragment.
  world.place(miner, FIELD);
  await world.step(GAME.FPS + 2);
  const returned = await miner.frame();
  expect(returned.tick).toBeLessThan(expiresAt);
  expect(fragmentsIn(returned)).toEqual([]);
  expect(returned.state.asteroids.some((row) => row.id === 'keeper')).toBe(true);
  // Every save went through: the world is still healthy.
  await world.save();
  expect((await world.health()).status).toBe(200);

  // And after a deploy the saved world holds the rocks and no fragment either.
  await world.restart({ seed: 107, path });
  const back = await world.join('Miner', 'scout', createGuestKey(), createPageSessionId());
  world.place(back, FIELD);
  await world.step(GAME.FPS + 10);
  const seen = await back.frame();

  expect(fragmentsIn(seen)).toEqual([]);
  expect(seen.state.asteroids.some((row) => row.id === 'keeper')).toBe(true);
  expect(seen.state.asteroids.some((row) => row.id === 'shattered')).toBe(false);
});

test('Pilots who break a crowd of rocks at once never see more fragments in one sector than its cap, and every break still shatters', async () => {
  const left = { x: FIELD.x - 300, y: FIELD.y };
  const right = { x: FIELD.x + 300, y: FIELD.y };
  const crowd = [
    ...ringAround(left, 4, 100).map((at, index) => ({ id: `left-${index}`, at })),
    ...ringAround(right, 4, 100).map((at, index) => ({ id: `right-${index}`, at })),
  ];
  // A third pilot waits at the far side of the same sector, clear of the crowd's loot.
  const waiting = { x: FIELD.x, y: FIELD.y - 700 };
  const late = { x: waiting.x, y: waiting.y - 160 };
  expect(sectorAt(late).id).toBe(sectorAt(left).id);
  const world = await testWorld({
    seed: 89,
    scene: {
      pilots: [
        { name: 'Left', kit: 'scout', at: left },
        { name: 'Right', kit: 'scout', at: right },
        { name: 'Waiting', kit: 'scout', at: waiting },
      ],
      rocks: [
        ...crowd.map((entry) => ({
          ...entry,
          material: 'ice' as const,
          size: LARGE,
          cracked: true,
        })),
        { id: 'late', material: 'ice', size: LARGE, cracked: true, at: late },
      ],
      pickupsAt: PICKUPS,
    },
  });
  const [leftPilot, rightPilot, waitingPilot] = [
    world.pilot('Left'),
    world.pilot('Right'),
    world.pilot('Waiting'),
  ];
  const mark = leftPilot.wire.mark();

  // Eight shots leave between two frames; every rock in the crowd breaks.
  for (const entry of crowd) {
    await world.fire(entry.id.startsWith('left') ? leftPilot : rightPilot, entry.id);
  }
  const start = (await leftPilot.frame()).tick;
  await world.step(60);

  const destroyed = leftPilot.wire.messages
    .slice(mark)
    .filter((message) => message.type === 'asteroidDestroy')
    .map((message) => message.data as AsteroidDestroyEvent);
  const byName = (a: string, b: string): number => a.localeCompare(b);
  expect(destroyed.map((event) => event.asteroidId).sort(byName)).toEqual(
    crowd.map((entry) => entry.id).sort(byName)
  );
  // A break past the cap still tells every browser what to throw as dust and sparks.
  expect(destroyed.every((event) => event.debris?.size === LARGE)).toBe(true);
  const counts = framesAfter(leftPilot, start).map((frame) => fragmentsIn(frame).length);
  expect(Math.max(...counts)).toBe(FRAGMENT.SECTOR_CAP);

  // Once those fragments are gone the sector has room again: the next break throws its own.
  await world.step(FRAGMENT.LIFETIME_FRAMES);
  expect(fragmentsIn(await leftPilot.frame())).toEqual([]);
  await world.shoot(waitingPilot, 'late');
  expect(fragmentsIn(await waitingPilot.frame()).length).toBeGreaterThan(0);
});

test('Five pilots who each shatter a crowd of rocks in their own sector never leave the world holding more fragments than its cap', async () => {
  const names = ['One', 'Two', 'Three', 'Four', 'Five'];
  const spots = names.map((_, index) => ({ x: FIELD.x + index * WORLD.sectorSize, y: FIELD.y }));
  expect(new Set(spots.map((spot) => sectorAt(spot).id)).size).toBe(names.length);
  // Every sector alone could fill to its own cap, which is more than the world may hold.
  expect(names.length * FRAGMENT.SECTOR_CAP).toBeGreaterThan(FRAGMENT.WORLD_CAP);
  const crowds = spots.map((spot, pilot) =>
    ringAround(spot, 8, 140).map((at, index) => ({ id: `rock-${pilot}-${index}`, at }))
  );
  const world = await testWorld({
    seed: 109,
    scene: {
      pilots: spots.map((at, index) => ({ name: names[index] ?? '', kit: 'scout' as const, at })),
      rocks: crowds
        .flat()
        .map((entry) => ({ ...entry, material: 'ice' as const, size: LARGE, cracked: true })),
      pickupsAt: PICKUPS,
    },
  });
  const pilots = names.map((name) => world.pilot(name));
  const start = (await world.pilot('One').frame()).tick;

  // Every shot leaves between two frames, enough of them to fill every sector.
  for (const [index, pilot] of pilots.entries()) {
    for (const rock of crowds[index] ?? []) {
      await world.fire(pilot, rock.id);
    }
  }
  await world.step(60);

  const live = new Map<number, Set<string>>();
  for (const pilot of pilots) {
    for (const frame of framesAfter(pilot, start)) {
      const ids = live.get(frame.tick) ?? new Set<string>();
      for (const piece of fragmentsIn(frame)) {
        ids.add(piece.id);
      }
      live.set(frame.tick, ids);
    }
  }
  expect(Math.max(...[...live.values()].map((ids) => ids.size))).toBe(FRAGMENT.WORLD_CAP);
});

test('Three pilots around a break see the same fragments in the same places on every frame', async () => {
  const at = { x: FIELD.x + 160, y: FIELD.y };
  const world = await testWorld({
    seed: 97,
    scene: {
      pilots: [
        { name: 'Shooter', kit: 'scout', at: FIELD },
        { name: 'Hauler', kit: 'hauler', at: { x: FIELD.x + 160, y: FIELD.y + 400 } },
        { name: 'Scout', kit: 'scout', at: { x: FIELD.x + 500, y: FIELD.y - 300 } },
      ],
      rocks: [
        {
          id: 'shared',
          material: 'crystal',
          size: 58,
          cracked: true,
          at,
          velocity: { x: -0.2, y: 0.1 },
        },
        { id: 'bystander', material: 'metal', size: 30, at: { x: at.x + 110, y: at.y + 30 } },
      ],
      pickupsAt: PICKUPS,
    },
  });
  const crew = [world.pilot('Shooter'), world.pilot('Hauler'), world.pilot('Scout')] as const;

  await world.shoot(crew[0], 'shared');
  const broke = (await crew[0].frame()).tick;
  await world.step(90);

  const views = crew.map((pilot) => new Map(framesAfter(pilot, broke).map((f) => [f.tick, f])));
  const ticks = [...(views[0]?.keys() ?? [])].filter((tick) =>
    views.every((view) => view.has(tick))
  );
  expect(ticks.length).toBeGreaterThan(30);
  let seen = 0;
  for (const tick of ticks) {
    const [first, ...others] = views.map((view) => {
      const frame = view.get(tick);
      if (!frame) {
        throw new Error(`A pilot has no frame for tick ${tick}`);
      }
      return fragmentsIn(frame);
    });
    seen += first?.length ?? 0;
    for (const other of others) {
      expect(other).toEqual(first);
    }
  }
  expect(seen).toBeGreaterThan(0);
});

test('A pilot who shoots a big rubble fragment breaks it to nothing: no new deposit and no points', async () => {
  const boulder = { x: FIELD.x + 200, y: FIELD.y };
  const world = await testWorld({
    seed: 101,
    scene: {
      pilots: [{ name: 'Miner', kit: 'scout', at: FIELD }],
      // Rubble large enough that its biggest fragments are themselves big enough to split.
      rocks: [{ id: 'boulder', material: 'rubble', size: 88, cracked: true, at: boulder }],
      pickupsAt: PICKUPS,
    },
  });
  const miner = world.pilot('Miner');

  await world.shoot(miner, 'boulder');
  await world.step(30);
  const settled = await miner.frame();
  const piece = fragmentsIn(settled).find((row) => row.size > 20);
  if (!piece) {
    throw new Error('The boulder threw no fragment big enough to split');
  }
  // Fly round to the piece's outer side, so the shot meets it before anything else.
  const arm = minus(piece.position, boulder);
  const reach = Math.hypot(arm.x, arm.y);
  world.place(miner, {
    x: piece.position.x + (arm.x / reach) * 140,
    y: piece.position.y + (arm.y / reach) * 140,
  });
  await world.step(2);
  const before = await miner.frame();
  const deposits = depositsIn(before).map((row) => row.id);
  const points = before.state.loot.filter((drop) => drop.kind === 'points').length;
  const mark = miner.wire.mark();

  await world.shoot(miner, piece.id);
  const after = await miner.frame();

  const told = miner.wire.messages.slice(mark);
  expect(
    told
      .filter((message) => message.type === 'asteroidDestroy')
      .map((message) => (message.data as AsteroidDestroyEvent).asteroidId)
  ).toEqual([piece.id]);
  expect(told.filter((message) => message.type === 'asteroidCreateBatch')).toEqual([]);
  expect(depositsIn(after).map((row) => row.id)).toEqual(deposits);
  expect(after.state.loot.filter((drop) => drop.kind === 'points')).toHaveLength(points);
});

test('A pilot far across the belt is sent none of the fragments of a distant break while the crew beside it sees them all', async () => {
  const at = { x: FIELD.x + 140, y: FIELD.y };
  // Beyond the asteroid radar circle, but still inside the wider interest square.
  const far = { x: at.x, y: at.y + WORLD.asteroidInterestRadius + 400 };
  const world = await testWorld({
    seed: 103,
    scene: {
      pilots: [
        { name: 'Near', kit: 'scout', at: FIELD },
        { name: 'Far', kit: 'scout', at: far },
      ],
      rocks: [{ id: 'distant', material: 'ice', size: LARGE, cracked: true, at }],
      pickupsAt: PICKUPS,
    },
  });
  const [near, away] = [world.pilot('Near'), world.pilot('Far')];

  await world.shoot(near, 'distant');
  const broke = (await near.frame()).tick;
  await world.step(30);

  const seenNear = framesAfter(near, broke).flatMap((frame) => fragmentsIn(frame));
  expect(seenNear.length).toBeGreaterThan(0);
  expect(framesAfter(away, broke).flatMap((frame) => fragmentsIn(frame))).toEqual([]);
});
