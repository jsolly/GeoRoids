/* @vitest-environment node */
import { describe, expect, it as test } from 'vitest';
import { WebSocket } from 'ws';
import { SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_BRIDGE } from '../../shared/contourBridge';
import { contourRailVelocity } from '../../shared/contourLock';
import { createPageSessionId } from '../../shared/pilotResume';
import { SNAPSHOT_VERSION } from '../../shared/snapshotProtocol';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain } from '../../shared/terrainField';
import { WORLD } from '../../shared/world';
import {
  actor,
  flyThroughLostPoses,
  isRecord,
  latestFrame,
  pilotAndObserver,
  pilotSocket,
  ScriptedRider,
  shipIn,
  testWorld,
  westboundRail,
} from './server.helpers';

const RESUME_TOKEN_PATTERN = /^[a-f0-9]{64}$/u;
/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** The fastest a hull travels, riding a contour current at full speed. */
const TRAVEL = SHIP.MAX_VELOCITY * (1 + TERRAIN.CONTOUR_SPEED_BONUS);
/** A lost segment holds every pose behind it for a retransmit: 400 ms at 150 ms one way. */
const HOLD_FRAMES = 24;

describe('Pilot motion over real game sockets', () => {
  test('A pilot can join and see the nearby rocks at once, and a retired initialization request cannot interrupt play', async () => {
    const world = await testWorld({ seed: 31 });
    const pilot = await pilotSocket(world);
    await pilot.join('baseline-pilot', 100);
    const initial = await pilot.waitFor(() => pilot.snapshots[0], 'unsolicited join baseline');
    const ship = shipIn(initial, 'baseline-pilot');
    expect(initial.asteroids.length).toBeGreaterThan(0);
    for (const rock of initial.asteroids) {
      expect(
        Math.hypot(rock.position.x - ship.position.x, rock.position.y - ship.position.y)
      ).toBeLessThanOrEqual(WORLD.asteroidInterestRadius);
    }
    expect(pilot.messages[0]?.type).toBe('joined');
    expect(pilot.messages.some((message) => message.type === 'asteroidCreateBatch')).toBe(false);

    pilot.send('initAsteroids', { id: 'baseline-pilot' });
    await pilot.waitFor(
      () => pilot.messages.find((message) => message.type === 'error'),
      'retired command rejection'
    );
    expect(pilot.ws.readyState).toBe(WebSocket.OPEN);
    const recovered = await pilot.state();
    expect(shipIn(recovered, 'baseline-pilot').id).toBe('baseline-pilot');
    expect(recovered.asteroids.map((rock) => rock.id)).toEqual(
      initial.asteroids.map((rock) => rock.id)
    );
  });

  test('A pilot can accept the correction an impossible move earns and fly on', async () => {
    const { pilot, observer } = await pilotAndObserver();
    const initial = shipIn(await pilot.state(), 'pilot');
    const epoch = initial.playerMotion?.epoch;
    const pose = {
      id: 'pilot',
      motionEpoch: epoch,
      motionSequence: 1,
      position: { x: initial.position.x + 1000, y: initial.position.y },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    };
    pilot.send('update', pose);
    const correction = shipIn(await pilot.state(), 'pilot');
    expect(correction.position).toEqual(initial.position);
    expect(correction.playerMotion).toMatchObject({ mode: 'handoff', epoch: (epoch ?? 0) + 1 });
    pilot.send('update', { ...pose, motionSequence: 2 });
    expect(shipIn(await pilot.state(), 'pilot').playerMotion).toEqual(correction.playerMotion);
    pilot.send('update', {
      ...pose,
      motionEpoch: correction.playerMotion?.epoch,
      position: correction.position,
    });
    const recovered = shipIn(await pilot.state(), 'pilot');
    expect(recovered.playerMotion).toMatchObject({ mode: 'free', ack: 1 });
    expect(shipIn(await observer.state(), 'pilot').playerMotion).toEqual(recovered.playerMotion);
  });

  test('A pilot riding a current keeps their flight through lost segments, even several in a row', async () => {
    const world = await testWorld({
      seed: 32,
      scene: { pilots: [{ name: 'Rider', kit: 'scout', at: FIELD }], rocks: [] },
    });
    const rider = world.pilot('Rider');
    // Two holds 170 ms apart, the second releasing poses flown during the first gap, then four lost
    // within a quarter second, each releasing only a few poses.
    const epochs = await flyThroughLostPoses(world, rider, {
      frames: 300,
      step: 0.975 * TRAVEL,
      velocity: 0.95 * SHIP.MAX_VELOCITY,
      lost: new Set([60, 70, 200, 203, 208, 213]),
      holdFrames: HOLD_FRAMES,
    });
    expect(epochs.size).toBe(1);
    const flown = actor(await rider.frame(), rider.id);
    expect(flown.playerMotion?.mode).toBe('free');
    expect(flown.position.x).toBeCloseTo(FIELD.x + 300 * 0.975 * TRAVEL, 6);
  });

  test('A pilot who hovers for a second cannot spend it on a jump', async () => {
    const world = await testWorld({
      seed: 33,
      scene: { pilots: [{ name: 'Hover', kit: 'scout', at: FIELD }], rocks: [] },
    });
    const hover = world.pilot('Hover');
    const motion = actor(await hover.frame(), hover.id).playerMotion;
    const pose = (sequence: number, x: number) => ({
      id: hover.id,
      motionEpoch: motion?.epoch,
      motionSequence: (motion?.ack ?? 0) + sequence,
      position: { x, y: FIELD.y },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    });
    // A pose every frame for a second, each where the last one was.
    for (let sequence = 1; sequence <= 60; sequence++) {
      hover.send('update', pose(sequence, FIELD.x));
      await world.step(1);
    }
    expect(actor(latestFrame(hover), hover.id).playerMotion?.epoch).toBe(motion?.epoch);
    // Then half a second of the fastest travel in one frame: the server puts the hull back.
    hover.send('update', pose(61, FIELD.x + 30 * TRAVEL));
    const refused = actor(await hover.frame(), hover.id);
    expect(refused.position).toEqual(FIELD);
    expect(refused.playerMotion).toMatchObject({
      mode: 'handoff',
      epoch: (motion?.epoch ?? 0) + 1,
    });
  });

  test('A pilot who falls silent for four seconds cannot spend them on one jump', async () => {
    const world = await testWorld({
      seed: 33,
      scene: { pilots: [{ name: 'Silent', kit: 'scout', at: FIELD }], rocks: [] },
    });
    const silent = world.pilot('Silent');
    const motion = actor(await silent.frame(), silent.id).playerMotion;
    await world.step(240);
    // One pose claiming two seconds of the fastest travel: a page flies a second at most at once.
    silent.send('update', {
      id: silent.id,
      motionEpoch: motion?.epoch,
      motionSequence: (motion?.ack ?? 0) + 1,
      position: { x: FIELD.x + 120 * TRAVEL, y: FIELD.y },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    });
    const refused = actor(await silent.frame(), silent.id);
    expect(refused.position).toEqual(FIELD);
    expect(refused.playerMotion).toMatchObject({
      mode: 'handoff',
      epoch: (motion?.epoch ?? 0) + 1,
    });
  });

  test('A pilot riding a contour rail cannot claim to be further along it than one step takes them, or to have taken a rail out of reach', async () => {
    const seed = 43;
    ensureTerrain(seed);
    const { at, rail } = westboundRail({ x: -4000, y: 4600 });
    for (const forged of ['a skip along the rail', 'a rail out of reach'] as const) {
      const world = await testWorld({
        seed,
        scene: { pilots: [{ name: 'Rider', kit: 'scout', at }], rocks: [] },
      });
      const rider = world.pilot('Rider');
      const motion = actor(await rider.frame(), rider.id).playerMotion;
      let sequence = motion?.ack ?? 0;
      let place = at;
      /** The pose `steps` flown steps along the rail from the last one, sent as if it were one. */
      const ride = (steps: number, contourLock = rail) => {
        let velocity = { x: 0, y: 0 };
        for (let step = 0; step < steps; step++) {
          const along = contourRailVelocity(place, rail, SHIP.MAX_VELOCITY);
          expect(along).not.toBeNull();
          velocity = along ?? velocity;
          place = { x: place.x + velocity.x, y: place.y + velocity.y };
        }
        sequence += 1;
        rider.send('update', {
          id: rider.id,
          motionEpoch: motion?.epoch,
          motionSequence: sequence,
          position: place,
          velocity,
          angle: Math.PI,
          thrusting: true,
          contourLock,
        });
      };
      for (let frame = 0; frame < 60; frame++) {
        ride(1);
        await world.step(1);
      }
      const riding = actor(latestFrame(rider), rider.id);
      expect(riding.playerMotion?.epoch, forged).toBe(motion?.epoch);
      expect(riding.contourLock, forged).toEqual(rail);
      const honest = place;
      if (forged === 'a skip along the rail') {
        ride(5);
      } else {
        ride(0, { height: rail.height + 2 * TERRAIN.CONTOUR_INTERVAL, direction: rail.direction });
      }
      const refused = actor(await rider.frame(), rider.id);
      expect(refused.position, forged).toEqual(honest);
      expect(refused.playerMotion, forged).toMatchObject({
        mode: 'handoff',
        epoch: (motion?.epoch ?? 0) + 1,
      });
    }
  });

  test('A pilot cannot make a fourth quick hop between contours by claiming to have flown out the rest between them', async () => {
    const seed = 43;
    ensureTerrain(seed);
    const start = westboundRail({ x: -9000, y: -9000 });
    for (const forged of ['nothing', 'later poses', 'poses of a hull at rest'] as const) {
      const world = await testWorld({
        seed,
        scene: { pilots: [{ name: 'Rider', kit: 'scout', at: start.at }], rocks: [] },
      });
      const pilot = world.pilot('Rider');
      await pilot.frame();
      const rider = new ScriptedRider(world, pilot, start);
      const heard = async () => actor(await pilot.frame(), pilot.id);
      const epoch = (await heard()).playerMotion?.epoch ?? 0;
      let hops = 0;
      let kept = rider.rail;
      for (let tried = 0; tried <= CONTOUR_BRIDGE.hopLimit; tried++) {
        // Settle on the rail just taken, well inside the two seconds a combo of hops lasts.
        await rider.ride(20);
        if (hops > 0 && forged === 'later poses') {
          rider.sequence += CONTOUR_BRIDGE.comboFrames + 1;
        } else if (hops > 0 && forged === 'poses of a hull at rest') {
          for (let pose = 0; pose <= CONTOUR_BRIDGE.comboFrames; pose++) {
            rider.pose({ x: 0, y: 0 });
          }
        }
        kept = await rider.hop();
        const { playerMotion, contourLock } = await heard();
        if (playerMotion?.epoch !== epoch) {
          break;
        }
        expect(contourLock, forged).toEqual(rider.rail);
        hops += 1;
      }
      expect(hops, forged).toBe(CONTOUR_BRIDGE.hopLimit);

      // Nor does the refusal rest them: back on the rail they had, the next hop is early still.
      rider.startOver(latestFrame(pilot), kept);
      await rider.ride(5);
      expect((await heard()).contourLock, forged).toEqual(kept);
      await rider.hop();
      expect((await heard()).playerMotion?.epoch, forged).toBe(epoch + 2);
    }
  });

  test('A pilot can keep flying while another pilot’s socket offers that pilot’s resume key, which takes nothing over', async () => {
    const { world, joined, engine } = await pilotAndObserver();
    const other = await pilotSocket(world);
    await other.join('other', -900);
    const otherServerSocket = engine.getPlayer('other')?.ws;
    const pilotServerSocket = engine.getPlayer('pilot')?.ws;
    expect(otherServerSocket).toBeDefined();
    expect(pilotServerSocket).toBeDefined();

    const after = other.messages.length;
    other.send('join', {
      id: 'forged-id',
      name: 'forged-id',
      position: { x: 800, y: 0 },
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: joined['resumeToken'],
    });
    const refusal = await other.waitFor(
      () => other.messages.slice(after).find((message) => message.type === 'resumeRefused'),
      'current socket resume rejection'
    );
    expect(refusal.data).toEqual({ reason: 'conflict' });
    expect(other.messages.slice(after).some((message) => message.type === 'joined')).toBe(false);
    expect(engine.getPlayer('other')?.ws).toBe(otherServerSocket);
    expect(engine.getPlayer('pilot')?.ws).toBe(pilotServerSocket);
  });

  test('A pilot can move only their own ship, and the server acknowledges each pose in order', async () => {
    const { pilot, observer, engine } = await pilotAndObserver();
    const initial = shipIn(await pilot.state(), 'pilot');
    const epoch = initial.playerMotion?.epoch;
    expect(epoch).toBe(1);
    const initialPosition = { ...initial.position };

    observer.send('update', {
      id: 'pilot',
      motionEpoch: epoch,
      motionSequence: 1,
      position: { x: initialPosition.x + 1, y: initialPosition.y },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    });
    await observer.barrier();
    expect(shipIn(await pilot.state(), 'pilot').position).toEqual(initialPosition);

    pilot.send('update', {
      id: 'pilot',
      motionEpoch: epoch,
      motionSequence: 1,
      position: { x: initialPosition.x + 1, y: initialPosition.y },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    });
    expect(shipIn(await pilot.state(), 'pilot').playerMotion).toMatchObject({
      mode: 'free',
      epoch,
      ack: 1,
    });
    expect(engine.getPlayer('pilot')?.position).toEqual({
      x: initialPosition.x + 1,
      y: initialPosition.y,
    });

    pilot.send('update', {
      id: 'pilot',
      motionEpoch: epoch,
      motionSequence: 1,
      position: { x: initialPosition.x + 2, y: initialPosition.y },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    });
    await pilot.barrier();
    expect(shipIn(await pilot.state(), 'pilot').position).toEqual({
      x: initialPosition.x + 1,
      y: initialPosition.y,
    });
  });

  test('A pilot can leave and come back under the same key, another page can take that pilot over, and a current page with an unknown key gets a new pilot', async () => {
    const { world, pilot, observer, joined, engine } = await pilotAndObserver();
    const token = String(joined['resumeToken']);
    expect(token).toMatch(RESUME_TOKEN_PATTERN);
    pilot.send('leave');
    // The leave travels on the pilot's own socket; the server has read it before this returns.
    await pilot.barrier();
    expect((await observer.state()).entities.some((row) => row.id === 'pilot')).toBe(false);
    expect(engine.getPlayerCount()).toBe(1);

    const replacement = await pilotSocket(world);
    const resumed = await replacement.join('pilot', 100, token);
    expect(resumed).toMatchObject({ id: 'pilot', resumeToken: token });
    expect(engine.getPlayerCount()).toBe(2);

    // Another older page presenting the same key while this older one is still
    // connected takes the pilot, as on main: an older holder never blocks it.
    const elsewhere = await pilotSocket(world);
    elsewhere.send('join', {
      id: 'elsewhere',
      name: 'elsewhere',
      position: { x: 100, y: 0 },
      kitId: 'hauler',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: token,
    });
    const moved = await elsewhere.waitFor(() => {
      const data = elsewhere.messages.find((message) => message.type === 'joined')?.data;
      return isRecord(data) ? data : undefined;
    }, 'older page takes the pilot from an older holder');
    expect(moved).toMatchObject({ id: 'pilot', resumeToken: token });
    expect(elsewhere.messages.some((message) => message.type === 'resumeRefused')).toBe(false);
    expect(engine.getPlayerCount()).toBe(2);

    // From a cached older client, a key that names nothing is expired, as
    // that client's own server did, and makes no pilot.
    const stale = await pilotSocket(world);
    stale.send('join', {
      id: 'stale',
      name: 'stale',
      position: { x: 200, y: 0 },
      kitId: 'hauler',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: 'b'.repeat(64),
    });
    await stale.waitFor(
      () => stale.messages.find((message) => message.type === 'sessionExpired'),
      'older client key expiry'
    );
    expect(stale.messages.some((message) => message.type === 'joined')).toBe(false);
    expect(engine.getPlayerCount()).toBe(2);

    // From a current client, a well-formed key that names nothing makes a pilot under it.
    const unknownKey = 'c'.repeat(64);
    const fresh = await pilotSocket(world);
    fresh.send('join', {
      id: createPageSessionId(),
      name: 'fresh',
      position: { x: 300, y: 0 },
      kitId: 'hauler',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: unknownKey,
      pageSession: createPageSessionId(),
      takeover: true,
    });
    const made = await fresh.waitFor(() => {
      const data = fresh.messages.find((message) => message.type === 'joined')?.data;
      return isRecord(data) ? data : undefined;
    }, 'join with an unknown key');
    expect(made).toMatchObject({ name: 'fresh', resumeToken: unknownKey });
    expect(fresh.messages.some((message) => message.type === 'sessionExpired')).toBe(false);
    expect(engine.getPlayerCount()).toBe(3);
  });
});
