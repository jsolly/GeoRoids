/* @vitest-environment node */
import { afterEach, describe, expect, it as test } from 'vitest';
import { WebSocket } from 'ws';
import type { createServerInstance } from '../../server/createServer';
import { createPageSessionId } from '../../shared/pilotResume';
import { SNAPSHOT_VERSION, SnapshotDecoder } from '../../shared/snapshotProtocol';
import { WORLD } from '../../shared/world';
import type { ServerEntityData, ServerGameSnapshot } from '../../shared-types';
import { closePlayerMotionScenario } from '../helpers/scenario-cleanup';
import { WireClient } from '../helpers/wire-client';
import { testWorld } from './server.helpers';

const RESUME_TOKEN_PATTERN = /^[a-f0-9]{64}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class PilotSocket {
  readonly messages: WireClient['messages'];
  private readonly wire: WireClient;
  readonly snapshots: ServerGameSnapshot[] = [];
  private readonly decoder = new SnapshotDecoder('live');

  constructor(readonly ws: WebSocket) {
    this.wire = new WireClient(ws);
    this.messages = this.wire.messages;
    ws.on('message', (raw) => {
      try {
        const text = String(raw);
        const result = this.decoder.readMessage(text, { acceptSnapshots: true });
        if (result.kind === 'snapshot-rejected') {
          throw result.error;
        }
        if (result.kind === 'snapshot') {
          this.snapshots.push(result.state);
          if (this.ws.readyState === WebSocket.OPEN) {
            this.send('snapshotAck', { sequence: result.metadata.sequence });
          }
          return;
        }
        if (!isRecord(result.message) || typeof result.message['type'] !== 'string') {
          throw new Error('Server packet is missing its type');
        }
        if (result.message['type'] === 'joined') {
          this.decoder.reset();
        }
      } catch (error) {
        this.wire.failures.push(
          error instanceof Error
            ? error
            : new Error(typeof error === 'string' ? error : JSON.stringify(error), { cause: error })
        );
      }
    });
  }

  send(type: string, data: Record<string, unknown> = {}): void {
    this.wire.send({ type, data });
  }

  waitFor<T>(read: () => T | undefined, label: string, timeout = 15_000): Promise<T> {
    return this.wire.waitFor(read, label, timeout);
  }

  async barrier(): Promise<void> {
    await this.wire.barrier();
  }

  /**
   * The world as it is once the server has handled this pilot's commands: two round trips prove
   * the server read them and every acknowledgement the pilot owed, then the pilot asks for a
   * resync and the stopped world broadcasts without stepping a frame.
   */
  async state(): Promise<ServerGameSnapshot> {
    await this.barrier();
    await this.barrier();
    const after = this.snapshots.length;
    this.send('snapshotResync');
    await this.barrier();
    server?.wsCore.getBroadcaster().broadcastGameState();
    return this.waitFor(() => this.snapshots[after], 'post-command decoded snapshot');
  }

  join(id: string, x: number, resumeToken?: string): Promise<Record<string, unknown>> {
    const after = this.messages.length;
    this.send('join', {
      id,
      name: id,
      position: { x, y: 0 },
      kitId: 'hauler',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      ...(resumeToken != null && resumeToken !== '' ? { resumeToken } : {}),
    });
    return this.waitFor(() => {
      const data = this.messages.slice(after).find((message) => message.type === 'joined')?.data;
      return isRecord(data) ? data : undefined;
    }, `join ${id}`);
  }

  async open(): Promise<void> {
    await this.wire.open();
  }

  async close(): Promise<void> {
    await this.wire.close();
    this.wire.assertHealthy();
  }
}

let server: ReturnType<typeof createServerInstance> | undefined;
const clients: PilotSocket[] = [];

async function connect(): Promise<PilotSocket> {
  if (!server) {
    throw new Error('Server missing');
  }
  const client = new PilotSocket(
    new WebSocket(
      `ws://127.0.0.1:${await server.listening}/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`
    )
  );
  clients.push(client);
  await client.open();
  return client;
}

function entity(state: ServerGameSnapshot, id: string): ServerEntityData {
  const row = state.entities.find((item) => item.id === id);
  if (!row) {
    throw new Error(`Missing ${id} in decoded entities`);
  }
  return row;
}

