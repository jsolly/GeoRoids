/* @vitest-environment node */
import assert from 'node:assert/strict';
import { afterEach, expect, test } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';
import { GameStateBroadcaster } from '../../../server/services/GameStateBroadcaster';
import type {
  LoadedWorld,
  WorldPersistence,
  WorldPersistenceDiagnostics,
} from '../../../server/world/worldPersistence';
import { AI_SHIPS } from '../../../shared/aiShips';
import { TOWN_HEARTH } from '../../../shared/furnaces';
import { SnapshotDecoder } from '../../../shared/snapshotProtocol';
import { WORLD } from '../../../shared/world';
import { decodeSnapshotMessage } from '../../support/decodeSnapshotMessage';
import { RecordingSocket } from '../../support/recordingSocket';
import { useQuietServerConsole } from '../scenarios/support/gameServerWorld';

useQuietServerConsole();
const engines: GameEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) {
    engine.stopGameLoop();
  }
});

/** A saved world whose campaign is active and holds Town Square's supply stock. */
class StockedCampaignWorld implements WorldPersistence {
  load(): LoadedWorld {
    return {
      cooperative: {
        schemaVersion: 1,
        activated: true,
        records: [{ kind: 'supply', id: TOWN_HEARTH.id, availableValue: 500, nextShipment: 0 }],
      },
      world: undefined,
      sectors: new Map(),
      pilots: [],
    };
  }
  persist(): void {}
  reset(): void {}
  onFailure(): void {}
  whenIdle(): Promise<void> {
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
  diagnostics(): WorldPersistenceDiagnostics {
    return { mode: 'inline', pendingBatches: 0, committedBatches: 0, failed: false };
  }
}

test('a supply depot reaches a pilot’s chart through a human pilot’s own radar circle, never an AI worker’s', () => {
  const engine = new GameEngine(
    82,
    new ServerClock({ wallNow: () => 500_000, monotonicNow: () => 0 }),
    new StockedCampaignWorld()
  );
  engines.push(engine);
  const socket = new RecordingSocket();
  const pilot = engine.addPlayer('hauler', 'Hauler', socket, { x: 0, y: 0 }, 'hauler');
  assert(engine.pilotSessions.register({ actor: pilot, socket }).ok);
  for (let frame = 0; frame < AI_SHIPS.spawnDelayFrames; frame++) {
    engine.advanceOneFrame();
  }
  const workerRow = engine.snapshots.state().entities.find((entry) => entry.botRole === 'worker');
  assert(workerRow, 'Expected the crew’s AI worker');
  const worker = engine.getPlayer(workerRow.id);
  assert(worker);

  // Each look is a fresh join's keyframe, so it shows the pilot's whole chart.
  const chartedSupplies = () => {
    const broadcaster = new GameStateBroadcaster(engine);
    broadcaster.negotiateSnapshot(socket);
    const sent = socket.sent.length;
    broadcaster.broadcastGameState();
    const text = socket.sent.slice(sent).find((raw) => JSON.parse(raw).type === 'snapshot');
    assert(text, 'Expected a broadcast snapshot');
    return decodeSnapshotMessage(new SnapshotDecoder('live'), text).campaign?.supplies;
  };

  // The AI worker idles on Town Square. The pilot's interest square still
  // holds the depot in its corner, but the pilot's own radar circle does not.
  worker.position = { x: 40, y: 0 };
  pilot.position = { x: 2_500, y: 2_500 };
  expect(Math.hypot(pilot.position.x, pilot.position.y)).toBeGreaterThan(WORLD.interestRadius);
  expect(chartedSupplies()).toEqual([]);

  // Once the pilot's own circle reaches the depot, it is charted with its stock.
  pilot.position = { x: 1_900, y: 1_900 };
  expect(Math.hypot(pilot.position.x, pilot.position.y)).toBeLessThan(WORLD.interestRadius);
  expect(chartedSupplies()).toEqual([{ id: TOWN_HEARTH.id, value: 500 }]);
});
