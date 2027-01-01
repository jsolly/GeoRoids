import { type ChildProcess, fork, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { Agent, get } from 'node:http';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, vi } from 'vitest';
import { WebSocket } from 'ws';
import { parkSatellitePickups } from '../../scripts/harness/satellitePickups';
import type { GameEngine } from '../../server/core/GameEngine';
import { SteppedServerClock } from '../../server/core/ServerClock';
import { createServerInstance } from '../../server/createServer';
import { SERVER_RELEASE_ID } from '../../server/release';
import { BROADCAST_EVERY_FRAMES } from '../../server/services/GameStateBroadcaster';
import { AI_SHIPS } from '../../shared/aiShips';
import { isCombatantImmune } from '../../shared/combat';
import { DAMAGE, GAME, LASER, SHIP } from '../../shared/constants/gameplay';
import {
  acceleratedContourVelocity,
  canHopContour,
  contourLockDistance,
  contourLockVelocity,
} from '../../shared/contourLock';
import { COOPERATIVE, SAC_RADIUS } from '../../shared/cooperativeRules';
import { frontierSitesNear, sacPosition } from '../../shared/frontier';
import { GAME_TICK_MS, MAX_CATCH_UP_TICKS } from '../../shared/gameClock';
import { sampleGradient, sampleHeight } from '../../shared/heightfield';
import { STOCK_LOADOUT } from '../../shared/loadout';
import { loadoutScanReach, loadoutTurnSpeed } from '../../shared/loadoutStats';
import { createLogRecord, stringifyLogRecord } from '../../shared/logRecords';
import { METEOR } from '../../shared/meteors';
import { readTowEvent } from '../../shared/physics/towSpring';
import { DEFAULT_SHIP_KIT_ID, hullRadiusForKit } from '../../shared/shipKits';
import { isTowCableUtility } from '../../shared/shipUtilities';
import { SNAPSHOT_VERSION, SnapshotDecoder } from '../../shared/snapshotProtocol';
import { probePosition, SURVEY_PROBE } from '../../shared/surveyProbe';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain, getTerrainField } from '../../shared/terrainField';
import { spiderHitRadius } from '../../shared/terrainSpider';
import type {
  AsteroidData,
  AsteroidMaterial,
  ContourLockState,
  DebugReportSubmission,
  FurnaceDelivery,
  ImpactEvent,
  PlayerProjectileState,
  PlayerShotAcknowledgement,
  Position,
  RolyPolyState,
  ServerEntityData,
  ServerGameSnapshot,
  ShipKitId,
  TowEvent,
  Velocity,
} from '../../shared-types';
import type { Laser } from '../../src/entities/laser/Laser';
import { createLaser } from '../../src/entities/laser/laserUtils';
import { Player } from '../../src/entities/player/Player';
import { Roid } from '../../src/entities/roid/Roid';
import type { Ship } from '../../src/entities/ship/Ship';
import { togglePlayerContourLock } from '../../src/input/keybindings';
import { steeringTurn } from '../../src/input/pointerSteering';
import type { FallingMeteor } from '../../src/network/meteorField';
import { BoltMotion } from '../../src/network/prediction/boltMotion';
import { BoltTargets } from '../../src/network/prediction/boltTargets';
import { LocalCorrection } from '../../src/network/prediction/localCorrection';
import {
  localHullRams,
  resolveLocalShipContacts,
} from '../../src/network/prediction/localShipContacts';
import { MotionDiagnostics } from '../../src/network/prediction/motionDiagnostics';
import { NetClock } from '../../src/network/prediction/netClock';
import { rideAhead } from '../../src/network/prediction/rideAhead';
import { type RockFrame, RockMotion } from '../../src/network/prediction/rockMotion';
import { applyAsteroidRow } from '../../src/network/services/asteroidFieldSync';
import { PlayerMotionReconciliation } from '../../src/network/services/PlayerMotionReconciliation';
import { BlowForecast } from '../../src/rendering/blowForecast';
import { PresentationCamera } from '../../src/rendering/camera';
import { LocalHit } from '../../src/rendering/localHit';
import { scanViewZoom } from '../../src/rendering/playfieldCamera';
import { MeteorScene } from '../../src/rendering/scene/meteorScene';
import { PLANE_FLOATS, rollTurn, type Turn } from '../../src/rendering/scene/rockBodies';
import { listedRows, listsHold, SEAM_REACH } from '../../src/rendering/scene/rockCells';
import { RockEffects } from '../../src/rendering/scene/rockEffects';
import {
  posed,
  ROCK_SHARD_VARIANTS,
  rockForms,
  sampleRock,
} from '../../src/rendering/scene/rockForms';
import { ROCK_MINERAL } from '../../src/rendering/scene/rockMinerals';
import { ROCK_ROW, SceneFrame } from '../../src/rendering/scene/sceneFrame';
import { HANG_GUARD_MS } from '../helpers/hang-guard';
import { clearTheSky, rock } from '../helpers/rocks';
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

/** One frame of a ship's engines on flat ground, in px a tick. */
const THRUST = SHIP.THRUST / GAME.FPS;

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

/** `startsAt` is the UTC time the world's stepped clock opens at, for what the calendar decides. */
type FirstWorldSpec = WorldSpec & { readonly startsAt?: number };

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
    /** Ore in the hold as the scene opens. */
    readonly cargo?: number;
    /** The browser key a returning pilot's page saved. */
    readonly key?: string;
    /** A current game page's session, so an unknown key makes a new pilot under it. */
    readonly page?: string;
  }>;
  /** When given, the sky around the placed pilots is cleared and holds only these rocks. */
  readonly rocks?: ReadonlyArray<{
    readonly id: string;
    readonly material: AsteroidMaterial;
    readonly size: number;
    readonly at: Position;
    readonly velocity?: Position;
    /** Spin in radians per tick; a scene rock otherwise starts still. */
    readonly spin?: number;
    /** The spiky outline a grown rock carries, as shares of its size; absent for a round rock. */
    readonly outline?: readonly number[];
    /** Worn down to its last bolt: the next one breaks it. */
    readonly cracked?: boolean;
  }>;
  /** Point loot lying where a scenario wants it. */
  readonly loot?: ReadonlyArray<{
    readonly at: Position;
    readonly points: number;
  }>;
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
export interface AppliedFrame {
  readonly version: unknown;
  readonly kind: unknown;
  readonly tick: number;
  readonly sequence: number;
  /** Its place among the messages the pilot's socket received. */
  readonly message: number;
  readonly state: ServerGameSnapshot;
}

/** Whether `value` is a JSON object (not null, not an array), as every message's body must be. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function failure(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** The commands a page numbers, so the pilot's row can say which the server has read (`toolAck`). */
const TOOL_COMMANDS = new Set(['useAbility', 'setHaulerUtility', 'setScoutUtility']);

/** A pilot's client: it decodes and acknowledges every frame, as the game page does. */
class Pilot {
  readonly wire: WireClient;
  readonly frames: AppliedFrame[] = [];
  readonly impacts: ImpactEvent[] = [];
  /** Every cable that took hold or snapped near this pilot, in the order the server sent them. */
  readonly towEvents: TowEvent[] = [];
  /** Every furnace delivery the server announced, in order. */
  readonly deliveries: FurnaceDelivery[] = [];
  private readonly decoder = new SnapshotDecoder('live');
  private toolSequence = 0;
  id = '';
  resumeToken = '';
  /** Whether this pilot's page acknowledges what it hears itself (`PredictingClient.acknowledge`). */
  pageAcknowledges = false;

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
      const data = isRecord(parsed) ? parsed['data'] : undefined;
      this.frames.push({
        version: isRecord(data) ? data['version'] : undefined,
        kind: isRecord(data) ? data['kind'] : undefined,
        tick,
        sequence: result.metadata.sequence,
        message: this.wire.mark() - 1,
        state: result.state,
      });
      if (!this.pageAcknowledges && this.wire.ws.readyState === WebSocket.OPEN) {
        this.send('snapshotAck', { sequence: result.metadata.sequence });
      }
      return;
    }
    if (!isRecord(result.message)) {
      return;
    }
    const { type, data } = result.message;
    if (type === 'joined') {
      this.decoder.reset();
    } else if (type === 'impacts' && isRecord(data) && Array.isArray(data['impacts'])) {
      this.impacts.push(...(data['impacts'] as ImpactEvent[]));
    } else if (type === 'furnaceDelivery' && isRecord(data)) {
      this.deliveries.push(data as unknown as FurnaceDelivery);
    } else if (type === 'towEvent') {
      const event = readTowEvent(data);
      if (!event) {
        throw new Error(`A malformed towEvent arrived: ${JSON.stringify(data)}`);
      }
      this.towEvents.push(event);
    }
  }

  /** Sends a message as the game page does, which numbers each command that uses or changes a tool. */
  send(type: string, data: Record<string, unknown> = {}): void {
    const numbered = TOOL_COMMANDS.has(type) ? { toolSequence: ++this.toolSequence } : {};
    this.wire.send({
      type,
      ...(this.id === '' ? {} : { id: this.id }),
      data: { ...data, ...numbered },
    });
  }

  /**
   * Joins as `name` flying `kitId`, resuming with `resumeToken` when given. With `pageSession`
   * the join comes from a current game page whose pilot pressed Play, so a saved key that names
   * no pilot in this world makes a new pilot under it instead of being expired, and the page
   * holds the ship until the first pose it sends. A page asks to arrive at `position`; the server
   * honors one on the town ring.
   */
  async join(
    name: string,
    kitId: Kit,
    resumeToken?: string,
    pageSession?: string,
    position: Position = { x: 0, y: 0 }
  ): Promise<void> {
    const after = this.wire.mark();
    this.wire.send({
      type: 'join',
      id: name,
      data: {
        id: name,
        name,
        position,
        kitId,
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
        cooperativeVersion: 1,
        ...(resumeToken === undefined ? {} : { resumeToken }),
        ...(pageSession === undefined ? {} : { pageSession, takeover: true, overlayHold: true }),
      },
    });
    const joined = await this.wire.waitFor(() => {
      const data = this.wire.messages
        .slice(after)
        .find((message) => message.type === 'joined')?.data;
      return isRecord(data) ? data : undefined;
    }, `${name} joins`);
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
      `${this.id} receives a keyframe`
    );
  }

  /** The frame of `kind` the server's next broadcast sends this pilot, without stepping a frame. */
  async next(kind: 'keyframe' | 'delta'): Promise<AppliedFrame> {
    await this.caughtUp();
    const after = this.frames.length;
    await this.broadcast();
    return this.wire.waitFor(
      () => this.frames.slice(after).find((frame) => frame.kind === kind),
      `${this.id} receives a ${kind}`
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
      `${this.id} feels ${count} impact(s)`
    );
  }

  /** Waits until a cable near this pilot has done `kind`, and returns that event. */
  towEvent(kind: TowEvent['kind']): Promise<TowEvent> {
    return this.wire.waitFor(
      () => this.towEvents.find((event) => event.kind === kind),
      `${this.id} hears a cable ${kind}`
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
    'socket open'
  );
  return pilot;
}

