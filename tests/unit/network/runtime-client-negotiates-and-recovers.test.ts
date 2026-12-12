import { strict as assert } from 'node:assert';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { observesPreparedFixture } from '../../../benchmarks/fixture-readiness';
import { MessageHandler } from '../../../server/communication/MessageHandler';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { calculateHealthRegenPerFrame } from '../../../shared/constants/health';
import { PILOT_HOLDER_MEMORY_MS } from '../../../shared/pilotResume';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { SHIP_ABILITY } from '../../../shared/shipKits';
import { captureSnapshot, SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { TERRAIN } from '../../../shared/terrainConfig';
import type { AsteroidData, ContourBridge, RolyPolyState } from '../../../shared-types';
import { Sound, setSound } from '../../../src/audio/Sound';
import { bindGameAudio, resetGameAudio } from '../../../src/audio/spatialAudio';
import { clientPerformance } from '../../../src/diagnostics/performanceMetrics';
import { LootField } from '../../../src/entities/loot/LootField';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import type { Player } from '../../../src/entities/player/Player';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { advanceRemotePlayerShips } from '../../../src/entities/player/remoteLasers';
import { Roid } from '../../../src/entities/roid/Roid';
import { SatellitePickupManager } from '../../../src/entities/satellitePickup/SatellitePickupManager';
import { publishHarpoonField } from '../../../src/entities/ship/harpoonField';
import { resetHapticsForTests, setHaptics } from '../../../src/fx/haptics';
import { resetControlSources } from '../../../src/input/controlSources';
import { keyDown, keyUp } from '../../../src/input/keybindings';
import { handleCanvasPointerDown, resetDesktopMouse } from '../../../src/input/mouse';
import { setTouchHeading } from '../../../src/input/touchControls';
import {
  applyAsteroidRow,
  bindAsteroidFieldApply,
  unbindAsteroidFieldApply,
} from '../../../src/network/services/asteroidFieldSync';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import {
  readStoredResumeProvenance,
  readStoredResumeToken,
} from '../../../src/network/services/resumeCredential';
import { cooperativeActive, getWorldCampaign } from '../../../src/network/worldCampaign';
import {
  getWorldExploration,
  isAtlasSyncing,
  worldFurnaces,
} from '../../../src/network/worldExploration';
import { getContourBridges } from '../../../src/physics/terrain/contourBridgeSession';
import { getRolyPolys } from '../../../src/physics/terrain/rolyPolySession';
import { scanCameraZoom } from '../../../src/rendering/canvas';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { clearSurgeRings, drawSurgeRings } from '../../../src/rendering/surgeRingRenderer';
import { sendCrewAction } from '../../../src/runtime/crewRescue';
import { setSelectedShipKitId } from '../../../src/runtime/shipSelection';
import {
  mountNetworkStatus,
  PILOT_REPLACED_BANNER_TEXT,
  RECONNECTING_BANNER_TEXT,
  RESUME_REFUSED_BANNER_TEXT,
  RESUME_RETRYING_BANNER_TEXT,
  readNetworkStatus,
  subscribeNetworkStatus,
} from '../../../src/ui/networkStatus';
import { logger } from '../../../src/utils/Logger';
import { LiveSnapshotFixture as SnapshotEncoder } from '../../support/liveSnapshotFixture';
import { RecordingSocket } from '../../support/recordingSocket';
import { emptySnapshotFixture, snapshotFixture } from './snapshotFixture';

/** The public id the server assigns the pilot in these exchanges. */
const ACCEPTED_PILOT_ID = 'pilot-accepted';

const LASER_SOUND_PATH_PATTERN = /sounds\/laser\.m4a$/u;
const LOOT_PICKUP_SOUND_PATH_PATTERN = /sounds\/loot-pickup\.m4a$/u;
const SURVEY_SCAN_SOUND_PATH_PATTERN = /survey-scan\.m4a$/u;
const ORBITAL_PICKUP_SOUND_PATH_PATTERN = /orbital-pickup\.m4a$/u;
const HIT_SOUND_PATH_PATTERN = /sounds\/hit\.m4a$/u;
const BOOST_IGNITE_SOUND_PATH_PATTERN = /sounds\/boost-ignite\.m4a$/u;
const CONNECTION_LOST_SOUND_PATH_PATTERN = /sounds\/connection-lost\.m4a$/u;
const CLIENT_RELEASE_ID_PATTERN = /^(dev|[a-f0-9]{40})$/u;
const RESUME_TOKEN_PATTERN = /^[0-9a-f]{64}$/u;
const PAGE_SESSION_PATTERN = /^[0-9a-f]{32}$/u;
const JOIN_ACK_ORDER_ERROR_PATTERN = /before.*join ack/u;

type TransportMessage = {
  type: string;
  id?: string;
  data?: {
    snapshotVersion?: number;
    asteroidInteractions?: number;
    resumeToken?: string;
    [key: string]: unknown;
  };
};

class Transport {
  static OPEN = 1;
  static CONNECTING = 0;
  static latest: Transport;
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  sent: TransportMessage[] = [];
  constructor(public url: string) {
    Transport.latest = this;
  }
  send(text: string) {
    const message: TransportMessage = JSON.parse(text);
    this.sent.push(message);
  }
  close = vi.fn(() => {
    this.readyState = 3;
    this.onclose?.();
  });
  receive(type: string, data: unknown) {
    this.receiveRaw(JSON.stringify({ type, data, timestamp: 1 }));
  }
  receiveRaw(text: string) {
    this.onmessage?.({ data: text });
  }
}

/**
 * A new page load as far as replaced-pilot reporting goes: the manager is a
 * singleton, and earlier tests in this file flew pilots on it.
 */
function forgetFlownPilot(manager: ConnectionManager): void {
  Reflect.set(manager, 'flownPilotId', undefined);
  Reflect.set(manager, 'flownPilotSaved', false);
  Reflect.set(manager, 'pilotReplaced', false);
}

beforeAll(() => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
});

