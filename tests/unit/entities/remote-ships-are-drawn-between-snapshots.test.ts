import { expect, test } from 'vitest';
import { Player } from '../../../src/entities/player/Player';
import { advanceRemotePlayerShips } from '../../../src/entities/player/remoteLasers';
import { MAX_EXTRAPOLATION_TICKS } from '../../../src/network/prediction/motionSamples';
import { INTERPOLATION_DELAY_TICKS, NetClock } from '../../../src/network/prediction/netClock';

/**
 * A browser watching another pilot. Snapshots land between frames and the
 * hull is drawn on the clock's interpolation tick, as the game loop does;
 * the server's tick runs 100 ahead of the browser's frame count.
 */
function watch() {
  const clock = new NetClock();
  const player = new Player({ id: 'crew', name: 'Crew', type: 'remote' });
  return {
    player,
    clock,
    snapshot(tick: number, x: number, vx = 1, angle = 0, extra: object = {}) {
      clock.noteSnapshot(tick);
      player.updateFromServer(
        { position: { x, y: 10 }, velocity: { x: vx, y: 0 }, angle, ...extra },
        { tick, renderTick: clock.interpolationTick() }
      );
    },
    frame() {
      clock.advanceFrame();
      advanceRemotePlayerShips([player], clock.interpolationTick());
    },
  };
}

test('a remote hull is drawn 100 ms behind the newest snapshot, between real samples', () => {
  const view = watch();
  view.snapshot(100, 100);
  expect(view.player.ship.position.x).toBe(100);
  // Each frame the drawn tick moves one tick; after each second frame a snapshot lands.
  for (let frame = 1; frame <= 40; frame++) {
    view.frame();
    const drawnTick = 100 + frame - INTERPOLATION_DELAY_TICKS;
    expect(view.clock.interpolationTick()).toBe(drawnTick);
    expect(view.player.ship.position.x).toBeCloseTo(Math.max(100, drawnTick), 10);
    if (frame % 2 === 0) {
      view.snapshot(100 + frame, 100 + frame);
    }
  }
});

test('a curving hull stays on its curve between snapshots instead of cutting the chord', () => {
  const view = watch();
  // Uniform circular motion of radius 300 at 0.01 rad per tick.
  const at = (tick: number) => ({
    x: 300 * Math.cos(tick * 0.01),
    y: 300 * Math.sin(tick * 0.01),
    vx: -3 * Math.sin(tick * 0.01),
    vy: 3 * Math.cos(tick * 0.01),
  });
  const send = (tick: number) => {
    const pose = at(tick);
    view.clock.noteSnapshot(tick);
    view.player.updateFromServer(
      { position: { x: pose.x, y: pose.y }, velocity: { x: pose.vx, y: pose.vy }, angle: 0 },
      { tick, renderTick: view.clock.interpolationTick() }
    );
  };
  send(0);
  let worst = 0;
  for (let frame = 1; frame <= 60; frame++) {
    view.frame();
    const tick = frame - INTERPOLATION_DELAY_TICKS;
    if (tick > 0 && tick < 54) {
      const truth = at(tick);
      worst = Math.max(
        worst,
        Math.hypot(view.player.ship.position.x - truth.x, view.player.ship.position.y - truth.y)
      );
    }
    if (frame % 6 === 0) {
      send(frame);
    }
  }
  // A straight line between samples 6 ticks apart would sit 0.14 px inside the arc.
  expect(worst).toBeLessThan(0.01);
});

test('a stalled hull coasts at most 200 ms, then eases back without a jump when snapshots resume', () => {
  const view = watch();
  view.snapshot(100, 100);
  for (let frame = 1; frame <= 6; frame++) {
    view.frame();
  }
  view.snapshot(106, 106);
  // Snapshots stop for half a second: the hull coasts then holds.
  const drawn: number[] = [];
  for (let frame = 0; frame < 30; frame++) {
    view.frame();
    drawn.push(view.player.ship.position.x);
  }
  expect(Math.max(...drawn)).toBe(106 + MAX_EXTRAPOLATION_TICKS);
  expect(drawn.at(-1)).toBe(106 + MAX_EXTRAPOLATION_TICKS);
  // The pilot had turned back during the stall: the true pose is far behind.
  view.snapshot(140, 90, 0);
  let previous = view.player.ship.position.x;
  let largestStep = 0;
  for (let frame = 0; frame < 60; frame++) {
    view.frame();
    largestStep = Math.max(largestStep, Math.abs(view.player.ship.position.x - previous));
    previous = view.player.ship.position.x;
  }
  expect(largestStep).toBeLessThan(4);
  expect(view.player.ship.position.x).toBeCloseTo(90, 1);
});

