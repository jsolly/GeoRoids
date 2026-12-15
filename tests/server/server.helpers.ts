import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';
import { WebSocket } from 'ws';
import { parkSatellitePickups } from '../../scripts/harness/satellitePickups';
import type { GameEngine } from '../../server/core/GameEngine';
import { SteppedServerClock } from '../../server/core/ServerClock';
import { createServerInstance } from '../../server/createServer';
import { BROADCAST_EVERY_FRAMES } from '../../server/services/GameStateBroadcaster';
import { AI_SHIPS } from '../../shared/aiShips';
import { GAME, LASER } from '../../shared/constants/gameplay';
import { SNAPSHOT_VERSION, SnapshotDecoder } from '../../shared/snapshotProtocol';
import type {
  AsteroidData,
  AsteroidMaterial,
  ImpactEvent,
  Position,
  ServerEntityData,
  ServerGameSnapshot,
} from '../../shared-types';
import { WireClient } from '../helpers/wire-client';
import { worldHash, worldState } from '../helpers/world-state';

// Helpers for the server scenarios. Every scenario plays in a test world (`testWorld`): a real
// game server on a loopback port, on the manual loop, with a seed the scenario names and a scene
// set directly (pilots who joined over real sockets and were placed, rocks, loot, the AI Worker).
// No timer moves it: its clock is a stepped clock, and the world, its broadcasts and its saves
// advance only when a scenario steps frames. Every fact a pilot reads comes from a frame the server
// stamped with the tick it describes, and every window the server measures on its clock (the
// reconnect grace, a stale pilot's departure, a pose's credit) spans the same frames on every run,
// however slow the machine is.

/** A hang bound for one wait on the server; never a speed claim. */
const WAIT_CEILING_MS = 15_000;
/** More frames than any laser lives; reaching it means a shot never ended. */
const SHOT_FRAME_CEILING = 200;

type GameServer = ReturnType<typeof createServerInstance>;

/**
 * What a scenario may set on the server besides its loop, clock, seed and world file, which the
 * test world owns: the environment it runs as (`test` unless named) and the services a scenario
 * gives it explicitly.
 */
type ServerSettings = Pick<
  NonNullable<Parameters<typeof createServerInstance>[0]>,
  'nodeEnv' | 'debugReports' | 'connectionAdmission' | 'clientLogger' | 'serveClientFrom'
>;

/**
 * The world a scenario starts: the seed every rock, spawn and drop is drawn from, and, for a world
 * saved on disk, the file the server reads at start and writes as it stops. A saved world keeps
 * the seed it was first made with.
 */
interface WorldSpec {
  readonly seed: number;
  readonly path?: string;
}

type Kit = 'scout' | 'hauler';

/**
 * A scene as plain data, so a saved replay can carry it: who joins and where they are put, which
 * rocks are the only ones in the sky, what loot lies where, and whether the AI Worker has arrived.
 */
interface Scene {
  /** Pilots who join over real sockets, in this order; each with `at` is placed there. */
  readonly pilots?: ReadonlyArray<{
    readonly name: string;
    readonly kit: Kit;
    readonly at?: Position;
    /** The browser key a returning pilot's page saved. */
    readonly key?: string;
    /** A current game page's session, so an unknown key makes a new pilot under it. */
    readonly page?: string;
  }>;
  /** When given, the sky around the placed pilots is cleared and holds only these round rocks. */
  readonly rocks?: ReadonlyArray<{
    readonly id: string;
    readonly material: AsteroidMaterial;
    readonly size: number;
    readonly at: Position;
    readonly velocity?: Position;
  }>;
  /** Point loot lying where a scenario wants it. */
  readonly loot?: ReadonlyArray<{ readonly at: Position; readonly points: number }>;
  /** Moves every satellite pickup here, out of the way of the scene's shots. */
  readonly pickupsAt?: Position;
  /** `false` lets every scene pilot's join protection run out, as it does after a few seconds. */
  readonly joinProtection?: false;
  /** The AI Worker arrives: the world plays the frames an inhabited world waits for it. */
  readonly worker?: true;
}

