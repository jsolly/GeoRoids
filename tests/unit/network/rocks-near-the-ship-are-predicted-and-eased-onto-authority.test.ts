import { expect, test } from 'vitest';
import { SHIP_CONTACT } from '../../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { AsteroidData } from '../../../shared-types';
import { Player } from '../../../src/entities/player/Player';
import { Roid } from '../../../src/entities/roid/Roid';
import {
  localHullRams,
  resolveLocalShipContacts,
} from '../../../src/network/prediction/localShipContacts';
import { MotionDiagnostics } from '../../../src/network/prediction/motionDiagnostics';
import { INTERPOLATION_DELAY_TICKS, NetClock } from '../../../src/network/prediction/netClock';
import {
  ROCK_SNAP_PX,
  type RockFrame,
  RockMotion,
} from '../../../src/network/prediction/rockMotion';
import { asteroidRow } from '../../support/asteroid-row';

/**
 * One browser: a local hull, the rocks it knows, and a clock that has
 * measured a 10-tick lead (the server reads a pose 10 ticks after it leaves).
 */
function browser() {
  const clock = new NetClock();
  const diagnostics = new MotionDiagnostics();
  const rocks = new RockMotion(diagnostics);
  const pilot = new Player({ id: 'pilot', name: 'Pilot', type: 'local' });
  const ship = pilot.ship;
  ship.position = { x: 0, y: 0 };
  ship.velocity = { x: 0, y: 0 };
  ship.health = 100;
  // Past the spawn blink: the hull rams rocks.
  ship.blinkCount = 0;
  ship.spawnProtectionTimer = 0;
  let sequence = 0;
  clock.notePoseSent(++sequence);
  clock.noteSnapshot(10, sequence);
  const frame: RockFrame = { clock, hull: ship, remoteCargo: new Set() };
  return {
    clock,
    diagnostics,
    rocks,
    ship,
    frame,
    /** One game frame, in the game loop's order, with a pose sent at its end. */
    tick(moveShip = () => {}) {
      clock.advanceFrame();
      moveShip();
      rocks.step(frame);
      const hits = resolveLocalShipContacts(ship, 0, rocks, diagnostics);
      rocks.present();
      sequence += 1;
      clock.notePoseSent(sequence);
      rocks.notePoseSent(
        sequence,
        Math.round(clock.predictionTick()),
        { position: { ...ship.position }, velocity: { ...ship.velocity } },
        localHullRams(ship, 0)
      );
      return hits;
    },
    /** The sequence of the last pose sent. */
    lastPose() {
      return sequence;
    },
    /** The server, ten ticks ahead of the frame count, reports rows and the last pose it read. */
    snapshot(rows: { roid: Roid; row: AsteroidData }[], ack = sequence) {
      const tick = clock.currentFrame() + 10;
      clock.noteSnapshot(tick, ack);
      for (const { roid, row } of rows) {
        rocks.receive(roid, row, tick);
      }
      return tick;
    },
  };
}

function rock(x: number, y: number, size = 20, id = 'rock'): { roid: Roid; row: AsteroidData } {
  const row = asteroidRow({ x, y }, size, id);
  return { roid: new Roid(row), row };
}

test('a rock near the ship moves every frame on the shared belt step at the ship’s tick', () => {
  const view = browser();
  const near = rock(100, 0);
  near.row.velocity = { x: 1, y: -0.5 };
  near.row.angularVelocity = 0.02;
  // Reported at tick 10, read by a browser flying tick 10: no time to carry.
  view.rocks.receive(near.roid, near.row, 10);
  for (let frame = 1; frame <= 30; frame++) {
    view.tick();
    expect(near.roid.position.x).toBeCloseTo(100 + frame, 10);
    expect(near.roid.position.y).toBeCloseTo(-0.5 * frame, 10);
    expect(near.roid.angle).toBeCloseTo(0.02 * frame, 10);
  }
  expect(view.rocks.predicted().map((predicted) => predicted.roid)).toEqual([near.roid]);
});

