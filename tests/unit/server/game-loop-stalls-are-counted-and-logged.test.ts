/* @vitest-environment node */
import { afterEach, expect, test, vi } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { GameLoopHealth } from '../../../server/core/GameLoopHealth';
import { ServerClock } from '../../../server/core/ServerClock';
import { logger } from '../../../setup/serverLogger';
import { GAME_TICK_MS, MAX_CATCH_UP_TICKS } from '../../../shared/gameClock';
import { RecordingSocket } from '../../support/recordingSocket';

afterEach(() => {
  vi.restoreAllMocks();
});

test('stall context is collected once per emitted log without suppressing health counters', () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const context = vi.fn(() => ({ players: 2, persistence: undefined }));
  const health = new GameLoopHealth(context);
  const step = { blockedMs: 20, catchupTicks: 1, discardedMs: 0, now: 100, gameTime: 1 };

  health.observe(step);
  expect(context).not.toHaveBeenCalled();
  health.observe({ ...step, blockedMs: 250, now: 1_000, discardedMs: 3 });
  expect(context).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenLastCalledWith(
    'STATE',
    'game_loop_stalled',
    expect.objectContaining({ players: 2, blockedMs: 250, discardedMs: 3 })
  );

  health.observe({ ...step, blockedMs: 400, now: 5_999, discardedMs: 5 });
  expect(context).toHaveBeenCalledTimes(1);
  expect(health.snapshot()).toEqual({ discardedDebtMs: 8, longestStallMs: 400, stalls: 2 });

  health.observe({ ...step, blockedMs: 300, now: 6_000 });
  expect(context).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(health.snapshot()).toEqual({ discardedDebtMs: 8, longestStallMs: 400, stalls: 3 });
});

test('a clock step that arrives seconds late is counted on /health and logged once per window', () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  let elapsed = 0;
  const clock = new ServerClock({ wallNow: () => 10_000, monotonicNow: () => elapsed });
  const engine = new GameEngine(17, clock);
  try {
    engine.addPlayer('pilot', 'Pilot', new RecordingSocket(), { x: 0, y: 0 });
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    expect(engine.stepClock()).toBe(0);
    expect(engine.getDiagnostics().loop).toEqual({
      discardedDebtMs: 0,
      longestStallMs: 0,
      stalls: 0,
    });
    const stalled = () =>
      warn.mock.calls.filter(
        ([category, event]) => category === 'STATE' && event === 'game_loop_stalled'
      );

    // Ordinary ticks, even a little late, are not stalls.
    for (let tick = 0; tick < 30; tick++) {
      elapsed += GAME_TICK_MS + 4;
      engine.stepClock();
    }
    expect(engine.getDiagnostics().loop).toMatchObject({ discardedDebtMs: 0, stalls: 0 });
    expect(stalled()).toEqual([]);

    // The loop is blocked for 1.6 s: one second is replayed, the rest is
    // discarded, and operators get one searchable line for it.
    elapsed += 1_600;
    expect(engine.stepClock()).toBe(MAX_CATCH_UP_TICKS);
    const afterStall = engine.getDiagnostics().loop;
    expect(afterStall.stalls).toBe(1);
    expect(afterStall.discardedDebtMs).toBeGreaterThan(550);
    expect(afterStall.discardedDebtMs).toBeLessThan(650);
    expect(afterStall.longestStallMs).toBeGreaterThan(1_500);
    expect(stalled()).toHaveLength(1);
    expect(stalled()[0]?.[2]).toMatchObject({ players: 1, catchupTicks: MAX_CATCH_UP_TICKS });
    const logged = stalled()[0]?.[2] as { blockedMs: number; discardedMs: number };
    expect(logged.blockedMs).toBeGreaterThan(1_500);
    expect(logged.discardedMs).toBeGreaterThan(550);

    // A second stall inside the same five seconds is counted but not logged again.
    elapsed += 400;
    engine.stepClock();
    expect(engine.getDiagnostics().loop.stalls).toBe(2);
    expect(engine.getDiagnostics().loop.longestStallMs).toBe(afterStall.longestStallMs);
    expect(stalled()).toHaveLength(1);

    // Once the window has passed, the next stall is logged again.
    for (let tick = 0; tick < 5 * 60; tick++) {
      elapsed += GAME_TICK_MS;
      engine.stepClock();
    }
    elapsed += 300;
    engine.stepClock();
    expect(engine.getDiagnostics().loop.stalls).toBe(3);
    expect(stalled()).toHaveLength(2);
    const relogged = stalled()[1]?.[2] as { blockedMs: number };
    expect(relogged.blockedMs).toBeGreaterThanOrEqual(250);
    expect(relogged.blockedMs).toBeLessThan(400);
  } finally {
    engine.stopGameLoop();
  }
});
