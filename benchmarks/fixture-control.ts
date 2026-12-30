import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';
import WebSocket from 'ws';
import type { createServerInstance } from '../server/createServer';
import { serverPerformanceMetrics } from '../server/performanceMetrics';
import { TOWN_HEARTH } from '../shared/furnaces';
import { resetShipMass } from '../shared/shipGrowth';
import { applyShipKitStats, hullRadiusForKit } from '../shared/shipKits';
import type { AsteroidData, Position } from '../shared-types';
import {
  captureRegionalManifest,
  parseRegionalStatus,
  validateRegionalManifest,
} from './regional-fixture';
import { captureServerProcessUsage, parseServerProcessUsage } from './server-process-usage';
import type { BenchmarkCompressionMode } from './websocket-compression';

const PILOT_TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/u;

function normalizeFixtureAsteroids(asteroids: AsteroidData[]) {
  const slots = new Map(asteroids.map((asteroid, index) => [asteroid.id, `asteroid-${index}`]));
  return asteroids.map(({ id, phenomenon, ...asteroid }) => ({
    ...asteroid,
    id: slots.get(id),
    ...(phenomenon
      ? {
          phenomenon: {
            ...phenomenon,
            ...('clusterId' in phenomenon
              ? { clusterId: slots.get(phenomenon.clusterId) ?? phenomenon.clusterId }
              : {}),
          },
        }
      : {}),
  }));
}

type FixtureRequest = {
  scenario: 'traversal' | 'combat' | 'dense-combat' | 'regional-combat';
  participants: string[];
};
function parseRequest(value: unknown): FixtureRequest {
  assert(
    value !== null && typeof value === 'object' && 'scenario' in value && 'participants' in value
  );
  assert(
    value.scenario === 'traversal' ||
      value.scenario === 'combat' ||
      value.scenario === 'dense-combat' ||
      value.scenario === 'regional-combat',
    'Unknown scenario'
  );
  assert(
    Array.isArray(value.participants) && value.participants.every((id) => typeof id === 'string')
  );
  assert(
    value.participants.length === (value.scenario === 'traversal' ? 1 : 5),
    'Wrong participant count'
  );
  assert(new Set(value.participants).size === value.participants.length, 'Duplicate participants');
  return { scenario: value.scenario, participants: value.participants };
}