test('a snapshot is carried forward to the ship’s tick, so a consistent server never moves the drawn rock', () => {
  const view = browser();
  const near = rock(100, 0);
  near.row.velocity = { x: 0.5, y: 0 };
  view.rocks.receive(near.roid, near.row, 10);
  for (let frame = 1; frame <= 60; frame++) {
    view.tick();
    if (frame % 2 === 0) {
      // The server's rock at its own tick, which is ten ticks behind the ship's.
      const tick = view.clock.currentFrame() + 10;
      view.clock.noteSnapshot(tick);
      const serverTick = tick - 10;
      view.rocks.receive(
        near.roid,
        { ...near.row, position: { x: 100 + 0.5 * (serverTick - 10), y: 0 } },
        serverTick
      );
    }
    expect(near.roid.position.x).toBeCloseTo(100 + 0.5 * frame, 10);
  }
  expect(view.diagnostics.report().rockBlends).toBe(0);
  expect(view.diagnostics.report().rockSnaps).toBe(0);
});

test('a rock the server reports off course eases onto it, never faster than 4 px a frame', () => {
  const view = browser();
  const near = rock(100, 0);
  view.rocks.receive(near.roid, near.row, 10);
  view.tick();
  // A rock-on-rock knock the browser never saw: the server has it 60 px away.
  view.rocks.receive(near.roid, { ...near.row, position: { x: 160, y: 0 } }, 11);
  expect(near.roid.position.x).toBe(100);
  let previous = near.roid.position.x;
  for (let frame = 0; frame < 90; frame++) {
    view.tick();
    const step = near.roid.position.x - previous;
    expect(step).toBeGreaterThanOrEqual(0);
    expect(step).toBeLessThanOrEqual(4 + 1e-9);
    previous = near.roid.position.x;
  }
  expect(near.roid.position.x).toBeCloseTo(160, 1);
  expect(view.diagnostics.report()).toMatchObject({ rockBlends: 1, rockSnaps: 0 });
});

test('only a correction past the snap limit jumps', () => {
  const view = browser();
  const near = rock(100, 0);
  view.rocks.receive(near.roid, near.row, 10);
  view.tick();
  view.rocks.receive(near.roid, { ...near.row, position: { x: 100, y: ROCK_SNAP_PX + 1 } }, 11);
  // The next frame folds the snapshot in, and jumps there.
  view.tick();
  expect(near.roid.position.y).toBe(ROCK_SNAP_PX + 1);
  expect(view.diagnostics.report()).toMatchObject({ rockBlends: 0, rockSnaps: 1 });
});

test('a correction that lands a rock on the parked ship eases the hull out instead of throwing it, and leaves the rock where the server put it', () => {
  const view = browser();
  const near = rock(100, 0, 20);
  view.rocks.receive(near.roid, near.row, 10);
  view.tick();
  // A knock the browser never saw puts the server's rock 16 px inside the hull.
  const reach = hullRadiusForKit(view.ship.kitId) + 20;
  view.rocks.receive(near.roid, { ...near.row, position: { x: reach - 16, y: 0 } }, 11);
  let previous = { ...view.ship.position };
  for (let frame = 0; frame < 30; frame++) {
    view.tick();
    const step = Math.hypot(view.ship.position.x - previous.x, view.ship.position.y - previous.y);
    expect(step).toBeLessThanOrEqual(SHIP_CONTACT.HULL_PUSH_PER_TICK + 1e-9);
    previous = { ...view.ship.position };
  }
  // Clear of the rock it now predicts, within the solver's slop.
  const body = view.rocks.predicted()[0]?.body;
  expect(body).toBeDefined();
  const gap = Math.hypot(
    (body?.position.x ?? 0) - view.ship.position.x,
    (body?.position.y ?? 0) - view.ship.position.y
  );
  expect(gap).toBeGreaterThan(reach - 1);
  expect(view.ship.position.x).toBeLessThan(-8);
  // Only the hull moved: the server never pushes a rock for a hull its
  // browser flies, so the predicted rock stays on the server's.
  expect(body?.position).toEqual({ x: reach - 16, y: 0 });
});