test('aim crosses the angle seam by the short arc', () => {
  const view = watch();
  view.snapshot(100, 0, 0, Math.PI - 0.1);
  view.snapshot(106, 0, 0, -Math.PI + 0.1);
  for (let frame = 0; frame < 9; frame++) {
    view.frame();
    expect(Math.abs(Math.sin(view.player.ship.angle))).toBeLessThan(0.1 + 1e-9);
  }
  for (let frame = 0; frame < 6; frame++) {
    view.frame();
  }
  expect(view.player.ship.angle).toBeCloseTo(-Math.PI + 0.1, 10);
});

test('a new motion epoch and a distant discontinuity are shown at once', () => {
  const view = watch();
  view.player.ship.playerMotion = { epoch: 1, mode: 'free', ack: 0 };
  view.snapshot(100, 100);
  view.frame();
  view.player.ship.playerMotion = { epoch: 2, mode: 'free', ack: 0 };
  view.snapshot(102, 400, 0);
  expect(view.player.ship.position.x).toBe(400);
  view.frame();
  expect(view.player.ship.position.x).toBe(400);
  view.snapshot(104, 5000, 0);
  view.frame();
  view.frame();
  view.frame();
  view.frame();
  view.frame();
  expect(view.player.ship.position.x).toBe(5000);
});

test('the local pilot keeps its own pose and the remote frame step never moves it', () => {
  const player = new Player({ id: 'local', name: 'Local', type: 'local' });
  player.ship.position = { x: 50, y: 70 };
  player.ship.velocity = { x: 0.4, y: 0.2 };
  player.ship.angle = 1;
  player.updateFromServer({ position: { x: 900, y: 10 }, velocity: { x: 1, y: 0 }, angle: 2 });
  advanceRemotePlayerShips([player], 500);
  expect(player.ship.position).toEqual({ x: 50, y: 70 });
  expect(player.ship.velocity).toEqual({ x: 0.4, y: 0.2 });
  expect(player.ship.angle).toBe(1);
});

test('a remote pose without its snapshot tick is refused', () => {
  const player = new Player({ id: 'crew', name: 'Crew', type: 'remote' });
  expect(() => player.updateFromServer({ position: { x: 1, y: 2 } })).toThrow(/snapshot tick/u);
});

test.each(['death', 'explosion', 'respawn', 'downed', 'rescue', 'transit'] as const)(
  '%s holds the hull where the server puts it and the next living pose starts a new timeline',
  (lifecycle) => {
    const view = watch();
    view.snapshot(100, 100);
    view.frame();
    view.snapshot(102, 90, 1, 0, {
      ...(lifecycle === 'death' ? { health: 0, exploding: true } : {}),
      ...(lifecycle === 'explosion' ? { exploding: true } : {}),
      ...(lifecycle === 'respawn' ? { respawnTimer: 1 } : {}),
      ...(lifecycle === 'downed' ? { downedUntil: 30_000 } : {}),
      ...(lifecycle === 'rescue' ? { rescue: { targetId: 'friend', completesAt: 3000 } } : {}),
      ...(lifecycle === 'transit'
        ? {
            furnaceTransit: {
              sourceId: 'town-square',
              destinationId: 'frontier:1,0',
              startedAt: 0,
              durationMs: 1000,
            },
          }
        : {}),
    });
    expect(view.player.ship.position.x).toBe(90);
    view.frame();
    expect(view.player.ship.position.x).toBe(90);
    view.snapshot(104, 95, 1, 0, {
      health: 100,
      exploding: false,
      downedUntil: null,
      rescue: null,
      furnaceTransit: null,
      spawnProtectionTimer: 120,
    });
    expect(view.player.ship.position.x).toBe(95);
    view.frame();
    expect(view.player.ship.position.x).toBe(95);
  }
);