describe('actual ConnectionManager WebSocket message path', () => {
  let manager: ConnectionManager;
  beforeEach(() => {
    vi.stubGlobal('WebSocket', Transport);
    manager = ConnectionManager.getInstance();
    manager.disconnect();
  });
  afterEach(() => {
    manager.disconnect();
    unbindAsteroidFieldApply();
    vi.restoreAllMocks();
    setSelectedShipKitId('scout');
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetControlSources();
  });
  async function connect() {
    const connecting = manager.connect();
    Transport.latest.onopen?.();
    await connecting;
    manager.setLocalPlayerName('Runtime pilot');
    manager.initializeAsteroidSync(true);
    return Transport.latest;
  }
  function acknowledge(ws: Transport, resumeToken = 'a'.repeat(64), id = ACCEPTED_PILOT_ID) {
    ws.receive('joined', {
      id,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken,
    });
  }

  /**
   * An older server answers a key it does not know with `sessionExpired`,
   * only in reply to a keyed join, so one is made pending first. A current
   * server never sends it.
   */
  function expireResume(ws: Transport) {
    manager.initializeAsteroidSync(true);
    ws.receive('sessionExpired', {});
  }

  /** One simulation frame: the clock advances and remotes are drawn at its interpolation tick. */
  function stepFrame(players = manager.getAllPlayers()) {
    manager.netClock.advanceFrame();
    advanceRemotePlayerShips(players, manager.netClock.interpolationTick());
  }

  test('decoded human and bot snapshots are drawn between packets 100 ms behind and removal discards their timeline', async () => {
    const ws = await connect();
    acknowledge(ws);
    const state = captureSnapshot(snapshotFixture());
    state.entities = state.entities.slice(0, 2);
    const human = state.entities[0];
    const bot = state.entities[1];
    assert.ok(human && bot);
    human.playerMotion = { epoch: 1, ack: 0, mode: 'free' };
    bot.botRole = 'worker';
    state.gameTime = 100;
    for (const row of state.entities) {
      row.position = { x: 100, y: 200 };
      row.velocity = { x: 1, y: 0 };
    }
    ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
    const players = manager.getAllPlayers();
    expect(players).toHaveLength(2);
    // The first pose is shown at once; the drawn timeline starts six ticks behind it.
    expect(players.map((player) => player.ship.position.x)).toEqual([100, 100]);
    expect(manager.netClock.interpolationTick()).toBe(94);
    for (let tick = 0; tick < 6; tick++) {
      stepFrame(players);
      expect(players.map((player) => player.ship.position.x)).toEqual([100, 100]);
    }
    const moving = structuredClone(state);
    moving.gameTime = 106;
    for (const row of moving.entities) {
      row.position.x = 106;
    }
    ws.receive('snapshot', new SnapshotEncoder(moving).encode(2, { sequence: 1, state }));
    expect(manager.getAllPlayers()).toBe(players);
    for (let tick = 1; tick <= 6; tick++) {
      stepFrame(players);
      for (const player of players) {
        expect(player.ship.position.x).toBeCloseTo(100 + tick, 10);
      }
    }
    const stopped = structuredClone(moving);
    stopped.gameTime = 112;
    for (const row of stopped.entities) {
      row.velocity.x = 0;
    }
    ws.receive('snapshot', new SnapshotEncoder(stopped).encode(3, { sequence: 2, state: moving }));
    for (let tick = 0; tick < 12; tick++) {
      stepFrame(players);
    }
    expect(players.map((player) => player.ship.position.x)).toEqual([106, 106]);
    const gone = structuredClone(stopped);
    gone.gameTime = 114;
    gone.entities = [];
    ws.receive('snapshot', new SnapshotEncoder(gone).encode(4, { sequence: 3, state: stopped }));
    expect(manager.getAllPlayers()).toEqual([]);
    const back = structuredClone(state);
    back.gameTime = 116;
    // A returning pilot holding still starts a fresh timeline at its pose
    // rather than sweeping in from where the removed one was last drawn.
    for (const row of back.entities) {
      row.velocity.x = 0;
    }
    ws.receive('snapshot', new SnapshotEncoder(back).encode(5, { sequence: 4, state: gone }));
    const returned = manager.getAllPlayers();
    expect(returned[0]).not.toBe(players[0]);
    expect(returned.map((player) => player.ship.position.x)).toEqual([100, 100]);
    stepFrame(returned);
    expect(returned.map((player) => player.ship.position.x)).toEqual([100, 100]);
  });

  test('transport close freezes retained remotes and rejoin adopts fresh poses without old correction', async () => {
    let ws = await connect();
    acknowledge(ws);
    const state = captureSnapshot(snapshotFixture());
    state.entities = state.entities.slice(0, 1);
    state.gameTime = 100;
    const row = state.entities[0];
    assert.ok(row);
    row.position = { x: 100, y: 200 };
    row.velocity = { x: 1, y: 0 };
    ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
    const remote = manager.getAllPlayers()[0];
    assert.ok(remote);
    for (let tick = 0; tick < 8; tick++) {
      stepFrame([remote]);
    }
    // Two ticks past its only sample, the hull coasts on that sample's velocity.
    expect(remote.ship.position.x).toBe(102);
    ws.close();
    stepFrame();
    stepFrame();
    expect(remote.ship.position.x).toBe(102);
    ws = await connect();
    acknowledge(ws);
    row.position.x = 95;
    state.gameTime = 400;
    ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
    expect(manager.getAllPlayers()[0]).toBe(remote);
    expect(remote.ship.position.x).toBe(95);
    stepFrame();
    expect(remote.ship.position.x).toBe(95);
  });

  test('ability events preserve active effect timers and complete snapshots clear absent timers', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 900, y: 700 },
      kitId: 'scout',
      combatNetwork: manager.combatNetwork,
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    const active = captureSnapshot(snapshotFixture());
    const local = active.entities[0];
    assert.ok(local);
    Object.assign(local, {
      id: ACCEPTED_PILOT_ID,
      name: player.name,
      kitId: 'scout',
      weaponChargeFrames: 60,
      navigationAssistFrames: 1200,
      contourDraftFrames: 120,
    });
    const remote = { ...structuredClone(local), id: 'effect-crew', name: 'Effect crew' };
    active.entities = [local, remote];
    ws.receive('snapshot', new SnapshotEncoder(active).encode(1));
    const crew = manager.getAllPlayers().find((pilot) => pilot.id === remote.id);
    assert.ok(crew);
    const timers = (pilot: Player) => [
      pilot.ship.weaponChargeFrames,
      pilot.ship.navigationAssistFrames,
      pilot.ship.contourDraftFrames,
    ];
    for (const pilot of [player, crew]) {
      expect(timers(pilot)).toEqual([60, 1200, 120]);
      ws.receive('abilityUsed', {
        id: pilot.id,
        kitId: 'scout',
        abilityActiveFrames: 0,
        harpoonTargetId: null,
      });
      expect(timers(pilot)).toEqual([60, 1200, 120]);
    }
    const cleared = structuredClone(active);
    for (const row of cleared.entities) {
      row.weaponChargeFrames = 0;
      row.navigationAssistFrames = 0;
      row.contourDraftFrames = 0;
    }
    ws.receive('snapshot', new SnapshotEncoder(cleared).encode(2, { sequence: 1, state: active }));
    expect(timers(player)).toEqual([0, 0, 0]);
    expect(timers(crew)).toEqual([0, 0, 0]);
    ws.receive('snapshot', new SnapshotEncoder(active).encode(3));
    const absent = structuredClone(active);
    for (const row of absent.entities) {
      delete row.weaponChargeFrames;
      delete row.navigationAssistFrames;
      delete row.contourDraftFrames;
    }
    ws.receive('snapshot', new SnapshotEncoder(absent).encode(4, { sequence: 3, state: active }));
    expect(timers(player)).toEqual([0, 0, 0]);
    expect(timers(crew)).toEqual([0, 0, 0]);
  });

  test.each(['disconnect', 'sessionExpired'] as const)(
    'encoded wildlife and bridge snapshots update, remove and clear across %s',
    async (lifetime) => {
      let ws = await connect();
      acknowledge(ws);
      const animal: RolyPolyState = {
        id: 'animal-one',
        position: { x: 50, y: 50 },
        velocity: { x: 0.15, y: 0 },
        phase: 'walking',
      };
      const bridge: ContourBridge = {
        id: 'bridge-one',
        ownerId: 'crew-one',
        from: { x: 10, y: 20 },
        to: { x: 40, y: 50 },
        source: { height: 0, direction: 1 },
        target: { height: TERRAIN.CONTOUR_INTERVAL, direction: 1 },
        charged: true,
        framesLeft: 180,
      };
      const initial = captureSnapshot(snapshotFixture());
      initial.rolyPolys = [animal];
      initial.contourBridges = [bridge];
      ws.receive('snapshot', new SnapshotEncoder(initial).encode(1));
      expect(getRolyPolys()).toEqual([animal]);
      expect(getContourBridges()).toEqual([bridge]);
      const updated = structuredClone(initial);
      updated.rolyPolys = [{ ...animal, phase: 'curled', position: { x: 75, y: 50 } }];
      updated.contourBridges = [{ ...bridge, charged: false, framesLeft: 90 }];
      ws.receive(
        'snapshot',
        new SnapshotEncoder(updated).encode(2, { sequence: 1, state: initial })
      );
      expect(getRolyPolys()).toEqual(updated.rolyPolys);
      expect(getContourBridges()).toEqual(updated.contourBridges);
      const removed = structuredClone(updated);
      delete removed.rolyPolys;
      delete removed.contourBridges;
      ws.receive(
        'snapshot',
        new SnapshotEncoder(removed).encode(3, { sequence: 2, state: updated })
      );
      expect(getRolyPolys()).toEqual([]);
      expect(getContourBridges()).toEqual([]);
      ws.receive('snapshot', new SnapshotEncoder(initial).encode(4));
      expect(getRolyPolys()).toHaveLength(1);
      expect(getContourBridges()).toHaveLength(1);
      if (lifetime === 'disconnect') {
        manager.disconnect();
      } else {
        expireResume(ws);
      }
      expect(getRolyPolys()).toEqual([]);
      expect(getContourBridges()).toEqual([]);
      if (lifetime === 'disconnect') {
        ws = await connect();
      }
      acknowledge(ws);
      const fresh = captureSnapshot(snapshotFixture());
      fresh.rolyPolys = [{ ...animal, id: 'animal-new' }];
      fresh.contourBridges = [{ ...bridge, id: 'bridge-new' }];
      ws.receive('snapshot', new SnapshotEncoder(fresh).encode(1));
      expect(getRolyPolys()).toEqual(fresh.rolyPolys);
      expect(getContourBridges()).toEqual(fresh.contourBridges);
    }
  );

  test.each(['disconnect', 'sessionExpired'] as const)(
    'encoded campaign and crew state reconciles supplies, clears and a fresh session after %s',
    async (lifetime) => {
      const player = createPlayer({
        name: 'Runtime pilot',
        position: { x: 0, y: 0 },
        type: 'local',
        kitId: 'hauler',
      });
      vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
      vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
      const belt = new Map<string, Roid>();
      const create = (row: AsteroidData) => {
        const rock = new Roid(row);
        belt.set(row.id, rock);
      };
      bindAsteroidFieldApply({
        readBelt: () => [...belt.values()],
        onCreated: create,
        onUpdated: (id, row) => {
          const rock = belt.get(id);
          if (rock) {
            applyAsteroidRow(rock, row);
          }
        },
        onDestroyed: (event) => belt.delete(event.asteroidId),
        onReconciled: (id) => belt.delete(id),
      });
      let ws = await connect();
      acknowledge(ws);
      const initial = captureSnapshot(snapshotFixture());
      const local = initial.entities[0];
      const rock = initial.asteroids[0];
      assert.ok(local && rock);
      Object.assign(local, {
        id: ACCEPTED_PILOT_ID,
        name: player.name,
        kitId: 'hauler',
        health: 0,
        downedUntil: 30_000,
        rescue: { targetId: 'rescue-crew', completesAt: 3_000 },
      });
      const remote = { ...structuredClone(local), id: 'rescue-crew', name: 'Rescue crew' };
      initial.entities = [local, remote];
      rock.supply = { sourceId: 'town-square', value: 1_000 };
      initial.asteroids = [rock];
      initial.cooperativeActive = true;
      initial.campaign = {
        supplies: [{ id: 'town-square', value: 2_000 }],
        hives: [],
        cleared: ['frontier:2,0'],
        commissioned: ['frontier:2,0'],
        hazard: { phase: 'warning', kind: 'swarm', startsAt: 100_000, endsAt: 180_000 },
        meteors: [{ id: 'meteor-old', position: { x: 40, y: 50 } }],
      };
      ws.receive('snapshot', new SnapshotEncoder(initial).encode(1));
      const crew = manager.getAllPlayers().find((pilot) => pilot.id === remote.id);
      assert.ok(crew);
      expect(cooperativeActive()).toBe(true);
      expect(getWorldCampaign()).toEqual(initial.campaign);
      expect(worldFurnaces.isLit('frontier:2,0')).toBe(true);
      for (const pilot of [player, crew]) {
        expect(pilot.ship).toMatchObject({
          health: 0,
          downedUntil: 30_000,
          rescue: local.rescue,
          exploding: false,
        });
      }
      const physicalShipment = belt.get(rock.id);
      assert.ok(physicalShipment);
      expect(physicalShipment.supply).toEqual({ sourceId: 'town-square', value: 1_000 });
      const updated = structuredClone(initial);
      assert.ok(updated.campaign && updated.asteroids[0]);
      updated.campaign.supplies = [{ id: 'town-square', value: 2_500 }];
      updated.campaign.commissioned = [];
      updated.campaign.meteors = [];
      delete updated.asteroids[0].supply;
      for (const row of updated.entities) {
        row.health = 49;
        row.downedUntil = null;
        row.rescue = null;
      }
      ws.receive(
        'snapshot',
        new SnapshotEncoder(updated).encode(2, { sequence: 1, state: initial })
      );
      expect(getWorldCampaign()).toEqual(updated.campaign);
      expect(worldFurnaces.isLit('frontier:2,0')).toBe(false);
      expect(belt.get(rock.id)).toBe(physicalShipment);
      expect(physicalShipment.supply).toBeUndefined();
      for (const pilot of [player, crew]) {
        expect(pilot.ship).toMatchObject({
          health: 49,
          downedUntil: null,
          rescue: null,
        });
      }
      const cleared = structuredClone(updated);
      delete cleared.cooperativeActive;
      delete cleared.campaign;
      cleared.asteroids = [];
      ws.receive(
        'snapshot',
        new SnapshotEncoder(cleared).encode(3, { sequence: 2, state: updated })
      );
      expect(cooperativeActive()).toBe(false);
      expect(getWorldCampaign()).toBeUndefined();
      expect(belt.size).toBe(0);
      ws.receive('snapshot', new SnapshotEncoder(initial).encode(4));
      expect(worldFurnaces.isLit('frontier:2,0')).toBe(true);
      if (lifetime === 'disconnect') {
        manager.disconnect();
      } else {
        expireResume(ws);
      }
      expect(cooperativeActive()).toBe(false);
      expect(getWorldCampaign()).toBeUndefined();
      expect(worldFurnaces.isLit('frontier:2,0')).toBe(false);
      if (lifetime === 'disconnect') {
        ws = await connect();
      }
      acknowledge(ws);
      const fresh = structuredClone(updated);
      const freshLocal = fresh.entities[0];
      assert.ok(freshLocal && fresh.campaign);
      freshLocal.id = ACCEPTED_PILOT_ID;
      fresh.campaign.supplies = [{ id: 'town-square', value: 700 }];
      fresh.campaign.cleared = [];
      fresh.entities = [freshLocal];
      fresh.asteroids = [{ ...rock }];
      delete fresh.asteroids[0]?.supply;
      ws.receive('snapshot', new SnapshotEncoder(fresh).encode(1));
      expect(getWorldCampaign()?.supplies).toEqual([{ id: 'town-square', value: 700 }]);
      expect(player.ship).toMatchObject({
        health: 49,
        downedUntil: null,
        rescue: null,
      });
      expect(manager.getAllPlayers().find((pilot) => pilot.id === remote.id)).toBeUndefined();
      expect(belt.get(rock.id)?.supply).toBeUndefined();
    }
  );

  test('owned revive and release commands predict a stop and reconcile authoritative rescue state', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(100_000);
    const player = createPlayer({
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      type: 'local',
      kitId: 'hauler',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
    const ws = await connect();
    acknowledge(ws);
    const initial = captureSnapshot(snapshotFixture());
    initial.serverTime = 4_000;
    const local = initial.entities[0];
    assert.ok(local);
    Object.assign(local, { id: ACCEPTED_PILOT_ID, kitId: 'hauler', rescue: null });
    initial.entities = [local];
    initial.cooperativeActive = true;
    ws.receive('snapshot', new SnapshotEncoder(initial).encode(1));
    player.ship.velocity = { x: 4, y: -2 };
    player.ship.thrusting = true;
    player.ship.contourLock = { height: 0, direction: 1 };
    sendCrewAction({ kind: 'revive', targetId: 'downed-friend' });
    expect(player.ship.rescue).toEqual({ targetId: 'downed-friend', completesAt: 7_000 });
    expect(player.ship.velocity).toEqual({ x: 0, y: 0 });
    expect(player.ship.thrusting).toBe(false);
    expect(player.ship.contourLock).toBeNull();
    expect(ws.sent.filter((row) => row.type === 'crewAction')).toEqual([
      { type: 'crewAction', id: player.id, data: { kind: 'revive', targetId: 'downed-friend' } },
    ]);
    const accepted = structuredClone(initial);
    const acceptedLocal = accepted.entities[0];
    assert.ok(acceptedLocal);
    acceptedLocal.rescue = { targetId: 'downed-friend', completesAt: 7_200 };
    ws.receive(
      'snapshot',
      new SnapshotEncoder(accepted).encode(2, { sequence: 1, state: initial })
    );
    expect(player.ship.rescue).toEqual(acceptedLocal.rescue);
    sendCrewAction({ kind: 'release' });
    expect(player.ship.rescue).toBeNull();
    expect(ws.sent.filter((row) => row.type === 'crewAction').at(-1)).toEqual({
      type: 'crewAction',
      id: player.id,
      data: { kind: 'release' },
    });
    const released = structuredClone(accepted);
    const releasedLocal = released.entities[0];
    assert.ok(releasedLocal);
    releasedLocal.rescue = null;
    ws.receive(
      'snapshot',
      new SnapshotEncoder(released).encode(3, { sequence: 2, state: accepted })
    );
    expect(player.ship.rescue).toBeNull();
  });

  test('charge commands wait for server support and forget it on reconnect', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      combatNetwork: manager.combatNetwork,
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
    let ws = await connect();
    acknowledge(ws);
    expect(ws.sent.find((row) => row.type === 'join')?.data?.['worldRemains']).toBe(1);
    expect(manager.combatNetwork.sendCharge('start')).toBe(false);
    expect(ws.sent.some((row) => row.type === 'chargeWeapon')).toBe(false);
    manager.initializeAsteroidSync(true);
    ws.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'a'.repeat(64),
      chargedWeapons: 1,
    });
    player.ship.beginWeaponCharge();
    expect(player.ship.weaponChargeStartedAt).not.toBeNull();
    expect(ws.sent.filter((row) => row.type === 'chargeWeapon')).toHaveLength(1);
    ws.close();
    expect(player.ship.weaponChargeStartedAt).toBeNull();
    expect(player.ship.weaponChargeFrames).toBe(0);
    ws = await connect();
    expect(manager.combatNetwork.sendCharge('release')).toBe(false);
    acknowledge(ws);
    expect(manager.combatNetwork.sendCharge('start')).toBe(false);
    expect(ws.sent.some((row) => row.type === 'chargeWeapon')).toBe(false);
  });

  test.each([1, 7])('a returning pilot moves after its saved epoch %i restarts', async (epoch) => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      ...(manager.combatNetwork !== undefined ? { combatNetwork: manager.combatNetwork } : {}),
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
    let ws = await connect();
    acknowledge(ws);
    const frame = captureSnapshot(snapshotFixture());
    const displayedShip = player.ship;
    const pilot = frame.entities[0];
    assert.ok(pilot);
    pilot.id = ACCEPTED_PILOT_ID;
    pilot.playerMotion = { epoch, mode: 'free', ack: 80 };
    const remoteId = 'reconciled-crew';
    frame.entities.push({ ...pilot, id: remoteId, name: 'Reconciled crew' });
    ws.receive('snapshot', new SnapshotEncoder(frame).encode(1));

    // A hidden tab can outlive the live actor. Its private credential restores
    // the saved pilot with the same ID but a new motion session starting at 1.
    ws.close();
    ws = await connect();
    acknowledge(ws);
    pilot.playerMotion = { epoch: 1, mode: 'free', ack: 0 };
    pilot.position = { x: 2382, y: 2849 };
    ws.receive('snapshot', new SnapshotEncoder(frame).encode(1));
    expect(manager.getAllPlayers().find((candidate) => candidate.id === player.id)).toBe(player);
    expect(player.ship).toBe(displayedShip);
    const remote = manager.getAllPlayers().find((candidate) => candidate.id === remoteId);
    assert.ok(remote);
    const sendShoot = vi.spyOn(manager, 'sendShootEvent').mockImplementation(() => undefined);
    remote.ship.fireLaser();
    expect(sendShoot).toHaveBeenCalledExactlyOnceWith(remote.ship.lasers[0]);
    sendShoot.mockRestore();
    expect(player.ship.serverOwnsMotion).toBe(false);
    expect(player.ship.position).toEqual(pilot.position);
    manager.sendPlayerState({ id: player.id, ...player.getStateForNetwork() });
    expect(ws.sent.at(-1)).toMatchObject({
      type: 'update',
      data: { motionEpoch: 1, motionSequence: 1 },
    });
    const before = { ...player.ship.position };
    player.ship.update();
    expect(player.ship.position).not.toEqual(before);
  });

  test('nearby remote shots sound once, self echoes stay silent and collected loot is deduplicated', async () => {
    const player = createPlayer({
      name: 'Listening pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1));
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const played: string[] = [];
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      played.push(this.src);
      return Promise.resolve();
    });
    vi.spyOn(Sound.prototype, 'playNote').mockImplementation(function (this: Sound) {
      played.push(this.src);
      return true;
    });
    try {
      ws.receive('playerShotFired', {
        id: 'remote-shot',
        ownerId: 'other-pilot',
        position: { x: 30, y: 0 },
      });
      expect(played).toHaveLength(1);
      expect(played[0]).toMatch(LASER_SOUND_PATH_PATTERN);
      ws.receive('playerShotFired', {
        id: 'self-shot',
        ownerId: player.id,
        position: { x: 0, y: 0 },
      });
      ws.receive('playerShotFired', {
        id: 'distant-shot',
        ownerId: 'other-pilot',
        position: { x: 10000, y: 0 },
      });
      ws.receive('playerShotFired', { ownerId: 'other-pilot', position: { x: 'bad', y: 0 } });
      expect(played).toHaveLength(1);
      const collection = {
        lootId: 'collected-shard',
        collectorId: 'other-pilot',
        kind: 'shard',
        position: { x: 30, y: 0 },
      };
      ws.receive('lootCollected', collection);
      ws.receive('lootCollected', collection);
      expect(played).toHaveLength(2);
      expect(played[1]).toMatch(LOOT_PICKUP_SOUND_PATH_PATTERN);
      ws.receive('lootCollected', { ...collection, lootId: 'tap-canister', kind: 'tap' });
      expect(played).toHaveLength(3);
      expect(played[2]).toMatch(LOOT_PICKUP_SOUND_PATH_PATTERN);
      ws.receive('lootCollected', { ...collection, lootId: 'mined-points', kind: 'points' });
      expect(played).toHaveLength(4);
      expect(played[3]).toMatch(LOOT_PICKUP_SOUND_PATH_PATTERN);
      ws.receive('lootCollected', { ...collection, lootId: 'invalid-kind', kind: 'unknown' });
      ws.receive('lootCollected', {
        ...collection,
        lootId: 'distant-loot',
        position: { x: 10000, y: 0 },
      });
      expect(played).toHaveLength(4);
      setSound(false);
      ws.receive('playerShotFired', {
        id: 'muted-shot',
        ownerId: 'other-pilot',
        position: { x: 30, y: 0 },
      });
      ws.receive('lootCollected', { ...collection, lootId: 'muted-loot' });
      expect(played).toHaveLength(4);
      manager.disconnect();
      const reconnected = await connect();
      acknowledge(reconnected);
      setSound(true);
      reconnected.receive('lootCollected', collection);
      expect(played).toHaveLength(4);
      reconnected.receive(
        'snapshot',
        new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1)
      );
      reconnected.receive('lootCollected', collection);
      expect(played).toHaveLength(4);
      reconnected.receive('lootCollected', { ...collection, lootId: 'new-live-pickup' });
      expect(played).toHaveLength(5);
    } finally {
      resetGameAudio();
      setSound(false);
    }
  });

  test('each partial collection sounds once while replayed and malformed receipts stay silent', async () => {
    const ws = await connect();
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1));
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const played = vi.spyOn(Sound.prototype, 'playNote').mockReturnValue(true);
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    resetHapticsForTests();
    setHaptics(true);
    vibrate.mockClear();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const collection = {
      eventId: 'first-collection',
      lootId: 'partly-collected-points',
      collectorId: manager.getLocalPlayerId(),
      kind: 'points',
      position: { x: 0, y: 0 },
    };
    try {
      ws.receive('lootCollected', collection);
      ws.receive('lootCollected', collection);
      now += 1000;
      ws.receive('lootCollected', { ...collection, eventId: 'second-collection' });
      ws.receive('lootCollected', { ...collection, eventId: '' });
      ws.receive('lootCollected', { ...collection, eventId: 42 });
      expect(played).toHaveBeenCalledTimes(2);
      expect(vibrate).toHaveBeenCalledTimes(2);
      now += 1000;
      ws.receive('lootCollected', {
        ...collection,
        eventId: 'remote-collection',
        collectorId: 'other-pilot',
      });
      expect(played).toHaveBeenCalledTimes(3);
      expect(vibrate).toHaveBeenCalledTimes(2);
    } finally {
      setHaptics(false);
      resetHapticsForTests();
      resetGameAudio();
      setSound(false);
    }
  });

  test('cargo completion sounds once after accepted deposits, never for spending or reconnect baselines', async () => {
    let ws = await connect();
    acknowledge(ws);
    const frame = captureSnapshot(snapshotFixture());
    const actor = frame.entities[0];
    assert.ok(actor);
    actor.id = ACCEPTED_PILOT_ID;
    actor.cargo = 50;
    actor.bankedCargo = 200;
    setSound(true);
    const deliveries = vi.fn();
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      if (this.src.endsWith('/sounds/delivery.m4a')) {
        deliveries();
      }
      return Promise.resolve();
    });
    const send = (sequence: number) =>
      ws.receive('snapshot', new SnapshotEncoder(frame).encode(sequence));
    try {
      send(1);
      actor.cargo = 25;
      actor.bankedCargo = 225;
      send(2);
      expect(deliveries).not.toHaveBeenCalled();
      actor.cargo = 0;
      actor.bankedCargo = 250;
      send(3);
      send(4);
      actor.score = 0;
      send(5);
      expect(deliveries).toHaveBeenCalledOnce();
      actor.cargo = 10;
      send(6);
      expect(actor.health).toBeGreaterThan(0);
      expect(actor.exploding).toBe(false);
      actor.cargo = 0;
      send(7);
      expect(deliveries).toHaveBeenCalledOnce();
      actor.cargo = 10;
      send(8);
      manager.disconnect();
      ws = await connect();
      acknowledge(ws);
      actor.bankedCargo = 260;
      actor.cargo = 0;
      send(1);
      expect(deliveries).toHaveBeenCalledOnce();
      actor.cargo = 10;
      send(2);
      actor.cargo = 0;
      actor.health = 0;
      actor.exploding = true;
      send(3);
      expect(deliveries).toHaveBeenCalledOnce();
    } finally {
      setSound(false);
    }
  });

  test('tap ejection events sound once; malformed, distant and baseline loot stay silent', async () => {
    const ws = await connect();
    acknowledge(ws);
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const notes = vi.spyOn(Sound.prototype, 'playNote').mockReturnValue(true);
    try {
      const event = { lootId: 'tap-1', position: { x: 10, y: 0 } };
      ws.receive('tapEjected', { ...event, lootId: 'before-baseline' });
      ws.receive('lootCollected', {
        lootId: 'old-pickup',
        kind: 'tap',
        collectorId: 'other',
        position: { x: 10, y: 0 },
      });
      expect(notes).not.toHaveBeenCalled();
      const state = captureSnapshot(emptySnapshotFixture());
      state.loot = [
        { id: 'existing-tap', kind: 'tap', position: { x: 10, y: 0 }, mass: 0.1, radius: 5 },
      ];
      ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
      expect(notes).not.toHaveBeenCalled();
      ws.receive('tapEjected', event);
      ws.receive('tapEjected', event);
      ws.receive('tapEjected', { ...event, lootId: 'bad', position: { x: 'bad', y: 0 } });
      ws.receive('tapEjected', { ...event, lootId: 'far', position: { x: 5000, y: 0 } });
      expect(notes).toHaveBeenCalledTimes(1);
      setSound(false);
      ws.receive('tapEjected', { ...event, lootId: 'muted' });
      setSound(true);
      ws.receive('tapEjected', { ...event, lootId: 'muted' });
      expect(notes).toHaveBeenCalledTimes(1);
    } finally {
      resetGameAudio();
      setSound(false);
    }
  });

  test('a surviving local hull hit has feedback; a zero-damage notification stays quiet', async () => {
    const player = createPlayer({
      name: 'Hull pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1));
    setSound(true);
    const played: string[] = [];
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      played.push(this.src);
    });
    const damage = {
      targetPlayerId: player.id,
      attackerId: 'asteroid',
      damage: 10,
      remainingHealth: 90,
      isDestroyed: false,
    };
    ws.receive('playerDamaged', damage);
    expect(played).toContain('/sounds/hull-damage.m4a');
    played.length = 0;
    ws.receive('playerDamaged', damage);
    expect(played).toEqual([]);
    player.ship.contourLock = { height: 0, direction: 1 };
    played.length = 0;
    ws.receive('playerDamaged', { ...damage, damage: 0 });
    expect(player.ship.contourLock).toEqual({ height: 0, direction: 1 });
    expect(played).toEqual([]);
    setSound(false);
  });

  test.each([false, true])(
    'a coupling accepted without a visible latch confirms release; ignition: %s',
    async (ignited) => {
      const player = createPlayer({
        name: 'Hauler pilot',
        type: 'local',
        position: { x: 0, y: 0 },
        kitId: 'hauler',
      });
      vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
      const ws = await connect();
      acknowledge(ws);
      ws.receive(
        'snapshot',
        new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1)
      );
      setSound(true);
      bindGameAudio({
        getListenerPosition: () => player.ship.position,
        getViewport: () => ({ width: 390, height: 844 }),
      });
      const played: string[] = [];
      vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
        played.push(this.src);
      });
      try {
        ws.receive('abilityUsed', {
          id: player.id,
          kitId: 'hauler',
          abilityId: 'harpoon',
          harpoonTargetId: null,
          abilityActiveFrames: 0,
          ...(ignited
            ? {
                boostIgnitionPosition: {
                  x: player.ship.position.x + 250,
                  y: player.ship.position.y,
                },
              }
            : {}),
        });
        expect(played).toEqual(['/sounds/harpoon-release.m4a']);
      } finally {
        resetGameAudio();
        setSound(false);
      }
    }
  );

  test('tow ability events and following snapshots share one sound per transition', async () => {
    setSelectedShipKitId('hauler');
    const player = createPlayer({
      name: 'Tow audio pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'hauler',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    const frame = captureSnapshot(snapshotFixture());
    const pilot = frame.entities[0];
    assert.ok(pilot);
    pilot.id = ACCEPTED_PILOT_ID;
    pilot.kitId = 'hauler';
    pilot.playerMotion = { epoch: 1, mode: 'free', ack: 0 };
    ws.receive('snapshot', new SnapshotEncoder(frame).encode(1));
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => player.ship.position,
      getViewport: () => ({ width: 390, height: 844 }),
    });
    const played: string[] = [];
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      played.push(this.src);
    });
    try {
      const outbound = {
        id: player.id,
        kitId: 'hauler' as const,
        abilityId: 'harpoon',
        abilityActiveFrames: 0,
        harpoonTargetId: null,
        utilityFlight: {
          kind: 'tow' as const,
          phase: 'outbound' as const,
          position: { ...player.ship.position },
          velocity: { x: 10, y: 0 },
          remainingDistance: 100,
        },
      };
      ws.receive('abilityUsed', outbound);
      ws.receive('abilityUsed', outbound);
      player.updateFromServer(outbound);
      const latched = {
        ...outbound,
        utilityFlight: null,
        harpoonTargetId: 'tow-rock',
        harpoonLatchPos: { ...player.ship.position },
      };
      ws.receive('abilityUsed', latched);
      player.updateFromServer(latched);
      ws.receive('abilityUsed', { ...latched, harpoonTargetId: null });
      player.updateFromServer({ harpoonTargetId: null });
      expect(played).toEqual([
        '/sounds/harpoon-launch.m4a',
        '/sounds/harpoon-latch.m4a',
        '/sounds/harpoon-release.m4a',
      ]);
    } finally {
      resetGameAudio();
      setSound(false);
    }
  });

  test('a warm reconnect silently hydrates destruction before later deaths sound normally', async () => {
    const liveBelt = new Map<string, AsteroidData>();
    bindAsteroidFieldApply({
      readBelt: () => [...liveBelt.values()],
      onCreated: (row) => {
        liveBelt.set(row.id, row);
      },
      onUpdated: () => {},
      onDestroyed: (event) => {
        liveBelt.delete(event.asteroidId);
      },
      onReconciled: (id) => {
        liveBelt.delete(id);
      },
    });
    const player = createPlayer({
      name: 'Returning pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      ...(manager.combatNetwork !== undefined ? { combatNetwork: manager.combatNetwork } : {}),
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    const alive = captureSnapshot(snapshotFixture());
    for (const pickup of alive.satellitePickups ?? []) {
      pickup.position = { x: 0, y: 0 };
    }
    ws.receive('snapshot', new SnapshotEncoder(alive).encode(1));
    const retained = SatellitePickupManager.getInstance().getAll()[0];
    assert.ok(retained);
    ws.close();
    const resumed = await connect();
    acknowledge(resumed);
    const dead = captureSnapshot(alive);
    for (const pickup of dead.satellitePickups ?? []) {
      pickup.state = 'broken';
      pickup.health = 0;
    }
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const played = vi.spyOn(Sound.prototype, 'play').mockResolvedValue(undefined);
    try {
      resumed.receive('snapshot', new SnapshotEncoder(dead).encode(1));
      expect(SatellitePickupManager.getInstance().get(retained.id)).toBe(retained);
      expect(retained.state).toBe('broken');
      expect(played).not.toHaveBeenCalled();
      resumed.receive('snapshot', new SnapshotEncoder(alive).encode(2));
      played.mockClear();
      resumed.receive('snapshot', new SnapshotEncoder(dead).encode(3));
      expect(played).toHaveBeenCalledTimes(dead.satellitePickups?.length ?? 0);
    } finally {
      resetGameAudio();
      setSound(false);
    }
  });

  test('mineral scan waits for one accepted ability cue and unknown orbital pickups use event positions', async () => {
    const player = createPlayer({
      name: 'Survey pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      ...(manager.combatNetwork !== undefined ? { combatNetwork: manager.combatNetwork } : {}),
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1));
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const paths: string[] = [];
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      paths.push(this.src);
      return Promise.resolve();
    });
    try {
      expect(player.ship.activateAbility()).toBe(true);
      expect(ws.sent.filter((message) => message.type === 'useAbility')).toEqual([
        expect.objectContaining({
          id: player.id,
          data: {},
        }),
      ]);
      expect(paths).toEqual([]);
      ws.receive('abilityUsed', { id: player.id, kitId: 'scout', abilityId: 'surveyScan' });
      expect(paths).toHaveLength(1);
      expect(paths[0]).toMatch(SURVEY_SCAN_SOUND_PATH_PATTERN);
      const pickup = {
        pickupId: 'uncached',
        playerId: 'uncached-pilot',
        playerName: 'Remote',
        pickupName: 'Echo',
        scoreBonus: 1,
      };
      ws.receive('satellitePickupCollected', { ...pickup, position: { x: 10000, y: 0 } });
      ws.receive('satellitePickupCollected', pickup);
      expect(paths).toHaveLength(1);
      ws.receive('satellitePickupCollected', { ...pickup, position: { x: 30, y: 0 } });
      expect(paths).toHaveLength(2);
      expect(paths[1]).toMatch(ORBITAL_PICKUP_SOUND_PATH_PATTERN);
    } finally {
      resetGameAudio();
      setSound(false);
    }
  });

  test('a chipped deposit plays one directional hit cue and malformed events stay silent', async () => {
    const player = createPlayer({
      name: 'Mining pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      ...(manager.combatNetwork !== undefined ? { combatNetwork: manager.combatNetwork } : {}),
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1));
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const paths: string[] = [];
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      paths.push(this.src);
      return Promise.resolve();
    });
    try {
      // An event without a rock, or without a usable position, never sounds.
      // The position-less shape is the one the guard exists for: without it the
      // cue would play centred at full volume instead of being culled.
      ws.receive('asteroidHit', { asteroidId: '', position: { x: 30, y: 0 } });
      ws.receive('asteroidHit', { asteroidId: 'ore' });
      ws.receive('asteroidHit', { asteroidId: 'ore', position: { x: Number.NaN, y: 0 } });
      expect(paths).toEqual([]);

      // The cue is directional, so a chip beyond the viewport stays silent.
      ws.receive('asteroidHit', { asteroidId: 'ore', position: { x: 10000, y: 0 } });
      expect(paths).toEqual([]);

      ws.receive('asteroidHit', { asteroidId: 'ore', position: { x: 30, y: 0 } });
      expect(paths).toHaveLength(1);
      expect(paths[0]).toMatch(HIT_SOUND_PATH_PATTERN);
    } finally {
      resetGameAudio();
      setSound(false);
    }
  });

  test('a hull or cargo impact plays one hit cue per batch; rock knocks and malformed batches stay silent', async () => {
    const player = createPlayer({
      name: 'Bumping pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      ...(manager.combatNetwork !== undefined ? { combatNetwork: manager.combatNetwork } : {}),
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1));
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const paths: string[] = [];
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      paths.push(this.src);
      return Promise.resolve();
    });
    const warnings = vi.spyOn(logger, 'warn');
    const impact = (kinds: [string, string], speed: number) => ({
      position: { x: 30, y: 0 },
      normal: { x: 1, y: 0 },
      impulse: 200,
      speed,
      kinds,
    });
    try {
      // Rocks knocking each other are left to the picture, not the speaker.
      ws.receive('impacts', { impacts: [impact(['rock', 'rock'], 2)] });
      expect(paths).toEqual([]);

      // A malformed entry spoils the batch, and the client says so.
      ws.receive('impacts', { impacts: [impact(['ship', 'comet'], 2)] });
      ws.receive('impacts', { impacts: [{ ...impact(['ship', 'rock'], 2), impulse: Number.NaN }] });
      expect(paths).toEqual([]);
      expect(warnings).toHaveBeenCalledTimes(2);

      // Several hull and cargo blows in one batch are heard once.
      ws.receive('impacts', {
        impacts: [
          impact(['ship', 'rock'], 1),
          impact(['cargo', 'rock'], 3),
          impact(['rock', 'rock'], 5),
        ],
      });
      expect(paths).toHaveLength(1);
      expect(paths[0]).toMatch(HIT_SOUND_PATH_PATTERN);
    } finally {
      resetGameAudio();
      setSound(false);
    }
  });

  test('a nearby surge ring is drawn and sounds once; malformed or repeated rings do nothing', async () => {
    const player = createPlayer({
      name: 'Surging pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      ...(manager.combatNetwork !== undefined ? { combatNetwork: manager.combatNetwork } : {}),
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const canvas = document.createElement('canvas');
    canvas.id = 'gameCanvas';
    document.body.append(canvas);
    canvasManager.initialize(canvas);
    const ws = await connect();
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(captureSnapshot(emptySnapshotFixture())).encode(1));
    setSound(true);
    bindGameAudio({
      getListenerPosition: () => ({ x: 0, y: 0 }),
      getViewport: () => ({ width: 800, height: 600 }),
    });
    const paths: string[] = [];
    vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
      paths.push(this.src);
      return Promise.resolve();
    });
    const strokes = vi.spyOn(canvasManager.requireContext(), 'stroke');
    try {
      const ring = { ringId: 'surge:1', asteroidId: 'surge', origin: { x: 40, y: 0 } };
      ws.receive('surgeRing', { ...ring, ringId: '' });
      ws.receive('surgeRing', { ...ring, ringId: 'bad', origin: { x: Number.NaN, y: 0 } });
      drawSurgeRings({ x: 0, y: 0 }, performance.now() + 500);
      expect(paths).toEqual([]);
      expect(strokes).not.toHaveBeenCalled();

      ws.receive('surgeRing', ring);
      ws.receive('surgeRing', ring);
      expect(paths).toHaveLength(1);
      expect(paths[0]).toMatch(BOOST_IGNITE_SOUND_PATH_PATTERN);
      drawSurgeRings({ x: 0, y: 0 }, performance.now() + 500);
      // One ring of five contour lines, not two.
      expect(strokes).toHaveBeenCalledTimes(5);
    } finally {
      clearSurgeRings();
      canvasManager.destroy();
      canvas.remove();
      resetGameAudio();
      setSound(false);
    }
  });

  test('intentional disconnect clears movement recovery after retiring the socket', async () => {
    const player = createPlayer({
      name: 'Departing pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'hauler',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
    const ws = await connect();
    acknowledge(ws);
    player.ship.serverOwnsMotion = true;
    player.ship.playerMotion = { epoch: 1, mode: 'handoff', ack: 0, anchor: { x: 0, y: 0 } };
    manager.disconnect();
    expect(ws.close).toHaveBeenCalled();
    expect(player.ship.serverOwnsMotion).toBe(false);
    expect(player.ship.playerMotion).toBeUndefined();
    expect(manager.isConnected).toBe(false);
  });

  test('a new socket and join cannot reuse a departed session snapshot witness', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
    const oldSocket = await connect();
    const oldId = ACCEPTED_PILOT_ID;
    acknowledge(oldSocket);
    const oldSession = captureSnapshot(snapshotFixture());
    const oldPilot = oldSession.entities[0];
    assert.ok(oldPilot, 'old-session pilot');
    oldPilot.id = oldId;
    oldPilot.playerMotion = { epoch: 9, ack: 0, mode: 'free' };
    oldSession.entities = [oldPilot];
    oldSession.gameTime = 4000;
    oldSocket.receive('snapshot', new SnapshotEncoder(oldSession).encode(1));
    expect(player.ship.playerMotion?.epoch).toBe(9);
    const oldMessage = oldSocket.onmessage;
    assert.ok(oldMessage, 'old socket message handler');

    manager.disconnect({ newSession: true });
    expect(clientPerformance.read().lastSnapshot).toBeUndefined();
    expect(clientPerformance.read().lastKeyframeSequence).toBe(0);
    const freshSocket = await connect();
    // A world reset gave this browser's key a new pilot under a new server-made id.
    const freshId = 'pilot-fresh';
    acknowledge(freshSocket, 'b'.repeat(64), freshId);
    const freshSession = captureSnapshot(oldSession);
    const freshPilot = freshSession.entities[0];
    assert.ok(freshPilot, 'fresh-session pilot');
    freshPilot.id = freshId;
    freshPilot.playerMotion = { epoch: 2, ack: 0, mode: 'free' };
    freshSocket.receive('snapshot', new SnapshotEncoder(freshSession).encode(1));
    expect(player.ship.playerMotion?.epoch).toBe(2);
    expect(clientPerformance.read()).toMatchObject({
      lastKeyframeSequence: 1,
      lastSnapshot: { gameTime: 4000 },
    });

    expect(
      observesPreparedFixture(
        { sequence: 1, gameTime: 4000, motionEpoch: 2 },
        {
          lastKeyframeSequence: 2,
          lastSnapshotGameTime: oldSession.gameTime,
          motionEpoch: oldPilot.playerMotion.epoch,
        }
      )
    ).toBe(true);
    oldMessage({
      data: JSON.stringify({
        type: 'snapshot',
        data: new SnapshotEncoder(oldSession).encode(2, {
          sequence: 1,
          state: oldSession,
        }),
        timestamp: 1,
      }),
    });
    expect(player.id).toBe(freshId);
    expect(player.ship.playerMotion?.epoch).toBe(2);
    expect(clientPerformance.read().lastKeyframeSequence).toBe(1);
  });

  test.each([
    {
      source: 'keyboard',
      press: (player: Player) => keyDown(new KeyboardEvent('keydown', { code: 'KeyA' }), player),
      release: (player: Player) => keyUp(new KeyboardEvent('keyup', { code: 'KeyA' }), player),
    },
    {
      source: 'right mouse',
      press: (player: Player) =>
        handleCanvasPointerDown(
          new MouseEvent('pointerdown', { button: 2 }) as PointerEvent,
          player
        ),
      release: (player: Player) => resetDesktopMouse(player),
    },
    {
      source: 'touch steering',
      press: (player: Player) => setTouchHeading(player, 0),
      release: (player: Player) => setTouchHeading(player, null),
    },
  ])(
    'late Hauler snapshots preserve cruise through $source input until authoritative death',
    async ({ press, release }) => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000);
      const player = createPlayer({
        name: 'Runtime pilot',
        type: 'local',
        position: { x: 500, y: 100 },
        kitId: 'hauler',
      });
      vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
      vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
      const ws = await connect();
      ws.receive('joined', {
        color: '#fff',
        id: ACCEPTED_PILOT_ID,
        name: player.name,
        position: player.ship.position,
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
        terrainSeed: 7,
        resumeToken: 'a'.repeat(64),
      });
      const state = captureSnapshot(snapshotFixture());
      const [local] = state.entities;
      const [rock] = state.asteroids;
      assert.ok(local && rock);
      Object.assign(local, {
        id: player.id,
        kitId: 'hauler',
        thrusting: false,
        playerMotion: { epoch: 3, mode: 'free', ack: 0 },
      });
      state.entities = [local];
      state.playerProjectiles = [];
      state.satellitePickups = [];
      state.loot = [];
      ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
      press(player);
      expect(player.ship.thrusting).toBe(true);
      // An older echo arrives before the newly held input has been sent.
      clock.mockReturnValue(10_017);
      ws.receive('snapshot', new SnapshotEncoder(state).encode(2));
      manager.sendPlayerState({ id: player.id, ...player.getStateForNetwork() });
      expect(ws.sent.filter((message) => message.type === 'update').at(-1)?.data).toMatchObject({
        thrusting: true,
      });

      release(player);
      local.thrusting = false;
      clock.mockReturnValue(10_034);
      ws.receive('snapshot', new SnapshotEncoder(state).encode(3));
      manager.sendPlayerState({ id: player.id, ...player.getStateForNetwork() });
      expect(ws.sent.filter((message) => message.type === 'update').at(-1)?.data).toMatchObject({
        thrusting: true,
      });

      press(player);
      Object.assign(local, { health: 0, exploding: true, thrusting: false });
      clock.mockReturnValue(10_051);
      ws.receive('snapshot', new SnapshotEncoder(state).encode(4));
      manager.sendPlayerState({ id: player.id, ...player.getStateForNetwork() });
      expect(player.ship.thrusting).toBe(false);
      expect(ws.sent.filter((message) => message.type === 'asteroidInput')).toHaveLength(0);
    }
  );

  test('cruise and held turn resume after authoritative respawn', async () => {
    const player = createPlayer({
      name: 'Returning pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      ...(manager.combatNetwork !== undefined ? { combatNetwork: manager.combatNetwork } : {}),
    });
    const displayedShip = player.ship;
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    ws.receive('joined', {
      color: '#fff',
      id: ACCEPTED_PILOT_ID,
      name: player.name,
      position: player.ship.position,
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'b'.repeat(64),
    });
    const state = captureSnapshot(snapshotFixture());
    const [local] = state.entities;
    assert.ok(local);
    Object.assign(local, { id: player.id, kitId: 'scout', thrusting: false });
    state.entities = [local];
    const receive = (sequence: number) =>
      ws.receive('snapshot', new SnapshotEncoder(state).encode(sequence));
    receive(1);
    keyDown(new KeyboardEvent('keydown', { code: 'KeyA' }), player);
    expect(player.ship.thrusting).toBe(true);
    expect(player.ship.angularVelocity).toBeGreaterThan(0);

    Object.assign(local, { health: 0, exploding: true, respawnTimer: 18 });
    receive(2);
    expect(player.ship.thrusting).toBe(false);
    expect(player.ship.angularVelocity).toBe(0);

    Object.assign(local, {
      health: local.maxHealth,
      exploding: false,
      respawnTimer: 0,
      spawnProtectionTimer: 180,
      position: { x: 400, y: 400 },
    });
    receive(3);
    expect(manager.getAllPlayers().find((candidate) => candidate.id === player.id)).toBe(player);
    expect(player.ship).toBe(displayedShip);
    expect(player.ship.exploding).toBe(false);
    expect(player.ship.thrusting).toBe(true);
    expect(player.ship.angularVelocity).toBeGreaterThan(0);
    keyUp(new KeyboardEvent('keyup', { code: 'KeyA' }), player);
    receive(4);
    expect(player.ship.thrusting).toBe(true);
    expect(player.ship.angularVelocity).toBe(0);
  });

  test('applies authoritative local health damage and partial regeneration snapshots', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 900, y: 700 },
      kitId: 'scout',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);

    const baseline = captureSnapshot(snapshotFixture());
    const baselineEntity = baseline.entities[0];
    assert.ok(baselineEntity, 'baseline local entity');
    baselineEntity.id = ACCEPTED_PILOT_ID;
    baselineEntity.name = player.name;
    baseline.entities = [baselineEntity];
    baseline.asteroids = [];
    baseline.loot = [];
    baseline.satellitePickups = [];
    ws.receive('snapshot', new SnapshotEncoder(baseline).encode(1));
    expect({
      health: player.ship.health,
      cargo: player.cargo,
      purchases: player.purchases,
      maxHealth: player.ship.maxHealth,
      exploding: player.ship.exploding,
    }).toEqual({ health: 100, cargo: 0, purchases: [], maxHealth: 100, exploding: false });

    const damaged = structuredClone(baseline);
    const damagedEntity = damaged.entities[0];
    assert.ok(damagedEntity, 'damaged local entity');
    damagedEntity.health = 75;
    damaged.gameTime += 1;
    ws.receive(
      'snapshot',
      new SnapshotEncoder(damaged).encode(2, { sequence: 1, state: baseline })
    );
    player.ship.updateLifecycle(600);
    expect(player.ship.health).toBe(75);
    expect({
      health: player.ship.health,
      cargo: player.cargo,
      purchases: player.purchases,
      maxHealth: player.ship.maxHealth,
      exploding: player.ship.exploding,
    }).toEqual({ health: 75, cargo: 0, purchases: [], maxHealth: 100, exploding: false });

    const healing = structuredClone(damaged);
    const healingEntity = healing.entities[0];
    assert.ok(healingEntity, 'healing local entity');
    const regeneratedHealth = 75 + calculateHealthRegenPerFrame(player.ship.maxHealth);
    healingEntity.health = regeneratedHealth;
    healing.gameTime += 1;
    ws.receive('snapshot', new SnapshotEncoder(healing).encode(3, { sequence: 2, state: damaged }));
    expect({
      health: player.ship.health,
      cargo: player.cargo,
      purchases: player.purchases,
      maxHealth: player.ship.maxHealth,
      exploding: player.ship.exploding,
    }).toEqual({
      health: regeneratedHealth,
      cargo: 0,
      purchases: [],
      maxHealth: 100,
      exploding: false,
    });
  });

  test('an older server expiring an unknown key drops that pilot before a keyless join, and the key it makes is kept', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 500, y: 100 },
      kitId: 'scout',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    const oldId = ACCEPTED_PILOT_ID;
    ws.receive('joined', {
      color: '#fff',
      id: oldId,
      name: 'Runtime pilot',
      position: player.ship.position,
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'a'.repeat(64),
    });
    const state = captureSnapshot(snapshotFixture());
    const oldEntity = state.entities[0];
    assert.ok(oldEntity, 'expired session entity');
    state.entities = [oldEntity];
    Object.assign(oldEntity, {
      id: oldId,
      name: 'Runtime pilot',
      playerMotion: { epoch: 1, mode: 'free', ack: 0 },
    });
    state.asteroids = [];
    state.loot = [];
    state.satellitePickups = [];
    ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
    expect(manager.getAllPlayers()).toEqual([player]);
    const { getSpiderField, setSpiderField } = await import(
      '../../../src/physics/terrain/spiderSession'
    );
    setSpiderField({
      nests: [{ id: '0,0', resourceId: 'ore', cleared: false, position: { x: 5000, y: 5000 } }],
      spiders: [
        {
          id: 'expired-spider',
          position: { x: 2000, y: 0 },
          angle: 0,
          health: 75,
          maxHealth: 75,
          phase: 'hunting',
          targetId: oldId,
        },
      ],
    });
    expireResume(ws);
    expect(getSpiderField()).toEqual({ spiders: [], nests: [] });
    const joins = ws.sent.filter((message) => message.type === 'join');
    const freshJoin = joins.at(-1);
    assert.ok(freshJoin, 'fresh join message');
    // The keyed join that older server did not know is sent again without the key.
    expect(joins.at(-2)?.data?.resumeToken).toBe('a'.repeat(64));
    expect(freshJoin.data).not.toHaveProperty('resumeToken');
    expect(freshJoin.data?.['takeover']).toBe(true);
    expect(manager.getAllPlayers().find((candidate) => candidate.id === oldId)).toBeUndefined();
    expect(manager.getLocalPlayerId()).toBe('');
    const freshId = 'pilot-fresh';
    ws.receive('joined', {
      color: '#fff',
      id: freshId,
      name: 'Runtime pilot',
      position: player.ship.position,
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'b'.repeat(64),
    });
    const freshEntity = state.entities[0];
    assert.ok(freshEntity, 'fresh session entity');
    freshEntity.id = freshId;
    ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
    expect(manager.getAllPlayers()).toEqual([player]);
    expect(manager.getAllPlayers().find((candidate) => candidate.id === freshId)).toBe(player);
    expect(manager.getAllPlayers().find((candidate) => candidate.id === oldId)).toBeUndefined();
    expect(player.id).toBe(freshId);
    expect(manager.getLocalPlayerId()).toBe(freshId);
    // The key that server made is the browser's key from now on.
    expect(readStoredResumeToken()).toBe('b'.repeat(64));
    manager.initializeAsteroidSync(true);
    expect(ws.sent.filter((message) => message.type === 'join').at(-1)?.data?.resumeToken).toBe(
      'b'.repeat(64)
    );
  });

  test('the client always offers the current snapshot and asteroid interaction protocol', async () => {
    const ws = await connect();
    const initialJoin = ws.sent.find((m) => m.type === 'join');
    assert.ok(initialJoin, 'initial join message');
    const initialJoinData = initialJoin.data;
    assert.ok(initialJoinData, 'initial join data');
    expect(initialJoinData.snapshotVersion).toBe(SNAPSHOT_VERSION);
    expect(initialJoinData.asteroidInteractions).toBe(1);
    expect(initialJoinData['clientReleaseId']).toMatch(CLIENT_RELEASE_ID_PATTERN);
    expect(new URL(ws.url).searchParams.get('snapshotVersion')).toBe(String(SNAPSHOT_VERSION));
    expect(new URL(ws.url).searchParams.get('asteroidInteractions')).toBe('1');
    // Every join carries the browser's guest key and this page's session id.
    expect(initialJoinData.resumeToken).toMatch(RESUME_TOKEN_PATTERN);
    expect(initialJoinData['pageSession']).toMatch(PAGE_SESSION_PATTERN);
    expect(initialJoin.id).toBe(initialJoinData['pageSession']);
    acknowledge(ws);
  });

  test('malformed JSON fails at the real message callback without retiring the socket', async () => {
    const errorLog = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const ws = await connect();

    ws.receiveRaw('{"type":');

    expect(errorLog).toHaveBeenCalledWith(
      'NETWORK',
      'Failed to parse server message',
      expect.objectContaining({ name: 'SyntaxError' })
    );
    expect(ws.close).not.toHaveBeenCalled();
    expect(manager.isConnected).toBe(true);
  });

  test('an unknown typed envelope reaches dispatch without retiring the socket', async () => {
    const debugLog = vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
    const ws = await connect();

    ws.receiveRaw('{"type":"futureServerEvent","data":{"value":1}}');

    expect(debugLog).toHaveBeenCalledWith('NETWORK', 'Unhandled server message type', {
      type: 'futureServerEvent',
    });
    expect(ws.close).not.toHaveBeenCalled();
    expect(manager.isConnected).toBe(true);
  });

  test('a snapshot before the first join acknowledgment fails the current protocol', async () => {
    const errorLog = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const ws = await connect();
    const frame = new SnapshotEncoder(captureSnapshot(snapshotFixture())).encode(1);

    ws.receiveRaw(JSON.stringify({ type: 'snapshot', data: frame, timestamp: 1 }));

    expect(errorLog).toHaveBeenCalledWith(
      'STATE',
      'snapshot_rejected',
      expect.objectContaining({ message: expect.stringMatching(JOIN_ACK_ORDER_ERROR_PATTERN) }),
      expect.objectContaining({
        lastAcceptedSequence: 0,
        expectedSequence: 1,
        receivedSequence: 1,
        receivedKind: 'keyframe',
      })
    );
    expect(ws.close).toHaveBeenCalled();
    expect(manager.isConnected).toBe(false);
    expect(manager.getAllPlayers()).toEqual([]);
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toEqual([]);
  });

  test('real decoder applies keyframes/deltas, clears effects/empty worlds and survives malformed frames atomically', async () => {
    const errorLog = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const ws = await connect();
    acknowledge(ws);
    const removed: string[] = [];
    const liveBelt = new Map<string, AsteroidData>();
    bindAsteroidFieldApply({
      readBelt: () => [...liveBelt.values()],
      onCreated: (row) => {
        liveBelt.set(row.id, row);
      },
      onUpdated: () => {},
      onDestroyed: () => {},
      onReconciled: (id) => {
        liveBelt.delete(id);
        removed.push(id);
      },
    });
    const first = captureSnapshot(snapshotFixture());
    const firstPilot = first.entities[1];
    assert.ok(firstPilot, 'first pilot entity');
    firstPilot.harpoonTargetId = 'asteroid-1';
    firstPilot.harpoonLatchPos = { x: 1, y: 2 };
    firstPilot.towCable = { targetId: 'asteroid-1', restLength: 88 };
    firstPilot.name = 'Runtime pilot'; // Display names are not session identities.
    firstPilot.kitId = 'hauler';
    ws.receive('snapshot', new SnapshotEncoder(first).encode(1));
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.harpoonTargetId
    ).toBe('asteroid-1');
    // The cable the server row carries is the cable this client's hull holds.
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.towCable
    ).toEqual({ targetId: 'asteroid-1', restLength: 88 });
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toEqual([
      { type: 'snapshotAck', data: { sequence: 1 } },
    ]);
    const next = captureSnapshot(snapshotFixture(1));
    next.asteroids = [];
    next.loot = [];
    next.entities.pop();
    const nextPilot = next.entities[1];
    assert.ok(nextPilot, 'next pilot entity');
    delete nextPilot.kitId;
    nextPilot.name = 'Renamed pilot';
    const delta = new SnapshotEncoder(next).encode(2, { sequence: 1, state: first });
    ws.receive('snapshot', { ...delta, sequence: 8 });
    expect(manager.getAllPlayers()).toHaveLength(10);
    expect(LootField.getInstance().getAll()).toHaveLength(15);
    expect(ws.sent.filter((m) => m.type === 'snapshotResync')).toHaveLength(1);
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toHaveLength(1);
    expect(errorLog).toHaveBeenCalledWith(
      'STATE',
      'snapshot_rejected',
      expect.any(Error),
      expect.objectContaining({
        lastAcceptedSequence: 1,
        expectedSequence: 2,
        receivedSequence: 8,
        receivedKind: delta.kind,
      })
    );
    ws.receive('snapshot', delta);
    expect(manager.getAllPlayers()).toHaveLength(9);
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.harpoonTargetId
    ).toBeNull();
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.harpoonLatchPos
    ).toBeUndefined();
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.towCable
    ).toBeNull();
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.kitId
    ).toBe('scout');
    expect(manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.name).toBe(
      'Renamed pilot'
    );
    expect(removed).toHaveLength(80);
    expect(LootField.getInstance().getAll()).toEqual([]);
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toEqual([
      { type: 'snapshotAck', data: { sequence: 1 } },
      { type: 'snapshotAck', data: { sequence: 2 } },
    ]);
    ws.receive('snapshot', new SnapshotEncoder(first).encode(20));
    expect(manager.getAllPlayers()).toHaveLength(10);
    expect(LootField.getInstance().getAll()).toEqual(first.loot);
    expect(ws.sent.filter((message) => message.type === 'snapshotAck').at(-1)).toEqual({
      type: 'snapshotAck',
      data: { sequence: 20 },
    });
  });

  test('a decoded world earns no application credit when a snapshot consumer fails', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const ws = await connect();
    acknowledge(ws);
    const first = captureSnapshot(snapshotFixture());
    ws.receive('snapshot', new SnapshotEncoder(first).encode(1));
    bindAsteroidFieldApply({
      readBelt: () => first.asteroids,
      onCreated: () => {},
      onUpdated: () => {},
      onDestroyed: () => {},
      onReconciled: () => {
        throw new Error('Unable to reconcile a visible asteroid');
      },
    });
    const next = captureSnapshot(snapshotFixture(1));
    next.asteroids = [];
    ws.receive('snapshot', new SnapshotEncoder(next).encode(2, { sequence: 1, state: first }));
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toEqual([
      { type: 'snapshotAck', data: { sequence: 1 } },
    ]);
    expect(ws.sent.filter((message) => message.type === 'snapshotResync')).toHaveLength(1);
    unbindAsteroidFieldApply();
    ws.receive('snapshot', new SnapshotEncoder(next).encode(3));
    expect(ws.sent.filter((message) => message.type === 'snapshotAck').at(-1)).toEqual({
      type: 'snapshotAck',
      data: { sequence: 3 },
    });
  });

  test('join snapshots replace cold, warm and restarted asteroid fields without initialization requests', async () => {
    const belt = new Map<string, Roid>();
    function create(row: AsteroidData) {
      belt.set(row.id, new Roid(row));
    }
    bindAsteroidFieldApply({
      readBelt: () => [...belt.values()],
      onCreated: create,
      onUpdated: (id, row, tick) => {
        const rock = belt.get(id);
        if (rock) {
          applyAsteroidRow(rock, row);
          posed.set(id, { position: row.position, tick });
        }
      },
      onDestroyed: (event) => belt.delete(event.asteroidId),
      onReconciled: (id) => belt.delete(id),
    });
    // Rock motion owns the pose; the field hands it each warm row's pose and tick.
    const posed = new Map<string, { position: AsteroidData['position']; tick: number }>();
    let ws = await connect();
    acknowledge(ws);
    const first = captureSnapshot(snapshotFixture());
    const firstRock = first.asteroids[0];
    assert.ok(firstRock);
    first.asteroids = [firstRock];
    ws.receive('snapshot', new SnapshotEncoder(first).encode(1));
    expect([...belt.keys()]).toEqual([firstRock.id]);
    const warmRock = belt.get(firstRock.id);
    const retainedPickup = SatellitePickupManager.getInstance().getAll()[0];
    const retainedLoot = LootField.getInstance().getAll();

    ws.close();
    ws = await connect();
    acknowledge(ws);
    expect(belt.get(firstRock.id)).toBe(warmRock);
    expect(SatellitePickupManager.getInstance().getAll()[0]).toBe(retainedPickup);
    expect(LootField.getInstance().getAll()).toEqual(retainedLoot);
    const moved = captureSnapshot(first);
    const movedRock = moved.asteroids[0];
    assert.ok(movedRock);
    movedRock.position = { x: 240, y: -120 };
    ws.receive('snapshot', new SnapshotEncoder(moved).encode(1));
    expect(belt.get(firstRock.id)).toBe(warmRock);
    expect(posed.get(firstRock.id)).toEqual({
      position: { x: 240, y: -120 },
      tick: moved.gameTime,
    });

    // A fresh process starts sequence 1 with a different nearby sector.
    ws.close();
    ws = await connect();
    acknowledge(ws);
    const restarted = captureSnapshot(first);
    restarted.asteroids = [{ ...firstRock, id: 'new-sector-rock', position: { x: -400, y: 200 } }];
    ws.receive('snapshot', new SnapshotEncoder(restarted).encode(1));
    expect([...belt.keys()]).toEqual(['new-sector-rock']);
    expect(belt.get('new-sector-rock')?.position).toEqual({ x: -400, y: 200 });

    const empty = captureSnapshot(restarted);
    empty.asteroids = [];
    ws.receive('snapshot', new SnapshotEncoder(empty).encode(2, { sequence: 1, state: restarted }));
    expect([...belt.keys()]).toEqual([]);
    expect(ws.sent.filter((message) => message.type === 'initAsteroids')).toEqual([]);
    expect(ws.sent.filter((message) => message.type === 'snapshotResync')).toEqual([]);
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toEqual([
      { type: 'snapshotAck', data: { sequence: 1 } },
      { type: 'snapshotAck', data: { sequence: 2 } },
    ]);
  });

  test('create batches reject incomplete and invalid rows before constructing fragments', async () => {
    const ws = await connect();
    acknowledge(ws);
    const created = vi.fn();
    bindAsteroidFieldApply({
      readBelt: () => [],
      onCreated: created,
      onUpdated: () => {},
      onDestroyed: () => {},
      onReconciled: () => {},
    });
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const fragment = snapshotFixture().asteroids[0];
    assert.ok(fragment);
    const complete = { ...fragment, id: 'fragment', ore: 'metal', surveyedBy: ['scout'] };
    ws.receive('asteroidCreateBatch', {
      asteroids: [
        { id: 'incomplete' },
        { ...fragment, id: 'invalid', material: 'plasma' },
        complete,
      ],
    });
    expect(created).toHaveBeenCalledExactlyOnceWith(complete, expect.any(Number));
    expect(error).toHaveBeenCalledWith(
      'NETWORK',
      'Rejected invalid asteroid create row',
      undefined,
      { asteroidId: 'incomplete' }
    );
    expect(error).toHaveBeenCalledWith(
      'NETWORK',
      'Rejected invalid asteroid create row',
      undefined,
      { asteroidId: 'invalid' }
    );
    LootField.getInstance().applySnapshot(snapshotFixture().loot);
    SatellitePickupManager.getInstance().syncFromServer(snapshotFixture().satellitePickups ?? []);
    manager.disconnect({ newSession: true });
    expect(LootField.getInstance().getAll()).toEqual([]);
    expect(SatellitePickupManager.getInstance().getAll()).toEqual([]);
  });

  test('pickup ownership and asteroid metadata reconcile in real managers', async () => {
    const ws = await connect();
    acknowledge(ws);
    const belt = new Map<string, Roid>();
    function create(row: AsteroidData) {
      const roid = new Roid(row);
      belt.set(row.id, roid);
    }
    bindAsteroidFieldApply({
      readBelt: () => [...belt.values()],
      onCreated: create,
      onUpdated: (id, row) => {
        const rock = belt.get(id);
        if (rock) {
          applyAsteroidRow(rock, row);
        }
      },
      onDestroyed: (event) => {
        belt.delete(event.asteroidId);
      },
      onReconciled: (id) => {
        belt.delete(id);
      },
    });
    const first = captureSnapshot(snapshotFixture());
    ws.receive('snapshot', new SnapshotEncoder(first).encode(1));
    const pickups = SatellitePickupManager.getInstance();
    expect(pickups.getAll()).toHaveLength(6);
    expect(pickups.get('pickup-0')?.ownerId).toBe('pilot-0');
    const next = captureSnapshot(snapshotFixture(70));
    const damagedPickup = next.satellitePickups[0];
    assert.ok(damagedPickup, 'damaged pickup');
    damagedPickup.health = 25;
    const nextAsteroid = next.asteroids[0];
    assert.ok(nextAsteroid, 'next asteroid');
    nextAsteroid.material = 'rubble';
    nextAsteroid.vertices = 3;
    nextAsteroid.offsets = [0.7, 1.2, 0.8];
    nextAsteroid.jaggedness = 0.9;
    ws.receive('snapshot', new SnapshotEncoder(next).encode(2, { sequence: 1, state: first }));
    expect(pickups.get('pickup-0')?.ownerId).toBeNull();
    expect(pickups.get('pickup-0')?.health).toBe(25);
    expect(belt.get('asteroid-0')).toMatchObject({
      material: 'rubble',
      offsets: [0.7, 1.2, 0.8],
      vertices: 3,
      jaggedness: 0.9,
    });
    // A rejoin starts a new sequence and reconstructs ownership even after local caches were lost.
    manager.initializeAsteroidSync(true);
    acknowledge(ws);
    pickups.clear();
    ws.receive('snapshot', new SnapshotEncoder(first).encode(1));
    expect(pickups.get('pickup-0')?.ownerId).toBe('pilot-0');
  });

  test('local Hauler prediction follows authoritative attach and release snapshots', async () => {
    setSelectedShipKitId('hauler');
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 500, y: 100 },
      kitId: 'hauler',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    const zero = captureSnapshot(snapshotFixture());
    const zeroEntity = zero.entities[0];
    assert.ok(zeroEntity, 'zero snapshot entity');
    zeroEntity.id = ACCEPTED_PILOT_ID;
    zeroEntity.kitId = 'hauler';
    Object.assign(zeroEntity, {
      harpoonTargetId: 'asteroid-1',
      harpoonLatchPos: { x: 1, y: 2 },
      abilityActiveFrames: 30,
      abilityCooldownFrames: 80,
    });
    ws.receive('snapshot', new SnapshotEncoder(zero).encode(1));
    expect(player.ship.harpoonTargetId).toBe('asteroid-1');
    expect(player.ship.harpoonLatchPos).toEqual({ x: 1, y: 2 });
    expect(player.ship.abilityActiveFrames).toBe(30);
    const active = captureSnapshot(zero);
    const activeEntity = active.entities[0];
    assert.ok(activeEntity, 'active snapshot entity');
    Object.assign(activeEntity, {
      harpoonTargetId: 'asteroid-1',
      harpoonLatchPos: { x: 3, y: 4 },
      abilityActiveFrames: 28,
      abilityCooldownFrames: 78,
    });
    ws.receive('snapshot', new SnapshotEncoder(active).encode(2));
    expect(player.ship.harpoonTargetId).toBe('asteroid-1');
    expect(player.ship.harpoonLatchPos).toEqual({ x: 3, y: 4 });
    expect(player.ship.abilityActiveFrames).toBe(28);
    const released = captureSnapshot(active);
    const releasedEntity = released.entities[0];
    assert.ok(releasedEntity, 'released entity');
    releasedEntity.harpoonTargetId = null;
    delete releasedEntity.harpoonLatchPos;
    releasedEntity.abilityActiveFrames = 0;
    ws.receive('snapshot', new SnapshotEncoder(released).encode(3));
    expect(player.ship.harpoonTargetId).toBeNull();
    expect(player.ship.harpoonLatchPos).toBeUndefined();
    expect(player.ship.abilityActiveFrames).toBe(0);
  });

  test('a stale snapshot preserves predicted Mineral Scan until the server echo, then accepts its end', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 500, y: 100 },
      kitId: 'scout',
      combatNetwork: manager.combatNetwork,
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    const zero = captureSnapshot(snapshotFixture());
    const zeroEntity = zero.entities[0];
    assert.ok(zeroEntity, 'zero snapshot entity');
    zeroEntity.id = ACCEPTED_PILOT_ID;
    zeroEntity.kitId = 'scout';
    zeroEntity.abilityCooldownFrames = 0;
    ws.receive('snapshot', new SnapshotEncoder(zero).encode(1));
    player.ship.scoutUtility = 'mineral_scan';
    expect(player.ship.activateAbility()).toBe(true);
    expect(ws.sent.at(-1)?.type).toBe('useAbility');
    expect(player.ship.abilityActiveFrames).toBe(SHIP_ABILITY.SCAN_FRAMES);
    const stale = captureSnapshot(zero);
    const staleEntity = stale.entities[0];
    assert.ok(staleEntity, 'stale snapshot entity');
    staleEntity.abilityCooldownFrames = 0;
    ws.receive('snapshot', new SnapshotEncoder(stale).encode(2));
    expect(player.ship.abilityCooldownFrames).toBe(SHIP_ABILITY.COOLDOWN_FRAMES.scout);
    expect(player.ship.abilityActiveFrames).toBe(SHIP_ABILITY.SCAN_FRAMES);
    const echoed = captureSnapshot(stale);
    const echoedEntity = echoed.entities[0];
    assert.ok(echoedEntity, 'echoed snapshot entity');
    echoedEntity.abilityCooldownFrames = SHIP_ABILITY.COOLDOWN_FRAMES.scout - 4;
    echoedEntity.abilityActiveFrames = SHIP_ABILITY.SCAN_FRAMES - 4;
    ws.receive('snapshot', new SnapshotEncoder(echoed).encode(3));
    expect(player.ship.abilityCooldownFrames).toBe(SHIP_ABILITY.COOLDOWN_FRAMES.scout - 4);
    expect(player.ship.abilityActiveFrames).toBe(SHIP_ABILITY.SCAN_FRAMES - 4);
    const ended = captureSnapshot(echoed);
    const endedEntity = ended.entities[0];
    assert.ok(endedEntity, 'ended snapshot entity');
    endedEntity.abilityCooldownFrames =
      SHIP_ABILITY.COOLDOWN_FRAMES.scout - SHIP_ABILITY.SCAN_FRAMES;
    endedEntity.abilityActiveFrames = 0;
    ws.receive('snapshot', new SnapshotEncoder(ended).encode(4));
    expect(player.ship.abilityActiveFrames).toBe(0);
  });

  test.each(['downed', 'exploding', 'locally predicted death'])(
    'a Scan rejected during %s stays cancelled through respawn',
    async (death) => {
      vi.spyOn(Date, 'now').mockReturnValue(123_000);
      const player = createPlayer({
        name: 'Runtime pilot',
        type: 'local',
        position: { x: 500, y: 100 },
        kitId: 'scout',
        combatNetwork: manager.combatNetwork,
      });
      vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
      const ws = await connect();
      acknowledge(ws);
      const ready = captureSnapshot(snapshotFixture());
      const readyEntity = ready.entities[0];
      assert.ok(readyEntity, 'ready snapshot entity');
      readyEntity.id = ACCEPTED_PILOT_ID;
      readyEntity.kitId = 'scout';
      ws.receive('snapshot', new SnapshotEncoder(ready).encode(1));
      player.ship.scoutUtility = 'mineral_scan';
      expect(player.ship.activateAbility()).toBe(true);
      expect(ws.sent.at(-1)?.type).toBe('useAbility');
      expect(scanCameraZoom(player.ship, 800, 1094)).toBeLessThan(1);

      if (death === 'locally predicted death') {
        // Death and respawn may happen between received snapshots.
        player.ship.takeDamage(player.ship.maxHealth);
      } else {
        // The server rejects the in-flight request after the pilot dies,
        // so it never starts either authoritative ability timer.
        const rejected = captureSnapshot(ready);
        const rejectedEntity = rejected.entities[0];
        assert.ok(rejectedEntity, 'rejected snapshot entity');
        rejectedEntity.health = 0;
        rejectedEntity.exploding = death === 'exploding';
        rejectedEntity.downedUntil = death === 'downed' ? 183_000 : null;
        ws.receive('snapshot', new SnapshotEncoder(rejected).encode(2));
        expect(player.ship.abilityActiveFrames).toBe(0);
        expect(player.ship.abilityCooldownFrames).toBe(0);
      }
      expect(player.ship.health).toBe(0);
      expect(scanCameraZoom(player.ship, 800, 1094)).toBe(1);
      for (let frame = 0; frame < SHIP_ABILITY.SCAN_FRAMES; frame++) {
        player.ship.updateLifecycle();
      }

      const revived = captureSnapshot(ready);
      const revivedEntity = revived.entities[0];
      assert.ok(revivedEntity, 'respawn snapshot entity');
      revivedEntity.spawnProtectionTimer = 60;
      ws.receive('snapshot', new SnapshotEncoder(revived).encode(3));
      expect(player.ship.health).toBe(player.ship.maxHealth);
      expect(player.ship.exploding).toBe(false);
      expect(player.ship.abilityActiveFrames).toBe(0);
      expect(player.ship.abilityCooldownFrames).toBe(0);
      expect(scanCameraZoom(player.ship, 800, 1094)).toBe(1);
      expect(player.ship.activateAbility()).toBe(true);
      expect(player.ship.abilityActiveFrames).toBe(SHIP_ABILITY.SCAN_FRAMES);
    }
  );

  test('a probe miss snapshot keeps the Scout ability ready', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 500, y: 100 },
      kitId: 'scout',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    const zero = captureSnapshot(snapshotFixture());
    const zeroEntity = zero.entities[0];
    assert.ok(zeroEntity, 'zero snapshot entity');
    zeroEntity.id = ACCEPTED_PILOT_ID;
    zeroEntity.kitId = 'scout';
    zeroEntity.equipment = ['survey_probe'];
    zeroEntity.scoutUtility = 'survey_probe';
    zeroEntity.abilityCooldownFrames = 0;
    ws.receive('snapshot', new SnapshotEncoder(zero).encode(1));
    player.ship.scoutUtility = 'survey_probe';
    player.ship.abilityCooldownFrames = SHIP_ABILITY.COOLDOWN_FRAMES.scout;
    const miss = captureSnapshot(zero);
    const missEntity = miss.entities[0];
    assert.ok(missEntity, 'miss snapshot entity');
    missEntity.abilityCooldownFrames = 0;
    ws.receive('snapshot', new SnapshotEncoder(miss).encode(2));
    expect(player.ship.abilityCooldownFrames).toBe(0);
  });

  test('unacked Hauler tow survives an empty-belt snapshot while the held rock remains', async () => {
    setSelectedShipKitId('hauler');
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 500, y: 100 },
      kitId: 'hauler',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    const ws = await connect();
    acknowledge(ws);
    const zero = captureSnapshot(snapshotFixture());
    const zeroEntity = zero.entities[0];
    assert.ok(zeroEntity, 'zero snapshot entity');
    zeroEntity.id = ACCEPTED_PILOT_ID;
    zeroEntity.kitId = 'hauler';
    ws.receive('snapshot', new SnapshotEncoder(zero).encode(1));
    publishHarpoonField([{ id: 'asteroid-1', position: { x: 1, y: 2 }, velocity: { x: 0, y: 0 } }]);
    Object.assign(player.ship, {
      harpoonTargetId: 'asteroid-1',
      harpoonLatchPos: { x: 1, y: 2 },
      abilityActiveFrames: 30,
      abilityCooldownFrames: 80,
    });
    manager.sendMessage({ type: 'useAbility', id: manager.getLocalPlayerId(), data: {} });
    const emptyBelt = captureSnapshot(zero);
    emptyBelt.asteroids = [];
    ws.receive('snapshot', new SnapshotEncoder(emptyBelt).encode(2));
    expect(player.ship.harpoonTargetId).toBe('asteroid-1');
    expect(player.ship.harpoonLatchPos).toEqual({ x: 1, y: 2 });
  });

  test('socket closure releases the contour and resume stays unlocked', async () => {
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 500, y: 100 },
      kitId: 'scout',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    vi.spyOn(PlayerManager.getInstance(), 'getLocalShip').mockReturnValue(player.ship);
    let ws = await connect();
    acknowledge(ws);
    player.ship.contourLock = { height: 0.08, direction: 1 };

    ws.close();
    expect(player.ship.contourLock).toBeNull();
    ws = await connect();
    acknowledge(ws);
    expect(player.ship.contourLock).toBeNull();
    const snapshot = captureSnapshot(snapshotFixture());
    const entity = snapshot.entities[0];
    assert.ok(entity);
    entity.id = ACCEPTED_PILOT_ID;
    delete entity.contourLock;
    entity.playerMotion = { epoch: 1, mode: 'free', ack: 0 };
    ws.receive('snapshot', new SnapshotEncoder(snapshot).encode(1));
    expect(player.ship.contourLock).toBeNull();
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toEqual([
      { type: 'snapshotAck', data: { sequence: 1 } },
    ]);
  });

  test('socket-flap Hauler visuals clear on an authoritative release', async () => {
    setSelectedShipKitId('hauler');
    const player = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 500, y: 100 },
      kitId: 'hauler',
    });
    vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(player);
    let ws = await connect();
    acknowledge(ws);
    const active = captureSnapshot(snapshotFixture());
    const reconnectedActiveEntity = active.entities[0];
    assert.ok(reconnectedActiveEntity, 'reconnected active entity');
    Object.assign(reconnectedActiveEntity, {
      id: ACCEPTED_PILOT_ID,
      kitId: 'hauler',
      harpoonTargetId: 'asteroid-1',
      harpoonLatchPos: { x: 1, y: 2 },
      abilityActiveFrames: 3,
    });
    ws.receive('snapshot', new SnapshotEncoder(active).encode(1));
    ws.close(); // Actual onclose resets the socket's authority acknowledgment.
    ws = await connect();
    acknowledge(ws);
    const zero = captureSnapshot(active);
    const zeroActiveEntity = zero.entities[0];
    assert.ok(zeroActiveEntity, 'zero active entity');
    zeroActiveEntity.abilityActiveFrames = 0;
    zeroActiveEntity.harpoonTargetId = null;
    delete zeroActiveEntity.harpoonLatchPos;
    ws.receive('snapshot', new SnapshotEncoder(zero).encode(1));
    expect(player.ship.harpoonTargetId).toBeNull();
    expect(player.ship.harpoonLatchPos).toBeUndefined();
    // A warm prediction also stops immediately when the server releases it.
    Object.assign(player.ship, {
      harpoonTargetId: 'asteroid-1',
      harpoonLatchPos: { x: 1, y: 2 },
    });
    const removed = captureSnapshot(zero);
    removed.asteroids = removed.asteroids.filter((rock) => rock.id !== 'asteroid-1');
    const removedEntity = removed.entities[0];
    assert.ok(removedEntity, 'removed target entity');
    removedEntity.harpoonTargetId = null;
    delete removedEntity.harpoonLatchPos;
    ws.receive('snapshot', new SnapshotEncoder(removed).encode(4));
    expect(player.ship.harpoonTargetId).toBeNull();
    expect(player.ship.harpoonLatchPos).toBeUndefined();
    expect(ws.sent.filter((message) => message.type === 'useAbility')).toHaveLength(0);
  });

  test('rejoin acknowledges in-flight worlds while gameplay waits for its fresh baseline', async () => {
    const ws = await connect();
    acknowledge(ws);
    const state = captureSnapshot(snapshotFixture());
    ws.receive('snapshot', new SnapshotEncoder(state).encode(15));
    manager.initializeAsteroidSync(true);
    // The previous server session sent this before processing our join. It
    // arrives during the round trip, before the ordered new-session ack.
    const queued = captureSnapshot(snapshotFixture(1));
    const queuedPilot = queued.entities[1];
    assert.ok(queuedPilot, 'queued pilot entity');
    queuedPilot.health = 23;
    ws.receive('snapshot', new SnapshotEncoder(queued).encode(16, { sequence: 15, state }));
    expect(ws.close).not.toHaveBeenCalled();
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.health
    ).toBe(23);
    expect(ws.sent.filter((message) => message.type === 'snapshotAck').at(-1)).toEqual({
      type: 'snapshotAck',
      data: { sequence: 16 },
    });
    expect(manager.sendMessage({ type: 'useAbility', id: 'pilot-1', data: {} })).toBe(false);
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(state).encode(17));
    const statePilot = state.entities[1];
    assert.ok(statePilot, 'state pilot entity');
    expect(
      manager.getAllPlayers().find((candidate) => candidate.id === 'pilot-1')?.ship.health
    ).toBe(statePilot.health);
    expect(ws.close).not.toHaveBeenCalled();
    expect(ws.sent.filter((message) => message.type === 'snapshotAck').at(-1)).toEqual({
      type: 'snapshotAck',
      data: { sequence: 17 },
    });
  });

  test('rejoin can recover a rejected queued world while gameplay is waiting for joined', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const ws = await connect();
    acknowledge(ws);
    const state = captureSnapshot(snapshotFixture());
    ws.receive('snapshot', new SnapshotEncoder(state).encode(15));
    manager.initializeAsteroidSync(true);
    const queued = new SnapshotEncoder(state).encode(16, { sequence: 15, state });
    assert.equal(queued.kind, 'delta');
    ws.receive('snapshot', { ...queued, baseline: 14 });
    expect(ws.sent.filter((message) => message.type === 'snapshotAck')).toEqual([
      { type: 'snapshotAck', data: { sequence: 15 } },
    ]);
    expect(ws.sent.filter((message) => message.type === 'snapshotResync')).toEqual([
      { type: 'snapshotResync', data: {} },
    ]);
    expect(manager.sendMessage({ type: 'useAbility', id: 'pilot-1', data: {} })).toBe(false);
    acknowledge(ws);
    ws.receive('snapshot', new SnapshotEncoder(state).encode(17));
    expect(ws.sent.filter((message) => message.type === 'snapshotAck').at(-1)).toEqual({
      type: 'snapshotAck',
      data: { sequence: 17 },
    });
    expect(ws.close).not.toHaveBeenCalled();
  });

  test('same-socket world recovery keeps the chart while explicit chart loss restarts its authority', async () => {
    const ws = await connect();
    acknowledge(ws);
    const state = snapshotFixture();
    const actor = state.entities[0];
    assert(actor);
    actor.id = ACCEPTED_PILOT_ID;
    state.entities = [actor];
    state.exploration = [{ id: '0,0', bits: `01${'00'.repeat(31)}` }];
    ws.receive('snapshot', new SnapshotEncoder(state).encode(1));
    const received = getWorldExploration();
    expect(received).toEqual(state.exploration);
    expect(isAtlasSyncing()).toBe(false);
    expect(manager.sendSnapshotResync()).toBe(true);
    expect(getWorldExploration()).toBe(received);
    expect(manager.sendSnapshotResync({ atlas: 'reset' })).toBe(true);
    expect(ws.sent.at(-1)).toEqual({ type: 'snapshotResync', data: { atlas: 'reset' } });
    expect(getWorldExploration()).toEqual([]);
    expect(isAtlasSyncing()).toBe(true);
    ws.receive('snapshot', new SnapshotEncoder(state).encode(2));
    expect(getWorldExploration()).toEqual(state.exploration);
    expect(isAtlasSyncing()).toBe(false);
  });

  test('a saved pilot keeps its one guest key through a resume and an older atlas server’s acknowledgment', async () => {
    let monotonic = 0;
    const engine = new GameEngine(
      82,
      new ServerClock({ wallNow: () => 1_700_000_000_000, monotonicNow: () => monotonic })
    );
    const broadcaster = new GameStateBroadcaster(engine);
    const handler = new MessageHandler(engine, broadcaster);
    const serverSocket = new RecordingSocket();
    try {
      let ws = await connect();
      const firstJoin = ws.sent.filter((message) => message.type === 'join').at(-1);
      assert(firstJoin);
      const key = firstJoin.data?.resumeToken;
      assert(key !== undefined);
      // The key was stored before the join left.
      expect(readStoredResumeToken() === key).toBe(true);
      handler.handleMessage(firstJoin, serverSocket);
      const original = serverSocket.lastReceived('joined')?.data;
      assert(
        original !== null &&
          typeof original === 'object' &&
          'resumeToken' in original &&
          'id' in original &&
          typeof original.id === 'string'
      );
      // The server made the pilot's public id; the page session id is not it.
      expect(original.id).not.toBe(firstJoin.id);
      expect(original.resumeToken === key).toBe(true);
      ws.receive('joined', original);
      expect(manager.getLocalPlayerId()).toBe(original.id);
      // It banks a score, so it is saved and outlives its grace.
      engine.pilotLedger.awardPoints(original.id, 10);
      manager.disconnect();
      engine.pilotSessions.transportClosed(serverSocket);
      monotonic = 3000;
      engine.advanceOneFrame();
      ws = await connect();
      const resumedSocket = new RecordingSocket();
      const resume = ws.sent.filter((message) => message.type === 'join').at(-1);
      assert(resume);
      expect(resume.data?.resumeToken === key).toBe(true);
      handler.handleMessage(resume, resumedSocket);
      const actual = resumedSocket.lastReceived('joined')?.data;
      assert(
        actual !== null &&
          typeof actual === 'object' &&
          'resumeToken' in actual &&
          'id' in actual &&
          'explorationVersion' in actual
      );
      expect(actual.id).toBe(original.id);
      expect(actual.resumeToken === key).toBe(true);
      const { explorationVersion: _olderServer, ...oldAcknowledgment } = actual;
      ws.receive('joined', oldAcknowledgment);
      expect(manager.isConnected).toBe(false);
      expect(readStoredResumeToken() === key).toBe(true);
      expect(ws.sent.some((message) => message.type === 'snapshotAck')).toBe(false);
      expect(ws.sent.some((message) => message.type === 'setScoutUtility')).toBe(false);
      ws = await connect();
      expect(ws.sent.find((message) => message.type === 'join')?.data?.resumeToken === key).toBe(
        true
      );
    } finally {
      broadcaster.stopPeriodicBroadcast();
      engine.stopGameLoop();
    }
  });

  test('a full server keeps a returning pilot’s credential, and the next Enter Universe resumes its banked score', async () => {
    let monotonic = 0;
    const engine = new GameEngine(
      82,
      new ServerClock({ wallNow: () => 1_700_000_000_000, monotonicNow: () => monotonic })
    );
    const broadcaster = new GameStateBroadcaster(engine);
    const handler = new MessageHandler(engine, broadcaster);
    const unmountStatus = mountNetworkStatus();
    // Enter Universe, as GameController.startGame runs it: a new session id,
    // a fresh socket and one join that settles when the world arrives or fails.
    async function enterUniverse() {
      manager.disconnect({ newSession: true });
      const connecting = manager.connect();
      const socket = Transport.latest;
      socket.onopen?.();
      await connecting;
      manager.setLocalPlayerName('Runtime pilot');
      const joined = manager.joinAndWaitForWorld();
      const join = socket.sent.filter((message) => message.type === 'join').at(-1);
      assert(join, 'Enter Universe sends a join');
      return { socket, join, joined };
    }
    // Relay the server's answer to a join, as the wire would carry it.
    function relayAnswer(from: RecordingSocket, to: Transport) {
      const frame = from.sent[from.inbox.findIndex((message) => message.type !== 'snapshot')];
      assert(frame !== undefined, 'the server answered the join');
      to.receiveRaw(frame);
    }
    try {
      // A fresh world knows no key, so this browser's key makes a new pilot.
      const ws = await connect();
      const firstJoin = ws.sent.filter((message) => message.type === 'join').at(-1);
      assert(firstJoin);
      const firstSocket = new RecordingSocket();
      handler.handleMessage(firstJoin, firstSocket);
      relayAnswer(firstSocket, ws);
      const token = readStoredResumeToken();
      assert(token !== undefined, 'the first join stored a resume token');
      const pilot = engine.getPlayerBySocket(firstSocket);
      assert(pilot, 'the pilot is online');
      pilot.score = 4321;

      // The pilot closes the tab; its grace runs out and the server keeps
      // only the saved pilot, banked score included.
      manager.disconnect();
      engine.pilotSessions.transportClosed(firstSocket);
      monotonic = 3000;
      engine.advanceOneFrame();
      expect(engine.getPlayerCount()).toBe(0);

      // Meanwhile the crew fills every motion session the server has.
      for (let seat = 0; seat < PLAYER_MOTION.maxSessions; seat++) {
        const socket = new RecordingSocket();
        const crew = engine.addPlayer(`crew-${seat}`, `Crew ${seat}`, socket, { x: 0, y: 0 });
        expect(engine.pilotSessions.register({ actor: crew, socket }).ok).toBe(true);
      }

      const refused = await enterUniverse();
      expect(refused.join.data?.resumeToken === token).toBe(true);
      const refusedSocket = new RecordingSocket();
      handler.handleMessage(refused.join, refusedSocket);
      setSound(true);
      const played: string[] = [];
      vi.spyOn(Sound.prototype, 'play').mockImplementation(function (this: Sound) {
        played.push(this.src);
        return Promise.resolve();
      });
      vi.spyOn(Sound.prototype, 'playNote').mockImplementation(function (this: Sound) {
        played.push(this.src);
        return true;
      });
      const errors = vi.spyOn(logger, 'error');
      const warnings = vi.spyOn(logger, 'warn');
      const joinFailures = vi.spyOn(clientPerformance, 'joinFailed');
      const refusedJoins = vi.spyOn(clientPerformance, 'joinRefused');
      relayAnswer(refusedSocket, refused.socket);
      setSound(false);

      // The refusal kept the key valid, so the browser keeps it, returns to
      // the title screen and offers a retry.
      expect(readStoredResumeToken() === token).toBe(true);
      await expect(refused.joined).resolves.toBe(false);
      expect(refusedSocket.lastReceived('resumeRefused')?.data).toEqual({ reason: 'capacity' });
      expect(readNetworkStatus()?.message).toBe(RESUME_REFUSED_BANNER_TEXT.capacity);
      // The refusal arrives before any world, yet its loss cue still sounds,
      // and a retry the server invited is not logged as a failed join.
      expect(played.filter((src) => CONNECTION_LOST_SOUND_PATH_PATTERN.test(src))).toHaveLength(1);
      expect(errors).not.toHaveBeenCalledWith(
        'NETWORK',
        'Failed to complete server join',
        expect.anything()
      );
      expect(warnings).toHaveBeenCalledWith('NETWORK', 'Displayed permanent disconnect banner', {
        reason: 'Resume refused',
        refusal: 'capacity',
      });
      // Nor is it counted as a failed join: the attempt ends as a refusal.
      expect(joinFailures).not.toHaveBeenCalled();
      expect(refusedJoins).toHaveBeenCalledOnce();
      expect(engine.getPlayerCount()).toBe(PLAYER_MOTION.maxSessions);

      // A session frees up, and the next Enter Universe resumes the same pilot.
      engine.removePlayer('crew-0');
      const retry = await enterUniverse();
      expect(retry.join.data?.resumeToken === token).toBe(true);
      const resumedSocket = new RecordingSocket();
      handler.handleMessage(retry.join, resumedSocket);
      const resumed = resumedSocket.lastReceived('joined')?.data;
      assert(
        resumed !== null &&
          typeof resumed === 'object' &&
          'id' in resumed &&
          'resumeToken' in resumed &&
          typeof resumed.resumeToken === 'string'
      );
      expect(resumed.id).toBe(pilot.id);
      expect(resumed.resumeToken === token).toBe(true);
      expect(engine.getPlayerBySocket(resumedSocket)).toMatchObject({
        id: pilot.id,
        score: 4321,
      });
      retry.socket.receive('joined', resumed);
      expect(manager.getLocalPlayerId()).toBe(pilot.id);
      expect(readStoredResumeToken() === token).toBe(true);
    } finally {
      setSound(false);
      unmountStatus();
      manager.disconnect({ newSession: true });
      broadcaster.stopPeriodicBroadcast();
      engine.stopGameLoop();
    }
  });

  test('a first visit that leaves before it has progress saves nothing: a return within the holder window flies the same pilot, and a later one a fresh pilot under the same key, without an error', async ({
    onTestFinished,
  }) => {
    let monotonic = 0;
    const store = new WorldStore(':memory:');
    const engine = new GameEngine(
      82,
      new ServerClock({ wallNow: () => 1_700_000_000_000, monotonicNow: () => monotonic }),
      new InlineWorldPersistence(store)
    );
    const broadcaster = new GameStateBroadcaster(engine);
    const handler = new MessageHandler(engine, broadcaster);
    const unmountStatus = mountNetworkStatus();
    forgetFlownPilot(manager);
    // Enter Universe, as GameController.startGame runs it.
    async function enterUniverse() {
      manager.disconnect({ newSession: true });
      const connecting = manager.connect();
      const socket = Transport.latest;
      socket.onopen?.();
      await connecting;
      manager.setLocalPlayerName('Runtime pilot');
      void manager.joinAndWaitForWorld();
      const join = socket.sent.filter((message) => message.type === 'join').at(-1);
      assert(join, 'Enter Universe sends a join');
      return { socket, join };
    }
    // Everything the server sent this socket, joined and snapshots alike, as the wire carries it.
    function relayAll(from: RecordingSocket, to: Transport) {
      for (const frame of from.sent) {
        to.receiveRaw(frame);
      }
    }
    function joinedPilot(from: RecordingSocket) {
      const joined = from.lastReceived('joined')?.data;
      assert(
        joined !== null &&
          typeof joined === 'object' &&
          'id' in joined &&
          typeof joined.id === 'string' &&
          'resumeToken' in joined &&
          typeof joined.resumeToken === 'string'
      );
      return joined;
    }
    try {
      // A first visit: the browser's new key makes a pilot.
      const first = await enterUniverse();
      const key = first.join.data?.resumeToken;
      assert(typeof key === 'string', 'a first visit joins with the key it made');
      const firstSocket = new RecordingSocket();
      handler.handleMessage(first.join, firstSocket);
      const made = joinedPilot(firstSocket);
      expect(made.resumeToken === key).toBe(true);
      // Its world, applied by the page, marks the pilot unsaved.
      broadcaster.broadcastGameState();
      relayAll(firstSocket, first.socket);
      expect(manager.getLocalPlayerId()).toBe(made.id);
      expect(
        firstSocket.inbox.some(
          (message) =>
            message.type === 'snapshot' && JSON.stringify(message.data).includes('"unsaved":true')
        )
      ).toBe(true);

      // It banks nothing, the tab closes and its grace runs out: no row is
      // written, but the key still names the pilot in memory.
      manager.disconnect();
      engine.pilotSessions.transportClosed(firstSocket);
      monotonic = 3000;
      engine.advanceOneFrame();
      expect(engine.getPlayerCount()).toBe(0);
      engine.checkpointer.checkpoint();
      expect(store.loadPilots()).toEqual([]);
      const errors = vi.spyOn(logger, 'error');
      const back = await enterUniverse();
      const backSocket = new RecordingSocket();
      handler.handleMessage(back.join, backSocket);
      const same = joinedPilot(backSocket);
      expect(same.id).toBe(made.id);
      back.socket.receive('joined', same);
      expect(manager.getLocalPlayerId()).toBe(made.id);

      // It leaves again, and the holder window passes: now the key names nothing.
      manager.disconnect();
      engine.pilotSessions.transportClosed(backSocket);
      monotonic += PLAYER_MOTION.reconnectGraceMs;
      engine.advanceOneFrame();
      expect(engine.getPlayerCount()).toBe(0);
      monotonic += PILOT_HOLDER_MEMORY_MS;
      engine.advanceOneFrame();
      engine.checkpointer.checkpoint();
      expect(store.loadPilots()).toEqual([]);
      expect(
        engine.pilotSessions.resume({ token: key, socket: new RecordingSocket() })
      ).toMatchObject({ ok: false, refusal: 'unmatched' });

      // The same browser comes back with the same key: a fresh pilot, no error.
      // The page's ship (no canvas here) stands in for the one its world places.
      const ship = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
      const local = vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(ship);
      onTestFinished(() => local.mockRestore());
      const again = await enterUniverse();
      const joinFailures = vi.spyOn(clientPerformance, 'joinFailed');
      const refusedJoins = vi.spyOn(clientPerformance, 'joinRefused');
      expect(again.join.data?.resumeToken === key).toBe(true);
      const againSocket = new RecordingSocket();
      handler.handleMessage(again.join, againSocket);
      expect(againSocket.received('error')).toEqual([]);
      expect(againSocket.received('resumeRefused')).toEqual([]);
      const fresh = joinedPilot(againSocket);
      expect(fresh.id).not.toBe(made.id);
      expect(fresh.resumeToken === key).toBe(true);
      broadcaster.broadcastGameState();
      relayAll(againSocket, again.socket);
      expect(manager.getLocalPlayerId()).toBe(fresh.id);
      expect(readStoredResumeToken() === key).toBe(true);
      // Nothing saved was lost, so nothing says so.
      expect(readNetworkStatus()).toBeNull();
      expect(errors).not.toHaveBeenCalled();
      expect(joinFailures).not.toHaveBeenCalled();
      expect(refusedJoins).not.toHaveBeenCalled();
    } finally {
      unmountStatus();
      manager.disconnect({ newSession: true });
      broadcaster.stopPeriodicBroadcast();
      engine.stopGameLoop();
      store.close();
    }
  });

  test('a pilot the server saved only for its survey credit, lost to a world reset, comes back as a new pilot with the banner and pilot_replaced', async ({
    onTestFinished,
  }) => {
    const servers: { engine: GameEngine; broadcaster: GameStateBroadcaster; store: WorldStore }[] =
      [];
    function server() {
      const store = new WorldStore(':memory:');
      const engine = new GameEngine(
        82,
        new ServerClock({ wallNow: () => 1_700_000_000_000, monotonicNow: () => 0 }),
        new InlineWorldPersistence(store)
      );
      const broadcaster = new GameStateBroadcaster(engine);
      servers.push({ engine, broadcaster, store });
      return { engine, broadcaster, store, handler: new MessageHandler(engine, broadcaster) };
    }
    const unmountStatus = mountNetworkStatus();
    forgetFlownPilot(manager);
    async function enterUniverse() {
      manager.disconnect({ newSession: true });
      const connecting = manager.connect();
      const socket = Transport.latest;
      socket.onopen?.();
      await connecting;
      manager.setLocalPlayerName('Runtime pilot');
      void manager.joinAndWaitForWorld();
      const join = socket.sent.filter((message) => message.type === 'join').at(-1);
      assert(join, 'Enter Universe sends a join');
      return { socket, join };
    }
    // The wire between one page socket and one server socket: each call
    // carries what either side sent since the last, the page's snapshot
    // receipts included, so the server keeps sending worlds.
    function wire(page: Transport, socket: RecordingSocket, handler: MessageHandler) {
      let fromServer = 0;
      let fromPage = 0;
      return () => {
        for (; fromServer < socket.sent.length; fromServer++) {
          page.receiveRaw(socket.sent[fromServer] ?? '');
        }
        for (; fromPage < page.sent.length; fromPage++) {
          const message = page.sent[fromPage];
          if (message?.type === 'snapshotAck') {
            handler.handleMessage(message, socket);
          }
        }
      };
    }
    try {
      const first = server();
      const visit = await enterUniverse();
      const firstSocket = new RecordingSocket();
      first.handler.handleMessage(visit.join, firstSocket);
      const firstWire = wire(visit.socket, firstSocket, first.handler);
      firstWire();
      const pilot = first.engine.getPlayerBySocket(firstSocket);
      assert(pilot, 'the pilot is online');
      expect(manager.getLocalPlayerId()).toBe(pilot.id);
      // Nothing has saved the new pilot's key, so the page stores no release for it.
      expect(readStoredResumeProvenance()?.credentialReleaseId).toBeUndefined();
      // A Scout's survey earns credit on a rock's later delivery, and no score.
      const rock: AsteroidData = {
        id: 'surveyed-rock',
        position: { ...pilot.position },
        velocity: { x: 0, y: 0 },
        size: 25,
        material: 'metal',
        ore: 'metal',
        health: 75,
        maxHealth: 75,
        rotation: 0,
        angularVelocity: 0,
        jaggedness: 0.2,
        offsets: [1, 1, 1, 1],
        vertices: 4,
      };
      first.engine.asteroidLifecycle.insert(rock);
      first.engine.abilities.survey(pilot.id, pilot.position, [rock], 100);
      expect(pilot.score).toBe(0);
      first.engine.checkpointer.checkpoint();
      expect(first.store.loadPilots().map((row) => row.id)).toEqual([pilot.id]);
      // The page applies a world in which that pilot is saved.
      const worlds = firstSocket.inbox.length;
      first.broadcaster.broadcastGameState();
      firstWire();
      const saved = firstSocket.inbox
        .slice(worlds)
        .filter((message) => message.type === 'snapshot');
      expect(saved).toHaveLength(1);
      expect(readNetworkStatus()).toBeNull();
      // The world that shows it saved updates the stored provenance at once.
      const release = manager.getServerReleaseId();
      assert(release !== undefined);
      expect(readStoredResumeProvenance()).toMatchObject({
        credentialReleaseId: release,
        scoreReleaseId: release,
      });

      // The world is reset: the next server knows no key. The page's ship
      // (no canvas here) stands in for the one its world would place.
      const errors = vi.spyOn(logger, 'error');
      const ship = createPlayer({ name: 'Runtime pilot', type: 'local', position: { x: 0, y: 0 } });
      const local = vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(ship);
      onTestFinished(() => local.mockRestore());
      const reset = server();
      const back = await enterUniverse();
      const backSocket = new RecordingSocket();
      reset.handler.handleMessage(back.join, backSocket);
      wire(back.socket, backSocket, reset.handler)();
      expect(manager.getLocalPlayerId()).not.toBe(pilot.id);
      expect(readNetworkStatus()).toEqual({ message: PILOT_REPLACED_BANNER_TEXT });
      expect(errors).toHaveBeenCalledWith('NETWORK', 'pilot_replaced', expect.any(Error));
      // The server said so: the world the survey saved it in dropped the pilot's `unsaved` marker.
      expect(JSON.stringify(saved)).toContain('["unsaved"]');
    } finally {
      unmountStatus();
      manager.disconnect({ newSession: true });
      for (const { engine, broadcaster, store } of servers) {
        broadcaster.stopPeriodicBroadcast();
        engine.stopGameLoop();
        store.close();
      }
    }
  });

  test.for([
    { pilot: 'a saved pilot', progress: true, reported: true },
    { pilot: 'a new pilot nothing saved', progress: false, reported: false },
  ])(
    '$pilot whose socket drops after joined, before any world, and is lost to a world reset is reported: $reported',
    async ({ progress, reported }, { onTestFinished }) => {
      const servers: {
        engine: GameEngine;
        broadcaster: GameStateBroadcaster;
        store: WorldStore;
      }[] = [];
      function server() {
        const store = new WorldStore(':memory:');
        const engine = new GameEngine(
          82,
          new ServerClock({ wallNow: () => 1_700_000_000_000, monotonicNow: () => 0 }),
          new InlineWorldPersistence(store)
        );
        const broadcaster = new GameStateBroadcaster(engine);
        servers.push({ engine, broadcaster, store });
        return { engine, broadcaster, store, handler: new MessageHandler(engine, broadcaster) };
      }
      const unmountStatus = mountNetworkStatus();
      forgetFlownPilot(manager);
      async function enterUniverse() {
        manager.disconnect({ newSession: true });
        const connecting = manager.connect();
        const socket = Transport.latest;
        socket.onopen?.();
        await connecting;
        manager.setLocalPlayerName('Runtime pilot');
        void manager.joinAndWaitForWorld();
        const join = socket.sent.filter((message) => message.type === 'join').at(-1);
        assert(join, 'Enter Universe sends a join');
        return { socket, join };
      }
      try {
        const first = server();
        // An earlier page load made the pilot, and banked points when progress is asked for.
        const earlier = await enterUniverse();
        const earlierSocket = new RecordingSocket();
        first.handler.handleMessage(earlier.join, earlierSocket);
        const pilot = first.engine.getPlayerBySocket(earlierSocket);
        assert(pilot, 'the pilot is online');
        if (progress) {
          first.engine.pilotLedger.awardPoints(pilot.id, 10);
        }
        first.engine.checkpointer.checkpoint();
        expect(first.store.loadPilots().map((row) => row.id)).toEqual(progress ? [pilot.id] : []);
        manager.disconnect();
        first.engine.pilotSessions.transportClosed(earlierSocket);

        // This page load resumes it, and its socket drops after joined, before
        // the first world reaches it.
        forgetFlownPilot(manager);
        const resumed = await enterUniverse();
        const resumedSocket = new RecordingSocket();
        first.handler.handleMessage(resumed.join, resumedSocket);
        const joined = resumedSocket.lastReceived('joined')?.data;
        assert(joined !== null && typeof joined === 'object' && 'id' in joined);
        expect(joined.id).toBe(pilot.id);
        // Only a written row has a release that saved its key or its score.
        expect('unsaved' in joined).toBe(!progress);
        expect('credentialReleaseId' in joined).toBe(progress);
        expect('scoreReleaseId' in joined).toBe(progress);
        resumed.socket.receive('joined', joined);
        expect(manager.getLocalPlayerId()).toBe(pilot.id);
        expect(readStoredResumeProvenance()?.credentialReleaseId !== undefined).toBe(progress);
        manager.disconnect();

        // The world is reset: the next server knows no key. The page's ship
        // (no canvas here) stands in for the one its world would place.
        const errors = vi.spyOn(logger, 'error');
        const ship = createPlayer({
          name: 'Runtime pilot',
          type: 'local',
          position: { x: 0, y: 0 },
        });
        const local = vi.spyOn(PlayerManager.getInstance(), 'getLocalPlayer').mockReturnValue(ship);
        onTestFinished(() => local.mockRestore());
        const reset = server();
        const back = await enterUniverse();
        const backSocket = new RecordingSocket();
        reset.handler.handleMessage(back.join, backSocket);
        for (const frame of backSocket.sent) {
          back.socket.receiveRaw(frame);
        }
        expect(manager.getLocalPlayerId()).not.toBe(pilot.id);
        if (reported) {
          expect(readNetworkStatus()).toEqual({ message: PILOT_REPLACED_BANNER_TEXT });
          expect(errors).toHaveBeenCalledWith('NETWORK', 'pilot_replaced', expect.any(Error));
        } else {
          expect(readNetworkStatus()).toBeNull();
          expect(errors).not.toHaveBeenCalled();
        }
      } finally {
        unmountStatus();
        manager.disconnect({ newSession: true });
        for (const { engine, broadcaster, store } of servers) {
          broadcaster.stopPeriodicBroadcast();
          engine.stopGameLoop();
          store.close();
        }
      }
    }
  );

  test('a refused automatic reconnect keeps retrying with backoff, announcing the reconnect only when the same pilot resumes in play', async () => {
    let monotonic = 0;
    const engine = new GameEngine(
      82,
      new ServerClock({ wallNow: () => 1_700_000_000_000, monotonicNow: () => monotonic })
    );
    const broadcaster = new GameStateBroadcaster(engine);
    const handler = new MessageHandler(engine, broadcaster);
    const unmountStatus = mountNetworkStatus();
    const banners: (string | undefined)[] = [];
    const unsubscribeStatus = subscribeNetworkStatus(() =>
      banners.push(readNetworkStatus()?.message)
    );
    const reconnected = vi.fn();
    const lost = vi.fn();
    const delays: number[] = [];
    const reconnecting = (event: Event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : undefined;
      assert(typeof detail === 'object' && detail !== null && 'delayMs' in detail);
      delays.push(Number(detail.delayMs));
    };
    window.addEventListener('networkReconnected', reconnected);
    window.addEventListener('networkPermanentlyDisconnected', lost);
    window.addEventListener('networkReconnecting', reconnecting);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    // Relay the server's answer to a join, as the wire would carry it.
    function relayAnswer(from: RecordingSocket, to: Transport) {
      const frame = from.sent[from.inbox.findIndex((message) => message.type !== 'snapshot')];
      assert(frame !== undefined, 'the server answered the join');
      to.receiveRaw(frame);
    }
    // The next backoff attempt opens a socket, which re-joins on its own:
    // no GameController is mounted here.
    async function nextAttempt() {
      const delay = delays.at(-1);
      assert(delay !== undefined, 'a reconnect is scheduled');
      await vi.advanceTimersByTimeAsync(delay);
      const socket = Transport.latest;
      socket.onopen?.();
      const join = socket.sent.filter((message) => message.type === 'join').at(-1);
      assert(join, 'the reconnect re-joins');
      const server = new RecordingSocket();
      handler.handleMessage(join, server);
      return { socket, join, server };
    }
    // The pilot's own ship, so its first world after a resume completes the join.
    // A fresh page load: this file's shared client has flown other pilots, and
    // a page that is joined as a pilot other than the one it flew says so.
    vi.resetModules();
    const { ConnectionManager: Client } = await import(
      '../../../src/network/services/ConnectionManager'
    );
    const { PlayerManager: Players } = await import('../../../src/entities/player/PlayerManager');
    const page = Client.getInstance();
    Players.getInstance({ networkPort: page, combatNetwork: page.combatNetwork });
    const ship = createPlayer({
      name: 'Runtime pilot',
      type: 'local',
      position: { x: 0, y: 0 },
      kitId: 'scout',
      combatNetwork: page.combatNetwork,
    });
    vi.spyOn(Players.getInstance(), 'getLocalPlayer').mockReturnValue(ship);
    try {
      // A fresh world knows no key, so this browser's key makes a new pilot.
      const connecting = page.connect();
      Transport.latest.onopen?.();
      await connecting;
      page.setLocalPlayerName('Runtime pilot');
      page.initializeAsteroidSync(true);
      const ws = Transport.latest;
      const firstJoin = ws.sent.filter((message) => message.type === 'join').at(-1);
      assert(firstJoin);
      const firstSocket = new RecordingSocket();
      handler.handleMessage(firstJoin, firstSocket);
      relayAnswer(firstSocket, ws);
      const token = readStoredResumeToken();
      assert(token !== undefined, 'the first join stored a resume token');
      const pilot = engine.getPlayerBySocket(firstSocket);
      assert(pilot, 'the pilot is online');
      pilot.score = 4321;

      // The pilot's network blips mid-flight. Its server grace runs out while
      // the crew fills every motion session the server has.
      ws.close();
      engine.pilotSessions.transportClosed(firstSocket);
      monotonic = 3000;
      engine.advanceOneFrame();
      for (let seat = 0; seat < PLAYER_MOTION.maxSessions; seat++) {
        const socket = new RecordingSocket();
        const crew = engine.addPlayer(`crew-${seat}`, `Crew ${seat}`, socket, { x: 0, y: 0 });
        expect(engine.pilotSessions.register({ actor: crew, socket }).ok).toBe(true);
      }

      // The first attempt is refused: the client keeps its credential and
      // its place in play, says why, and backs off further.
      const refused = await nextAttempt();
      expect(refused.join.data?.resumeToken === token).toBe(true);
      relayAnswer(refused.server, refused.socket);
      expect(refused.server.lastReceived('resumeRefused')?.data).toEqual({ reason: 'capacity' });
      expect(lost).not.toHaveBeenCalled();
      expect(refused.socket.close).toHaveBeenCalled();
      expect(readStoredResumeToken() === token).toBe(true);
      expect(delays).toHaveLength(2);
      expect(delays[1]).toBeGreaterThan(delays[0] ?? Number.POSITIVE_INFINITY);
      expect(readNetworkStatus()?.message).toBe(RESUME_RETRYING_BANNER_TEXT.capacity);
      // Opening the socket was not a reconnect: the banner never cleared and
      // nothing announced one while the server was deciding.
      expect(banners).toEqual([RECONNECTING_BANNER_TEXT, RESUME_RETRYING_BANNER_TEXT.capacity]);
      expect(reconnected).not.toHaveBeenCalled();

      // A session frees, and the next backoff attempt resumes the same pilot.
      engine.removePlayer('crew-0');
      const retry = await nextAttempt();
      expect(retry.join.data?.resumeToken === token).toBe(true);
      expect(reconnected).not.toHaveBeenCalled();
      relayAnswer(retry.server, retry.socket);
      // Joined is not yet a completed join: the reconnect is announced only
      // once the pilot's first world arrives.
      expect(reconnected).not.toHaveBeenCalled();
      for (const frame of retry.server.sent.filter(
        (_frame, index) => retry.server.inbox[index]?.type === 'snapshot'
      )) {
        retry.socket.receiveRaw(frame);
      }
      expect(reconnected).toHaveBeenCalledOnce();
      expect(readNetworkStatus()).toBeNull();
      expect(engine.getPlayerBySocket(retry.server)).toMatchObject({
        id: pilot.id,
        score: 4321,
      });
      // An automatic reconnect never takes the pilot over: its page holds it.
      expect(retry.join.data).not.toHaveProperty('takeover');
      expect(page.getLocalPlayerId()).toBe(pilot.id);
      expect(lost).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      unsubscribeStatus();
      window.removeEventListener('networkReconnected', reconnected);
      window.removeEventListener('networkPermanentlyDisconnected', lost);
      window.removeEventListener('networkReconnecting', reconnecting);
      unmountStatus();
      page.disconnect({ newSession: true });
      broadcaster.stopPeriodicBroadcast();
      engine.stopGameLoop();
    }
  });

  test.each([
    { reason: 'maintenance' },
    { reason: 'unmatched' },
    { reason: 'capacity', retryAfterMs: 5000 },
    {},
    'capacity',
  ])(
    'an unknown resume refusal %j fails the join closed and keeps the credential',
    async (body) => {
      let ws = await connect();
      acknowledge(ws);
      manager.disconnect();
      ws = await connect();
      expect(ws.sent.find((message) => message.type === 'join')?.data).toMatchObject({
        resumeToken: 'a'.repeat(64),
      });
      ws.receive('resumeRefused', body);
      expect(ws.close).toHaveBeenCalled();
      expect(manager.isConnected).toBe(false);
      expect(readStoredResumeToken()).toBe('a'.repeat(64));
    }
  );

  test('a server restarting refuses the resume for now and the browser keeps its credential', async () => {
    let ws = await connect();
    acknowledge(ws);
    manager.disconnect();
    ws = await connect();
    const errors = vi.spyOn(logger, 'error');
    ws.receive('resumeRefused', { reason: 'restarting' });
    expect(manager.isConnected).toBe(false);
    expect(readStoredResumeToken()).toBe('a'.repeat(64));
    expect(errors).not.toHaveBeenCalled();
  });

  test('a resume refusal with no pending resume leaves a healthy session connected', async () => {
    const ws = await connect();
    acknowledge(ws);
    const errors = vi.spyOn(logger, 'error');
    ws.receive('resumeRefused', { reason: 'maintenance' });
    ws.receive('resumeRefused', { reason: 'capacity' });
    expect(ws.close).not.toHaveBeenCalled();
    expect(manager.isConnected).toBe(true);
    expect(readStoredResumeToken()).toBe('a'.repeat(64));
    expect(errors).toHaveBeenCalledExactlyOnceWith(
      'NETWORK',
      'Ignored an unknown resume refusal without a pending resume',
      new Error('Server sent an unknown resume refusal')
    );
  });

  test('a joined pilot keeps its key and its socket when a stray join or an older server’s stray expiry reaches that socket', async () => {
    const engine = new GameEngine(82);
    const broadcaster = new GameStateBroadcaster(engine);
    const handler = new MessageHandler(engine, broadcaster);
    const serverSocket = new RecordingSocket();
    try {
      const ws = await connect();
      const join = ws.sent.filter((message) => message.type === 'join').at(-1);
      assert(join);
      handler.handleMessage(join, serverSocket);
      const joined = serverSocket.lastReceived('joined');
      assert(joined);
      ws.receive('joined', joined.data);
      const token = readStoredResumeToken();
      assert(token !== undefined);
      const pilotId = manager.getLocalPlayerId();
      const joinsBefore = ws.sent.filter((message) => message.type === 'join').length;

      // A join with a key that names no pilot reaches the server on this
      // pilot's socket (a crossed or forged join). It would make a new pilot,
      // and a socket carries one, so the server refuses it.
      handler.handleMessage(
        { ...join, data: { ...join.data, resumeToken: 'f'.repeat(64) } },
        serverSocket
      );
      expect(serverSocket.lastReceived('error')?.data).toBe(
        'A gameplay socket can only own one pilot'
      );
      expect(engine.getPlayerBySocket(serverSocket)?.id).toBe(pilotId);

      // An older server's expiry that answers no join this client is waiting
      // on is ignored: the pilot keeps its key, id and socket.
      ws.receive('sessionExpired', {});
      expect(readStoredResumeToken() === token).toBe(true);
      expect(manager.getLocalPlayerId()).toBe(pilotId);
      expect(manager.isConnected).toBe(true);
      expect(ws.sent.filter((message) => message.type === 'join')).toHaveLength(joinsBefore);
    } finally {
      manager.disconnect({ newSession: true });
      broadcaster.stopPeriodicBroadcast();
      engine.stopGameLoop();
    }
  });

  // A well-formed reply from a server too old for the shared atlas, whatever
  // name it gives the pilot, keeps a key it rotated (see failed-connections).
  test.each([
    { id: '' },
    { position: { x: null, y: 0 } },
    { resumeToken: 'invalid' },
    { color: null },
  ])('malformed older joined input cannot replace a credential', async (changed) => {
    let ws = await connect();
    acknowledge(ws);
    const prior = readStoredResumeToken();
    manager.disconnect();
    ws = await connect();
    ws.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      terrainSeed: 7,
      resumeToken: 'b'.repeat(64),
      ...changed,
    });
    expect(manager.isConnected).toBe(false);
    expect(readStoredResumeToken() === prior).toBe(true);
    expect(ws.sent.some((message) => message.type === 'snapshotAck')).toBe(false);
  });

  test('an older socket cannot replace the current pending join credential', async () => {
    const retired = await connect();
    acknowledge(retired);
    const prior = readStoredResumeToken();
    const late = retired.onmessage;
    manager.disconnect();
    await connect();
    late?.({
      data: JSON.stringify({
        type: 'joined',
        data: {
          id: ACCEPTED_PILOT_ID,
          name: 'Runtime pilot',
          position: { x: 0, y: 0 },
          color: '#fff',
          snapshotVersion: SNAPSHOT_VERSION,
          asteroidInteractions: 1,
          terrainSeed: 7,
          resumeToken: 'b'.repeat(64),
        },
      }),
    });
    expect(readStoredResumeToken() === prior).toBe(true);
    expect(manager.isConnected).toBe(true);
  });

  test('an existing pilot retries after a previous-version server rejects negotiation without losing its credential', async () => {
    let ws = await connect();
    acknowledge(ws);
    const id = ACCEPTED_PILOT_ID;
    manager.disconnect();
    ws = await connect();
    expect(ws.sent.find((message) => message.type === 'join')?.data).toMatchObject({
      resumeToken: 'a'.repeat(64),
    });
    ws.receive('joined', {
      color: '#fff',
      id,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      snapshotVersion: SNAPSHOT_VERSION - 1,
      asteroidInteractions: 1,
      explorationVersion: 1,
      terrainSeed: 7,
      resumeToken: 'b'.repeat(64),
    });
    expect(ws.close).toHaveBeenCalled();
    ws = await connect();
    expect(ws.sent.find((message) => message.type === 'join')?.data).toMatchObject({
      resumeToken: 'a'.repeat(64),
    });
    acknowledge(ws);
    expect(manager.isConnected).toBe(true);
  });

  test.each([
    {
      label: 'previous snapshot version',
      snapshotVersion: SNAPSHOT_VERSION - 1,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: 'a'.repeat(64),
      terrainSeed: 7,
    },
    {
      label: 'future snapshot version',
      snapshotVersion: SNAPSHOT_VERSION + 1,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: 'a'.repeat(64),
      terrainSeed: 7,
    },
    {
      label: 'asteroid interaction capability',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 2,
      resumeToken: 'a'.repeat(64),
      terrainSeed: 7,
    },
    {
      label: 'resume token',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: 'short',
      terrainSeed: 7,
    },
    {
      label: 'terrain seed',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: 'a'.repeat(64),
    },
    {
      label: 'numeric terrain seed',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
      resumeToken: 'a'.repeat(64),
      terrainSeed: 'seven',
    },
  ])('fails closed when the joined acknowledgment omits a valid $label', async (ack) => {
    const ws = await connect();
    ws.receive('joined', {
      id: ACCEPTED_PILOT_ID,
      name: 'Runtime pilot',
      position: { x: 0, y: 0 },
      color: '#fff',
      ...ack,
    });
    expect(ws.close).toHaveBeenCalled();
    expect(manager.isConnected).toBe(false);
  });
});
