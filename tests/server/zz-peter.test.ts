/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, it as test } from 'vitest';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_LOCK, contourLockDistance, contourRailVelocity } from '../../shared/contourLock';
import { fragmentCount } from '../../shared/physics/fragments';
import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import { TOW_SPRING } from '../../shared/physics/towSpring';
import { hullRadiusForKit } from '../../shared/shipKits';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain } from '../../shared/terrainField';
import {
  actor,
  alongRail,
  closeTo,
  cruise,
  face,
  flyTogether,
  fragmentsIn,
  gap,
  headingTo,
  hold,
  latchAhead,
  latestFrame,
  PredictedAgainstServer,
  PredictingClient,
  reflectiveMetalRock,
  rockIn,
  serverTick,
  slackOn,
  testWorld,
  thrustX,
  westboundRail,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** One way, in frames: 150 ms each way, the worst latency the game is tuned for. */
const ONE_WAY_FRAMES = 9;
/** A hull this close to a rock is near enough for the server to look for a contact, in px. */
const NEAR_PX = SHIP_CONTACT.POSE_SKIN;

test('peter', async () => {
  const heading = Number(process.env.HEADING);
  const t0 = Date.now();
  let n = 0;
  for (let dx = 0; dx <= 120; dx += 15) for (let dy = 0; dy <= 120; dy += 15) for (const sx of dx ? [1, -1] : [1]) for (const sy of dy ? [1, -1] : [1]) {
    if (Date.now() - t0 > 540000) { console.info('OUT OF TIME', dx, dy); return; }
    const at = { x: -5970 + sx * dx, y: 6520 + sy * dy };
    n++;
    try {
    const world = await testWorld({
      seed: TERRAIN.DEFAULT_SEED,
      scene: { pilots: [{ name: 'Rider', kit: 'scout', at }], rocks: [], joinProtection: false },
    });
    const rider = world.pilot('Rider');
    const client = new PredictingClient(rider, await rider.frame(), 2);
    await flyTogether(world, [client], 25, () => face(heading));
    await flyTogether(world, [client], 20, () => cruise(heading));
    const rail = client.lockContour();
    let furthest = 0;
    await flyTogether(
      world,
      [client],
      60,
      () => cruise(heading),
      () => {
        if (client.ship.contourLock) {
          furthest = Math.max(furthest, contourLockDistance(client.ship.position, rail));
        }
      }
    );

      if (furthest > CONTOUR_LOCK.hopRadius && client.ship.contourLock === null && client.epochs.size === 1) console.info('PETER', heading, JSON.stringify(at), furthest.toFixed(1));
    } catch (e) { if (n < 3) console.info('ERR', String(e)); }
  }
  console.info('DONE', n);
}, 600000);