/** Waits, one turn of the event loop at a time, until `read` reports what the server did. */
async function serverDid<T>(read: () => T | undefined, label: string): Promise<T> {
  let hung = false;
  const ceiling = setTimeout(() => {
    hung = true;
  }, HANG_GUARD_MS);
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
export class TestWorld {
  private current: GameServer | undefined;
  private readonly clock: SteppedServerClock;
  private readonly roster: Pilot[] = [];
  private stopping: Promise<void> | undefined;

  /** `observe` sees the world after every frame this world plays, scene setup included. */
  constructor(
    private readonly settings: ServerSettings,
    private readonly observe?: (engine: GameEngine) => void,
    startsAt?: number
  ) {
    this.clock = new SteppedServerClock(startsAt);
  }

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
      if (entry.cargo !== undefined) {
        this.engine.updatePlayer(pilot.id, { cargo: entry.cargo });
      }
    }
    if (scene.worker === true) {
      await this.step(AI_SHIPS.spawnDelayFrames);
    }
    if (scene.rocks !== undefined) {
      clearTheSky(this.engine);
      for (const entry of scene.rocks) {
        const placed = rock(
          entry.id,
          entry.material,
          entry.size,
          entry.at,
          entry.velocity,
          entry.spin,
          entry.outline
        );
        this.engine.asteroidLifecycle.insert(
          entry.cracked === true ? { ...placed, health: DAMAGE.LASER_HIT } : placed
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

  /** A rock drifts into the scene mid-flight; every rock already there stays where it is. */
  addRock(entry: {
    readonly id: string;
    readonly material: AsteroidMaterial;
    readonly size: number;
    readonly at: Position;
    readonly velocity?: Position;
    /** Spin in radians per tick. */
    readonly spin?: number;
    /** Worn down to its last bolt: the next one breaks it. */
    readonly cracked?: boolean;
  }): void {
    const placed = rock(entry.id, entry.material, entry.size, entry.at, entry.velocity, entry.spin);
    this.engine.asteroidLifecycle.insert(
      entry.cracked === true ? { ...placed, health: DAMAGE.LASER_HIT } : placed
    );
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
  async join(
    name: string,
    kit: Kit,
    resumeToken?: string,
    pageSession?: string,
    position?: Position
  ): Promise<Pilot> {
    const pilot = await connectPilot(this.server, name, this.broadcast);
    this.roster.push(pilot);
    await pilot.join(name, kit, resumeToken, pageSession, position);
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

type WorldOptions = FirstWorldSpec & {
  readonly scene?: Scene;
  readonly server?: ServerSettings;
  /** Sees the world once its scene is placed, then after every frame it plays. */
  readonly observe?: (engine: GameEngine) => void;
};

/** Starts a test world and sets its scene; the caller shuts it down. */
async function openWorld(spec: WorldOptions, closeWhenTestEnds: boolean): Promise<TestWorld> {
  const world = new TestWorld(spec.server ?? {}, spec.observe, spec.startsAt);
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

/** The roly-poly `id` as a frame shows it, or the first it shows. */
export function rolyPolyIn(frame: AppliedFrame, id?: string): RolyPolyState {
  const row = frame.state.rolyPolys?.find((animal) => id === undefined || animal.id === id);
  if (!row) {
    throw new Error(`The frame shows no roly-poly ${id ?? ''}`);
  }
  return row;
}

/** The break fragments a frame shows, in the order the server named them. */
export function fragmentsIn(frame: AppliedFrame): AsteroidData[] {
  return frame.state.asteroids
    .filter((row) => row.fragment !== undefined)
    .sort((a, b) => fragmentNumber(a.id) - fragmentNumber(b.id));
}

function fragmentNumber(id: string): number {
  const number = Number(/^fragment-(\d+)$/u.exec(id)?.[1]);
  if (!Number.isSafeInteger(number)) {
    throw new Error(`A fragment is named ${id}, not fragment-N`);
  }
  return number;
}

/** The deposits a frame shows: every rock that is not a break fragment. */
export function depositsIn(frame: AppliedFrame): AsteroidData[] {
  return frame.state.asteroids.filter((row) => row.fragment === undefined);
}

/** The mean of `points`: a ring of fragments' shared drift, or the middle of their spread. */
export function centroid(points: readonly Position[]): Position {
  if (points.length === 0) {
    throw new Error('No points to average');
  }
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
}

/** `count` spots evenly around `center` at `distance`, starting at angle 0; `skip` leaves gaps by index. */
export function ringAround(
  center: Position,
  count: number,
  distance: number,
  skip: readonly number[] = []
): Position[] {
  return Array.from({ length: count }, (_, index) => index)
    .filter((index) => !skip.includes(index))
    .map((index) => {
      const angle = (index * Math.PI * 2) / count;
      return {
        x: center.x + Math.cos(angle) * distance,
        y: center.y + Math.sin(angle) * distance,
      };
    });
}

/** The frames `pilot` applied after `afterTick`, oldest first. */
export function framesAfter(pilot: Pilot, afterTick: number): AppliedFrame[] {
  return pilot.frames.filter((frame) => frame.tick > afterTick);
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
 * The world file a snapshot-v3 server left on the volume, in a fresh directory: generation 1,
 * seed 4242, a deposit and a cooperative record shaped for that world, and a veteran pilot with
 * 900 points saved under `veteranKey`. Call `discard` once the scenario is done with it.
 */
export function snapshotV3World(veteranKey: string): {
  path: string;
  discard(): void;
} {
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
  | {
      readonly send: {
        readonly type: string;
        readonly data?: Record<string, unknown>;
      };
    }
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

// The operator scenarios main's suite kept (jsolly/GeoRoids#1097): scratch directories, plain
// sockets, the /logs ingress, debug reports and world maintenance. Everything a helper opens is
// closed when the test finishes, before the world it belongs to.

/**
 * A fresh directory for the files a scenario's servers write, removed once the test has finished
 * and every world it started has closed: Vitest runs `onTestFinished` callbacks in reverse order
 * of registration, so call this before starting a world that writes into it.
 */
export function scratchDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), `georoids-${prefix}-`));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/**
 * A WebSocket client on `url`, closed when the test finishes. Unless the scenario expects the
 * server to refuse or end it, the client must also have seen no socket error or bad message.
 */
export function wireSocket(url: string, { refused = false } = {}): WireClient {
  const client = new WireClient(new WebSocket(url));
  onTestFinished(async () => {
    await client.close();
    if (!refused) {
      client.assertHealthy();
    }
  });
  return client;
}

/** The rock chips (`asteroidHit`: the rock and where on it the blow landed) `client` was told of since `mark`. */
export function chipsSince(
  client: WireClient,
  mark: number
): Array<{ asteroidId: string; position: Position }> {
  return client.messages
    .slice(mark)
    .filter((message) => message.type === 'asteroidHit')
    .map((message) => message.data as { asteroidId: string; position: Position });
}

/** `rocksWithHoles` looks at this many pixels of each body in each picture, no two the same. */
const HOLE_LOOKS = 500;
/** The sides of a rock it is seen from, by its roll in radians. */
const HOLE_SIDES = [0, 1, 2, 3, 4, 5];
/** How far each rock rolls between two of its pictures, of what its own lists hold for. */
const HOLE_ROLL = 0.9;

/**
 * Which of `rocks` and `meteors`, all in view together, and of the pieces rocks break into, a
 * pilot's screen would draw with holes in, by id. The WebGL2 rock shader tests at each pixel only the planes the rock's texture row lists
 * there. That renderer writes a row again once its rock has turned far enough, a few of them a
 * little sooner, so most rocks on a full screen are drawn through lists written for another roll.
 * This draws the field from six sides, and each time once more a little on, and keeps the rows as
 * that renderer does. A hole is a point where the listed planes show another surface, or none,
 * where the whole rock has one. A pixel also draws the seams and soft edges that run up to
 * `SEAM_REACH` away from it, so its list must show the rock right all round it, that far.
 */
export function rocksWithHoles(
  rocks: readonly AsteroidData[],
  meteors: readonly FallingMeteor[]
): string[] {
  const all = [...rocks, ...meteors];
  // Side by side, so where a body is drawn tells which it is.
  const apart = 1000;
  const roids = rocks.map(
    (row, place) => new Roid({ ...row, position: { x: place * apart, y: 0 } })
  );
  const falling = meteors.map((meteor, place) => ({
    ...meteor,
    position: { x: (rocks.length + place) * apart, y: 0 },
  }));
  const frame = new SceneFrame({
    meshes: 64,
    rocks: all.length,
    floorLines: 64,
    lines: 64,
    ribbonSegments: 64,
    particles: 64,
    surges: 64,
    heaves: 64,
  });
  const effects = new RockEffects(() => 0.5);
  const scene = new MeteorScene(() => 0.5);
  const width = 2 * all.length * apart;
  const texture = new Map<number, Float32Array>();
  const holed = new Set<string>();
  let version = 0;
  let looked = 0;

  /**
   * Draw every body at `seconds`, each rock rolled to `side` and on by `share` of what its lists
   * hold for; returns how many rows were written.
   */
  const picture = (seconds: number, side: number, share: number): number => {
    for (const roid of roids) {
      roid.angle = side + share * listsHold(roid.r);
    }
    frame.begin({ centerX: 0, centerY: 0, zoom: 1, width, height: 900 }, seconds);
    effects.draw(frame, roids, [], seconds * 1000, 1000 / GAME.FPS);
    scene.bodies(frame, falling, 1000 / GAME.FPS);
    let written = 0;
    for (let slot = 0; slot < rockForms.slots; slot++) {
      if (rockForms.changedSince(slot, version)) {
        texture.set(slot, rockForms.row(slot).slice());
        written += 1;
      }
    }
    version = rockForms.version;
    expect([frame.rockCount, frame.droppedRocks], 'every body is drawn').toEqual([all.length, 0]);
    for (let drawn = 0; drawn < frame.rockCount; drawn++) {
      const row = frame.rocks.subarray(drawn * ROCK_ROW);
      const id = all[Math.round((row[0] as number) / apart)]?.id as string;
      if (hasHole(row[4] as number, [...row.subarray(20, 24)] as Turn, texture, looked)) {
        holed.add(id);
      }
      looked += HOLE_LOOKS;
    }
    return written;
  };

  for (const side of HOLE_SIDES) {
    picture(side, side, 0);
    const written = picture(side + 1 / GAME.FPS, side, HOLE_ROLL);
    expect(written, 'rows written again a picture later').toBeLessThan(all.length / 2);
  }
  // The pieces a break throws: many share one row of the texture, each
  // turned its own way, so it is written once and must do for them all.
  for (const [mineral, id] of Object.entries(ROCK_MINERAL)) {
    for (let cut = 0; cut < ROCK_SHARD_VARIANTS; cut++) {
      const slot = rockForms.shard(id, cut);
      texture.set(slot, rockForms.row(slot).slice());
      for (const side of HOLE_SIDES) {
        if (hasHole(slot, rollTurn(cut, side), texture, looked)) {
          holed.add(`${mineral} piece ${cut}`);
        }
        looked += HOLE_LOOKS;
      }
    }
  }
  return [...holed];
}

/**
 * Whether the planes a pixel lists for the body in row `slot`, drawn turned by `turn`, show less than
 * the whole body does somewhere within `SEAM_REACH` of it. `looked` pixels were looked at before: the
 * next ones fall between those, spread evenly over the body and a little past it, never in step
 * with the grid the lists are kept in.
 */
function hasHole(
  slot: number,
  turn: Readonly<Turn>,
  texture: ReadonlyMap<number, Float32Array>,
  looked: number
): boolean {
  const { body } = rockForms.form(slot);
  const texels = texture.get(slot);
  if (!texels) {
    throw new Error(`Rock form row ${slot} was drawn but never written`);
  }
  const whole = posed(body, turn);
  for (let look = looked; look < looked + HOLE_LOOKS; look++) {
    // The plastic number's sequence: however many points are taken, they leave no gap or cluster.
    const out = 1.05 * Math.sqrt((look * 0.754877666) % 1);
    const round = 2 * Math.PI * ((look * 0.569840291) % 1);
    const pixel = { x: out * Math.cos(round), y: out * Math.sin(round) };
    const listed = listedRows(texels, pixel.x, pixel.y);
    const rows = new Float32Array(listed.length * PLANE_FLOATS);
    for (const [at, row] of listed.entries()) {
      rows.set(body.rows.subarray(row * PLANE_FLOATS, (row + 1) * PLANE_FLOATS), at * PLANE_FLOATS);
    }
    const away = SEAM_REACH * Math.sqrt((look * 0.618033989) % 1);
    const x = pixel.x + away * Math.cos(look);
    const y = pixel.y + away * Math.sin(look);
    const drawn = sampleRock(posed({ rows, count: listed.length }, turn), x, y);
    if (drawn.height !== sampleRock(whole, x, y).height) {
      return true;
    }
  }
  return false;
}

/** The first message of `type` that `client` receives from now on. */
export function nextMessage(client: WireClient, type: string): Promise<unknown> {
  const after = client.mark();
  return client.waitFor(
    () => client.messages.slice(after).find((message) => message.type === type),
    type
  );
}

/** An open WebSocket on `url` with no client of its own, ended when the test finishes. */
export async function openWebSocket(url: string): Promise<WebSocket> {
  const socket = new WebSocket(url);
  onTestFinished(() => socket.terminate());
  await once(socket, 'open', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
  return socket;
}

/** A plain TCP connection to `port` on loopback, destroyed when the test finishes. */
export async function loopbackConnection(
  port: number,
  { allowHalfOpen = false } = {}
): Promise<Socket> {
  const socket = createConnection({ host: '127.0.0.1', port, allowHalfOpen });
  onTestFinished(() => {
    socket.destroy();
  });
  await once(socket, 'connect', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
  return socket;
}

/** A /logs client and the server's own socket for it, once both ends are open. */
export async function logPeer(
  world: TestWorld,
  options: { refused?: boolean } = {}
): Promise<{ client: WireClient; peer: WebSocket }> {
  const connected = once(world.server.wss, 'connection', {
    signal: AbortSignal.timeout(HANG_GUARD_MS),
  });
  const client = wireSocket(world.socketUrl('/logs'), options);
  const [, [peer]] = await Promise.all([client.open(), connected]);
  if (!(peer instanceof WebSocket)) {
    throw new Error('The server opened no socket for the log client');
  }
  return { client, peer };
}

/**
 * A /logs socket opened by hand over raw TCP, so a scenario can hand the server several frames in
 * one write. Returns the TCP socket and the server's own socket for it.
 */
export async function rawLogSocket(
  world: TestWorld,
  { allowHalfOpen = false } = {}
): Promise<{ socket: Socket; peer: WebSocket }> {
  const port = world.server.getPort();
  const connected = once(world.server.wss, 'connection', {
    signal: AbortSignal.timeout(HANG_GUARD_MS),
  });
  const socket = await loopbackConnection(port, { allowHalfOpen });
  const upgraded = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out: the 101 upgrade')), HANG_GUARD_MS);
    let head = '';
    const onData = (chunk: Buffer) => {
      head += chunk.toString('latin1');
      if (head.includes('\r\n\r\n')) {
        socket.off('data', onData);
        clearTimeout(timer);
        if (head.startsWith('HTTP/1.1 101 ')) {
          resolve();
        } else {
          reject(new Error(`Unexpected handshake response: ${head.split('\r\n', 1)[0]}`));
        }
      }
    };
    socket.on('data', onData);
  });
  socket.write(
    'GET /logs HTTP/1.1\r\n' +
      `Host: 127.0.0.1:${port}\r\n` +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Key: ${Buffer.alloc(16, 0x41).toString('base64')}\r\n` +
      'Sec-WebSocket-Version: 13\r\n\r\n'
  );
  const [, [peer]] = await Promise.all([upgraded, connected]);
  if (!(peer instanceof WebSocket)) {
    throw new Error('The server opened no socket for the raw log client');
  }
  return { socket, peer };
}

/** One masked client text frame (RFC 6455), as a browser sends it. */
function maskedTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length > 0xffff) {
    throw new Error('maskedTextFrame builds frames up to 64 KiB');
  }
  const length =
    payload.length < 126
      ? Buffer.from([0x80 | payload.length])
      : Buffer.from([0x80 | 126, payload.length >> 8, payload.length & 0xff]);
  const mask = Buffer.from([0x11, 0x22, 0x33, 0x44]);
  const masked = Buffer.from(payload.map((byte, index) => byte ^ (mask[index % 4] ?? 0)));
  return Buffer.concat([Buffer.from([0x81]), length, mask, masked]);
}

/**
 * Hands `frames` to the server in one write of one pre-built buffer, well under a loopback
 * segment, so the server reads them in one chunk: a frame after the one that ends the socket is
 * still parsed, and counted as discarded, rather than dropped unread with the socket. A WebSocket
 * client's own `send` writes each frame separately, which promises nothing of the kind.
 */
export function sendInOneWrite(socket: Socket, frames: readonly string[]): void {
  socket.write(Buffer.concat(frames.map(maskedTextFrame)));
}

/** One well-formed structured record, as a page's log forwarder sends it on /logs. */
export function structuredLogFrame(): string {
  return JSON.stringify({
    type: 'clientLog',
    data: {
      level: 'info',
      sessionId: 'wire-session',
      line: stringifyLogRecord(
        createLogRecord({
          timestamp: '2026-01-01T00:00:00.000Z',
          source: 'client',
          level: 'info',
          releaseId: 'test',
          message: 'bounded forwarding remains active',
        })
      ),
    },
  });
}

/** The status and body with which the server refuses a WebSocket upgrade on `path`. */
export function refusedUpgrade(
  world: TestWorld,
  path: string
): Promise<{ statusCode: number; body: string }> {
  const socket = new WebSocket(`ws://127.0.0.1:${world.server.getPort()}${path}`);
  onTestFinished(() => socket.terminate());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out: the refused upgrade on ${path}`));
    }, HANG_GUARD_MS);
    socket.once('unexpected-response', (_request, response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.once('end', () => {
        clearTimeout(timer);
        resolve({
          statusCode: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    socket.once('open', () => {
      clearTimeout(timer);
      reject(new Error(`Expected the upgrade on ${path} to be refused, but the socket opened`));
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/**
 * A test world whose server saves debug reports to `path` and sends none on (it has no token),
 * running as `nodeEnv` (`test` unless named) and serving the client in `serveClientFrom` when
 * given, as a Railway preview does.
 */
export function reportServer(
  path: string,
  options: { nodeEnv?: 'test' | 'production'; serveClientFrom?: string; logPath?: string } = {}
): Promise<TestWorld> {
  return testWorld({
    seed: 43,
    server: {
      nodeEnv: options.nodeEnv ?? 'test',
      ...(options.serveClientFrom === undefined
        ? {}
        : { serveClientFrom: options.serveClientFrom }),
      debugReports: {
        path,
        ...(options.logPath === undefined
          ? { holdDelivery: true }
          : { testLogPath: options.logPath }),
        limits: { minimumFreeBytes: 0 },
      },
    },
  });
}

/** Railway splits a longer line, which would break the JSON of a logged report. */
const LOG_LINE_MAX_BYTES = 8192;

/** `report` grown past one log line, with its receipt token typed into the description. */
export function recordedReport(
  report: DebugReportSubmission,
  token: string
): DebugReportSubmission {
  return {
    ...report,
    receiptToken: token,
    description: `${token} Ship "stopped" with \\\\ a disconnected socket. ${'detail '.repeat(400)}`,
    diagnostics: {
      ...report.diagnostics,
      state: { ...report.diagnostics.state, browser: 'B'.repeat(12_000) },
    },
  };
}

/** Waits for the worker, which writes a stored report on its own one-second timer. */
export async function waitUntilDelivered(
  origin: string,
  submission: DebugReportSubmission
): Promise<void> {
  await vi.waitFor(
    async () => {
      const status = await fetch(`${origin}/debug-reports/${submission.id}`, {
        headers: { Authorization: `Bearer ${submission.receiptToken}` },
      });
      expect(status.status).toBe(200);
      expect(await status.json()).toEqual({ id: submission.id, state: 'delivered' });
    },
    { timeout: HANG_GUARD_MS, interval: 50 }
  );
}

/** Joins the log lines of one report and checks that nothing is missing or private. */
export function expectWholeReportInLog(path: string, submission: DebugReportSubmission): void {
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0);
  expect(lines.length).toBeGreaterThan(1);
  const parts = lines.map((line) => {
    expect(Buffer.byteLength(`${line}\n`)).toBeLessThanOrEqual(LOG_LINE_MAX_BYTES);
    const value: unknown = JSON.parse(line);
    expect(value).toEqual(expect.any(Object));
    return value as Record<string, unknown>;
  });
  const [first] = parts;
  if (!first) {
    throw new Error('Missing debug report log');
  }
  expect(first['kind']).toBe('georoids-debug-report');
  expect(first['reportId']).toBe(submission.id);
  expect(first['releaseId']).toBe(SERVER_RELEASE_ID);
  expect(first['receivedAt']).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u));
  const partCount = first['partCount'];
  expect(partCount).toEqual(expect.any(Number));
  expect(partCount as number).toBeGreaterThan(1);
  expect(partCount).toBe(parts.length);
  const ordered = [...parts].sort(
    (left, right) => Number(left['partIndex']) - Number(right['partIndex'])
  );
  const indexes = ordered.map((part) => part['partIndex']);
  expect(indexes).toEqual(Array.from({ length: ordered.length }, (_, index) => index + 1));
  for (const part of parts) {
    expect(part['partCount']).toBe(partCount);
    expect(part['totalBytes']).toBe(first['totalBytes']);
    expect(part['sha256']).toBe(first['sha256']);
    expect(part['receivedAt']).toBe(first['receivedAt']);
    expect(part['releaseId']).toBe(first['releaseId']);
    expect(part['excerpt']).toBe(first['excerpt']);
    expect(part['reportId']).toBe(submission.id);
  }
  const bytes = Buffer.concat(ordered.map((part) => Buffer.from(String(part['chunk']), 'base64')));
  expect(bytes.byteLength).toBe(first['totalBytes']);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(first['sha256']);
  const bundle = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
  expect(bundle['id']).toBe(submission.id);
  expect(bundle['releaseId']).toBe(SERVER_RELEASE_ID);
  expect(bundle['description']).toEqual(expect.any(String));
  expect(String(bundle['description'])).not.toContain(submission.receiptToken);
  expect(String(bundle['description'])).toContain('disconnected socket');
  expect(bundle['excerpt']).toBe(first['excerpt']);
  expect(String(first['excerpt'])).not.toContain(submission.receiptToken);
  expect(String(first['excerpt']).length).toBeLessThanOrEqual(100);
  const serialized = readFileSync(path, 'utf8');
  expect(serialized).not.toContain(submission.receiptToken);
  expect(serialized).not.toContain('TODOIST_API_TOKEN');
  expect(serialized).not.toContain('api.todoist.com');
}

/** A built client of one page in `directory`, for a server to serve as a preview does. */
export function previewClient(directory: string): string {
  const root = join(directory, 'client');
  mkdirSync(root);
  writeFileSync(join(root, 'index.html'), '<title>Owned preview client</title>');
  return root;
}

/** A metal rock in a reflective cluster of its own, as a saved world holds one. */
export function reflectiveMetalRock(id: string, position: Position): AsteroidData {
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size: 25,
    jaggedness: 0.2,
    rotation: 0,
    angularVelocity: 0,
    health: 75,
    maxHealth: 75,
    vertices: 4,
    offsets: [1, 1, 1, 1],
    material: 'metal',
    surveyedBy: ['scout'],
    phenomenon: { kind: 'reflective', clusterId: id, energy: 0, maxEnergy: 6 },
  };
}

/** The release id every maintenance process in these scenarios reports. */
const MAINTENANCE_RELEASE = 'a'.repeat(40);

/**
 * Starts the maintenance server (`server/maintenance.ts`) as Railway would for `worldPath`, and
 * returns once it reports ready; `preload` runs first in its process. It is stopped, and killed
 * if it will not stop, when the test finishes.
 */
export async function startMaintenance(
  worldPath: string,
  preload?: string
): Promise<{ child: ChildProcess; port: number; origin: string }> {
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      ...(preload === undefined ? [] : ['--import', preload]),
      'server/maintenance.ts',
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: '0',
        NODE_ENV: 'production',
        GEOROIDS_WORLD_PATH: worldPath,
        RAILWAY_GIT_COMMIT_SHA: MAINTENANCE_RELEASE,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  onTestFinished(async () => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
    child.kill('SIGTERM');
    try {
      await exited;
    } catch (error) {
      const killed = once(child, 'exit');
      child.kill('SIGKILL');
      await killed;
      throw error;
    }
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const lines = createInterface({ input: child.stdout });
  const waiting = new AbortController();
  const signal = AbortSignal.any([waiting.signal, AbortSignal.timeout(HANG_GUARD_MS)]);
  try {
    const line = await Promise.race([
      once(lines, 'line', { signal }).then(([value]) => String(value)),
      once(child, 'close', { signal }).then(([code]) => {
        throw new Error(`Maintenance exited before readiness (${String(code)}): ${stderr}`);
      }),
    ]);
    const ready: unknown = JSON.parse(line);
    if (!isRecord(ready) || typeof ready['port'] !== 'number') {
      throw new Error(`Invalid maintenance readiness: ${line}`);
    }
    expect(ready).toEqual({
      event: 'world_maintenance_ready',
      port: ready['port'],
      status: 'maintenance',
      gameplayAvailable: false,
      worldOpened: false,
      releaseId: MAINTENANCE_RELEASE,
    });
    return { child, port: ready['port'], origin: `http://127.0.0.1:${ready['port']}` };
  } finally {
    waiting.abort();
    lines.close();
  }
}

/** Checks that maintenance at `origin` answers Railway's health check, GET and HEAD alike. */
export async function expectMaintenanceHealth(origin: string): Promise<void> {
  const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(HANG_GUARD_MS) });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    status: 'maintenance',
    gameplayAvailable: false,
    worldOpened: false,
    releaseId: MAINTENANCE_RELEASE,
  });
  const head = await fetch(`${origin}/health`, {
    method: 'HEAD',
    signal: AbortSignal.timeout(HANG_GUARD_MS),
  });
  expect(head.status).toBe(200);
  expect(await head.text()).toBe('');
}

/**
 * A keep-alive connection the server at `port` has accepted and answered once (a health check)
 * and now holds idle: the server owns it, so a shutdown must close it. Resolves `closed` once the
 * server has closed it.
 */
export function idleKeepAlive(port: number): Promise<{ closed: Promise<unknown> }> {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  onTestFinished(() => agent.destroy());
  return new Promise((resolve, reject) => {
    const request = get(
      { host: '127.0.0.1', port, path: '/health', agent, timeout: HANG_GUARD_MS },
      (response) => {
        const closed = once(response.socket, 'close', {
          signal: AbortSignal.timeout(HANG_GUARD_MS),
        });
        response.resume();
        response.once('end', () => {
          if (response.statusCode === 200) {
            resolve({ closed });
          } else {
            reject(new Error(`The health check answered ${response.statusCode}`));
          }
        });
      }
    );
    request.once('timeout', () => request.destroy(new Error('Timed out: the health check')));
    request.once('error', reject);
  });
}

/**
 * A pilot's game socket driven message by message, for the scenarios that send what a client
 * sends (a join, a pose, a leave) themselves: it decodes every frame it is sent and acknowledges
 * it, as the client does.
 */
class PilotSocket {
  readonly messages: WireClient['messages'];
  readonly snapshots: ServerGameSnapshot[] = [];
  private readonly wire: WireClient;
  private readonly decoder = new SnapshotDecoder('live');

  constructor(
    readonly ws: WebSocket,
    private readonly world: TestWorld
  ) {
    this.wire = new WireClient(ws);
    this.messages = this.wire.messages;
    ws.on('message', (raw) => {
      try {
        const result = this.decoder.readMessage(String(raw), { acceptSnapshots: true });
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

  waitFor<T>(read: () => T | undefined, label: string): Promise<T> {
    return this.wire.waitFor(read, label);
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
    this.world.server.wsCore.getBroadcaster().broadcastGameState();
    return this.waitFor(() => this.snapshots[after], 'post-command decoded snapshot');
  }

  /** Joins as a hauler named `id` at (`x`, 0), offering `resumeToken` when given. */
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

/** A pilot's game socket on `world`, open and not yet joined; closed when the test finishes. */
export async function pilotSocket(world: TestWorld): Promise<PilotSocket> {
  const socket = new PilotSocket(new WebSocket(world.socketUrl('/ws')), world);
  onTestFinished(() => socket.close());
  await socket.open();
  return socket;
}

/** The row a decoded world shows for the ship `id`. */
export function shipIn(state: ServerGameSnapshot, id: string): ServerEntityData {
  const row = state.entities.find((item) => item.id === id);
  if (!row) {
    throw new Error(`Missing ${id} in decoded entities`);
  }
  return row;
}

/**
 * A world with a pilot at (100, 0) and an observer at (`observerX`, 0), joined over their own
 * sockets, nothing else moving.
 */
export async function pilotAndObserver(observerX = -600) {
  const world = await testWorld({ seed: 31 });
  const pilot = await pilotSocket(world);
  const joined = await pilot.join('pilot', 100);
  const observer = await pilotSocket(world);
  await observer.join('observer', observerX);
  return { world, pilot, observer, joined, engine: world.engine };
}

/**
 * What a pilot does on one frame, as the game's pointer and brake controls give it
 * (`src/input/keybindings.ts`): the heading the pointer asks the nose to turn to, if any, and
 * whether the brake is held. Thrust is automatic whenever the brake is off.
 */
interface PilotInput {
  readonly heading: number | null;
  readonly brake: boolean;
}

/** How a predicting client's pilot steers on one frame, reading its own hull. */
export type Steer = (hull: Ship) => PilotInput;

/** How far the nose is from `heading`, in radians, either way round. */
function offHeading(hull: Ship, heading: number): number {
  const delta = heading - hull.angle;
  return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
}

/** Hands off and on the brake: the ship slows to a stop and stays there. */
export const hold: Steer = () => ({ heading: null, brake: true });

/**
 * Point the nose at `heading` and fly it under automatic thrust, braking while the nose is more
 * than a right angle off it (a turn on the spot) or while the hull is faster than `speed`.
 */
export function cruise(heading: number, speed = Number.POSITIVE_INFINITY): Steer {
  return (hull) => ({
    heading,
    brake:
      offHeading(hull, heading) > Math.PI / 2 ||
      Math.hypot(hull.velocity.x, hull.velocity.y) > speed,
  });
}

/** Turn the nose to `heading` on the spot, braked. */
export function face(heading: number): Steer {
  return () => ({ heading, brake: true });
}

/** Full thrust along x, toward `sign`. */
export function thrustX(sign: 1 | -1): Steer {
  return cruise(sign > 0 ? 0 : Math.PI);
}

/** The heading that points the nose from `from` at `to` (the game's angles run counterclockwise, y down). */
export function headingTo(from: Position, to: Position): number {
  return Math.atan2(-(to.y - from.y), to.x - from.x);
}

/**
 * Fly to `point` and hold there: thrust at it, and brake once the hull would stop on it, so it
 * comes to rest within a few pixels.
 */
export function closeTo(point: Position): Steer {
  return (hull) => {
    const distance = gap(hull.position, point);
    if (distance < 3) {
      return { heading: null, brake: true };
    }
    const heading = headingTo(hull.position, point);
    const speed = Math.hypot(hull.velocity.x, hull.velocity.y);
    return {
      heading,
      brake:
        offHeading(hull, heading) > Math.PI / 2 || (speed * speed) / (2 * THRUST) >= distance - 1,
    };
  };
}

/** The distance between two points. */
export function gap(a: Position, b: Position): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * A pilot's browser flying its own ship with the game's own modules, on its pilot's real socket:
 * its frames reach the game's motion reconciliation (`PlayerMotionReconciliation`), the pilot's
 * pointer heading and brake reach the game's ship, which flies itself (`Ship.update`, with the
 * tow cable's pull on the hull), it predicts the rocks near its hull with `RockMotion`, bounces
 * its hull off them with the shared contact (`resolveLocalShipContacts`), and reports the pose
 * the game builds once a frame. It hears every frame its socket received `latency` frames late,
 * and each pose reaches the server `latency` frames later. Every delay is a count of frames, so a
 * run plays the same way on every machine.
 */
export class PredictingClient {
  readonly clock = new NetClock();
  readonly diagnostics = new MotionDiagnostics();
  readonly rocks = new RockMotion(this.diagnostics);
  /** The newest state heard; what this page draws beside its own flight and the rocks. */
  seen: ServerGameSnapshot | undefined;
  readonly bolts = new BoltMotion(
    this.clock,
    this.rocks,
    new BoltTargets(() => ({
      localId: this.pilot.id,
      hulls: (this.seen?.entities ?? []).map((row) => ({
        id: row.id,
        position: row.id === this.pilot.id ? this.ship.position : row.position,
        kitId: row.kitId,
        immune: isCombatantImmune(row),
      })),
      spiders: this.seen?.spiderField?.spiders ?? [],
      hives: this.seen?.campaign?.hives ?? [],
      loot: this.seen?.loot ?? [],
      satellites: this.seen?.satellitePickups ?? [],
    }))
  );
  readonly player: Player;
  readonly ship: Ship;
  /** Every motion epoch a frame showed this pilot; a correction or takeover opens a new one. */
  readonly epochs = new Set<number>();
  /**
   * The furthest the hull's own contacts moved a predicted rock's position in one frame. The
   * server never pushes a rock for a hull its browser flies, so a browser that does draws the
   * rock somewhere else.
   */
  contactPushPx = 0;
  /**
   * How the ship's own flight step (`Ship.update`: engines, rail and the tow cable's pull) changed
   * the hull's velocity on the last frame played; a frame the server carries the hull, nothing.
   */
  readonly flightStep = { x: 0, y: 0 };
  /** What this page warns its pilot of, read once a paint, as each picture reads it (`drawGame`). */
  readonly forecast = new BlowForecast();
  /** What the last blow took, as this page tells it. */
  readonly hit = new LocalHit();
  /** Ore in the hold and points banked, from this pilot's own row. */
  private cargo = 0;
  private score = 0;
  private readonly correction = new LocalCorrection();
  private readonly reconciliation = new PlayerMotionReconciliation(
    this.clock,
    this.correction,
    this.diagnostics
  );
  private readonly roids = new Map<string, Roid>();
  /** Cargo other pilots hold, with how many haul it on a tow cable (`GameController.rockFrame`). */
  private readonly remoteCargo = new Map<string, number>();
  private readonly rockFrame: RockFrame;
  /** What the server sent and has yet to arrive, and what arriving does. */
  private readonly inbox: { due: number; arrive: () => void }[] = [];
  private readonly outbox: { due: number; type: string; data: Record<string, unknown> }[] = [];
  private heard = 0;
  /** Messages this pilot's socket held when the client last listened. */
  private read = 0;
  private played = 0;
  /** Frames between two paints of the page, and how many frames each paint is at work (`labour`). */
  private paintEvery = 1;
  private paintFor = 0;
  /** Simulation steps owed since the last paint began. */
  private owed = 0;
  /** The paint at work: the frame it began on, the frames it takes, and its steps yet to fly. */
  private paint = { began: 0, takes: 0, steps: 0, left: 0 };
  /** No frame heard before this client has played this frame arrives until then (`stall`). */
  private heldUntil = 0;
  /** No pose this client sends before then reaches the server sooner (`losePose`). */
  private sentUntil = 0;
  /** Bytes the connection brings this client a frame, and when it has brought all it was sent. */
  private bandwidth = Number.POSITIVE_INFINITY;
  private broughtAt = 0;

  constructor(
    readonly pilot: Pilot,
    seen: AppliedFrame,
    private latency: number
  ) {
    const own = actor(seen, pilot.id);
    const kitId = own.kitId;
    if (!(own.playerMotion && kitId)) {
      throw new Error(`${pilot.name} has no motion session or kit`);
    }
    this.player = new Player({
      id: pilot.id,
      name: pilot.name,
      type: 'local',
      kitId,
      // The page looks down its rails as `ConnectionManager` has it; shots and tools go by `pilot`.
      combatNetwork: {
        isConnected: false,
        pilotId: pilot.id,
        rideAhead: (ship, rail, pose, after) => rideAhead(ship, rail, pose, after, this.rocks),
        sendShoot: () => {},
        sendAbility: () => false,
        sendCharge: () => false,
      },
    });
    this.ship = this.player.ship;
    this.ship.kitId = kitId;
    this.readHold(own);
    this.ship.blinkCount = 0;
    this.ship.spawnProtectionTimer = 0;
    this.adopt(own, seen.tick);
    this.heard = pilot.frames.length;
    this.read = pilot.wire.mark();
    this.rockFrame = {
      clock: this.clock,
      hull: this.ship,
      remoteCargo: this.remoteCargo,
      crew: [],
      crewTick: 0,
    };
  }

  /** The rock `id` as this browser draws it, once it has heard of it. */
  roid(id: string): Roid | undefined {
    return this.roids.get(id);
  }

  /** Whether this browser predicts `roid` this frame rather than drawing it from frames. */
  predicts(roid: Roid): boolean {
    return this.rocks.predicted().some((predicted) => predicted.roid === roid);
  }

  /**
   * The server tick this browser draws `roid` at: predicted rocks lead, the rest trail, and a
   * rock crossing between the two runs from one timeline onto the other.
   */
  drawnTick(roid: Roid): number {
    const tick = this.rocks.drawnTick(roid.id);
    if (tick === undefined) {
      throw new Error(`${this.pilot.name} has not drawn ${roid.id} yet`);
    }
    return tick;
  }

  /**
   * The pilot presses the contour-lock control (`Ship.toggleContourLock`): the hull takes the
   * rail under it that runs the way its nose points. Returns the rail it took.
   */
  lockContour(): ContourLockState {
    if (!this.ship.toggleContourLock() || !this.ship.contourLock) {
      throw new Error(`${this.pilot.name} found no contour rail to lock`);
    }
    return { ...this.ship.contourLock };
  }

  /**
   * The pilot presses Contour Lock on the keyboard, and the page answers as it does in play: it
   * takes a line, holds the press for one, or refuses it.
   */
  pressContourLock(): void {
    togglePlayerContourLock(this.player);
  }

  /**
   * One frame of the browser before the world plays it: the frames now due arrive, the pilot
   * steers and the ship flies, and the poses now due reach the server, which has read them all
   * when this settles. A page in the middle of a paint hears nothing until it is done.
   */
  async play(steer: Steer): Promise<void> {
    this.played += 1;
    this.owed += 1;
    if (this.paint.left === 0) {
      while ((this.inbox[0]?.due ?? Number.POSITIVE_INFINITY) <= this.played) {
        this.inbox.shift()?.arrive();
      }
      // A page flies every simulation step it owes when it paints (`GameController.updateGame`).
      if (this.owed >= this.paintEvery) {
        // Past a second of them it drops the oldest unflown, and its clock passes over those.
        const dropped = Math.max(0, this.owed - MAX_CATCH_UP_TICKS);
        const steps = this.owed - dropped;
        this.clock.catchUp(steps, dropped);
        this.paint = { began: this.played, takes: this.paintFor, steps, left: steps };
        this.owed = 0;
      }
    }
    const { began, takes, steps } = this.paint;
    const worked = this.played - began + 1;
    const done = worked >= takes ? steps : Math.floor((steps * worked) / takes);
    const owes = this.paint.left;
    for (; this.paint.left > steps - done; this.paint.left--) {
      this.fly(steer(this.ship));
    }
    if (owes > 0 && this.paint.left === 0) {
      this.draw();
    }
    while ((this.outbox[0]?.due ?? Number.POSITIVE_INFINITY) <= this.played) {
      const sent = this.outbox.shift();
      if (sent) {
        this.pilot.send(sent.type, sent.data);
      }
    }
    await this.pilot.wire.barrier();
  }

  /**
   * The connection stalls for `frames` frames, as TCP does behind a lost segment: every frame
   * the server sends meanwhile waits, then they all arrive together when the stall ends.
   */
  stall(frames: number): void {
    this.heldUntil = this.played + this.latency + frames;
  }

  /**
   * The connection is a slow one: from now on it brings this client `bytesPerSecond` at most, and
   * whatever the server sends waits until it has brought everything sent before.
   */
  squeeze(bytesPerSecond: number): void {
    this.bandwidth = bytesPerSecond / GAME.FPS;
  }

  /** The connection finds a shorter way: from now on each message takes `latency` frames. */
  quicken(latency: number): void {
    this.latency = latency;
  }

  /**
   * The segment holding this client's next pose is lost: that pose and every one behind it reach
   * the server together, `frames` frames later than they would have.
   */
  losePose(frames: number): void {
    this.sentUntil = this.played + this.latency + frames;
  }

  /**
   * From now on the server hears that a frame was applied only once this page has heard the frame
   * and its word has crossed the connection, held up and lost with its poses, as a real page's is.
   */
  acknowledge(): void {
    this.pilot.pageAcknowledges = true;
  }

  /**
   * The page falls behind, as on a loaded machine: from now on it paints once every `every`
   * frames, and flies the steps it owes, a second of them at most, each time it does. Flying them
   * takes it `takes` frames, spread evenly, each pose leaving as its step is flown; a page that
   * keeps up takes none.
   */
  labour(every: number, takes = 0): void {
    this.paintEvery = every;
    this.paintFor = takes;
  }

  /** After the world played a frame: whatever the socket received starts its trip, in order. */
  hear(): void {
    const frames = new Map(
      this.pilot.frames.slice(this.heard).map((frame) => [frame.message, frame])
    );
    const heard = this.pilot.wire.wireMessages.slice(this.read);
    for (const [index, { raw, message }] of heard.entries()) {
      const { type, data } = message;
      const frame = frames.get(this.read + index);
      this.broughtAt =
        Math.max(this.played, this.broughtAt) + Buffer.byteLength(raw) / this.bandwidth;
      const due = Math.max(this.broughtAt + this.latency, this.heldUntil);
      if (frame) {
        const seen = structuredClone(frame.state);
        this.inbox.push({
          due,
          arrive: () => {
            this.receive(frame.tick, seen);
            if (this.pilot.pageAcknowledges) {
              this.send('snapshotAck', { sequence: frame.sequence });
            }
          },
        });
      } else if (type === 'shotAcknowledged') {
        this.inbox.push({
          due,
          arrive: () => this.bolts.acknowledge(data as PlayerShotAcknowledgement),
        });
      }
    }
    this.read = this.pilot.wire.mark();
    this.heard = this.pilot.frames.length;
  }

  /**
   * The pilot fires between two frames (`Ship.shoot`, `ConnectionManager.sendShootEvent`): the
   * bolt leaves the nose at once, and the shot goes out behind the last step's pose.
   */
  fire(): Laser {
    const laser = createLaser(this.ship);
    this.ship.lasers.push(laser);
    const requestId = this.bolts.fire(laser, this.ship);
    this.send('shoot', {
      laserStart: { ...laser.position },
      laserDirection: { ...laser.velocity },
      requestId,
    });
    return laser;
  }

  /**
   * The timer of a page that is not painting, a hidden tab's, tells the server its pilot is still
   * there (`GameController.startIdlePoses`): the pose of the last step again, for no step flown.
   */
  stillHere(): void {
    this.sendPose();
  }

  /** The bolts of pilot `ownerId` this browser draws in flight. */
  boltsOf(ownerId: string): Laser[] {
    return this.bolts
      .drawnFor(ownerId === this.pilot.id ? undefined : ownerId)
      .filter((bolt) => bolt.landing === null);
  }

  /**
   * The pilot's own row through the game's motion reconciliation, which decides whether the
   * browser flies the hull or copies the server's pose (`ConnectionManager`).
   */
  private adopt(own: ServerEntityData, tick: number): void {
    const motion = own.playerMotion;
    if (!motion) {
      throw new Error(`${this.pilot.name}'s frame omitted its own motion`);
    }
    this.epochs.add(motion.epoch);
    this.reconciliation.rebase(own, this.ship, tick, this.played);
  }

  private readHold(own: ServerEntityData): void {
    this.ship.health = own.health;
    this.cargo = own.cargo ?? 0;
    this.score = own.score;
  }

  private receive(tick: number, state: ServerGameSnapshot): void {
    const own = state.entities.find((entity) => entity.id === this.pilot.id);
    if (!own) {
      throw new Error(`${this.pilot.name}'s frame omitted its own row`);
    }
    // The game's ship takes its harpoon, cable and modules from its own row
    // (`Player.updateFromServer`, `ConnectionManager`).
    this.ship.harpoonTargetId = own.harpoonTargetId ?? null;
    this.ship.towCable = own.towCable ?? null;
    this.ship.loadout = own.loadout ?? STOCK_LOADOUT;
    if (own.haulerUtility !== undefined) {
      this.ship.haulerUtility = own.haulerUtility;
    }
    this.readHold(own);
    this.adopt(own, tick);
    this.rockFrame.crewTick = tick;
    this.remoteCargo.clear();
    for (const remote of state.entities) {
      const target = remote.harpoonTargetId;
      if (remote.id !== this.pilot.id && target != null && target !== '') {
        const hauls = isTowCableUtility(remote) && !remote.exploding && remote.health > 0;
        this.remoteCargo.set(target, (this.remoteCargo.get(target) ?? 0) + (hauls ? 1 : 0));
      }
    }
    this.clock.noteSnapshot(tick, own.playerMotion?.ack ?? 0);
    for (const row of state.asteroids) {
      let roid = this.roids.get(row.id);
      if (roid) {
        applyAsteroidRow(roid, row);
      } else {
        roid = new Roid(row);
        this.roids.set(row.id, roid);
      }
      this.rocks.receive(roid, row, tick);
    }
    // A rock the frame no longer holds broke or left the pilot's circle (`ConnectionManager`).
    const held = new Set(state.asteroids.map((row) => row.id));
    for (const id of this.roids.keys()) {
      if (!held.has(id)) {
        this.roids.delete(id);
        this.rocks.forget(id);
      }
    }
    this.seen = state;
    this.bolts.receive(state.playerProjectiles, tick, this.pilot.id);
  }

  /** The game loop's order for one simulation step (`GameController.advanceSimulationFrame`), then its pose. */
  private fly(input: PilotInput): void {
    const ship = this.ship;
    // The pointer turns the nose at the game's turn rate; a held brake cuts the automatic thrust.
    const turnSpeed = (loadoutTurnSpeed(ship) * Math.PI) / (180 * GAME.FPS);
    ship.angularVelocity =
      ship.contourLocked || input.heading === null
        ? 0
        : steeringTurn(ship.angle, input.heading, turnSpeed);
    ship.thrusting = !input.brake;
    this.clock.advanceFrame();
    ship.serverOwnsMotion = this.reconciliation.serverMovesHull();
    const { x, y } = ship.velocity;
    ship.update();
    this.flightStep.x = ship.velocity.x - x;
    this.flightStep.y = ship.velocity.y - y;
    this.rockFrame.crew = (this.seen?.entities ?? [])
      .filter((row) => row.id !== this.pilot.id && row.health > 0 && !row.exploding)
      .map(({ position, velocity, kitId = DEFAULT_SHIP_KIT_ID, loadout, ...row }) => ({
        position,
        velocity,
        kitId,
        loadout,
        contourLock: row.contourLock,
        thrusting: row.thrusting,
        r: hullRadiusForKit(kitId),
        immune: isCombatantImmune({ ...row }),
      }));
    this.rocks.step(this.rockFrame);
    this.rocks.takeHullPull(ship.towPull);
    const before = this.rocks.predicted().map((predicted) => ({ ...predicted.body.position }));
    resolveLocalShipContacts(ship, 0, this.rocks, this.diagnostics);
    this.rocks.predicted().forEach((predicted, index) => {
      const was = before[index];
      if (was) {
        this.contactPushPx = Math.max(this.contactPushPx, gap(predicted.body.position, was));
      }
    });
    this.rocks.present();
    this.bolts.step();
    ship.lasers = this.bolts.drawnFor(undefined);
    this.correction.decay();
    this.sendPose();
  }

  /** The millisecond of this page's own clock its newest frame was played at. */
  paintedAt(): number {
    return this.played * GAME_TICK_MS;
  }

  /** The page paints once it has flown every step it owed, and reads its warnings then (`drawGame`). */
  private draw(): void {
    const { ship, cargo, score } = this;
    const now = this.paintedAt();
    const pilot = { ship, cargo, score, serverSpawnProtectionTimer: 0 };
    this.forecast.observe(pilot, this.rocks, this.meteors(), now);
    this.hit.observe(pilot, now);
  }

  /** The meteors this page has heard of, where its own hull's tick puts each. */
  private meteors(): FallingMeteor[] {
    const ahead = this.clock.predictionTick() - (this.clock.heardTick() ?? 0);
    return (this.seen?.campaign?.meteors ?? []).map(({ id, position, velocity }) => ({
      id,
      position: { x: position.x + velocity.x * ahead, y: position.y + velocity.y * ahead },
      velocity,
      r: METEOR.radius,
    }));
  }

  /** The pose the game sends (`ConnectionManager.sendPlayerState`). */
  private sendPose(): void {
    const ship = this.ship;
    const pose = this.reconciliation.buildPose(ship, this.rocks.takeBounces());
    if (!pose) {
      return;
    }
    this.rocks.notePoseSent(pose.motionSequence, pose.motionTick, pose, localHullRams(ship, 0));
    this.send('update', { id: this.pilot.id, ...pose });
  }

  private send(type: string, data: Record<string, unknown>): void {
    const due = Math.max(this.played + this.latency, this.sentUntil);
    this.outbox.push({ due, type, data });
  }
}

/** What a pose from a tampered page says of one step. */
interface ForgedPose {
  position: Position;
  velocity: Velocity;
  /** The tick it says it was flown for. */
  motionTick: number;
  /** The rocks it says the hull bounced off. */
  bounced: readonly string[];
  /** The rail it says the hull rides. */
  contourLock?: ContourLockState;
}

/**
 * `pilot`'s page is tampered with: it sends `poses` poses, `every` frames apart, each numbered as the
 * next step and saying what `claim` makes of it, until the server refuses one. Returns the speed of
 * each it accepted.
 */
export async function forgePoses(
  world: TestWorld,
  pilot: Pilot,
  poses: number,
  claim: (step: number) => ForgedPose,
  every = 1
): Promise<number[]> {
  const motion = actor(await pilot.frame(), pilot.id).playerMotion;
  if (!motion) {
    throw new Error(`${pilot.name} has no motion session`);
  }
  const accepted: number[] = [];
  for (let step = 1; step <= poses; step += 1) {
    const pose = claim(step);
    pilot.send('update', {
      id: pilot.id,
      motionEpoch: motion.epoch,
      motionSequence: motion.ack + step,
      angle: 0,
      thrusting: true,
      ...pose,
    });
    if (actor(await pilot.frame(), pilot.id).playerMotion?.epoch !== motion.epoch) {
      break;
    }
    await world.step(every);
    accepted.push(Math.hypot(pose.velocity.x, pose.velocity.y));
  }
  return accepted;
}

/**
 * Plays `frames` frames of `world` with these clients flying, each steered by `steer`: every
 * client plays its frame in order, then the world plays it and every client hears what its socket
 * received. `afterFrame` sees each frame once it has played.
 */
export async function flyTogether(
  world: TestWorld,
  clients: readonly PredictingClient[],
  frames: number,
  steer: (client: PredictingClient, frame: number) => Steer,
  afterFrame: (frame: number) => void = () => {}
): Promise<void> {
  for (let frame = 0; frame < frames; frame++) {
    for (const client of clients) {
      await client.play(steer(client, frame));
    }
    await world.step(1);
    for (const client of clients) {
      client.hear();
    }
    afterFrame(frame);
  }
}

/** A rock as one browser drew it on one frame, stamped with the tick it drew it at. */
interface DrawnPose {
  frame: number;
  tick: number;
  at: Position;
  speed: number;
}

/** Everywhere one browser drew rock `id`, frame by frame. */
export class DrawnRock {
  private readonly poses: DrawnPose[] = [];

  constructor(
    readonly client: PredictingClient,
    private readonly id: string
  ) {}

  /** Notes where the browser drew the rock on `frame`, once it has heard of it. */
  record(frame: number): void {
    const roid = this.client.roid(this.id);
    if (roid) {
      this.poses.push({
        frame,
        tick: this.client.drawnTick(roid),
        at: { ...roid.position },
        speed: Math.hypot(roid.velocity.x, roid.velocity.y),
      });
    }
  }

  /** Where the browser drew the rock at whole server `tick`, between the two frames about it. */
  at(tick: number): Position | undefined {
    const next = this.poses.findIndex((pose) => pose.tick >= tick);
    const [a, b] = [this.poses[next - 1], this.poses[next]];
    if (!(a && b)) {
      return undefined;
    }
    const part = (tick - a.tick) / (b.tick - a.tick);
    return { x: a.at.x + (b.at.x - a.at.x) * part, y: a.at.y + (b.at.y - a.at.y) * part };
  }

  /** The first frame the browser drew the rock over a pixel from where it first drew it. */
  firstMoved(): number {
    const first = this.poses[0];
    const moved = this.poses.find(({ at }) => first && gap(at, first.at) > 1);
    if (!moved) {
      throw new Error(`${this.client.pilot.name} never drew ${this.id} move`);
    }
    return moved.frame;
  }

  /** The fastest the browser ever drew the rock flying, in px a tick. */
  fastest(): number {
    return Math.max(...this.poses.map(({ speed }) => speed));
  }

  /** The furthest the drawn rock ever moved in one frame past what its own speed explains. */
  furthestLeap(): number {
    return Math.max(
      ...this.poses.slice(1).map(({ at, speed }, index) => {
        const last = this.poses[index];
        return last ? gap(at, last.at) - Math.max(speed, last.speed) : 0;
      })
    );
  }

  /** The last frame this browser drew the rock over `px` from where `other` drew it at that tick. */
  lastApart(other: DrawnRock, px: number): number {
    const apart = this.poses.filter(({ tick }) => {
      const [mine, theirs] = [this.at(Math.floor(tick)), other.at(Math.floor(tick))];
      return mine && theirs && gap(mine, theirs) > px;
    });
    return apart.at(-1)?.frame ?? 0;
  }
}

/** A price as the page writes it: whole points of ore and hull. */
interface ToldPrice {
  readonly ore: number;
  readonly hull: number;
}

function toldPrice({ ore, hull }: ToldPrice): ToldPrice {
  return { ore: Math.round(ore), hull: Math.round(hull) };
}

/**
 * Flies `client` until its page tells its pilot what a blow took, and returns what the page had said:
 * the `warnings` that stood as the hull touched something, every one of the `figures` it had shown
 * until then with repeats left out, for how many frames it had shown one, and the `losses` after.
 */
export async function tellRams(
  world: TestWorld,
  client: PredictingClient,
  steer: Steer
): Promise<{
  warnings: ToldPrice[];
  figures: ToldPrice[];
  warnedFrames: number;
  losses: ToldPrice[];
}> {
  const warnings: ToldPrice[] = [];
  const figures: ToldPrice[] = [];
  let warnedFrames = 0;
  let standing: ToldPrice | undefined;
  /** More than the longest run-up and the trip back take. */
  const FRAMES = 400;
  for (let frame = 0; frame < FRAMES; frame++) {
    const touches = client.diagnostics.report().localContacts;
    await flyTogether(world, [client], 1, () => steer);
    if (client.diagnostics.report().localContacts > touches && standing) {
      warnings.push(standing);
    }
    if (Number.isFinite(client.hit.at())) {
      return { warnings, figures, warnedFrames, losses: [toldPrice(client.hit)] };
    }
    const next = client.forecast.next();
    standing = next && toldPrice(next.stakes);
    if (standing && warnings.length === 0) {
      warnedFrames += 1;
      const last = figures.at(-1);
      if (last?.ore !== standing.ore || last.hull !== standing.hull) {
        figures.push(standing);
      }
    }
  }
  throw new Error(`${client.pilot.name} hit nothing in ${FRAMES} frames`);
}

/** The widest gap between two clients' drawn rock `id`, each carried to the latest tick drawn. */
export function rockSpread(clients: readonly PredictingClient[], id: string): number {
  const seen = clients.map((client) => {
    const roid = client.roid(id);
    if (!roid) {
      throw new Error(`${client.pilot.name} was never sent ${id}`);
    }
    return { roid, tick: client.drawnTick(roid) };
  });
  const common = Math.max(...seen.map((view) => view.tick));
  const at = ({ roid, tick }: (typeof seen)[number]) => ({
    x: roid.position.x + roid.velocity.x * (common - tick),
    y: roid.position.y + roid.velocity.y * (common - tick),
  });
  let widest = 0;
  for (const a of seen) {
    for (const b of seen) {
      widest = Math.max(widest, gap(at(a), at(b)));
    }
  }
  return widest;
}

/**
 * A scanning pilot's screen of `width` by `height` CSS pixels, framed by the game's own camera
 * (`PresentationCamera`, at the zoom a running scan pulls out to). `look` frames the next repaint
 * and tells whether a point of the world is on the screen.
 */
export class ScanScreen {
  private readonly camera = new PresentationCamera();

  constructor(
    private readonly ship: Ship,
    private readonly width: number,
    private readonly height: number
  ) {}

  look(): (point: Position) => boolean {
    const { position, velocity, contourLock } = this.ship;
    const { centerX, centerY, zoom } = this.camera.update(
      {
        x: position.x,
        y: position.y,
        vx: velocity.x,
        vy: velocity.y,
        cruiseSpeed: SHIP.MAX_VELOCITY,
        locked: contourLock !== null,
      },
      GAME_TICK_MS,
      this.width,
      this.height,
      scanViewZoom(loadoutScanReach(this.ship), this.width, this.height)
    );
    return (point) =>
      Math.abs(point.x - centerX) <= this.width / 2 / zoom &&
      Math.abs(point.y - centerY) <= this.height / 2 / zoom;
  }
}

/** One shot on one browser's screen, frame by frame for as long as it is drawn. */
interface WatchedBolt {
  /** The frame of the watch it was first drawn on. */
  readonly from: number;
  readonly path: { readonly tick: number; readonly at: Position; readonly speed: number }[];
}

/**
 * The bolts of `shooter`, the only pilot firing, as `client` draws them, one entry a shot in the
 * order they were fired, each frame stamped with the server tick it shows: the tick the hull is
 * flown at for the pilot's own bolts, the newest one heard for a crewmate's.
 */
export class BoltWatch {
  readonly shots: WatchedBolt[] = [];
  private readonly seen = new Map<Laser, WatchedBolt>();
  private readonly truth = new Map<string, { tick: number; row: PlayerProjectileState }[]>();
  private frame = 0;
  private heard: number;

  constructor(
    private readonly client: PredictingClient,
    private readonly shooter: Pilot
  ) {
    this.heard = shooter.frames.length;
  }

  /** Records the frame just played. */
  record(): void {
    for (const { tick, state } of this.shooter.frames.slice(this.heard)) {
      for (const row of state.playerProjectiles) {
        const rows = this.truth.get(row.id) ?? [];
        rows.push({ tick, row: structuredClone(row) });
        this.truth.set(row.id, rows);
      }
    }
    this.heard = this.shooter.frames.length;
    const { clock, pilot } = this.client;
    const tick = pilot === this.shooter ? clock.predictionTick() : (clock.heardTick() ?? 0);
    for (const bolt of this.client.boltsOf(this.shooter.id)) {
      let shot = this.seen.get(bolt);
      if (!shot) {
        shot = { from: this.frame, path: [] };
        this.seen.set(bolt, shot);
        this.shots.push(shot);
      }
      const speed = Math.hypot(bolt.velocity.x, bolt.velocity.y);
      shot.path.push({ tick, at: { ...bolt.position }, speed });
    }
    this.frame += 1;
  }

  /** How far shot `index` flew on each frame after its first, as a share of one tick of its speed. */
  strides(index: number): number[] {
    const path = this.shots[index]?.path ?? [];
    return path.slice(1).map(({ at, speed }, step) => {
      const from = path[step]?.at ?? at;
      return gap(from, at) / speed;
    });
  }

  /**
   * The furthest shot `index` was drawn from where the server had it at the tick it was drawn at,
   * from `settled` frames after it was first drawn. The server's bolt is read from the frame
   * nearest that tick, run on along its flight.
   */
  worst(index: number, settled: number): number {
    const rows = this.truth.get(`laser-${index + 1}`);
    if (!rows) {
      throw new Error(`The server never flew shot ${index + 1}`);
    }
    return Math.max(
      ...(this.shots[index]?.path.slice(settled) ?? []).map(({ tick, at }) => {
        const near = rows.reduce((best, entry) =>
          Math.abs(entry.tick - tick) < Math.abs(best.tick - tick) ? entry : best
        );
        const { position, velocity } = near.row;
        const since = tick - near.tick;
        return gap(at, { x: position.x + velocity.x * since, y: position.y + velocity.y * since });
      })
    );
  }
}

/** A pilot whose poses ride contour rails by a test's own script, a pose a frame, forged or not. */
export class ScriptedRider {
  at: Position;
  rail: ContourLockState;
  sequence: number;
  /** Rocks each pose claims to have bounced off. */
  bounced: string[] = [];
  private epoch: number | undefined;

  constructor(
    private readonly world: TestWorld,
    private readonly pilot: Pilot,
    start: { at: Position; rail: ContourLockState }
  ) {
    const { playerMotion } = actor(latestFrame(pilot), pilot.id);
    this.at = start.at;
    this.rail = start.rail;
    this.sequence = playerMotion?.ack ?? 0;
    this.epoch = playerMotion?.epoch;
  }

  /** Take up the row and epoch the server put this pilot back on, riding `rail`. */
  startOver(frame: AppliedFrame, rail: ContourLockState): void {
    const { position, playerMotion } = actor(frame, this.pilot.id);
    this.at = position;
    this.rail = rail;
    this.sequence = playerMotion?.ack ?? 0;
    this.epoch = playerMotion?.epoch;
  }

  /** Send the next pose, `velocity` px a frame, from where the hull is. */
  pose(velocity: Position): void {
    this.sequence += 1;
    this.pilot.send('update', {
      id: this.pilot.id,
      motionEpoch: this.epoch,
      motionSequence: this.sequence,
      position: this.at,
      velocity,
      angle: Math.PI,
      thrusting: true,
      contourLock: this.rail,
      ...(this.bounced.length > 0 ? { bounced: this.bounced } : {}),
    });
  }

  /** Ride the rail at the kit's cruise for `frames` frames. */
  async ride(frames: number): Promise<void> {
    for (let frame = 0; frame < frames; frame++) {
      const velocity = contourLockVelocity(this.at, this.rail, SHIP.MAX_VELOCITY);
      if (!velocity) {
        throw new Error('The rail ends under the pilot');
      }
      this.at = { x: this.at.x + velocity.x, y: this.at.y + velocity.y };
      this.pose(velocity);
      await this.world.step(1);
    }
  }

  /** Take the neighbouring contour in reach. Returns the rail left. */
  async hop(): Promise<ContourLockState> {
    const from = this.rail;
    const next = [1, -1]
      .map((side) => ({ ...from, height: from.height + side * TERRAIN.CONTOUR_INTERVAL }))
      .find((rail) => canHopContour(this.at, from, rail));
    if (!next) {
      throw new Error('No contour within a hop');
    }
    this.rail = next;
    await this.ride(1);
    return from;
  }
}

/** What a bolt may end at beside a rock. */
type BoltTargetKind = 'spider' | 'silk' | 'beacon' | 'sac';

/** Where the silk sac on the -x side of the hive nearest the center stands. */
export function westernHiveSac(): Position {
  const [hive] = frontierSitesNear({ x: 0, y: 0 }, COOPERATIVE.initialOuterRadius).sort(
    (a, b) => gap(a.position, { x: 0, y: 0 }) - gap(b.position, { x: 0, y: 0 })
  );
  if (!hive) {
    throw new Error('The frontier holds no hive');
  }
  return sacPosition(hive.position, 1, hive.frontier === 'initial' ? 2 : 3);
}

/** Puts a spider, a bundle of silk, or a rock whose Survey Probe faces -x, at `at`. */
export function placeBoltTarget(
  world: TestWorld,
  kind: Exclude<BoltTargetKind, 'sac'>,
  at: Position
): void {
  const { engine } = world;
  if (kind === 'spider') {
    engine.spiderManager.spawnSpider(at);
  } else if (kind === 'silk') {
    engine.lootManager.spawnSilk(at, serverTick(engine), { x: 0, y: 0 });
  } else {
    engine.asteroidLifecycle.insert({
      ...rock('beaconed', 'metal', 40, at),
      probe: {
        id: 'probe-scene',
        ownerId: 'nobody',
        health: SURVEY_PROBE.MAX_HEALTH,
        maxHealth: SURVEY_PROBE.MAX_HEALTH,
        attachedAt: engine.getServerTime(),
        expiresAt: engine.getServerTime() + SURVEY_PROBE.LIFETIME_MS,
        angle: Math.PI,
        radialOffset: 40 + SURVEY_PROBE.RADIUS,
      },
    });
  }
}

/** The one target of `kind` in the scene as `client` draws it, with its hit circle. */
export function drawnBoltTarget(
  client: PredictingClient,
  kind: BoltTargetKind
): { at: Position; radius: number } | undefined {
  const { seen } = client;
  if (kind === 'spider') {
    const spider = seen?.spiderField?.spiders[0];
    return spider && { at: spider.position, radius: spiderHitRadius(spider.id) };
  }
  if (kind === 'silk') {
    const silk = seen?.loot?.find((drop) => drop.kind === 'silk');
    return silk && { at: silk.position, radius: silk.radius };
  }
  if (kind === 'beacon') {
    const host = client.roid('beaconed');
    return host?.probe
      ? { at: probePosition(host, host.probe), radius: SURVEY_PROBE.RADIUS }
      : undefined;
  }
  const hive = seen?.campaign?.hives[0];
  return hive && { at: sacPosition(hive.position, 1, hive.sacs.length), radius: SAC_RADIUS };
}

/** The newest frame `pilot`'s socket received. */
export function latestFrame(pilot: Pilot): AppliedFrame {
  const frame = pilot.frames.at(-1);
  if (!frame) {
    throw new Error(`${pilot.name} was sent no frame`);
  }
  return frame;
}

/**
 * Where a predicting client draws rocks against where the server put them: every frame its own
 * socket received gives the server's rocks at that frame's tick, and every frame it plays gives
 * the rocks it predicts at the tick it draws them at.
 */
export class PredictedAgainstServer {
  private readonly server = new Map<string, Map<number, Position>>();
  private readonly drawn = new Map<string, Map<number, Position>>();
  private heard: number;

  constructor(
    private readonly pilot: Pilot,
    private readonly client: PredictingClient,
    private readonly ids: readonly string[]
  ) {
    for (const id of ids) {
      this.server.set(id, new Map());
      this.drawn.set(id, new Map());
    }
    this.heard = pilot.frames.length;
  }

  /** Records the frames received and the rocks drawn since the last call. */
  record(): void {
    for (const frame of this.pilot.frames.slice(this.heard)) {
      for (const row of frame.state.asteroids) {
        this.server.get(row.id)?.set(frame.tick, { ...row.position });
      }
    }
    this.heard = this.pilot.frames.length;
    for (const id of this.ids) {
      const roid = this.client.roid(id);
      if (!(roid && this.client.predicts(roid))) {
        continue;
      }
      // A rock still running onto the prediction tick is drawn between two server ticks.
      const tick = this.client.drawnTick(roid);
      if (Number.isInteger(tick)) {
        this.drawn.get(id)?.set(tick, { ...roid.position });
      }
    }
  }

  /** The furthest the client drew rock `id` from the server's, over the ticks both recorded from `since`. */
  worst(id: string, since = 0): { worst: number; compared: number } {
    let worst = 0;
    let compared = 0;
    for (const [tick, pose] of this.drawn.get(id) ?? []) {
      const truth = this.server.get(id)?.get(tick);
      if (truth && tick >= since) {
        worst = Math.max(worst, gap(pose, truth));
        compared += 1;
      }
    }
    return { worst, compared };
  }
}

/**
 * A pilot's honest flight along x through a connection that loses some of its poses: one pose a
 * frame, `step` px past the last, reporting `velocity`. Each pose at an index in `lost` reaches
 * the server `holdFrames` frames late, and, as over TCP, every pose sent after it waits for it,
 * then they arrive together. Returns every motion epoch the pilot's frames showed while it flew.
 */
export async function flyThroughLostPoses(
  world: TestWorld,
  pilot: Pilot,
  flight: {
    readonly frames: number;
    readonly step: number;
    readonly velocity: number;
    readonly lost: ReadonlySet<number>;
    readonly holdFrames: number;
  }
): Promise<Set<number | undefined>> {
  const motion = actor(await pilot.frame(), pilot.id).playerMotion;
  const start = actor(latestFrame(pilot), pilot.id).position;
  const arrivals: number[] = [];
  for (let index = 0; index < flight.frames; index++) {
    const due = index + (flight.lost.has(index) ? flight.holdFrames : 0);
    arrivals.push(Math.max(due, arrivals.at(-1) ?? 0));
  }
  const epochs = new Set([motion?.epoch]);
  let sent = 0;
  for (let frame = 0; sent < flight.frames; frame++) {
    for (; sent < flight.frames && (arrivals[sent] ?? 0) <= frame; sent++) {
      pilot.send('update', {
        id: pilot.id,
        motionEpoch: motion?.epoch,
        motionSequence: (motion?.ack ?? 0) + sent + 1,
        position: { x: start.x + (sent + 1) * flight.step, y: start.y },
        velocity: { x: flight.velocity, y: 0 },
        angle: 0,
        thrusting: true,
      });
    }
    await world.step(1);
    epochs.add(actor(latestFrame(pilot), pilot.id).playerMotion?.epoch);
  }
  return epochs;
}

/** Frames a fired tow line needs to reach a rock just ahead, with room to spare. */
const TOW_LINE_FLIGHT_FRAMES = 90;

/**
 * Each Hauler picks the tow cable, faces +x (its nose) and fires the line at its rock, while the
 * pilots in `waiting` hold still.
 */
export async function latchAhead(
  world: TestWorld,
  clients: readonly PredictingClient[],
  waiting: readonly PredictingClient[] = []
): Promise<void> {
  const all = [...clients, ...waiting];
  for (const client of clients) {
    client.pilot.send('setHaulerUtility', { utilityId: 'tow_cable' });
    await client.pilot.settle();
  }
  await flyTogether(world, all, 2, () => hold);
  for (const client of clients) {
    client.pilot.send('useAbility');
    await client.pilot.settle();
  }
  await flyTogether(world, all, TOW_LINE_FLIGHT_FRAMES, () => hold);
}

/**
 * A point on a contour rail near `near` whose rail runs west (-x), staying within about 15° of
 * it through the first two and a half seconds of a sprint from rest, and the rail itself.
 */
export function westboundRail(near: Position): {
  at: Position;
  rail: ContourLockState;
} {
  const field = getTerrainField();
  for (let dx = -400; dx <= 400; dx += 40) {
    for (let dy = -400; dy <= 400; dy += 40) {
      const level =
        Math.round(sampleHeight(field, near.x + dx, near.y + dy) / TERRAIN.CONTOUR_INTERVAL) *
        TERRAIN.CONTOUR_INTERVAL;
      // Step down the slope onto the contour line itself.
      const at = { x: near.x + dx, y: near.y + dy };
      for (let step = 0; step < 8; step++) {
        const slope = sampleGradient(field, at.x, at.y);
        const steepness = slope.x * slope.x + slope.y * slope.y;
        if (steepness < 1e-16) {
          break;
        }
        const rise = level - sampleHeight(field, at.x, at.y);
        at.x += (slope.x * rise) / steepness;
        at.y += (slope.y * rise) / steepness;
      }
      if (!(contourLockDistance(at, { height: level, direction: 1 }) < 1)) {
        continue;
      }
      for (const direction of [1, -1] as const) {
        const rail = { height: level, direction };
        let cursor = { ...at };
        let speed = 0;
        let west = true;
        for (let frame = 0; frame < 150 && west; frame++) {
          const velocity = acceleratedContourVelocity(
            cursor,
            rail,
            SHIP.MAX_VELOCITY,
            speed,
            THRUST
          );
          speed = velocity ? Math.hypot(velocity.x, velocity.y) : 0;
          west = velocity !== null && -velocity.x > 0.96 * speed;
          cursor = velocity ? { x: cursor.x + velocity.x, y: cursor.y + velocity.y } : cursor;
        }
        if (west) {
          return { at, rail };
        }
      }
    }
  }
  throw new Error(`No westbound contour rail near ${near.x}, ${near.y}`);
}

/** How far the line between `pilot`'s hull and `cargoId` runs short of its rest length. */
export function slackOn(frame: AppliedFrame, pilotId: string, cargoId: string): number {
  const hull = actor(frame, pilotId);
  const cargo = rockIn(frame, cargoId).position;
  return (
    (hull.towCable?.restLength ?? 0) -
    Math.hypot(cargo.x - hull.position.x, cargo.y - hull.position.y)
  );
}

/** Where `rail` runs `distance` px on from `at`, walking it a pixel a step. */
export function alongRail(at: Position, rail: ContourLockState, distance: number): Position {
  let cursor = { ...at };
  for (let walked = 0; walked < distance; walked += 1) {
    const step = acceleratedContourVelocity(cursor, rail, 1, 1, 0);
    if (!step) {
      throw new Error('The rail ran out');
    }
    cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
  }
  return cursor;
}

/** A point `distance` px along `rail` from `at` and `aside` px off it, left of the way it is ridden. */
export function besideRail(
  at: Position,
  rail: ContourLockState,
  distance: number,
  aside: number
): Position {
  const on = alongRail(at, rail, distance);
  const next = alongRail(on, rail, 1);
  const step = gap(on, next);
  return {
    x: on.x + ((next.y - on.y) / step) * aside,
    y: on.y - ((next.x - on.x) / step) * aside,
  };
}

/** The same line ridden the other way. */
export function theOtherWay(rail: ContourLockState): ContourLockState {
  return { ...rail, direction: rail.direction === 1 ? -1 : 1 };
}

/** The nose heading, in radians, of a hull at `at` pointing the way `rail` is ridden there. */
export function headingAlong(at: Position, rail: ContourLockState): number {
  const next = alongRail(at, rail, 1);
  return Math.atan2(-(next.y - at.y), next.x - at.x);
}

/** How far an unladen hull sprints along `rail` from rest at `at` in `frames` frames. */
export function unladenSprint(at: Position, rail: ContourLockState, frames: number): number {
  let cursor = { ...at };
  let speed = 0;
  for (let frame = 0; frame < frames; frame++) {
    const velocity = acceleratedContourVelocity(cursor, rail, SHIP.MAX_VELOCITY, speed, THRUST);
    if (!velocity) {
      throw new Error('The rail ran out');
    }
    speed = Math.hypot(velocity.x, velocity.y);
    cursor = { x: cursor.x + velocity.x, y: cursor.y + velocity.y };
  }
  return Math.hypot(cursor.x - at.x, cursor.y - at.y);
}

/** Open field with a contour line running west, flown at the worst latency the game is tuned for. */
export const RIDE_SCENE = {
  seed: 43,
  near: { x: -5000, y: 3400 },
  /** 150 ms each way, in frames. */
  oneWayFrames: 9,
} as const;

/** A ride under way on a line running west, and a partner's page that watches it. */
export interface Ride {
  readonly world: TestWorld;
  readonly client: PredictingClient;
  readonly partner: PredictingClient;
  readonly rail: ContourLockState;
}

/**
 * A pilot who locked onto a line running west `frames` frames ago, with no rock near it, and a
 * partner parked beside it. A beat of the wave goes out with the lock and every second after.
 */
export async function riding(
  kit: ShipKitId,
  { frames = 45, partner = 'scout' }: { frames?: number; partner?: ShipKitId } = {}
): Promise<Ride> {
  ensureTerrain(RIDE_SCENE.seed);
  const { at, rail } = westboundRail(RIDE_SCENE.near);
  const world = await testWorld({
    seed: RIDE_SCENE.seed,
    scene: {
      pilots: [
        { name: 'Rider', kit, at },
        { name: 'Partner', kit: partner, at: { x: at.x - 500, y: at.y + 400 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const page = async (name: string) => {
    const pilot = world.pilot(name);
    return new PredictingClient(pilot, await pilot.frame(), RIDE_SCENE.oneWayFrames);
  };
  const ride = { world, client: await page('Rider'), partner: await page('Partner'), rail };
  const all = [ride.client, ride.partner];
  await flyTogether(world, all, 30, (each) => (each === ride.client ? face(Math.PI) : hold));
  const locked = ride.client.lockContour();
  if (locked.height !== rail.height || locked.direction !== rail.direction) {
    throw new Error('The rider caught another line');
  }
  await flyTogether(world, all, frames, (each) => (each === ride.client ? cruise(Math.PI) : hold));
  return ride;
}

/** How fast something goes, in px a frame. */
export const speedOf = ({ velocity }: { velocity: Position }): number =>
  Math.hypot(velocity.x, velocity.y);
