/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import {
  actor,
  cruise,
  flyTogether,
  gap,
  headingTo,
  hold,
  PredictingClient,
  rolyPolyIn,
  testWorld,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** How far off the Scout sets out: past where a roly-poly minds a ship (the Wiki's 110 units). */
const RUN_UP = 200;
/** The Wiki's three seconds of rolling, in frames, and as long again to walk on. */
const ROLL_FRAMES = 180;

test('A pilot can send a roly-poly rolling off with a nudge, and a crewmate watches it curl, roll and walk on', async () => {
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [
        { name: 'Scout', kit: 'scout', at: FIELD },
        { name: 'Wingmate', kit: 'scout', at: { x: FIELD.x, y: FIELD.y - 300 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const [scout, wingmate] = [world.pilot('Scout'), world.pilot('Wingmate')];
  await world.step(2);
  const { id, position: home, velocity } = rolyPolyIn(await scout.frame());
  const pace = Math.hypot(velocity.x, velocity.y);
  const way = { x: velocity.x / pace, y: velocity.y / pace };

  // The Scout meets it head on; its crewmate looks on from the side.
  world.place(scout, { x: home.x + way.x * RUN_UP, y: home.y + way.y * RUN_UP });
  world.place(wingmate, { x: home.x - way.y * 300, y: home.y + way.x * 300 });
  await world.step(2);
  const flown = new PredictingClient(scout, await scout.frame(), 1);
  const before = wingmate.frames.length;
  const watched = () => wingmate.frames.slice(before).map((frame) => rolyPolyIn(frame, id));
  const nudged = () => watched().at(-1)?.phase === 'rolling';
  await flyTogether(world, [flown], ROLL_FRAMES, () =>
    nudged() ? hold : cruise(headingTo(flown.ship.position, home))
  );
  await flyTogether(world, [flown], ROLL_FRAMES, () => hold);

  const phases = watched().map(({ phase }) => phase);
  const story = phases.filter((phase, i) => phase !== phases[i - 1]);
  expect(story).toEqual(['walking', 'curled', 'rolling', 'walking']);
  const [seen, own] = [await wingmate.frame(), await scout.frame()];
  expect(seen.tick).toBe(own.tick);
  const rest = rolyPolyIn(seen, id);
  expect(rolyPolyIn(own, id)).toEqual(rest);
  // It went back the way it was pushed, well clear of the hull that pushed it.
  const gone = { x: rest.position.x - home.x, y: rest.position.y - home.y };
  expect(gone.x * way.x + gone.y * way.y).toBeLessThan(-100);
  expect(gap(rest.position, actor(seen, scout.id).position)).toBeGreaterThan(110);
});
