import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { vi } from 'vitest';
import { WebSocket } from 'ws';
import type { GameEngine } from '../../server/core/GameEngine';
import { createServerInstance } from '../../server/createServer';
import { GAME_TICK_MS } from '../../shared/gameClock';
import { SNAPSHOT_VERSION, SnapshotDecoder } from '../../shared/snapshotProtocol';
import type {
  AsteroidData,
  AsteroidMaterial,
  ImpactEvent,
  Position,
  ServerEntityData,
  ServerGameSnapshot,
} from '../../shared-types';
import { closePlayerMotionScenario } from '../helpers/scenario-cleanup';
import { WireClient } from '../helpers/wire-client';

// Helpers for the server scenarios that play on a stopped world: the game loop is off and the
// server's clock is held, so the world changes and time passes only when a scenario steps a frame,
// and every fact a pilot reads comes from a frame the server stamped with the tick it describes.
// Every window the server measures on its clock (the reconnect grace, a stale pilot's departure,
// a pose's credit) therefore spans the same frames on every run, however slow the machine is.

/** A hang bound for one wait on the server; never a speed claim. */
const WAIT_CEILING_MS = 15_000;

type GameServer = ReturnType<typeof createServerInstance>;

/** A world saved on disk: the server reads it at start and writes it as it stops. */
interface SavedWorld {
  readonly path: string;
  readonly seed: number;
}

/** The server time each stopped world's clock is held at, by engine. */
const heldClocks = new WeakMap<GameEngine, { now: number }>();

/**
 * A real game server on a loopback port with its game loop stopped and its clock held: the loop
 * stops before the server listens, so no real-time frame runs, and the clock moves only in
 * `stepFrames`. Returns the server and the hold to release when it closes.
 */
async function stoppedServer(world?: SavedWorld): Promise<{ server: GameServer; release(): void }> {
  const server = createServerInstance({
    port: 0,
    nodeEnv: 'test',
    ...(world === undefined ? {} : { worldPath: world.path, seed: world.seed }),
  });
  const engine = server.gameEngine;
  engine.stopGameLoop();
  const clock = { now: engine.getServerTime() };
  const hold = vi.spyOn(engine, 'getServerTime').mockImplementation(() => clock.now);
  heldClocks.set(engine, clock);
  await server.listening;
  return { server, release: () => hold.mockRestore() };
}

/** Steps the authoritative simulation `frames` times, one game tick of server time apiece. */
export function stepFrames(engine: GameEngine, frames: number): void {
  const clock = heldClocks.get(engine);
  if (clock === undefined) {
    throw new Error('Step frames only on a world a Crew started');
  }
  for (let frame = 0; frame < frames; frame++) {
    clock.now += GAME_TICK_MS;
    engine.advanceOneFrame();
  }
}

/** The simulation frame the server is on. */
export function serverTick(engine: GameEngine): number {
  return engine.getSimulationClock().gameTime;
}