export async function startFixtureControl(
  server: ReturnType<typeof createServerInstance>,
  path: string,
  seed: number,
  compression: BenchmarkCompressionMode = 'none'
) {
  let epoch = 0;
  const sockets = new Set<Socket>();
  const control = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setTimeout(10_000, () => socket.destroy());
    let data = '';
    let handled = false;
    socket.on('data', (chunk) => {
      if (handled) {
        return;
      }
      data += chunk.toString();
      if (data.length > 8192) {
        socket.destroy();
        return;
      }
      if (!data.includes('\n')) {
        return;
      }
      handled = true;
      try {
        const command: unknown = JSON.parse(data);
        if (
          command !== null &&
          typeof command === 'object' &&
          'operation' in command &&
          command.operation === 'readServerProcessUsage'
        ) {
          assert.deepEqual(Object.keys(command), ['operation']);
          const response = `${JSON.stringify(captureServerProcessUsage(compression))}\n`;
          assert(
            Buffer.byteLength(response, 'utf8') <= 512,
            'Server process usage exceeds IPC bound'
          );
          socket.end(response);
          return;
        }
        if (
          command !== null &&
          typeof command === 'object' &&
          'operation' in command &&
          (command.operation === 'readRegionalStatus' ||
            command.operation === 'readRegionalManifest')
        ) {
          assert.deepEqual(Object.keys(command), ['operation']);
          const result =
            command.operation === 'readRegionalStatus'
              ? server.gameEngine.asteroidField.status()
              : captureRegionalManifest(server.gameEngine, seed);
          const response = `${JSON.stringify(result)}\n`;
          assert(
            Buffer.byteLength(response, 'utf8') <= 1024 * 1024,
            'Regional evidence exceeds private IPC bound'
          );
          socket.end(response);
          return;
        }
        if (
          command !== null &&
          typeof command === 'object' &&
          'operation' in command &&
          command.operation === 'readSimulationClock'
        ) {
          assert.deepEqual(Object.keys(command), ['operation']);
          socket.end(`${JSON.stringify(server.gameEngine.getSimulationClock())}\n`);
          return;
        }
        if (
          command !== null &&
          typeof command === 'object' &&
          'operation' in command &&
          command.operation === 'finalizeMetrics'
        ) {
          assert.deepEqual(Object.keys(command), ['operation']);
          const finalized = serverPerformanceMetrics.exportWindow();
          socket.end(
            `${JSON.stringify({ ...finalized, closedWindows: serverPerformanceMetrics.read().closedWindows })}\n`
          );
          return;
        }
        const request = parseRequest(command);
        const engine = server.gameEngine;
        const joined = engine.getAllPlayers();
        const present = new Set(
          joined
            .filter((player) => player.ws?.readyState === WebSocket.OPEN)
            .map((player) => player.id)
        );
        assert(
          joined.every((player) => request.participants.includes(player.id)),
          'Unexpected joined participant'
        );
        const missing = request.participants.filter((id) => !present.has(id));
        if (missing.length > 0) {
          socket.end(`${JSON.stringify({ kind: 'pending', missing })}\n`);
          return;
        }
        const players = request.participants.map((id) => {
          const player = engine.getPlayer(id);
          assert(player);
          return player;
        });
        if (request.scenario === 'regional-combat') {
          assert(
            players.every(
              (player) =>
                player.health > 0 && !player.exploding && player.respawnTimer === undefined
            ),
            'Regional participant is not alive'
          );
          const manifest = captureRegionalManifest(engine, seed);
          const baselines = players.map((player) => {
            const motionEpoch = player.playerMotion?.epoch;
            assert(
              typeof motionEpoch === 'number' &&
                Number.isSafeInteger(motionEpoch) &&
                motionEpoch > 0,
              'Regional participant has no live motion epoch'
            );
            assert(player.ws);
            const sequence = server.wsCore.getBroadcaster().requestSnapshotKeyframe(player.ws);
            assert(sequence !== undefined, 'Regional participant has no snapshot negotiation');
            return { id: player.id, sequence, motionEpoch };
          });
          const clock = engine.getSimulationClock();
          const response = `${JSON.stringify({ manifest, hash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'), epoch: ++epoch, gameTime: clock.gameTime, baselines, participants: request.participants })}\n`;
          assert(
            Buffer.byteLength(response, 'utf8') <= 1024 * 1024,
            'Regional fixture exceeds private IPC bound'
          );
          socket.end(response);
          return;
        }
        // This synchronous callback runs between simulation ticks. No HTTP route or production hook.
        engine.prepareDiagnosticWorld(request.scenario === 'traversal' ? 'traversal' : 'combat');
        const actors = [...players];
        for (const [index, actor] of actors.entries()) {
          resetShipMass(actor);
          applyShipKitStats(actor, actor.kitId);
          // Network-facing updatePlayer deliberately ignores these authority-owned fields.

          actor.healthRegenTimer = 0;
          delete actor.respawnTimer;
          delete actor.explodeTime;
          delete actor.deathCause;
          actor.harpoonTargetId = null;
          delete actor.harpoonLatchPos;
          const angle = (index * Math.PI * 2) / actors.length;
          const position = { x: Math.cos(angle) * 100, y: Math.sin(angle) * 100 };
          assert(
            engine.playerMotion.placeActorForTesting(actor.id, position, engine.getServerTime()),
            'Fixture motion session absent'
          );
          engine.updatePlayer(actor.id, {
            position,
            velocity: { x: 0, y: 0 },
            angle,
            health: actor.maxHealth,
            exploding: false,
            cargo: 0,
            purchases: [],
            score: 0,
            abilityCooldownFrames: 0,
            abilityRechargeFrames: 0,
            abilityActiveFrames: 0,
          });
        }
        if (request.scenario === 'combat') {
          const positions = [
            { x: -175, y: 0 },
            { x: 175, y: 0 },
            { x: 0, y: -250 },
            { x: 0, y: 250 },
          ];
          for (const [index, position] of positions.entries()) {
            const asteroid = engine.asteroidManager.getAllAsteroids()[index];
            assert(asteroid);
            engine.asteroidLifecycle.update(asteroid.id, { position, size: 30 });
          }
        }
        if (request.scenario === 'dense-combat') {
          const groups = new Map<string, AsteroidData[]>();
          for (const rock of engine.asteroidManager.getAllAsteroids()) {
            const key =
              rock.phenomenon?.kind === 'reflective' ? rock.phenomenon.clusterId : rock.id;
            const group = groups.get(key);
            if (group) {
              group.push(rock);
            } else {
              groups.set(key, [rock]);
            }
          }
          const cells = Array.from({ length: 14 * 8 }, (_, index) => ({
            x: ((index % 14) - 6.5) * 110,
            y: (Math.floor(index / 14) - 3.5) * 110,
          })).sort((left, right) => Math.hypot(left.x, left.y) - Math.hypot(right.x, right.y));
          const occupied: Array<{ position: Position; radius: number }> = [];
          // Translate reflective pockets as groups; preserve every rock's relative pose.
          for (const group of [...groups.values()].sort(
            (left, right) => right.length - left.length
          )) {
            const center = {
              x: group.reduce((sum, rock) => sum + rock.position.x, 0) / group.length,
              y: group.reduce((sum, rock) => sum + rock.position.y, 0) / group.length,
            };
            const radius = Math.max(
              ...group.map(
                (rock) =>
                  Math.hypot(rock.position.x - center.x, rock.position.y - center.y) + rock.size
              )
            );
            const slot = cells.find(
              (cell) =>
                occupied.every(
                  (other) =>
                    Math.hypot(cell.x - other.position.x, cell.y - other.position.y) >
                    radius + other.radius + 8
                ) &&
                group.every((rock) => {
                  const x = cell.x + rock.position.x - center.x;
                  const y = cell.y + rock.position.y - center.y;
                  return (
                    Math.hypot(x - TOWN_HEARTH.position.x, y - TOWN_HEARTH.position.y) >
                      TOWN_HEARTH.radius + rock.size + 20 &&
                    actors.every(
                      (actor) =>
                        Math.hypot(x - actor.position.x, y - actor.position.y) >
                        hullRadiusForKit(actor.kitId) + rock.size + 20
                    )
                  );
                })
            );
            assert(slot, 'Dense combat layout cannot place every asteroid safely');
            occupied.push({ position: slot, radius });
            for (const rock of group) {
              engine.asteroidLifecycle.update(rock.id, {
                position: {
                  x: slot.x + rock.position.x - center.x,
                  y: slot.y + rock.position.y - center.y,
                },
                velocity: { x: 0, y: 0 },
              });
            }
          }
        }
        for (const [index, actor] of actors.entries()) {
          for (const other of actors.slice(index + 1)) {
            assert(
              Math.hypot(actor.position.x - other.position.x, actor.position.y - other.position.y) >
                hullRadiusForKit(actor.kitId) + hullRadiusForKit(other.kitId) + 20,
              'Fixture hulls overlap'
            );
          }
        }
        for (const [index, asteroid] of engine.asteroidManager.getAllAsteroids().entries()) {
          const clearsHulls = () =>
            actors.every(
              (actor) =>
                Math.hypot(
                  actor.position.x - asteroid.position.x,
                  actor.position.y - asteroid.position.y
                ) >
                hullRadiusForKit(actor.kitId) + asteroid.size + 20
            );
          if (!clearsHulls()) {
            assert(request.scenario !== 'dense-combat', 'Dense combat asteroid overlaps a hull');
            const angle = index * 2.399963229728653;
            engine.asteroidLifecycle.update(asteroid.id, {
              position: { x: Math.cos(angle) * 900, y: Math.sin(angle) * 900 },
            });
          }
          assert(clearsHulls(), 'Fixture asteroid overlaps a hull');
        }
        const state = engine.snapshots.wholeWorld();
        const counts = {
          players: players.length,
          asteroids: engine.asteroidManager.getAsteroidCount(),
          pickups: engine.satellitePickupManager.getCount(),
        };
        if (request.scenario !== 'traversal') {
          assert.deepEqual(counts, {
            players: 5,
            asteroids: 80,
            pickups: 6,
          });
        }
        const baselines = players.map((player) => {
          assert(player.ws, 'Participant has no transport');
          const motionEpoch = player.playerMotion?.epoch;
          assert(
            typeof motionEpoch === 'number' && Number.isSafeInteger(motionEpoch) && motionEpoch > 0,
            'Participant has no authoritative fixture motion epoch'
          );
          const sequence = server.wsCore.getBroadcaster().requestSnapshotKeyframe(player.ws);
          assert(sequence !== undefined, 'Participant has no snapshot negotiation');
          return { id: player.id, sequence, motionEpoch };
        });
        const manifest = {
          version: 1,
          seed,
          scenario: request.scenario,
          ...(request.scenario === 'dense-combat'
            ? {
                layout: {
                  kind: 'compact-grid',
                  spacing: 110,
                  columns: 14,
                  rows: 8,
                  initialTranslation: 'stationary',
                },
              }
            : {}),
          counts,
          placements: actors.map((actor, index) => ({
            slot: index,
            type: actor.type,
            position: actor.position,
            angle: actor.angle,
            kitId: actor.kitId,
            mass: actor.mass,
            health: actor.health,
          })),
          asteroids: normalizeFixtureAsteroids(engine.asteroidManager.getAllAsteroids()),
          pickups: engine.satellitePickupManager
            .getAllPickups()
            .map(({ id: _id, ...pickup }) => pickup),
          playerProjectiles: engine.laserCombat.projectiles(),
        };
        const hash = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
        socket.end(
          `${JSON.stringify({ manifest, hash, epoch: ++epoch, gameTime: state.gameTime, baselines, participants: request.participants })}\n`
        );
      } catch (error) {
        socket.end(`${JSON.stringify({ error: String(error) })}\n`);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    control.once('error', reject);
    control.listen(path, resolve);
  });
  await chmod(path, 0o600);
  return async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve, reject) =>
      control.close((error) => (error ? reject(error) : resolve()))
    );
  };
}