/** A real game server on a loopback port, on the manual loop and the given stepped clock. */
async function manualServer(
  clock: SteppedServerClock,
  world: WorldSpec,
  settings: ServerSettings
): Promise<GameServer> {
  const server = createServerInstance({
    port: 0,
    nodeEnv: 'test',
    ...settings,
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

  /**
   * `broadcast` sends every pilot the frame the server's periodic broadcast would send now and
   * settles once every connected pilot, this one included, has applied it and the server has read
   * the acknowledgement, as `TestWorld.step` does after each broadcast.
   */
  constructor(
    readonly name: string,
    ws: WebSocket,
    private readonly broadcast: () => Promise<void>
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
  async join(name: string, kitId: Kit, resumeToken?: string, pageSession?: string): Promise<void> {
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
    await this.broadcast();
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
    await this.broadcast();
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
  async caughtUp(): Promise<void> {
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

/**
 * Opens a gameplay socket to `server` as a current client, for the pilot who will join as `name`;
 * `broadcast` is the world's (`TestWorld.broadcast`).
 */
async function connectPilot(
  server: GameServer,
  name: string,
  broadcast: () => Promise<void>
): Promise<Pilot> {
  const pilot = new Pilot(
    name,
    new WebSocket(
      `ws://127.0.0.1:${server.getPort()}/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`
    ),
    broadcast
  );
  await pilot.wire.waitFor(
    () => (pilot.wire.ws.readyState === WebSocket.OPEN ? true : undefined),
    'socket open',
    WAIT_CEILING_MS
  );
  return pilot;
}

/** Waits, one turn of the event loop at a time, until `read` reports what the server did. */
async function serverDid<T>(read: () => T | undefined, label: string): Promise<T> {
  let hung = false;
  const ceiling = setTimeout(() => {
    hung = true;
  }, WAIT_CEILING_MS);
  try {
    for (;;) {
      const value = read();
      if (value !== undefined) {
        return value;
      }
      if (hung) {
        throw new Error(`Timed out: ${label}`);
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  } finally {
    clearTimeout(ceiling);
  }
}

/**
 * One scenario's world: its server on the manual loop, the stepped clock it reads, and the pilots
 * who joined it. `testWorld` makes one and closes it when the test finishes.
 */
class TestWorld {
  private current: GameServer | undefined;
  private readonly clock = new SteppedServerClock();
  private readonly roster: Pilot[] = [];
  private stopping: Promise<void> | undefined;

  /** `observe` sees the world after every frame this world plays, scene setup included. */
  constructor(
    private readonly settings: ServerSettings,
    private readonly observe?: (engine: GameEngine) => void
  ) {}

  async start(world: WorldSpec): Promise<void> {
    this.current = await manualServer(this.clock, world, this.settings);
  }

  /** The running server: its sockets, HTTP routes and shutdown. */
  get server(): GameServer {
    if (this.current === undefined) {
      throw new Error('The test world has no running server');
    }
    return this.current;
  }

  get engine(): GameEngine {
    return this.server.gameEngine;
  }

  /** The server's HTTP origin on loopback. */
  get origin(): string {
    return `http://127.0.0.1:${this.server.getPort()}`;
  }

  /** The address a current client opens for `path`: `/ws` with every capability it offers. */
  socketUrl(path: '/ws' | '/logs' = '/ws'): string {
    const base = `ws://127.0.0.1:${this.server.getPort()}${path}`;
    return path === '/ws'
      ? `${base}?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`
      : base;
  }

  /** The pilot who joined as `name`. */
  pilot(name: string): Pilot {
    const pilot = this.roster.find((candidate) => candidate.name === name);
    if (!pilot) {
      throw new Error(`No pilot joined as ${name}`);
    }
    return pilot;
  }

  /** Sets `scene`: pilots join and are placed, then rocks, pickups, loot and the AI Worker. */
  async set(scene: Scene): Promise<void> {
    for (const entry of scene.pilots ?? []) {
      const pilot = await this.join(entry.name, entry.kit, entry.key, entry.page);
      if (entry.at !== undefined) {
        placePilots(this.engine, [[pilot, entry.at]]);
      }
    }
    if (scene.worker === true) {
      await this.step(AI_SHIPS.spawnDelayFrames);
    }
    if (scene.rocks !== undefined) {
      clearTheSky(this.engine);
      for (const entry of scene.rocks) {
        this.engine.asteroidLifecycle.insert(
          rock(entry.id, entry.material, entry.size, entry.at, entry.velocity)
        );
      }
    }
    if (scene.pickupsAt !== undefined) {
      parkSatellitePickups(this.engine.satellitePickupManager, scene.pickupsAt);
    }
    for (const drop of scene.loot ?? []) {
      this.engine.lootManager.spawnPoints(drop.at, drop.points);
    }
    if (scene.joinProtection === false) {
      for (const pilot of this.roster) {
        this.engine.updatePlayer(pilot.id, { spawnProtectionTimer: 0 });
      }
    }
  }

  /**
   * Stops the server as a deploy does, every pilot's connection with it, and starts the next one
   * on `world` with the clock running on from where it stopped.
   */
  async restart(world: WorldSpec & { readonly path: string }): Promise<GameEngine> {
    await this.shutdown();
    this.stopping = undefined;
    await this.start(world);
    return this.engine;
  }

  /**
   * Plays `frames` game ticks of the world, one tick of server time apiece; every second tick
   * sends each pilot the frame the 30 Hz broadcast would. After each broadcast every connected
   * pilot applies its frame and the server reads the acknowledgement before the next frame plays,
   * as a client that keeps up does, so which frames a pilot is sent never depends on how fast
   * this machine stepped. Every frame waits until the world writer has committed what it was handed
   * (the once-a-second save), so a save never lands between two frames the disk happened to pick:
   * on the manual loop a save that finds the writer busy throws.
   */
  async step(frames: number): Promise<void> {
    for (let frame = 0; frame < frames; frame++) {
      await this.writerIdle();
      this.server.step(1);
      this.observe?.(this.engine);
      if (serverTick(this.engine) % BROADCAST_EVERY_FRAMES === 0) {
        await this.everyPilotCaughtUp();
      }
    }
    await this.writerIdle();
  }

  /** Settles once the world writer has committed every batch it was handed. */
  private async writerIdle(): Promise<void> {
    if (!this.engine.checkpointer.idle()) {
      await this.engine.checkpointer.whenIdle();
    }
  }

  /** Every connected pilot has applied what it was sent and the server has read its acknowledgement. */
  private async everyPilotCaughtUp(): Promise<void> {
    await Promise.all(
      this.roster
        .filter((pilot) => pilot.wire.ws.readyState === WebSocket.OPEN)
        .map((pilot) => pilot.caughtUp())
    );
  }

  /**
   * Sends every pilot the frame the periodic broadcast would send now, without stepping a frame,
   * and waits as `step` does until every connected pilot has applied it.
   */
  private readonly broadcast = async (): Promise<void> => {
    this.server.wsCore.getBroadcaster().broadcastGameState();
    await this.everyPilotCaughtUp();
  };

  /**
   * A pilot who opens the game and joins as `name` flying `kit`. A join can hand the world writer
   * a batch (a returning pilot's arrival); it has committed before this settles.
   */
  async join(name: string, kit: Kit, resumeToken?: string, pageSession?: string): Promise<Pilot> {
    const pilot = await connectPilot(this.server, name, this.broadcast);
    this.roster.push(pilot);
    await pilot.join(name, kit, resumeToken, pageSession);
    await this.writerIdle();
    return pilot;
  }

  /**
   * Saves the world now, as the once-a-second save does, and settles once the writer has
   * committed it (or failed): a restart then reads exactly this world.
   */
  async save(): Promise<void> {
    await this.writerIdle();
    this.engine.checkpointer.checkpoint();
    await this.writerIdle();
  }

  /** Puts `pilot` at `at` with the named test hook, as a scene does. */
  place(pilot: Pilot, at: Position): void {
    placePilots(this.engine, [[pilot, at]]);
  }

  /** `pilot` fires one laser at the rock `rockId` from just behind its ship; no frame passes. */
  async fire(pilot: Pilot, rockId: string): Promise<void> {
    const target = this.engine.asteroidManager.getAsteroid(rockId);
    const shooter = this.engine.getPlayer(pilot.id);
    if (!target || !shooter) {
      throw new Error(`${pilot.name} has no rock ${rockId} to shoot`);
    }
    const dx = target.position.x - shooter.position.x;
    const dy = target.position.y - shooter.position.y;
    const length = Math.hypot(dx, dy);
    const direction = length > 0 ? { x: dx / length, y: dy / length } : { x: 1, y: 0 };
    pilot.send('shoot', {
      laserStart: {
        x: shooter.position.x - direction.x * 10,
        y: shooter.position.y - direction.y * 10,
      },
      laserDirection: {
        x: direction.x * (LASER.SPEED / GAME.FPS),
        y: direction.y * (LASER.SPEED / GAME.FPS),
      },
    });
    await pilot.settle();
  }

  /**
   * `pilot` fires one laser at the rock `rockId` from just behind its ship, and the world plays
   * until the shot is spent. The shot's lifetime runs on stepped frames; the frame ceiling only
   * bounds a shot that never lands.
   */
  async shoot(pilot: Pilot, rockId: string): Promise<void> {
    await this.fire(pilot, rockId);
    if (this.engine.laserCombat.shots().length !== 1) {
      throw new Error(`${pilot.name}'s shot never left the ship`);
    }
    for (let frame = 0; frame < SHOT_FRAME_CEILING; frame++) {
      if (this.engine.laserCombat.shots().length === 0) {
        return;
      }
      await this.step(1);
    }
    throw new Error(`${pilot.name}'s shot was still flying after ${SHOT_FRAME_CEILING} frames`);
  }

  /** Waits until the server has seen `pilot`'s connection close, its place still held. */
  left(pilot: Pilot): Promise<true> {
    return serverDid(
      () => (this.engine.getPlayer(pilot.id)?.ws === undefined ? true : undefined),
      `the server sees ${pilot.name} leave`
    );
  }

  /** The server's /health status and body, read the way Railway's health check reads it. */
  async health(): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetch(`${this.origin}/health`);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /**
   * Closes every pilot's connection, then stops the server as a deploy does. A scenario that
   * judges the shutdown's own outcome awaits this; the test world then leaves it to the scenario.
   */
  shutdown(): Promise<void> {
    this.stopping ??= (async () => {
      const closed = await Promise.allSettled(this.roster.splice(0).map((pilot) => pilot.close()));
      // The server's own outcome comes first: a scenario that judges a shutdown reads its error.
      await this.current?.close();
      for (const result of closed) {
        if (result.status === 'rejected') {
          throw result.reason;
        }
      }
    })();
    return this.stopping;
  }

  /** Every pilot leaves and the server stops, unless the scenario already stopped it. */
  async close(): Promise<void> {
    if (this.stopping === undefined && this.current !== undefined) {
      await this.shutdown();
    }
  }
}

type WorldOptions = WorldSpec & {
  readonly scene?: Scene;
  readonly server?: ServerSettings;
  /** Sees the world once its scene is placed, then after every frame it plays. */
  readonly observe?: (engine: GameEngine) => void;
};

/** Starts a test world and sets its scene; the caller shuts it down. */
async function openWorld(spec: WorldOptions, closeWhenTestEnds: boolean): Promise<TestWorld> {
  const world = new TestWorld(spec.server ?? {}, spec.observe);
  if (closeWhenTestEnds) {
    onTestFinished(() => world.close());
  }
  await world.start(spec);
  await world.set(spec.scene ?? {});
  return world;
}

/**
 * Starts a test world: a real game server on loopback on the manual loop, seeded with `seed` and
 * reading `path` when given, with `scene` set before the scenario plays. Nothing moves until the
 * scenario steps frames. The world closes when the test finishes.
 */
export function testWorld(spec: WorldOptions): Promise<TestWorld> {
  return openWorld(spec, true);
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
function placePilots(engine: GameEngine, spots: ReadonlyArray<[Pilot, Position]>): void {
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
function clearTheSky(engine: GameEngine): void {
  engine.asteroidField.ensure();
  for (const existing of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(existing.id);
  }
}

/** A round rock with no spin; `size` is the radius ships and lasers meet. */
function rock(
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

/** One thing a replay's pilot does at the start of a frame, before that frame plays. */
type ReplayInput = { readonly frame: number; readonly pilot: string } & (
  | { readonly fly: { velocity: Position; angle: number; thrusting: boolean } }
  | { readonly fire: string }
  | { readonly send: { readonly type: string; readonly data?: Record<string, unknown> } }
);

/**
 * A saved replay (`tests/server/replays/*.json`): a seed, a scene, what each pilot does on which
 * frame, how many frames play, and what the world must show once they have. Every bug becomes one
 * before it is fixed: its `expect` states the right outcome, so the replay fails until the fix.
 */
interface Replay {
  readonly name: string;
  readonly seed: number;
  readonly scene: Scene;
  readonly frames: number;
  /**
   * `true` plays on a world saved to a file in a fresh directory, so its once-a-second saves go
   * through the world writer's thread, as production's do.
   */
  readonly saved?: true;
  readonly inputs: readonly ReplayInput[];
  /** Rows the last frame must show, by id; `null` means the row must be gone. */
  readonly expect?: {
    readonly ships?: Readonly<Record<string, Record<string, unknown> | null>>;
    readonly rocks?: Readonly<Record<string, Record<string, unknown> | null>>;
  };
}

const REPLAYS = new URL('./replays/', import.meta.url);

/** Every saved replay, in file name order. */
export async function savedReplays(): Promise<Replay[]> {
  const files = (await readdir(REPLAYS)).filter((file) => file.endsWith('.json')).sort();
  return Promise.all(
    files.map(async (file) => JSON.parse(await readFile(new URL(file, REPLAYS), 'utf8')) as Replay)
  );
}

/** One frame of a replay: the world's state after it played, and that state's digest. */
interface ReplayFrame {
  readonly hash: string;
  readonly state: ReturnType<typeof worldState>;
}

/**
 * Plays `replay` once in a fresh test world, recording the world once its scene is placed and
 * after every frame from then on, scene setup (the AI Worker's arrival) included. Then, on each
 * of the replay's frames, it sends that frame's inputs (each handled by the server before the
 * next) and plays the frame. The world is shut down before this returns.
 */
async function playReplayFrames(
  replay: Replay,
  closeWhenTestEnds: boolean
): Promise<ReplayFrame[]> {
  const frames: ReplayFrame[] = [];
  const keep = (engine: GameEngine): void => {
    frames.push({ hash: worldHash(engine), state: worldState(engine) });
  };
  const directory = replay.saved === true ? mkdtempSync(join(tmpdir(), 'georoids-replay-')) : '';
  const world = await openWorld(
    {
      seed: replay.seed,
      scene: replay.scene,
      observe: keep,
      ...(directory === '' ? {} : { path: join(directory, 'world.sqlite') }),
    },
    closeWhenTestEnds
  );
  try {
    keep(world.engine);
    for (let frame = 0; frame < replay.frames; frame++) {
      for (const input of replay.inputs.filter((entry) => entry.frame === frame)) {
        const pilot = world.pilot(input.pilot);
        if ('fly' in input) {
          await pilot.fly(input.fly);
        } else if ('fire' in input) {
          await world.fire(pilot, input.fire);
        } else {
          pilot.send(input.send.type, input.send.data);
          await pilot.settle();
        }
      }
      await world.step(1);
    }
  } finally {
    try {
      await world.shutdown();
    } finally {
      if (directory !== '') {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  }
  return frames;
}

/** Plays `replay` once in a fresh test world in this process; see `playReplayFrames`. */
export function playReplay(replay: Replay): Promise<ReplayFrame[]> {
  return playReplayFrames(replay, true);
}

/** The environment flag that makes this module play one replay for its parent and exit. */
const REPLAY_CHILD = 'GEOROIDS_REPLAY_CHILD';

/**
 * Plays `replay` in a separate Node process that loads every module afresh, and returns the hash
 * of the world after each frame. A source of drift that is fixed for the life of one process (a
 * value drawn once when a module loads) agrees between two runs in this process but not with
 * this one.
 */
export function playReplayInAnotherProcess(replay: Replay): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), [], {
      execArgv: ['--import', 'tsx'],
      env: { ...process.env, [REPLAY_CHILD]: '1' },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    let hashes: string[] | undefined;
    child.once('message', (message) => {
      hashes = message as string[];
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0 && hashes !== undefined) {
        resolve(hashes);
      } else {
        reject(new Error(`The replay process exited with ${code} before sending its frames`));
      }
    });
    child.send(replay);
  });
}

if (process.env[REPLAY_CHILD] === '1' && process.send !== undefined) {
  process.once('message', (replay) => {
    void playReplayFrames(replay as Replay, false).then(
      (frames) => {
        process.send?.(
          frames.map((frame) => frame.hash),
          () => process.exit(0)
        );
      },
      (error: unknown) => {
        process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
        process.exit(1);
      }
    );
  });
}

/**
 * The recorded frame (counted from 1, the placed scene first) on which two runs of one replay
 * first disagree, or 0 if never.
 */
export function firstDifference(
  a: ReadonlyArray<{ readonly hash: string }>,
  b: ReadonlyArray<{ readonly hash: string }>
): number {
  const length = Math.max(a.length, b.length);
  for (let frame = 0; frame < length; frame++) {
    if (a[frame]?.hash !== b[frame]?.hash) {
      return frame + 1;
    }
  }
  return 0;
}

/** What the replay's `expect` asks of the last frame that the last frame does not show. */
export function unmetExpectations(replay: Replay, last: ReplayFrame | undefined): string[] {
  const unmet: string[] = [];
  const check = (
    kind: 'ships' | 'rocks',
    rows: ReadonlyArray<{ readonly id: string }>,
    wanted: Readonly<Record<string, Record<string, unknown> | null>> | undefined
  ) => {
    for (const [id, fields] of Object.entries(wanted ?? {})) {
      const row: Record<string, unknown> | undefined = rows.find((entry) => entry.id === id);
      if (fields === null) {
        if (row !== undefined) {
          unmet.push(`${kind} ${id} should be gone`);
        }
        continue;
      }
      if (row === undefined) {
        unmet.push(`${kind} ${id} is missing`);
        continue;
      }
      for (const [field, value] of Object.entries(fields)) {
        if (JSON.stringify(row[field]) !== JSON.stringify(value)) {
          unmet.push(
            `${kind} ${id} ${field} is ${JSON.stringify(row[field])}, not ${JSON.stringify(value)}`
          );
        }
      }
    }
  };
  check('ships', last?.state.world.entities ?? [], replay.expect?.ships);
  check('rocks', last?.state.world.asteroids ?? [], replay.expect?.rocks);
  return unmet;
}
