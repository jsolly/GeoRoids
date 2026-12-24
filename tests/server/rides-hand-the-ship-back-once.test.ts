/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, it as test } from 'vitest';
import { CONTOUR_BRIDGE } from '../../shared/contourBridge';
import { CIVIC_LOTS } from '../../shared/furnaces';
import { sampleGradient } from '../../shared/heightfield';
import { hullRadiusForKit } from '../../shared/shipKits';
import { ensureTerrain, getTerrainField } from '../../shared/terrainField';
import type { ContourBridge, ServerEntityData } from '../../shared-types';
import {
  actor,
  alongRail,
  cruise,
  face,
  flyTogether,
  gap,
  hold,
  latestFrame,
  PredictingClient,
  type Steer,
  type TestWorld,
  testWorld,
  westboundRail,
} from './server.helpers';

/**
 * Plays `client`, steered by `steer`, through the end of a ride and two seconds past it. From the first frame
 * `hangsFrom` is true, its page paints nothing for `hang` frames; one is a page that never misses
 * a paint. Returns the frame that first showed the ride over and the pilot's row on it, after
 * checking that they flew on from there at their own controls and were never put back.
 */
async function flyPastTheRide(
  world: TestWorld,
  client: PredictingClient,
  steer: Steer,
  hang: number,
  hangsFrom: (frame: number, row: ServerEntityData) => boolean,
  page: string
): Promise<{ frame: number; row: ServerEntityData }> {
  let hung: number | undefined;
  let ride: number | undefined;
  let ended: { frame: number; row: ServerEntityData } | undefined;
  for (let frame = 0; ended === undefined || frame < ended.frame + 120; frame++) {
    assert(frame < 600, 'the ride never ended');
    await flyTogether(world, [client], 1, () => steer);
    const row = actor(latestFrame(client.pilot), client.pilot.id);
    if (hung === undefined && hangsFrom(frame, row)) {
      hung = frame;
      client.labour(hang);
    } else if (hung !== undefined && frame === hung + hang) {
      client.labour(1);
    }
    if (row.playerMotion?.mode === 'carried') {
      ride = row.playerMotion.epoch;
    } else if (ride !== undefined) {
      ended ??= { frame, row };
    }
  }
  // The ride's end is one new epoch; being put back opens another.
  const now = actor(latestFrame(client.pilot), client.pilot.id);
  expect(now.playerMotion, page).toMatchObject({ epoch: (ride ?? 0) + 1, mode: 'free' });
  expect(gap(now.position, ended.row.position), page).toBeGreaterThan(50);
  return ended;
}

test('A pilot whose furnace ride ends flies off from the far furnace and is never put back, whether their page is smooth or hangs over the arrival', async () => {
  const lot = CIVIC_LOTS[0];
  assert(lot);
  /** The ride to this furnace, in frames, the last of them the one that shows it over. */
  const RIDE_FRAMES = 179;
  const straightOn: Steer = () => ({ heading: null, brake: false });
  // How far away the pilot plays, one way, in frames: nine is 150 ms, the worst the game is tuned
  // for. Then for how long the page paints nothing before the paint that first shows the arrival,
  // or one `past` frames later. It flies at most sixty steps when it paints again.
  for (const { oneWay, hang, past } of [
    { oneWay: 0, hang: 1, past: 0 },
    { oneWay: 0, hang: 60, past: 0 },
    { oneWay: 2, hang: 30, past: 0 },
    { oneWay: 9, hang: 1, past: 0 },
    { oneWay: 9, hang: 60, past: 0 },
    { oneWay: 9, hang: 90, past: 30 },
  ]) {
    const page = `${oneWay} frames away, ${hang} frames without a paint, ${past} past the news`;
    const world = await testWorld({
      seed: 5,
      scene: { pilots: [{ name: 'Rider', kit: 'scout', at: { x: 60, y: 60 } }], rocks: [] },
    });
    world.engine.furnaces.light(lot.id, 'Crew');
    const rider = world.pilot('Rider');
    const client = new PredictingClient(rider, await rider.frame(), oneWay);
    await flyTogether(world, [client], 30, () => hold);
    rider.send('travelFurnace', { id: rider.id, destinationId: lot.id });
    await rider.wire.barrier();

    const paints = RIDE_FRAMES + oneWay + 1 + past;
    const landed = await flyPastTheRide(
      world,
      client,
      straightOn,
      hang,
      (frame) => frame === paints - hang,
      page
    );
    expect(landed.frame, page).toBe(RIDE_FRAMES);
    expect(gap(landed.row.position, lot.position), page).toBeLessThan(1);
  }
});

