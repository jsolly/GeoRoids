import { beforeAll, expect, test } from 'vitest';
import { SATELLITE_PICKUP } from '../../../shared/constants/gameplay';
import { GROWTH } from '../../../shared/shipGrowth';
import { hullRadiusForKit } from '../../../shared/shipKits';
import { ensureTerrain } from '../../../shared/terrainField';
import type { HaulerUtilityId, LootData, ShipKitId } from '../../../shared-types';
import { Player } from '../../../src/entities/player/Player';
import { Roid } from '../../../src/entities/roid/Roid';
import { EO_OUTLINES, type EoOutlineId } from '../../../src/entities/satellite/eoOutlines';
import { SatellitePickup } from '../../../src/entities/satellitePickup/SatellitePickup';
import { MESH_IDS, meshAtlas } from '../../../src/rendering/scene/meshes';
import { MESH_FLOATS_PER_VERTEX } from '../../../src/rendering/scene/meshGeometry';
import { ROCK_FACETS_PER_VERTEX, rockCorner } from '../../../src/rendering/scene/rockGeometry';
import { asteroidRow } from '../../support/asteroid-row';
import { buildTestScene, meshRows, rockRows } from '../../support/sceneRows';

// The art canon: what a pilot sees is what collides. A ship, rock or pickup's
// drawn extent is exactly its hit radius, measured through the scene builder
// so a changed mesh scale, normalization or builder radius fails here.
const EXACT = 1e-3;

beforeAll(() => {
  ensureTerrain();
});

/** Largest planar distance of any solid vertex of a mesh, in mesh units. */
function meshVertexReach(id: (typeof MESH_IDS)[number]): number {
  const entry = meshAtlas().entries[id];
  const vertices = meshAtlas().vertices;
  let reach = 0;
  for (let v = entry.base; v < entry.base + entry.count; v++) {
    const o = v * MESH_FLOATS_PER_VERTEX;
    reach = Math.max(reach, Math.hypot(vertices[o] as number, vertices[o + 1] as number));
  }
  return reach;
}

/** Largest planar distance of any facet corner of a scene rock, in world units. */
function rockReach(row: ReturnType<typeof rockRows>[number]): { max: number; min: number } {
  const corner: [number, number, number, number] = [0, 0, 0, 0];
  let max = 0;
  let min = Number.POSITIVE_INFINITY;
  for (let facet = 0; facet < row.vertices * ROCK_FACETS_PER_VERTEX; facet++) {
    for (let k = 0; k < 3; k++) {
      rockCorner(row.offsets, 0, row.vertices, facet, k, corner);
      if (corner[3] === 1) {
        const reach = Math.hypot(corner[0], corner[1]) * row.size;
        max = Math.max(max, reach);
        min = Math.min(min, reach);
      }
    }
  }
  return { max, min };
}

test('every registered mesh is normalized so its farthest solid point is one unit out', () => {
  for (const id of MESH_IDS) {
    expect(meshAtlas().entries[id].extent, id).toBeCloseTo(1, 6);
    expect(meshVertexReach(id), id).toBeCloseTo(1, 6);
  }
});

test.each([
  ['scout', null],
  ['hauler', 'tow_cable'],
  ['hauler', 'resource_tap'],
  ['hauler', 'boost_coupling'],
] as const)(
  'a %s hull (%s) draws exactly as large as it collides',
  (kit: ShipKitId, utility: HaulerUtilityId | null) => {
    const pilot = new Player({
      id: `pilot-${kit}-${utility}`,
      name: 'Vega',
      type: 'local',
      kitId: kit,
    });
    if (utility) {
      pilot.ship.haulerUtility = utility;
    }
    pilot.ship.health = 100;
    pilot.ship.exploding = false;
    const [row] = meshRows(buildTestScene(pilot).frame);
    expect(row?.id).toBe(kit === 'scout' ? 'scout' : `hauler-${utility}`);
    const drawn = (row?.radius ?? 0) * meshVertexReach(row?.id ?? 'scout');
    expect(pilot.ship.r).toBe(hullRadiusForKit(kit));
    expect(Math.abs(drawn - hullRadiusForKit(kit))).toBeLessThan(EXACT);
  }
);