async function requestControl(
  path: string,
  request: object,
  captureResponse?: (response: string) => void
): Promise<unknown> {
  const socket = createConnection(path);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      let data = '';
      socket.setTimeout(10_000, () => {
        captureResponse?.(data);
        reject(new Error('Fixture control timed out'));
      });
      socket.on('error', (error) => {
        captureResponse?.(data);
        reject(error);
      });
      socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`));
      socket.on('data', (chunk) => {
        data += chunk.toString();
        if (data.length > 1024 * 1024) {
          captureResponse?.(data);
          reject(new Error('Fixture response too large'));
        }
      });
      socket.on('end', () => {
        captureResponse?.(data);
        try {
          const value: unknown = JSON.parse(data);
          assert(value !== null && typeof value === 'object');
          assert(!('error' in value), 'error' in value ? String(value.error) : 'Fixture error');
          resolve(value);
        } catch (error) {
          reject(error);
        }
      });
    });
  } finally {
    socket.destroy();
  }
}

export async function finalizeServerWindow(path: string) {
  const value = await requestControl(path, { operation: 'finalizeMetrics' });
  assert(value !== null && typeof value === 'object' && 'window' in value);
  const window = value.window;
  assert(
    window &&
      typeof window === 'object' &&
      'id' in window &&
      typeof window.id === 'string' &&
      'finalized' in window &&
      window.finalized === true &&
      'startedAt' in window &&
      typeof window.startedAt === 'string' &&
      'endedAt' in window &&
      typeof window.endedAt === 'string'
  );
  return { summary: value, id: window.id, startedAt: window.startedAt, endedAt: window.endedAt };
}

export async function readServerProcessUsage(path: string) {
  return parseServerProcessUsage(
    await requestControl(path, { operation: 'readServerProcessUsage' })
  );
}

export class SimulationClockProbeError extends Error {
  constructor(
    readonly response: {
      text: string;
      characters: number;
      truncated: boolean;
      parsedType: string;
    } | null,
    options: ErrorOptions
  ) {
    super(`Simulation clock probe failed: ${String(options.cause).slice(0, 2048)}`, options);
    this.name = 'SimulationClockProbeError';
  }
}

export async function readSimulationClock(path: string) {
  let response: SimulationClockProbeError['response'] = null;
  try {
    const value = await requestControl(path, { operation: 'readSimulationClock' }, (text) => {
      const retainedText = text.slice(0, 2048);
      let parsedType = text.length > retainedText.length ? 'unparsed-truncated' : 'invalid-json';
      try {
        const parsed: unknown = JSON.parse(retainedText);
        parsedType = parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
      } catch {
        // The retained prefix remains available when JSON is malformed or truncated.
      }
      response = {
        text: retainedText,
        characters: text.length,
        truncated: text.length > retainedText.length,
        parsedType,
      };
    });
    assert(value !== null && typeof value === 'object');
    assert(
      'gameTime' in value &&
        typeof value.gameTime === 'number' &&
        Number.isSafeInteger(value.gameTime) &&
        value.gameTime >= 0 &&
        'serverTime' in value &&
        typeof value.serverTime === 'number' &&
        Number.isFinite(value.serverTime) &&
        value.serverTime >= 0,
      'Invalid simulation clock'
    );
    return { gameTime: value.gameTime, serverTime: value.serverTime };
  } catch (error) {
    throw new SimulationClockProbeError(response, { cause: error });
  }
}

export async function readRegionalStatus(path: string) {
  return parseRegionalStatus(await requestControl(path, { operation: 'readRegionalStatus' }));
}

export async function readRegionalManifest(path: string) {
  const manifest = await requestControl(path, { operation: 'readRegionalManifest' });
  validateRegionalManifest(manifest);
  return { manifest, hash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex') };
}

export async function prepareFixture(path: string, request: FixtureRequest) {
  const value = await requestControl(path, request);
  assert(value !== null && typeof value === 'object');
  if ('kind' in value && value.kind === 'pending') {
    assert('missing' in value && Array.isArray(value.missing) && value.missing.length > 0);
    const missing = value.missing.map((id: unknown) => {
      assert(
        typeof id === 'string' && request.participants.includes(id),
        'Unknown pending participant'
      );
      return id;
    });
    assert(new Set(missing).size === missing.length, 'Duplicate pending participant');
    return { kind: 'pending' as const, missing };
  }
  assert(
    'hash' in value && typeof value.hash === 'string' && PILOT_TOKEN_HASH_PATTERN.test(value.hash)
  );
  assert('epoch' in value && typeof value.epoch === 'number');
  assert('gameTime' in value && typeof value.gameTime === 'number');
  assert('manifest' in value && 'baselines' in value && Array.isArray(value.baselines));
  if (request.scenario === 'regional-combat') {
    validateRegionalManifest(value.manifest);
  }
  const baselines = value.baselines.map((entry: unknown) => {
    assert(
      entry !== null &&
        typeof entry === 'object' &&
        'id' in entry &&
        typeof entry.id === 'string' &&
        'sequence' in entry &&
        typeof entry.sequence === 'number' &&
        Number.isSafeInteger(entry.sequence) &&
        entry.sequence > 0 &&
        'motionEpoch' in entry &&
        typeof entry.motionEpoch === 'number' &&
        Number.isSafeInteger(entry.motionEpoch) &&
        entry.motionEpoch > 0
    );
    return { id: entry.id, sequence: entry.sequence, motionEpoch: entry.motionEpoch };
  });
  assert.deepEqual(
    baselines.map((entry) => entry.id).sort(),
    [...request.participants].sort((a, b) => a.localeCompare(b)),
    'Fixture baseline recipients differ'
  );
  assert.equal(
    createHash('sha256').update(JSON.stringify(value.manifest)).digest('hex'),
    value.hash,
    'Fixture hash mismatch'
  );
  return {
    kind: 'prepared' as const,
    manifest: value.manifest,
    hash: value.hash,
    epoch: value.epoch,
    gameTime: value.gameTime,
    baselines,
  };
}