/** A world with a pilot and an observer joined over real sockets, nothing else moving. */
async function twoPilots(observerX = -600) {
  server = (await testWorld({ seed: 31 })).server;
  const pilot = await connect();
  const joined = await pilot.join('pilot', 100);
  const observer = await connect();
  await observer.join('observer', observerX);
  return { pilot, observer, joined, engine: server.gameEngine };
}

afterEach(async () => {
  try {
    await closePlayerMotionScenario({ clients, server: undefined });
  } finally {
    clients.length = 0;
    server = undefined;
  }
});

describe('Pilot motion over real game sockets', () => {
  test('A pilot can join and see the nearby rocks at once, and a retired initialization request cannot interrupt play', async () => {
    server = (await testWorld({ seed: 31 })).server;
    const pilot = await connect();
    await pilot.join('baseline-pilot', 100);
    const initial = await pilot.waitFor(() => pilot.snapshots[0], 'unsolicited join baseline');
    const ship = entity(initial, 'baseline-pilot');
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
    expect(entity(recovered, 'baseline-pilot').id).toBe('baseline-pilot');
    expect(recovered.asteroids.map((rock) => rock.id)).toEqual(
      initial.asteroids.map((rock) => rock.id)
    );
  });

  test('A pilot can accept the correction an impossible move earns and fly on', async () => {
    const { pilot, observer } = await twoPilots();
    const initial = entity(await pilot.state(), 'pilot');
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
    const correction = entity(await pilot.state(), 'pilot');
    expect(correction.position).toEqual(initial.position);
    expect(correction.playerMotion).toMatchObject({ mode: 'handoff', epoch: (epoch ?? 0) + 1 });
    pilot.send('update', { ...pose, motionSequence: 2 });
    expect(entity(await pilot.state(), 'pilot').playerMotion).toEqual(correction.playerMotion);
    pilot.send('update', {
      ...pose,
      motionEpoch: correction.playerMotion?.epoch,
      position: correction.position,
    });
    const recovered = entity(await pilot.state(), 'pilot');
    expect(recovered.playerMotion).toMatchObject({ mode: 'free', ack: 1 });
    expect(entity(await observer.state(), 'pilot').playerMotion).toEqual(recovered.playerMotion);
  });

  test('A pilot can keep flying while another pilot’s socket offers that pilot’s resume key, which takes nothing over', async () => {
    const { joined, engine } = await twoPilots();
    const other = await connect();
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
    const { pilot, observer, engine } = await twoPilots();
    const initial = entity(await pilot.state(), 'pilot');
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
    expect(entity(await pilot.state(), 'pilot').position).toEqual(initialPosition);

    pilot.send('update', {
      id: 'pilot',
      motionEpoch: epoch,
      motionSequence: 1,
      position: { x: initialPosition.x + 1, y: initialPosition.y },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    });
    expect(entity(await pilot.state(), 'pilot').playerMotion).toMatchObject({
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
    expect(entity(await pilot.state(), 'pilot').position).toEqual({
      x: initialPosition.x + 1,
      y: initialPosition.y,
    });
  });

  test('A pilot can leave and come back under the same key, another page can take that pilot over, and a current page with an unknown key gets a new pilot', async () => {
    const { pilot, observer, joined, engine } = await twoPilots();
    const token = String(joined['resumeToken']);
    expect(token).toMatch(RESUME_TOKEN_PATTERN);
    pilot.send('leave');
    // The leave travels on the pilot's own socket; the server has read it before this returns.
    await pilot.barrier();
    expect((await observer.state()).entities.some((row) => row.id === 'pilot')).toBe(false);
    expect(engine.getPlayerCount()).toBe(1);

    const replacement = await connect();
    const resumed = await replacement.join('pilot', 100, token);
    expect(resumed).toMatchObject({ id: 'pilot', resumeToken: token });
    expect(engine.getPlayerCount()).toBe(2);

    // Another older page presenting the same key while this older one is still
    // connected takes the pilot, as on main: an older holder never blocks it.
    const elsewhere = await connect();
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
    const stale = await connect();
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
    const fresh = await connect();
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