/** One frame as a pilot's client decoded and applied it, with the stamps the wire carried. */
interface AppliedFrame {
  readonly version: unknown;
  readonly kind: unknown;
  readonly tick: number;
  readonly sequence: number;
  readonly state: ServerGameSnapshot;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function failure(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** A pilot's client: it decodes and acknowledges every frame, as the game page does. */
class Pilot {
  readonly wire: WireClient;
  readonly frames: AppliedFrame[] = [];
  readonly impacts: ImpactEvent[] = [];
  private readonly decoder = new SnapshotDecoder('live');
  id = '';
  resumeToken = '';

  constructor(ws: WebSocket) {
    this.wire = new WireClient(ws);
    ws.on('message', (raw) => {
      try {
        this.receive(String(raw));
      } catch (error) {
        this.wire.failures.push(failure(error));
      }
    });
  }

  private receive(text: string): void {
    const result = this.decoder.readMessage(text, { acceptSnapshots: true });
    if (result.kind === 'snapshot-rejected') {
      throw result.error;
    }
    if (result.kind === 'snapshot') {
      const { tick } = result.metadata;
      if (tick === undefined) {
        throw new Error('An applied frame named no tick');
      }
      const parsed: unknown = JSON.parse(text);
      const data = record(parsed) ? parsed['data'] : undefined;
      this.frames.push({
        version: record(data) ? data['version'] : undefined,
        kind: record(data) ? data['kind'] : undefined,
        tick,
        sequence: result.metadata.sequence,
        state: result.state,
      });
      if (this.wire.ws.readyState === WebSocket.OPEN) {
        this.send('snapshotAck', { sequence: result.metadata.sequence });
      }
      return;
    }
    if (!record(result.message)) {
      return;
    }
    const { type, data } = result.message;
    if (type === 'joined') {
      this.decoder.reset();
    } else if (type === 'impacts' && record(data) && Array.isArray(data['impacts'])) {
      this.impacts.push(...(data['impacts'] as ImpactEvent[]));
    }
  }

  send(type: string, data: Record<string, unknown> = {}): void {
    this.wire.send({ type, ...(this.id === '' ? {} : { id: this.id }), data });
  }

  /**
   * Joins as `name` flying `kitId`, resuming with `resumeToken` when given. With `pageSession`
   * the join comes from a current game page whose pilot pressed Play, so a saved key that names
   * no pilot in this world makes a new pilot under it instead of being expired.
   */
  async join(
    name: string,
    kitId: 'scout' | 'hauler',
    resumeToken?: string,
    pageSession?: string
  ): Promise<void> {
    const after = this.wire.mark();
    this.wire.send({
      type: 'join',
      id: name,
      data: {
        id: name,
        name,
        position: { x: 0, y: 0 },
        kitId,
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
        ...(resumeToken === undefined ? {} : { resumeToken }),
        ...(pageSession === undefined ? {} : { pageSession, takeover: true }),
      },
    });
    const joined = await this.wire.waitFor(
      () => {
        const data = this.wire.messages
          .slice(after)
          .find((message) => message.type === 'joined')?.data;
        return record(data) ? data : undefined;
      },
      `${name} joins`,
      WAIT_CEILING_MS
    );
    this.id = String(joined['id']);
    this.resumeToken = String(joined['resumeToken']);
  }

  /**
   * The first frame the server sends after every command this pilot sent and every frame the
   * scenario stepped: a barrier proves the server handled all of it, then a resync asks for a
   * complete keyframe of the world as it is now.
   */
  async frame(): Promise<AppliedFrame> {
    await this.wire.barrier();
    const after = this.frames.length;
    this.send('snapshotResync');
    return this.wire.waitFor(
      () => this.frames.slice(after).find((frame) => frame.kind === 'keyframe'),
      `${this.id} receives a keyframe`,
      WAIT_CEILING_MS
    );
  }

  /** The next frame of `kind` the server sends, once the server has handled this pilot's commands. */
  async next(kind: 'keyframe' | 'delta'): Promise<AppliedFrame> {
    await this.wire.barrier();
    const after = this.frames.length;
    return this.wire.waitFor(
      () => this.frames.slice(after).find((frame) => frame.kind === kind),
      `${this.id} receives a ${kind}`,
      WAIT_CEILING_MS
    );
  }

  /** Waits until this pilot has felt `count` impacts. */
  felt(count: number): Promise<ImpactEvent[]> {
    return this.wire.waitFor(
      () => (this.impacts.length >= count ? this.impacts : undefined),
      `${this.id} feels ${count} impact(s)`,
      WAIT_CEILING_MS
    );
  }

  /** Proves the server has sent this pilot everything it sent before now. */
  async settle(): Promise<void> {
    await this.wire.barrier();
  }

  /** Reports a pose, as the pilot's client does while flying. */
  async fly(pose: { velocity: Position; angle: number; thrusting: boolean }): Promise<void> {
    const ship = actor(await this.frame(), this.id);
    const motion = ship.playerMotion;
    if (!motion) {
      throw new Error(`${this.id} has no motion session`);
    }
    this.send('update', {
      id: this.id,
      motionEpoch: motion.epoch,
      motionSequence: motion.ack + 1,
      position: ship.position,
      ...pose,
    });
    await this.wire.barrier();
  }

  /** Drops the pilot's connection, as a closed tab or a lost network does. */
  async drop(): Promise<void> {
    await this.wire.close();
  }

  async close(): Promise<void> {
    await this.wire.close();
    this.wire.assertHealthy();
  }
}

/** Opens a gameplay socket to `server` as a current client. */
async function connectPilot(server: GameServer): Promise<Pilot> {
  const pilot = new Pilot(
    new WebSocket(
      `ws://127.0.0.1:${server.getPort()}/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`
    )
  );
  await pilot.wire.waitFor(
    () => (pilot.wire.ws.readyState === WebSocket.OPEN ? true : undefined),
    'socket open',
    WAIT_CEILING_MS
  );
  return pilot;
}

/**
 * One scenario's server and the pilots who joined it. A scenario file makes one, starts it in
 * each test and closes it after each test.
 */
export class Crew {
  private server: GameServer | undefined;
  private releaseClock: (() => void) | undefined;
  private readonly pilots: Pilot[] = [];

  /** Starts a stopped world, fresh or read from `world`, and returns its engine. */
  async start(world?: SavedWorld): Promise<GameEngine> {
    const { server, release } = await stoppedServer(world);
    this.server = server;
    this.releaseClock = release;
    return server.gameEngine;
  }

  /** A pilot who opens the game and joins as `name` flying `kit`. */
  async join(
    name: string,
    kit: 'scout' | 'hauler',
    resumeToken?: string,
    pageSession?: string
  ): Promise<Pilot> {
    if (this.server === undefined) {
      throw new Error('Start the crew’s server before anyone joins');
    }
    const pilot = await connectPilot(this.server);
    this.pilots.push(pilot);
    await pilot.join(name, kit, resumeToken, pageSession);
    return pilot;
  }

  async close(): Promise<void> {
    try {
      await closePlayerMotionScenario({
        clients: this.pilots.map((pilot) => pilot.wire),
        server: this.server,
      });
    } finally {
      this.releaseClock?.();
      this.releaseClock = undefined;
      this.pilots.length = 0;
      this.server = undefined;
    }
  }
}

/** The row a frame shows for the ship `id`. */
export function actor(frame: AppliedFrame, id: string): ServerEntityData {
  const row = frame.state.entities.find((entity) => entity.id === id);
  if (!row) {
    throw new Error(`The frame shows no ship ${id}`);
  }
  return row;
}

/** The row a frame shows for the rock `id`. */
export function rockIn(frame: AppliedFrame, id: string): AsteroidData {
  const row = frame.state.asteroids.find((asteroid) => asteroid.id === id);
  if (!row) {
    throw new Error(`The frame shows no rock ${id}`);
  }
  return row;
}

/** Moves pilots to `spots` with the named test hook, so a scene does not wait on flying there. */
export function placePilots(engine: GameEngine, spots: ReadonlyArray<[Pilot, Position]>): void {
  for (const [pilot, spot] of spots) {
    if (!engine.playerMotion.placeActorForTesting(pilot.id, spot, engine.getServerTime())) {
      throw new Error(`${pilot.id} could not be placed`);
    }
  }
}

/**
 * Wakes the sectors around the placed pilots now, then clears every rock, so the scene holds only
 * the rocks a scenario puts there: a rock regrows only out of every pilot's sight.
 */
export function clearTheSky(engine: GameEngine): void {
  engine.asteroidField.ensure();
  for (const existing of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(existing.id);
  }
}

/** Lets each pilot's join protection run out, as it does a few seconds after a join. */
export function wearOffJoinProtection(engine: GameEngine, pilots: readonly Pilot[]): void {
  for (const pilot of pilots) {
    engine.updatePlayer(pilot.id, { spawnProtectionTimer: 0 });
  }
}

/** A round rock with no spin; `size` is the radius ships and lasers meet. */
export function rock(
  id: string,
  material: AsteroidMaterial,
  size: number,
  position: Position,
  velocity: Position = { x: 0, y: 0 }
): AsteroidData {
  return {
    id,
    position: { ...position },
    velocity: { ...velocity },
    size,
    material,
    ore: material,
    jaggedness: 0,
    rotation: 0,
    angularVelocity: 0,
    health: 400,
    maxHealth: 400,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

/**
 * The world file a snapshot-v3 server left on the volume, in a fresh directory: generation 1,
 * seed 4242, a deposit and a cooperative record shaped for that world, and a veteran pilot with
 * 900 points saved under `veteranKey`. Call `discard` once the scenario is done with it.
 */
export function snapshotV3World(veteranKey: string): { path: string; discard(): void } {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-v3-world-'));
  const path = join(directory, 'world.sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE world (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
      CREATE TABLE sectors (id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE economy (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
      CREATE TABLE pilots (id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE cooperative_schema (version INTEGER PRIMARY KEY CHECK(version=1), activated INTEGER NOT NULL CHECK(activated IN (0,1)));
      CREATE TABLE cooperative_records (id TEXT PRIMARY KEY, json TEXT NOT NULL);
      INSERT INTO cooperative_schema(version,activated) VALUES(1,1);`);
    db.prepare('INSERT INTO world(id,json) VALUES(1,?)').run(
      JSON.stringify({ seed: 4242, startedAt: 1, generation: 1, exploration: [] })
    );
    db.prepare('INSERT INTO sectors(id,json) VALUES(?,?)').run(
      '0,0',
      JSON.stringify([{ id: 'v3-deposit', position: { x: 10, y: 10 } }])
    );
    db.prepare('INSERT INTO economy(id,json) VALUES(1,?)').run(JSON.stringify({ v3: true }));
    db.prepare('INSERT INTO pilots(id,json) VALUES(?,?)').run(
      'veteran',
      JSON.stringify({
        id: 'veteran',
        tokenHash: createHash('sha256').update(veteranKey).digest('hex'),
        name: 'Veteran',
        score: 900,
      })
    );
    db.prepare('INSERT INTO cooperative_records(id,json) VALUES(?,?)').run(
      'downed:veteran',
      JSON.stringify({ kind: 'downed', id: 'veteran', snapshotVersion: 3 })
    );
  } finally {
    db.close();
  }
  return { path, discard: () => rmSync(directory, { recursive: true, force: true }) };
}
