import assert from 'node:assert/strict';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GAME, SHIP } from '../../../../shared/constants/gameplay';
import { GAME_TICK_MS } from '../../../../shared/gameClock';
import type { ServerEntityData } from '../../../../shared-types';
import { GameController } from '../../../../src/core/gameController';
import { Ship } from '../../../../src/entities/ship/Ship';
import { keyDown, keyUp } from '../../../../src/input/keybindings';
import { LocalCorrection } from '../../../../src/network/prediction/localCorrection';
import { MotionDiagnostics } from '../../../../src/network/prediction/motionDiagnostics';
import { NetClock } from '../../../../src/network/prediction/netClock';
import { PlayerMotionReconciliation } from '../../../../src/network/services/PlayerMotionReconciliation';
import { canvasManager } from '../../../../src/rendering/canvasSurface';
import { snapshotFixture } from '../../network/snapshotFixture';

/** Every repaint's local hull, as the renderer was handed it. */
const drawn = vi.hoisted(() => [] as { x: number; y: number; angle: number }[]);

vi.mock('../../../../src/rendering/canvas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/rendering/canvas')>()),
  drawGame: (player: { ship: { position: { x: number; y: number }; angle: number } }) => {
    drawn.push({ x: player.ship.position.x, y: player.ship.position.y, angle: player.ship.angle });
  },
}));

const game = GameController.getInstance();
/** The turn rate a held arrow key gives, in radians per 60 Hz frame. */
const TURN = (SHIP.TURN_SPEED * Math.PI) / (180 * GAME.FPS);

beforeEach(() => {
  drawn.length = 0;
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
});

afterEach(() => {
  const player = game.getCurrPlayer();
  if (player) {
    keyUp(new KeyboardEvent('keyup', { code: 'ArrowLeft' }), player);
  }
  game.getNetworkManager().localCorrection.clear();
  canvasManager.destroy();
  vi.restoreAllMocks();
});

function fly() {
  game.newGame('Steering pilot', 'scout');
  const ship = game.getCurrPlayer()?.ship;
  assert.ok(ship);
  ship.position = { x: 0, y: 0 };
  ship.velocity = { x: 1, y: 0 };
  ship.angle = 0;
  ship.thrusting = true;
  game.getCurrRoidBelt().replaceAll([]);
  game.motionReport(true);
  const player = game.getCurrPlayer();
  assert.ok(player);
  keyDown(new KeyboardEvent('keydown', { code: 'ArrowLeft' }), player);
  return ship;
}

/** One frame of play with the turn key held: the game steps and repaints. */
function frame() {
  game.updateGame(GAME_TICK_MS);
  game.renderGame();
  const last = drawn.at(-1);
  assert.ok(last);
  return last;
}

test('a held turn is drawn on the frame it is flown, with no smoothing of heading or position', () => {
  const ship = fly();
  for (let step = 1; step <= 60; step++) {
    const angle = ship.angle;
    const last = frame();
    // The heading moved by exactly the turn rate, and the hull is drawn where it flies.
    expect(ship.angle).toBeCloseTo(angle + TURN, 12);
    expect(last).toEqual({ x: ship.position.x, y: ship.position.y, angle: ship.angle });
  }
  const report = game.motionReport();
  expect(report.renders).toBe(59);
  expect(report.maxDrawnDeviationPx).toBeLessThan(1e-9);
  expect(report.maxDeviationPerFramePx).toBeLessThan(1e-9);
  expect(report.hardCorrections).toBe(0);
});

test('a server correction moves the flown hull at once and is drawn easing in over about 150 ms', () => {
  const ship = fly();
  frame();
  const correction = game.getNetworkManager().localCorrection;
  // Authority puts the simulated hull 40 px over; the drawn hull stays put.
  const from = { ...ship.position };
  ship.position = { x: from.x, y: from.y + 40 };
  expect(correction.absorb(from, ship.position)).toBe('blend');

  let gap = 40;
  for (let step = 1; step <= 45; step++) {
    const last = frame();
    // Steering is never eased: the drawn heading is the flown one.
    expect(last.angle).toBe(ship.angle);
    const now = Math.hypot(last.x - ship.position.x, last.y - ship.position.y);
    expect(now).toBeLessThan(gap);
    // No single repaint jumps: at most a ninth of what is left.
    expect(gap - now).toBeLessThanOrEqual(gap * (1 - Math.exp(-1 / 9)) + 1e-9);
    gap = now;
    if (step === 12) {
      // 200 ms in, most of it is gone.
      expect(gap).toBeLessThan(40 * 0.3);
    }
  }
  expect(gap).toBeLessThan(0.5);
  expect(game.motionReport().hardCorrections).toBe(0);
});

function row(overrides: Partial<ServerEntityData>): ServerEntityData {
  const entity = snapshotFixture().entities[0];
  assert.ok(entity);
  return { ...entity, health: 100, exploding: false, ...overrides };
}

test('a server epoch moves the simulated hull onto authority and leaves the drawn hull to ease', () => {
  const correction = new LocalCorrection();
  const diagnostics = new MotionDiagnostics();
  const reconciliation = new PlayerMotionReconciliation(new NetClock(), correction, diagnostics);
  const ship = new Ship({ kitId: 'hauler' });
  reconciliation.rebase(
    row({ position: { x: 0, y: 0 }, playerMotion: { epoch: 2, mode: 'free', ack: 0 } }),
    ship,
    0
  );
  ship.position = { x: 100, y: 0 };
  ship.angle = 0.4;

  // The server refused a pose and took the hull back 30 px on a new epoch.
  reconciliation.rebase(
    row({
      position: { x: 70, y: 0 },
      velocity: { x: 1, y: 0 },
      angle: 0.1,
      playerMotion: { epoch: 3, mode: 'free', ack: 0 },
    }),
    ship,
    20
  );
  expect(ship.position).toEqual({ x: 70, y: 0 });
  expect(ship.angle).toBe(0.1);
  const at = { x: 0, y: 0 };
  correction.drawnInto(ship.position, at);
  expect(at).toEqual({ x: 100, y: 0 });
  expect(diagnostics.report()).toMatchObject({
    blendedCorrections: 1,
    hardCorrections: 0,
    serverEpochs: 1,
  });

  // A jump past the blend limit is a teleport, shown at once and counted as hard.
  reconciliation.rebase(
    row({
      position: { x: 70, y: 900 },
      playerMotion: { epoch: 4, mode: 'free', ack: 0 },
    }),
    ship,
    40
  );
  correction.drawnInto(ship.position, at);
  expect(at).toEqual({ x: 70, y: 900 });
  expect(diagnostics.report().hardCorrections).toBe(1);
});