test.each([
  ['round', [1, 1, 1, 1, 1, 1, 1, 1]],
  ['jagged', [1.3, 0.7, 1.1, 0.9, 1.25, 0.6, 1.05, 0.95, 1.2]],
  ['rubble with many vertices', Array.from({ length: 23 }, (_, i) => 1 + 0.2 * Math.sin(i * 1.7))],
])('a %s rock peaks at its hit size and stays nearly solid inside it', (_label, offsets) => {
  const pilot = new Player({ id: 'pilot-rock', name: 'Vega', type: 'local' });
  const roid = new Roid({
    ...asteroidRow({ x: pilot.ship.position.x + 120, y: pilot.ship.position.y }, 42),
    offsets,
    vertices: offsets.length,
  });
  const [row] = rockRows(buildTestScene(pilot, { roids: [roid] }).frame);
  expect(row).toBeDefined();
  if (!row) {
    return;
  }
  expect(row.size).toBe(roid.r);
  const reach = rockReach(row);
  expect(Math.abs(reach.max - roid.r)).toBeLessThan(EXACT);
  expect(reach.min / roid.r).toBeGreaterThanOrEqual(0.85 - EXACT);
});

test.each(Object.keys(EO_OUTLINES) as EoOutlineId[])(
  'Earth-observation hardware %s draws exactly as large as its pickup radius',
  (typeId) => {
    const pilot = new Player({ id: 'pilot-eo', name: 'Vega', type: 'local' });
    const pickup = new SatellitePickup({
      id: `eo-${typeId}`,
      name: typeId,
      typeId,
      assetKey: `eo/${typeId}`,
      position: { x: pilot.ship.position.x + 90, y: pilot.ship.position.y },
      velocity: { x: 0, y: 0 },
      angle: 0.4,
      radius: SATELLITE_PICKUP.SIZE,
      color: '#cbd5e1',
      state: 'loose',
      ownerId: null,
      health: 50,
      maxHealth: 50,
    });
    const [row] = meshRows(buildTestScene(pilot, { pickups: [pickup] }).frame);
    expect(row?.id).toBe(`eo-${typeId}`);
    expect(
      Math.abs((row?.radius ?? 0) * meshVertexReach(row?.id ?? 'scout') - pickup.radius)
    ).toBeLessThan(EXACT);
  }
);

test.each([
  ['shard', 0.25, GROWTH.LOOT_RADIUS, 'loot-gem'],
  ['shard', 1, GROWTH.LOOT_RADIUS, 'loot-gem-dense'],
  ['tap', 1, GROWTH.TAP_LOOT_RADIUS, 'loot-canister'],
  ['silk', 1, GROWTH.LOOT_RADIUS, 'loot-silk'],
  ['points', 1, GROWTH.LOOT_RADIUS, 'loot-crate'],
] as const)(
  '%s loot of mass %s draws exactly as large as its pickup radius',
  (kind, mass, radius, mesh) => {
    const pilot = new Player({ id: 'pilot-loot', name: 'Vega', type: 'local' });
    const drop: LootData = {
      id: `loot-${kind}`,
      kind,
      radius,
      mass,
      position: { x: pilot.ship.position.x - 70, y: pilot.ship.position.y },
    };
    const [row] = meshRows(buildTestScene(pilot, { loot: [drop] }).frame);
    expect(row?.id).toBe(mesh);
    expect(Math.abs((row?.radius ?? 0) * meshVertexReach(mesh) - radius)).toBeLessThan(EXACT);
  }
);

test('drop shadows never reach past the body that casts them', () => {
  for (const id of MESH_IDS) {
    const silhouette = meshAtlas().entries[id].silhouette;
    for (let i = 0; i < silhouette.length; i += 2) {
      expect(
        Math.hypot(silhouette[i] as number, silhouette[i + 1] as number),
        id
      ).toBeLessThanOrEqual(1 + EXACT);
    }
  }
});
