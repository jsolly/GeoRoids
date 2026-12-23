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

test('rubble', async () => {
  const t0 = Date.now();
  let n = 0;
  const heading = Number(process.env.HEADING);
  for (let dx = 0; dx <= 160; dx += 20) for (let dy = 0; dy <= 160; dy += 20) for (const sx of dx ? [1, -1] : [1]) for (const sy of dy ? [1, -1] : [1]) {
    if (Date.now() - t0 > 540000) { console.info('OUT OF TIME', dx, dy); return; }
    const start = { x: 2380 + sx * dx, y: 1000 + sy * dy };
    n++;
  
  const [ux, uy] = [Math.cos(heading), -Math.sin(heading)];
  const size = 30;
  const drift = { x: 0.8, y: -2 };
  const abeam = -0.17 * (hullRadiusForKit('scout') + size);
  const meeting = 171 / 2.4 + 20;
  const world = await testWorld({
    seed: TERRAIN.DEFAULT_SEED,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: start }],
      rocks: [
        {
          id: 'boulder',
          material: 'rubble',
          size,
          at: {
            x: start.x + ux * 171 - uy * abeam - drift.x * meeting,
            y: start.y + uy * 171 + ux * abeam - drift.y * meeting,
          },
          velocity: drift,
        },
      ],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 20, () => face(heading));
  await flyTogether(world, [client], 130, (_, frame) => {
    if (frame > 30 && frame % 2 === 0) {
      client.ship.toggleContourLock();
    }
    return cruise(heading);
  });


    const got = [fragmentsIn(latestFrame(scout)).length, client.diagnostics.report().localContacts, actor(latestFrame(scout), scout.id).health, client.epochs.size];
    if (dx + dy === 0) console.info('BASE', JSON.stringify(got));
    if ((got[0] as number) > 0 && (got[1] as number) > 1 && (got[2] as number) > 0 && got[3] === 1) console.info('RUBBLE', heading, JSON.stringify(start), JSON.stringify(got));
  }
  console.info('DONE', n);
}, 600000);
