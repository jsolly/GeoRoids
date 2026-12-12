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
import { MESH_VERTEX, ROCK_VERTEX } from '../../../src/rendering/gl/glShaders';
import { MESH_IDS, meshAtlas } from '../../../src/rendering/scene/meshes';
import { MESH_FLOATS_PER_VERTEX } from '../../../src/rendering/scene/meshGeometry';
import {
  orientVertex,
  PLACEMENT_GLSL,
  placeVertex,
} from '../../../src/rendering/scene/meshPlacement';
import {
  ROCK_FACETS_PER_VERTEX,
  type RockForm,
  rockCorner,
} from '../../../src/rendering/scene/rockGeometry';
import { SceneBuilder } from '../../../src/rendering/scene/sceneBuilder';
import {
  MESH_ROW,
  ROCK_OFFSETS,
  ROCK_ROW,
  readRockForm,
  type SceneFrame,
} from '../../../src/rendering/scene/sceneFrame';
import { asteroidRow } from '../../support/asteroid-row';
import { buildTestScene, meshRows, rockRows } from '../../support/sceneRows';
import { drawnReach, twinFacetCorners } from '../../support/twinFacets';

// The art canon: what a pilot sees is what collides. A ship, rock or pickup's
// drawn extent is exactly its hit radius, measured through the scene builder
// and both backends' vertex placement: the 2D twin's real paint path through a
// recording context, and the WebGL2 placement evaluated from the shared steps
// its shaders are generated from. A changed mesh scale, normalization, bank,
// builder radius or placement in either backend fails here.
const EXACT = 1e-3;
const BLANK_FORM: RockForm = { count: 0, mineral: 0, seed: 0, squash: 0, dirX: 1, dirY: 0 };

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

/** Largest and smallest planar distance of a scene rock's outline corners, in world units. */
function rockReach(frame: SceneFrame, index: number): { max: number; min: number } {
  const corner: [number, number, number, number] = [0, 0, 0, 0];
  const o = index * ROCK_ROW;
  const form = readRockForm(frame.rocks, o, { ...BLANK_FORM });
  const size = frame.rocks[o + 2] as number;
  let max = 0;
  let min = Number.POSITIVE_INFINITY;
  for (let facet = 0; facet < form.count * ROCK_FACETS_PER_VERTEX; facet++) {
    for (let k = 0; k < 3; k++) {
      rockCorner(frame.rocks, o + ROCK_OFFSETS, form, facet, k, corner);
      if (corner[3] === 1) {
        const reach = Math.hypot(corner[0], corner[1]) * size;
        max = Math.max(max, reach);
        min = Math.min(min, reach);
      }
    }
  }
  return { max, min };
}

/**
 * The WebGL2 mesh vertex shader's placement of row `index`, evaluated on
 * numbers: the same bank, turn and scale steps PLACEMENT_GLSL is generated from.
 */
function glMeshReach(frame: SceneFrame, index: number): number {
  const d = frame.meshes;
  const o = index * MESH_ROW;
  const entry = Object.values(meshAtlas().entries).find((e) => e.base === d[o + 4]);
  if (!entry) {
    throw new Error(`Mesh row ${index} names no atlas entry`);
  }
  const vertices = meshAtlas().vertices;
  const bank = d[o + 6] as number;
  const angle = d[o + 3] as number;
  const corner: [number, number, number, number] = [0, 0, 0, 0];
  const world = { x: 0, y: 0 };
  let reach = 0;
  for (let v = entry.base; v < entry.base + entry.count; v++) {
    const at = v * MESH_FLOATS_PER_VERTEX;
    corner[0] = vertices[at] as number;
    corner[1] = vertices[at + 1] as number;
    corner[2] = vertices[at + 2] as number;
    orientVertex(corner, Math.cos(bank), Math.sin(bank), Math.cos(angle), Math.sin(angle));
    placeVertex(
      d[o] as number,
      d[o + 1] as number,
      corner[0],
      corner[1],
      d[o + 2] as number,
      world
    );
    reach = Math.max(reach, Math.hypot(world.x - (d[o] as number), world.y - (d[o + 1] as number)));
  }
  return reach;
}

/** The WebGL2 rock vertex shader's placement of rock row `index`, evaluated on numbers. */
function glRockReach(frame: SceneFrame, index: number): number {
  const d = frame.rocks;
  const o = index * ROCK_ROW;
  const form = readRockForm(d, o, { ...BLANK_FORM });
  const angle = d[o + 3] as number;
  const corner: [number, number, number, number] = [0, 0, 0, 0];
  const world = { x: 0, y: 0 };
  let reach = 0;
  for (let facet = 0; facet < form.count * ROCK_FACETS_PER_VERTEX; facet++) {
    for (let k = 0; k < 3; k++) {
      rockCorner(d, o + ROCK_OFFSETS, form, facet, k, corner);
      orientVertex(corner, 1, 0, Math.cos(angle), Math.sin(angle));
      placeVertex(
        d[o] as number,
        d[o + 1] as number,
        corner[0],
        corner[1],
        d[o + 2] as number,
        world
      );
      reach = Math.max(
        reach,
        Math.hypot(world.x - (d[o] as number), world.y - (d[o + 1] as number))
      );
    }
  }
  return reach;
}

/** Both backends draw the entity centred at `centre` exactly `radius` out. */
function expectDrawnRadius(
  frame: SceneFrame,
  centre: { x: number; y: number },
  radius: number,
  glReach: number
): void {
  expect(Math.abs(glReach - radius)).toBeLessThan(EXACT);
  const twin = drawnReach(twinFacetCorners(frame), centre, radius * 1.3);
  expect(twin.corners).toBeGreaterThan(0);
  expect(Math.abs(twin.reach - radius)).toBeLessThan(EXACT);
}