test('a distant rock is drawn from snapshots 100 ms behind, like another pilot', () => {
  const view = browser();
  const far = rock(2000, 0);
  far.row.velocity = { x: 1, y: 0 };
  view.rocks.receive(far.roid, far.row, 10);
  for (let frame = 1; frame <= 20; frame++) {
    if (frame % 2 === 0) {
      const tick = view.clock.currentFrame() + 10;
      view.clock.noteSnapshot(tick);
      view.rocks.receive(far.roid, { ...far.row, position: { x: 2000 + tick - 10, y: 0 } }, tick);
    }
    view.tick();
  }
  expect(view.rocks.predicted()).toEqual([]);
  // Snapshot tick = frame + 10; drawn 6 ticks behind the newest.
  const drawnTick = view.clock.interpolationTick() ?? 0;
  expect(drawnTick).toBeCloseTo(20 + 10 - INTERPOLATION_DELAY_TICKS, 5);
  expect(far.roid.position.x).toBeCloseTo(2000 + drawnTick - 10, 5);
});

test('a distant rock coasts through a snapshot stall and eases onto the knock it missed instead of jumping', () => {
  const view = browser();
  const far = rock(2000, 0);
  far.row.velocity = { x: 1, y: 0 };
  // Where the server has the rock at `tick`: drifting, until a knock at tick 40
  // sends it sideways at 1 px a tick.
  const truth = (tick: number) => ({
    x: 2000 + tick - 10,
    y: tick > 40 ? tick - 40 : 0,
  });
  const send = (tick: number) => {
    view.clock.noteSnapshot(tick);
    view.rocks.receive(
      far.roid,
      { ...far.row, position: truth(tick), velocity: { x: 1, y: tick > 40 ? 1 : 0 } },
      tick
    );
  };
  view.rocks.receive(far.roid, far.row, 10);
  let previous: { x: number; y: number } | undefined;
  let largestStep = 0;
  let smallestStep = Number.POSITIVE_INFINITY;
  for (let frame = 1; frame <= 120; frame++) {
    const tick = view.clock.currentFrame() + 10;
    // A lost segment holds every snapshot between frames 30 and 54; they then arrive together.
    if (frame % 2 === 0 && (frame < 30 || frame >= 54)) {
      if (frame === 54) {
        for (let held = 30; held < 54; held += 2) {
          send(held + 10);
        }
      }
      send(tick);
    }
    view.tick();
    const drawn = { x: far.roid.position.x, y: far.roid.position.y };
    // Measured once the drawn tick has passed the first snapshot.
    if (previous && frame > 10) {
      const step = Math.hypot(drawn.x - previous.x, drawn.y - previous.y);
      largestStep = Math.max(largestStep, step);
      smallestStep = Math.min(smallestStep, step);
    }
    previous = drawn;
  }
  expect(view.rocks.predicted()).toEqual([]);
  // It never stopped and never jumped: a frame of drift plus at most the 4 px ease.
  expect(smallestStep).toBeGreaterThan(0.5);
  expect(largestStep).toBeLessThanOrEqual(Math.SQRT2 + 4);
  const drawnTick = view.clock.interpolationTick() ?? 0;
  expect(far.roid.position.x).toBeCloseTo(truth(drawnTick).x, 1);
  expect(far.roid.position.y).toBeCloseTo(truth(drawnTick).y, 1);
});