/**
 * A world where a Scout has just hopped three contours in a row and left a charged bridge between
 * the last two, and flies on alone.
 */
async function worldWithABridge(): Promise<{ world: TestWorld; bridge: ContourBridge }> {
  const seed = 43;
  ensureTerrain(seed);
  const { at, rail } = westboundRail({ x: -4000, y: 4600 });
  const world = await testWorld({
    seed,
    scene: { pilots: [{ name: 'Leader', kit: 'scout', at }], rocks: [], joinProtection: false },
  });
  const leader = world.pilot('Leader');
  const client = new PredictingClient(leader, await leader.frame(), 0);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  let hops = 0;
  await flyTogether(
    world,
    [client],
    60,
    () => cruise(Math.PI),
    () => {
      const { x, y } = client.ship.position;
      const uphill = sampleGradient(getTerrainField(), x, y);
      if (hops < CONTOUR_BRIDGE.hopLimit && client.ship.hopContour(uphill, true)) {
        hops += 1;
      }
    }
  );
  const bridge = latestFrame(leader).state.contourBridges?.find((each) => each.charged);
  assert(bridge, 'the leader left no charged bridge');
  return { world, bridge };
}

for (const { title, blocked } of [
  {
    title:
      'A pilot a crewmate’s bridge lifts to the next contour rides on from its far end and is never put back, however their page hangs through the glide',
    blocked: false,
  },
  {
    title:
      'A pilot who runs into a rock halfway over a crewmate’s bridge flies on from there and is never put back, however their page hangs through the glide',
    blocked: true,
  },
]) {
  test(title, async () => {
    for (const { oneWay, hang } of [
      { oneWay: 0, hang: 1 },
      { oneWay: 0, hang: 60 },
      { oneWay: 9, hang: 1 },
      { oneWay: 9, hang: 60 },
    ]) {
      const page = `${oneWay} frames away, ${hang} frames without a paint`;
      const { world, bridge } = await worldWithABridge();
      const span = gap(bridge.from, bridge.to);
      if (blocked) {
        // The rail passes clear of the rock; the glide across meets it halfway.
        const reach = hullRadiusForKit('scout') + 20 + span / 2;
        world.addRock({
          id: 'boulder',
          material: 'metal',
          size: 20,
          at: {
            x: bridge.from.x + ((bridge.to.x - bridge.from.x) * reach) / span,
            y: bridge.from.y + ((bridge.to.y - bridge.from.y) * reach) / span,
          },
        });
      }
      const back = { ...bridge.source, direction: bridge.source.direction === 1 ? -1 : 1 } as const;
      await world.set({
        pilots: [{ name: 'Rider', kit: 'scout', at: alongRail(bridge.from, back, 70) }],
        joinProtection: false,
      });
      const rider = world.pilot('Rider');
      const client = new PredictingClient(rider, await rider.frame(), oneWay);
      await flyTogether(world, [client], 30, () => face(Math.PI));
      expect(client.lockContour(), page).toEqual(bridge.source);

      // The page stops painting as the server takes the ship, before the news of it comes.
      const landed = await flyPastTheRide(
        world,
        client,
        cruise(Math.PI),
        hang,
        (_, row) => row.playerMotion?.mode === 'carried',
        page
      );
      const glided = gap(landed.row.position, bridge.to);
      if (blocked) {
        expect(glided, page).toBeGreaterThan(span / 4);
        expect(landed.row.contourLock ?? null, page).toBeNull();
      } else {
        expect(landed.row.contourLock, page).toEqual(bridge.target);
      }
    }
  });
}
