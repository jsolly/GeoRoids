import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { GAME_TICK_MS } from '../../shared/gameClock';
import {
  createGuestKey,
  createPageSessionId,
  PILOT_HOLDER_MEMORY_MS,
} from '../../shared/pilotResume';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { Crew } from './server.helpers';

// The world names what it makes from counters, never UUIDs: the first pilot of a fresh world is
// `pilot-1` on every run. The counters are saved with the world, so after a restart the next
// newcomer takes the next number, never one given before. Scene setup awards points through the
// pilot ledger the way a delivery does, so the first pilot is saved.

/**
 * Frames until a dropped pilot who earned nothing is forgotten: its reconnect grace runs out, then
 * the window in which a shutdown would still save it.
 */
const FORGET_UNSAVED_PILOT_FRAMES =
  Math.ceil((PLAYER_MOTION.reconnectGraceMs + PILOT_HOLDER_MEMORY_MS) / GAME_TICK_MS) + 1;

describe('Pilot names in a saved world', () => {
  const crew = new Crew();
  const cleanups: Array<() => void> = [];
  afterEach(async () => {
    try {
      await crew.close();
    } finally {
      for (const cleanup of cleanups.splice(0)) {
        cleanup();
      }
    }
  });

  test('A pilot can join a fresh world as pilot-1 and keep that name, while a newcomer after a restart takes a name no pilot has had', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'georoids-names-'));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const path = join(directory, 'world.sqlite');
    const firstKey = createGuestKey();

    const engine = await crew.start({ seed: 67, path });
    const first = await crew.join('First', 'scout', firstKey, createPageSessionId());
    // A visitor who earns nothing and leaves is never saved, but its name is not given again.
    const visitor = await crew.join('Visitor', 'hauler', createGuestKey(), createPageSessionId());
    expect([first.id, visitor.id]).toEqual(['pilot-1', 'pilot-2']);
    expect(engine.pilotLedger.awardPoints(first.id, 10)).toBe(10);
    await visitor.drop();
    crew.step(FORGET_UNSAVED_PILOT_FRAMES);
    engine.checkpointer.checkpoint();
    expect(await engine.checkpointer.whenIdle(15_000)).toBe(true);

    await crew.restart({ seed: 67, path });
    const newcomer = await crew.join('Newcomer', 'hauler', createGuestKey(), createPageSessionId());
    const returning = await crew.join('First', 'scout', firstKey, createPageSessionId());
    expect(newcomer.id).toBe('pilot-3');
    expect(returning.id).toBe('pilot-1');
  });
});