test('a predicted rock that drifts into another knocks it on that frame, and the next snapshot carries both forward through the knock', () => {
  const view = browser();
  const mover = rock(100, 0, 20, 'mover');
  mover.row.velocity = { x: 2, y: 0 };
  const resting = rock(160, 0, 20, 'resting');
  view.rocks.receive(mover.roid, mover.row, 10);
  view.rocks.receive(resting.roid, resting.row, 10);
  // Edges 20 px apart closing at 2 px a tick: they meet on the tenth frame.
  for (let frame = 1; frame <= 12; frame++) {
    view.tick();
  }
  // The knock lands in the browser at once: the struck rock moves off and
  // the one that struck it slows, with no snapshot telling it so.
  expect(resting.roid.velocity.x).toBeGreaterThan(0.5);
  expect(mover.roid.velocity.x).toBeLessThan(1.5);
  const knocked = { x: resting.roid.position.x, y: resting.roid.position.y };
  // A late snapshot from before the knock is carried forward through the
  // same contact, so nothing is corrected.
  view.rocks.receive(mover.roid, { ...mover.row, position: { x: 102, y: 0 } }, 11);
  view.rocks.receive(resting.roid, resting.row, 11);
  view.tick();
  expect(resting.roid.position.x).toBeCloseTo(knocked.x + resting.roid.velocity.x, 6);
  expect(view.diagnostics.report()).toMatchObject({ rockBlends: 0, rockSnaps: 0 });
});

test('ramming a rock bounces the ship that frame, knocks the rock, and snapshots that have not read the ram do not undo it', () => {
  const view = browser();
  const target = rock(60, 0, 30);
  view.rocks.receive(target.roid, target.row, 10);
  view.ship.velocity = { x: 4, y: 0 };
  view.ship.knockbackVelocityLimit = 4;
  let hits = 0;
  let frame = 0;
  while (hits === 0 && frame < 30) {
    frame += 1;
    hits = view.tick(() => {
      view.ship.position = {
        x: view.ship.position.x + view.ship.velocity.x,
        y: view.ship.position.y,
      };
    });
  }
  expect(hits).toBe(1);
  // The hull is clear of the rock, slowed by the blow, and the two separate in the same frame.
  const reach = hullRadiusForKit(view.ship.kitId) + 30;
  expect(target.roid.position.x - view.ship.position.x).toBeGreaterThanOrEqual(reach - 0.3);
  expect(view.ship.velocity.x).toBeLessThan(4);
  const knocked = target.roid.velocity.x;
  expect(knocked).toBeGreaterThan(view.ship.velocity.x);
  const contactPose = view.lastPose();
  // Snapshots from before the server read that pose still show the rock at
  // rest; each one is carried forward through the pose's contact.
  for (let stale = 0; stale < 5; stale++) {
    const before = target.roid.position.x;
    view.snapshot([{ roid: target.roid, row: target.row }], contactPose - 1);
    view.tick();
    expect(target.roid.velocity.x).toBeGreaterThan(knocked / 2);
    expect(target.roid.position.x).toBeGreaterThan(before);
  }
  expect(view.diagnostics.report().rockBlends).toBe(0);
  // Once the server has read it, its rock carries the same knock and nothing jumps.
  const tick = view.clock.currentFrame() + 10;
  view.clock.noteSnapshot(tick, contactPose);
  const velocity = target.roid.velocity.x;
  const settled = {
    ...target.row,
    position: { ...target.roid.position },
    velocity: { x: velocity, y: 0 },
  };
  view.rocks.receive(target.roid, settled, tick);
  const before = target.roid.position.x;
  view.tick();
  expect(target.roid.position.x).toBeCloseTo(before + velocity, 6);
  expect(view.diagnostics.report()).toMatchObject({
    localContacts: 1,
    rockBlends: 0,
    rockSnaps: 0,
  });
});

test('the local tow pulls its cargo every frame instead of waiting for the server', () => {
  const view = browser();
  const cargo = rock(-80, 0, 20, 'cargo');
  view.rocks.receive(cargo.roid, cargo.row, 10);
  view.ship.kitId = 'hauler';
  view.ship.haulerUtility = 'tow_cable';
  view.ship.harpoonTargetId = 'cargo';
  view.ship.towCable = { targetId: 'cargo', restLength: 60 };
  view.ship.velocity = { x: 2, y: 0 };
  for (let frame = 0; frame < 30; frame++) {
    view.tick(() => {
      view.ship.position = { x: view.ship.position.x + 2, y: 0 };
    });
  }
  expect(cargo.roid.velocity.x).toBeGreaterThan(0.5);
  expect(cargo.roid.position.x).toBeGreaterThan(-80);
  expect(view.ship.towCable).not.toBeNull();
});
