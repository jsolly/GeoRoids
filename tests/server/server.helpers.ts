import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import type { GameEngine } from '../../server/core/GameEngine';
import { SteppedServerClock } from '../../server/core/ServerClock';
import { createServerInstance } from '../../server/createServer';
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

// Helpers for the server scenarios. Each world runs on the manual loop: no timer moves it, its
// clock is a stepped clock, and the world, its broadcasts and its saves advance only when a
// scenario steps frames. Every fact a pilot reads comes from a frame the server stamped with the
// tick it describes, and every window the server measures on its clock (the reconnect grace, a
// stale pilot's departure, a pose's credit) spans the same frames on every run, however slow the
// machine is.

/** A hang bound for one wait on the server; never a speed claim. */
const WAIT_CEILING_MS = 15_000;

type GameServer = ReturnType<typeof createServerInstance>;

/**
 * The world a scenario starts: the seed every rock, spawn and drop is drawn from, and, for a world
 * saved on disk, the file the server reads at start and writes as it stops. A saved world keeps
 * the seed it was first made with.
 */
interface WorldSpec {
  readonly seed: number;
  readonly path?: string;
}

/** A real game server on a loopback port, on the manual loop and the given stepped clock. */
async function manualServer(clock: SteppedServerClock, world: WorldSpec): Promise<GameServer> {
  const server = createServerInstance({
    port: 0,
    nodeEnv: 'test',
    loop: 'manual',
    clock,
    seed: world.seed,
    ...(world.path === undefined ? {} : { worldPath: world.path }),
  });
  await server.listening;
  return server;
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

  /** `broadcast` sends every pilot the frame the server's periodic broadcast would send now. */
  constructor(
    ws: WebSocket,
    private readonly broadcast: () => void
  ) {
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
   * A complete keyframe of the world as it is now: once the server has handled every command this
   * pilot sent and taken every acknowledgement it owed, the pilot asks for a resync and the server
   * broadcasts, without stepping a frame.
   */
  async frame(): Promise<AppliedFrame> {
    await this.caughtUp();
    const after = this.frames.length;
    this.send('snapshotResync');
    await this.wire.barrier();
    this.broadcast();
    return this.wire.waitFor(
      () => this.frames.slice(after).find((frame) => frame.kind === 'keyframe'),
      `${this.id} receives a keyframe`,
      WAIT_CEILING_MS
    );
  }

  /** The frame of `kind` the server's next broadcast sends this pilot, without stepping a frame. */
  async next(kind: 'keyframe' | 'delta'): Promise<AppliedFrame> {
    await this.caughtUp();
    const after = this.frames.length;
    this.broadcast();
    return this.wire.waitFor(
      () => this.frames.slice(after).find((frame) => frame.kind === kind),
      `${this.id} receives a ${kind}`,
      WAIT_CEILING_MS
    );
  }

  /**
   * Proves the server has handled every command and acknowledgement this pilot sent: the first
   * round trip delivers every frame the server sent before it, so the pilot has acknowledged them
   * all; the second proves the server read those acknowledgements, so the pilot may be sent more.
   */
  private async caughtUp(): Promise<void> {
    await this.wire.barrier();
    await this.wire.barrier();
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
    ),
    () => server.wsCore.getBroadcaster().broadcastGameState()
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
 * each test and closes it after each test. Each start begins a fresh stepped clock at the same
 * epoch, so a test reads the same times whichever tests ran before it.
 */
export class Crew {
  private server: GameServer | undefined;
  private clock: SteppedServerClock | undefined;
  private readonly pilots: Pilot[] = [];

  /** Starts `world` on the manual loop, fresh or read from its saved file, and returns its engine. */
  async start(world: WorldSpec): Promise<GameEngine> {
    this.clock = new SteppedServerClock();
    this.server = await manualServer(this.clock, world);
    return this.server.gameEngine;
  }

  /**
   * Stops the server as a deploy does, every pilot's connection with it, and starts the next one
   * on `world` with the clock running on from where it stopped.
   */
  async restart(world: WorldSpec & { readonly path: string }): Promise<GameEngine> {
    const clock = this.clock;
    if (clock === undefined) {
      throw new Error('Start the crew’s server before restarting it');
    }
    await this.closeServer();
    this.server = await manualServer(clock, world);
    return this.server.gameEngine;
  }

  /**
   * Plays `frames` game ticks of the world, one tick of server time apiece; every second tick
   * sends each pilot the frame the 30 Hz broadcast would.
   */
  step(frames: number): void {
    if (this.server === undefined) {
      throw new Error('Start the crew’s server before stepping it');
    }
    this.server.step(frames);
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
      await this.closeServer();
    } finally {
      this.clock = undefined;
    }
  }

  private async closeServer(): Promise<void> {
    try {
      await closePlayerMotionScenario({
        clients: this.pilots.map((pilot) => pilot.wire),
        server: this.server,
      });
    } finally {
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