test('the WebGL2 shaders place vertices with the shared placement steps', () => {
  for (const shader of [MESH_VERTEX, ROCK_VERTEX]) {
    expect(shader).toContain(PLACEMENT_GLSL);
    expect(shader).toContain('vec2 world = placeVertex(i_a.xy, p.xy, i_a.z);');
  }
  expect(MESH_VERTEX).toContain('vec3 p = bankAndTurn(local, i_b.z, i_a.w);');
  expect(ROCK_VERTEX).toContain('vec3 p = bankAndTurn(here.xyz, 0.0, i_a.w);');
});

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
    const { frame } = buildTestScene(pilot);
    const [row] = meshRows(frame);
    expect(row?.id).toBe(kit === 'scout' ? 'scout' : `hauler-${utility}`);
    const drawn = (row?.radius ?? 0) * meshVertexReach(row?.id ?? 'scout');
    expect(pilot.ship.r).toBe(hullRadiusForKit(kit));
    expect(Math.abs(drawn - hullRadiusForKit(kit))).toBeLessThan(EXACT);
    expectDrawnRadius(frame, pilot.ship.position, pilot.ship.r, glMeshReach(frame, 0));
  }
);

test.each([
  ['scout', 0.45],
  ['scout', -0.45],
  ['hauler', 0.45],
  ['hauler', -0.45],
] as const)('a %s hull banked to %s still draws exactly as large as it collides', (kit, bank) => {
  const pilot = new Player({ id: `pilot-${kit}-bank`, name: 'Vega', type: 'local', kitId: kit });
  pilot.ship.health = 100;
  pilot.ship.exploding = false;
  // A hard turn: the bank clamps at its limit.
  pilot.ship.angularVelocity = -bank;
  pilot.ship.angle = 0.7;
  const { frame } = buildTestScene(pilot);
  expect(frame.meshes[6]).toBeCloseTo(bank, 6);
  expectDrawnRadius(frame, pilot.ship.position, hullRadiusForKit(kit), glMeshReach(frame, 0));
});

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
  const { frame } = buildTestScene(pilot, { roids: [roid] });
  const [row] = rockRows(frame);
  expect(row).toBeDefined();
  if (!row) {
    return;
  }
  expect(row.size).toBe(roid.r);
  expectDrawnRadius(frame, roid.position, roid.r, glRockReach(frame, 0));
  const reach = rockReach(frame, 0);
  expect(Math.abs(reach.max - roid.r)).toBeLessThan(EXACT);
  expect(reach.min / roid.r).toBeGreaterThanOrEqual(0.85 - EXACT);
});

test.each([
  ['plain', undefined, 2],
  ['ice', 'ice', 2],
  ['metal', 'metal', 1],
  ['rubble', 'rubble', 2],
  ['crystal', 'crystal', 1],
] as const)(
  'a big %s rock draws to its hit size at rest and never past it while a hit squashes it',
  (_label, material, facetScale) => {
    const pilot = new Player({ id: 'pilot-mineral', name: 'Vega', type: 'local' });
    const offsets = [1.3, 0.7, 1.1, 0.9, 1.25, 0.6, 1.05, 0.95];
    const roid = new Roid({
      ...asteroidRow({ x: pilot.ship.position.x + 140, y: pilot.ship.position.y }, 64),
      offsets,
      vertices: offsets.length,
    });
    roid.angle = 0.4;
    if (material) {
      roid.material = material;
    }
    const builder = new SceneBuilder();
    const rest = buildTestScene(pilot, { roids: [roid], builder, nowMs: 0 }).frame;
    // Big finely faceted rocks raise a finer outline, and its crown points
    // merge; metal and crystal keep broad faces. Either way still exact.
    expect(rockRows(rest)[0]?.vertices).toBe(offsets.length * facetScale);
    expectDrawnRadius(rest, roid.position, roid.r, glRockReach(rest, 0));
    expect(Math.abs(rockReach(rest, 0).max - roid.r)).toBeLessThan(EXACT);

    builder.queueRockHit(roid, { x: roid.position.x - roid.r, y: roid.position.y }, 1000);
    const struck = buildTestScene(pilot, { roids: [roid], builder, nowMs: 1000 }).frame;
    expect(rockRows(struck)[0]?.squash).toBeGreaterThan(0);
    const pressed = rockReach(struck, 0);
    expect(pressed.max).toBeLessThanOrEqual(roid.r + EXACT);
    expect(pressed.max).toBeGreaterThan(roid.r * 0.9);
    expect(glRockReach(struck, 0)).toBeLessThanOrEqual(roid.r + EXACT);
    const twin = drawnReach(twinFacetCorners(struck), roid.position, roid.r * 1.3);
    expect(twin.reach).toBeLessThanOrEqual(roid.r + EXACT);
  }
);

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
    const { frame } = buildTestScene(pilot, { pickups: [pickup] });
    const rows = meshRows(frame);
    const index = rows.findIndex((candidate) => candidate.id === `eo-${typeId}`);
    const row = rows[index];
    expect(row?.id).toBe(`eo-${typeId}`);
    expectDrawnRadius(frame, row ?? pickup.position, pickup.radius, glMeshReach(frame, index));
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
    const { frame } = buildTestScene(pilot, { loot: [drop] });
    const rows = meshRows(frame);
    const index = rows.findIndex((candidate) => candidate.id === mesh);
    const row = rows[index];
    expect(row?.id).toBe(mesh);
    // A rare drop bobs, so measure about the row it was drawn at.
    expectDrawnRadius(frame, row ?? drop.position, radius, glMeshReach(frame, index));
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
