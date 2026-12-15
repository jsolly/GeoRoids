/* @vitest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { GAME_TICK_MS } from '../../shared/gameClock';
import {
  createGuestKey,
  createPageSessionId,
  PILOT_HOLDER_MEMORY_MS,
} from '../../shared/pilotResume';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { testWorld } from './server.helpers';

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

test('A pilot can join a fresh world as pilot-1 and keep that name, while a newcomer after a restart takes a name no pilot has had', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-names-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'world.sqlite');
  const firstKey = createGuestKey();

  // A visitor who earns nothing and leaves is never saved, but its name is not given again.
  const world = await testWorld({
    seed: 67,
    path,
    scene: {
      pilots: [
        { name: 'First', kit: 'scout', key: firstKey, page: createPageSessionId() },
        { name: 'Visitor', kit: 'hauler', key: createGuestKey(), page: createPageSessionId() },
      ],
    },
  });
  const [first, visitor] = [world.pilot('First'), world.pilot('Visitor')];
  expect([first.id, visitor.id]).toEqual(['pilot-1', 'pilot-2']);
  expect(world.engine.pilotLedger.awardPoints(first.id, 10)).toBe(10);
  // Both leave before the long wait, so no socket round trips run while the visitor is forgotten:
  // the first pilot is saved by its points and resumes after the restart.
  await Promise.all([visitor.drop(), first.drop()]);
  await Promise.all([world.left(visitor), world.left(first)]);
  await world.step(FORGET_UNSAVED_PILOT_FRAMES);
  await world.save();

  await world.restart({ seed: 67, path });
  const newcomer = await world.join('Newcomer', 'hauler', createGuestKey(), createPageSessionId());
  const returning = await world.join('First', 'scout', firstKey, createPageSessionId());
  expect(newcomer.id).toBe('pilot-3');
  expect(returning.id).toBe('pilot-1');
});
