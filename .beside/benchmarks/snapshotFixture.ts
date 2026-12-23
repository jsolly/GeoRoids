import { emptySettlement } from '../shared/economy';
import { SATELLITE_PROFILES } from '../shared/eoSatellites';
import { EMPTY_EXPLORATION } from '../shared/exploration';
import type { AsteroidMaterial, ServerGameSnapshot, ShipKitId } from '../shared-types';

function emptySnapshotFixture(tick = 0): ServerGameSnapshot {
  return {
    serverTime: 0,
    civicModules: [],
    spiderField: { spiders: [], nests: [] },
    beltRecovery: [],

    settlement: emptySettlement(),
    exploration: EMPTY_EXPLORATION,
    mapAssets: [],
    entities: [],
    asteroids: [],
    loot: [],
    satellitePickups: [],
    playerProjectiles: [],
    gameTime: tick,
    isPaused: false,
    terrainSeed: 2345,
  };
}

export function snapshotFixture(tick = 0): ServerGameSnapshot {
  const kits: ShipKitId[] = ['scout', 'hauler'];
  const materials: AsteroidMaterial[] = ['ice', 'metal', 'rubble'];
  return {
    ...emptySnapshotFixture(tick),
    entities: Array.from({ length: 10 }, (_, i) => {
      const kitId = kits[i % kits.length];
      if (!kitId) {
        throw new Error('Snapshot fixture requires a ship kit');
      }
      return {
        id: `pilot-${i}`,
        name: `Pilot ${i}`,
        type: 'player',
        position: { x: 500 + i * 90 + tick * 0.7, y: 100 + i * 30 + tick * 0.4 },
        velocity: { x: 0.7, y: 0.4 },
        angle: i + tick * 0.01,
        exploding: false,
        thrusting: true,
        color: '#89aaff',
        cargo: 0,
        purchases: [],
        score: 10,
        health: 100,
        maxHealth: 100,

        mass: 4,
        kitId,
        abilityCooldownFrames: 0,
        abilityRechargeFrames: 0,
        abilityActiveFrames: 0,
        toolAck: 0,
      };
    }),
    asteroids: Array.from({ length: 80 }, (_, i) => {
      const material = materials[i % materials.length];
      if (!material) {
        throw new Error('Snapshot fixture requires an asteroid material');
      }
      return {
        id: `asteroid-${i}`,
        position: { x: i * 80 + tick * 0.1, y: i * 30 - tick * 0.2 },
        velocity: { x: 0.1, y: -0.2 },
        size: 20 + (i % 3) * 15,
        jaggedness: 0.4,
        rotation: tick * 0.002,
        angularVelocity: 0.002,
        health: 50,
        maxHealth: 50,
        vertices: 12,
        offsets: [1, 0.9, 0.8, 1.1, 0.9, 1.2, 1, 0.8, 1.1, 0.95, 0.9, 1],
        material,
      };
    }),
    loot: Array.from({ length: 15 }, (_, i) => ({
      id: `loot-${i}`,
      position: { x: i * 50, y: 600 },
      mass: 1,
      radius: 5,
      kind: i % 2 ? 'silk' : 'shard',
    })),
    satellitePickups: SATELLITE_PROFILES.map((profile, i) => ({
      id: `pickup-${i}`,
      name: profile.displayName,
      typeId: profile.typeId,
      assetKey: profile.assetKey,
      position: { x: 300 + i * 80, y: 550 + tick * 0.1 },
      velocity: { x: 0, y: 0.1 },
      angle: tick * 0.08,
      radius: 12,
      color: profile.hullColor,
      state: tick < 60 ? 'orbiting' : 'loose',
      ownerId: tick < 60 ? 'pilot-0' : null,
      health: 50,
      maxHealth: 50,
    })),
  };
}
