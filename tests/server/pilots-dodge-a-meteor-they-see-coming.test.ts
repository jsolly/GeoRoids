/* @vitest-environment node */
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { METEOR } from '../../shared/meteors';
import { hazardPhase } from '../../shared/worldHazards';
import { saveCrewWorld } from '../helpers/crew-world';
import {
  actor,
  cruise,
  flyTogether,
  headingTo,
  hold,
  latestFrame,
  PredictingClient,
  scratchDirectory,
  testWorld,
} from './server.helpers';

/** The first half hour whose hazard is the meteor storm (`shared/worldHazards.ts`). */
const STORM = Date.UTC(2026, 0, 1, 0, 30);
/** Open floor far from Town Square, the two pilots far enough apart to share no meteor. */
const STAYER_AT = { x: -9_000, y: 9_000 };
const DODGER_AT = { x: -9_000, y: 12_000 };
/** Long enough for the first meteor aimed at each pilot to cross its whole run, and no second. */
const FRAMES = 300;

test('Pilots in a meteor storm see each meteor and where it is headed: one who leaves its line is missed, one who stays is hit', async () => {
  expect(hazardPhase(STORM)).toMatchObject({ phase: 'active', kind: 'meteors' });
  const path = join(scratchDirectory('storm'), 'world.sqlite');
  saveCrewWorld(path);
  const world = await testWorld({
    seed: 71,
    path,
    startsAt: STORM,
    scene: {
      pilots: [
        { name: 'Stayer', kit: 'scout', at: STAYER_AT },
        { name: 'Dodger', kit: 'scout', at: DODGER_AT },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const pilots = [world.pilot('Stayer'), world.pilot('Dodger')] as const;
  const clients = await Promise.all(
    pilots.map(async (pilot) => new PredictingClient(pilot, await pilot.frame(), 2))
  );
  const [stayer, dodger] = pilots;

  // The Dodger's page shows it the first meteor headed its way; it turns square to that line
  // and keeps going.
  let away: number | null = null;
  await flyTogether(world, clients, FRAMES, (client) => {
    if (client.pilot !== dodger) {
      return hold;
    }
    const seen = latestFrame(dodger).state.campaign?.meteors.find(
      ({ position, velocity }) =>
        (DODGER_AT.x - position.x) * velocity.x + (DODGER_AT.y - position.y) * velocity.y > 0 &&
        Math.hypot(DODGER_AT.x - position.x, DODGER_AT.y - position.y) < 1_000
    );
    if (away === null && seen) {
      away = headingTo({ x: 0, y: 0 }, seen.velocity) + Math.PI / 2;
    }
    return away === null ? hold : cruise(away);
  });

  expect(away).not.toBeNull();
  const last = await stayer.frame();
  // One hit costs a part of the hull, and no second one is on them before they can move.
  expect(actor(last, stayer.id).health).toBe(100 - METEOR.damage);
  expect(actor(last, dodger.id).health).toBe(100);
  // The hit reaches the pilot as a meteor's, for the burst their page draws and plays.
  expect(stayer.impacts.some((impact) => impact.meteor === true)).toBe(true);
  expect(dodger.impacts.some((impact) => impact.meteor === true)).toBe(false);
});
